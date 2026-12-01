/**
 * Strategist Pipeline — The Context Engine
 * 
 * Processes SIGNAL_CONFIRMED leads in controlled batches:
 * 1. Load config ONCE per batch (consistency guarantee)
 * 2. For each lead: stale check → load package → select angle → assemble plan
 * 3. Commit Attack Plans to database
 * 4. Report to Evolution Node
 * 
 * Uses Gemini Flash — smaller batches, higher cost per lead.
 * NEVER falls back to Ollama. A lead without a quality Attack Plan must WAIT.
 */

import { loadConfig } from '../oracle/config.js';
import {
  fetchBatch, loadPackage, commitAttackPlan,
  escalateLead, requestRevalidation, logSystemError
} from './db-ops.js';
import { selectAngle } from './angle-selector.js';
import { assembleAttackPlan } from './attack-plan.js';
import { checkHealth } from './gemini.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('STRATEGIST');

// Stale qualification threshold (days)
const STALE_QUALIFICATION_DAYS = 7;

/**
 * Initialize run stats.
 */
function initRunStats() {
  return {
    leads_processed: 0,
    plans_committed: 0,
    leads_escalated: 0,
    leads_stale: 0,
    leads_errored: 0,
    gemini_calls: 0,
    angles_selected: {},
    avg_confidence: 0,
    batches_processed: 0,
  };
}

/**
 * Check if a lead's qualification is too old.
 * 
 * @param {Object} lead - Lead from v_strategist_queue
 * @param {number} maxDays - Maximum age in days
 * @returns {boolean} True if stale
 */
function isQualificationStale(lead, maxDays = STALE_QUALIFICATION_DAYS) {
  const age = lead.qualification_age_days;
  if (age === null || age === undefined) return false;
  return parseFloat(age) > maxDays;
}

/**
 * Process a single lead through the strategy pipeline.
 * 
 * @param {Object} queueLead - Lead from v_strategist_queue
 * @param {Object} config - Active config (frozen for this batch)
 * @param {string} configVersionId - Version ID for traceability
 * @param {Object} stats - Mutable run stats
 * @param {Object} options - { dryRun }
 */
async function processLead(queueLead, config, configVersionId, stats, options = {}) {
  const projectSlug = config._meta?.projectSlug || 'messmaster';

  try {
    // ── Stale Qualification Check ──
    if (isQualificationStale(queueLead)) {
      log.warn(`Stale qualification for ${queueLead.business_name}`, {
        ageDays: queueLead.qualification_age_days,
      });
      stats.leads_stale++;

      if (!options.dryRun) {
        await requestRevalidation(
          queueLead.lead_id,
          projectSlug,
          `Qualification is ${Math.round(queueLead.qualification_age_days)} days old (threshold: ${STALE_QUALIFICATION_DAYS})`
        );
      }
      return;
    }

    // ── Load Full Package ──
    const pkg = await loadPackage(queueLead.lead_id);
    if (!pkg || !pkg.lead) {
      log.error(`Failed to load package for ${queueLead.lead_id}`);
      stats.leads_errored++;
      return;
    }

    const lead = pkg.lead;
    const signals = pkg.signals || [];
    const qualRecord = pkg.qualification_event || queueLead.qualification_record || {};

    log.info(`Strategizing: ${lead.business_name}`, {
      signals: signals.length,
      painScore: qualRecord?.signal_quality?.addressable_pain_score,
      timing: qualRecord?.timing?.classification,
    });

    // ── Stage: Angle Selection (Gemini Call 1) ──
    const angleSelection = await selectAngle(lead, signals, qualRecord, config);
    stats.gemini_calls++;

    // ── Stage: Attack Plan Assembly (Gemini Call 2) ──
    const attackPlan = await assembleAttackPlan(
      lead, signals, angleSelection, qualRecord, config, configVersionId
    );
    stats.gemini_calls++;

    // ── Check for critical validation failures ──
    const criticalErrors = (attackPlan._validation_warnings || [])
      .filter(w => w.startsWith('CRITICAL'));

    if (criticalErrors.length > 0) {
      log.error(`Critical validation failure for ${lead.business_name}`, criticalErrors);

      if (!options.dryRun) {
        await escalateLead(queueLead.lead_id, projectSlug, 'attack_plan_validation_failed', {
          critical_errors: criticalErrors,
          angle_selected: angleSelection.selected_angle,
        });
      }

      stats.leads_escalated++;
      return;
    }

    // ── Record stats ──
    stats.leads_processed++;
    const angle = angleSelection.selected_angle;
    stats.angles_selected[angle] = (stats.angles_selected[angle] || 0) + 1;

    // Running average confidence
    stats.avg_confidence = (
      (stats.avg_confidence * (stats.plans_committed)) + angleSelection.confidence_level
    ) / (stats.plans_committed + 1);

    if (options.dryRun) {
      log.info(`[DRY] Attack Plan ready: ${lead.business_name}`, {
        angle: angleSelection.selected_angle,
        confidence: angleSelection.confidence_level,
        register: angleSelection.emotional_register,
        force: angleSelection.motivational_force,
        evidenceItems: attackPlan.evidence_package?.length || 0,
        prohibitions: attackPlan.prohibition_list?.length || 0,
        cta: attackPlan.desired_action?.cta_text,
      });
      stats.plans_committed++;
      return;
    }

    // ── Commit Attack Plan ──
    await commitAttackPlan(queueLead.lead_id, projectSlug, attackPlan);
    stats.plans_committed++;

  } catch (err) {
    stats.leads_errored++;
    log.error(`Processing failed for ${queueLead.business_name || queueLead.lead_id}`, err.message);

    // DO NOT fall back to Ollama. Let the lead wait.
    if (!options.dryRun) {
      try {
        await escalateLead(queueLead.lead_id, projectSlug, 'strategist_error', {
          error: err.message,
        });
      } catch (escalateErr) {
        log.error('Failed to escalate after error', escalateErr.message);
      }
    }

    await logSystemError('strategist_lead_failed', err.message, {
      projectSlug,
      leadId: queueLead.lead_id,
      severity: 'medium',
    });
  }
}

/**
 * Run the full Strategist pipeline.
 * 
 * @param {string} projectSlug 
 * @param {Object} options - { dryRun, maxBatches, batchSize }
 */
export async function runPipeline(projectSlug = 'messmaster', options = {}) {
  const startTime = new Date();
  const stats = initRunStats();
  const maxBatches = options.maxBatches || 50;

  log.info('═══════════════════════════════════════════');
  log.info('STRATEGIST AWAKENING');
  log.info(`Project: ${projectSlug}`);
  log.info(`Mode: ${options.dryRun ? 'DRY RUN' : 'LIVE'}`);
  log.info('═══════════════════════════════════════════');

  try {
    // ── Pre-flight: Gemini Health ──
    const geminiHealth = await checkHealth();
    if (!geminiHealth.healthy) {
      log.fatal('Gemini Flash is not available. The Strategist cannot run without it.');
      log.fatal(`Reason: ${geminiHealth.reason}`);
      throw new Error('Gemini Flash unavailable — Strategist requires external LLM');
    }

    for (let batchNum = 0; batchNum < maxBatches; batchNum++) {
      // ── Load config ONCE per batch (consistency guarantee) ──
      const config = await loadConfig(projectSlug);
      const configVersionId = config._meta?.versionId || 'unknown';
      const batchSize = options.batchSize || config.strategist?.batch_size || 5;

      log.info(`Config version: ${configVersionId}`);

      // ── Fetch batch ──
      const batch = await fetchBatch(projectSlug, batchSize);

      if (batch.length === 0) {
        log.info('No SIGNAL_CONFIRMED leads remaining. Strategist standing down.');
        break;
      }

      log.info(`\n── Batch ${batchNum + 1} (${batch.length} leads) ──`);

      // ── Process each lead with same config version ──
      for (const lead of batch) {
        await processLead(lead, config, configVersionId, stats, options);
      }

      stats.batches_processed++;

      if (batch.length < batchSize) {
        log.info('Batch was smaller than requested — all leads processed.');
        break;
      }
    }

    // ── Generate Run Report ──
    const report = generateReport(stats, projectSlug, startTime);
    await storeReport(report, projectSlug);
    return report;

  } catch (err) {
    log.fatal('Strategist pipeline failed', err.message);
    await logSystemError('pipeline_fatal_error', err.message, {
      projectSlug,
      severity: 'critical',
    });
    throw err;
  }
}

/**
 * Generate structured run report.
 */
function generateReport(stats, projectSlug, startTime) {
  const endTime = new Date();
  const durationMinutes = Math.round((endTime - startTime) / 60000 * 10) / 10;

  const report = {
    ...stats,
    project_slug: projectSlug,
    started_at: startTime.toISOString(),
    completed_at: endTime.toISOString(),
    duration_minutes: durationMinutes,
    avg_confidence: Math.round(stats.avg_confidence * 100) / 100,
  };

  log.info('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  log.info('STRATEGIST RUN COMPLETE');
  log.info(`Duration: ${durationMinutes} minutes`);
  log.info(`Processed: ${stats.leads_processed}`);
  log.info(`Plans committed: ${stats.plans_committed}`);
  log.info(`Escalated: ${stats.leads_escalated}`);
  log.info(`Stale (revalidation): ${stats.leads_stale}`);
  log.info(`Errors: ${stats.leads_errored}`);
  log.info(`Gemini calls: ${stats.gemini_calls}`);
  log.info(`Avg confidence: ${report.avg_confidence}`);
  log.info(`Angle distribution:`, stats.angles_selected);
  log.info('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  return report;
}

/**
 * Store the run report.
 */
async function storeReport(report, projectSlug) {
  try {
    const supabase = (await import('../shared/supabase.js')).default;
    await supabase
      .from('system_error_log')
      .insert({
        agent: 'SYSTEM',
        error_type: 'strategist_run_report',
        error_message: `Strategist: ${report.plans_committed} plans, avg confidence ${report.avg_confidence}, angles: ${JSON.stringify(report.angles_selected)}`,
        error_context: report,
        project_slug: projectSlug,
        severity: 'low',
        resolved: true,
        resolved_at: new Date().toISOString(),
      });
  } catch (err) {
    log.error('Failed to store run report', err.message);
  }
}

export default runPipeline;
