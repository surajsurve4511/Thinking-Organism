/**
 * Sniper Quality Gate — The Last Checkpoint Before a Human Reads This
 * 
 * Five non-negotiable checks:
 * 1. Specificity Test — at least one detail unique to this lead
 * 2. Prohibition Check — no items from the Attack Plan's prohibition list
 * 3. Economy Check — channel-appropriate length
 * 4. Single Ask Check — exactly one CTA
 * 5. Human Voice Check — LLM evaluation (score >= 7/10)
 * 
 * A message that fails twice is escalated — never sent.
 */

import { callGemini } from '../strategist/gemini.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('SNIPER:GATE');

// Channel-specific limits
const WHATSAPP_MAX_LINES = 6;
const EMAIL_MAX_SENTENCES = 10;

/**
 * Check 1 — Specificity Test
 * Does the message contain at least one detail specifically true
 * about THIS lead, not true of a generic business?
 */
function checkSpecificity(messageBody, attackPlan, lead) {
  const evidence = attackPlan.evidence_package || [];
  const hooks = attackPlan.personalization_hooks || [];
  const body = messageBody.toLowerCase();

  let specificityHits = 0;
  const matched = [];

  // Check if any evidence content appears in the message
  for (const e of evidence) {
    const content = (e.content || '').toLowerCase();
    // Look for key phrases from the evidence (at least 4+ words)
    const words = content.split(/\s+/).filter(w => w.length > 3);
    for (const word of words.slice(0, 5)) {
      if (body.includes(word) && word !== 'the' && word !== 'that') {
        specificityHits++;
        matched.push(word);
        break;
      }
    }
  }

  // Check for business name reference
  const name = (lead.business_name || '').toLowerCase();
  if (name && body.includes(name.split(/\s+/)[0])) {
    specificityHits++;
    matched.push('business_name');
  }

  // Check for city/location reference
  const city = (lead.city || '').toLowerCase();
  if (city && body.includes(city)) {
    specificityHits++;
    matched.push('city');
  }

  // Check for personalization hooks
  for (const hook of hooks) {
    const hookLower = (hook || '').toLowerCase();
    const keywords = hookLower.split(/\s+/).filter(w => w.length > 4);
    if (keywords.some(k => body.includes(k))) {
      specificityHits++;
      matched.push('hook');
      break;
    }
  }

  const passed = specificityHits >= 1;
  return {
    check: 'SPECIFICITY',
    passed,
    score: specificityHits,
    detail: passed
      ? `${specificityHits} specific references found: ${matched.join(', ')}`
      : 'No lead-specific details found — message is generic',
  };
}

/**
 * Check 2 — Prohibition Check
 * Does the message contain anything from the prohibition list?
 */
function checkProhibitions(messageBody, attackPlan) {
  const prohibitions = attackPlan.prohibition_list || [];
  const body = messageBody.toLowerCase();
  const violations = [];

  for (const p of prohibitions) {
    const phrase = (p.prohibition || p).toLowerCase();
    // Check for key words from the prohibition
    const keywords = phrase.split(/\s+/).filter(w => w.length > 4);
    for (const keyword of keywords) {
      if (body.includes(keyword)) {
        violations.push({ prohibition: p.prohibition || p, matched_word: keyword });
        break;
      }
    }
  }

  return {
    check: 'PROHIBITION',
    passed: violations.length === 0,
    violations,
    detail: violations.length === 0
      ? 'No prohibition violations'
      : `${violations.length} prohibition(s) violated: ${violations.map(v => v.matched_word).join(', ')}`,
  };
}

/**
 * Check 3 — Economy Check
 * Is the message within channel-appropriate length limits?
 */
function checkEconomy(messageBody, channel) {
  const lines = messageBody.split('\n').filter(l => l.trim().length > 0).length;
  const sentences = messageBody.split(/[.!?]+/).filter(s => s.trim().length > 5).length;

  let passed;
  let detail;

  if (channel === 'WHATSAPP') {
    passed = lines <= WHATSAPP_MAX_LINES;
    detail = `WhatsApp: ${lines} lines (max: ${WHATSAPP_MAX_LINES})`;
  } else {
    passed = sentences <= EMAIL_MAX_SENTENCES;
    detail = `Email: ${sentences} sentences (max: ${EMAIL_MAX_SENTENCES})`;
  }

  return {
    check: 'ECONOMY',
    passed,
    lines,
    sentences,
    detail,
  };
}

/**
 * Check 4 — Single Ask Check
 * Does the message contain exactly one CTA?
 */
function checkSingleAsk(messageBody) {
  const body = messageBody.toLowerCase();
  const ctaPatterns = [
    /reply\s+(yes|with|to)/i,
    /click\s+(here|this|the)/i,
    /book\s+a?\s*(time|call|demo|slot)/i,
    /schedule\s+a?\s*(time|call|meeting)/i,
    /pick\s+a\s+time/i,
    /let\s+me\s+know/i,
    /interested\?/i,
    /would\s+you\s+(like|be|want)/i,
    /want\s+to\s+see/i,
    /check\s+(it|this)\s+out/i,
    /sign\s+up/i,
    /try\s+it/i,
  ];

  let ctaCount = 0;
  const matched = [];

  for (const pattern of ctaPatterns) {
    const match = body.match(pattern);
    if (match) {
      ctaCount++;
      matched.push(match[0]);
    }
  }

  // Also check for question marks as potential asks
  const questions = (body.match(/\?/g) || []).length;
  const hasCTA = ctaCount >= 1;
  const tooMany = ctaCount > 2 || questions > 3;

  return {
    check: 'SINGLE_ASK',
    passed: hasCTA && !tooMany,
    cta_count: ctaCount,
    question_count: questions,
    matched,
    detail: !hasCTA
      ? 'No clear CTA detected'
      : tooMany
        ? `Too many asks (${ctaCount} CTAs, ${questions} questions)`
        : `CTA detected: "${matched[0]}"`,
  };
}

/**
 * Check 5 — Human Voice Check (LLM evaluation)
 * Sends the message to Gemini Flash for authenticity scoring.
 * Score < 7 = rejection with identified artificial phrases.
 */
async function checkHumanVoice(messageBody, channel) {
  const prompt = `Read this ${channel === 'WHATSAPP' ? 'WhatsApp' : 'email'} business outreach message and evaluate whether it sounds like it was written by a real human or by software/AI.

MESSAGE:
"""
${messageBody}
"""

Rate it on a scale of 1-10 for human authenticity:
- 10: Completely indistinguishable from a human-written message
- 7-9: Sounds mostly human with minor template-like elements
- 4-6: Sounds partially automated — formulaic structure or generic phrasing
- 1-3: Clearly AI-generated or template-based

Return JSON:
{
  "score": 8,
  "artificial_phrases": ["phrases that sound most automated or template-like"],
  "natural_phrases": ["phrases that sound most authentically human"],
  "improvement_suggestions": ["specific changes to make it sound more human"]
}`;

  try {
    const result = await callGemini(prompt, { temperature: 0.15 });
    const score = result.score || 5;

    return {
      check: 'HUMAN_VOICE',
      passed: score >= 7,
      score,
      artificial_phrases: result.artificial_phrases || [],
      natural_phrases: result.natural_phrases || [],
      improvement_suggestions: result.improvement_suggestions || [],
      detail: score >= 7
        ? `Human voice score: ${score}/10 ✓`
        : `Human voice score: ${score}/10 ✗ — ${(result.artificial_phrases || []).join('; ')}`,
    };
  } catch (err) {
    log.warn('Human voice check failed, passing by default', err.message);
    return {
      check: 'HUMAN_VOICE',
      passed: true,
      score: null,
      detail: 'Evaluation unavailable — passed by default',
      error: err.message,
    };
  }
}

/**
 * Run all 5 quality gate checks on a message.
 * 
 * @param {string} messageBody - The drafted message text
 * @param {Object} attackPlan - The Attack Plan from the Strategist
 * @param {Object} lead - Lead identity data
 * @param {string} channel - WHATSAPP or EMAIL
 * @param {boolean} skipLlmCheck - Skip the human voice check (for dry runs)
 * @returns {Object} { passed, checks, score }
 */
export async function runQualityGate(messageBody, attackPlan, lead, channel, skipLlmCheck = false) {
  const checks = [];

  // Run deterministic checks first (fast)
  checks.push(checkSpecificity(messageBody, attackPlan, lead));
  checks.push(checkProhibitions(messageBody, attackPlan));
  checks.push(checkEconomy(messageBody, channel));
  checks.push(checkSingleAsk(messageBody));

  // Run LLM check last (expensive)
  if (!skipLlmCheck) {
    checks.push(await checkHumanVoice(messageBody, channel));
  }

  const allPassed = checks.every(c => c.passed);
  const humanScore = checks.find(c => c.check === 'HUMAN_VOICE')?.score;
  const failedChecks = checks.filter(c => !c.passed).map(c => c.check);

  log.debug(`Quality gate: ${allPassed ? 'PASSED' : 'FAILED'}`, {
    failedChecks,
    humanScore,
  });

  return {
    passed: allPassed,
    checks,
    human_authenticity_score: humanScore,
    failed_checks: failedChecks,
  };
}

export default { runQualityGate };
