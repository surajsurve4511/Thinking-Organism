/**
 * Oracle Config Loader
 * 
 * Reads the active project configuration from Supabase.
 * The config drives everything — when the config changes,
 * the Oracle's hunt changes automatically.
 */

import supabase from '../shared/supabase.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('ORACLE:CONFIG');

/**
 * Loads the active configuration for a project from the database.
 * Merges database config with Oracle-specific defaults.
 * 
 * @param {string} projectSlug - The project identifier
 * @returns {Object} The merged configuration object
 */
export async function loadConfig(projectSlug) {
  log.info(`Loading config for project: ${projectSlug}`);

  // Get the active config from the database
  const { data, error } = await supabase.rpc('get_active_config', {
    p_project_slug: projectSlug,
  });

  if (error || !data) {
    log.fatal('Failed to load project config', error?.message);
    throw new Error(`Config load failed for ${projectSlug}: ${error?.message || 'No config found'}`);
  }

  // Get the active config version ID for event tracking
  const { data: configRow } = await supabase
    .from('project_configs')
    .select('id, active_version_number')
    .eq('project_slug', projectSlug)
    .single();

  let configVersionId = null;
  if (configRow) {
    const { data: versionRow } = await supabase
      .from('project_config_versions')
      .select('id')
      .eq('project_config_id', configRow.id)
      .eq('version_number', configRow.active_version_number)
      .single();
    configVersionId = versionRow?.id || null;
  }

  // Merge with Oracle operational defaults
  const config = {
    ...data,
    _meta: {
      projectSlug,
      configVersionId,
      loadedAt: new Date().toISOString(),
    },
    oracle: {
      daily_budget: data.oracle?.daily_budget ?? 50,
      completeness_threshold: data.oracle?.completeness_threshold ?? 0.4,
      max_reviews_per_place: data.oracle?.max_reviews_per_place ?? 5,
      competitive_radius_meters: data.oracle?.competitive_radius_meters ?? 1000,
      competitive_threshold: data.oracle?.competitive_threshold ?? 5,
      llm_temperature: data.oracle?.llm_temperature ?? 0.1,
      llm_max_retries: data.oracle?.llm_max_retries ?? 1,
      llm_confidence_revalidation_threshold: data.oracle?.llm_confidence_revalidation_threshold ?? 0.8,
      request_delay_ms: data.oracle?.request_delay_ms ?? { min: 1500, max: 4000 },
      rate_limit_backoff_ms: data.oracle?.rate_limit_backoff_ms ?? [30000, 120000, 480000],
      source_trust_levels: data.oracle?.source_trust_levels ?? {
        GOOGLE_MAPS: 1.0,
        ZOMATO: 0.85,
        JUSTDIAL: 0.7,
        MANUAL: 1.0,
        OTHER: 0.6,
      },
      ...(data.oracle || {}),
    },
  };

  log.info('Config loaded successfully', {
    product: config.product?.name,
    targets: config.target_audience?.geographic_targets?.length,
    angles: config.angles?.length,
    signals: config.signals?.hunt_list?.length,
    budget: config.oracle.daily_budget,
  });

  return config;
}

export default loadConfig;
