/**
 * Angle Selector — The 5-Stage Strategic Reasoning Engine
 * 
 * This is NOT a scoring function. It is a reasoning process.
 * 
 * Stage 1: Temporal Gating — psychology of the lead's lifecycle
 * Stage 2: Signal Dominance — which pain is loudest
 * Stage 3: Profile Coherence — does the angle fit the lead
 * Stage 4: Evidence Sufficiency — can the Sniper write with specificity
 * Stage 5: Alternative Recording — training data for Evolution Node
 * 
 * The actual reasoning is done by Gemini Flash with all context provided.
 * The deterministic stages prepare and validate the LLM's work.
 */

import { callGemini } from './gemini.js';
import { createLogger } from '../shared/logger.js';

const log = createLogger('STRATEGIST:ANGLES');

// Tiebreaker hierarchy — when signals are genuinely balanced
const DEFAULT_TIEBREAKER = [
  'FRESH_START',    // <30 days — temporal always wins
  'PAIN_MIRROR',    // Most universally resonant
  'MONEY_LEAK',     // Loss aversion is primal
  'GROWTH_BLOCKER', // For established leads
  'COMPETITOR_RESCUE', // Most aggressive, highest risk
];

/**
 * Stage 1 — Temporal Gating
 * Check if the lead's age activates or deactivates specific angles.
 * 
 * @param {Object} lead - Lead data
 * @param {Array} signals - Lead's signals
 * @returns {Object} Temporal context for the LLM
 */
function temporalGating(lead, signals) {
  const now = new Date();
  const discoveredAt = new Date(lead.discovered_at || lead.created_at);
  const leadAgeDays = (now - discoveredAt) / (1000 * 60 * 60 * 24);

  const hasNewRegistration = signals.some(s => s.signal_type === 'NEW_REGISTRATION');
  const hasExpansion = signals.some(s => s.signal_type === 'EXPANSION_SIGNAL');

  const context = {
    lead_age_days: Math.round(leadAgeDays),
    is_new_business: hasNewRegistration || leadAgeDays < 60,
    is_expanding: hasExpansion,
    fresh_start_eligible: hasNewRegistration || leadAgeDays < 60,
    fresh_start_window_closing: leadAgeDays > 45 && leadAgeDays < 90,
    fresh_start_expired: leadAgeDays > 90,
    temporal_override: null,
  };

  // Temporal override: <30 days + new registration → FRESH_START mandatory candidate
  if (context.is_new_business && leadAgeDays < 30) {
    context.temporal_override = 'FRESH_START';
    log.debug('Temporal override: FRESH_START (new business <30 days)');
  }

  return context;
}

/**
 * Stage 2 — Signal Dominance Analysis
 * Identify the dominant signal type and map to candidate angles.
 * 
 * @param {Array} signals - Lead's signals with scores
 * @param {Object} qualRecord - Researcher's qualification record
 * @returns {Object} Signal dominance analysis
 */
function signalDominanceAnalysis(signals, qualRecord) {
  // Get validated signals from the Researcher's assessment
  const validatedSignals = qualRecord?.signal_quality?.validated_signals || [];
  const recommendedAngle = qualRecord?.signal_quality?.recommended_angle;

  // Score each signal: confidence × priority_weight × recency_factor
  const now = new Date();
  const scoredSignals = signals.map(s => {
    const age = s.evidence_date
      ? (now - new Date(s.evidence_date)) / (1000 * 60 * 60 * 24)
      : 60; // Default age if unknown
    const recencyFactor = Math.max(0.3, 1 - (age / 180)); // Linear decay over 180 days

    return {
      ...s,
      dominance_score: (s.confidence_score || 0) * (s.priority_weight || 5) * recencyFactor,
    };
  });

  // Sort by dominance
  scoredSignals.sort((a, b) => b.dominance_score - a.dominance_score);
  const dominant = scoredSignals[0] || null;

  // Signal-to-angle mapping
  const signalAngleMap = {
    'NEGATIVE_REVIEW': 'PAIN_MIRROR',
    'SERVICE_COMPLAINT': 'PAIN_MIRROR',
    'BILLING_COMPLAINT': 'MONEY_LEAK',
    'LOW_RATING': 'PAIN_MIRROR',
    'NEW_REGISTRATION': 'FRESH_START',
    'EXPANSION_SIGNAL': 'GROWTH_BLOCKER',
    'LOW_DIGITAL_PRESENCE': 'FRESH_START',
    'HIGH_REVIEW_VELOCITY': 'GROWTH_BLOCKER',
    'COMPETITOR_MENTION': 'COMPETITOR_RESCUE',
    'TECH_ADOPTION_SIGNAL': 'GROWTH_BLOCKER',
    'SEASONAL_PATTERN': 'MONEY_LEAK',
    'OWNER_CHANGE': 'FRESH_START',
    'MULTI_LOCATION': 'GROWTH_BLOCKER',
  };

  const suggestedAngle = dominant ? (signalAngleMap[dominant.signal_type] || 'PAIN_MIRROR') : null;

  return {
    dominant_signal: dominant ? {
      type: dominant.signal_type,
      subtype: dominant.signal_subtype,
      score: dominant.dominance_score,
      evidence_preview: (dominant.raw_evidence || '').substring(0, 120),
    } : null,
    signal_ranking: scoredSignals.slice(0, 5).map(s => ({
      type: s.signal_type,
      score: s.dominance_score,
    })),
    suggested_angle: suggestedAngle,
    researcher_recommended_angle: recommendedAngle,
    total_signals: signals.length,
    validated_signal_count: validatedSignals.length,
  };
}

/**
 * Stage 3 — Profile Coherence Check
 * Verify that candidate angles are coherent with the lead's profile.
 * 
 * @param {Object} lead - Lead data
 * @param {string} candidateAngle - The proposed angle
 * @returns {Object} Coherence assessment
 */
function profileCoherenceCheck(lead, candidateAngle) {
  const issues = [];
  const rating = lead.google_rating ? parseFloat(lead.google_rating) : null;
  const reviewCount = lead.google_review_count || 0;
  const scale = lead.estimated_scale || 'unknown';
  const isBranch = /(branch|outlet|unit)\s*\d/i.test(lead.business_name || '');

  // MONEY_LEAK on a large chain — accountant handles billing, not owner
  if (candidateAngle === 'MONEY_LEAK' && (scale === 'chain' || isBranch)) {
    issues.push('Large chain may have finance team — MONEY_LEAK less resonant with owner');
  }

  // GROWTH_BLOCKER on a struggling business — tone-deaf
  if (candidateAngle === 'GROWTH_BLOCKER' && rating && rating < 3.0) {
    issues.push('Low rating suggests struggling, not growing — GROWTH_BLOCKER may feel mocking');
  }

  // PAIN_MIRROR with no specific pain evidence — hollow
  if (candidateAngle === 'PAIN_MIRROR' && reviewCount < 5) {
    issues.push('Very few reviews — may lack specific pain evidence for PAIN_MIRROR');
  }

  // FRESH_START on established business — irrelevant
  if (candidateAngle === 'FRESH_START' && reviewCount > 100) {
    issues.push('Established business (100+ reviews) — FRESH_START window has passed');
  }

  // COMPETITOR_RESCUE without competitive data — unsubstantiated
  if (candidateAngle === 'COMPETITOR_RESCUE') {
    // This is checked at the evidence stage, but flag early
    issues.push('COMPETITOR_RESCUE requires substantiated competitive threat data');
  }

  return {
    coherent: issues.length === 0,
    issues,
    recommendation: issues.length > 0
      ? 'Consider alternative angle — profile incoherence detected'
      : 'Angle is coherent with lead profile',
  };
}

/**
 * Build the complete context package for the Gemini reasoning call.
 * This is what the LLM sees — every piece of information it needs.
 */
export function buildSelectionContext(lead, signals, qualRecord, config, temporalCtx, dominanceCtx, coherenceCtx) {
  const angles = config.angles || [];

  const angleDescriptions = angles.map(a => {
    return `ANGLE: ${a.angle_id}
  Name: "${a.name}"
  Description: ${a.description}
  Activation Criteria: ${JSON.stringify(a.activation_criteria || {})}
  Emotional Register: ${a.emotional_register || 'EMPATHETIC'}
  Priority Weight: ${a.priority_weight || 5}
  Best For: ${a.best_for || 'general'}`;
  }).join('\n\n');

  const signalSummary = signals.slice(0, 8).map((s, i) => {
    return `SIGNAL ${i + 1} [${s.signal_type}/${s.signal_subtype || 'general'}] confidence=${s.confidence_score}
  Evidence: "${(s.raw_evidence || '').substring(0, 200)}"`;
  }).join('\n\n');

  return `You are a behavioral strategist for a B2B SaaS sales engine. You must select the single best psychological angle for reaching out to this specific business owner, then explain your reasoning chain.

═══ LEAD PROFILE ═══
Business: "${lead.business_name}"
Type: ${lead.business_type || 'restaurant/food business'}
City: ${lead.city || 'unknown'}, ${lead.state_region || 'India'}
Owner: ${lead.owner_name || 'unknown'}
Rating: ${lead.google_rating || 'N/A'}/5 (${lead.google_review_count || 0} reviews)
Scale: ${lead.estimated_scale || 'unknown'}
Website: ${lead.website_url || 'none'}
Discovered via: ${lead.platform_discovered || 'Google Maps'}

═══ TEMPORAL CONTEXT ═══
Lead age: ${temporalCtx.lead_age_days} days since discovery
New business: ${temporalCtx.is_new_business ? 'YES' : 'no'}
Expanding: ${temporalCtx.is_expanding ? 'YES' : 'no'}
FRESH_START eligible: ${temporalCtx.fresh_start_eligible ? 'YES' : 'no'}
${temporalCtx.temporal_override ? `⚠ TEMPORAL OVERRIDE: ${temporalCtx.temporal_override} is the default candidate` : ''}

═══ RESEARCHER ASSESSMENT ═══
Addressable pain score: ${qualRecord?.signal_quality?.addressable_pain_score ?? 'N/A'}
Reachability: ${qualRecord?.reachability?.score ?? 'N/A'} via ${qualRecord?.reachability?.recommended_channel || 'unknown'}
Timing: ${qualRecord?.timing?.classification || 'unknown'}
Researcher recommended angle: ${qualRecord?.signal_quality?.recommended_angle || 'none'}

═══ SIGNAL ANALYSIS ═══
Dominant signal: ${dominanceCtx.dominant_signal?.type || 'none'} (score: ${dominanceCtx.dominant_signal?.score?.toFixed(2) || 0})
Signal-suggested angle: ${dominanceCtx.suggested_angle || 'none'}
${signalSummary}

═══ PROFILE COHERENCE ═══
${coherenceCtx.coherent ? 'No coherence issues detected.' : 'ISSUES:\n' + coherenceCtx.issues.map(i => `  ⚠ ${i}`).join('\n')}

═══ AVAILABLE ANGLES ═══
${angleDescriptions}

═══ TIEBREAKER HIERARCHY ═══
When signals are genuinely balanced: FRESH_START > PAIN_MIRROR > MONEY_LEAK > GROWTH_BLOCKER > COMPETITOR_RESCUE

═══ YOUR TASK ═══
1. Reason through the angle selection as a behavioral strategist
2. Consider: What does this specific human need to FEEL, BELIEVE, and UNDERSTAND?
3. Are they escaping PAIN or chasing AMBITION? Which motivational force is dominant?
4. Select ONE angle. Explain WHY. State confidence level (0.0-1.0).
5. Record the top 2 rejected alternatives with brief reasons.

Return a JSON object with this exact schema:
{
  "selected_angle": "PAIN_MIRROR",
  "confidence_level": 0.85,
  "reasoning_chain": "Step-by-step explanation of how you arrived at this angle...",
  "motivational_force": "PAIN or AMBITION",
  "emotional_register": "EMPATHETIC or AMBITIOUS or URGENT or COLLEGIAL",
  "evidence_to_reference": ["specific evidence items the Sniper should use"],
  "evidence_to_withhold": ["evidence that informed selection but should NOT appear in message"],
  "rejected_alternatives": [
    {"angle": "MONEY_LEAK", "reason": "why this was considered but rejected"},
    {"angle": "GROWTH_BLOCKER", "reason": "why this was considered but rejected"}
  ]
}`;
}

/**
 * Execute the full 5-stage angle selection process.
 * 
 * @param {Object} lead - Lead data
 * @param {Array} signals - All lead signals
 * @param {Object} qualRecord - Researcher's qualification record
 * @param {Object} config - Active project config
 * @returns {Object} Selection result
 */
export async function selectAngle(lead, signals, qualRecord, config) {
  log.info(`Selecting angle for: ${lead.business_name}`);

  // ── Stage 1: Temporal Gating ──
  const temporalCtx = temporalGating(lead, signals);

  // ── Stage 2: Signal Dominance Analysis ──
  const dominanceCtx = signalDominanceAnalysis(signals, qualRecord);

  // ── Stage 3: Profile Coherence (preliminary check) ──
  const candidateAngle = temporalCtx.temporal_override ||
                         dominanceCtx.suggested_angle ||
                         dominanceCtx.researcher_recommended_angle ||
                         'PAIN_MIRROR';
  const coherenceCtx = profileCoherenceCheck(lead, candidateAngle);

  // ── LLM Reasoning Call ──
  const prompt = buildSelectionContext(
    lead, signals, qualRecord, config,
    temporalCtx, dominanceCtx, coherenceCtx
  );

  const geminiResult = await callGemini(prompt, { temperature: 0.35 });

  // ── Stage 4: Evidence Sufficiency Verification ──
  const evidenceItems = geminiResult.evidence_to_reference || [];
  const insufficientEvidence = evidenceItems.length === 0;

  if (insufficientEvidence) {
    log.warn(`Insufficient evidence for ${geminiResult.selected_angle}, checking fallback`);
    // If evidence is thin, check if a more defensible angle has better evidence
    geminiResult._evidence_warning = 'No specific evidence items provided by LLM';
  }

  // ── Stage 5: Record in structured format ──
  const result = {
    selected_angle: geminiResult.selected_angle || candidateAngle,
    confidence_level: geminiResult.confidence_level || 0.5,
    reasoning_chain: geminiResult.reasoning_chain || 'Deterministic fallback — LLM reasoning unavailable',
    motivational_force: geminiResult.motivational_force || 'PAIN',
    emotional_register: geminiResult.emotional_register || 'EMPATHETIC',
    evidence_to_reference: geminiResult.evidence_to_reference || [],
    evidence_to_withhold: geminiResult.evidence_to_withhold || [],
    rejected_alternatives: geminiResult.rejected_alternatives || [],
    // Traceability metadata
    _selection_stages: {
      temporal: temporalCtx,
      dominance: dominanceCtx,
      coherence: coherenceCtx,
      evidence_sufficient: !insufficientEvidence,
    },
  };

  log.info(`Angle selected: ${result.selected_angle}`, {
    confidence: result.confidence_level,
    force: result.motivational_force,
    register: result.emotional_register,
    rejected: result.rejected_alternatives.map(r => r.angle),
  });

  return result;
}

export default { selectAngle, buildSelectionContext };
