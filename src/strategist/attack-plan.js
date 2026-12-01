/**
 * Attack Plan Assembler
 * 
 * Takes the angle selection result and assembles the complete 
 * Attack Plan document — the most consequential output in the pipeline.
 * 
 * The Attack Plan contains everything the Sniper needs:
 * - Strategic decisions with reasoning chain
 * - Evidence Package (verbatim, curated)
 * - Emotional Register
 * - Single Desired Action
 * - Prohibition List
 * - Touchpoint Sequence Guidance
 * - Config version for traceability
 * 
 * Assembled by Gemini Flash — synthesis, not generation.
 * Temperature kept low — precision over creativity.
 */

import { callGemini } from './gemini.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('STRATEGIST:PLAN');

/**
 * Build the prompt for Attack Plan assembly.
 */
function buildAssemblyPrompt(lead, signals, angleSelection, qualRecord, config) {
  const channel = qualRecord?.reachability?.recommended_channel || 'WHATSAPP';

  // CTA strategy based on channel
  const ctaGuidance = channel === 'WHATSAPP'
    ? 'The message will be sent via WhatsApp. CTA must be reply-based: "Reply YES to see a quick demo" or "Reply with a time that works"'
    : 'The message will be sent via email. CTA can include a link: "Pick a time here: [link]" or "See a 3-minute walkthrough: [link]"';

  // Format all signals with full evidence text
  const signalDetails = signals.map((s, i) =>
    `SIGNAL ${i + 1} [${s.signal_type}/${s.signal_subtype || 'general'}] ` +
    `confidence=${s.confidence_score} priority=${s.priority_weight}\n` +
    `  Source: ${s.source_platform || 'unknown'}\n` +
    `  Date: ${s.evidence_date || 'unknown'}\n` +
    `  Evidence: "${s.raw_evidence || 'no text'}"\n` +
    `  Structured: ${JSON.stringify(s.structured_data || {})}`
  ).join('\n\n');

  // Product capabilities from config
  const capabilities = (config.product?.capabilities || [])
    .map(c => `- ${c.name}: ${c.description}`)
    .join('\n');

  return `You are assembling a strategic Attack Plan for a B2B outreach message. This document is the COMPLETE MANDATE for the copywriter (Sniper). It must be precise, actionable, and leave no strategic ambiguity.

═══ ANGLE SELECTION (ALREADY DECIDED — DO NOT CHANGE) ═══
Selected angle: ${angleSelection.selected_angle}
Confidence: ${angleSelection.confidence_level}
Motivational force: ${angleSelection.motivational_force}
Emotional register: ${angleSelection.emotional_register}
Reasoning: ${angleSelection.reasoning_chain}

Evidence to reference: ${JSON.stringify(angleSelection.evidence_to_reference)}
Evidence to withhold: ${JSON.stringify(angleSelection.evidence_to_withhold)}

═══ LEAD PROFILE ═══
Business: "${lead.business_name}"
Type: ${lead.business_type || 'restaurant/food business'}
City: ${lead.city || 'unknown'}, ${lead.state_region || 'India'}
Owner: ${lead.owner_name || 'unknown'}
Rating: ${lead.google_rating || 'N/A'}/5 (${lead.google_review_count || 0} reviews)
Phone: ${lead.phone_normalized || 'none'}
Email: ${lead.email || 'none'}
Website: ${lead.website_url || 'none'}
Scale: ${lead.estimated_scale || 'single_location'}

═══ ALL SIGNALS (VERBATIM) ═══
${signalDetails}

═══ CHANNEL & CTA ═══
Primary channel: ${channel}
${ctaGuidance}

═══ PRODUCT CAPABILITIES ═══
${capabilities || 'Business management SaaS for food businesses'}

═══ YOUR TASK ═══
Assemble the complete Attack Plan as a JSON document with this exact schema:

{
  "plan_version": "1.0",
  "lead_id": "${lead.id || lead.lead_id}",
  "business_name": "${lead.business_name}",

  "strategic_decision": {
    "selected_angle": "${angleSelection.selected_angle}",
    "confidence_level": ${angleSelection.confidence_level},
    "reasoning_chain": "the full strategic reasoning",
    "motivational_force": "${angleSelection.motivational_force}",
    "rejected_alternatives": ${JSON.stringify(angleSelection.rejected_alternatives || [])}
  },

  "evidence_package": [
    {
      "type": "review_excerpt|rating|signal|stat",
      "content": "the verbatim text or data point",
      "usage_instruction": "how the Sniper should weave this into the message",
      "source": "where this evidence came from"
    }
  ],

  "emotional_register": "${angleSelection.emotional_register}",
  "register_guidance": "specific instruction on tone, formality, and emotional posture",

  "desired_action": {
    "cta_text": "the specific call to action text",
    "cta_type": "reply|link|call",
    "friction_level": "low|medium",
    "fallback_cta": "alternative if primary CTA feels too forward"
  },

  "prohibition_list": [
    {"prohibition": "what the Sniper must NOT say", "reason": "why it would be harmful"}
  ],

  "touchpoint_sequence": {
    "touchpoint_1": {
      "objective": "first message objective",
      "angle_emphasis": "what aspect of the angle to lead with",
      "evidence_to_use": ["which evidence items to deploy"]
    },
    "touchpoint_2": {
      "objective": "follow-up 1 objective",
      "angle_shift": "how the angle evolves",
      "urgency_increase": "what creates more urgency"
    },
    "touchpoint_3": {
      "objective": "final follow-up objective",
      "value_exchange": "concrete low-friction value offer",
      "closure_approach": "how to close respectfully"
    }
  },

  "personalization_hooks": [
    "specific details about this business the Sniper can reference to feel personal"
  ],

  "cultural_context": "any cultural, regional, or religious considerations for tone"
}

RULES:
- Evidence Package must contain ONLY evidence appropriate to surface in the message. Withhold competitive data, internal scores, and analytical metadata.
- Prohibition List must be specific to THIS lead. Generic prohibitions are useless.
- Personalization hooks must reference real, verifiable details — NOT assumptions.
- CTA must be a single, specific, low-friction action. Not "learn more" or "get in touch."
- Touchpoint sequence must show genuine evolution, not repetition with different words.
- Cultural context matters for Indian food business owners — respect religious names, regional language preferences, and business traditions.`;
}

/**
 * Assemble the complete Attack Plan.
 * 
 * @param {Object} lead - Lead data
 * @param {Array} signals - All signals
 * @param {Object} angleSelection - Result from selectAngle()
 * @param {Object} qualRecord - Researcher's qualification record
 * @param {Object} config - Active project config
 * @param {string} configVersionId - Config version ID for traceability
 * @returns {Object} The complete Attack Plan
 */
export async function assembleAttackPlan(lead, signals, angleSelection, qualRecord, config, configVersionId) {
  log.info(`Assembling Attack Plan for: ${lead.business_name}`, {
    angle: angleSelection.selected_angle,
  });

  const prompt = buildAssemblyPrompt(lead, signals, angleSelection, qualRecord, config);

  // Gemini call — lower temperature for precision
  const plan = await callGemini(prompt, { temperature: 0.25 });

  // ── Validate the Attack Plan ──
  const validationErrors = validateAttackPlan(plan);
  if (validationErrors.length > 0) {
    log.warn('Attack Plan validation issues:', validationErrors);
    // Attempt repair on critical fields
    plan._validation_warnings = validationErrors;
  }

  // ── Stamp with metadata ──
  plan._meta = {
    assembled_at: new Date().toISOString(),
    config_version_id: configVersionId,
    angle_selection_confidence: angleSelection.confidence_level,
    qualification_record_summary: {
      addressable_pain_score: qualRecord?.signal_quality?.addressable_pain_score,
      reachability_score: qualRecord?.reachability?.score,
      timing_classification: qualRecord?.timing?.classification,
      recommended_channel: qualRecord?.reachability?.recommended_channel,
    },
    gemini_calls: 2, // Selection + assembly
  };

  log.info('Attack Plan assembled ✓', {
    evidenceItems: plan.evidence_package?.length || 0,
    prohibitions: plan.prohibition_list?.length || 0,
    personalizationHooks: plan.personalization_hooks?.length || 0,
  });

  return plan;
}

/**
 * Validate the Attack Plan for completeness and integrity.
 * Returns array of issues (empty = valid).
 */
function validateAttackPlan(plan) {
  const issues = [];

  if (!plan.strategic_decision?.selected_angle) {
    issues.push('CRITICAL: Missing selected_angle');
  }

  if (!plan.evidence_package || plan.evidence_package.length === 0) {
    issues.push('WARNING: Empty evidence package — Sniper will lack specificity');
  }

  if (!plan.emotional_register) {
    issues.push('WARNING: Missing emotional register');
  }

  if (!plan.desired_action?.cta_text) {
    issues.push('WARNING: Missing CTA text');
  }

  if (!plan.prohibition_list || plan.prohibition_list.length === 0) {
    issues.push('MINOR: Empty prohibition list — Sniper has no safety rails');
  }

  if (!plan.touchpoint_sequence?.touchpoint_1) {
    issues.push('WARNING: Missing touchpoint 1 guidance');
  }

  // Check for generic/hollow evidence
  if (plan.evidence_package) {
    const genericItems = plan.evidence_package.filter(e =>
      !e.content || e.content.length < 10 || e.content === 'N/A'
    );
    if (genericItems.length > 0) {
      issues.push(`MINOR: ${genericItems.length} evidence items are too generic`);
    }
  }

  // Check for generic CTA
  const genericCTAs = ['learn more', 'get in touch', 'contact us', 'check it out'];
  if (plan.desired_action?.cta_text) {
    const cta = plan.desired_action.cta_text.toLowerCase();
    if (genericCTAs.some(g => cta.includes(g))) {
      issues.push('WARNING: CTA is generic — should be specific and low-friction');
    }
  }

  return issues;
}

export default { assembleAttackPlan };
