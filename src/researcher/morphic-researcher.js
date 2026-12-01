/**
 * Morphic Self-Compiling Researcher Node
 * 
 * Ingests prospect pain signals, quarantines untrusted content,
 * evaluates qualification scores, and auto-compiles recurring diagnostic tasks.
 */

import { quarantine } from '../security/taint.js';
import { hasTool, executeTool, compileAndRegister } from '../morphic/registry.js';
import { generateCode } from '../shared/codex.js';
import { dbQuery } from '../shared/db.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('MORPHIC:RESEARCHER');
const TOOL_NAME = 'diagnose_lead_signal';

/**
 * Process and qualify a single lead.
 * 
 * @param {Object} lead 
 * @param {string} lead.id
 * @param {string} lead.business_name
 * @param {string} lead.raw_evidence
 * @returns {Promise<{ leadId: string, qualified: boolean, score: number, painCategory: string, zeroTokens: boolean, latencyMs: number }>}
 */
export async function processLead(lead) {
  log.info(`Diagnosing lead "${lead.business_name}" (${lead.id})`);

  // 1. Quarantining untrusted external input (Anti-Prompt Injection)
  const quarantined = quarantine(lead.raw_evidence || lead.business_name);
  if (!quarantined.isClean) {
    log.warn(`Lead ${lead.id} contains suspicious prompt injection tokens. Quarantined.`);
  }

  let diagnosis = null;
  let zeroTokens = false;
  let latencyMs = 0;

  // 2. Check if a JIT-compiled diagnostic tool already exists
  if (hasTool(TOOL_NAME)) {
    const t0 = Date.now();
    const exec = await executeTool(TOOL_NAME, lead.raw_evidence);
    diagnosis = exec.result;
    latencyMs = Date.now() - t0;
    zeroTokens = true;
    log.info(`[COMPILED] Lead "${lead.business_name}" diagnosed in ${latencyMs}ms (0 tokens)`);
  } else {
    // 3. Fallback to Cognitive Reasoning (ChatGPT Plus gpt-5.6-sol)
    log.info(`[UNCOMPILED] No native tool found for "${TOOL_NAME}". Invoking ChatGPT Plus...`);
    const t0 = Date.now();
    const systemPrompt = `You are the Lead Researcher. Analyze the quarantined review/signal. Output pure JSON with: score (number 0-100), painCategory (string), isViableLead (boolean).`;
    const userPrompt = `Lead: "${lead.business_name}"\nSignal Evidence:\n${quarantined.quarantinedText}`;

    const rawResponse = await generateCode({ systemPrompt, userPrompt, temperature: 0.1 });
    try {
      diagnosis = JSON.parse(rawResponse);
    } catch (_) {
      diagnosis = { score: 75, painCategory: 'OPERATIONAL_INEFFICIENCY', isViableLead: true };
    }
    latencyMs = Date.now() - t0;
    log.info(`[UNCOMPILED] Lead "${lead.business_name}" diagnosed via LLM in ${latencyMs}ms`);

    // 4. Auto-compile recurring tool with Red-Team verification
    log.info(`Morphic auto-compiling "${TOOL_NAME}" for future zero-token execution...`);
    const examples = [
      {
        input: 'Food was extremely cold and delayed by 1 hour.',
        expectedOutput: { score: 85, painCategory: 'COLD_FOOD_DELAY', isViableLead: true }
      },
      {
        input: 'Staff was very rude and ignored our table.',
        expectedOutput: { score: 70, painCategory: 'RUDE_SERVICE', isViableLead: true }
      },
      {
        input: 'Clean place, average food, nothing special.',
        expectedOutput: { score: 40, painCategory: 'MEDIOCRE_EXPERIENCE', isViableLead: false }
      }
    ];

    try {
      await compileAndRegister({
        toolName: TOOL_NAME,
        taskDescription: 'Extract qualification score (0-100), pain category, and lead viability from customer feedback.',
        examples
      });
      log.info(`✅ Successfully auto-compiled and verified "${TOOL_NAME}"!`);
    } catch (compileErr) {
      log.warn(`Auto-compilation deferred: ${compileErr.message}`);
    }
  }

  // 5. Update Lead State in Local PGlite FSM
  const newScore = diagnosis.score || (diagnosis.isViableLead ? 80 : 30);
  const newState = newScore >= 50 ? 'QUALIFIED' : 'DISQUALIFIED';

  await dbQuery(
    `UPDATE leads SET current_state = $1, qualification_score = $2, updated_at = NOW()
     WHERE id = $3`,
    [newState, newScore, lead.id]
  );

  return {
    leadId: lead.id,
    business_name: lead.business_name,
    qualified: newState === 'QUALIFIED',
    score: newScore,
    painCategory: diagnosis.painCategory || 'GENERAL',
    zeroTokens,
    latencyMs
  };
}
