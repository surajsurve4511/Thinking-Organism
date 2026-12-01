/**
 * Researcher LLM Tasks
 * 
 * The Researcher uses the LLM for exactly two tasks:
 * 1. Signal Relevance Mapping — classification, not generation (temp 0.1)
 * 2. Qualification Summary — readable synthesis (temp 0.4)
 * 
 * The LLM is NOT used for: making qualification decisions,
 * determining disqualification reasons, or generating outreach copy.
 */

import axios from 'axios';
import { createLogger } from '../shared/logger.js';

const log = createLogger('RESEARCHER:LLM');

const OLLAMA_HOST = process.env.OLLAMA_HOST || 'http://localhost:11434';
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'llama3.1:8b';

/**
 * Call Ollama API with retry logic.
 */
async function callOllama(prompt, options = {}) {
  const temperature = options.temperature ?? 0.1;
  const maxRetries = options.maxRetries ?? 1;
  let lastError;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await axios.post(
        `${OLLAMA_HOST}/api/generate`,
        {
          model: OLLAMA_MODEL,
          prompt,
          stream: false,
          options: { temperature, num_predict: 2048 },
          format: 'json',
        },
        { timeout: 120000 }
      );

      const rawOutput = response.data.response;
      if (!rawOutput || rawOutput.trim() === '') {
        throw new Error('Empty LLM response');
      }

      let parsed;
      try {
        parsed = JSON.parse(rawOutput);
      } catch {
        const jsonMatch = rawOutput.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
        if (jsonMatch) {
          parsed = JSON.parse(jsonMatch[0]);
        } else {
          throw new Error('LLM response is not valid JSON');
        }
      }

      return parsed;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        log.warn(`LLM attempt ${attempt + 1} failed, retrying`, err.message);
      }
    }
  }

  throw lastError;
}

/**
 * Task 1 — Signal Relevance Mapping
 * 
 * Takes the Oracle's signals and the product's capability map,
 * determines which signals represent pain THIS product actually solves.
 * 
 * This is classification, not generation. Temperature: 0.1
 * 
 * @param {Array} signals - Oracle's extracted signals
 * @param {Object} productCapabilities - From config.product.capabilities
 * @param {Array} angles - From config.angles
 * @returns {Object} { mappings: Array, unmapped_signals: Array }
 */
export async function mapSignalRelevance(signals, productCapabilities, angles) {
  if (!signals || signals.length === 0) {
    return { mappings: [], unmapped_signals: [] };
  }

  const signalList = signals.map((s, i) => 
    `SIGNAL ${i + 1} [${s.signal_type}/${s.signal_subtype || 'general'}] (confidence: ${s.confidence_score}):\n` +
    `  Evidence: "${(s.raw_evidence || '').substring(0, 200)}"`
  ).join('\n\n');

  const capabilityList = (productCapabilities || []).map(c =>
    `- ${c.name}: ${c.description}`
  ).join('\n');

  const angleList = (angles || []).map(a =>
    `- ${a.angle_id}: "${a.name}" — ${a.description}`
  ).join('\n');

  const prompt = `You are a B2B sales signal analyst. Your job is to evaluate whether customer pain signals for a business are genuinely addressable by a specific product.

PRODUCT CAPABILITIES:
${capabilityList || 'No capabilities listed — use general business software assessment.'}

AVAILABLE SALES ANGLES:
${angleList || 'No angles defined.'}

SIGNALS TO EVALUATE:
${signalList}

For each signal, determine:
1. Is this pain addressable by any of the product's capabilities?
2. If yes, which capability maps to this pain?
3. What is the relevance_score (0.0-1.0) — how directly does the product solve THIS specific pain?
4. Which sales angle(s) would resonate most with this pain?

Return a JSON object with this exact schema:
{
  "mappings": [
    {
      "signal_index": 1,
      "signal_type": "NEGATIVE_REVIEW",
      "is_addressable": true,
      "mapped_capability": "automated_billing",
      "relevance_score": 0.9,
      "best_angles": ["billing_pain"],
      "reasoning": "Brief explanation of why this maps"
    }
  ],
  "unmapped_signals": [2, 4],
  "overall_addressable_pain_score": 0.75,
  "recommended_primary_angle": "billing_pain"
}

RULES:
- "Food quality" or "taste" complaints are NOT addressable by business management software.
- "Staff rudeness" is NOT addressable by software.
- "Billing errors", "wrong orders", "slow service", "management issues" ARE addressable.
- Be CONSERVATIVE. A false positive mapping wastes the sales team's time.
- If no signals are addressable, set overall_addressable_pain_score to 0.`;

  try {
    const result = await callOllama(prompt, { temperature: 0.1 });
    log.debug(`Relevance mapping complete`, {
      totalSignals: signals.length,
      addressable: result.mappings?.filter(m => m.is_addressable)?.length || 0,
    });
    return result;
  } catch (err) {
    log.error('Signal relevance mapping failed', err.message);
    return { mappings: [], unmapped_signals: [], error: err.message };
  }
}

/**
 * Task 2 — Qualification Summary Generation
 * 
 * Generates a human-readable synthesis of the qualification assessment.
 * This appears in the handover briefing and event metadata.
 * 
 * Slightly higher temperature (0.4) — the goal is readability and insight.
 * 
 * @param {Object} lead - Lead identity data
 * @param {Object} assessment - The 3-dimension assessment results
 * @returns {string} A 3-4 sentence qualification summary
 */
export async function generateQualificationSummary(lead, assessment) {
  const prompt = `You are a B2B sales intelligence analyst writing a brief assessment summary. 
Write a concise 3-4 sentence paragraph that synthesizes the qualification findings for this lead.

LEAD: "${lead.business_name}" in ${lead.city || 'unknown city'}
- Rating: ${lead.google_rating || 'N/A'}/5, ${lead.google_review_count || 0} reviews
- Platform: ${lead.platform_discovered}

SIGNAL ASSESSMENT:
- Addressable pain score: ${assessment.signal_quality?.addressable_pain_score ?? 'N/A'}/1.0
- Key signals: ${(assessment.signal_quality?.validated_signals || []).map(s => s.signal_type).join(', ') || 'none'}
- Recommended angle: ${assessment.signal_quality?.recommended_angle || 'undetermined'}

REACHABILITY:
- Score: ${assessment.reachability?.score ?? 'N/A'}/1.0
- Has phone: ${lead.phone_normalized ? 'yes' : 'no'}
- Has email: ${lead.email ? 'yes' : 'no'}
- Likely decision-maker: ${assessment.reachability?.likely_decision_maker ? 'yes' : 'uncertain'}

TIMING:
- Classification: ${assessment.timing?.classification || 'unknown'}
- Freshness: ${assessment.timing?.signal_age_description || 'unknown'}

VERDICT: ${assessment.verdict || 'pending'}
${assessment.disqualification_reason ? `DISQUALIFICATION REASON: ${assessment.disqualification_reason}` : ''}

Write the summary as a professional analyst would. Be specific about WHY this lead does or doesn't qualify. Do not use bullet points. Return ONLY a JSON object: {"summary": "your 3-4 sentence paragraph"}`;

  try {
    const result = await callOllama(prompt, { temperature: 0.4 });
    return result.summary || result.text || JSON.stringify(result);
  } catch (err) {
    log.warn('Summary generation failed, using template', err.message);
    // Fallback: deterministic template
    const verdict = assessment.verdict === 'QUALIFIED' ? 'qualifies' : 'does not qualify';
    return `${lead.business_name} in ${lead.city || 'unknown'} ${verdict} for outreach. ` +
      `Addressable pain score: ${assessment.signal_quality?.addressable_pain_score?.toFixed(2) || 'N/A'}. ` +
      `${assessment.disqualification_reason ? `Disqualified due to: ${assessment.disqualification_reason}.` : `Recommended angle: ${assessment.signal_quality?.recommended_angle || 'general'}.`}`;
  }
}

/**
 * Health check for Ollama availability.
 */
export async function checkHealth() {
  try {
    const response = await axios.get(`${OLLAMA_HOST}/api/tags`, { timeout: 5000 });
    const models = (response.data.models || []).map(m => m.name);
    const hasModel = models.some(n => n.startsWith(OLLAMA_MODEL.split(':')[0]));
    return { healthy: hasModel, models };
  } catch {
    return { healthy: false };
  }
}

export default { mapSignalRelevance, generateQualificationSummary, checkHealth };
