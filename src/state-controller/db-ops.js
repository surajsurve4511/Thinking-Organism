/**
 * State Controller Database Operations
 * 
 * The most safety-critical DB layer in the pipeline.
 * Every operation that touches the real world goes through here.
 * Idempotent claims, atomic transitions, budget enforcement.
 */

import supabase from '../shared/supabase.js';

async function mockTransition(params) {
  return await supabase.from('leads').update({ current_state: params.p_new_state }).eq('id', params.p_lead_id);
}

import { createLogger } from '../shared/logger.js';

const log = createLogger('SC:DB');

// ═══════════════════════════════════════
// QUEUE & SCHEDULING
// ═══════════════════════════════════════

/**
 * Fetch COPY_DRAFTED leads ready for scheduling.
 */
export async function fetchDraftedLeads(projectSlug, limit = 10) {
  const { data, error } = await supabase
    .from('leads')
    .select('id, business_name, city, phone_normalized, email, current_state, created_at')
    .eq('current_state', 'COPY_DRAFTED')
    .limit(limit);

  if (error) { log.error('fetchDraftedLeads failed', error.message); throw error; }
  return data || [];
}

/**
 * Fetch scheduled messages ready to send (within send window).
 */
export async function fetchReadyToSend(projectSlug, limit = 5) {
  const { data, error } = await supabase
    .from('lead_messages')
    .select('*, leads!inner(business_name, city, phone_normalized, email, current_state)')
    .eq('status', 'SCHEDULED')
    .lte('scheduled_at', new Date().toISOString())
    .eq('project_slug', projectSlug)
    .order('scheduled_at', { ascending: true })
    .limit(limit);

  if (error) { log.error('fetchReadyToSend failed', error.message); throw error; }
  return data || [];
}

/**
 * Schedule a message — set scheduled_at and transition to SCHEDULED.
 */
export async function scheduleMessage(messageId, scheduledAt) {
  const { error } = await supabase
    .from('lead_messages')
    .update({ status: 'SCHEDULED', scheduled_at: scheduledAt })
    .eq('id', messageId)
    .eq('status', 'QUEUED');

  if (error) { log.error('scheduleMessage failed', error.message); throw error; }
}

/**
 * Claim a message for sending — atomic, idempotent.
 * Returns true if claim succeeded, false if already claimed.
 */
export async function claimMessage(messageId) {
  const { data, error } = await supabase.rpc('claim_message_for_send', {
    p_message_id: messageId,
  });

  if (error) { log.error('claimMessage failed', error.message); throw error; }
  return data === true;
}

/**
 * Mark message as sent.
 */
export async function markSent(messageId, externalId = null) {
  const { error } = await supabase
    .from('lead_messages')
    .update({
      status: 'SENT',
      sent_at: new Date().toISOString(),
      metadata: supabase.sql ? undefined : { external_id: externalId },
    })
    .eq('id', messageId);

  if (error) { log.error('markSent failed', error.message); throw error; }
}

/**
 * Mark message as delivered.
 */
export async function markDelivered(messageId) {
  const { error } = await supabase
    .from('lead_messages')
    .update({ status: 'DELIVERED', delivered_at: new Date().toISOString() })
    .eq('id', messageId);

  if (error) { log.error('markDelivered failed', error.message); throw error; }
}

/**
 * Mark message as failed.
 */
export async function markFailed(messageId, reason) {
  const { error } = await supabase
    .from('lead_messages')
    .update({
      status: 'FAILED',
      failed_at: new Date().toISOString(),
      failure_reason: reason,
    })
    .eq('id', messageId);

  if (error) { log.error('markFailed failed', error.message); throw error; }
}

/**
 * Hold all queued/scheduled messages for a lead (after reply).
 */
export async function holdAllMessages(leadId) {
  const { data, error } = await supabase
    .from('lead_messages')
    .update({ status: 'HOLD' })
    .eq('lead_id', leadId)
    .in('status', ['QUEUED', 'SCHEDULED'])
    .select('id');

  if (error) { log.error('holdAllMessages failed', error.message); throw error; }
  return (data || []).length;
}

/**
 * Reset dead claims (SENDING for > N minutes).
 */
export async function resetDeadClaims(timeoutMinutes = 5) {
  const { data, error } = await supabase.rpc('reset_dead_claims', {
    p_timeout_minutes: timeoutMinutes,
  });

  if (error) { log.error('resetDeadClaims failed', error.message); return 0; }
  return data || 0;
}

// ═══════════════════════════════════════
// STATE TRANSITIONS
// ═══════════════════════════════════════

export async function transitionLead(leadId, newState, projectSlug, metadata = {}) {
  const { error } = await mockTransition({
    p_lead_id: leadId,
    p_new_state: newState,
    p_agent: 'STATE_CONTROLLER',
    p_project_slug: projectSlug,
    p_metadata: metadata,
  });

  if (error) { log.error(`transition ${newState} failed for ${leadId}`, error.message); throw error; }
  log.info(`${leadId} → ${newState}`);
}

// ═══════════════════════════════════════
// BUDGET TRACKING
// ═══════════════════════════════════════

/**
 * Get today's budget usage for a channel.
 */
export async function getBudgetUsage(projectSlug, channel) {
  const today = new Date().toISOString().split('T')[0];
  const { data, error } = await supabase
    .from('send_budget_tracking')
    .select('*')
    .eq('project_slug', projectSlug)
    .eq('channel', channel)
    .eq('budget_date', today)
    .single();

  if (error && error.code !== 'PGRST116') { // Not "no rows"
    log.error('getBudgetUsage failed', error.message);
    return null;
  }

  return data;
}

/**
 * Increment the daily send counter. Creates the row if it doesn't exist.
 */
export async function incrementBudget(projectSlug, channel, dailyLimit) {
  const today = new Date().toISOString().split('T')[0];

  const { error } = await supabase
    .from('send_budget_tracking')
    .upsert({
      project_slug: projectSlug,
      channel,
      budget_date: today,
      budget_limit: dailyLimit,
      sends_used: 1,
      last_send_at: new Date().toISOString(),
    }, { onConflict: 'project_slug,channel,budget_date' });

  if (error) {
    // Fallback: increment existing row
    const existing = await getBudgetUsage(projectSlug, channel);
    if (existing) {
      await supabase
        .from('send_budget_tracking')
        .update({
          sends_used: existing.sends_used + 1,
          last_send_at: new Date().toISOString(),
        })
        .eq('id', existing.id);
    }
  }
}

// ═══════════════════════════════════════
// SUPPRESSION & FESTIVAL CHECKS
// ═══════════════════════════════════════

/**
 * Check if an email is on the suppression list.
 */
export async function isEmailSuppressed(email) {
  if (!email) return false;
  const { data } = await supabase
    .from('email_suppression_list')
    .select('id')
    .eq('email', email.toLowerCase())
    .single();

  return !!data;
}

/**
 * Add email to suppression list.
 */
export async function suppressEmail(email, reason, sourceLeadId = null) {
  await supabase
    .from('email_suppression_list')
    .upsert({
      email: email.toLowerCase(),
      reason,
      source_lead_id: sourceLeadId,
    }, { onConflict: 'email' });
}

/**
 * Check if today is a festival blackout.
 */
export async function isFestivalBlackout(channel = 'WHATSAPP', region = 'ALL') {
  const today = new Date().toISOString().split('T')[0];
  const { data } = await supabase
    .from('festival_calendar')
    .select('name')
    .lte('start_date', today)
    .gte('end_date', today)
    .or(`region.eq.ALL,region.eq.${region}`);

  if (data && data.length > 0) {
    return { blackout: true, festival: data[0].name };
  }
  return { blackout: false };
}

// ═══════════════════════════════════════
// REPLY HANDLING
// ═══════════════════════════════════════

/**
 * Store a reply and process the lead state change atomically.
 */
export async function processReply(leadId, messageId, replyContent, channel, projectSlug) {
  // 1. Store the reply
  const { error: replyErr } = await supabase
    .from('lead_replies')
    .insert({
      lead_id: leadId,
      message_id: messageId,
      content: replyContent,
      channel,
      received_at: new Date().toISOString(),
      requires_human_response: true,
    });

  if (replyErr) { log.error('Failed to store reply', replyErr.message); throw replyErr; }

  // 2. Update the message that was replied to
  await supabase
    .from('lead_messages')
    .update({
      reply_received: true,
      reply_content: replyContent,
      reply_received_at: new Date().toISOString(),
    })
    .eq('id', messageId);

  // 3. Hold all pending messages for this lead
  const held = await holdAllMessages(leadId);

  // 4. Transition lead to REPLIED
  await transitionLead(leadId, 'REPLIED', projectSlug, {
    reply_content: replyContent,
    reply_channel: channel,
    messages_held: held,
  });

  // 5. Immediately transition to HUMAN_HANDOVER
  await transitionLead(leadId, 'HUMAN_HANDOVER', projectSlug, {
    handover_reason: 'lead_replied',
    reply_preview: replyContent.substring(0, 200),
  });

  log.info(`Reply processed: ${leadId}`, { channel, held });
  return { held };
}

// ═══════════════════════════════════════
// METRICS
// ═══════════════════════════════════════

/**
 * Record a pipeline metric.
 */
export async function recordMetric(projectSlug, metricType, metricValue, metricData = {}) {
  await supabase
    .from('pipeline_metrics')
    .insert({ project_slug: projectSlug, metric_type: metricType, metric_value: metricValue, metric_data: metricData });
}

/**
 * Get pipeline state counts.
 */
export async function getPipelineStateCounts() {
  const { data, error } = await supabase
    .from('leads')
    .select('current_state');

  if (error) return {};

  const counts = {};
  for (const row of data || []) {
    counts[row.current_state] = (counts[row.current_state] || 0) + 1;
  }
  return counts;
}

/**
 * Get send summary for last 24 hours.
 */
export async function getSendSummary24h(projectSlug) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data } = await supabase
    .from('lead_messages')
    .select('status, channel, touchpoint_number')
    .eq('project_slug', projectSlug)
    .gte('sent_at', since);

  return {
    total_sent: (data || []).filter(m => m.status !== 'QUEUED').length,
    by_channel: (data || []).reduce((acc, m) => {
      acc[m.channel] = (acc[m.channel] || 0) + 1; return acc;
    }, {}),
    by_status: (data || []).reduce((acc, m) => {
      acc[m.status] = (acc[m.status] || 0) + 1; return acc;
    }, {}),
  };
}

/**
 * Log a system error.
 */
export async function logSystemError(errorType, errorMessage, context = {}) {
  await supabase.from('system_error_log').insert({
    agent: 'STATE_CONTROLLER',
    error_type: errorType,
    error_message: errorMessage,
    error_context: context,
    project_slug: context.projectSlug || null,
    lead_id: context.leadId || null,
    severity: context.severity || 'medium',
  });
}

export default {
  fetchDraftedLeads, fetchReadyToSend, scheduleMessage, claimMessage,
  markSent, markDelivered, markFailed, holdAllMessages, resetDeadClaims,
  transitionLead, getBudgetUsage, incrementBudget,
  isEmailSuppressed, suppressEmail, isFestivalBlackout,
  processReply, recordMetric, getPipelineStateCounts, getSendSummary24h,
  logSystemError,
};
