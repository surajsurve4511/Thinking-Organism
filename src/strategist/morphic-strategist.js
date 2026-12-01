/**
 * Morphic Self-Compiling Strategist Node
 * 
 * Maps qualified leads to psychological conversion angles
 * and auto-compiles the angle classifier into native code.
 */

import { hasTool, executeTool, compileAndRegister } from '../morphic/registry.js';
import { generateCode } from '../shared/codex.js';
import { dbQuery } from '../shared/db.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('MORPHIC:STRATEGIST');
const TOOL_NAME = 'classify_attack_angle';

/**
 * Assign an attack angle to a qualified lead.
 * 
 * @param {Object} lead 
 * @param {string} lead.id
 * @param {string} lead.business_name
 * @param {string} lead.painCategory
 * @param {number} lead.score
 * @returns {Promise<{ leadId: string, angle: string, pitchSummary: string, zeroTokens: boolean, latencyMs: number }>}
 */
export async function strategizeLead(lead) {
  log.info(`Strategizing attack angle for "${lead.business_name}" (${lead.painCategory})`);

  let strategy = null;
  let zeroTokens = false;
  let latencyMs = 0;

  // 1. Check if compiled angle classifier exists
  if (hasTool(TOOL_NAME)) {
    const t0 = Date.now();
    const exec = await executeTool(TOOL_NAME, lead.painCategory || 'GENERAL');
    strategy = exec.result;
    latencyMs = Date.now() - t0;
    zeroTokens = true;
    log.info(`[COMPILED] Lead "${lead.business_name}" angled in ${latencyMs}ms (0 tokens)`);
  } else {
    // 2. Fallback to Cognitive Reasoning via ChatGPT Plus
    log.info(`[UNCOMPILED] No native tool found for "${TOOL_NAME}". Invoking ChatGPT Plus...`);
    const t0 = Date.now();
    const systemPrompt = `You are the Lead Strategist. Map the pain category to one psychological angle: PAIN_AGITATION, SOCIAL_PROOF, ROI_DIRECT, URGENCY_SCARCITY. Output pure JSON: { angle: string, pitchSummary: string }.`;
    const userPrompt = `Lead: "${lead.business_name}"\nPain Category: ${lead.painCategory}`;

    const rawResponse = await generateCode({ systemPrompt, userPrompt, temperature: 0.1 });
    try {
      strategy = JSON.parse(rawResponse);
    } catch (_) {
      strategy = { angle: 'PAIN_AGITATION', pitchSummary: 'Highlight operational relief and revenue recovery.' };
    }
    latencyMs = Date.now() - t0;
    log.info(`[UNCOMPILED] Lead "${lead.business_name}" angled via LLM in ${latencyMs}ms`);

    // 3. Auto-compile angle classifier with Red-Team verification
    log.info(`Morphic auto-compiling "${TOOL_NAME}"...`);
    const examples = [
      {
        input: 'COLD_FOOD_DELAY',
        expectedOutput: { angle: 'PAIN_AGITATION', pitchSummary: 'Eliminate cold food refunds and delivery chaos.' }
      },
      {
        input: 'RUDE_SERVICE',
        expectedOutput: { angle: 'SOCIAL_PROOF', pitchSummary: 'Show how top local competitors maintain 4.8-star service.' }
      },
      {
        input: 'GENERAL',
        expectedOutput: { angle: 'ROI_DIRECT', pitchSummary: 'Boost monthly profit margins by 15%.' }
      }
    ];

    try {
      await compileAndRegister({
        toolName: TOOL_NAME,
        taskDescription: 'Map pain category strings to high-converting psychological outreach angles.',
        examples
      });
      log.info(`✅ Successfully auto-compiled and verified "${TOOL_NAME}"!`);
    } catch (compileErr) {
      log.warn(`Auto-compilation deferred: ${compileErr.message}`);
    }
  }

  // 4. Update Lead State to ANGLED in Local PGlite FSM
  const angle = strategy.angle || 'PAIN_AGITATION';
  await dbQuery(
    `UPDATE leads 
     SET current_state = 'ANGLED', 
         metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{angle}', to_jsonb($1::text)),
         updated_at = NOW()
     WHERE id = $2`,
    [angle, lead.id]
  );

  return {
    leadId: lead.id,
    angle,
    pitchSummary: strategy.pitchSummary || 'Targeted value proposition',
    zeroTokens,
    latencyMs
  };
}
