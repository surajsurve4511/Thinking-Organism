/**
 * Researcher Pipeline — Batch Processing Orchestrator
 * 
 * Processes DISCOVERED leads in controlled batches:
 * 1. Fetch batch from priority queue
 * 2. For each lead: claim → enrich → qualify → transition
 * 3. Between batches: health check, escalation backlog check
 * 4. Generate run report
 * 
 * Reads fresh config before each batch (Evolution Node updates take 
 * effect immediately without restart).
 */

import { loadConfig } from '../oracle/config.js';
import { fetchBatch, claimLead, releaseLead, qualifyLead as dbQualify, disqualifyLead, escalateLead, logSystemError, getEscalationBacklog } from './db-ops.js';
import { qualifyLead } from './qualifier.js';
import { enrichLead } from './enricher.js';
import { checkHealth as checkLlmHealth } from './llm.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('RESEARCHER');

/**
 * Initialize run stats.
 */
function initRunStats() {
  return {
    leads_processed: 0,
    leads_qualified: 0,
    leads_disqualified: 0,
    leads_escalated: 0,
    leads_skipped_claim: 0,
    leads_errored: 0,
    disqualification_reasons: {},
    llm_calls: 0,
    enrichments_completed: 0,
    enrichments_failed: 0,
    batches_processed: 0,
    escalation_backlog: 0,
  };
}

/**
 * Record a disqualification reason in stats.
 */
function recordDisqualification(stats, reason) {
  stats.leads_disqualified++;
  stats.disqualification_reasons[reason] = (stats.disqualification_reasons[reason] || 0) + 1;
}

/**
 * Process a single lead through the full qualification pipeline.
 * 
 * @param {Object} lead - Lead data from the batch
 * @param {Object} config - Active config
 * @param {Object} stats - Mutable run stats
 * @param {Object} options - { skipLlm, dryRun }
 */
async function processLead(lead, config, stats, options = {}) {
  const projectSlug = config._meta?.projectSlug || 'messmaster';

  // ── Step 1: Claim the lead ──
  if (!options.dryRun) {
    const claimed = await claimLead(lead.lead_id, projectSlug);
    if (!claimed) {
      stats.leads_skipped_claim++;
      log.debug(`Skipped ${lead.business_name} — already claimed`);
      return;
    }
  }

  try {
    // ── Step 2: Enrich (for medium-confidence leads) ──
    let enrichment = null;
    const weightedScore = parseFloat(lead.weighted_signal_score) || 0;
    const shouldEnrich = weightedScore < (config.researcher?.high_confidence_threshold ?? 5.0);

    if (shouldEnrich) {
      try {
        enrichment = await enrichLead(lead, config);
        stats.enrichments_completed++;
      } catch (err) {
        log.warn(`Enrichment failed for ${lead.business_name}`, err.message);
        stats.enrichments_failed++;
        // Enrichment failure is NOT a disqualification trigger
        enrichment = { enrichment_completed: false };
      }
    } else {
      log.debug(`Skipping enrichment for ${lead.business_name} — high confidence signals`);
    }

    // ── Step 3: Run 3-dimension qualification ──
    const assessment = await qualifyLead(lead, enrichment, config, {
      skipLlm: options.skipLlm,
    });

    stats.llm_calls += assessment.llm_calls || 0;
    stats.leads_processed++;

    // ── Step 4: Execute verdict ──
    if (options.dryRun) {
      log.info(`[DRY] ${assessment.verdict}: ${lead.business_name}`, {
        pain: assessment.signal_quality?.addressable_pain_score,
        reach: assessment.reachability?.score,
        timing: assessment.timing?.classification,
        reason: assessment.disqualification_reason || assessment.escalation_reason,
      });
      return;
    }

    switch (assessment.verdict) {
      case 'QUALIFIED':
        await dbQualify(lead.lead_id, projectSlug, assessment);
        stats.leads_qualified++;
        break;

      case 'DISQUALIFIED':
        await disqualifyLead(
          lead.lead_id,
          projectSlug,
          assessment.disqualification_reason,
          assessment
        );
        recordDisqualification(stats, assessment.disqualification_reason);
        break;

      case 'ESCALATE':
        await escalateLead(lead.lead_id, projectSlug, assessment);
        stats.leads_escalated++;
        break;

      default:
        log.error(`Unknown verdict: ${assessment.verdict}`);
        await releaseLead(lead.lead_id, projectSlug, 'unknown_verdict');
    }

  } catch (err) {
    stats.leads_errored++;
    log.error(`Processing failed for ${lead.business_name}`, err.message);

    // Release the claim so the lead can be retried
    if (!options.dryRun) {
      await releaseLead(lead.lead_id, projectSlug, 'processing_error');
    }

    await logSystemError('lead_processing_failed', err.message, {
      projectSlug,
      leadId: lead.lead_id,
      businessName: lead.business_name,
      severity: 'medium',
    });
  }
}

/**
 * Run the full Researcher pipeline.
 * 
 * @param {string} projectSlug 
 * @param {Object} options - { dryRun, skipLlm, maxBatches, batchSize }
 */
export async function runPipeline(projectSlug = 'messmaster', options = {}) {
  const startTime = new Date();
  const stats = initRunStats();
  const maxBatches = options.maxBatches || 100;

  log.info('═══════════════════════════════════════════');
  log.info('RESEARCHER AWAKENING');
  log.info(`Project: ${projectSlug}`);
  log.info(`Mode: ${options.dryRun ? 'DRY RUN' : 'LIVE'}`);
  log.info('═══════════════════════════════════════════');

  try {
    // ── Pre-flight: LLM Health ──
    if (!options.skipLlm) {
      const llmHealth = await checkLlmHealth();
      if (!llmHealth.healthy) {
        log.warn('Ollama not available — running with deterministic qualification only');
        options.skipLlm = true;
      } else {
        log.info('Ollama healthy ✓');
      }
    }

    for (let batchNum = 0; batchNum < maxBatches; batchNum++) {
      // ── Reload config each batch (Evolution Node updates take effect) ──
      const config = await loadConfig(projectSlug);
      const batchSize = options.batchSize || config.researcher?.batch_size || 10;

      // ── Fetch batch from priority queue ──
      const batch = await fetchBatch(projectSlug, batchSize);

      if (batch.length === 0) {
        log.info('No DISCOVERED leads remaining. Researcher standing down.');
        break;
      }

      log.info(`\n── Batch ${batchNum + 1} (${batch.length} leads) ──`);

      // ── Process each lead ──
      for (const lead of batch) {
        await processLead(lead, config, stats, options);
      }

      stats.batches_processed++;

      // ── Between-batch health checks ──
      // Check escalation backlog
      const backlog = await getEscalationBacklog(projectSlug);
      stats.escalation_backlog = backlog;

      if (backlog > (config.researcher?.max_escalation_backlog ?? 20)) {
        log.warn(`Escalation backlog is ${backlog} — consider reviewing escalated leads`);
      }

      // Check if there are more leads (avoid unnecessary batches)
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
    log.fatal('Researcher pipeline failed', err.message);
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
    qualification_rate: stats.leads_processed > 0
      ? Math.round(stats.leads_qualified / stats.leads_processed * 100)
      : 0,
  };

  log.info('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  log.info('RESEARCHER RUN COMPLETE');
  log.info(`Duration: ${durationMinutes} minutes`);
  log.info(`Processed: ${stats.leads_processed}`);
  log.info(`Qualified: ${stats.leads_qualified}`);
  log.info(`Disqualified: ${stats.leads_disqualified}`);
  log.info(`Escalated: ${stats.leads_escalated}`);
  log.info(`Skipped (claimed): ${stats.leads_skipped_claim}`);
  log.info(`Errors: ${stats.leads_errored}`);
  log.info(`Qualification rate: ${report.qualification_rate}%`);
  log.info(`Disqualification reasons:`, stats.disqualification_reasons);
  log.info(`Escalation backlog: ${stats.escalation_backlog}`);
  log.info(`LLM calls: ${stats.llm_calls}`);
  log.info('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  return report;
}

/**
 * Store the run report in system_error_log for Evolution Node.
 */
async function storeReport(report, projectSlug) {
  try {
    const supabase = (await import('../shared/supabase.js')).default;
    await supabase
      .from('system_error_log')
      .insert({
        agent: 'SYSTEM',
        error_type: 'researcher_run_report',
        error_message: `Researcher: ${report.leads_qualified} qualified, ${report.leads_disqualified} disqualified, ${report.leads_escalated} escalated (${report.qualification_rate}% rate)`,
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
