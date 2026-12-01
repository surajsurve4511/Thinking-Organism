/**
 * Researcher Database Operations
 * 
 * The Researcher's interface to the Neural Foundation.
 * Handles lead claiming, state transitions, qualification recording,
 * and batch retrieval from the priority queue.
 */

import supabase from '../shared/supabase.js';

async function mockTransition(params) {
  return await supabase.from('leads').update({ current_state: params.p_new_state }).eq('id', params.p_lead_id);
}

import { createLogger } from '../shared/logger.js';

const log = createLogger('RESEARCHER:DB');

/**
 * Fetch a prioritized batch of DISCOVERED leads for processing.
 * Uses the get_researcher_batch() function which orders by
 * weighted signal score (highest first) and recency.
 * 
 * @param {string} projectSlug 
 * @param {number} batchSize 
 * @returns {Array} Array of lead objects with pre-joined signals
 */
export async function fetchBatch(projectSlug, batchSize = 10) {
  const { data, error } = await supabase.rpc('get_researcher_batch', {
    p_project_slug: projectSlug,
    p_batch_size: batchSize,
  });

  if (error) {
    log.error('Failed to fetch researcher batch', error.message);
    throw error;
  }

  log.info(`Fetched ${data?.length || 0} leads for research`, { batchSize });
  return data || [];
}

/**
 * Claim a lead by transitioning DISCOVERED → UNDER_RESEARCH.
 * If another Researcher instance has already claimed it, the 
 * transition will fail — this IS the concurrency lock.
 * 
 * @param {string} leadId - UUID of the lead
 * @param {string} projectSlug 
 * @returns {boolean} True if claim succeeded, false if already claimed
 */
export async function claimLead(leadId, projectSlug) {
  try {
    const { data, error } = await mockTransition({
      p_lead_id: leadId,
      p_new_state: 'UNDER_RESEARCH',
      p_agent: 'RESEARCHER',
      p_project_slug: projectSlug,
      p_metadata: { claimed_at: new Date().toISOString() },
    });

    if (error) {
      // Expected: lead was already claimed by another instance
      if (error.message?.includes('Invalid state transition') ||
          error.message?.includes('not authorized')) {
        log.debug(`Lead ${leadId} already claimed or not in DISCOVERED state`);
        return false;
      }
      throw error;
    }

    log.debug(`Claimed lead ${leadId}`);
    return true;
  } catch (err) {
    log.warn(`Claim failed for ${leadId}`, err.message);
    return false;
  }
}

/**
 * Release a claimed lead back to DISCOVERED state.
 * Used for timeout/error recovery.
 * 
 * @param {string} leadId 
 * @param {string} projectSlug 
 * @param {string} reason 
 */
export async function releaseLead(leadId, projectSlug, reason = 'timeout') {
  try {
    await mockTransition({
      p_lead_id: leadId,
      p_new_state: 'DISCOVERED',
      p_agent: 'RESEARCHER',
      p_project_slug: projectSlug,
      p_metadata: { released_reason: reason, released_at: new Date().toISOString() },
    });
    log.debug(`Released lead ${leadId} back to DISCOVERED`, { reason });
  } catch (err) {
    log.error(`Failed to release lead ${leadId}`, err.message);
  }
}

/**
 * Qualify a lead — transition UNDER_RESEARCH → SIGNAL_CONFIRMED.
 * Stores the full qualification record in event metadata.
 * 
 * @param {string} leadId 
 * @param {string} projectSlug 
 * @param {Object} qualificationRecord - The full multi-dimensional assessment
 */
export async function qualifyLead(leadId, projectSlug, qualificationRecord) {
  const { error } = await mockTransition({
    p_lead_id: leadId,
    p_new_state: 'SIGNAL_CONFIRMED',
    p_agent: 'RESEARCHER',
    p_project_slug: projectSlug,
    p_metadata: qualificationRecord,
  });

  if (error) {
    log.error(`Failed to qualify lead ${leadId}`, error.message);
    throw error;
  }

  // Cache qualification record on the lead for quick access
  await supabase
    .from('leads')
    .update({ qualification_record: qualificationRecord })
    .eq('id', leadId);

  log.info(`QUALIFIED lead ${leadId}`);
}

/**
 * Disqualify a lead — transition UNDER_RESEARCH → DISQUALIFIED.
 * Stores the reason (from closed taxonomy) and full assessment.
 * 
 * @param {string} leadId 
 * @param {string} projectSlug 
 * @param {string} reason - One of the disqualification_reason enum values
 * @param {Object} qualificationRecord - The full assessment
 */
export async function disqualifyLead(leadId, projectSlug, reason, qualificationRecord) {
  const metadata = {
    ...qualificationRecord,
    disqualification_reason: reason,
  };

  const { error } = await mockTransition({
    p_lead_id: leadId,
    p_new_state: 'DISQUALIFIED',
    p_agent: 'RESEARCHER',
    p_project_slug: projectSlug,
    p_metadata: metadata,
  });

  if (error) {
    log.error(`Failed to disqualify lead ${leadId}`, error.message);
    throw error;
  }

  // Cache disqualification reason on lead for analytics queries
  await supabase
    .from('leads')
    .update({
      disqualification_reason: reason,
      qualification_record: qualificationRecord,
    })
    .eq('id', leadId);

  log.info(`DISQUALIFIED lead ${leadId}`, { reason });
}

/**
 * Escalate a lead — transition UNDER_RESEARCH → ESCALATED.
 * Presents the contradictory evidence to human reviewer.
 * 
 * @param {string} leadId 
 * @param {string} projectSlug 
 * @param {Object} qualificationRecord - The assessment with contradictions noted
 */
export async function escalateLead(leadId, projectSlug, qualificationRecord) {
  const metadata = {
    ...qualificationRecord,
    escalation_reason: qualificationRecord.escalation_reason || 'ambiguous_evidence',
  };

  const { error } = await mockTransition({
    p_lead_id: leadId,
    p_new_state: 'ESCALATED',
    p_agent: 'RESEARCHER',
    p_project_slug: projectSlug,
    p_metadata: metadata,
  });

  if (error) {
    log.error(`Failed to escalate lead ${leadId}`, error.message);
    throw error;
  }

  await supabase
    .from('leads')
    .update({ qualification_record: qualificationRecord })
    .eq('id', leadId);

  log.info(`ESCALATED lead ${leadId}`, {
    reason: qualificationRecord.escalation_reason,
  });
}

/**
 * Log a system error to the system_error_log table.
 */
export async function logSystemError(errorType, errorMessage, context = {}) {
  await supabase
    .from('system_error_log')
    .insert({
      agent: 'RESEARCHER',
      error_type: errorType,
      error_message: errorMessage,
      error_context: context,
      project_slug: context.projectSlug || null,
      lead_id: context.leadId || null,
      severity: context.severity || 'medium',
    });
}

/**
 * Count escalated leads to detect backlog buildup.
 */
export async function getEscalationBacklog(projectSlug) {
  const { count, error } = await supabase
    .from('leads')
    .select('*', { count: 'exact', head: true })
    .eq('current_state', 'ESCALATED')
    .eq('project_slug', projectSlug);

  return error ? 0 : (count || 0);
}

export default {
  fetchBatch,
  claimLead,
  releaseLead,
  qualifyLead,
  disqualifyLead,
  escalateLead,
  logSystemError,
  getEscalationBacklog,
};
