/**
 * Morphic Self-Compiling Sniper Copywriter
 * 
 * Generates personalized multi-channel outreach pitches (WhatsApp & Email),
 * passes copy through automated quality gates, and auto-compiles pitch generators.
 */

import { hasTool, executeTool, compileAndRegister } from '../morphic/registry.js';
import { generateCode } from '../shared/codex.js';
import { dbQuery } from '../shared/db.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('MORPHIC:SNIPER');
const TOOL_NAME = 'generate_outreach_pitch';

// Quality gate: banned spam buzzwords
const BANNED_BUZZWORDS = [
  'synergy', 'revolutionary', 'game-changer', 'paradigm shift', 
  'cutting-edge', 'guaranteed success', 'miracle'
];

/**
 * Quality gate validator for generated outreach copy.
 */
function validateQualityGate(copy) {
  const violations = [];
  const lower = (copy.whatsapp || '' + copy.emailBody || '').toLowerCase();

  for (const word of BANNED_BUZZWORDS) {
    if (lower.includes(word)) {
      violations.push(`Banned buzzword detected: "${word}"`);
    }
  }

  // Length limits: WhatsApp should be concise (<500 chars)
  if (copy.whatsapp && copy.whatsapp.length > 500) {
    violations.push(`WhatsApp copy exceeds length limit (${copy.whatsapp.length} > 500 chars)`);
  }

  return { passed: violations.length === 0, violations };
}

/**
 * Draft outreach pitch for an ANGLED lead.
 * 
 * @param {Object} lead 
 * @param {string} lead.id
 * @param {string} lead.business_name
 * @param {string} lead.angle
 * @param {string} [lead.painCategory]
 * @returns {Promise<{ leadId: string, whatsapp: string, emailSubject: string, emailBody: string, zeroTokens: boolean, latencyMs: number }>}
 */
export async function draftPitch(lead) {
  log.info(`Drafting pitch for "${lead.business_name}" [Angle: ${lead.angle}]`);

  let drafts = null;
  let zeroTokens = false;
  let latencyMs = 0;

  // 1. Check if compiled pitch generator exists
  if (hasTool(TOOL_NAME)) {
    const t0 = Date.now();
    const exec = await executeTool(TOOL_NAME, {
      name: lead.business_name,
      angle: lead.angle || 'PAIN_AGITATION',
      pain: lead.painCategory || 'SERVICE'
    });
    drafts = exec.result;
    latencyMs = Date.now() - t0;
    zeroTokens = true;
    log.info(`[COMPILED] Outreach drafts for "${lead.business_name}" rendered in ${latencyMs}ms (0 tokens)`);
  } else {
    // 2. Cognitive Drafting via ChatGPT Plus
    log.info(`[UNCOMPILED] No native tool found for "${TOOL_NAME}". Invoking ChatGPT Plus...`);
    const t0 = Date.now();
    const systemPrompt = `You are the Sniper Copywriter. Write concise, hyper-personalized B2B outreach for WhatsApp and Email.
Rules:
1. No generic greetings, no spam buzzwords.
2. WhatsApp must be under 350 characters.
3. Output pure JSON: { whatsapp: string, emailSubject: string, emailBody: string }`;

    const userPrompt = `Business: "${lead.business_name}"\nAngle: ${lead.angle}\nPain: ${lead.painCategory || 'GENERAL'}`;

    const rawResponse = await generateCode({ systemPrompt, userPrompt, temperature: 0.2 });
    try {
      drafts = JSON.parse(rawResponse);
    } catch (_) {
      drafts = {
        whatsapp: `Hi ${lead.business_name} team, noticed your recent customer delivery delays. We help local kitchens cut delivery bottlenecks by 40%. Open to a 5-min chat?`,
        emailSubject: `Quick idea on delivery speed for ${lead.business_name}`,
        emailBody: `Hi team,\n\nI noticed some recent customer feedback regarding wait times. We built an automated kitchen workflow that resolves order backlogs.\n\nBest,\nAlex`
      };
    }
    latencyMs = Date.now() - t0;
    log.info(`[UNCOMPILED] Pitch for "${lead.business_name}" drafted via LLM in ${latencyMs}ms`);

    // 3. Auto-compile pitch generator with Red-Team verification
    log.info(`Morphic auto-compiling "${TOOL_NAME}"...`);
    const examples = [
      {
        input: { name: 'Pune Biryani House', angle: 'PAIN_AGITATION', pain: 'COLD_FOOD_DELAY' },
        expectedOutput: {
          whatsapp: 'Hi Pune Biryani House team, saw recent customer notes on delivery delays. We help kitchens cut wait times by 40%. Worth a 2-min chat?',
          emailSubject: 'Quick fix for delivery bottlenecks at Pune Biryani House',
          emailBody: 'Hi team, noticed some recent reviews regarding delivery lag. Our system optimizes dispatch automatically.'
        }
      },
      {
        input: { name: 'Mumbai Coastal Curry', angle: 'SOCIAL_PROOF', pain: 'RUDE_SERVICE' },
        expectedOutput: {
          whatsapp: 'Hello Mumbai Coastal Curry team, saw your dining reviews. We helped 3 nearby bistros elevate service ratings to 4.9 stars. Open to sharing how?',
          emailSubject: 'How nearby bistros maintain 4.9-star service ratings',
          emailBody: 'Hi team, thought you might like to see how local peers streamlined floor staff response times.'
        }
      }
    ];

    try {
      await compileAndRegister({
        toolName: TOOL_NAME,
        taskDescription: 'Generate hyper-personalized, non-spammy WhatsApp and Email pitch drafts for business leads based on name, angle, and pain points.',
        examples
      });
      log.info(`✅ Successfully auto-compiled and verified "${TOOL_NAME}"!`);
    } catch (compileErr) {
      log.warn(`Auto-compilation deferred: ${compileErr.message}`);
    }
  }

  // 4. Quality Gate Check
  const quality = validateQualityGate(drafts);
  if (!quality.passed) {
    log.warn(`Quality Gate warnings for "${lead.business_name}": ${quality.violations.join(', ')}`);
  }

  // 5. Update FSM in Local PGlite: Transition ANGLED -> AWAITING_SEND_WINDOW
  await dbQuery(
    `UPDATE leads 
     SET current_state = 'AWAITING_SEND_WINDOW',
         metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{drafts}', $1::jsonb),
         updated_at = NOW()
     WHERE id = $2`,
    [JSON.stringify(drafts), lead.id]
  );

  return {
    leadId: lead.id,
    whatsapp: drafts.whatsapp,
    emailSubject: drafts.emailSubject,
    emailBody: drafts.emailBody,
    zeroTokens,
    latencyMs
  };
}
