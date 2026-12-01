/**
 * State Controller Pipeline — The Nervous System
 * 
 * Unlike every other agent, the State Controller runs continuously.
 * It is a persistent process with a tick loop:
 * 
 * Every 60 seconds:
 *   1. Schedule newly drafted leads (COPY_DRAFTED → AWAITING_SEND_WINDOW)
 *   2. Execute sends for messages whose window has arrived
 *   3. Process follow-up scheduling
 *   4. Reset dead claims (SENDING > 5 min)
 * 
 * Every 15 minutes:
 *   5. Collect and record health metrics
 * 
 * Conservative. Deterministic. Paranoid.
 */

import { loadConfig } from '../oracle/config.js';
import {
  fetchDraftedLeads, fetchReadyToSend, claimMessage,
  markSent, markFailed, markDelivered, transitionLead,
  scheduleMessage, getBudgetUsage, incrementBudget,
  isEmailSuppressed, resetDeadClaims, logSystemError,
} from './db-ops.js';
import { calculateSendTime, isSendAllowed } from './scheduler.js';
import { send } from './send-engine.js';
import { waitAndConsume } from './rate-limiter.js';
import { processFollowUps } from './follow-up.js';
import { recordHealthMetrics, startStatusEndpoint } from './monitor.js';
import supabase from '../shared/supabase.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('SC');

const TICK_INTERVAL_MS = 60 * 1000;         // 60 seconds
const METRICS_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes

let running = false;
let lastMetricsTick = 0;

/**
 * Phase 1: Schedule newly drafted leads.
 * COPY_DRAFTED → schedule TP1 → AWAITING_SEND_WINDOW
 */
async function scheduleDraftedLeads(projectSlug, config) {
  const leads = await fetchDraftedLeads(projectSlug, 10);
  if (leads.length === 0) return 0;

  let scheduled = 0;

  for (const lead of leads) {
    try {
      // Get TP1 message
      const { data: tp1 } = await supabase
        .from('lead_messages')
        .select('id, channel, status')
        .eq('lead_id', lead.id)
        .eq('touchpoint_number', 1)
        .eq('status', 'QUEUED')
        .single();

      if (!tp1) continue;

      // Calculate send time
      const sendTime = await calculateSendTime(tp1.channel, config, lead.city || 'ALL');

      // Schedule the message
      await scheduleMessage(tp1.id, sendTime.toISOString());

      // Transition lead
      await transitionLead(lead.id, 'AWAITING_SEND_WINDOW', projectSlug, {
        scheduled_at: sendTime.toISOString(),
        channel: tp1.channel,
      });

      scheduled++;
      log.info(`Scheduled: ${lead.business_name}`, {
        sendAt: sendTime.toISOString(),
        channel: tp1.channel,
      });
    } catch (err) {
      log.error(`Schedule failed for ${lead.business_name}`, err.message);
      await logSystemError('schedule_failed', err.message, {
        projectSlug, leadId: lead.id, severity: 'medium',
      });
    }
  }

  if (scheduled > 0) {
    log.info(`Scheduled ${scheduled} leads for sending`);
  }
  return scheduled;
}

/**
 * Phase 2: Execute sends for messages whose window has arrived.
 * Claim → Rate limit → Budget check → Suppression check → Send
 */
async function executeSends(projectSlug, config) {
  // Check if sending is allowed right now
  const windowCheck = await isSendAllowed('WHATSAPP', config);
  if (!windowCheck.allowed) {
    return 0;
  }

  const messages = await fetchReadyToSend(projectSlug, 5);
  if (messages.length === 0) return 0;

  let sent = 0;
  const dailyBudget = config?.state_controller?.daily_budget || { WHATSAPP: 10, EMAIL: 15 };

  for (const msg of messages) {
    try {
      const channel = msg.channel;
      const lead = msg.leads;
      const budget = await getBudgetUsage(projectSlug, channel);
      const limit = dailyBudget[channel] || 10;

      // Budget check
      if (budget && budget.sends_used >= limit) {
        log.debug(`Daily budget exhausted for ${channel} (${budget.sends_used}/${limit})`);
        continue;
      }

      // Email suppression check
      if (channel === 'EMAIL' && lead.email) {
        const suppressed = await isEmailSuppressed(lead.email);
        if (suppressed) {
          log.info(`Email suppressed: ${lead.email}`);
          await markFailed(msg.id, 'email_suppressed');
          continue;
        }
      }

      // Rate limit — wait if needed
      await waitAndConsume(channel, config);

      // Claim the message (atomic, idempotent)
      const claimed = await claimMessage(msg.id);
      if (!claimed) {
        log.debug(`Message ${msg.id} already claimed`);
        continue;
      }

      // Execute send
      const result = await send(msg, lead);

      if (result.success) {
        await markSent(msg.id, result.externalId);
        await incrementBudget(projectSlug, channel, limit);

        // Transition lead to CONTACTED (for TP1)
        if (msg.touchpoint_number === 1) {
          await transitionLead(lead.id || msg.lead_id, 'CONTACTED', projectSlug, {
            channel,
            sent_at: new Date().toISOString(),
            mode: result.mode,
            external_id: result.externalId,
          });
        }

        // Transition for follow-ups
        if (msg.touchpoint_number === 2) {
          await transitionLead(msg.lead_id, 'FOLLOW_UP_1_SENT', projectSlug, {
            sent_at: new Date().toISOString(),
          });
        }
        if (msg.touchpoint_number === 3) {
          await transitionLead(msg.lead_id, 'FOLLOW_UP_2_SENT', projectSlug, {
            sent_at: new Date().toISOString(),
          });
        }

        // In placeholder mode, auto-mark as delivered
        if (result.mode === 'PLACEHOLDER') {
          await markDelivered(msg.id);
        }

        sent++;
        log.info(`✉ SENT: ${lead.business_name} TP${msg.touchpoint_number} (${channel})`, {
          mode: result.mode,
        });
      } else {
        await markFailed(msg.id, result.error);
        log.error(`Send failed: ${lead.business_name}`, result.error);
      }
    } catch (err) {
      log.error(`Send execution error`, err.message);
      await logSystemError('send_execution_error', err.message, {
        projectSlug, leadId: msg.lead_id, severity: 'high',
      });
    }
  }

  return sent;
}

/**
 * Main tick — runs every 60 seconds.
 */
async function tick(projectSlug, config) {
  try {
    // Reset dead claims
    const resetCount = await resetDeadClaims(5);
    if (resetCount > 0) log.warn(`Reset ${resetCount} dead claims`);

    // Schedule drafted leads
    await scheduleDraftedLeads(projectSlug, config);

    // Execute sends
    const sentCount = await executeSends(projectSlug, config);

    // Process follow-ups
    await processFollowUps(projectSlug, config);

    // Periodic health metrics
    const now = Date.now();
    if (now - lastMetricsTick >= METRICS_INTERVAL_MS) {
      await recordHealthMetrics(projectSlug);
      lastMetricsTick = now;
    }

    return { sentCount };
  } catch (err) {
    log.error('Tick failed', err.message);
    await logSystemError('tick_failed', err.message, {
      projectSlug, severity: 'high',
    });
    return { sentCount: 0, error: err.message };
  }
}

/**
 * Run the State Controller as a persistent process.
 */
export async function runPipeline(projectSlug = 'messmaster', options = {}) {
  running = true;

  log.info('═══════════════════════════════════════════');
  log.info('STATE CONTROLLER AWAKENING');
  log.info(`Project: ${projectSlug}`);
  log.info(`Mode: ${options.dryRun ? 'DRY RUN' : 'LIVE'}`);
  log.info(`Tick interval: ${TICK_INTERVAL_MS / 1000}s`);
  log.info(`Metrics interval: ${METRICS_INTERVAL_MS / 60000}min`);
  log.info('═══════════════════════════════════════════');

  // Start status endpoint
  const statusPort = parseInt(process.env.SC_STATUS_PORT || '3847');
  startStatusEndpoint(statusPort);

  // Initial metrics collection
  await recordHealthMetrics(projectSlug);
  lastMetricsTick = Date.now();

  // One-shot mode for testing
  if (options.once) {
    const config = await loadConfig(projectSlug);
    const result = await tick(projectSlug, config);
    log.info('One-shot tick complete', result);
    return result;
  }

  // Persistent loop
  while (running) {
    try {
      const config = await loadConfig(projectSlug);
      await tick(projectSlug, config);
    } catch (err) {
      log.error('Loop iteration failed', err.message);
    }

    // Wait for next tick
    await new Promise(resolve => setTimeout(resolve, TICK_INTERVAL_MS));
  }

  log.info('State Controller shutting down gracefully');
}

/**
 * Stop the persistent loop.
 */
export function stop() {
  running = false;
}

export default { runPipeline, stop };
