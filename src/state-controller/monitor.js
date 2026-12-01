/**
 * Health Monitor — Pipeline Vital Signs
 * 
 * Evaluates every 15 minutes:
 * - Pipeline velocity (leads/hour per state)
 * - Send queue depth
 * - Delivery rate
 * - Reply rate
 * - Human handover backlog
 * 
 * Stores metrics in pipeline_metrics for Evolution Node.
 * Exposes HTTP status endpoint for dashboard.
 */

import { createServer } from 'http';
import {
  getPipelineStateCounts, getSendSummary24h,
  recordMetric
} from './db-ops.js';
import { getStatus as getRateLimitStatus } from './rate-limiter.js';
import { getChannelStatus } from './send-engine.js';
import supabase from '../shared/supabase.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('SC:MONITOR');

let lastMetrics = null;
let server = null;

/**
 * Collect all health metrics.
 */
export async function collectMetrics(projectSlug) {
  const stateCounts = await getPipelineStateCounts();
  const sendSummary = await getSendSummary24h(projectSlug);

  // Reply rate calculation
  const { data: contactedLeads } = await supabase
    .from('leads')
    .select('id')
    .in('current_state', ['CONTACTED', 'FOLLOW_UP_1_SCHEDULED', 'FOLLOW_UP_1_SENT',
      'FOLLOW_UP_2_SCHEDULED', 'FOLLOW_UP_2_SENT', 'REPLIED', 'HUMAN_HANDOVER',
      'CONVERTED', 'LOST', 'DORMANT']);

  const { data: repliedLeads } = await supabase
    .from('leads')
    .select('id')
    .in('current_state', ['REPLIED', 'HUMAN_HANDOVER', 'CONVERTED']);

  const totalContacted = (contactedLeads || []).length;
  const totalReplied = (repliedLeads || []).length;
  const replyRate = totalContacted > 0 ? Math.round((totalReplied / totalContacted) * 100) : 0;

  // Human handover backlog
  const handoverCount = stateCounts['HUMAN_HANDOVER'] || 0;

  // Send queue depth
  const { data: queuedMessages } = await supabase
    .from('lead_messages')
    .select('id')
    .in('status', ['QUEUED', 'SCHEDULED']);
  const queueDepth = (queuedMessages || []).length;

  // Delivery rate
  const { data: sentMessages } = await supabase
    .from('lead_messages')
    .select('status')
    .in('status', ['SENT', 'DELIVERED', 'READ', 'FAILED', 'BOUNCED']);

  const totalSent = (sentMessages || []).length;
  const totalDelivered = (sentMessages || []).filter(m => 
    ['DELIVERED', 'READ'].includes(m.status)
  ).length;
  const deliveryRate = totalSent > 0 ? Math.round((totalDelivered / totalSent) * 100) : 100;

  // Next scheduled send
  const { data: nextSend } = await supabase
    .from('lead_messages')
    .select('scheduled_at')
    .eq('status', 'SCHEDULED')
    .order('scheduled_at', { ascending: true })
    .limit(1);

  const metrics = {
    timestamp: new Date().toISOString(),
    project_slug: projectSlug,
    pipeline_state_counts: stateCounts,
    send_summary_24h: sendSummary,
    reply_rate_percent: replyRate,
    delivery_rate_percent: deliveryRate,
    handover_backlog: handoverCount,
    send_queue_depth: queueDepth,
    total_contacted: totalContacted,
    total_replied: totalReplied,
    next_scheduled_send: nextSend?.[0]?.scheduled_at || null,
    rate_limiters: getRateLimitStatus(),
    channels: getChannelStatus(),
  };

  lastMetrics = metrics;
  return metrics;
}

/**
 * Record metrics to database for Evolution Node analysis.
 */
export async function recordHealthMetrics(projectSlug) {
  const metrics = await collectMetrics(projectSlug);

  await recordMetric(projectSlug, 'reply_rate', metrics.reply_rate_percent, {
    total_contacted: metrics.total_contacted,
    total_replied: metrics.total_replied,
  });

  await recordMetric(projectSlug, 'delivery_rate', metrics.delivery_rate_percent);
  await recordMetric(projectSlug, 'queue_depth', metrics.send_queue_depth);
  await recordMetric(projectSlug, 'handover_backlog', metrics.handover_backlog);

  log.info('Health metrics recorded', {
    replyRate: `${metrics.reply_rate_percent}%`,
    deliveryRate: `${metrics.delivery_rate_percent}%`,
    queue: metrics.send_queue_depth,
    handover: metrics.handover_backlog,
  });

  return metrics;
}

/**
 * Start the HTTP status endpoint.
 * Returns current engine state in JSON.
 */
export function startStatusEndpoint(port = 3847) {
  if (server) return;

  server = createServer(async (req, res) => {
    if (req.url === '/health' || req.url === '/status') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(lastMetrics || { status: 'collecting' }, null, 2));
    } else if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('Thinking Organism — State Controller Active\n');
    } else {
      res.writeHead(404);
      res.end('Not found');
    }
  });

  server.listen(port, () => {
    log.info(`Status endpoint: http://localhost:${port}/status`);
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      log.warn(`Port ${port} in use, status endpoint disabled`);
    } else {
      log.error('Status endpoint error', err.message);
    }
  });
}

/**
 * Stop the status endpoint.
 */
export function stopStatusEndpoint() {
  if (server) {
    server.close();
    server = null;
  }
}

export default { collectMetrics, recordHealthMetrics, startStatusEndpoint, stopStatusEndpoint };
