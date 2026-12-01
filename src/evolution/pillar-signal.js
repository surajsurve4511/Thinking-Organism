/**
 * Pillar 2 — Signal Quality Analysis
 * 
 * Central question: Which signal types from the Oracle are actually
 * predictive of engagement, and which are generating noise?
 * 
 * Tracks signals through the entire pipeline:
 * Oracle extraction → Researcher qualification → conversion/loss
 */

import {
  getSignalEffectiveness, getDisqualificationAnalysis,
} from './db-ops.js';
import supabase from '../shared/supabase.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('EVO:SIGNAL');

/**
 * Run Pillar 2 analysis.
 */
export async function analyzeSignalQuality(projectSlug, since, config) {
  const minSample = config?.evolution?.min_confidence_sample || 20;
  const findings = [];
  const recommendations = [];

  // Get view data
  const signalData = await getSignalEffectiveness();
  const disqualData = await getDisqualificationAnalysis();

  // Get raw signal data for deeper analysis
  const { data: signals } = await supabase
    .from('lead_signals')
    .select(`
      signal_type, confidence_score,
      leads!inner(id, current_state, business_type, city)
    `)
    .gte('created_at', since);

  const allSignals = signals || [];
  log.info(`Analyzing ${allSignals.length} signals`);

  if (allSignals.length < minSample) {
    return {
      findings: [{ type: 'cold_start', message: `Only ${allSignals.length} signals (need ${minSample})` }],
      recommendations: [],
      sampleSize: allSignals.length,
      sufficient: false,
    };
  }

  // ── Signal Type Pipeline Tracking ──
  const signalStats = {};
  const TERMINAL_POSITIVE = ['REPLIED', 'HUMAN_HANDOVER', 'CONVERTED'];
  const TERMINAL_NEGATIVE = ['DISQUALIFIED', 'LOST'];

  for (const sig of allSignals) {
    const type = sig.signal_type;
    if (!signalStats[type]) {
      signalStats[type] = {
        total: 0, disqualified: 0, contacted: 0,
        replied: 0, converted: 0,
        confidenceScores: [], states: {},
      };
    }

    signalStats[type].total++;
    signalStats[type].confidenceScores.push(sig.confidence_score || 0);

    const state = sig.leads?.current_state;
    signalStats[type].states[state] = (signalStats[type].states[state] || 0) + 1;

    if (state === 'DISQUALIFIED') signalStats[type].disqualified++;
    if (TERMINAL_POSITIVE.includes(state)) signalStats[type].replied++;
    if (state === 'CONVERTED') signalStats[type].converted++;
  }

  // ── Generate Findings ──
  for (const [type, stats] of Object.entries(signalStats)) {
    const disqualRate = stats.total > 0 ? Math.round((stats.disqualified / stats.total) * 100) : 0;
    const conversionRate = stats.total > 0 ? Math.round((stats.converted / stats.total) * 100) : 0;
    const replyRate = stats.total > 0 ? Math.round((stats.replied / stats.total) * 100) : 0;
    const avgConfidence = stats.confidenceScores.length > 0
      ? Math.round(stats.confidenceScores.reduce((a, b) => a + b, 0) / stats.confidenceScores.length * 10) / 10
      : 0;

    findings.push({
      type: 'signal_pipeline',
      signal_type: type,
      total: stats.total,
      disqual_rate: disqualRate,
      reply_rate: replyRate,
      conversion_rate: conversionRate,
      avg_confidence: avgConfidence,
      sufficient: stats.total >= minSample,
    });

    // High disqualification rate — candidate for deprioritization
    if (disqualRate > 70 && stats.total >= minSample / 2) {
      recommendations.push({
        type: 'deprioritize_signal',
        signal_type: type,
        disqual_rate: disqualRate,
        sample_size: stats.total,
        reasoning: `${type} signals have ${disqualRate}% disqualification rate — Oracle is collecting signals that don't translate to addressable pain`,
        predicted_effect: `Reduce Researcher workload by ~${Math.round(stats.total * 0.7 / allSignals.length * 100)}%`,
        confidence: stats.total >= minSample ? 'HIGH' : 'MEDIUM',
      });
    }

    // High conversion rate — candidate for over-indexing
    if (conversionRate > 25 && stats.total >= minSample / 2) {
      recommendations.push({
        type: 'prioritize_signal',
        signal_type: type,
        conversion_rate: conversionRate,
        sample_size: stats.total,
        reasoning: `${type} signals have ${conversionRate}% conversion rate — Oracle should hunt these more aggressively`,
        predicted_effect: `+${Math.round(conversionRate * 0.2)}% overall conversion rate`,
        confidence: stats.total >= minSample ? 'HIGH' : 'MEDIUM',
      });
    }

    // Confidence calibration check
    if (stats.total >= minSample) {
      const highConfSignals = allSignals.filter(s => s.signal_type === type && (s.confidence_score || 0) >= 0.7);
      const lowConfSignals = allSignals.filter(s => s.signal_type === type && (s.confidence_score || 0) < 0.5);

      const highConfConvRate = highConfSignals.length > 0
        ? highConfSignals.filter(s => TERMINAL_POSITIVE.includes(s.leads?.current_state)).length / highConfSignals.length
        : 0;
      const lowConfConvRate = lowConfSignals.length > 0
        ? lowConfSignals.filter(s => TERMINAL_POSITIVE.includes(s.leads?.current_state)).length / lowConfSignals.length
        : 0;

      if (highConfSignals.length >= 5 && lowConfSignals.length >= 5 && lowConfConvRate > highConfConvRate) {
        findings.push({
          type: 'confidence_miscalibration',
          signal_type: type,
          high_conf_conv_rate: Math.round(highConfConvRate * 100),
          low_conf_conv_rate: Math.round(lowConfConvRate * 100),
          message: `Confidence scores for ${type} are inversely correlated with outcomes — calibration may be wrong`,
        });
      }
    }
  }

  // Append view data
  if (signalData.length > 0) findings.push({ type: 'view_data', source: 'v_signal_effectiveness', data: signalData });
  if (disqualData.length > 0) findings.push({ type: 'view_data', source: 'v_disqualification_analysis', data: disqualData });

  log.info(`Pillar 2 complete: ${findings.length} findings, ${recommendations.length} recommendations`);

  return { findings, recommendations, sampleSize: allSignals.length, sufficient: allSignals.length >= minSample };
}

export default { analyzeSignalQuality };
