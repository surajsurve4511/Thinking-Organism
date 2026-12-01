/**
 * Pillar 1 — Angle Performance Analysis
 * 
 * Central question: Which psychological angles produce replies
 * and conversions, and for which lead profiles?
 * 
 * Output: Conditional performance map, not a simple ranking.
 * PAIN_MIRROR + NEGATIVE_REVIEW + Pune + multi-location → 12% reply rate
 * FRESH_START + NEW_LISTING + tier-2 + single-location → 8% reply rate
 */

import {
  getAngleEffectiveness, getMessagePerformance,
} from './db-ops.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('EVO:ANGLE');

/**
 * Run Pillar 1 analysis.
 * 
 * @param {string} projectSlug
 * @param {string} since - ISO date string for data window start
 * @param {Object} config - Evolution config with minimum sample sizes
 * @returns {Object} { findings, recommendations, sampleSize, sufficient }
 */
export async function analyzeAnglePerformance(projectSlug, since, config) {
  const minSample = config?.evolution?.min_confidence_sample || 20;
  const findings = [];

  // Get view data
  const angleData = await getAngleEffectiveness();
  const messages = await getMessagePerformance(projectSlug, since);

  const totalContacted = messages.filter(m => m.touchpoint_number === 1).length;
  log.info(`Analyzing ${totalContacted} first-contact messages`);

  if (totalContacted < minSample) {
    return {
      findings: [{ type: 'cold_start', message: `Only ${totalContacted} contacts (need ${minSample})` }],
      recommendations: [],
      sampleSize: totalContacted,
      sufficient: false,
    };
  }

  // ── Angle Reply Rates ──
  const angleStats = {};
  for (const msg of messages) {
    if (msg.touchpoint_number !== 1) continue; // Only TP1 for angle attribution
    const angle = msg.angle_type || 'UNKNOWN';
    if (!angleStats[angle]) {
      angleStats[angle] = { total: 0, replied: 0, converted: 0, cities: {}, businessTypes: {} };
    }
    angleStats[angle].total++;
    if (msg.reply_received) angleStats[angle].replied++;

    const state = msg.leads?.current_state;
    if (state === 'CONVERTED') angleStats[angle].converted++;

    // City breakdown
    const city = msg.leads?.city || 'UNKNOWN';
    if (!angleStats[angle].cities[city]) angleStats[angle].cities[city] = { total: 0, replied: 0 };
    angleStats[angle].cities[city].total++;
    if (msg.reply_received) angleStats[angle].cities[city].replied++;

    // Business type breakdown
    const btype = msg.leads?.business_type || 'UNKNOWN';
    if (!angleStats[angle].businessTypes[btype]) angleStats[angle].businessTypes[btype] = { total: 0, replied: 0 };
    angleStats[angle].businessTypes[btype].total++;
    if (msg.reply_received) angleStats[angle].businessTypes[btype].replied++;
  }

  // ── Generate Findings ──
  for (const [angle, stats] of Object.entries(angleStats)) {
    const replyRate = stats.total > 0 ? Math.round((stats.replied / stats.total) * 100) : 0;
    const conversionRate = stats.total > 0 ? Math.round((stats.converted / stats.total) * 100) : 0;

    findings.push({
      type: 'angle_overall',
      angle,
      reply_rate: replyRate,
      conversion_rate: conversionRate,
      sample_size: stats.total,
      sufficient: stats.total >= minSample,
    });

    // City-specific patterns (only if sufficient sample)
    for (const [city, cityStats] of Object.entries(stats.cities)) {
      if (cityStats.total >= Math.max(5, minSample / 4)) {
        const cityReplyRate = Math.round((cityStats.replied / cityStats.total) * 100);
        if (Math.abs(cityReplyRate - replyRate) >= 10) {
          findings.push({
            type: 'angle_city_pattern',
            angle,
            city,
            city_reply_rate: cityReplyRate,
            overall_reply_rate: replyRate,
            delta: cityReplyRate - replyRate,
            sample_size: cityStats.total,
          });
        }
      }
    }

    // Business type patterns
    for (const [btype, btStats] of Object.entries(stats.businessTypes)) {
      if (btStats.total >= Math.max(5, minSample / 4)) {
        const btReplyRate = Math.round((btStats.replied / btStats.total) * 100);
        if (Math.abs(btReplyRate - replyRate) >= 10) {
          findings.push({
            type: 'angle_business_type_pattern',
            angle,
            business_type: btype,
            bt_reply_rate: btReplyRate,
            overall_reply_rate: replyRate,
            delta: btReplyRate - replyRate,
            sample_size: btStats.total,
          });
        }
      }
    }
  }

  // ── Generate Recommendations ──
  const recommendations = [];
  const sortedAngles = Object.entries(angleStats)
    .filter(([_, s]) => s.total >= minSample)
    .sort((a, b) => (b[1].replied / b[1].total) - (a[1].replied / a[1].total));

  if (sortedAngles.length >= 2) {
    const best = sortedAngles[0];
    const worst = sortedAngles[sortedAngles.length - 1];
    const bestRate = Math.round((best[1].replied / best[1].total) * 100);
    const worstRate = Math.round((worst[1].replied / worst[1].total) * 100);

    if (bestRate - worstRate >= 15) {
      recommendations.push({
        type: 'increase_angle_priority',
        angle: best[0],
        current_reply_rate: bestRate,
        reasoning: `${best[0]} outperforms ${worst[0]} by ${bestRate - worstRate}pp (${bestRate}% vs ${worstRate}%)`,
        predicted_effect: `+${Math.round((bestRate - worstRate) * 0.3)}% overall reply rate`,
        confidence: sortedAngles[0][1].total >= minSample * 2 ? 'HIGH' : 'MEDIUM',
      });
    }
  }

  // Append view data findings
  if (angleData.length > 0) {
    findings.push({ type: 'view_data', source: 'v_angle_effectiveness', data: angleData });
  }

  log.info(`Pillar 1 complete: ${findings.length} findings, ${recommendations.length} recommendations`);

  return {
    findings,
    recommendations,
    sampleSize: totalContacted,
    sufficient: totalContacted >= minSample,
  };
}

export default { analyzeAnglePerformance };
