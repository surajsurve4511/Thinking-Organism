/**
 * Pillar 3 — Timing & Channel Performance Analysis
 * 
 * Central question: When and how are leads most receptive?
 * 
 * Analyzes: hour of day, day of week, time since discovery,
 * channel used, touchpoint number, gap between touchpoints.
 * 
 * Outputs update the State Controller's timing config directly.
 */

import { getChannelPerformance, getMessagePerformance } from './db-ops.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('EVO:TIMING');

const IST_OFFSET_HOURS = 5.5;

function toISTHour(utcTimestamp) {
  const d = new Date(utcTimestamp);
  return (d.getUTCHours() + IST_OFFSET_HOURS) % 24;
}

function toISTDay(utcTimestamp) {
  const d = new Date(utcTimestamp);
  const ist = new Date(d.getTime() + IST_OFFSET_HOURS * 60 * 60 * 1000);
  return ist.getUTCDay();
}

/**
 * Run Pillar 3 analysis.
 */
export async function analyzeTimingChannel(projectSlug, since, config) {
  const minSample = config?.evolution?.min_confidence_sample || 20;
  const findings = [];
  const recommendations = [];

  const messages = await getMessagePerformance(projectSlug, since);
  const channelData = await getChannelPerformance();

  const sentMessages = messages.filter(m => m.sent_at);
  log.info(`Analyzing timing for ${sentMessages.length} sent messages`);

  if (sentMessages.length < minSample) {
    return {
      findings: [{ type: 'cold_start', message: `Only ${sentMessages.length} sends (need ${minSample})` }],
      recommendations: [],
      sampleSize: sentMessages.length,
      sufficient: false,
    };
  }

  // ── Hour-of-Day Analysis ──
  const hourStats = {};
  for (let h = 0; h < 24; h++) hourStats[h] = { total: 0, replied: 0 };

  for (const msg of sentMessages) {
    if (!msg.sent_at) continue;
    const hour = Math.floor(toISTHour(msg.sent_at));
    hourStats[hour].total++;
    if (msg.reply_received) hourStats[hour].replied++;
  }

  const hourFindings = Object.entries(hourStats)
    .filter(([_, s]) => s.total >= 3)
    .map(([hour, s]) => ({
      hour: parseInt(hour),
      total: s.total,
      replied: s.replied,
      reply_rate: s.total > 0 ? Math.round((s.replied / s.total) * 100) : 0,
    }))
    .sort((a, b) => b.reply_rate - a.reply_rate);

  findings.push({ type: 'hour_performance', data: hourFindings });

  // Find best and worst hours
  const bestHour = hourFindings[0];
  const overallReplyRate = sentMessages.length > 0
    ? sentMessages.filter(m => m.reply_received).length / sentMessages.length
    : 0;

  if (bestHour && bestHour.total >= minSample / 4 && bestHour.reply_rate > overallReplyRate * 100 * 1.5) {
    recommendations.push({
      type: 'optimize_send_hour',
      best_hour_ist: bestHour.hour,
      reply_rate: bestHour.reply_rate,
      overall_rate: Math.round(overallReplyRate * 100),
      reasoning: `IST ${bestHour.hour}:00 has ${bestHour.reply_rate}% reply rate vs ${Math.round(overallReplyRate * 100)}% overall`,
      predicted_effect: `+${Math.round((bestHour.reply_rate - overallReplyRate * 100) * 0.3)}% reply rate by weighting this window`,
      confidence: bestHour.total >= minSample ? 'HIGH' : 'MEDIUM',
    });
  }

  // ── Day-of-Week Analysis ──
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const dayStats = {};
  for (let d = 0; d < 7; d++) dayStats[d] = { total: 0, replied: 0 };

  for (const msg of sentMessages) {
    if (!msg.sent_at) continue;
    const day = toISTDay(msg.sent_at);
    dayStats[day].total++;
    if (msg.reply_received) dayStats[day].replied++;
  }

  const dayFindings = Object.entries(dayStats)
    .filter(([_, s]) => s.total >= 3)
    .map(([day, s]) => ({
      day: parseInt(day),
      day_name: dayNames[parseInt(day)],
      total: s.total,
      replied: s.replied,
      reply_rate: s.total > 0 ? Math.round((s.replied / s.total) * 100) : 0,
    }))
    .sort((a, b) => b.reply_rate - a.reply_rate);

  findings.push({ type: 'day_performance', data: dayFindings });

  // ── Channel-by-Profile Analysis ──
  const channelProfileStats = {};
  for (const msg of sentMessages) {
    const channel = msg.channel;
    const btype = msg.leads?.business_type || 'UNKNOWN';
    const key = `${channel}:${btype}`;

    if (!channelProfileStats[key]) {
      channelProfileStats[key] = { channel, business_type: btype, total: 0, replied: 0 };
    }
    channelProfileStats[key].total++;
    if (msg.reply_received) channelProfileStats[key].replied++;
  }

  const channelProfileFindings = Object.values(channelProfileStats)
    .filter(s => s.total >= 5)
    .map(s => ({
      ...s,
      reply_rate: Math.round((s.replied / s.total) * 100),
    }));

  findings.push({ type: 'channel_by_profile', data: channelProfileFindings });

  // Detect channel preference by business type
  const btypeChannels = {};
  for (const cpf of channelProfileFindings) {
    if (!btypeChannels[cpf.business_type]) btypeChannels[cpf.business_type] = {};
    btypeChannels[cpf.business_type][cpf.channel] = cpf;
  }

  for (const [btype, channels] of Object.entries(btypeChannels)) {
    const chList = Object.values(channels);
    if (chList.length >= 2) {
      chList.sort((a, b) => b.reply_rate - a.reply_rate);
      if (chList[0].reply_rate - chList[1].reply_rate >= 15) {
        recommendations.push({
          type: 'channel_preference',
          business_type: btype,
          preferred_channel: chList[0].channel,
          preferred_rate: chList[0].reply_rate,
          other_channel: chList[1].channel,
          other_rate: chList[1].reply_rate,
          reasoning: `${chList[0].channel} outperforms ${chList[1].channel} by ${chList[0].reply_rate - chList[1].reply_rate}pp for ${btype}`,
          confidence: chList[0].total >= minSample / 2 ? 'HIGH' : 'MEDIUM',
        });
      }
    }
  }

  // ── Touchpoint Gap Analysis ──
  const gapStats = { short: { total: 0, replied: 0 }, medium: { total: 0, replied: 0 }, long: { total: 0, replied: 0 } };
  const tp2Messages = sentMessages.filter(m => m.touchpoint_number === 2 && m.sent_at);

  for (const tp2 of tp2Messages) {
    const tp1 = sentMessages.find(m => m.lead_id === tp2.lead_id && m.touchpoint_number === 1 && m.sent_at);
    if (!tp1) continue;

    const gapDays = (new Date(tp2.sent_at) - new Date(tp1.sent_at)) / (1000 * 60 * 60 * 24);
    const bucket = gapDays <= 2 ? 'short' : gapDays <= 4 ? 'medium' : 'long';
    gapStats[bucket].total++;
    if (tp2.reply_received) gapStats[bucket].replied++;
  }

  findings.push({
    type: 'touchpoint_gap',
    data: Object.entries(gapStats).map(([bucket, s]) => ({
      bucket,
      total: s.total,
      reply_rate: s.total > 0 ? Math.round((s.replied / s.total) * 100) : 0,
    })),
  });

  if (channelData.length > 0) findings.push({ type: 'view_data', source: 'v_channel_performance', data: channelData });

  log.info(`Pillar 3 complete: ${findings.length} findings, ${recommendations.length} recommendations`);
  return { findings, recommendations, sampleSize: sentMessages.length, sufficient: sentMessages.length >= minSample };
}

export default { analyzeTimingChannel };
