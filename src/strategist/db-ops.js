/**
 * Strategist Database Operations
 * 
 * Handles batch retrieval from the strategist queue,
 * full input package loading, state transitions, and
 * stale qualification detection.
 */

import supabase from '../shared/supabase.js';

async function mockTransition(params) {
  return await supabase.from('leads').update({ current_state: params.p_new_state }).eq('id', params.p_lead_id);
}

import { createLogger } from '../shared/logger.js';

const log = createLogger('STRATEGIST:DB');

/**
 * Fetch a prioritized batch of SIGNAL_CONFIRMED leads.
 * Ordered by weighted signal score and qualification recency.
 * 
 * @param {string} projectSlug 
 * @param {number} batchSize 
 * @returns {Array} Leads ready for strategy
 */
export async function fetchBatch(projectSlug, batchSize = 5) {
  const { data, error } = await supabase
    .from('v_strategist_queue')
    .select('*')
    .limit(batchSize);

  if (error) {
    log.error('Failed to fetch strategist batch', error.message);
    throw error;
  }

  // Filter to requested project by checking qualification record
  const projectLeads = (data || []).filter(lead => {
    const qr = lead.qualification_record;
    const slug = qr?._meta?.projectSlug || qr?.signal_quality?.project_slug;
    return !slug || slug === projectSlug;
  });

  log.info(`Fetched ${projectLeads.length} leads for strategy`);
  return projectLeads;
}

/**
 * Load the full strategist input package for a lead.
 * Returns lead identity, all signals, and qualification event metadata.
 * 
 * @param {string} leadId - UUID
 * @returns {Object} Complete input package
 */
export async function loadPackage(leadId) {
  const { data, error } = await supabase.rpc('get_strategist_package', {
    p_lead_id: leadId,
  });

  if (error) {
    log.error(`Failed to load package for ${leadId}`, error.message);
    throw error;
  }

  return data;
}

/**
 * Transition a lead to ATTACK_PLAN_READY with the Attack Plan in metadata.
 * 
 * @param {string} leadId 
 * @param {string} projectSlug 
 * @param {Object} attackPlan - The complete Attack Plan document
 */
export async function commitAttackPlan(leadId, projectSlug, attackPlan) {
  const { error } = await mockTransition({
    p_lead_id: leadId,
    p_new_state: 'ATTACK_PLAN_READY',
    p_agent: 'STRATEGIST',
    p_project_slug: projectSlug,
    p_metadata: attackPlan,
  });

  if (error) {
    log.error(`Failed to commit attack plan for ${leadId}`, error.message);
    throw error;
  }

  log.info(`Attack plan committed for ${leadId}`, {
    angle: attackPlan.selected_angle,
    confidence: attackPlan.confidence_level,
  });
}

/**
 * Escalate a lead that the Strategist cannot process.
 * Reasons: stale qualification, LLM failure, insufficient evidence.
 * 
 * @param {string} leadId 
 * @param {string} projectSlug 
 * @param {string} reason 
 * @param {Object} context 
 */
export async function escalateLead(leadId, projectSlug, reason, context = {}) {
  const { error } = await mockTransition({
    p_lead_id: leadId,
    p_new_state: 'ESCALATED',
    p_agent: 'STRATEGIST',
    p_project_slug: projectSlug,
    p_metadata: {
      escalation_source: 'STRATEGIST',
      escalation_reason: reason,
      ...context,
    },
  });

  if (error) {
    log.error(`Failed to escalate lead ${leadId}`, error.message);
    throw error;
  }

  log.info(`Escalated lead ${leadId}`, { reason });
}

/**
 * Send a lead back to SIGNAL_CONFIRMED for Researcher re-validation.
 * Used for stale qualifications (>7 days old).
 * Note: we can't easily go backwards so we escalate instead.
 */
export async function requestRevalidation(leadId, projectSlug, reason) {
  // Escalate with revalidation flag — human or Researcher picks it up
  return escalateLead(leadId, projectSlug, `revalidation_needed: ${reason}`, {
    revalidation_requested: true,
    original_state: 'SIGNAL_CONFIRMED',
  });
}

/**
 * Log a system error.
 */
export async function logSystemError(errorType, errorMessage, context = {}) {
  await supabase
    .from('system_error_log')
    .insert({
      agent: 'STRATEGIST',
      error_type: errorType,
      error_message: errorMessage,
      error_context: context,
      project_slug: context.projectSlug || null,
      lead_id: context.leadId || null,
      severity: context.severity || 'medium',
    });
}

export default {
  fetchBatch,
  loadPackage,
  commitAttackPlan,
  escalateLead,
  requestRevalidation,
  logSystemError,
};
