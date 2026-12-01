/**
 * LLM Signal Extractor — Stage 3
 * 
 * The Oracle's analytical brain. Takes raw review text and business data,
 * sends it to Ollama (Llama 3.1:8b), and extracts structured pain signals.
 * 
 * This is the ONLY place the LLM is used in the Oracle.
 * It is not used for search queries, dedup, or state management.
 * Those are deterministic operations handled by code and database.
 * 
 * Temperature: 0.1 — This is an extraction task, not creative writing.
 * The LLM must be precise and conservative.
 * A false positive signal is more damaging than a false negative.
 */

import axios from 'axios';
import { createLogger } from '../shared/logger.js';

const log = createLogger('ORACLE:EXTRACTOR');

const OLLAMA_HOST = process.env.OLLAMA_HOST || 'http://localhost:11434';
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'llama3.1:8b';

/**
 * Builds the extraction prompt for the LLM.
 * Heavily constrained — tells the model exactly what to return.
 * 
 * @param {Array} reviews - Array of review objects { text, rating, authorName, time }
 * @param {Object} businessContext - { name, type, rating, reviewCount, city }
 * @param {Array} huntList - Signal types to look for (from config)
 * @returns {string} The formatted prompt
 */
function buildExtractionPrompt(reviews, businessContext, huntList) {
  const signalDescriptions = huntList.map(s =>
    `- ${s.signal_type}: ${s.description} (subtypes: ${(s.subtypes || []).join(', ')})`
  ).join('\n');

  const reviewBlock = reviews.map((r, i) =>
    `REVIEW ${i + 1} (Rating: ${r.rating}/5, Date: ${r.relativeTime || 'unknown'}):\n"${r.text}"`
  ).join('\n\n');

  return `You are a precision business signal extractor for a B2B sales intelligence system. Your job is to analyze customer reviews of "${businessContext.name}" (a ${businessContext.type || 'business'} in ${businessContext.city || 'India'}) and identify specific pain signals that indicate operational problems.

BUSINESS CONTEXT:
- Name: ${businessContext.name}
- Type: ${businessContext.type || 'unknown'}
- Overall Rating: ${businessContext.rating || 'N/A'}/5 (${businessContext.reviewCount || 0} reviews)
- City: ${businessContext.city || 'unknown'}

VALID SIGNAL TYPES (use ONLY these):
${signalDescriptions}

REVIEWS TO ANALYZE:
${reviewBlock}

EXTRACTION RULES:
1. Only extract signals related to billing, orders, service operations, or management issues.
2. "Food was bad" or "not tasty" is NOT a signal — it's a food quality issue, not an operational one.
3. "Wrong bill", "charged extra", "wrong order", "long wait for bill", "confused staff" ARE signals.
4. The "raw_evidence" field MUST be an EXACT substring from the review text. Copy it character-for-character.
5. Be CONSERVATIVE. If you're unsure whether something is a signal, DO NOT extract it.
6. A false positive is worse than a false negative.
7. If NO signals are found in any review, return an empty array.

Return ONLY a valid JSON array with this exact schema (no other text, no markdown, no explanation):
[
  {
    "signal_type": "NEGATIVE_REVIEW",
    "signal_subtype": "billing_confusion",
    "confidence": 0.85,
    "raw_evidence": "exact quote from the review",
    "review_index": 1,
    "review_rating": 3
  }
]

If no signals found, return exactly: []`;
}

/**
 * Calls the Ollama API for signal extraction.
 * 
 * @param {string} prompt - The extraction prompt
 * @param {Object} options - { temperature, maxRetries }
 * @returns {Array} Parsed JSON array of extracted signals
 */
async function callOllama(prompt, options = {}) {
  const temperature = options.temperature || 0.1;
  const maxRetries = options.maxRetries || 1;
  let lastError;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await axios.post(
        `${OLLAMA_HOST}/api/generate`,
        {
          model: OLLAMA_MODEL,
          prompt,
          stream: false,
          options: {
            temperature,
            num_predict: 2048,
          },
          format: 'json',
        },
        { timeout: 120000 } // 2 min timeout for LLM
      );

      const rawOutput = response.data.response;
      if (!rawOutput || rawOutput.trim() === '') {
        throw new Error('Empty LLM response');
      }

      // Parse JSON from LLM output
      let parsed;
      try {
        parsed = JSON.parse(rawOutput);
      } catch {
        // Try to extract JSON array from the response
        const jsonMatch = rawOutput.match(/\[[\s\S]*\]/);
        if (jsonMatch) {
          parsed = JSON.parse(jsonMatch[0]);
        } else {
          throw new Error('LLM response is not valid JSON');
        }
      }

      // Normalize: if the LLM returned an object with a signals key, unwrap it
      if (parsed && !Array.isArray(parsed) && Array.isArray(parsed.signals)) {
        parsed = parsed.signals;
      }

      if (!Array.isArray(parsed)) {
        throw new Error(`Expected JSON array, got ${typeof parsed}`);
      }

      return parsed;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        log.warn(`LLM extraction attempt ${attempt + 1} failed, retrying with stricter prompt`, err.message);
        // On retry, add a stricter instruction
        prompt += '\n\nCRITICAL: Your previous response was not valid JSON. Return ONLY a JSON array. No text before or after.';
      }
    }
  }

  throw lastError;
}

/**
 * Validates extracted signals against the raw review data.
 * Two-stage validation:
 * 1. Substring check — the quoted evidence must actually exist in the review text
 * 2. Type validation — signal_type must be in the known taxonomy
 * 
 * @param {Array} signals - Raw signals from LLM
 * @param {Array} reviews - Original review objects
 * @param {Array} validTypes - Valid signal type names
 * @returns {Array} Validated signals (invalid ones filtered out)
 */
function validateSignals(signals, reviews, validTypes) {
  const allReviewText = reviews.map(r => r.text).join(' ');
  const validated = [];

  for (const signal of signals) {
    // Type validation
    if (!validTypes.includes(signal.signal_type)) {
      log.debug(`Rejected signal: invalid type "${signal.signal_type}"`);
      continue;
    }

    // Confidence bounds check
    if (typeof signal.confidence !== 'number' || signal.confidence < 0 || signal.confidence > 1) {
      log.debug('Rejected signal: invalid confidence score');
      continue;
    }

    // Raw evidence must exist
    if (!signal.raw_evidence || signal.raw_evidence.length < 10) {
      log.debug('Rejected signal: missing or too-short raw evidence');
      continue;
    }

    // Substring check — the evidence must actually appear in the reviews
    // Allow fuzzy match: lowercase comparison, trimmed
    const evidenceLower = signal.raw_evidence.toLowerCase().trim();
    const textLower = allReviewText.toLowerCase();

    if (!textLower.includes(evidenceLower)) {
      // Try a looser match — check if at least 60% of words appear
      const evidenceWords = evidenceLower.split(/\s+/).filter(w => w.length > 3);
      const matchCount = evidenceWords.filter(w => textLower.includes(w)).length;
      const matchRatio = matchCount / Math.max(evidenceWords.length, 1);

      if (matchRatio < 0.6) {
        log.debug(`Rejected signal: evidence not found in reviews. Match ratio: ${matchRatio.toFixed(2)}`, {
          evidence: signal.raw_evidence.substring(0, 60),
        });
        continue;
      }

      // Downgrade confidence for fuzzy matches
      signal.confidence = Math.min(signal.confidence, 0.6);
      signal._fuzzyMatch = true;
    }

    validated.push(signal);
  }

  log.debug(`Validated ${validated.length}/${signals.length} signals`);
  return validated;
}

/**
 * Main extraction function — the Oracle's analytical step.
 * 
 * Takes business data with reviews, extracts and validates pain signals.
 * For high-confidence signals (>0.8), runs extraction twice and compares.
 * 
 * @param {Object} business - Business data with reviews array
 * @param {Object} config - Active project config
 * @returns {Object} { signals: Array, llmCalls: number, failures: number }
 */
export async function extractSignals(business, config) {
  const reviews = business.reviews || [];
  if (reviews.length === 0) {
    return { signals: [], llmCalls: 0, failures: 0 };
  }

  // Filter to reviews with actual text content
  const textReviews = reviews.filter(r => r.text && r.text.trim().length > 15);
  if (textReviews.length === 0) {
    return { signals: [], llmCalls: 0, failures: 0 };
  }

  const huntList = config.signals?.hunt_list || [];
  const validTypes = huntList.map(s => s.signal_type);
  const oracleConfig = config.oracle || {};

  const businessContext = {
    name: business.businessName,
    type: business.types?.[0] || business._intentMeta?.businessType,
    rating: business.rating,
    reviewCount: business.reviewCount,
    city: business.city || business._intentMeta?.region,
  };

  let llmCalls = 0;
  let failures = 0;

  try {
    // Build and execute extraction prompt
    const prompt = buildExtractionPrompt(textReviews, businessContext, huntList);
    const rawSignals = await callOllama(prompt, {
      temperature: oracleConfig.llm_temperature || 0.1,
      maxRetries: oracleConfig.llm_max_retries || 1,
    });
    llmCalls++;

    // Validate against raw data
    let signals = validateSignals(rawSignals, textReviews, validTypes);

    // High-confidence revalidation: run extraction twice for signals > threshold
    const revalidationThreshold = oracleConfig.llm_confidence_revalidation_threshold || 0.8;
    const highConfSignals = signals.filter(s => s.confidence >= revalidationThreshold);

    if (highConfSignals.length > 0) {
      try {
        const secondRun = await callOllama(prompt, { temperature: 0.15 });
        llmCalls++;

        const secondValidated = validateSignals(secondRun, textReviews, validTypes);

        // Compare: for each high-conf signal, check if it appeared in second run
        for (const signal of highConfSignals) {
          const matchInSecondRun = secondValidated.find(
            s => s.signal_type === signal.signal_type &&
                 s.signal_subtype === signal.signal_subtype
          );

          if (!matchInSecondRun) {
            // Signal didn't appear in second run — downgrade confidence
            signal.confidence = Math.min(signal.confidence, 0.65);
            signal._revalidated = 'downgraded';
            log.debug('Downgraded signal after revalidation', {
              type: signal.signal_type,
              newConf: signal.confidence,
            });
          } else {
            signal._revalidated = 'confirmed';
          }
        }
      } catch (err) {
        log.warn('Revalidation LLM call failed, keeping original scores', err.message);
        failures++;
      }
    }

    // Apply source trust modifier
    const sourceTrust = oracleConfig.source_trust_levels?.[business._source] || 0.8;
    signals = signals.map(s => ({
      ...s,
      confidence: Math.round(s.confidence * sourceTrust * 100) / 100,
    }));

    log.info(`Extracted ${signals.length} signals from ${textReviews.length} reviews`, {
      business: business.businessName,
      types: [...new Set(signals.map(s => s.signal_type))],
    });

    return { signals, llmCalls, failures };
  } catch (err) {
    log.error(`Signal extraction failed for ${business.businessName}`, err.message);
    return { signals: [], llmCalls, failures: failures + 1 };
  }
}

/**
 * Checks if Ollama is reachable and the model is available.
 * Call this at Oracle startup to fail fast.
 */
export async function checkOllamaHealth() {
  try {
    const response = await axios.get(`${OLLAMA_HOST}/api/tags`, { timeout: 5000 });
    const models = response.data.models || [];
    const modelNames = models.map(m => m.name);

    const hasModel = modelNames.some(n => n.startsWith(OLLAMA_MODEL.split(':')[0]));

    if (!hasModel) {
      log.warn(`Model "${OLLAMA_MODEL}" not found. Available: ${modelNames.join(', ')}`);
      log.warn(`Pull it with: ollama pull ${OLLAMA_MODEL}`);
      return { healthy: false, reason: `Model ${OLLAMA_MODEL} not available` };
    }

    log.info(`Ollama healthy. Model "${OLLAMA_MODEL}" available.`);
    return { healthy: true, model: OLLAMA_MODEL };
  } catch (err) {
    log.error('Ollama is not reachable', { host: OLLAMA_HOST, error: err.message });
    return { healthy: false, reason: `Cannot reach Ollama at ${OLLAMA_HOST}` };
  }
}

export default { extractSignals, checkOllamaHealth };
