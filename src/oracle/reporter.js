/**
 * Run Reporter — Stage 7
 * 
 * The Oracle's self-reporting contract. Every run produces a structured
 * report that the Evolution Node uses to evaluate source ROI.
 * 
 * The report is inserted into system_error_log (with SYSTEM agent type)
 * and also updates the oracle_runs table with final stats.
 */

import supabase from '../shared/supabase.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('ORACLE:REPORTER');

/**
 * Creates the initial stats object for a new Oracle run.
 */
export function initRunStats() {
  return {
    leads_discovered: 0,
    leads_deduplicated: 0,
    leads_discarded_incomplete: 0,
    signals_inserted: 0,
    signals_by_type: {},
    signals_duplicate_skipped: 0,
    sources_queried: [],
    llm_extractions_total: 0,
    llm_extraction_failures: 0,
    rate_limit_events: 0,
    errors: 0,
    api_calls_made: 0,
    intents_processed: 0,
    intents_total: 0,
    budget_limit_reached: false,
  };
}

/**
 * Records a signal insertion in the run stats.
 */
export function recordSignal(stats, signalType) {
  stats.signals_inserted++;
  stats.signals_by_type[signalType] = (stats.signals_by_type[signalType] || 0) + 1;
}

/**
 * Generates and stores the final run report.
 * 
 * @param {string} runId - UUID of the oracle_runs record
 * @param {Object} stats - Accumulated run statistics
 * @param {string} projectSlug - Project identifier
 * @param {Date} startTime - When the run started
 * @param {string} status - 'completed', 'failed', or 'interrupted'
 * @param {string} errorMessage - Optional error message for failed runs
 */
export async function generateRunReport(runId, stats, projectSlug, startTime, status = 'completed', errorMessage = null) {
  const endTime = new Date();
  const durationMs = endTime - startTime;
  const durationMinutes = Math.round(durationMs / 60000 * 10) / 10;

  const report = {
    ...stats,
    run_id: runId,
    project_slug: projectSlug,
    started_at: startTime.toISOString(),
    completed_at: endTime.toISOString(),
    duration_minutes: durationMinutes,
    status,
  };

  // Log the summary
  log.info('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  log.info(`ORACLE RUN ${status.toUpperCase()}`);
  log.info(`Duration: ${durationMinutes} minutes`);
  log.info(`Leads discovered: ${stats.leads_discovered}`);
  log.info(`Leads deduplicated: ${stats.leads_deduplicated}`);
  log.info(`Leads discarded (incomplete): ${stats.leads_discarded_incomplete}`);
  log.info(`Signals inserted: ${stats.signals_inserted}`);
  log.info(`Signal breakdown:`, stats.signals_by_type);
  log.info(`LLM calls: ${stats.llm_extractions_total} (failures: ${stats.llm_extraction_failures})`);
  log.info(`API calls: ${stats.api_calls_made}`);
  log.info(`Rate limit events: ${stats.rate_limit_events}`);
  log.info(`Errors: ${stats.errors}`);
  if (stats.budget_limit_reached) {
    log.info('Daily budget limit was reached');
  }
  log.info('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  // Store report in system_error_log (as an info-level system event)
  try {
    await supabase
      .from('system_error_log')
      .insert({
        agent: 'SYSTEM',
        error_type: 'oracle_run_report',
        error_message: `Oracle run ${status}: ${stats.leads_discovered} leads, ${stats.signals_inserted} signals in ${durationMinutes}m`,
        error_context: report,
        project_slug: projectSlug,
        severity: status === 'failed' ? 'high' : 'low',
        resolved: status !== 'failed',
        resolved_at: status !== 'failed' ? endTime.toISOString() : null,
      });
  } catch (err) {
    log.error('Failed to store run report', err.message);
  }

  // Update the oracle_runs record
  if (runId) {
    try {
      await supabase
        .from('oracle_runs')
        .update({
          status,
          stats: report,
          completed_at: endTime.toISOString(),
          error_message: errorMessage,
        })
        .eq('id', runId);
    } catch (err) {
      log.error('Failed to update oracle run', err.message);
    }
  }

  return report;
}

export default { initRunStats, recordSignal, generateRunReport };
