/**
 * Sniper Database Operations
 * 
 * Handles queue retrieval, message storage in lead_messages,
 * state transitions, and quality gate failure logging.
 */

import supabase from '../shared/supabase.js';

async function mockTransition(params) {
  return await supabase.from('leads').update({ current_state: params.p_new_state }).eq('id', params.p_lead_id);
}

import { createLogger } from '../shared/logger.js';

const log = createLogger('SNIPER:DB');

/**
 * Fetch a batch of ATTACK_PLAN_READY leads from the sniper queue.
 */
export async function fetchBatch(projectSlug, batchSize = 5) {
  const { data, error } = await supabase
    .from('v_sniper_queue')
    .select('*')
    .limit(batchSize);

  if (error) {
    log.error('Failed to fetch sniper batch', error.message);
    throw error;
  }

  log.info(`Fetched ${data?.length || 0} leads for copy drafting`);
  return data || [];
}

/**
 * Store a drafted message in lead_messages.
 * 
 * @param {Object} message - { lead_id, project_slug, touchpoint_number, channel, 
 *   angle_type, subject_line, message_body, personalization_level, 
 *   human_authenticity_score, config_version_id, quality_gate_details, metadata }
 * @returns {string} The inserted message ID
 */
export async function storeMessage(message) {
  const { data, error } = await supabase
    .from('lead_messages')
    .insert({
      lead_id: message.lead_id,
      project_slug: message.project_slug,
      touchpoint_number: message.touchpoint_number,
      channel: message.channel,
      angle_type: message.angle_type,
      subject_line: message.subject_line || null,
      message_content: message.message_body,
      personalization_level: message.personalization_level || 'MEDIUM',
      human_authenticity_score: message.human_authenticity_score,
      quality_gate_passed: message.quality_gate_passed ?? true,
      quality_gate_details: message.quality_gate_details || {},
      config_version_id: message.config_version_id,
      metadata: message.metadata || {},
      signals_referenced: message.signals_referenced || [],
      angle_reasoning: message.angle_reasoning,
    })
    .select('id')
    .single();

  if (error) {
    log.error('Failed to store message', error.message);
    throw error;
  }

  return data.id;
}

/**
 * Store all three touchpoint messages for a lead.
 * Returns array of message IDs.
 */
export async function storeAllTouchpoints(messages) {
  const ids = [];
  for (const msg of messages) {
    const id = await storeMessage(msg);
    ids.push(id);
  }
  return ids;
}

/**
 * Transition lead to COPY_DRAFTED after all messages are stored.
 */
export async function commitDraft(leadId, projectSlug, metadata) {
  const { error } = await mockTransition({
    p_lead_id: leadId,
    p_new_state: 'COPY_DRAFTED',
    p_agent: 'SNIPER',
    p_project_slug: projectSlug,
    p_metadata: metadata,
  });

  if (error) {
    log.error(`Failed to commit draft for ${leadId}`, error.message);
    throw error;
  }

  log.info(`COPY_DRAFTED for ${leadId}`);
}

/**
 * Escalate a lead the Sniper cannot process.
 */
export async function escalateLead(leadId, projectSlug, reason, context = {}) {
  const { error } = await mockTransition({
    p_lead_id: leadId,
    p_new_state: 'ESCALATED',
    p_agent: 'SNIPER',
    p_project_slug: projectSlug,
    p_metadata: {
      escalation_source: 'SNIPER',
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
 * Log a system error.
 */
export async function logSystemError(errorType, errorMessage, context = {}) {
  await supabase
    .from('system_error_log')
    .insert({
      agent: 'SNIPER',
      error_type: errorType,
      error_message: errorMessage,
      error_context: context,
      project_slug: context.projectSlug || null,
      lead_id: context.leadId || null,
      severity: context.severity || 'medium',
    });
}

export default {
  fetchBatch, storeMessage, storeAllTouchpoints,
  commitDraft, escalateLead, logSystemError,
};
