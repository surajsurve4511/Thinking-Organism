/**
 * Thinking Organism 2.0 — Mathematical Action Ledger & Audit Substrate
 * 
 * Formal Immutable Audit Trail of AI Actions, Pre-Execution Mathematical Evaluations,
 * Policy Gates, Execution Realities, Post-Verification Invariants, and Calibration Tracking.
 * 
 * Neuroscience Metaphor:
 * Modeled after the episodic memory encoding in the hippocampus and ventromedial prefrontal cortex
 * (vmPFC) value integration circuit (Squire & Zola-Morgan, 1991; Schultz et al., 1997; Daw et al., 2005).
 * In biological decision-making, prospective internal forward models evaluate motor and cognitive
 * policies against homeostatic constraints (pre-evaluation). Basal ganglia striatal gating vetos
 * unsafe actions. Upon motor efference and cerebellar verification, an immutable episodic trace
 * records predicted utility, subjective confidence, Value-at-Risk (VaR), and empirical outcomes.
 * This trace provides the mathematical ground truth for posterior Bayesian updating, calibration
 * recalibration (Brier score minimization), and drift detection.
 * 
 * Research Basis:
 * - Brier, G. W. (1950). Verification of forecasts expressed in terms of probability.
 *   Monthly Weather Review, 78(1), 1-3.
 * - Murphy, A. H. (1973). A new vector partition of the probability score.
 *   Journal of Applied Meteorology, 12(4), 595-600.
 * - Kelly, J. L. (1956). A new interpretation of information rate.
 *   Bell System Technical Journal, 35(4), 917-926.
 * - Rockafellar, R. T., & Uryasev, S. (2000). Optimization of conditional value-at-risk.
 *   Journal of Risk, 2, 21-42.
 * - Gneiting, T., & Raftery, A. E. (2007). Strictly proper scoring rules, prediction, and estimation.
 *   Journal of the American Statistical Association, 102(477), 359-378.
 * - Naeini, M. P., Cooper, G., & Hauskrecht, M. (2015). Obtaining well-calibrated probabilities
 *   using Bayesian binning. In Proceedings of the AAAI Conference on Human Computation and Crowdsourcing.
 */

import { z } from 'zod';
import crypto from 'node:crypto';
import { createLogger } from '../../src/shared/logger.js';

const logger = createLogger('ACTION_LEDGER');

// ---------------------------------------------------------------------------
// 1. Zod Schemas for Mathematical Action Ledger
// ---------------------------------------------------------------------------

/**
 * Probability schema with strict [0, 1] bounds.
 */
const ProbabilitySchema = z.number().finite().min(0).max(1);

/**
 * Non-negative finite currency or cost amount.
 */
const AmountSchema = z.number().finite().min(0).max(1e12);

/**
 * Tail risk metrics: Value at Risk (VaR), Conditional Value at Risk (CVaR / Expected Shortfall),
 * and deterministic worst-case maximum loss.
 * Formula: VaR_α = inf { l \in R : P(L > l) <= 1 - α }
 * Formula: CVaR_α = E[L | L >= VaR_α]
 */
export const RiskMetricsSchema = z.object({
  var95: z.number().finite().min(0, 'VaR(95%) must be non-negative'),
  cvar95: z.number().finite().min(0, 'CVaR(95%) must be non-negative'),
  maxLoss: z.number().finite().min(0, 'Maximum loss must be non-negative'),
}).strict();

/**
 * Pre-execution mathematical evaluation schema.
 * Represents prior beliefs, utility lower bounds, risk parameters, and informational entropy.
 */
export const PreEvaluationSchema = z.object({
  expectedUtility: z.number().finite(),
  conservativeUtility: z.number().finite(),
  risk: RiskMetricsSchema,
  confidence: ProbabilitySchema,
  entropy: z.number().finite().min(0, 'Shannon entropy must be non-negative'),
  kellyFraction: z.number().finite(),
}).strict();

/**
 * Gating threshold constraints evaluated prior to action dispatch.
 */
export const GateThresholdsSchema = z.object({
  budget: AmountSchema.nullable().optional(),
  risk: z.number().finite().min(0).nullable().optional(),
  confidence: ProbabilitySchema.nullable().optional(),
}).passthrough();

/**
 * Gating decision: formal verification of whether action is permitted by policy constraints.
 */
export const GateDecisionSchema = z.object({
  passed: z.boolean(),
  reason: z.string().min(1).max(2000),
  thresholds: GateThresholdsSchema,
}).strict();

/**
 * Empirical execution telemetry and input/output payload.
 */
export const ExecutionResultSchema = z.object({
  success: z.boolean(),
  durationMs: z.number().finite().min(0),
  cost: AmountSchema,
  inputs: z.any(),
  outputs: z.any(),
  error: z.string().nullable(),
}).strict();

/**
 * Post-execution formal verification (Hoare triple postconditions and safety invariants).
 */
export const PostVerificationSchema = z.object({
  invariantsPassed: z.boolean(),
  boundsHeld: z.boolean(),
  postconditionsMet: z.boolean(),
  violations: z.array(z.string()),
}).strict();

/**
 * Calibration tracking: prospective predicted probability vs empirical binary/continuous outcome.
 * Used to calculate Brier score and Expected Calibration Error (ECE).
 */
export const CalibrationTrackingSchema = z.object({
  predictedProbability: ProbabilitySchema.nullable(),
  actualOutcome: ProbabilitySchema.nullable(),
  resolved: z.boolean(),
}).strict();

/**
 * Complete immutable LedgerEntry schema.
 */
export const LedgerEntrySchema = z.object({
  actionId: z.string().min(1).max(128),
  timestamp: z.number().finite().positive(),
  actionType: z.string().min(1).max(100),
  actionName: z.string().min(1).max(200),
  preEvaluation: PreEvaluationSchema,
  gate: GateDecisionSchema,
  execution: ExecutionResultSchema,
  postVerification: PostVerificationSchema,
  calibration: CalibrationTrackingSchema,
}).strict();

/**
 * Query filter schema for searching ledger records.
 */
export const LedgerQueryFilterSchema = z.object({
  actionType: z.union([z.string(), z.array(z.string())]).optional(),
  since: z.number().finite().optional(),
  until: z.number().finite().optional(),
  gatePassed: z.boolean().optional(),
  gate: z.enum(['passed', 'blocked']).optional(),
  success: z.boolean().optional(),
  minConfidence: ProbabilitySchema.optional(),
  maxConfidence: ProbabilitySchema.optional(),
  minUtility: z.number().finite().optional(),
  maxUtility: z.number().finite().optional(),
  resolved: z.boolean().optional(),
  limit: z.number().int().positive().optional(),
  offset: z.number().int().min(0).optional(),
}).strict().optional();

// ---------------------------------------------------------------------------
// 2. Utility & Immutability Helpers
// ---------------------------------------------------------------------------

/**
 * Generates an RFC 4122 version 4 UUID without external dependencies.
 * Uses native node:crypto.randomUUID when available, with a cryptographically
 * secure pseudo-random byte fallback.
 * 
 * @returns {string} 36-character UUID v4 string
 */
export function generateUUID() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Cryptographically random fallback conforming to RFC 4122 v4
  const bytes = crypto.randomBytes ? crypto.randomBytes(16) : new Uint8Array(16);
  if (!crypto.randomBytes && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant RFC 4122
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Creates a deep copy of an arbitrary serializable data structure.
 * 
 * @template T
 * @param {T} obj - Object to deep clone
 * @returns {T} Deeply cloned copy
 */
export function deepClone(obj) {
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(obj);
    } catch {
      // Fallback for non-cloneable objects or edge environments
    }
  }
  if (Array.isArray(obj)) {
    return obj.map(item => deepClone(item));
  }
  const copy = {};
  for (const [key, val] of Object.entries(obj)) {
    copy[key] = deepClone(val);
  }
  return copy;
}

/**
 * Recursively freezes an object and all nested properties to guarantee mathematical immutability.
 * 
 * @template T
 * @param {T} obj - Object to freeze
 * @returns {Readonly<T>} Deeply frozen immutable object
 */
export function deepFreeze(obj) {
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }
  Object.freeze(obj);
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (val !== null && (typeof val === 'object' || typeof val === 'function') && !Object.isFrozen(val)) {
      deepFreeze(val);
    }
  }
  return obj;
}

// ---------------------------------------------------------------------------
// 3. Factory Function: createLedgerEntry
// ---------------------------------------------------------------------------

/**
 * Factory function to construct, validate, and normalize a LedgerEntry.
 * Fills in mathematically sound defaults for missing fields and validates against LedgerEntrySchema.
 * 
 * Mathematical Defaults:
 * - confidence: Clamped to [0, 1]. Defaults to 1.0 if not provided.
 * - entropy: Defaults to binary Shannon entropy -p*log2(p) - (1-p)*log2(1-p) if confidence is set,
 *   or 0.0 with epsilon guards (1e-15) to prevent NaN/Infinity.
 * - risk: var95, cvar95, maxLoss default to 0.0.
 * - gate: Defaults to passed = true unless specified.
 * - calibration: predictedProbability defaults to preEvaluation.confidence.
 * 
 * @param {Object} [params] - Optional partial ledger entry fields
 * @returns {Object} Validated LedgerEntry object
 */
export function createLedgerEntry(params = {}) {
  const actionId = typeof params.actionId === 'string' && params.actionId.trim().length > 0
    ? params.actionId.trim()
    : generateUUID();

  const timestamp = typeof params.timestamp === 'number' && Number.isFinite(params.timestamp) && params.timestamp > 0
    ? Math.floor(params.timestamp)
    : Date.now();

  const actionType = typeof params.actionType === 'string' && params.actionType.trim().length > 0
    ? params.actionType.trim()
    : 'GENERAL';

  const actionName = typeof params.actionName === 'string' && params.actionName.trim().length > 0
    ? params.actionName.trim()
    : 'unnamed_action';

  // 1. Pre-Evaluation Defaults & Math Guards
  const rawPre = params.preEvaluation || {};
  const rawRisk = rawPre.risk || {};

  const confidence = Number.isFinite(rawPre.confidence)
    ? Math.max(0, Math.min(1, rawPre.confidence))
    : 1.0;

  // Compute Shannon entropy if not explicitly provided:
  // H(p) = -p * log2(p) - (1-p) * log2(1-p) with epsilon = 1e-15 guard
  let defaultEntropy = 0;
  if (confidence > 0 && confidence < 1) {
    const eps = 1e-15;
    const pSafe = Math.max(eps, Math.min(1 - eps, confidence));
    defaultEntropy = -pSafe * Math.log2(pSafe) - (1 - pSafe) * Math.log2(1 - pSafe);
  }

  const entropy = Number.isFinite(rawPre.entropy) && rawPre.entropy >= 0
    ? rawPre.entropy
    : Math.max(0, defaultEntropy);

  const preEvaluation = {
    expectedUtility: Number.isFinite(rawPre.expectedUtility) ? rawPre.expectedUtility : 0,
    conservativeUtility: Number.isFinite(rawPre.conservativeUtility)
      ? rawPre.conservativeUtility
      : (Number.isFinite(rawPre.expectedUtility) ? rawPre.expectedUtility : 0),
    risk: {
      var95: Math.max(0, Number.isFinite(rawRisk.var95) ? rawRisk.var95 : 0),
      cvar95: Math.max(0, Number.isFinite(rawRisk.cvar95) ? rawRisk.cvar95 : 0),
      maxLoss: Math.max(0, Number.isFinite(rawRisk.maxLoss) ? rawRisk.maxLoss : 0),
    },
    confidence,
    entropy,
    kellyFraction: Number.isFinite(rawPre.kellyFraction) ? rawPre.kellyFraction : 0,
  };

  // 2. Gate Decision Defaults
  const rawGate = params.gate || {};
  const rawThresholds = rawGate.thresholds || {};
  const gatePassed = typeof rawGate.passed === 'boolean' ? rawGate.passed : true;
  const gate = {
    passed: gatePassed,
    reason: typeof rawGate.reason === 'string' && rawGate.reason.trim().length > 0
      ? rawGate.reason.trim()
      : (gatePassed ? 'All policy constraints and risk thresholds satisfied' : 'Action blocked by gate policy'),
    thresholds: {
      budget: Number.isFinite(rawThresholds.budget) && rawThresholds.budget >= 0 ? rawThresholds.budget : null,
      risk: Number.isFinite(rawThresholds.risk) && rawThresholds.risk >= 0 ? rawThresholds.risk : null,
      confidence: Number.isFinite(rawThresholds.confidence)
        ? Math.max(0, Math.min(1, rawThresholds.confidence))
        : null,
      ...rawThresholds,
    },
  };

  // 3. Execution Results Defaults
  const rawExec = params.execution || {};
  const execution = {
    success: typeof rawExec.success === 'boolean'
      ? rawExec.success
      : (gatePassed ? true : false),
    durationMs: Math.max(0, Number.isFinite(rawExec.durationMs) ? rawExec.durationMs : 0),
    cost: Math.max(0, Number.isFinite(rawExec.cost) ? rawExec.cost : 0),
    inputs: rawExec.inputs !== undefined ? rawExec.inputs : null,
    outputs: rawExec.outputs !== undefined ? rawExec.outputs : null,
    error: rawExec.error !== undefined && rawExec.error !== null ? String(rawExec.error) : null,
  };

  // 4. Post-Verification Defaults
  const rawPost = params.postVerification || {};
  const postVerification = {
    invariantsPassed: typeof rawPost.invariantsPassed === 'boolean' ? rawPost.invariantsPassed : true,
    boundsHeld: typeof rawPost.boundsHeld === 'boolean' ? rawPost.boundsHeld : true,
    postconditionsMet: typeof rawPost.postconditionsMet === 'boolean' ? rawPost.postconditionsMet : true,
    violations: Array.isArray(rawPost.violations) ? rawPost.violations.map(String) : [],
  };

  // 5. Calibration Tracking Defaults
  const rawCalib = params.calibration || {};
  const predictedProbability = Number.isFinite(rawCalib.predictedProbability)
    ? Math.max(0, Math.min(1, rawCalib.predictedProbability))
    : (rawCalib.predictedProbability === null ? null : confidence);

  const actualOutcome = Number.isFinite(rawCalib.actualOutcome)
    ? Math.max(0, Math.min(1, rawCalib.actualOutcome))
    : null;

  const resolved = typeof rawCalib.resolved === 'boolean'
    ? rawCalib.resolved
    : (actualOutcome !== null);

  const calibration = {
    predictedProbability,
    actualOutcome,
    resolved,
  };

  const candidate = {
    actionId,
    timestamp,
    actionType,
    actionName,
    preEvaluation,
    gate,
    execution,
    postVerification,
    calibration,
  };

  return LedgerEntrySchema.parse(candidate);
}

// ---------------------------------------------------------------------------
// 4. ActionLedger Class
// ---------------------------------------------------------------------------

/**
 * Mathematical Action Ledger — Immutable Append-Only Audit Trail of AI Actions.
 * 
 * Guarantees:
 * 1. Append-only: Past entries cannot be mutated or deleted.
 * 2. Deep immutability: All returned records are deeply frozen (Object.freeze).
 * 3. Calibration resolution: Only the calibration outcome can be retrospectively resolved
 *    via the explicit resolveOutcome(actionId, outcome) method.
 * 4. Comprehensive querying & statistical summaries (Brier score, ECE, utility, risk).
 */
export class ActionLedger {
  /**
   * Internal list of immutable ledger entries.
   * @type {Array<Object>}
   */
  #entries = [];

  /**
   * Fast index lookup: actionId -> array index.
   * @type {Map<string, number>}
   */
  #indexMap = new Map();

  /**
   * Timestamp when this ledger instance was initialized.
   * @type {number}
   */
  #createdAt = Date.now();

  /**
   * Constructs a new ActionLedger.
   * @param {Array<Object>} [initialEntries=[]] - Optional initial validated entries to seed ledger
   */
  constructor(initialEntries = []) {
    if (Array.isArray(initialEntries) && initialEntries.length > 0) {
      for (const entry of initialEntries) {
        this.record(entry);
      }
    }
  }

  /**
   * Total number of entries in the ledger.
   * @returns {number}
   */
  get size() {
    return this.#entries.length;
  }

  /**
   * Timestamp (epoch ms) when the ledger was created.
   * @returns {number}
   */
  get createdAt() {
    return this.#createdAt;
  }

  /**
   * Appends an action record to the immutable ledger.
   * Validates the entry structure against LedgerEntrySchema, enforces uniqueness of actionId,
   * creates a deep clone, deeply freezes it, and stores it in the append-only log.
   * 
   * @param {Object} rawEntry - Candidate ledger entry
   * @returns {Readonly<Object>} The frozen recorded ledger entry
   * @throws {Error} If entry fails schema validation or actionId already exists
   */
  record(rawEntry) {
    if (!rawEntry || typeof rawEntry !== 'object') {
      throw new Error('ActionLedger.record requires a valid entry object');
    }

    // Validate using Zod
    const validated = LedgerEntrySchema.parse(rawEntry);

    // Enforce uniqueness of actionId in the immutable audit trail
    if (this.#indexMap.has(validated.actionId)) {
      throw new Error(
        `Action with ID "${validated.actionId}" is already recorded in the ledger. ` +
        `ActionLedger is strictly append-only and cannot overwrite existing records.`
      );
    }

    // Deep clone and deep freeze to guarantee immutability
    const cloned = deepClone(validated);
    const frozen = deepFreeze(cloned);

    const index = this.#entries.length;
    this.#entries.push(frozen);
    this.#indexMap.set(frozen.actionId, index);

    logger.debug('Action entry appended to ledger', {
      actionId: frozen.actionId,
      actionType: frozen.actionType,
      actionName: frozen.actionName,
      passedGate: frozen.gate.passed,
    });

    return frozen;
  }

  /**
   * Retrieves a specific ledger entry by its unique actionId.
   * 
   * @param {string} actionId - Unique action identifier
   * @returns {Readonly<Object>|null} Deeply frozen entry or null if not found
   */
  getEntry(actionId) {
    if (typeof actionId !== 'string') return null;
    const index = this.#indexMap.get(actionId);
    if (index === undefined) return null;
    return this.#entries[index];
  }

  /**
   * Checks if an entry with the given actionId exists in the ledger.
   * 
   * @param {string} actionId - Unique action identifier
   * @returns {boolean} True if entry exists
   */
  hasEntry(actionId) {
    if (typeof actionId !== 'string') return false;
    return this.#indexMap.has(actionId);
  }

  /**
   * Queries entries matching given criteria.
   * Supports filtering by actionType, time range, gate result, execution success,
   * confidence range, expected utility range, and calibration resolution status, with pagination.
   * 
   * @param {Object} [filter={}] - Query filter specification
   * @param {string|string[]} [filter.actionType] - Single actionType or list of actionTypes
   * @param {number} [filter.since] - Inclusive lower bound on timestamp (epoch ms)
   * @param {number} [filter.until] - Inclusive upper bound on timestamp (epoch ms)
   * @param {boolean} [filter.gatePassed] - Gate pass boolean filter
   * @param {'passed'|'blocked'} [filter.gate] - Descriptive gate state filter
   * @param {boolean} [filter.success] - Execution success boolean filter
   * @param {number} [filter.minConfidence] - Minimum confidence threshold [0, 1]
   * @param {number} [filter.maxConfidence] - Maximum confidence threshold [0, 1]
   * @param {number} [filter.minUtility] - Minimum expected utility threshold
   * @param {number} [filter.maxUtility] - Maximum expected utility threshold
   * @param {boolean} [filter.resolved] - Calibration resolved boolean filter
   * @param {number} [filter.limit] - Maximum entries to return (pagination)
   * @param {number} [filter.offset] - Number of matching entries to skip (pagination)
   * @returns {Array<Readonly<Object>>} Matching immutable ledger entries
   */
  query(filter = {}) {
    const validatedFilter = LedgerQueryFilterSchema.parse(filter) || {};

    let results = this.#entries;

    // Filter: actionType (exact match or set inclusion)
    if (validatedFilter.actionType !== undefined) {
      if (Array.isArray(validatedFilter.actionType)) {
        const types = new Set(validatedFilter.actionType);
        results = results.filter(e => types.has(e.actionType));
      } else {
        results = results.filter(e => e.actionType === validatedFilter.actionType);
      }
    }

    // Filter: Time range [since, until]
    if (typeof validatedFilter.since === 'number') {
      results = results.filter(e => e.timestamp >= validatedFilter.since);
    }
    if (typeof validatedFilter.until === 'number') {
      results = results.filter(e => e.timestamp <= validatedFilter.until);
    }

    // Filter: Gate pass
    if (typeof validatedFilter.gatePassed === 'boolean') {
      results = results.filter(e => e.gate.passed === validatedFilter.gatePassed);
    }
    if (validatedFilter.gate === 'passed') {
      results = results.filter(e => e.gate.passed === true);
    } else if (validatedFilter.gate === 'blocked') {
      results = results.filter(e => e.gate.passed === false);
    }

    // Filter: Execution success
    if (typeof validatedFilter.success === 'boolean') {
      results = results.filter(e => e.execution.success === validatedFilter.success);
    }

    // Filter: Confidence range [minConfidence, maxConfidence]
    if (typeof validatedFilter.minConfidence === 'number') {
      results = results.filter(e => e.preEvaluation.confidence >= validatedFilter.minConfidence);
    }
    if (typeof validatedFilter.maxConfidence === 'number') {
      results = results.filter(e => e.preEvaluation.confidence <= validatedFilter.maxConfidence);
    }

    // Filter: Utility range [minUtility, maxUtility]
    if (typeof validatedFilter.minUtility === 'number') {
      results = results.filter(e => e.preEvaluation.expectedUtility >= validatedFilter.minUtility);
    }
    if (typeof validatedFilter.maxUtility === 'number') {
      results = results.filter(e => e.preEvaluation.expectedUtility <= validatedFilter.maxUtility);
    }

    // Filter: Calibration resolved
    if (typeof validatedFilter.resolved === 'boolean') {
      results = results.filter(e => e.calibration.resolved === validatedFilter.resolved);
    }

    // Pagination: offset & limit
    const offset = Math.max(0, validatedFilter.offset || 0);
    if (offset > 0) {
      results = results.slice(offset);
    }

    if (typeof validatedFilter.limit === 'number' && validatedFilter.limit > 0) {
      results = results.slice(0, validatedFilter.limit);
    }

    return results;
  }

  /**
   * Retrieves the most recent N actions recorded in the ledger.
   * 
   * @param {number} [n=10] - Number of recent entries to retrieve (defaults to 10)
   * @returns {Array<Readonly<Object>>} Array of recent immutable ledger entries (oldest to newest)
   */
  getRecentActions(n = 10) {
    if (this.#entries.length === 0) return [];
    const count = Number.isInteger(n) ? Math.max(0, n) : 10;
    if (count === 0) return [];
    const sliceCount = Math.min(this.#entries.length, count);
    return this.#entries.slice(this.#entries.length - sliceCount);
  }

  /**
   * Resolves the empirical outcome for a prospective prediction in the ledger.
   * 
   * Immuntability Contract:
   * Ledger entries are strictly immutable. Only the calibration.actualOutcome and calibration.resolved
   * fields can be updated retrospectively when ground-truth outcomes become known.
   * This method replaces the stored entry with a newly validated, deeply frozen clone containing
   * the resolved outcome.
   * 
   * @param {string} actionId - Unique ID of the recorded action
   * @param {number} outcome - Empirical outcome (clamped to [0, 1]; e.g., 1 for success/target, 0 for failure)
   * @returns {Readonly<Object>} The updated deeply frozen ledger entry
   * @throws {Error} If actionId is not found or outcome is not a valid finite probability
   */
  resolveOutcome(actionId, outcome) {
    if (typeof actionId !== 'string') {
      throw new Error('ActionLedger.resolveOutcome requires a valid string actionId');
    }

    const index = this.#indexMap.get(actionId);
    if (index === undefined) {
      throw new Error(`Action with ID "${actionId}" not found in ledger.`);
    }

    const numericOutcome = Number(outcome);
    if (!Number.isFinite(numericOutcome) || numericOutcome < 0 || numericOutcome > 1) {
      throw new Error(`Outcome must be a finite number between 0 and 1. Received: ${outcome}`);
    }

    const existing = this.#entries[index];

    if (existing.calibration.resolved) {
      logger.warn('Overwriting existing resolved outcome for action', {
        actionId,
        previousOutcome: existing.calibration.actualOutcome,
        newOutcome: numericOutcome,
      });
    }

    // Create a mutable clone, update calibration tracking, validate, and freeze
    const updated = deepClone(existing);
    updated.calibration.actualOutcome = numericOutcome;
    updated.calibration.resolved = true;

    const validated = LedgerEntrySchema.parse(updated);
    const frozen = deepFreeze(validated);

    // Replace in internal array
    this.#entries[index] = frozen;

    logger.info('Action outcome resolved and recorded', {
      actionId,
      predictedProbability: frozen.calibration.predictedProbability,
      actualOutcome: numericOutcome,
      squaredError: frozen.calibration.predictedProbability !== null
        ? (frozen.calibration.predictedProbability - numericOutcome) ** 2
        : null,
    });

    return frozen;
  }

  /**
   * Computes comprehensive aggregate statistics and calibration scores across the ledger.
   * If options is provided, statistics are computed over the filtered subset.
   * 
   * Mathematical Formulas Computed:
   * 1. Average Utility: \bar{U} = \frac{1}{N} \sum_{i=1}^N U_i
   * 2. Average Confidence: \bar{C} = \frac{1}{N} \sum_{i=1}^N C_i
   * 3. Success Rate: S_{\text{rate}} = \frac{N_{\text{success}}}{N_{\text{executed}}}
   * 4. Brier Score: BS = \frac{1}{M} \sum_{k=1}^M (p_k - y_k)^2 \in [0, 1] (Brier, 1950)
   * 5. Log Loss: LL = -\frac{1}{M} \sum_{k=1}^M [y_k \ln(p_k + \epsilon) + (1 - y_k) \ln(1 - p_k + \epsilon)]
   * 6. Expected Calibration Error (ECE):
   *    ECE = \sum_{b=1}^B \frac{|B_b|}{M} |\text{acc}(B_b) - \text{conf}(B_b)| (Naeini et al., 2015)
   * 
   * @param {Object} [options={}] - Optional query filters to narrow the scope of summary statistics
   * @returns {Object} Mathematical summary statistics
   */
  getSummary(options = {}) {
    const entries = Object.keys(options).length > 0 ? this.query(options) : this.#entries;
    const totalActions = entries.length;

    // Zero-entry guard
    if (totalActions === 0) {
      return {
        totalActions: 0,
        passedGate: 0,
        blockedByGate: 0,
        gatePassRate: 0,
        averageUtility: 0,
        averageConservativeUtility: 0,
        averageConfidence: 0,
        executedActions: 0,
        executionSuccessCount: 0,
        executionFailureCount: 0,
        successRate: 0,
        totalCost: 0,
        averageCost: 0,
        averageExecutionDurationMs: 0,
        totalExecutionDurationMs: 0,
        actionTypeDistribution: {},
        invariantViolationsCount: 0,
        calibration: {
          resolvedCount: 0,
          brierScore: null,
          logLoss: null,
          expectedCalibrationError: null,
          bins: [],
          status: 'NO_RESOLVED_OUTCOMES',
        },
      };
    }

    let passedGate = 0;
    let blockedByGate = 0;
    let totalUtility = 0;
    let totalConservativeUtility = 0;
    let totalConfidence = 0;
    let totalCost = 0;
    let executedCount = 0;
    let executionSuccessCount = 0;
    let executionFailureCount = 0;
    let totalExecutedDuration = 0;
    let invariantViolationsCount = 0;

    const typeStats = {};
    const resolvedPairs = [];

    for (let i = 0; i < totalActions; i++) {
      const entry = entries[i];

      // Gate decisions
      if (entry.gate.passed) {
        passedGate++;
      } else {
        blockedByGate++;
      }

      // Pre-evaluation expectations
      totalUtility += entry.preEvaluation.expectedUtility;
      totalConservativeUtility += entry.preEvaluation.conservativeUtility;
      totalConfidence += entry.preEvaluation.confidence;

      // Execution realities
      totalCost += entry.execution.cost;

      // An action is considered executed if it passed the gate or incurred execution resources
      const wasExecuted = entry.gate.passed || entry.execution.durationMs > 0 || entry.execution.cost > 0;
      if (wasExecuted) {
        executedCount++;
        totalExecutedDuration += entry.execution.durationMs;
        if (entry.execution.success) {
          executionSuccessCount++;
        } else {
          executionFailureCount++;
        }
      }

      // Post-verification invariants
      if (
        !entry.postVerification.invariantsPassed ||
        !entry.postVerification.boundsHeld ||
        !entry.postVerification.postconditionsMet ||
        entry.postVerification.violations.length > 0
      ) {
        invariantViolationsCount++;
      }

      // Distribution per actionType
      const t = entry.actionType;
      if (!typeStats[t]) {
        typeStats[t] = {
          count: 0,
          passedGate: 0,
          blockedGate: 0,
          executed: 0,
          successes: 0,
          totalCost: 0,
          totalUtility: 0,
          totalDurationMs: 0,
        };
      }
      typeStats[t].count++;
      if (entry.gate.passed) typeStats[t].passedGate++;
      else typeStats[t].blockedGate++;
      if (wasExecuted) {
        typeStats[t].executed++;
        if (entry.execution.success) typeStats[t].successes++;
        typeStats[t].totalDurationMs += entry.execution.durationMs;
      }
      typeStats[t].totalCost += entry.execution.cost;
      typeStats[t].totalUtility += entry.preEvaluation.expectedUtility;

      // Prospective calibration verification
      if (
        entry.calibration.resolved &&
        entry.calibration.actualOutcome !== null &&
        entry.calibration.predictedProbability !== null
      ) {
        resolvedPairs.push({
          p: entry.calibration.predictedProbability,
          y: entry.calibration.actualOutcome,
        });
      }
    }

    // Stable averages
    const averageUtility = totalUtility / totalActions;
    const averageConservativeUtility = totalConservativeUtility / totalActions;
    const averageConfidence = totalConfidence / totalActions;
    const gatePassRate = passedGate / totalActions;
    const successRate = executedCount > 0 ? (executionSuccessCount / executedCount) : 0;
    const averageCost = totalCost / totalActions;
    const averageExecutionDurationMs = executedCount > 0 ? (totalExecutedDuration / executedCount) : 0;

    // Format actionTypeDistribution
    const actionTypeDistribution = {};
    for (const [t, data] of Object.entries(typeStats)) {
      actionTypeDistribution[t] = {
        count: data.count,
        frequency: data.count / totalActions,
        passedGate: data.passedGate,
        blockedGate: data.blockedGate,
        gatePassRate: data.count > 0 ? (data.passedGate / data.count) : 0,
        executed: data.executed,
        successRate: data.executed > 0 ? (data.successes / data.executed) : 0,
        totalCost: data.totalCost,
        averageCost: data.count > 0 ? (data.totalCost / data.count) : 0,
        averageUtility: data.count > 0 ? (data.totalUtility / data.count) : 0,
        averageDurationMs: data.executed > 0 ? (data.totalDurationMs / data.executed) : 0,
      };
    }

    // -------------------------------------------------------------------------
    // Calibration Statistics (Brier Score, Log Loss, Expected Calibration Error)
    // -------------------------------------------------------------------------
    let calibrationSummary = {
      resolvedCount: resolvedPairs.length,
      brierScore: null,
      logLoss: null,
      expectedCalibrationError: null,
      bins: [],
      status: resolvedPairs.length === 0 ? 'NO_RESOLVED_OUTCOMES' : 'INSUFFICIENT_FOR_RELIABLE_CALIBRATION',
    };

    if (resolvedPairs.length > 0) {
      const M = resolvedPairs.length;
      let sumBrier = 0;
      let sumLogLoss = 0;
      const eps = 1e-15; // Numerical stability guard preventing log(0)
      const numBins = 10;
      const bins = Array.from({ length: numBins }, (_, idx) => ({
        lower: idx / numBins,
        upper: (idx + 1) / numBins,
        count: 0,
        sumP: 0,
        sumY: 0,
      }));

      for (let i = 0; i < M; i++) {
        const { p, y } = resolvedPairs[i];
        // Brier score: (p - y)^2
        sumBrier += (p - y) ** 2;

        // Binary cross-entropy (Log Loss) with epsilon guard
        const pClipped = Math.max(eps, Math.min(1 - eps, p));
        sumLogLoss -= (y * Math.log(pClipped) + (1 - y) * Math.log(1 - pClipped));

        // Bin assignment
        const binIndex = Math.min(numBins - 1, Math.floor(p * numBins));
        bins[binIndex].count++;
        bins[binIndex].sumP += p;
        bins[binIndex].sumY += y;
      }

      const brierScore = sumBrier / M;
      const logLoss = sumLogLoss / M;

      // Expected Calibration Error (ECE) across active bins
      const activeBins = bins
        .filter(b => b.count > 0)
        .map(b => ({
          lower: b.lower,
          upper: b.upper,
          count: b.count,
          meanPrediction: b.sumP / b.count,
          observedFrequency: b.sumY / b.count,
        }));

      const ece = activeBins.reduce((accum, b) => {
        return accum + (b.count / M) * Math.abs(b.meanPrediction - b.observedFrequency);
      }, 0);

      calibrationSummary = {
        resolvedCount: M,
        brierScore,
        logLoss,
        expectedCalibrationError: ece,
        bins: activeBins,
        status: M < 30 ? 'INSUFFICIENT_FOR_RELIABLE_CALIBRATION' : 'CALIBRATED',
      };
    }

    return {
      totalActions,
      passedGate,
      blockedByGate,
      gatePassRate,
      averageUtility,
      averageConservativeUtility,
      averageConfidence,
      executedActions: executedCount,
      executionSuccessCount,
      executionFailureCount,
      successRate,
      totalCost,
      averageCost,
      averageExecutionDurationMs,
      totalExecutionDurationMs: totalExecutedDuration,
      actionTypeDistribution,
      invariantViolationsCount,
      calibration: calibrationSummary,
    };
  }

  /**
   * Serializes the ledger state to a plain, JSON-serializable object.
   * Standard JSON.stringify(ledger) automatically invokes this method.
   * 
   * @returns {Object} Serializable ledger payload
   */
  toJSON() {
    return {
      version: '1.0.0',
      createdAt: this.#createdAt,
      updatedAt: Date.now(),
      size: this.#entries.length,
      entries: this.#entries.map(e => deepClone(e)),
    };
  }

  /**
   * Serializes the ledger state directly to a JSON string.
   * 
   * @param {number} [space=2] - Indentation spaces
   * @returns {string} JSON formatted string
   */
  serialize(space = 2) {
    return JSON.stringify(this.toJSON(), null, space);
  }

  /**
   * Deserializes and restores an ActionLedger from a JSON string or serialized object.
   * 
   * @param {string|Object} input - JSON string or object representation
   * @returns {ActionLedger} Restored ActionLedger instance
   * @throws {Error} If deserialization payload is malformed
   */
  static fromJSON(input) {
    if (!input) {
      throw new Error('ActionLedger.fromJSON requires a valid JSON string or object');
    }

    const parsed = typeof input === 'string' ? JSON.parse(input) : input;

    let entries = null;
    if (Array.isArray(parsed)) {
      entries = parsed;
    } else if (parsed && Array.isArray(parsed.entries)) {
      entries = parsed.entries;
    }

    if (!entries) {
      throw new Error('Invalid serialization format: expected array of entries or object with entries array');
    }

    const ledger = new ActionLedger();
    if (typeof parsed.createdAt === 'number' && Number.isFinite(parsed.createdAt)) {
      ledger.#createdAt = parsed.createdAt;
    }

    for (const entry of entries) {
      ledger.record(entry);
    }

    return ledger;
  }

  /**
   * Iterable interface enabling for..of iteration over all ledger entries.
   * @returns {IterableIterator<Readonly<Object>>}
   */
  [Symbol.iterator]() {
    return this.#entries[Symbol.iterator]();
  }
}

export default ActionLedger;
