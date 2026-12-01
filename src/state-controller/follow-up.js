/**
 * Follow-Up Manager — Temporal Cadence Logic
 * 
 * Manages the follow-up sequence:
 *   Day 0: Touchpoint 1 (CONTACTED)
 *   Day 2: Follow-up 1 (FOLLOW_UP_1_SENT)
 *   Day 6: Follow-up 2 (FOLLOW_UP_2_SENT)
 * 
 * Timing is from DELIVERY confirmation, not send execution.
 * A message that failed to deliver does not start the clock.
 * 
 * Checks for reply before every follow-up.
 * Manages dormant re-engagement.
 */

import { calculateFollowUpTime } from './scheduler.js';
import {
  scheduleMessage, transitionLead, fetchReadyToSend,
  logSystemError
} from './db-ops.js';
import supabase from '../shared/supabase.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('SC:FOLLOW');

/**
 * Default follow-up cadence (business days after delivery).
 */
const DEFAULT_CADENCE = {
  followup_1_days: 2,
  followup_2_days: 4, // 4 days after TP1 = 6 days total
};

/**
 * Check for leads that need follow-up scheduling.
 * Called periodically by the main loop.
 */
export async function processFollowUps(projectSlug, config) {
  const cadence = config?.state_controller?.cadence || DEFAULT_CADENCE;

  // Find leads in CONTACTED state whose TP1 was delivered
  await scheduleFollowUp1(projectSlug, cadence, config);

  // Find leads in FOLLOW_UP_1_SENT whose TP2 was delivered
  await scheduleFollowUp2(projectSlug, cadence, config);

  // Find leads in FOLLOW_UP_2_SENT — check for completion
  await processCompletedSequences(projectSlug, config);

  // Dormant re-engagement
  await processDormantReEngagement(projectSlug, config);
}

/**
 * Schedule Follow-up 1 for CONTACTED leads with delivered TP1.
 */
async function scheduleFollowUp1(projectSlug, cadence, config) {
  // Find CONTACTED leads
  const { data: leads } = await supabase
    .from('leads')
    .select('id, business_name')
    .eq('current_state', 'CONTACTED');

  if (!leads || leads.length === 0) return;

  for (const lead of leads) {
    // Check if TP1 was delivered
    const { data: tp1 } = await supabase
      .from('lead_messages')
      .select('id, delivered_at, status')
      .eq('lead_id', lead.id)
      .eq('touchpoint_number', 1)
      .single();

    if (!tp1 || tp1.status !== 'DELIVERED' || !tp1.delivered_at) continue;

    // Check if TP2 already exists and is scheduled/sent
    const { data: tp2 } = await supabase
      .from('lead_messages')
      .select('id, status, scheduled_at')
      .eq('lead_id', lead.id)
      .eq('touchpoint_number', 2)
      .single();

    if (!tp2) continue; // No TP2 draft available (graceful degradation)
    if (tp2.status !== 'QUEUED') continue; // Already scheduled

    // Check for reply since TP1
    const { data: replies } = await supabase
      .from('lead_replies')
      .select('id')
      .eq('lead_id', lead.id)
      .limit(1);

    if (replies && replies.length > 0) {
      log.info(`Skipping follow-up 1 for ${lead.business_name} — reply received`);
      continue;
    }

    // Calculate follow-up time
    const sendTime = await calculateFollowUpTime(
      new Date(tp1.delivered_at),
      cadence.followup_1_days,
      'WHATSAPP', // Use same channel as TP1
      config
    );

    await scheduleMessage(tp2.id, sendTime.toISOString());
    await transitionLead(lead.id, 'FOLLOW_UP_1_SCHEDULED', projectSlug, {
      scheduled_at: sendTime.toISOString(),
      days_after_delivery: cadence.followup_1_days,
    });

    log.info(`Follow-up 1 scheduled for ${lead.business_name}`, {
      sendAt: sendTime.toISOString(),
    });
  }
}

/**
 * Schedule Follow-up 2 for leads with delivered TP2.
 */
async function scheduleFollowUp2(projectSlug, cadence, config) {
  const { data: leads } = await supabase
    .from('leads')
    .select('id, business_name')
    .eq('current_state', 'FOLLOW_UP_1_SENT');

  if (!leads || leads.length === 0) return;

  for (const lead of leads) {
    const { data: tp2 } = await supabase
      .from('lead_messages')
      .select('id, delivered_at, status')
      .eq('lead_id', lead.id)
      .eq('touchpoint_number', 2)
      .single();

    if (!tp2 || tp2.status !== 'DELIVERED' || !tp2.delivered_at) continue;

    const { data: tp3 } = await supabase
      .from('lead_messages')
      .select('id, status')
      .eq('lead_id', lead.id)
      .eq('touchpoint_number', 3)
      .single();

    if (!tp3) continue;
    if (tp3.status !== 'QUEUED') continue;

    // Check for reply
    const { data: replies } = await supabase
      .from('lead_replies')
      .select('id')
      .eq('lead_id', lead.id)
      .limit(1);

    if (replies && replies.length > 0) continue;

    const sendTime = await calculateFollowUpTime(
      new Date(tp2.delivered_at),
      cadence.followup_2_days,
      'WHATSAPP',
      config
    );

    await scheduleMessage(tp3.id, sendTime.toISOString());
    await transitionLead(lead.id, 'FOLLOW_UP_2_SCHEDULED', projectSlug, {
      scheduled_at: sendTime.toISOString(),
    });

    log.info(`Follow-up 2 scheduled for ${lead.business_name}`);
  }
}

/**
 * Process completed sequences — leads that received all 3 touchpoints
 * with no reply. Transition to DORMANT.
 */
async function processCompletedSequences(projectSlug, config) {
  const dormantAfterDays = config?.state_controller?.dormant_after_days || 7;

  const { data: leads } = await supabase
    .from('leads')
    .select('id, business_name')
    .eq('current_state', 'FOLLOW_UP_2_SENT');

  if (!leads || leads.length === 0) return;

  for (const lead of leads) {
    // Check if enough time has passed since TP3 delivery
    const { data: tp3 } = await supabase
      .from('lead_messages')
      .select('delivered_at')
      .eq('lead_id', lead.id)
      .eq('touchpoint_number', 3)
      .single();

    if (!tp3?.delivered_at) continue;

    const daysSince = (Date.now() - new Date(tp3.delivered_at).getTime()) / (1000 * 60 * 60 * 24);
    if (daysSince < dormantAfterDays) continue;

    // Check for reply one last time
    const { data: replies } = await supabase
      .from('lead_replies')
      .select('id')
      .eq('lead_id', lead.id)
      .limit(1);

    if (replies && replies.length > 0) continue;

    await transitionLead(lead.id, 'DORMANT', projectSlug, {
      reason: 'sequence_completed_no_reply',
      touchpoints_delivered: 3,
      days_since_last: Math.round(daysSince),
    });

    log.info(`${lead.business_name} → DORMANT (no reply after 3 touchpoints)`);
  }
}

/**
 * Re-engage dormant leads after the configured period.
 */
async function processDormantReEngagement(projectSlug, config) {
  const reEngageDays = config?.state_controller?.dormant_reengage_days || 45;

  const { data: leads } = await supabase
    .from('leads')
    .select('id, business_name')
    .eq('current_state', 'DORMANT');

  if (!leads || leads.length === 0) return;

  for (const lead of leads) {
    const { data: event } = await supabase
      .from('lead_events')
      .select('occurred_at')
      .eq('lead_id', lead.id)
      .eq('new_state', 'DORMANT')
      .order('occurred_at', { ascending: false })
      .limit(1)
      .single();

    if (!event) continue;

    const daysDormant = (Date.now() - new Date(event.occurred_at).getTime()) / (1000 * 60 * 60 * 24);
    if (daysDormant < reEngageDays) continue;

    // Re-engage: transition back to DISCOVERED for fresh pipeline run
    await transitionLead(lead.id, 'DISCOVERED', projectSlug, {
      re_engagement: true,
      days_dormant: Math.round(daysDormant),
      previous_touchpoints: 3,
    });

    log.info(`${lead.business_name} re-engaged after ${Math.round(daysDormant)} days dormant`);
  }
}

export default { processFollowUps };
