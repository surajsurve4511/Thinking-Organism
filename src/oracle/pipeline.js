/**
 * Oracle Pipeline — The 7-Stage Signal Prospector
 * 
 * This is the Oracle's brain — the disciplined pipeline that coordinates
 * all stages from config loading to run reporting.
 * 
 * The pipeline is:
 * 1. Load config from Supabase
 * 2. Check daily budget
 * 3. Generate search intents from config
 * 4. For each intent: query source → normalize → dedup → insert
 * 5. Extract signals via LLM
 * 6. Insert signals
 * 7. Generate run report
 * 
 * The Oracle discovers, extracts, normalizes, deduplicates, and stores.
 * It does NOT qualify. It does NOT strategize. It does NOT contact anyone.
 */

import { loadConfig } from './config.js';
import { generateSearchIntents } from './intents.js';
import { discoverBusinesses, nearbyCompetitorCount } from './google-places.js';
import { extractSignals, checkOllamaHealth } from './extractor.js';
import { normalizeLead } from './normalizer.js';
import {
  insertLead,
  insertSignal,
  insertCompetitivePressureSignal,
  insertLowDigitalPresenceSignal,
  insertLowRatingSignal,
  getDailyLeadCount,
  createOracleRun,
  logSystemError,
} from './db-ops.js';
import { initRunStats, recordSignal, generateRunReport } from './reporter.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('ORACLE');

/**
 * Runs the complete Oracle pipeline for a given project.
 * 
 * @param {string} projectSlug - The project identifier (e.g., 'messmaster')
 * @param {Object} options - Runtime options
 * @param {boolean} options.dryRun - If true, simulate without DB writes
 * @param {number} options.maxIntents - Override: max intents to process
 * @param {number} options.maxPerIntent - Override: max businesses per intent
 * @param {boolean} options.skipLlm - Skip LLM extraction (for testing source adapter)
 * @returns {Object} Run report
 */
export async function runPipeline(projectSlug = 'messmaster', options = {}) {
  const startTime = new Date();
  const stats = initRunStats();
  let runId = null;

  log.info('═══════════════════════════════════════════');
  log.info('ORACLE AWAKENING');
  log.info(`Project: ${projectSlug}`);
  log.info(`Mode: ${options.dryRun ? 'DRY RUN' : 'LIVE'}`);
  log.info('═══════════════════════════════════════════');

  try {
    // ══════════════════════════════════════════
    // STAGE 1: Load Configuration
    // ══════════════════════════════════════════
    const config = await loadConfig(projectSlug);
    const oracleConfig = config.oracle || {};
    const dailyBudget = oracleConfig.daily_budget || 50;

    // Create run tracking record
    if (!options.dryRun) {
      runId = await createOracleRun(projectSlug, config._meta?.configVersionId);
    }

    // ══════════════════════════════════════════
    // STAGE 2: Check Daily Budget
    // ══════════════════════════════════════════
    const todayCount = await getDailyLeadCount(projectSlug);
    let budgetRemaining = dailyBudget - todayCount;

    log.info(`Daily budget: ${todayCount}/${dailyBudget} used, ${budgetRemaining} remaining`);

    if (budgetRemaining <= 0) {
      log.info('Daily budget exhausted. Oracle standing down.');
      stats.budget_limit_reached = true;
      const report = await generateRunReport(runId, stats, projectSlug, startTime, 'completed');
      return report;
    }

    // ══════════════════════════════════════════
    // PRE-FLIGHT: Check Ollama Health
    // ══════════════════════════════════════════
    if (!options.skipLlm) {
      const ollamaStatus = await checkOllamaHealth();
      if (!ollamaStatus.healthy) {
        log.warn(`Ollama not available: ${ollamaStatus.reason}`);
        log.warn('Continuing with source-only signals (no LLM extraction)');
        options.skipLlm = true;
      }
    }

    // ══════════════════════════════════════════
    // STAGE 3: Generate Search Intents
    // ══════════════════════════════════════════
    let intents = generateSearchIntents(config);
    stats.intents_total = intents.length;

    if (options.maxIntents) {
      intents = intents.slice(0, options.maxIntents);
      log.info(`Limited to ${options.maxIntents} intents (override)`);
    }

    // ══════════════════════════════════════════
    // STAGE 4-6: Process Each Intent
    // ══════════════════════════════════════════
    for (const intent of intents) {
      if (budgetRemaining <= 0) {
        log.info('Budget reached during processing. Stopping.');
        stats.budget_limit_reached = true;
        break;
      }

      log.info(`\n── Intent: ${intent.id} ──`);
      log.info(`Query: "${intent.searchQuery}"`);

      try {
        // ── Stage 4a: Query Source ──
        const maxPerIntent = options.maxPerIntent || 20;
        const discovery = await discoverBusinesses(intent, {
          maxResults: Math.min(maxPerIntent, budgetRemaining + 10), // Extra for dedup
        });
        stats.api_calls_made += discovery.apiCalls;
        stats.sources_queried.push(intent.searchQuery);

        // ── Process Each Business ──
        for (const rawBusiness of discovery.businesses) {
          if (budgetRemaining <= 0) break;

          try {
            // ── Stage 4b: Normalize Identity ──
            const normalized = normalizeLead(rawBusiness, config);

            if (!normalized) {
              stats.leads_discarded_incomplete++;
              continue;
            }

            // ── Stage 5: Dedup + Insert ──
            let leadId;
            let isNew = false;

            if (options.dryRun) {
              log.info(`[DRY] Would insert: ${normalized.business_name}`, {
                phone: normalized.phone_raw,
                city: normalized.city,
                completeness: normalized._completeness,
              });
              continue;
            }

            const insertResult = await insertLead(normalized);
            leadId = insertResult.leadId;

            if (insertResult.wasDuplicate && insertResult.matchType !== 'contacted_registry') {
              stats.leads_deduplicated++;
              // Still process signals for existing lead — fresh pain on old lead is a new opportunity
            } else {
              isNew = true;
              stats.leads_discovered++;
              budgetRemaining--;
            }

            // ── Stage 6a: LLM Signal Extraction from Reviews ──
            if (!options.skipLlm && normalized._reviews.length > 0) {
              const extraction = await extractSignals(rawBusiness, config);
              stats.llm_extractions_total += extraction.llmCalls;
              stats.llm_extraction_failures += extraction.failures;

              for (const signal of extraction.signals) {
                const inserted = await insertSignal(leadId, signal, {
                  platform: normalized._source,
                  url: normalized.platform_url,
                  trust: normalized._sourceTrust,
                });

                if (inserted) {
                  recordSignal(stats, signal.signal_type);
                } else {
                  stats.signals_duplicate_skipped++;
                }
              }
            }

            // ── Stage 6b: Source-Derived Signals (no LLM needed) ──

            // Low digital presence signal
            await insertLowDigitalPresenceSignal(leadId, normalized, {
              platform: normalized._source,
              url: normalized.platform_url,
            });

            // Low rating signal
            const lowRatingResult = await insertLowRatingSignal(leadId, normalized, {
              platform: normalized._source,
              url: normalized.platform_url,
            });
            if (lowRatingResult) recordSignal(stats, 'LOW_RATING');

            // ── Stage 6c: Competitive Pressure Detection ──
            if (normalized.latitude && normalized.longitude) {
              try {
                const competition = await nearbyCompetitorCount(
                  normalized.latitude,
                  normalized.longitude,
                  normalized.business_type || 'restaurant',
                  oracleConfig.competitive_radius_meters || 1000
                );
                stats.api_calls_made += competition.apiCalls;

                if (competition.count >= (oracleConfig.competitive_threshold || 5)) {
                  const compResult = await insertCompetitivePressureSignal(
                    leadId,
                    competition.count,
                    competition.competitors,
                    { platform: 'GOOGLE_MAPS', url: normalized.platform_url }
                  );
                  if (compResult) recordSignal(stats, 'COMPETITOR_MENTION');
                }
              } catch (err) {
                log.warn(`Competition check failed for ${normalized.business_name}`, err.message);
              }
            }

          } catch (err) {
            stats.errors++;
            log.error(`Failed processing business: ${rawBusiness.businessName}`, err.message);

            await logSystemError('ORACLE', 'business_processing_failed', err.message, {
              projectSlug,
              businessName: rawBusiness.businessName,
              intentId: intent.id,
              severity: 'medium',
            });
          }
        }

        stats.intents_processed++;
        log.info(`Intent complete: ${intent.id}`, {
          discovered: stats.leads_discovered,
          budgetRemaining,
        });

      } catch (err) {
        stats.errors++;

        // Rate limit handling
        if (err.message?.includes('rate limit') || err.message?.includes('OVER_QUERY_LIMIT')) {
          stats.rate_limit_events++;
          log.warn(`Rate limited on intent ${intent.id}. Skipping to next.`);
        } else {
          log.error(`Intent failed: ${intent.id}`, err.message);
        }

        await logSystemError('ORACLE', 'intent_processing_failed', err.message, {
          projectSlug,
          intentId: intent.id,
          severity: err.message?.includes('rate limit') ? 'low' : 'high',
        });
      }
    }

    // ══════════════════════════════════════════
    // STAGE 7: Generate Run Report
    // ══════════════════════════════════════════
    const report = await generateRunReport(runId, stats, projectSlug, startTime, 'completed');
    log.info('ORACLE CYCLE COMPLETE');
    return report;

  } catch (err) {
    // Fatal pipeline error
    log.fatal('Oracle pipeline failed catastrophically', err.message);

    await logSystemError('ORACLE', 'pipeline_fatal_error', err.message, {
      projectSlug,
      severity: 'critical',
    });

    const report = await generateRunReport(runId, stats, projectSlug, startTime, 'failed', err.message);
    throw err;
  }
}

export default runPipeline;
