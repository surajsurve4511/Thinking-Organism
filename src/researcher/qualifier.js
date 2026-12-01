/**
 * Researcher Qualifier — The 3-Dimension Gate
 * 
 * This is where the Researcher makes its decision.
 * Three dimensions. All must pass. Not a weighted average — a GATE.
 * 
 * Dimension 1: Signal Quality — Is the pain real and addressable?
 * Dimension 2: Reachability — Can we reach the decision-maker?
 * Dimension 3: Timing — Is the pain fresh and the lead ready?
 * 
 * Failure on ANY dimension → disqualification.
 * Contradiction across dimensions → escalation.
 * All three pass → qualification.
 */

import { mapSignalRelevance, generateQualificationSummary } from './llm.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('RESEARCHER:QUALIFIER');

// ══════════════════════════════════════════════════════════════
// DIMENSION 1 — Signal Quality Assessment
// ══════════════════════════════════════════════════════════════

/**
 * Evaluates the addressable pain in the Oracle's signals.
 * Uses LLM for relevance mapping, then applies deterministic thresholds.
 * 
 * @param {Array} signals - Raw signals from the database
 * @param {Object} config - Active project config
 * @param {Object} llmMapping - Pre-computed LLM relevance mapping (or null)
 * @returns {Object} Signal quality assessment
 */
function assessSignalQuality(signals, config, llmMapping) {
  const thresholds = config.researcher?.thresholds || {};
  const minAddressablePain = thresholds.min_addressable_pain ?? 0.3;
  const minSignalCount = thresholds.min_signal_count ?? 1;

  if (!signals || signals.length === 0) {
    return {
      passed: false,
      addressable_pain_score: 0,
      validated_signals: [],
      recommended_angle: null,
      disqualification_reason: 'ZERO_SIGNALS',
      details: 'No signals attached to this lead.',
    };
  }

  // If LLM mapping is available, use it for precision
  let addressableScore = 0;
  let validatedSignals = [];
  let recommendedAngle = null;

  if (llmMapping && llmMapping.mappings && llmMapping.mappings.length > 0) {
    // LLM-enhanced assessment
    const addressable = llmMapping.mappings.filter(m => m.is_addressable);
    validatedSignals = addressable.map(m => {
      const original = signals[m.signal_index - 1]; // LLM uses 1-indexed
      return {
        signal_type: m.signal_type || original?.signal_type,
        original_confidence: original?.confidence_score || 0,
        relevance_score: m.relevance_score || 0,
        // Validated score = original confidence × product relevance
        validated_score: (original?.confidence_score || 0) * (m.relevance_score || 0),
        mapped_capability: m.mapped_capability,
        best_angles: m.best_angles || [],
        reasoning: m.reasoning,
      };
    });

    addressableScore = llmMapping.overall_addressable_pain_score ?? 0;
    recommendedAngle = llmMapping.recommended_primary_angle;
  } else {
    // Deterministic fallback — no LLM available
    // Use signal types that are generally addressable by business software
    const addressableTypes = new Set([
      'NEGATIVE_REVIEW', 'SERVICE_COMPLAINT', 'BILLING_COMPLAINT',
      'LOW_RATING', 'EXPANSION_SIGNAL', 'HIGH_REVIEW_VELOCITY',
      'TECH_ADOPTION_SIGNAL',
    ]);

    validatedSignals = signals
      .filter(s => addressableTypes.has(s.signal_type))
      .map(s => ({
        signal_type: s.signal_type,
        original_confidence: s.confidence_score,
        relevance_score: 0.7, // Default for deterministic
        validated_score: s.confidence_score * 0.7,
        mapped_capability: 'general',
        best_angles: [],
        reasoning: 'Deterministic classification (LLM unavailable)',
      }));

    if (validatedSignals.length > 0) {
      const totalScore = validatedSignals.reduce((sum, s) => sum + s.validated_score, 0);
      addressableScore = Math.min(totalScore / validatedSignals.length, 1.0);
    }
  }

  const passed = addressableScore >= minAddressablePain &&
                 validatedSignals.length >= minSignalCount;

  return {
    passed,
    addressable_pain_score: Math.round(addressableScore * 100) / 100,
    validated_signals: validatedSignals,
    validated_signal_count: validatedSignals.length,
    total_signal_count: signals.length,
    recommended_angle: recommendedAngle,
    disqualification_reason: !passed ? 'NO_ADDRESSABLE_PAIN' : null,
    details: passed
      ? `${validatedSignals.length}/${signals.length} signals are addressable (score: ${addressableScore.toFixed(2)})`
      : `Addressable pain score ${addressableScore.toFixed(2)} below threshold ${minAddressablePain}`,
  };
}

// ══════════════════════════════════════════════════════════════
// DIMENSION 2 — Reachability & Decision Authority
// ══════════════════════════════════════════════════════════════

/**
 * Evaluates whether we can reach the right person at this business.
 * 
 * For Indian food businesses:
 * - Single location: owner's personal number is usually the contact
 * - Multi-location: might be a manager's number
 * - Generic "info@" email: less reachable than named owner email
 * 
 * @param {Object} lead - Lead data
 * @param {Object} enrichment - Enrichment results (website, social)
 * @param {Object} config - Active project config
 * @returns {Object} Reachability assessment
 */
function assessReachability(lead, enrichment, config) {
  const thresholds = config.researcher?.thresholds || {};
  const minReachability = thresholds.min_reachability ?? 0.3;

  let score = 0;
  const factors = [];
  let recommendedChannel = null;
  let likelyDecisionMaker = false;

  // Phone number — the primary channel for Indian business outreach
  if (lead.phone_normalized) {
    score += 0.4;
    factors.push({ factor: 'has_phone', weight: 0.4, detail: lead.phone_normalized });
    recommendedChannel = 'WHATSAPP'; // Default for Indian businesses

    // Indian mobile number (starts with 6-9) = likely personal = likely owner
    const digits = lead.phone_normalized.replace(/\D/g, '');
    if (digits.length === 12 && digits.startsWith('91') && '6789'.includes(digits[2])) {
      score += 0.1;
      factors.push({ factor: 'mobile_number', weight: 0.1, detail: 'Indian mobile — likely personal' });
      likelyDecisionMaker = true;
    }
  }

  // Owner name — if we know who to address, reachability improves
  if (lead.owner_name) {
    score += 0.15;
    factors.push({ factor: 'known_owner', weight: 0.15, detail: lead.owner_name });
    likelyDecisionMaker = true;
  }

  // Email — useful but secondary for Indian restaurant owners
  if (lead.email) {
    score += 0.1;
    const isGeneric = /^(info|contact|admin|hello|support)@/i.test(lead.email);
    if (isGeneric) {
      factors.push({ factor: 'generic_email', weight: 0.1, detail: 'Generic email — may not reach owner' });
    } else {
      score += 0.05;
      factors.push({ factor: 'named_email', weight: 0.15, detail: 'Named email — more likely owner' });
      likelyDecisionMaker = true;
    }
  }

  // Google Maps URL — always available, allows manual contact
  if (lead.platform_url) {
    score += 0.05;
    factors.push({ factor: 'platform_url', weight: 0.05, detail: 'Google Maps profile available' });
  }

  // Website — can find more contact info or contact form
  if (enrichment?.website?.alive) {
    score += 0.1;
    factors.push({ factor: 'website_alive', weight: 0.1, detail: 'Active website found' });
  }

  // Single vs multi-location inference
  // (If review count is moderate and no "branch" in name → likely single owner)
  const isSingleLocation = !/(branch|outlet|unit)\s*\d/i.test(lead.business_name || '');
  if (isSingleLocation && lead.phone_normalized) {
    score += 0.05;
    likelyDecisionMaker = true;
    factors.push({ factor: 'single_location', weight: 0.05, detail: 'Single location — contact is likely owner' });
  }

  score = Math.min(Math.round(score * 100) / 100, 1.0);
  const passed = score >= minReachability;

  return {
    passed,
    score,
    recommended_channel: recommendedChannel || 'EMAIL',
    likely_decision_maker: likelyDecisionMaker,
    factors,
    disqualification_reason: !passed ? 'UNREACHABLE' : null,
    details: passed
      ? `Reachability score ${score.toFixed(2)} (channel: ${recommendedChannel || 'EMAIL'})`
      : `Reachability score ${score.toFixed(2)} below threshold ${minReachability}`,
  };
}

// ══════════════════════════════════════════════════════════════
// DIMENSION 3 — Timing & Readiness
// ══════════════════════════════════════════════════════════════

/**
 * Evaluates temporal context — how fresh are the signals,
 * and is the lead in an active/receptive state?
 * 
 * HIGH TIMING: Fresh signals within 30 days, active listing
 * MEDIUM TIMING: Signals 30-90 days old, still valid
 * LOW TIMING: Signals >90 days old, no recent activity → holding queue
 * 
 * @param {Array} signals - The lead's signals
 * @param {Object} lead - Lead data
 * @param {Object} config - Active project config
 * @returns {Object} Timing assessment
 */
function assessTiming(signals, lead, config) {
  const thresholds = config.researcher?.thresholds || {};
  const staleDays = thresholds.stale_signal_days ?? 90;
  const now = new Date();

  let newestSignalAge = Infinity; // Days
  let oldestSignalAge = 0;
  let hasRecentActivity = false;
  const timingFactors = [];

  // Assess signal freshness
  for (const signal of (signals || [])) {
    const signalDate = signal.evidence_date
      ? new Date(signal.evidence_date)
      : new Date(signal.created_at);

    const ageDays = (now - signalDate) / (1000 * 60 * 60 * 24);
    newestSignalAge = Math.min(newestSignalAge, ageDays);
    oldestSignalAge = Math.max(oldestSignalAge, ageDays);
  }

  // Lead discovery recency
  const discoveryAge = (now - new Date(lead.discovered_at || lead.created_at)) / (1000 * 60 * 60 * 24);

  // Classify timing
  let classification;
  let score;
  let signalAgeDescription;

  if (newestSignalAge === Infinity) {
    // No dateable signals
    classification = 'MEDIUM';
    score = 0.5;
    signalAgeDescription = 'No dated signals — using discovery time';
    timingFactors.push({ factor: 'no_signal_dates', detail: 'Signal dates unavailable' });
  } else if (newestSignalAge <= 30) {
    classification = 'HIGH';
    score = 0.9;
    signalAgeDescription = `Freshest signal is ${Math.round(newestSignalAge)} days old`;
    hasRecentActivity = true;
    timingFactors.push({ factor: 'fresh_signals', detail: signalAgeDescription });
  } else if (newestSignalAge <= staleDays) {
    classification = 'MEDIUM';
    score = 0.6;
    signalAgeDescription = `Freshest signal is ${Math.round(newestSignalAge)} days old`;
    timingFactors.push({ factor: 'moderate_age', detail: signalAgeDescription });
  } else {
    classification = 'LOW';
    score = 0.2;
    signalAgeDescription = `All signals older than ${staleDays} days`;
    timingFactors.push({ factor: 'stale_signals', detail: signalAgeDescription });
  }

  // Discovery recency bonus
  if (discoveryAge <= 3) {
    score = Math.min(score + 0.1, 1.0);
    timingFactors.push({ factor: 'very_recent_discovery', detail: `Discovered ${Math.round(discoveryAge)} days ago` });
  }

  // New registration signal bonus
  const hasNewRegistration = (signals || []).some(s => s.signal_type === 'NEW_REGISTRATION');
  if (hasNewRegistration) {
    classification = 'HIGH';
    score = Math.min(score + 0.15, 1.0);
    timingFactors.push({ factor: 'new_registration', detail: 'New business registration detected' });
  }

  // Expansion signal bonus
  const hasExpansion = (signals || []).some(s => s.signal_type === 'EXPANSION_SIGNAL');
  if (hasExpansion) {
    score = Math.min(score + 0.1, 1.0);
    timingFactors.push({ factor: 'expansion', detail: 'Business expansion detected' });
  }

  const passed = classification !== 'LOW';

  return {
    passed,
    classification,
    score: Math.round(score * 100) / 100,
    signal_age_description: signalAgeDescription,
    newest_signal_age_days: newestSignalAge === Infinity ? null : Math.round(newestSignalAge),
    has_recent_activity: hasRecentActivity,
    factors: timingFactors,
    disqualification_reason: !passed ? 'STALE_SIGNALS' : null,
    details: `Timing: ${classification} (score: ${score.toFixed(2)})`,
  };
}

// ══════════════════════════════════════════════════════════════
// QUALIFICATION DECISION ENGINE
// ══════════════════════════════════════════════════════════════

/**
 * Checks for contradictions that require human escalation.
 * Returns the escalation reason or null if no contradiction.
 */
function detectContradictions(signalQuality, reachability, timing, enrichment) {
  const contradictions = [];

  // Strong pain signals but competitor already installed
  if (signalQuality.addressable_pain_score >= 0.6 && enrichment?.competitor_detected) {
    contradictions.push({
      type: 'pain_vs_competitor',
      detail: `High addressable pain (${signalQuality.addressable_pain_score}) but competitor "${enrichment.competitor_name}" detected`,
    });
  }

  // High reachability but all signals are stale
  if (reachability.score >= 0.6 && timing.classification === 'LOW') {
    contradictions.push({
      type: 'reachable_but_stale',
      detail: `Highly reachable (${reachability.score}) but timing is LOW — pain may have resolved`,
    });
  }

  // Strong signals in some areas but different dimensions give conflicting verdicts
  if (signalQuality.passed && !reachability.passed && signalQuality.addressable_pain_score >= 0.7) {
    contradictions.push({
      type: 'high_pain_unreachable',
      detail: `High pain score (${signalQuality.addressable_pain_score}) but unreachable — worth manual investigation`,
    });
  }

  return contradictions.length > 0 ? contradictions : null;
}

/**
 * Run the full 3-dimension qualification gate.
 * 
 * @param {Object} lead - Lead data with signals
 * @param {Object} enrichment - Enrichment results
 * @param {Object} config - Active project config
 * @param {Object} options - { skipLlm: boolean }
 * @returns {Object} Complete qualification assessment
 */
export async function qualifyLead(lead, enrichment, config, options = {}) {
  const signals = typeof lead.signals === 'string'
    ? JSON.parse(lead.signals)
    : (lead.signals || []);

  log.info(`Qualifying: ${lead.business_name}`, {
    signalCount: signals.length,
    city: lead.city,
  });

  // ── LLM Signal Relevance Mapping (if available) ──
  let llmMapping = null;
  let llmCalls = 0;

  if (!options.skipLlm && signals.length > 0) {
    try {
      llmMapping = await mapSignalRelevance(
        signals,
        config.product?.capabilities || [],
        config.angles || []
      );
      llmCalls++;
    } catch (err) {
      log.warn('LLM relevance mapping failed, using deterministic fallback', err.message);
    }
  }

  // ── Dimension 1: Signal Quality ──
  const signalQuality = assessSignalQuality(signals, config, llmMapping);

  // ── Dimension 2: Reachability ──
  const reachability = assessReachability(lead, enrichment, config);

  // ── Dimension 3: Timing ──
  const timing = assessTiming(signals, lead, config);

  // ── Check for competitor/digitization (from enrichment) ──
  let competitorOverride = null;
  if (enrichment?.competitor_detected) {
    competitorOverride = {
      detected: true,
      competitor: enrichment.competitor_name,
      reason: 'ALREADY_DIGITIZED',
    };
  }

  // ── Contradiction Detection ──
  const contradictions = detectContradictions(signalQuality, reachability, timing, enrichment);

  // ── Final Verdict — Gate Logic ──
  let verdict;
  let disqualificationReason = null;
  let escalationReason = null;

  if (contradictions && contradictions.length > 0) {
    // Contradictions → Escalate to human
    verdict = 'ESCALATE';
    escalationReason = contradictions.map(c => c.detail).join('; ');
  } else if (competitorOverride && !signalQuality.passed) {
    // Competitor detected AND weak pain → disqualify
    verdict = 'DISQUALIFIED';
    disqualificationReason = 'ALREADY_DIGITIZED';
  } else if (!signalQuality.passed) {
    verdict = 'DISQUALIFIED';
    disqualificationReason = signalQuality.disqualification_reason;
  } else if (!reachability.passed) {
    verdict = 'DISQUALIFIED';
    disqualificationReason = reachability.disqualification_reason;
  } else if (!timing.passed) {
    verdict = 'DISQUALIFIED';
    disqualificationReason = timing.disqualification_reason;
  } else {
    // All three dimensions pass
    verdict = 'QUALIFIED';
  }

  // ── Build Assessment Record ──
  const assessment = {
    verdict,
    disqualification_reason: disqualificationReason,
    escalation_reason: escalationReason,
    signal_quality: signalQuality,
    reachability,
    timing,
    enrichment_summary: {
      website_alive: enrichment?.website?.alive || false,
      has_online_ordering: enrichment?.website?.hasOnlineOrdering || false,
      competitor_detected: enrichment?.competitor_detected || false,
      competitor_name: enrichment?.competitor_name || null,
      social_score: enrichment?.social?.socialScore || 0,
      brand_awareness: enrichment?.social?.brandAwareness || 'unknown',
    },
    contradictions: contradictions || [],
    llm_calls: llmCalls,
    assessed_at: new Date().toISOString(),
  };

  // ── Generate Human-Readable Summary ──
  if (!options.skipLlm) {
    try {
      assessment.summary = await generateQualificationSummary(lead, assessment);
      llmCalls++;
    } catch {
      assessment.summary = buildDeterministicSummary(lead, assessment);
    }
  } else {
    assessment.summary = buildDeterministicSummary(lead, assessment);
  }

  assessment.llm_calls = llmCalls;

  log.info(`Verdict: ${verdict} for ${lead.business_name}`, {
    painScore: signalQuality.addressable_pain_score,
    reachability: reachability.score,
    timing: timing.classification,
    reason: disqualificationReason || escalationReason || 'all dimensions pass',
  });

  return assessment;
}

/**
 * Deterministic summary when LLM is unavailable.
 */
function buildDeterministicSummary(lead, assessment) {
  const { verdict, signal_quality, reachability, timing } = assessment;
  const name = lead.business_name || 'Unknown business';
  const city = lead.city || 'unknown location';

  if (verdict === 'QUALIFIED') {
    return `${name} in ${city} qualifies for outreach. ` +
      `Addressable pain score: ${signal_quality.addressable_pain_score.toFixed(2)} with ${signal_quality.validated_signal_count} validated signals. ` +
      `Reachability: ${reachability.score.toFixed(2)} via ${reachability.recommended_channel}. ` +
      `Timing: ${timing.classification}. Recommended angle: ${signal_quality.recommended_angle || 'general'}.`;
  }

  if (verdict === 'DISQUALIFIED') {
    return `${name} in ${city} does not qualify for outreach. ` +
      `Reason: ${assessment.disqualification_reason}. ` +
      `Pain score: ${signal_quality.addressable_pain_score.toFixed(2)}, ` +
      `Reachability: ${reachability.score.toFixed(2)}, Timing: ${timing.classification}.`;
  }

  return `${name} in ${city} requires human review. ` +
    `Contradictory evidence: ${assessment.escalation_reason}. ` +
    `Pain score: ${signal_quality.addressable_pain_score.toFixed(2)}, ` +
    `Reachability: ${reachability.score.toFixed(2)}, Timing: ${timing.classification}.`;
}

export default { qualifyLead };
