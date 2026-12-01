/**
 * Evolution Pipeline — The Weekly Self-Optimization Cycle
 * 
 * Runs weekly (configurable). Each run:
 * 1. Detect cold start or regime change
 * 2. Evaluate previous predictions
 * 3. Run one pillar analysis (rotating)
 * 4. Synthesize insights via Gemini
 * 5. Propose config changes
 * 6. Store predictions, create config version
 * 7. Generate and deliver weekly report
 * 
 * One pillar per run. Conservative. Documented. Reversible.
 */

import { loadConfig } from '../oracle/config.js';
import {
  getContactedLeadCount, getPipelineMetrics,
  createEvolutionRun, updateEvolutionRun,
  getRecentRuns, getUnevaluatedPredictions,
  getCurrentConfig, logSystemError,
} from './db-ops.js';
import { analyzeAnglePerformance } from './pillar-angle.js';
import { analyzeSignalQuality } from './pillar-signal.js';
import { analyzeTimingChannel } from './pillar-timing.js';
import { analyzeMessageQuality } from './pillar-quality.js';
import { synthesizeInsights, proposeConfigChanges, generateWeeklyReport } from './synthesizer.js';
import { applyChanges } from './config-updater.js';
import { evaluateCompletedExperiments } from './experiment.js';
import {
  runPillarAnalysis, runLeadScoring,
  runRegimeChangeDetection, runSegmentation,
  checkPythonAvailable,
} from './python-bridge.js';
import { checkHealth } from '../strategist/gemini.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('EVO');

const PILLARS = ['ANGLE_PERFORMANCE', 'SIGNAL_QUALITY', 'TIMING_CHANNEL', 'MESSAGE_QUALITY'];
const PILLAR_FUNCTIONS = {
  ANGLE_PERFORMANCE: analyzeAnglePerformance,
  SIGNAL_QUALITY: analyzeSignalQuality,
  TIMING_CHANNEL: analyzeTimingChannel,
  MESSAGE_QUALITY: analyzeMessageQuality,
};

/**
 * Determine which pillar to run this week (rotating).
 */
function selectPillar(recentRuns) {
  const recentPillars = recentRuns.map(r => r.pillar);

  // Find the pillar least recently run
  for (const pillar of PILLARS) {
    if (!recentPillars.includes(pillar)) return pillar;
  }

  // All have run — rotate from the oldest
  return PILLARS[(recentRuns.length) % PILLARS.length];
}

/**
 * Detect regime change — multi-method statistical detection.
 * Uses Python CUSUM + EWMA + changepoint if available,
 * falls back to naive 30% threshold.
 */
async function detectRegimeChange(projectSlug, config) {
  const now = new Date();
  const monthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();

  // Try Python multi-method detection first
  const hasPython = await checkPythonAvailable();
  if (hasPython) {
    const pyResult = await runRegimeChangeDetection(projectSlug, monthAgo);
    if (!pyResult.error) {
      log.info(`Regime change detection (Python): ${pyResult.methods_agree}/${pyResult.total_methods} methods agree`);
      return pyResult;
    }
  }

  // Fallback: naive threshold
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const weekMetrics = await getPipelineMetrics(projectSlug, weekAgo);
  const monthMetrics = await getPipelineMetrics(projectSlug, monthAgo, weekAgo);

  if (weekMetrics.length < 5 || monthMetrics.length < 5) return { detected: false, reason: 'insufficient_data' };

  const weekReplyRates = weekMetrics.filter(m => m.metric_type === 'reply_rate').map(m => m.metric_value);
  const monthReplyRates = monthMetrics.filter(m => m.metric_type === 'reply_rate').map(m => m.metric_value);

  if (weekReplyRates.length === 0 || monthReplyRates.length === 0) return { detected: false };

  const weekAvg = weekReplyRates.reduce((a, b) => a + b, 0) / weekReplyRates.length;
  const monthAvg = monthReplyRates.reduce((a, b) => a + b, 0) / monthReplyRates.length;

  if (monthAvg > 0 && weekAvg < monthAvg * 0.7) {
    return {
      detected: true,
      method: 'naive_threshold',
      weekAvg: Math.round(weekAvg * 10) / 10,
      monthAvg: Math.round(monthAvg * 10) / 10,
      dropPercent: Math.round((1 - weekAvg / monthAvg) * 100),
    };
  }

  return { detected: false };
}

/**
 * Evaluate past predictions — did our changes work?
 */
async function evaluatePredictions(projectSlug) {
  const predictions = await getUnevaluatedPredictions(projectSlug);
  let successCount = 0;
  let failCount = 0;

  for (const pred of predictions) {
    // Get metrics for the monitoring window
    const metrics = await getPipelineMetrics(projectSlug, pred.monitoring_start, pred.monitoring_end);
    const relevantMetrics = metrics.filter(m => m.metric_type === pred.predicted_metric);

    if (relevantMetrics.length < 3) continue; // Not enough data to evaluate

    const avgValue = relevantMetrics.reduce((a, m) => a + m.metric_value, 0) / relevantMetrics.length;
    const effectRealized = pred.predicted_magnitude
      ? Math.abs(avgValue - (pred.old_value || 0)) >= Math.abs(pred.predicted_magnitude) * 0.5
      : true;

    // For now, simplified evaluation
    if (effectRealized) successCount++;
    else failCount++;

    log.info(`Prediction ${pred.id}: ${effectRealized ? 'REALIZED' : 'NOT REALIZED'}`, {
      metric: pred.predicted_metric,
      predicted: pred.predicted_magnitude,
      actual: avgValue,
    });
  }

  return { evaluated: predictions.length, successes: successCount, failures: failCount };
}

/**
 * Run the full Evolution Node pipeline.
 */
export async function runPipeline(projectSlug = 'messmaster', options = {}) {
  const startTime = new Date();

  log.info('═══════════════════════════════════════════');
  log.info('EVOLUTION NODE AWAKENING');
  log.info(`Project: ${projectSlug}`);
  log.info(`Mode: ${options.dryRun ? 'DRY RUN' : 'LIVE'}`);
  log.info('═══════════════════════════════════════════');

  try {
    const config = await loadConfig(projectSlug);
    const minSample = config?.evolution?.min_confidence_sample || 20;

    // ── Pre-flight: Gemini health ──
    const health = await checkHealth();
    if (!health.healthy) {
      log.error('Gemini Flash unavailable — Evolution Node cannot synthesize');
      throw new Error('Gemini Flash unavailable');
    }

    // ── Cold Start Detection ──
    const contactedCount = await getContactedLeadCount(projectSlug);
    const isColdStart = contactedCount < minSample;

    if (isColdStart) {
      log.warn(`Cold start: only ${contactedCount} contacted leads (need ${minSample})`);
    }

    // ── Regime Change Detection ──
    const regime = await detectRegimeChange(projectSlug, config);
    if (regime.detected) {
      log.error(`REGIME CHANGE DETECTED: ${regime.dropPercent}% drop from baseline`, regime);
      // Alert but continue with observation-only
    }

    // ── Evaluate Past Predictions ──
    const predEval = await evaluatePredictions(projectSlug);
    if (predEval.evaluated > 0) {
      log.info(`Prediction evaluation: ${predEval.successes}/${predEval.evaluated} realized`);
    }

    // ── Evaluate Completed Experiments ──
    const completedExps = await evaluateCompletedExperiments(projectSlug);
    if (completedExps.length > 0) {
      log.info(`${completedExps.length} experiment(s) completed`);
    }

    // ── Select Pillar ──
    const recentRuns = await getRecentRuns(projectSlug, 4);
    const pillar = options.pillar || selectPillar(recentRuns);
    const pillarFn = PILLAR_FUNCTIONS[pillar];

    log.info(`Selected pillar: ${pillar}`);

    // ── Data Window ──
    const dataWindowDays = config?.evolution?.data_window_days || 30;
    const since = new Date(Date.now() - dataWindowDays * 24 * 60 * 60 * 1000).toISOString();

    // ── Create Run Record ──
    const runMode = isColdStart ? 'OBSERVATION_ONLY' : regime.detected ? 'ROLLBACK_EVAL' : 'ANALYSIS';
    const runId = await createEvolutionRun({
      project_slug: projectSlug,
      pillar,
      run_mode: runMode,
      data_window_start: since,
      data_window_end: startTime.toISOString(),
      cold_start: isColdStart,
      regime_change_detected: regime.detected,
      config_version_before: (await getCurrentConfig(projectSlug))?.version,
    });

    // ── Run Pillar Analysis ──
    log.info(`Running ${pillar} analysis (data window: ${dataWindowDays} days)`);

    // Python analytics engine (primary) with JS fallback
    let pillarResult;
    let pythonResults = null;
    const hasPython = await checkPythonAvailable();

    if (hasPython) {
      log.info('Using Python analytics engine (scipy/sklearn/ruptures)');
      pythonResults = await runPillarAnalysis(projectSlug, pillar, since);

      if (!pythonResults.error) {
        pillarResult = {
          findings: pythonResults.findings || [],
          recommendations: pythonResults.recommendations || [],
          sampleSize: pythonResults.sample_size || 0,
          sufficient: pythonResults.sufficient || false,
          statisticalTests: pythonResults.statistical_tests,
          bandit: pythonResults.bandit,
          contextualBandits: pythonResults.contextual_bandits,
          regret: pythonResults.regret,
          experimentPower: pythonResults.experiment_power,
        };
        log.info('Python analysis successful', {
          findings: pillarResult.findings.length,
          hasTests: !!pillarResult.statisticalTests,
          hasBandit: !!pillarResult.bandit,
        });
      } else {
        log.warn(`Python analysis failed: ${pythonResults.error}, falling back to JS`);
        pillarResult = await pillarFn(projectSlug, since, config);
      }
    } else {
      log.info('Python not available — using JS analytics');
      pillarResult = await pillarFn(projectSlug, since, config);
    }

    pillarResult.pillar = pillar;
    pillarResult.engine = pythonResults && !pythonResults.error ? 'python' : 'javascript';

    // ── Run supplementary analyses (Python only) ──
    let leadScoringResult = null;
    let segmentationResult = null;

    if (hasPython && !isColdStart && contactedCount >= 30) {
      log.info('Running lead scoring model...');
      leadScoringResult = await runLeadScoring(projectSlug, since);
      if (leadScoringResult?.trained) {
        log.info(`Lead scorer AUC: ${leadScoringResult.cv_auc_mean}`, {
          topFeatures: leadScoringResult.top_3_features,
        });
        pillarResult.leadScoring = leadScoringResult;
      }

      log.info('Running lead segmentation...');
      segmentationResult = await runSegmentation(projectSlug, since);
      if (segmentationResult?.clustered) {
        log.info(`Found ${segmentationResult.n_clusters} behavioral segments`);
        pillarResult.segmentation = segmentationResult;
      }
    }

    await updateEvolutionRun(runId, {
      findings: pillarResult.findings,
    });

    // ── Synthesize Insights ──
    let insights = null;
    let configProposal = null;
    let report = null;

    if (pillarResult.sufficient && !isColdStart) {
      log.info('Synthesizing insights...');
      insights = await synthesizeInsights(pillar, pillarResult.findings, pillarResult.recommendations, config);

      // ── Propose Config Changes ──
      if (pillarResult.recommendations.length > 0 && runMode === 'ANALYSIS') {
        log.info('Proposing config changes...');
        const currentConfig = await getCurrentConfig(projectSlug);
        configProposal = await proposeConfigChanges(
          pillar, insights, pillarResult.recommendations, currentConfig?.config, config
        );

        await updateEvolutionRun(runId, {
          proposed_changes: configProposal.changes || [],
        });

        // ── Apply Changes (if not dry run) ──
        if (!options.dryRun && configProposal.changes?.length > 0) {
          const applyResult = await applyChanges(projectSlug, runId, configProposal, pillarResult, config);

          if (applyResult.applied) {
            log.info('Config changes applied', {
              version: applyResult.versionId,
              changes: applyResult.changes.length,
            });
          } else {
            log.info('Config changes not applied', { reason: applyResult.reason });
          }
        }
      }
    } else {
      log.info('Observation only — insufficient data or cold start');
    }

    // ── Generate Weekly Report ──
    const recentMetrics = await getPipelineMetrics(projectSlug, since);
    report = await generateWeeklyReport(pillar, insights, configProposal, {
      contacted_leads: contactedCount,
      cold_start: isColdStart,
      regime_change: regime,
      prediction_accuracy: predEval,
      data_window_days: dataWindowDays,
    }, config);

    await updateEvolutionRun(runId, {
      report_delivered: true,
    });

    // ── Final Report ──
    const endTime = new Date();
    const durationMinutes = Math.round((endTime - startTime) / 60000 * 10) / 10;

    const summary = {
      run_id: runId,
      pillar,
      mode: runMode,
      duration_minutes: durationMinutes,
      findings: pillarResult.findings.length,
      recommendations: pillarResult.recommendations.length,
      insights: insights?.insights?.length || 0,
      changes_proposed: configProposal?.changes?.length || 0,
      cold_start: isColdStart,
      regime_change: regime.detected,
      sample_size: pillarResult.sampleSize,
      report: report?.subject,
    };

    log.info('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    log.info('EVOLUTION NODE RUN COMPLETE');
    log.info(`Pillar: ${pillar}`);
    log.info(`Mode: ${runMode}`);
    log.info(`Duration: ${durationMinutes} min`);
    log.info(`Findings: ${pillarResult.findings.length}`);
    log.info(`Recommendations: ${pillarResult.recommendations.length}`);
    log.info(`Insights: ${insights?.insights?.length || 0}`);
    log.info(`Changes proposed: ${configProposal?.changes?.length || 0}`);
    log.info(`Sample size: ${pillarResult.sampleSize}`);
    log.info(`Cold start: ${isColdStart}`);
    log.info(`Regime change: ${regime.detected}`);
    log.info('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

    return summary;

  } catch (err) {
    log.fatal('Evolution Node failed', err.message);
    await logSystemError('evolution_pipeline_failed', err.message, {
      projectSlug, severity: 'critical',
    });
    throw err;
  }
}

export default runPipeline;
