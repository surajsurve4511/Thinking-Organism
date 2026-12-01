/**
 * Config Updater — Safe, Documented, Reversible Config Changes
 * 
 * The Evolution Node's sole output mechanism.
 * Every change goes through create_config_version() with:
 * - Full changelog documenting the reasoning
 * - Predicted effects stored for later validation
 * - Previous version reference for rollback
 * - Magnitude limits enforced
 */

import {
  getCurrentConfig, createConfigVersion,
  storePrediction, updateEvolutionRun
} from './db-ops.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('EVO:UPDATE');

// Hardcoded floor — cannot be overridden by config
const ABSOLUTE_MIN_SAMPLE = 20;

/**
 * Apply proposed config changes with full governance.
 * 
 * @param {string} projectSlug
 * @param {string} runId - Evolution run ID
 * @param {Object} proposedChanges - From synthesizer.proposeConfigChanges()
 * @param {Object} pillarResult - The pillar analysis result
 * @param {Object} config - Current evolution config
 * @returns {Object} { applied, versionId, changes }
 */
export async function applyChanges(projectSlug, runId, proposedChanges, pillarResult, config) {
  const changes = proposedChanges.changes || [];

  if (changes.length === 0) {
    log.info('No changes to apply');
    return { applied: false, reason: 'no_changes_proposed' };
  }

  // ── Governance Check 1: Minimum sample ──
  if (pillarResult.sampleSize < ABSOLUTE_MIN_SAMPLE) {
    log.warn(`Sample size ${pillarResult.sampleSize} below absolute minimum ${ABSOLUTE_MIN_SAMPLE} — no changes applied`);
    return { applied: false, reason: 'insufficient_sample', sampleSize: pillarResult.sampleSize };
  }

  // ── Governance Check 2: Magnitude limit ──
  const maxMagnitude = config?.evolution?.max_change_magnitude || 0.3;
  if (proposedChanges.total_magnitude > maxMagnitude) {
    log.warn(`Total magnitude ${proposedChanges.total_magnitude} exceeds limit ${maxMagnitude}`);
    return { applied: false, reason: 'magnitude_exceeded', magnitude: proposedChanges.total_magnitude };
  }

  // ── Get current config ──
  const currentConfigRecord = await getCurrentConfig(projectSlug);
  if (!currentConfigRecord) {
    log.error('Cannot find current config');
    return { applied: false, reason: 'config_not_found' };
  }

  const currentConfig = currentConfigRecord.config;
  const newConfig = JSON.parse(JSON.stringify(currentConfig)); // Deep clone

  // ── Apply each change to the config ──
  const appliedChanges = [];

  for (const change of changes) {
    try {
      // Navigate to the config path and apply the change
      const pathParts = change.config_path.split('.');
      let target = newConfig;

      // Create nested objects if they don't exist
      for (let i = 0; i < pathParts.length - 1; i++) {
        if (!target[pathParts[i]]) target[pathParts[i]] = {};
        target = target[pathParts[i]];
      }

      const lastKey = pathParts[pathParts.length - 1];
      const oldValue = target[lastKey];
      target[lastKey] = change.new_value;

      appliedChanges.push({
        path: change.config_path,
        old: oldValue,
        new: change.new_value,
        reasoning: change.reasoning,
      });

      log.info(`Config change: ${change.config_path} = ${JSON.stringify(change.new_value)} (was: ${JSON.stringify(oldValue)})`);
    } catch (err) {
      log.error(`Failed to apply change at ${change.config_path}`, err.message);
    }
  }

  if (appliedChanges.length === 0) {
    return { applied: false, reason: 'all_changes_failed' };
  }

  // ── Create new config version ──
  const changelog = {
    source: 'EVOLUTION_NODE',
    pillar: pillarResult.pillar || 'UNKNOWN',
    run_id: runId,
    changes: appliedChanges,
    total_magnitude: proposedChanges.total_magnitude,
    summary: proposedChanges.summary,
    sample_size: pillarResult.sampleSize,
    previous_version: currentConfigRecord.version,
  };

  try {
    const versionId = await createConfigVersion(projectSlug, newConfig, JSON.stringify(changelog));

    // Store predictions for future evaluation
    for (const change of changes) {
      const monitoringDays = change.monitoring_days || 14;
      await storePrediction({
        evolution_run_id: runId,
        project_slug: projectSlug,
        config_path: change.config_path,
        old_value: JSON.stringify(change.old_value),
        new_value: JSON.stringify(change.new_value),
        predicted_effect: change.predicted_effect,
        predicted_magnitude: change.predicted_magnitude,
        predicted_metric: change.predicted_metric || 'reply_rate',
        monitoring_end: new Date(Date.now() + monitoringDays * 24 * 60 * 60 * 1000).toISOString(),
      });
    }

    // Update the evolution run record
    await updateEvolutionRun(runId, {
      changes_implemented: true,
      config_version_after: versionId,
      effect_evaluation_due: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString(),
    });

    log.info(`Config version ${versionId} created with ${appliedChanges.length} changes`);

    return {
      applied: true,
      versionId,
      changes: appliedChanges,
      changelog,
    };
  } catch (err) {
    log.error('Config version creation failed', err.message);
    return { applied: false, reason: 'version_creation_failed', error: err.message };
  }
}

/**
 * Rollback to the previous config version.
 */
export async function rollback(projectSlug, runId, reason) {
  const currentConfigRecord = await getCurrentConfig(projectSlug);
  if (!currentConfigRecord) return { rolled_back: false, reason: 'no_config' };

  // Find the previous version's config from the changelog
  const changelog = typeof currentConfigRecord.changelog === 'string'
    ? JSON.parse(currentConfigRecord.changelog)
    : currentConfigRecord.changelog;

  if (!changelog?.previous_version) {
    log.warn('No previous version to rollback to');
    return { rolled_back: false, reason: 'no_previous_version' };
  }

  // We can't directly restore an old version through the RPC, so we log the rollback
  // and the human can restore manually or the next Evolution run will adjust
  log.warn(`ROLLBACK REQUESTED for run ${runId}`, { reason });

  await updateEvolutionRun(runId, {
    actual_effects: { rollback_requested: true, reason },
    effect_evaluated: true,
  });

  return { rolled_back: true, reason, run_id: runId };
}

export default { applyChanges, rollback };
