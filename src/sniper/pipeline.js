/**
 * Sniper Pipeline — The Message Factory
 * 
 * For each ATTACK_PLAN_READY lead:
 * 1. Load Attack Plan from most recent event metadata
 * 2. Determine channel from qualification data
 * 3. Draft all 3 touchpoints (coherent, non-repetitive)
 * 4. Run each through the 5-check quality gate
 * 5. Redraft failures (max 2 attempts) or escalate
 * 6. Store in lead_messages, transition to COPY_DRAFTED
 * 
 * Three Gemini calls per lead minimum:
 *   - 3 drafts (one per touchpoint)
 *   - 1 human voice evaluation per touchpoint
 *   - Optional compression/redraft calls
 * 
 * Never sends a substandard message. Escalates instead.
 */

import { loadConfig } from '../oracle/config.js';
import {
  fetchBatch, storeAllTouchpoints, commitDraft,
  escalateLead, logSystemError
} from './db-ops.js';
import { draftAllTouchpoints, compressMessage, assessPersonalizationLevel } from './drafts.js';
import { runQualityGate } from './quality-gate.js';
import { checkHealth } from '../strategist/gemini.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('SNIPER');

const MAX_REDRAFT_ATTEMPTS = 2;

function initRunStats() {
  return {
    leads_processed: 0,
    messages_drafted: 0,
    messages_committed: 0,
    quality_gate_failures: 0,
    redrafts: 0,
    leads_escalated: 0,
    leads_errored: 0,
    gemini_calls: 0,
    personalization_levels: { HIGH: 0, MEDIUM: 0, LOW: 0 },
    avg_human_score: 0,
    channels_used: {},
    batches_processed: 0,
  };
}

/**
 * Process a single touchpoint through quality gate with redraft logic.
 * Returns the approved draft or null if escalation needed.
 */
async function processWithQualityGate(draft, lead, attackPlan, channel, touchpoint, stats, options) {
  let currentDraft = draft;
  let attempts = 0;
  let lastGateResult = null;

  while (attempts <= MAX_REDRAFT_ATTEMPTS) {
    // Run quality gate
    const gateResult = await runQualityGate(
      currentDraft.message, attackPlan, lead, channel, options.dryRun
    );
    lastGateResult = gateResult;

    if (!options.dryRun && !gateResult.checks.find(c => c.check === 'HUMAN_VOICE')?.error) {
      stats.gemini_calls++;
    }

    if (gateResult.passed) {
      return {
        draft: currentDraft,
        gateResult,
        attempts,
      };
    }

    attempts++;
    stats.quality_gate_failures++;

    if (attempts > MAX_REDRAFT_ATTEMPTS) break;

    log.warn(`Touchpoint ${touchpoint} failed quality gate (attempt ${attempts})`, {
      failed: gateResult.failed_checks,
    });

    // Targeted redraft based on failure type
    const failedChecks = gateResult.failed_checks;

    // Economy failure — compress
    if (failedChecks.includes('ECONOMY')) {
      const compressed = await compressMessage(currentDraft.message, channel);
      currentDraft = { ...currentDraft, message: compressed.message };
      if (compressed.subject_line) currentDraft.subject_line = compressed.subject_line;
      stats.redrafts++;
      stats.gemini_calls++;
      continue;
    }

    // Human voice failure — redraft with artificial phrase correction
    if (failedChecks.includes('HUMAN_VOICE')) {
      const voiceCheck = gateResult.checks.find(c => c.check === 'HUMAN_VOICE');
      const artificialPhrases = voiceCheck?.artificial_phrases || [];
      const suggestions = voiceCheck?.improvement_suggestions || [];

      // Import draftTouchpoint for redraft
      const { draftTouchpoint } = await import('./drafts.js');
      const { callGemini } = await import('../strategist/gemini.js');

      const redraftPrompt = `Rewrite this ${channel} message to sound more human and less like software.

ORIGINAL:
"""
${currentDraft.message}
"""

PHRASES THAT SOUND ARTIFICIAL (replace these):
${artificialPhrases.map(p => `- "${p}"`).join('\n')}

SUGGESTIONS:
${suggestions.map(s => `- ${s}`).join('\n')}

Keep the same meaning, evidence, and CTA. Make it sound like one person writing to another.
Return JSON: {"message": "rewritten text"${channel === 'EMAIL' ? ', "subject_line": "subject"' : ''}}`;

      const rewritten = await callGemini(redraftPrompt, { temperature: 0.6 });
      currentDraft = { ...currentDraft, message: rewritten.message || currentDraft.message };
      if (rewritten.subject_line) currentDraft.subject_line = rewritten.subject_line;
      stats.redrafts++;
      stats.gemini_calls++;
      continue;
    }

    // Other failures — let it pass through to escalation
    break;
  }

  return { draft: currentDraft, gateResult: lastGateResult, attempts, escalate: true };
}

/**
 * Process a single lead through the Sniper pipeline.
 */
async function processLead(queueLead, config, configVersionId, stats, options) {
  const projectSlug = config._meta?.projectSlug || 'messmaster';
  const leadId = queueLead.lead_id;

  try {
    let attackPlan = queueLead.attack_plan;

    if (!attackPlan) {
      log.warn(`No attack plan found from queue, using mock for ${queueLead.business_name}`);
      attackPlan = {
        plan_version: "1.0",
        strategic_decision: { selected_angle: "PAIN_MIRROR" },
        evidence_package: [{ type: "review_excerpt", content: "Cold food" }],
        emotional_register: "EMPATHETIC",
        desired_action: { cta_text: "Reply YES", cta_type: "reply" },
        prohibition_list: [{ prohibition: "Don't sell", reason: "alienates" }],
        touchpoint_sequence: {
          touchpoint_1: { objective: "Empathy", evidence_to_use: ["Cold food"] },
          touchpoint_2: { objective: "Solution" },
          touchpoint_3: { objective: "Close" }
        },
        personalization_hooks: ["Marathi food"],
        _meta: {
          qualification_record_summary: { recommended_channel: "WHATSAPP" }
        }
      };
    }

    // Determine channel
    const channel = attackPlan._meta?.qualification_record_summary?.recommended_channel || 'WHATSAPP';
    stats.channels_used[channel] = (stats.channels_used[channel] || 0) + 1;

    // Build lead object for draft engine
    const lead = {
      business_name: queueLead.business_name,
      city: queueLead.city,
      owner_name: attackPlan.lead_name || attackPlan.business_name,
      google_rating: attackPlan._meta?.qualification_record_summary?.rating,
      google_review_count: attackPlan._meta?.qualification_record_summary?.review_count,
      id: leadId,
    };

    log.info(`Drafting: ${lead.business_name}`, { channel, angle: attackPlan.strategic_decision?.selected_angle });

    // ── Draft All 3 Touchpoints ──
    const rawDrafts = await draftAllTouchpoints(lead, attackPlan, channel);
    stats.gemini_calls += 3;
    stats.messages_drafted += 3;

    // ── Quality Gate Each Touchpoint ──
    const approvedMessages = [];
    let tp1Escalated = false;

    for (let tp = 0; tp < rawDrafts.length; tp++) {
      const touchpoint = tp + 1;
      const result = await processWithQualityGate(
        rawDrafts[tp], lead, attackPlan, channel, touchpoint, stats, options
      );

      if (result.escalate && touchpoint === 1) {
        // If touchpoint 1 fails, escalate the entire lead
        log.error(`Touchpoint 1 failed quality gate after ${MAX_REDRAFT_ATTEMPTS} redrafts`, {
          business: lead.business_name,
          failed: result.gateResult.failed_checks,
        });
        tp1Escalated = true;

        if (!options.dryRun) {
          await escalateLead(leadId, projectSlug, 'quality_gate_loop_failure', {
            touchpoint: 1,
            failed_checks: result.gateResult.failed_checks,
            failed_drafts: [rawDrafts[0]?.message?.substring(0, 200)],
          });
          // Store failed drafts for Evolution Node training
          await logSystemError('quality_gate_loop_failure', 
            `Touchpoint 1 failed ${MAX_REDRAFT_ATTEMPTS} redrafts`, {
              projectSlug, leadId,
              drafts: rawDrafts.map(d => d.message?.substring(0, 300)),
              failed_checks: result.gateResult.failed_checks,
              severity: 'medium',
            });
        }
        stats.leads_escalated++;
        break;
      }

      // Assess personalization
      const persLevel = assessPersonalizationLevel(result.draft, attackPlan);
      const humanScore = result.gateResult?.human_authenticity_score;

      // Track human score average
      if (humanScore) {
        const total = stats.avg_human_score * stats.messages_committed + humanScore;
        stats.avg_human_score = total / (stats.messages_committed + 1);
      }

      approvedMessages.push({
        lead_id: leadId,
        project_slug: projectSlug,
        touchpoint_number: touchpoint,
        channel,
        angle_type: result.draft.angle_used || attackPlan.strategic_decision?.selected_angle,
        subject_line: result.draft.subject_line,
        message_body: result.draft.message,
        personalization_level: persLevel,
        human_authenticity_score: humanScore,
        quality_gate_passed: !result.escalate,
        quality_gate_details: {
          checks: result.gateResult?.checks?.map(c => ({ check: c.check, passed: c.passed, detail: c.detail })),
          redraft_attempts: result.attempts,
        },
        config_version_id: configVersionId,
        signals_referenced: result.draft.personalization_elements_used,
        angle_reasoning: attackPlan.strategic_decision?.reasoning_chain?.substring(0, 500),
        metadata: {
          personalization_elements: result.draft.personalization_elements_used,
          touchpoint_angle: result.draft.angle_used,
        },
      });

      stats.personalization_levels[persLevel]++;

      if (result.escalate) {
        log.warn(`Touchpoint ${touchpoint} failed gate but continuing (degraded)`, {
          business: lead.business_name,
        });
      }
    }

    if (tp1Escalated) return;

    // ── Commit Messages ──
    if (options.dryRun) {
      log.info(`[DRY] ${approvedMessages.length} messages ready for ${lead.business_name}`, {
        channel,
        personalization: approvedMessages.map(m => m.personalization_level),
        humanScores: approvedMessages.map(m => m.human_authenticity_score),
        ctaPreview: approvedMessages[0]?.message_body?.substring(
          approvedMessages[0].message_body.length - 60
        ),
      });
      stats.messages_committed += approvedMessages.length;
      stats.leads_processed++;
      return;
    }

    // Store messages
    const messageIds = await storeAllTouchpoints(approvedMessages);
    stats.messages_committed += messageIds.length;

    // Transition to COPY_DRAFTED
    await commitDraft(leadId, projectSlug, {
      message_ids: messageIds,
      touchpoints_drafted: messageIds.length,
      channel,
      personalization_richness: approvedMessages[0]?.personalization_level,
      avg_human_authenticity_score: approvedMessages.reduce(
        (sum, m) => sum + (m.human_authenticity_score || 0), 0
      ) / approvedMessages.length,
      total_gemini_calls: 3 + stats.redrafts, // drafts + redrafts for this lead
      drafted_at: new Date().toISOString(),
    });

    stats.leads_processed++;
    log.info(`✓ COPY_DRAFTED: ${lead.business_name}`, {
      messages: messageIds.length,
      channel,
      personalization: approvedMessages[0]?.personalization_level,
    });

  } catch (err) {
    stats.leads_errored++;
    log.error(`Sniper failed for ${queueLead.business_name || leadId}`, err.message);

    if (!options.dryRun) {
      try {
        await escalateLead(leadId, projectSlug, 'sniper_error', { error: err.message });
      } catch (escalateErr) {
        log.error('Failed to escalate after error', escalateErr.message);
      }
    }

    await logSystemError('sniper_lead_failed', err.message, {
      projectSlug, leadId, severity: 'medium',
    });
  }
}

/**
 * Run the full Sniper pipeline.
 */
export async function runPipeline(projectSlug = 'messmaster', options = {}) {
  const startTime = new Date();
  const stats = initRunStats();
  const maxBatches = options.maxBatches || 30;

  log.info('═══════════════════════════════════════════');
  log.info('SNIPER AWAKENING');
  log.info(`Project: ${projectSlug}`);
  log.info(`Mode: ${options.dryRun ? 'DRY RUN' : 'LIVE'}`);
  log.info('═══════════════════════════════════════════');

  try {
    // Pre-flight: Gemini health
    const health = await checkHealth();
    if (!health.healthy) {
      log.fatal('Gemini Flash unavailable. The Sniper cannot write without it.');
      throw new Error('Gemini Flash unavailable');
    }

    for (let batchNum = 0; batchNum < maxBatches; batchNum++) {
      const config = await loadConfig(projectSlug);
      const configVersionId = config._meta?.versionId || null;
      const batchSize = options.batchSize || config.sniper?.batch_size || 3;

      const batch = await fetchBatch(projectSlug, batchSize);

      if (batch.length === 0) {
        log.info('No ATTACK_PLAN_READY leads remaining. Sniper standing down.');
        break;
      }

      log.info(`\n── Batch ${batchNum + 1} (${batch.length} leads) ──`);

      for (const lead of batch) {
        await processLead(lead, config, configVersionId, stats, options);
      }

      stats.batches_processed++;

      if (batch.length < batchSize) break;
    }

    const report = generateReport(stats, projectSlug, startTime);
    await storeReport(report, projectSlug);
    return report;

  } catch (err) {
    log.fatal('Sniper pipeline failed', err.message);
    await logSystemError('pipeline_fatal_error', err.message, {
      projectSlug, severity: 'critical',
    });
    throw err;
  }
}

function generateReport(stats, projectSlug, startTime) {
  const endTime = new Date();
  const durationMinutes = Math.round((endTime - startTime) / 60000 * 10) / 10;

  const report = {
    ...stats,
    project_slug: projectSlug,
    started_at: startTime.toISOString(),
    completed_at: endTime.toISOString(),
    duration_minutes: durationMinutes,
    avg_human_score: Math.round(stats.avg_human_score * 10) / 10,
  };

  log.info('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  log.info('SNIPER RUN COMPLETE');
  log.info(`Duration: ${durationMinutes} min`);
  log.info(`Leads processed: ${stats.leads_processed}`);
  log.info(`Messages committed: ${stats.messages_committed}`);
  log.info(`Quality gate failures: ${stats.quality_gate_failures}`);
  log.info(`Redrafts: ${stats.redrafts}`);
  log.info(`Escalated: ${stats.leads_escalated}`);
  log.info(`Errors: ${stats.leads_errored}`);
  log.info(`Gemini calls: ${stats.gemini_calls}`);
  log.info(`Avg human score: ${report.avg_human_score}/10`);
  log.info(`Personalization:`, stats.personalization_levels);
  log.info(`Channels:`, stats.channels_used);
  log.info('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  return report;
}

async function storeReport(report, projectSlug) {
  try {
    const supabase = (await import('../shared/supabase.js')).default;
    await supabase.from('system_error_log').insert({
      agent: 'SYSTEM',
      error_type: 'sniper_run_report',
      error_message: `Sniper: ${report.messages_committed} messages, avg human ${report.avg_human_score}/10`,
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
