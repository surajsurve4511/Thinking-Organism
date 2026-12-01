/**
 * Database Operations — Stages 5 & 6
 * 
 * The Oracle's interface to the Neural Foundation.
 * Handles safe lead insertion (with dedup), signal insertion,
 * duplicate signal detection, and daily budget checking.
 * 
 * The Oracle has NO in-memory state. The database is its only memory.
 */

import supabase from '../shared/supabase.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('ORACLE:DB');

/**
 * Stage 5: Safely insert a lead into the database.
 * Calls the safe_insert_lead() RPC function which handles dedup automatically.
 * 
 * @param {Object} normalized - Normalized lead data from the normalizer
 * @returns {Object} { leadId, wasDuplicate, matchType, duplicateOf, action }
 */
export async function insertLead(normalized) {
  const { data, error } = await supabase.rpc('safe_insert_lead', {
    p_phone_raw: normalized.phone_raw,
    p_business_name: normalized.business_name,
    p_business_type: normalized.business_type,
    p_platform: normalized.platform,
    p_platform_url: normalized.platform_url,
    p_city: normalized.city,
    p_state_region: normalized.state_region,
    p_latitude: normalized.latitude,
    p_longitude: normalized.longitude,
    p_project_slug: normalized.project_slug,
    p_raw_profile: normalized.raw_profile,
    p_owner_name: normalized.owner_name,
    p_email: normalized.email,
  });

  if (error) {
    log.error(`Lead insert failed for ${normalized.business_name}`, error.message);
    throw error;
  }

  const result = data?.[0] || data;
  const outcome = {
    leadId: result.lead_id,
    wasDuplicate: result.was_duplicate,
    matchType: result.duplicate_match_type,
    duplicateOf: result.duplicate_of,
    action: result.action_taken,
  };

  if (outcome.wasDuplicate) {
    log.info(`Duplicate detected: ${normalized.business_name}`, {
      type: outcome.matchType,
      existingId: outcome.duplicateOf,
    });
  } else {
    log.info(`New lead created: ${normalized.business_name}`, {
      id: outcome.leadId,
    });

    // Update extra fields that safe_insert_lead doesn't handle
    if (normalized.google_place_id || normalized.google_rating != null) {
      await supabase
        .from('leads')
        .update({
          google_place_id: normalized.google_place_id,
          google_rating: normalized.google_rating,
          google_review_count: normalized.google_review_count,
          website_url: normalized.website_url,
          address_raw: normalized.address_raw,
          pincode: normalized.pincode,
        })
        .eq('id', outcome.leadId);
    }
  }

  return outcome;
}

/**
 * Stage 6: Insert a pain signal for a lead.
 * Checks for duplicate signals before inserting.
 * 
 * @param {string} leadId - UUID of the lead
 * @param {Object} signal - Extracted signal data
 * @param {Object} sourceInfo - { platform, url, trust }
 * @returns {Object|null} Inserted signal record, or null if duplicate
 */
export async function insertSignal(leadId, signal, sourceInfo) {
  // Duplicate signal check: same type + source + overlapping evidence
  const { data: existing } = await supabase
    .from('lead_signals')
    .select('id, raw_evidence')
    .eq('lead_id', leadId)
    .eq('signal_type', signal.signal_type)
    .eq('source_platform', sourceInfo.platform);

  if (existing && existing.length > 0) {
    // Check if any existing signal has overlapping evidence
    const newEvidence = (signal.raw_evidence || '').toLowerCase();
    const isDuplicate = existing.some(e => {
      const existingEvidence = (e.raw_evidence || '').toLowerCase();
      // Check for significant overlap (more than 50% of words match)
      const newWords = new Set(newEvidence.split(/\s+/).filter(w => w.length > 3));
      const existingWords = new Set(existingEvidence.split(/\s+/).filter(w => w.length > 3));
      const intersection = [...newWords].filter(w => existingWords.has(w));
      return intersection.length / Math.max(newWords.size, 1) > 0.5;
    });

    if (isDuplicate) {
      log.debug(`Duplicate signal skipped`, {
        leadId,
        type: signal.signal_type,
      });
      return null;
    }
  }

  // Insert the new signal
  const { data: inserted, error } = await supabase
    .from('lead_signals')
    .insert({
      lead_id: leadId,
      signal_type: signal.signal_type,
      signal_subtype: signal.signal_subtype || null,
      source_platform: sourceInfo.platform,
      source_url: sourceInfo.url || null,
      confidence_score: Math.min(Math.max(signal.confidence, 0), 1),
      priority_weight: signal.priority_weight || 5,
      raw_evidence: signal.raw_evidence,
      structured_data: {
        review_rating: signal.review_rating,
        review_index: signal.review_index,
        extraction_method: 'llm_ollama',
        revalidated: signal._revalidated || 'none',
        fuzzy_match: signal._fuzzyMatch || false,
      },
      evidence_date: signal.evidence_date || null,
    })
    .select('id')
    .single();

  if (error) {
    log.error('Signal insert failed', { leadId, error: error.message });
    return null;
  }

  log.debug(`Signal inserted`, {
    id: inserted.id,
    type: signal.signal_type,
    confidence: signal.confidence,
  });

  return inserted;
}

/**
 * Insert a competitive pressure signal.
 * Generated from nearby search, not from LLM extraction.
 * 
 * @param {string} leadId - UUID of the lead
 * @param {number} competitorCount - Number of similar businesses nearby
 * @param {Array} competitors - List of competitor names
 * @param {Object} sourceInfo - Source metadata
 */
export async function insertCompetitivePressureSignal(leadId, competitorCount, competitors, sourceInfo) {
  // Build evidence text
  const topCompetitors = competitors
    .slice(0, 5)
    .map(c => `${c.name} (${c.rating || 'N/A'}★)`)
    .join(', ');

  const evidence = `${competitorCount} similar businesses within 1km radius. ` +
    `Top competitors: ${topCompetitors}`;

  return insertSignal(leadId, {
    signal_type: 'COMPETITOR_MENTION',
    signal_subtype: 'high_density_competition',
    confidence: Math.min(competitorCount / 10, 0.95),
    raw_evidence: evidence,
    priority_weight: Math.min(competitorCount, 8),
  }, sourceInfo);
}

/**
 * Insert a low digital presence signal.
 * Detected by absence of website and limited online footprint.
 */
export async function insertLowDigitalPresenceSignal(leadId, business, sourceInfo) {
  if (business.website_url) return null; // Has a website, skip

  const evidence = `Business "${business.business_name}" has no website. ` +
    `Found only on ${sourceInfo.platform}. ` +
    `Rating: ${business.google_rating || 'N/A'}, ` +
    `Reviews: ${business.google_review_count || 0}.`;

  return insertSignal(leadId, {
    signal_type: 'TECH_ADOPTION_SIGNAL',
    signal_subtype: 'no_online_ordering',
    confidence: 0.7,
    raw_evidence: evidence,
    priority_weight: 5,
  }, sourceInfo);
}

/**
 * Insert a low rating signal for businesses with consistently poor reviews.
 */
export async function insertLowRatingSignal(leadId, business, sourceInfo) {
  if (!business.google_rating || business.google_rating >= 3.5) return null;

  const evidence = `Business "${business.business_name}" has a ${business.google_rating}/5 ` +
    `rating from ${business.google_review_count || 0} reviews on Google Maps. ` +
    `This is below the 3.5 threshold indicating persistent quality issues.`;

  return insertSignal(leadId, {
    signal_type: 'LOW_RATING',
    signal_subtype: 'consistently_low',
    confidence: Math.min(0.5 + (business.google_review_count || 0) / 100, 0.9),
    raw_evidence: evidence,
    priority_weight: 6,
  }, sourceInfo);
}

/**
 * Check how many leads have been discovered today for this project.
 * Used for daily budget enforcement.
 */
export async function getDailyLeadCount(projectSlug) {
  const { data, error } = await supabase.rpc('get_daily_lead_count', {
    p_project_slug: projectSlug,
  });

  if (error) {
    log.error('Failed to get daily lead count', error.message);
    return 0;
  }

  return data || 0;
}

/**
 * Create an Oracle run record for tracking.
 */
export async function createOracleRun(projectSlug, configVersionId) {
  const { data, error } = await supabase
    .from('oracle_runs')
    .insert({
      project_slug: projectSlug,
      config_version_id: configVersionId,
      status: 'running',
    })
    .select('id')
    .single();

  if (error) {
    log.error('Failed to create oracle run', error.message);
    return null;
  }

  return data.id;
}

/**
 * Update an Oracle run record with final stats.
 */
export async function updateOracleRun(runId, status, stats, errorMessage = null) {
  const update = {
    status,
    stats,
    completed_at: new Date().toISOString(),
  };

  if (errorMessage) {
    update.error_message = errorMessage;
  }

  const { error } = await supabase
    .from('oracle_runs')
    .update(update)
    .eq('id', runId);

  if (error) {
    log.error('Failed to update oracle run', error.message);
  }
}

/**
 * Log a system error to the system_error_log table.
 */
export async function logSystemError(agent, errorType, errorMessage, context = {}) {
  const { error } = await supabase
    .from('system_error_log')
    .insert({
      agent,
      error_type: errorType,
      error_message: errorMessage,
      error_context: context,
      project_slug: context.projectSlug || null,
      lead_id: context.leadId || null,
      severity: context.severity || 'medium',
    });

  if (error) {
    log.error('Failed to log system error', error.message);
  }
}

export default {
  insertLead,
  insertSignal,
  insertCompetitivePressureSignal,
  insertLowDigitalPresenceSignal,
  insertLowRatingSignal,
  getDailyLeadCount,
  createOracleRun,
  updateOracleRun,
  logSystemError,
};
