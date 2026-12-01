/**
 * Pillar 4 — Message Quality Correlation Analysis
 * 
 * Central question: Are the Sniper's quality gate metrics
 * actually predictive of real-world performance?
 * 
 * Validates: human authenticity score vs reply rate,
 * personalization level vs reply rate, quality gate pass rate.
 */

import { getMessagePerformance } from './db-ops.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('EVO:QUALITY');

/**
 * Run Pillar 4 analysis.
 */
export async function analyzeMessageQuality(projectSlug, since, config) {
  const minSample = config?.evolution?.min_confidence_sample || 20;
  const findings = [];
  const recommendations = [];

  const messages = await getMessagePerformance(projectSlug, since);
  const sentMessages = messages.filter(m => m.sent_at);

  log.info(`Analyzing message quality for ${sentMessages.length} sent messages`);

  if (sentMessages.length < minSample) {
    return {
      findings: [{ type: 'cold_start', message: `Only ${sentMessages.length} sends (need ${minSample})` }],
      recommendations: [],
      sampleSize: sentMessages.length,
      sufficient: false,
    };
  }

  // ── Human Authenticity Score vs Reply Rate ──
  const scoreBuckets = { low: { range: '1-6', total: 0, replied: 0 }, medium: { range: '7-8', total: 0, replied: 0 }, high: { range: '9-10', total: 0, replied: 0 } };

  for (const msg of sentMessages) {
    const score = msg.human_authenticity_score;
    if (!score) continue;

    const bucket = score <= 6 ? 'low' : score <= 8 ? 'medium' : 'high';
    scoreBuckets[bucket].total++;
    if (msg.reply_received) scoreBuckets[bucket].replied++;
  }

  const scoreFindings = Object.entries(scoreBuckets)
    .filter(([_, s]) => s.total > 0)
    .map(([bucket, s]) => ({
      bucket,
      range: s.range,
      total: s.total,
      replied: s.replied,
      reply_rate: Math.round((s.replied / s.total) * 100),
    }));

  findings.push({ type: 'authenticity_score_correlation', data: scoreFindings });

  // Check if higher scores correlate with higher reply rates
  const highBucket = scoreBuckets.high;
  const medBucket = scoreBuckets.medium;

  if (highBucket.total >= 5 && medBucket.total >= 5) {
    const highRate = highBucket.replied / highBucket.total;
    const medRate = medBucket.replied / medBucket.total;

    if (highRate > medRate * 1.3) {
      recommendations.push({
        type: 'raise_quality_threshold',
        current_threshold: 7,
        proposed_threshold: 8,
        high_score_reply_rate: Math.round(highRate * 100),
        medium_score_reply_rate: Math.round(medRate * 100),
        reasoning: `Messages scoring 9-10 have ${Math.round(highRate * 100)}% reply rate vs ${Math.round(medRate * 100)}% for 7-8 scores — raising threshold to 8 would improve quality`,
        predicted_effect: `+${Math.round((highRate - medRate) * 100 * 0.5)}% reply rate at cost of more redrafts`,
        confidence: (highBucket.total + medBucket.total) >= minSample ? 'HIGH' : 'MEDIUM',
      });
    }

    if (highRate < medRate * 0.8 && highBucket.total >= 10) {
      findings.push({
        type: 'score_inversion',
        message: 'Higher human authenticity scores correlate with LOWER reply rates — quality gate calibration may be wrong',
        high_rate: Math.round(highRate * 100),
        medium_rate: Math.round(medRate * 100),
      });
    }
  }

  // ── Personalization Level vs Reply Rate ──
  const persStats = { HIGH: { total: 0, replied: 0 }, MEDIUM: { total: 0, replied: 0 }, LOW: { total: 0, replied: 0 } };

  for (const msg of sentMessages) {
    const level = msg.personalization_level || 'MEDIUM';
    if (!persStats[level]) continue;
    persStats[level].total++;
    if (msg.reply_received) persStats[level].replied++;
  }

  const persFindings = Object.entries(persStats)
    .filter(([_, s]) => s.total > 0)
    .map(([level, s]) => ({
      level,
      total: s.total,
      replied: s.replied,
      reply_rate: Math.round((s.replied / s.total) * 100),
    }));

  findings.push({ type: 'personalization_correlation', data: persFindings });

  // Check if personalization matters
  if (persStats.HIGH.total >= 5 && persStats.LOW.total >= 5) {
    const highPersRate = persStats.HIGH.replied / persStats.HIGH.total;
    const lowPersRate = persStats.LOW.replied / persStats.LOW.total;

    if (Math.abs(highPersRate - lowPersRate) < 0.05) {
      findings.push({
        type: 'personalization_no_effect',
        message: 'Personalization level shows no significant correlation with reply rate — effort on heavy personalization may be wasted',
        high_rate: Math.round(highPersRate * 100),
        low_rate: Math.round(lowPersRate * 100),
      });
    }

    if (highPersRate > lowPersRate * 1.5) {
      recommendations.push({
        type: 'increase_personalization',
        high_pers_rate: Math.round(highPersRate * 100),
        low_pers_rate: Math.round(lowPersRate * 100),
        reasoning: `Highly personalized messages have ${Math.round(highPersRate * 100)}% reply rate vs ${Math.round(lowPersRate * 100)}% for low — Sniper should prioritize heavier personalization`,
        predicted_effect: `+${Math.round((highPersRate - lowPersRate) * 100 * 0.4)}% reply rate`,
        confidence: 'MEDIUM',
      });
    }
  }

  // ── Touchpoint Effectiveness ──
  const tpStats = { 1: { total: 0, replied: 0 }, 2: { total: 0, replied: 0 }, 3: { total: 0, replied: 0 } };

  for (const msg of sentMessages) {
    const tp = msg.touchpoint_number;
    if (!tpStats[tp]) continue;
    tpStats[tp].total++;
    if (msg.reply_received) tpStats[tp].replied++;
  }

  findings.push({
    type: 'touchpoint_effectiveness',
    data: Object.entries(tpStats).map(([tp, s]) => ({
      touchpoint: parseInt(tp),
      total: s.total,
      replied: s.replied,
      reply_rate: s.total > 0 ? Math.round((s.replied / s.total) * 100) : 0,
    })),
  });

  log.info(`Pillar 4 complete: ${findings.length} findings, ${recommendations.length} recommendations`);
  return { findings, recommendations, sampleSize: sentMessages.length, sufficient: sentMessages.length >= minSample };
}

export default { analyzeMessageQuality };
