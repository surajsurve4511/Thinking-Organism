/**
 * Sniper Drafts — The Message Architect
 * 
 * Where intelligence becomes language.
 * 
 * Channel-aware message drafting:
 * - WhatsApp: 4-6 lines, no links, pure human text
 * - Email: 8-10 sentences, subject line, one link allowed
 * 
 * Drafts all 3 touchpoints in a single pass for coherence.
 * Each touchpoint is architecturally distinct — not a repetition.
 * 
 * The personalization engine selects from the Evidence Package only.
 * The Sniper is NOT authorized to reference anything outside it.
 */

import { callGemini } from '../strategist/gemini.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('SNIPER:DRAFTS');

/**
 * Build the WhatsApp draft generation prompt.
 */
function buildWhatsAppPrompt(lead, attackPlan, touchpoint, prevDrafts = []) {
  const tp = attackPlan.touchpoint_sequence?.[`touchpoint_${touchpoint}`] || {};
  const evidence = attackPlan.evidence_package || [];
  const prohibitions = (attackPlan.prohibition_list || [])
    .map(p => `- DO NOT: ${p.prohibition || p} (${p.reason || ''})`).join('\n');

  const prevContext = prevDrafts.length > 0
    ? `\nPREVIOUS TOUCHPOINTS (do NOT repeat these — be architecturally distinct):\n${prevDrafts.map((d, i) => `Touchpoint ${i + 1}:\n"""${d}"""`).join('\n\n')}`
    : '';

  return `You are writing a WhatsApp business message for a real human being. This person did not ask to hear from you. They are busy. They have deleted a hundred cold messages. Your message must survive 3 seconds.

RECIPIENT: ${lead.business_name} in ${lead.city || 'India'}
Owner: ${lead.owner_name || 'Business owner'}
Rating: ${lead.google_rating || 'N/A'}/5 (${lead.google_review_count || 0} reviews)

SELECTED ANGLE: ${attackPlan.strategic_decision?.selected_angle || attackPlan.selected_angle}
EMOTIONAL REGISTER: ${attackPlan.emotional_register || 'EMPATHETIC'}
${attackPlan.register_guidance ? `TONE GUIDANCE: ${attackPlan.register_guidance}` : ''}

TOUCHPOINT ${touchpoint} OF 3
${touchpoint === 1 ? 'OBJECTIVE: Establish relevance. Reference specific pain. Make the single ask. Plant curiosity.' : ''}
${touchpoint === 2 ? 'OBJECTIVE: Different angle. Different evidence. Different emotional lever. NOT a repetition.' : ''}
${touchpoint === 3 ? 'OBJECTIVE: Value exchange. Offer something concrete. Lowest friction ask. Last message unless they want more.' : ''}
${tp.objective ? `SPECIFIC OBJECTIVE: ${tp.objective}` : ''}
${tp.angle_emphasis ? `ANGLE EMPHASIS: ${tp.angle_emphasis}` : ''}
${tp.angle_shift ? `ANGLE SHIFT: ${tp.angle_shift}` : ''}
${tp.value_exchange ? `VALUE EXCHANGE: ${tp.value_exchange}` : ''}

EVIDENCE PACKAGE (reference ONLY from these — nothing else):
${evidence.map((e, i) => `${i + 1}. [${e.type || 'detail'}] ${e.content}\n   Usage: ${e.usage_instruction || 'weave naturally'}`).join('\n')}

CTA: ${attackPlan.desired_action?.cta_text || 'Reply YES to learn more'}
${touchpoint === 3 ? 'NOTE: Final touchpoint. Reduce pressure. Offer free value. Make clear this is the last message.' : ''}

CULTURAL CONTEXT: ${attackPlan.cultural_context || 'Indian business communication — warm, respectful, direct. Acknowledge effort before identifying pain.'}

PROHIBITIONS:
${prohibitions || '- No specific prohibitions'}

PERSONALIZATION HOOKS:
${(attackPlan.personalization_hooks || []).map(h => `- ${h}`).join('\n') || '- None specified'}
${prevContext}

ABSOLUTE RULES:
1. Opening line MUST be the most specific, personalized line. NOT a greeting. NOT "Hi, I hope you're doing well."
2. Maximum 4-6 lines. Every sentence must pull weight.
3. Reference behavior, not data. "Your recent reviews" not "your 3 reviews from last month."
4. Lead with empathy, not intelligence. "I understand what you're dealing with" not "I know what's happening."
5. Sound like one businessperson reaching out to another. NOT software. NOT a salesperson from a list.
6. ONE ask at the end. Specific. Low-friction.
7. No links. No images. No formatting. Pure human text.
8. Semi-formal tone. Natural for Indian business WhatsApp. Not too formal, not too casual.

Return JSON:
{
  "message": "the complete WhatsApp message text",
  "personalization_elements_used": ["which evidence/hooks were referenced"],
  "angle_used": "the angle this touchpoint leads with"
}`;
}

/**
 * Build the email draft generation prompt.
 */
function buildEmailPrompt(lead, attackPlan, touchpoint, prevDrafts = []) {
  const tp = attackPlan.touchpoint_sequence?.[`touchpoint_${touchpoint}`] || {};
  const evidence = attackPlan.evidence_package || [];
  const prohibitions = (attackPlan.prohibition_list || [])
    .map(p => `- DO NOT: ${p.prohibition || p}`).join('\n');

  const prevContext = prevDrafts.length > 0
    ? `\nPREVIOUS TOUCHPOINTS (be architecturally distinct):\n${prevDrafts.map((d, i) => `Touchpoint ${i + 1}: Subject: "${d.subject}" Body: "${d.body?.substring(0, 100)}..."`).join('\n')}`
    : '';

  return `You are writing a cold email for a specific business owner. The subject line determines whether they open it. The first paragraph determines whether they read it. The CTA determines whether they act.

RECIPIENT: ${lead.business_name} in ${lead.city || 'India'}
Owner: ${lead.owner_name || 'Business owner'}
Rating: ${lead.google_rating || 'N/A'}/5 (${lead.google_review_count || 0} reviews)

SELECTED ANGLE: ${attackPlan.strategic_decision?.selected_angle || attackPlan.selected_angle}
EMOTIONAL REGISTER: ${attackPlan.emotional_register || 'EMPATHETIC'}

TOUCHPOINT ${touchpoint} OF 3
${tp.objective ? `OBJECTIVE: ${tp.objective}` : ''}
${touchpoint === 3 ? 'Final email. Offer concrete value. Lowest friction. Last contact unless they want more.' : ''}

EVIDENCE PACKAGE:
${evidence.map((e, i) => `${i + 1}. [${e.type}] ${e.content}`).join('\n')}

CTA: ${attackPlan.desired_action?.cta_text || 'Reply to see a quick demo'}
CULTURAL CONTEXT: ${attackPlan.cultural_context || 'Indian business communication'}

PROHIBITIONS:
${prohibitions || '- None'}
${prevContext}

RULES:
1. Subject line: 5-7 words. Specific. Not clickbait. Not a question.
2. Opening paragraph: Immediate, specific, personalized. No company intro. No credentials.
3. Body: One supporting data point or specific example. 8-10 sentences maximum.
4. Close: One ask. May include a booking link.
5. Sound human. Not a template. Not AI-generated.

Return JSON:
{
  "subject_line": "5-7 word subject",
  "message": "the complete email body",
  "personalization_elements_used": ["which evidence was referenced"],
  "angle_used": "the angle this touchpoint leads with"
}`;
}

/**
 * Generate a compression prompt for messages that are too long.
 */
function buildCompressionPrompt(originalDraft, channel, maxLength) {
  return `This ${channel} message is too long. Compress it while preserving EVERY specific, personalized detail. Cut generic filler, not specifics.

ORIGINAL:
"""
${originalDraft}
"""

MAXIMUM: ${channel === 'WHATSAPP' ? '6 lines' : '10 sentences'}

RULES:
- Keep every business name, city, specific number, and personalized reference
- Cut introductions, qualifications, feature lists, and generic statements
- Preserve the CTA exactly
- The compressed version must still sound human, not telegraphic

Return JSON: {"message": "compressed text"${channel === 'EMAIL' ? ', "subject_line": "original or improved subject"' : ''}}`;
}

/**
 * Draft a single touchpoint message.
 * 
 * @param {Object} lead - Lead data
 * @param {Object} attackPlan - The Attack Plan
 * @param {number} touchpoint - 1, 2, or 3
 * @param {string} channel - WHATSAPP or EMAIL
 * @param {Array} prevDrafts - Previous touchpoint drafts (for coherence)
 * @returns {Object} { message, subject_line, personalization_elements_used, angle_used }
 */
export async function draftTouchpoint(lead, attackPlan, touchpoint, channel, prevDrafts = []) {
  log.debug(`Drafting touchpoint ${touchpoint} (${channel}) for ${lead.business_name}`);

  const prompt = channel === 'WHATSAPP'
    ? buildWhatsAppPrompt(lead, attackPlan, touchpoint, prevDrafts)
    : buildEmailPrompt(lead, attackPlan, touchpoint, prevDrafts);

  // Higher temperature for genuine creative expression
  const draft = await callGemini(prompt, { temperature: 0.55 });

  return {
    message: draft.message || '',
    subject_line: draft.subject_line || null,
    personalization_elements_used: draft.personalization_elements_used || [],
    angle_used: draft.angle_used || attackPlan.strategic_decision?.selected_angle,
  };
}

/**
 * Compress a message that exceeded length limits.
 */
export async function compressMessage(originalMessage, channel) {
  const maxLength = channel === 'WHATSAPP' ? '6 lines' : '10 sentences';
  const prompt = buildCompressionPrompt(originalMessage, channel, maxLength);

  // Lower temperature for compression — precision over creativity
  const result = await callGemini(prompt, { temperature: 0.2 });
  return {
    message: result.message || originalMessage,
    subject_line: result.subject_line || null,
  };
}

/**
 * Draft all 3 touchpoints for a lead in a single coherent pass.
 * 
 * @param {Object} lead - Lead data
 * @param {Object} attackPlan - The Attack Plan
 * @param {string} channel - WHATSAPP or EMAIL
 * @returns {Array} Array of 3 draft objects
 */
export async function draftAllTouchpoints(lead, attackPlan, channel) {
  log.info(`Drafting 3 touchpoints (${channel}) for ${lead.business_name}`);

  const drafts = [];
  const prevDraftTexts = [];

  for (let tp = 1; tp <= 3; tp++) {
    const draft = await draftTouchpoint(lead, attackPlan, tp, channel, prevDraftTexts);
    drafts.push(draft);

    // Pass to next touchpoint for coherence / non-repetition
    if (channel === 'EMAIL') {
      prevDraftTexts.push({ subject: draft.subject_line, body: draft.message });
    } else {
      prevDraftTexts.push(draft.message);
    }
  }

  return drafts;
}

/**
 * Assess personalization richness level.
 */
export function assessPersonalizationLevel(draft, attackPlan) {
  const elementsUsed = draft.personalization_elements_used || [];
  const totalEvidence = (attackPlan.evidence_package || []).length;
  const hooks = (attackPlan.personalization_hooks || []).length;
  const total = totalEvidence + hooks;

  if (total === 0) return 'LOW';
  const ratio = elementsUsed.length / Math.max(total, 1);

  if (elementsUsed.length >= 3 || ratio >= 0.5) return 'HIGH';
  if (elementsUsed.length >= 1) return 'MEDIUM';
  return 'LOW';
}

export default { draftTouchpoint, draftAllTouchpoints, compressMessage, assessPersonalizationLevel };
