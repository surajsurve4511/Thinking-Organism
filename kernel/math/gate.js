/**
 * Thinking Organism 2.0 — Go/No-Go Mathematical Decision Gate
 * 
 * Formal Pre-Execution Mathematical Decision Gate Substrate:
 * Every proposed AI action must pass through this gate before execution.
 * Evaluates actions against formal decision-theoretic rules including budget bounds,
 * coherent tail risk limits (VaR95/MaxLoss), informational entropy thresholds,
 * conservative and expected utility hurdles, epistemic calibration veracity,
 * human-in-the-loop escalation criteria, and temporal rate limits.
 * 
 * Neuroscience & Cognitive Architecture Metaphor:
 * Modeled after the basal ganglia striatal gating circuit and thalamocortical loop
 * (Frank, 2004; Mink, 1996; Bogacz & Gurney, 2007; Hikosaka et al., 2000).
 * In biological motor control and executive planning, the cortex continuously generates
 * action affordances. The striatum (striatopallidal indirect pathway expressing D2 receptors
 * for 'No-Go' vetoes, and striatonigral direct pathway expressing D1 receptors for 'Go' disinhibition)
 * tonic-inhibits the thalamus via the internal globus pallidus (GPi) and substantia nigra pars reticulata (SNr).
 * Actions are gated by default: only when cortical evidence demonstrates positive utility,
 * bounded risk, low entropy, and valid resource constraints does the basal ganglia release
 * inhibition, permitting thalamocortical transmission and efferent execution.
 * When stakes exceed autonomous homeostasis limits, Anterior Cingulate Cortex (ACC) conflict
 * monitoring triggers a supervisory interrupt (Botvinick et al., 2001; Ridderinkhof et al., 2004),
 * escalating control to deliberate human-in-the-loop agency.
 * 
 * Research Basis:
 * - Statistical Hypothesis Testing & Sequential Decision Theory:
 *   Wald, A. (1945). Sequential tests of statistical hypotheses. Annals of Mathematical Statistics, 16(2), 117-186.
 * - Coherent Risk Measures (Value-at-Risk & Expected Shortfall):
 *   Artzner, P., Delbaen, F., Eber, J. M., & Heath, D. (1999). Coherent measures of risk.
 *   Mathematical Finance, 9(3), 203-228.
 *   Rockafellar, R. T., & Uryasev, S. (2000). Optimization of conditional value-at-risk. Journal of Risk, 2, 21-42.
 * - Shannon Information Theory & Uncertainty Quantification:
 *   Shannon, C. E. (1948). A mathematical theory of communication. Bell System Technical Journal, 27(3), 379-423.
 * - Probabilistic Forecast Verification & Proper Scoring:
 *   Brier, G. W. (1950). Verification of forecasts expressed in terms of probability. Monthly Weather Review, 78(1), 1-3.
 *   Murphy, A. H. (1973). A new vector partition of the probability score. Journal of Applied Meteorology, 12(4), 595-600.
 * - Basal Ganglia Striatal Gating & Action Selection:
 *   Frank, M. J. (2004). By carrot or by stick: cognitive reinforcement learning in parkinsonism. Science, 306(5703), 1940-1943.
 *   Bogacz, R., & Gurney, K. (2007). The basal ganglia and cortex implement optimal decision making.
 *   Journal of Neuroscience, 27(36), 9826-9838.
 */

import { z } from 'zod';
import { createLogger } from '../../src/shared/logger.js';

const logger = createLogger('MATH:GATE');

// ---------------------------------------------------------------------------
// 1. Zod Schemas for Gate Configuration, Rules, and Results
// ---------------------------------------------------------------------------

/**
 * Composite decision gate policy enum.
 * - ALL_MUST_PASS: Every active rule must pass (strictest). If any blocks -> block; else if any escalates -> escalate.
 * - MAJORITY_PASS: More than half of all evaluated rules must pass.
 * - ANY_BLOCKS: Any single block vetoes execution (semantically identical to ALL_MUST_PASS for blocks).
 */
export const GatePolicyEnum = z.enum([
  'ALL_MUST_PASS',
  'MAJORITY_PASS',
  'ANY_BLOCKS',
]);

/**
 * Policy constants map for IDE autocompletion and runtime access.
 */
export const GATE_POLICIES = Object.freeze({
  ALL_MUST_PASS: 'ALL_MUST_PASS',
  MAJORITY_PASS: 'MAJORITY_PASS',
  ANY_BLOCKS: 'ANY_BLOCKS',
});

/**
 * Zod schema for single rule evaluation outcome.
 */
export const GateResultRuleSchema = z.object({
  name: z.string().min(1),
  passed: z.boolean(),
  reason: z.string(),
  status: z.enum(['pass', 'block', 'escalate']).optional(),
}).passthrough();

/**
 * Zod schema for full gate decision report.
 */
export const GateResultSchema = z.object({
  decision: z.enum(['pass', 'block', 'escalate']),
  passed: z.boolean().optional(),
  reason: z.string().optional(),
  rules: z.array(GateResultRuleSchema),
  blockingRules: z.array(z.string()),
  escalationRules: z.array(z.string()),
  timestamp: z.number().int().positive(),
  policy: z.string().optional(),
}).strict();

/**
 * Built-in rule specification schemas.
 */
export const BudgetRuleSpecSchema = z.object({
  type: z.literal('budget'),
  name: z.string().optional(),
  budget: z.number().finite().min(0, 'Budget must be non-negative'),
});

export const RiskRuleSpecSchema = z.object({
  type: z.literal('risk'),
  name: z.string().optional(),
  maxLoss: z.number().finite().min(0, 'maxLoss must be non-negative'),
  maxVar95: z.number().finite().min(0).optional(),
});

export const ConfidenceRuleSpecSchema = z.object({
  type: z.literal('confidence'),
  name: z.string().optional(),
  maxEntropy: z.number().finite().min(0).default(0.9),
  maxConfidenceIntervalWidth: z.number().finite().min(0).max(1).optional(),
});

export const UtilityRuleSpecSchema = z.object({
  type: z.literal('utility'),
  name: z.string().optional(),
  minExpectedUtility: z.number().finite().default(0),
  requireConservativePositive: z.boolean().default(true),
});

export const CalibrationRuleSpecSchema = z.object({
  type: z.literal('calibration'),
  name: z.string().optional(),
  maxBrierScore: z.number().finite().min(0).max(1).default(0.25),
  requireCalibration: z.boolean().default(false),
});

export const EscalationRuleSpecSchema = z.object({
  type: z.literal('escalation'),
  name: z.string().optional(),
  costThreshold: z.number().finite().min(0).optional(),
  riskThreshold: z.number().finite().min(0).optional(),
});

export const RateLimitRuleSpecSchema = z.object({
  type: z.literal('rateLimit'),
  name: z.string().optional(),
  maxActions: z.number().int().positive('maxActions must be positive integer'),
  windowMs: z.number().int().positive('windowMs must be positive integer'),
});

/**
 * Union of all valid rule specification types.
 */
export const GateRuleSpecSchema = z.discriminatedUnion('type', [
  BudgetRuleSpecSchema,
  RiskRuleSpecSchema,
  ConfidenceRuleSpecSchema,
  UtilityRuleSpecSchema,
  CalibrationRuleSpecSchema,
  EscalationRuleSpecSchema,
  RateLimitRuleSpecSchema,
]);

/**
 * Comprehensive configuration schema for DecisionGate initialization.
 */
export const GateConfigSchema = z.object({
  policy: GatePolicyEnum.default('ALL_MUST_PASS'),
  rules: z.array(z.union([
    GateRuleSpecSchema,
    z.custom((v) => typeof v === 'function' || (v !== null && typeof v === 'object' && typeof v.evaluate === 'function')),
  ])).optional(),
  budget: z.number().finite().min(0).optional(),
  maxLoss: z.number().finite().min(0).optional(),
  maxVar95: z.number().finite().min(0).optional(),
  maxEntropy: z.number().finite().min(0).default(0.9).optional(),
  maxConfidenceIntervalWidth: z.number().finite().min(0).max(1).optional(),
  minExpectedUtility: z.number().finite().default(0).optional(),
  requireConservativePositive: z.boolean().default(true).optional(),
  maxBrierScore: z.number().finite().min(0).max(1).default(0.25).optional(),
  escalationCostThreshold: z.number().finite().min(0).optional(),
  escalationRiskThreshold: z.number().finite().min(0).optional(),
  rateLimitMaxActions: z.number().int().positive().optional(),
  rateLimitWindowMs: z.number().int().positive().optional(),
  strictMode: z.boolean().default(false).optional(),
}).passthrough();

/**
 * @typedef {Object} GateRuleEvaluation
 * @property {string} name - Name of the evaluated gate rule
 * @property {boolean} passed - Whether the rule passed unconditionally
 * @property {string} reason - Detailed explanation of the outcome
 * @property {'pass'|'block'|'escalate'} [status] - Decision status for this rule
 */

/**
 * @typedef {Object} GateResult
 * @property {'pass'|'block'|'escalate'} decision - Final composite gating decision
 * @property {boolean} [passed] - Boolean indicator if decision is 'pass'
 * @property {string} [reason] - Summary explanation of the gate outcome
 * @property {GateRuleEvaluation[]} rules - Individual rule evaluation results
 * @property {string[]} blockingRules - Names of rules that triggered a block
 * @property {string[]} escalationRules - Names of rules that triggered escalation
 * @property {number} timestamp - Unix timestamp in milliseconds
 * @property {string} [policy] - Active gating policy evaluated
 */

// ---------------------------------------------------------------------------
// 2. Preset Configurations
// ---------------------------------------------------------------------------

/**
 * CONSERVATIVE_GATE: Strict thresholds and low risk tolerance.
 * Requires high certainty (entropy <= 0.6 bits), positive utility hurdle (minExpectedUtility = 5.0),
 * strict calibration (Brier <= 0.15), and aggressive escalation to human oversight.
 */
export const CONSERVATIVE_GATE = Object.freeze({
  policy: 'ALL_MUST_PASS',
  budget: 100,
  maxLoss: 50,
  maxVar95: 40,
  maxEntropy: 0.6,
  maxConfidenceIntervalWidth: 0.25,
  minExpectedUtility: 5.0,
  requireConservativePositive: true,
  maxBrierScore: 0.15,
  escalationCostThreshold: 50,
  escalationRiskThreshold: 25,
  rateLimitMaxActions: 10,
  rateLimitWindowMs: 60000,
});

/**
 * MODERATE_GATE: Balanced thresholds for standard autonomous operations.
 * Allows entropy up to 0.9 bits, non-negative expected and conservative utility,
 * standard calibration cutoff (Brier <= 0.25), and proportional escalation.
 */
export const MODERATE_GATE = Object.freeze({
  policy: 'ALL_MUST_PASS',
  budget: 1000,
  maxLoss: 500,
  maxVar95: 400,
  maxEntropy: 0.9,
  maxConfidenceIntervalWidth: 0.50,
  minExpectedUtility: 0.0,
  requireConservativePositive: true,
  maxBrierScore: 0.25,
  escalationCostThreshold: 500,
  escalationRiskThreshold: 250,
  rateLimitMaxActions: 60,
  rateLimitWindowMs: 60000,
});

/**
 * PERMISSIVE_GATE: Loose thresholds designed for exploratory or high-volume environments.
 * Only blocks extreme tail risks or resource exhaustion; permits slight negative utilities.
 */
export const PERMISSIVE_GATE = Object.freeze({
  policy: 'ANY_BLOCKS',
  budget: 50000,
  maxLoss: 25000,
  maxVar95: 20000,
  maxEntropy: 0.99,
  maxConfidenceIntervalWidth: 0.90,
  minExpectedUtility: -100.0,
  requireConservativePositive: false,
  maxBrierScore: 0.40,
  escalationCostThreshold: 25000,
  escalationRiskThreshold: 15000,
  rateLimitMaxActions: 300,
  rateLimitWindowMs: 60000,
});

// ---------------------------------------------------------------------------
// 3. Built-In Gate Rule Factories
// ---------------------------------------------------------------------------

/**
 * 2a. BudgetGate: Blocks action if action cost exceeds available budget.
 * 
 * Formula: Block if Cost(a) > Budget
 * 
 * @param {Object} config - Rule configuration
 * @param {number} config.budget - Maximum permissible cost
 * @param {string} [config.name='BudgetGate'] - Optional custom rule name
 * @returns {Function} Callable rule function with metadata and evaluate method
 */
export function createBudgetGate(config) {
  if (!config || typeof config !== 'object') {
    throw new TypeError('createBudgetGate requires a configuration object.');
  }
  const budget = config.budget;
  if (typeof budget !== 'number' || isNaN(budget) || budget < 0) {
    throw new TypeError(`createBudgetGate requires a non-negative finite budget; received: ${budget}`);
  }
  const name = config.name || 'BudgetGate';
  const type = 'budget';
  const description = 'Blocks action if estimated execution cost exceeds available budget.';

  const evaluate = (evaluation, context = {}) => {
    // Resolve cost from action object or evaluation root
    let cost = evaluation?.action?.cost ?? evaluation?.cost ?? evaluation?.parameters?.cost ?? 0;
    if (typeof cost !== 'number' || isNaN(cost)) {
      return {
        name,
        passed: false,
        status: 'block',
        reason: `Invalid non-numeric action cost: ${cost}`,
      };
    }
    cost = Math.max(0, cost);

    // Dynamic runtime budget override support via context or evaluation
    const effectiveBudget = context.budget ?? context.availableBudget ?? evaluation?.budget ?? budget;

    if (cost > effectiveBudget) {
      return {
        name,
        passed: false,
        status: 'block',
        reason: `Action cost (${cost}) exceeds available budget (${effectiveBudget}).`,
      };
    }

    return {
      name,
      passed: true,
      status: 'pass',
      reason: `Action cost (${cost}) is within available budget (${effectiveBudget}).`,
    };
  };

  const ruleFn = (evaluation, context) => evaluate(evaluation, context);
  ruleFn.evaluate = evaluate;
  ruleFn.ruleName = name;
  try { Object.defineProperty(ruleFn, 'name', { value: name, configurable: true }); } catch { /* ignore */ }
  ruleFn.type = type;
  ruleFn.description = description;
  ruleFn.budget = budget;
  return ruleFn;
}

/**
 * 2b. RiskGate: Blocks action if maximum possible loss or VaR95 exceeds risk limit.
 * 
 * Formulas:
 * Maximum Loss: L_max = Cost + LossIfFailure
 * Value at Risk: VaR_α = inf { l \in R : P(Loss > l) <= 1 - α }
 * Block if L_max > MaxLossLimit OR (VaR95 is available and VaR95 > MaxVar95Limit)
 * 
 * @param {Object} config - Rule configuration
 * @param {number} config.maxLoss - Maximum permissible tail loss
 * @param {number} [config.maxVar95] - Optional maximum permissible VaR(95%)
 * @param {string} [config.name='RiskGate'] - Optional custom rule name
 * @returns {Function} Callable rule function with metadata and evaluate method
 */
export function createRiskGate(config) {
  if (!config || typeof config !== 'object') {
    throw new TypeError('createRiskGate requires a configuration object.');
  }
  const maxLoss = config.maxLoss;
  if (typeof maxLoss !== 'number' || isNaN(maxLoss) || maxLoss < 0) {
    throw new TypeError(`createRiskGate requires a non-negative finite maxLoss; received: ${maxLoss}`);
  }
  const maxVar95 = config.maxVar95;
  const name = config.name || 'RiskGate';
  const type = 'risk';
  const description = 'Blocks action if maximum possible loss or Value-at-Risk (VaR95) exceeds safety bounds.';

  const evaluate = (evaluation, context = {}) => {
    const effectiveMaxLoss = context.maxLoss ?? maxLoss;
    const effectiveMaxVar95 = context.maxVar95 ?? maxVar95 ?? effectiveMaxLoss;

    // Resolve maximum possible loss from evaluation
    let actualMaxLoss = evaluation?.riskMetrics?.maximumPossibleLoss ??
      evaluation?.risk?.maxLoss ??
      evaluation?.maxLoss;

    if (actualMaxLoss === undefined || actualMaxLoss === null) {
      // Fallback calculation: Cost + FailureLoss
      const cost = evaluation?.action?.cost ?? evaluation?.cost ?? 0;
      const failureLoss = evaluation?.action?.failureLoss ?? evaluation?.failureLoss ?? 0;
      actualMaxLoss = cost + failureLoss;
    }

    if (typeof actualMaxLoss !== 'number' || isNaN(actualMaxLoss)) {
      return {
        name,
        passed: false,
        status: 'block',
        reason: `Invalid non-numeric maximum possible loss: ${actualMaxLoss}`,
      };
    }

    if (actualMaxLoss > effectiveMaxLoss) {
      return {
        name,
        passed: false,
        status: 'block',
        reason: `Maximum possible loss (${actualMaxLoss}) exceeds risk limit (${effectiveMaxLoss}).`,
      };
    }

    // Check VaR(95%) if present
    const var95 = evaluation?.riskMetrics?.var95 ??
      evaluation?.riskMetrics?.var ??
      evaluation?.risk?.var95 ??
      evaluation?.var95;

    if (var95 !== undefined && var95 !== null && typeof var95 === 'number' && !isNaN(var95)) {
      if (var95 > effectiveMaxVar95) {
        return {
          name,
          passed: false,
          status: 'block',
          reason: `Value at Risk (VaR95 = ${var95}) exceeds risk limit (${effectiveMaxVar95}).`,
        };
      }
    }

    return {
      name,
      passed: true,
      status: 'pass',
      reason: `Risk metrics within bounds: maxLoss=${actualMaxLoss} <= ${effectiveMaxLoss}${var95 !== undefined ? `, VaR95=${var95} <= ${effectiveMaxVar95}` : ''}.`,
    };
  };

  const ruleFn = (evaluation, context) => evaluate(evaluation, context);
  ruleFn.evaluate = evaluate;
  ruleFn.ruleName = name;
  try { Object.defineProperty(ruleFn, 'name', { value: name, configurable: true }); } catch { /* ignore */ }
  ruleFn.type = type;
  ruleFn.description = description;
  ruleFn.maxLoss = maxLoss;
  ruleFn.maxVar95 = maxVar95;
  return ruleFn;
}

/**
 * 2c. ConfidenceGate: Blocks action if Shannon entropy or confidence interval width exceeds thresholds.
 * 
 * Formulas:
 * Binary Shannon Entropy: H(p) = -p log2(p) - (1-p) log2(1-p)
 * Credible Interval Width: W = p_upper - p_lower
 * Block if H(p) > maxEntropy OR (maxIntervalWidth is set and W > maxIntervalWidth)
 * 
 * @param {Object} [config={}] - Rule configuration
 * @param {number} [config.maxEntropy=0.9] - Maximum permissible Shannon entropy in bits (default 0.9)
 * @param {number} [config.maxConfidenceIntervalWidth] - Optional maximum credible interval width in [0, 1]
 * @param {string} [config.name='ConfidenceGate'] - Optional custom rule name
 * @returns {Function} Callable rule function with metadata and evaluate method
 */
export function createConfidenceGate(config = {}) {
  const maxEntropy = config.maxEntropy ?? 0.9;
  if (typeof maxEntropy !== 'number' || isNaN(maxEntropy) || maxEntropy < 0) {
    throw new TypeError(`createConfidenceGate requires non-negative maxEntropy; received: ${maxEntropy}`);
  }
  const maxConfidenceIntervalWidth = config.maxConfidenceIntervalWidth;
  const name = config.name || 'ConfidenceGate';
  const type = 'confidence';
  const description = 'Blocks action if epistemic uncertainty (Shannon entropy or CI width) exceeds safety limits.';

  const evaluate = (evaluation, context = {}) => {
    const effectiveMaxEntropy = context.maxEntropy ?? maxEntropy;
    const effectiveMaxCiWidth = context.maxConfidenceIntervalWidth ?? maxConfidenceIntervalWidth;

    // Resolve entropy
    let entropy = evaluation?.uncertainty?.entropyBits ??
      evaluation?.entropy ??
      evaluation?.probabilityEntropyBits;

    if (entropy === undefined || entropy === null) {
      // Derive binary Shannon entropy from point probability if present
      const p = evaluation?.action?.successProbability ??
        evaluation?.successProbability ??
        evaluation?.confidence;

      if (typeof p === 'number' && !isNaN(p)) {
        const clampedP = Math.max(0, Math.min(1, p));
        if (clampedP <= 1e-15 || clampedP >= 1 - 1e-15) {
          entropy = 0;
        } else {
          entropy = -clampedP * Math.log2(clampedP) - (1 - clampedP) * Math.log2(1 - clampedP);
        }
      }
    }

    if (entropy !== undefined && entropy !== null && typeof entropy === 'number' && !isNaN(entropy)) {
      if (entropy > effectiveMaxEntropy) {
        return {
          name,
          passed: false,
          status: 'block',
          reason: `Shannon entropy (${entropy.toFixed(4)} bits) exceeds maximum threshold (${effectiveMaxEntropy} bits). Uncertainty too high for autonomous execution.`,
        };
      }
    }

    // Resolve confidence interval width
    let ciWidth = evaluation?.uncertainty?.confidenceIntervalWidth ??
      evaluation?.confidenceIntervalWidth;

    if (ciWidth === undefined || ciWidth === null) {
      const pUpper = evaluation?.uncertainty?.pUpper;
      const pLower = evaluation?.uncertainty?.pLower;
      if (typeof pUpper === 'number' && typeof pLower === 'number') {
        ciWidth = Math.max(0, pUpper - pLower);
      } else if (Array.isArray(evaluation?.interval) && evaluation.interval.length >= 2) {
        ciWidth = Math.max(0, evaluation.interval[1] - evaluation.interval[0]);
      }
    }

    if (effectiveMaxCiWidth !== undefined && effectiveMaxCiWidth !== null && ciWidth !== undefined && ciWidth !== null && typeof ciWidth === 'number' && !isNaN(ciWidth)) {
      if (ciWidth > effectiveMaxCiWidth) {
        return {
          name,
          passed: false,
          status: 'block',
          reason: `Confidence interval width (${ciWidth.toFixed(4)}) exceeds threshold (${effectiveMaxCiWidth}). Posterior distribution is too dispersed.`,
        };
      }
    }

    return {
      name,
      passed: true,
      status: 'pass',
      reason: `Confidence criteria satisfied: entropy=${entropy !== undefined ? entropy.toFixed(4) : 'N/A'} bits <= ${effectiveMaxEntropy} bits${ciWidth !== undefined && effectiveMaxCiWidth !== undefined ? `, CI width=${ciWidth.toFixed(4)} <= ${effectiveMaxCiWidth}` : ''}.`,
    };
  };

  const ruleFn = (evaluation, context) => evaluate(evaluation, context);
  ruleFn.evaluate = evaluate;
  ruleFn.ruleName = name;
  try { Object.defineProperty(ruleFn, 'name', { value: name, configurable: true }); } catch { /* ignore */ }
  ruleFn.type = type;
  ruleFn.description = description;
  ruleFn.maxEntropy = maxEntropy;
  ruleFn.maxConfidenceIntervalWidth = maxConfidenceIntervalWidth;
  return ruleFn;
}

/**
 * 2d. UtilityGate: Blocks action if expected utility is below hurdle or conservative utility < 0.
 * 
 * Formulas:
 * Expected Utility: E[U] = p * B - (1 - p) * L - C
 * Conservative Utility: U_conservative = p_lower * B - (1 - p_lower) * L - C
 * Rule 1: Block if U_conservative < 0 (never take an action that's negative even under lower credible bound)
 * Rule 2: Block if E[U] < minExpectedUtility
 * 
 * @param {Object} [config={}] - Rule configuration
 * @param {number} [config.minExpectedUtility=0] - Minimum expected hurdle rate (default 0)
 * @param {boolean} [config.requireConservativePositive=true] - Block if conservative utility < 0 (default true)
 * @param {string} [config.name='UtilityGate'] - Optional custom rule name
 * @returns {Function} Callable rule function with metadata and evaluate method
 */
export function createUtilityGate(config = {}) {
  const minExpectedUtility = config.minExpectedUtility ?? 0;
  if (typeof minExpectedUtility !== 'number' || isNaN(minExpectedUtility)) {
    throw new TypeError(`createUtilityGate requires numeric minExpectedUtility; received: ${minExpectedUtility}`);
  }
  const requireConservativePositive = config.requireConservativePositive ?? true;
  const name = config.name || 'UtilityGate';
  const type = 'utility';
  const description = 'Blocks action if expected utility is below threshold or conservative utility is negative.';

  const evaluate = (evaluation, context = {}) => {
    const effectiveMinExpected = context.minExpectedUtility ?? minExpectedUtility;
    const effectiveRequireConservative = context.requireConservativePositive ?? requireConservativePositive;

    // Resolve expected utility
    const expected = evaluation?.expectedUtility?.expected ??
      (typeof evaluation?.expectedUtility === 'number' ? evaluation.expectedUtility : undefined) ??
      evaluation?.decision?.expectedUtility ??
      0;

    // Resolve conservative utility
    const conservative = evaluation?.expectedUtility?.conservative ??
      evaluation?.conservativeUtility ??
      evaluation?.decision?.conservativeUtility ??
      expected;

    if (typeof expected !== 'number' || isNaN(expected)) {
      return {
        name,
        passed: false,
        status: 'block',
        reason: `Invalid non-numeric expected utility: ${expected}`,
      };
    }

    if (typeof conservative !== 'number' || isNaN(conservative)) {
      return {
        name,
        passed: false,
        status: 'block',
        reason: `Invalid non-numeric conservative utility: ${conservative}`,
      };
    }

    // Strict conservative rationality constraint: reject actions negative under conservative bound
    if (effectiveRequireConservative && conservative < 0) {
      return {
        name,
        passed: false,
        status: 'block',
        reason: `Conservative utility (${conservative.toFixed(4)}) is negative (< 0). Action carries unacceptable downside risk under lower credible bound.`,
      };
    }

    // Hurdle rate constraint
    if (expected < effectiveMinExpected) {
      return {
        name,
        passed: false,
        status: 'block',
        reason: `Expected utility (${expected.toFixed(4)}) is below minimum threshold (${effectiveMinExpected}).`,
      };
    }

    return {
      name,
      passed: true,
      status: 'pass',
      reason: `Utility criteria satisfied: expectedUtility=${expected.toFixed(4)} >= ${effectiveMinExpected}${effectiveRequireConservative ? `, conservativeUtility=${conservative.toFixed(4)} >= 0` : ''}.`,
    };
  };

  const ruleFn = (evaluation, context) => evaluate(evaluation, context);
  ruleFn.evaluate = evaluate;
  ruleFn.ruleName = name;
  try { Object.defineProperty(ruleFn, 'name', { value: name, configurable: true }); } catch { /* ignore */ }
  ruleFn.type = type;
  ruleFn.description = description;
  ruleFn.minExpectedUtility = minExpectedUtility;
  ruleFn.requireConservativePositive = requireConservativePositive;
  return ruleFn;
}

/**
 * 2e. CalibrationGate: Blocks action if the AI's empirical calibration score for this domain is too poor.
 * 
 * Formulas:
 * Brier Score: BS = (1 / N) * sum((p_i - y_i)^2) in [0, 1]
 * Uninformative coin-flip baseline: BS = 0.25
 * Block if BS > maxBrierScore OR status is POORLY_CALIBRATED or DRIFT_DETECTED
 * 
 * @param {Object} [config={}] - Rule configuration
 * @param {number} [config.maxBrierScore=0.25] - Maximum permissible Brier score (default 0.25)
 * @param {boolean} [config.requireCalibration=false] - If true, block when calibration score is absent
 * @param {string} [config.name='CalibrationGate'] - Optional custom rule name
 * @returns {Function} Callable rule function with metadata and evaluate method
 */
export function createCalibrationGate(config = {}) {
  const maxBrierScore = config.maxBrierScore ?? 0.25;
  if (typeof maxBrierScore !== 'number' || isNaN(maxBrierScore) || maxBrierScore < 0 || maxBrierScore > 1) {
    throw new TypeError(`createCalibrationGate requires maxBrierScore in [0, 1]; received: ${maxBrierScore}`);
  }
  const requireCalibration = config.requireCalibration ?? false;
  const name = config.name || 'CalibrationGate';
  const type = 'calibration';
  const description = 'Blocks action if AI calibration score for this domain is too poor (Brier score > threshold or drift).';

  const evaluate = (evaluation, context = {}) => {
    const effectiveMaxBrier = context.maxBrierScore ?? maxBrierScore;
    const effectiveRequireCalibration = context.requireCalibration ?? requireCalibration;

    const domain = evaluation?.action?.parameters?.domain ??
      evaluation?.domain ??
      context?.domain ??
      'default';

    // Resolve Brier score
    let brierScore = evaluation?.calibration?.brierScore ??
      evaluation?.brierScore ??
      evaluation?.calibrationReport?.brierScore;

    let status = evaluation?.calibration?.status ??
      evaluation?.calibrationStatus ??
      evaluation?.calibrationReport?.status;

    // Check context calibrator instance if available
    if ((brierScore === undefined || brierScore === null) && context.calibrator) {
      if (typeof context.calibrator.getReport === 'function') {
        const report = context.calibrator.getReport(domain);
        if (report) {
          brierScore = report.brierScore;
          status = status || report.status;
        }
      } else if (typeof context.calibrator.getStatus === 'function') {
        status = status || context.calibrator.getStatus(domain);
      }
    }

    if (status === 'POORLY_CALIBRATED' || status === 'DRIFT_DETECTED') {
      return {
        name,
        passed: false,
        status: 'block',
        reason: `AI calibration status for domain "${domain}" is ${status}. Epistemic drift requires recalibration before autonomous execution.`,
      };
    }

    if (brierScore !== undefined && brierScore !== null && typeof brierScore === 'number' && !isNaN(brierScore)) {
      if (brierScore > effectiveMaxBrier) {
        return {
          name,
          passed: false,
          status: 'block',
          reason: `AI calibration Brier score (${brierScore.toFixed(4)}) for domain "${domain}" exceeds maximum permissible threshold (${effectiveMaxBrier}). Forecasts are poorly calibrated.`,
        };
      }
      return {
        name,
        passed: true,
        status: 'pass',
        reason: `AI calibration Brier score (${brierScore.toFixed(4)}) is within tolerance (${effectiveMaxBrier}) for domain "${domain}".`,
      };
    }

    if (effectiveRequireCalibration) {
      return {
        name,
        passed: false,
        status: 'block',
        reason: `Calibration data required but no Brier score found for domain "${domain}".`,
      };
    }

    return {
      name,
      passed: true,
      status: 'pass',
      reason: `No calibration penalty: Brier score not provided for domain "${domain}" (calibration check bypassed).`,
    };
  };

  const ruleFn = (evaluation, context) => evaluate(evaluation, context);
  ruleFn.evaluate = evaluate;
  ruleFn.ruleName = name;
  try { Object.defineProperty(ruleFn, 'name', { value: name, configurable: true }); } catch { /* ignore */ }
  ruleFn.type = type;
  ruleFn.description = description;
  ruleFn.maxBrierScore = maxBrierScore;
  ruleFn.requireCalibration = requireCalibration;
  return ruleFn;
}

/**
 * 2f. EscalationGate: Escalate to human supervisor if action involves high stakes.
 * Returns 'escalate' instead of 'block' — action requires explicit human authorization.
 * 
 * Formula: Escalate if Cost >= costThreshold OR Risk >= riskThreshold
 * 
 * @param {Object} [config={}] - Rule configuration
 * @param {number} [config.costThreshold=Infinity] - Cost threshold for escalation
 * @param {number} [config.riskThreshold=Infinity] - Risk (max loss or VaR) threshold for escalation
 * @param {string} [config.name='EscalationGate'] - Optional custom rule name
 * @returns {Function} Callable rule function with metadata and evaluate method
 */
export function createEscalationGate(config = {}) {
  const costThreshold = config.costThreshold ?? Infinity;
  const riskThreshold = config.riskThreshold ?? Infinity;
  const name = config.name || 'EscalationGate';
  const type = 'escalation';
  const description = 'Escalates action to human operator if stakes (cost or risk) exceed autonomous limits.';

  const evaluate = (evaluation, context = {}) => {
    const effectiveCostThreshold = context.costThreshold ?? costThreshold;
    const effectiveRiskThreshold = context.riskThreshold ?? riskThreshold;

    const cost = evaluation?.action?.cost ?? evaluation?.cost ?? 0;
    const risk = evaluation?.riskMetrics?.maximumPossibleLoss ??
      evaluation?.riskMetrics?.var95 ??
      evaluation?.risk?.maxLoss ??
      evaluation?.maxLoss ??
      cost;

    const costExceeded = Number.isFinite(effectiveCostThreshold) && cost >= effectiveCostThreshold;
    const riskExceeded = Number.isFinite(effectiveRiskThreshold) && risk >= effectiveRiskThreshold;

    if (costExceeded || riskExceeded) {
      const triggers = [];
      if (costExceeded) triggers.push(`cost (${cost}) >= threshold (${effectiveCostThreshold})`);
      if (riskExceeded) triggers.push(`risk (${risk}) >= threshold (${effectiveRiskThreshold})`);

      return {
        name,
        passed: false,
        status: 'escalate',
        reason: `High-stakes action requires human authorization: ${triggers.join(', ')}.`,
      };
    }

    return {
      name,
      passed: true,
      status: 'pass',
      reason: `Action stakes within autonomous limits: cost=${cost} < ${effectiveCostThreshold}, risk=${risk} < ${effectiveRiskThreshold}.`,
    };
  };

  const ruleFn = (evaluation, context) => evaluate(evaluation, context);
  ruleFn.evaluate = evaluate;
  ruleFn.ruleName = name;
  try { Object.defineProperty(ruleFn, 'name', { value: name, configurable: true }); } catch { /* ignore */ }
  ruleFn.type = type;
  ruleFn.description = description;
  ruleFn.costThreshold = costThreshold;
  ruleFn.riskThreshold = riskThreshold;
  return ruleFn;
}

/**
 * 2g. RateLimitGate: Blocks action if too many actions occur in a sliding time window.
 * Tracks action timestamps internally with deterministic pruning and commit lifecycle.
 * 
 * Formula: Block if |{ t \in Timestamps : t > now - windowMs }| >= maxActions
 * 
 * @param {Object} config - Rule configuration
 * @param {number} config.maxActions - Maximum permissible actions within window
 * @param {number} config.windowMs - Sliding window duration in milliseconds
 * @param {string} [config.name='RateLimitGate'] - Optional custom rule name
 * @returns {Function} Callable rule function with metadata and stateful methods
 */
export function createRateLimitGate(config) {
  if (!config || typeof config !== 'object') {
    throw new TypeError('createRateLimitGate requires a configuration object.');
  }
  const maxActions = config.maxActions;
  const windowMs = config.windowMs;
  if (typeof maxActions !== 'number' || isNaN(maxActions) || maxActions <= 0) {
    throw new TypeError(`createRateLimitGate requires positive integer maxActions; received: ${maxActions}`);
  }
  if (typeof windowMs !== 'number' || isNaN(windowMs) || windowMs <= 0) {
    throw new TypeError(`createRateLimitGate requires positive integer windowMs; received: ${windowMs}`);
  }
  const name = config.name || 'RateLimitGate';
  const type = 'rateLimit';
  const description = 'Blocks action if rate limit (actions per sliding time window) is exceeded.';

  let timestamps = [];

  function prune(now) {
    const cutoff = now - windowMs;
    timestamps = timestamps.filter((t) => t > cutoff);
  }

  const check = (now = Date.now()) => {
    prune(now);
    if (timestamps.length >= maxActions) {
      const oldest = timestamps[0];
      const resetIn = Math.max(0, oldest + windowMs - now);
      return {
        passed: false,
        status: 'block',
        reason: `Rate limit exceeded: ${timestamps.length} actions in past ${windowMs}ms window (maximum: ${maxActions}). Next slot available in ${resetIn}ms.`,
        count: timestamps.length,
        maxActions,
        windowMs,
        resetIn,
      };
    }
    return {
      passed: true,
      status: 'pass',
      reason: `Rate limit within capacity: ${timestamps.length} of ${maxActions} actions used in past ${windowMs}ms.`,
      count: timestamps.length,
      maxActions,
      windowMs,
    };
  };

  const record = (now = Date.now()) => {
    prune(now);
    timestamps.push(now);
  };

  const reset = () => {
    timestamps = [];
  };

  const getTimestamps = () => [...timestamps];

  const evaluate = (evaluation, context = {}) => {
    const now = context.now ?? Date.now();
    const status = check(now);

    // Standalone direct invocation outside DecisionGate records on pass unless dryRun is set
    if (status.passed && !context.inGate && !context.dryRun && context.record !== false) {
      record(now);
    }

    return {
      name,
      passed: status.passed,
      status: status.status,
      reason: status.reason,
    };
  };

  const commit = (context = {}) => {
    const now = context.now ?? Date.now();
    record(now);
  };

  const ruleFn = (evaluation, context) => evaluate(evaluation, context);
  ruleFn.evaluate = evaluate;
  ruleFn.commit = commit;
  ruleFn.check = check;
  ruleFn.record = record;
  ruleFn.reset = reset;
  ruleFn.getTimestamps = getTimestamps;
  ruleFn.ruleName = name;
  try { Object.defineProperty(ruleFn, 'name', { value: name, configurable: true }); } catch { /* ignore */ }
  ruleFn.type = type;
  ruleFn.description = description;
  ruleFn.maxActions = maxActions;
  ruleFn.windowMs = windowMs;
  return ruleFn;
}

// ---------------------------------------------------------------------------
// 4. Rule Factory & Normalization Helpers
// ---------------------------------------------------------------------------

/**
 * Creates a built-in gate rule from a specification object.
 * 
 * @param {Object} spec - Rule specification with a 'type' property
 * @returns {Function} Instantiated rule function
 */
export function createRuleFromSpec(spec) {
  if (!spec || typeof spec !== 'object') {
    throw new TypeError('Rule specification must be an object.');
  }
  switch (spec.type) {
    case 'budget':
      return createBudgetGate(spec);
    case 'risk':
      return createRiskGate(spec);
    case 'confidence':
      return createConfidenceGate(spec);
    case 'utility':
      return createUtilityGate(spec);
    case 'calibration':
      return createCalibrationGate(spec);
    case 'escalation':
      return createEscalationGate(spec);
    case 'rateLimit':
      return createRateLimitGate(spec);
    default:
      throw new Error(`Unsupported gate rule type: "${spec.type}". Supported types: budget, risk, confidence, utility, calibration, escalation, rateLimit.`);
  }
}

/**
 * Normalizes any rule representation (function, object, or spec) into a standard gate rule descriptor.
 * 
 * @param {Function|Object} rule - Rule representation
 * @returns {Object} Normalized rule descriptor with name, type, description, and evaluate method
 */
function normalizeRule(rule) {
  if (!rule) {
    throw new TypeError('Rule cannot be null or undefined.');
  }

  // Case 1: Callable function
  if (typeof rule === 'function') {
    const name = rule.name || rule.ruleName || 'AnonymousRule';
    return {
      name,
      type: rule.type || 'custom',
      description: rule.description || 'Custom gate rule function.',
      evaluate: typeof rule.evaluate === 'function' ? rule.evaluate.bind(rule) : rule,
      commit: typeof rule.commit === 'function' ? rule.commit.bind(rule) : undefined,
      reset: typeof rule.reset === 'function' ? rule.reset.bind(rule) : undefined,
    };
  }

  // Case 2: Object with evaluate method
  if (typeof rule === 'object') {
    if (typeof rule.evaluate === 'function') {
      const name = rule.name || 'CustomRule';
      return {
        name,
        type: rule.type || 'custom',
        description: rule.description || 'Custom gate rule object.',
        evaluate: rule.evaluate.bind(rule),
        commit: typeof rule.commit === 'function' ? rule.commit.bind(rule) : undefined,
        reset: typeof rule.reset === 'function' ? rule.reset.bind(rule) : undefined,
        ...rule,
      };
    }

    // Case 3: Built-in specification object with a type property
    if (rule.type) {
      const instantiated = createRuleFromSpec(rule);
      return normalizeRule(instantiated);
    }
  }

  throw new TypeError('Rule must be a function, an object with an evaluate() method, or a valid rule spec with a "type" property.');
}

// ---------------------------------------------------------------------------
// 5. DecisionGate Main Class
// ---------------------------------------------------------------------------

/**
 * DecisionGate: The Go/No-Go Mathematical Decision Gate for Thinking Organism.
 * 
 * Implements basal ganglia striatal gating over cortical action affordances.
 * Evaluates candidate actions against configurable composite rules before execution dispatch.
 */
export class DecisionGate {
  /**
   * Initializes a DecisionGate with custom or preset thresholds and composite policies.
   * 
   * @param {Object} [config=MODERATE_GATE] - Gate configuration or preset
   */
  constructor(config = MODERATE_GATE) {
    const parsed = GateConfigSchema.parse(config);
    this.config = parsed;
    this.policy = parsed.policy || 'ALL_MUST_PASS';
    this.rules = new Map();

    if (Array.isArray(parsed.rules)) {
      for (const rule of parsed.rules) {
        this.addRule(rule);
      }
    } else {
      this._initializeDefaultRules(parsed);
    }

    logger.debug('DecisionGate initialized', {
      policy: this.policy,
      ruleCount: this.rules.size,
      activeRules: Array.from(this.rules.keys()),
    });
  }

  /**
   * Populates built-in rules based on explicit configuration thresholds.
   * 
   * @private
   * @param {Object} config - Validated configuration
   */
  _initializeDefaultRules(config) {
    if (config.budget !== undefined) {
      this.addRule(createBudgetGate({ budget: config.budget }));
    }
    if (config.maxLoss !== undefined || config.maxVar95 !== undefined) {
      this.addRule(createRiskGate({ maxLoss: config.maxLoss ?? Infinity, maxVar95: config.maxVar95 }));
    }
    if (config.maxEntropy !== undefined || config.maxConfidenceIntervalWidth !== undefined) {
      this.addRule(createConfidenceGate({
        maxEntropy: config.maxEntropy,
        maxConfidenceIntervalWidth: config.maxConfidenceIntervalWidth,
      }));
    }
    if (config.minExpectedUtility !== undefined || config.requireConservativePositive !== undefined) {
      this.addRule(createUtilityGate({
        minExpectedUtility: config.minExpectedUtility,
        requireConservativePositive: config.requireConservativePositive,
      }));
    }
    if (config.maxBrierScore !== undefined) {
      this.addRule(createCalibrationGate({ maxBrierScore: config.maxBrierScore }));
    }
    if (config.escalationCostThreshold !== undefined || config.escalationRiskThreshold !== undefined) {
      this.addRule(createEscalationGate({
        costThreshold: config.escalationCostThreshold,
        riskThreshold: config.escalationRiskThreshold,
      }));
    }
    if (config.rateLimitMaxActions !== undefined && config.rateLimitWindowMs !== undefined) {
      this.addRule(createRateLimitGate({
        maxActions: config.rateLimitMaxActions,
        windowMs: config.rateLimitWindowMs,
      }));
    }
  }

  /**
   * Adds a custom gate rule or rule specification.
   * 
   * @param {Function|Object} rule - Rule function, rule object, or rule specification
   * @returns {DecisionGate} this instance for method chaining
   */
  addRule(rule) {
    const normalized = normalizeRule(rule);
    this.rules.set(normalized.name, normalized);
    logger.debug('Rule added to gate', { name: normalized.name, type: normalized.type });
    return this;
  }

  /**
   * Removes an active rule by name.
   * 
   * @param {string} name - Name of rule to remove
   * @returns {boolean} True if rule was found and removed, false otherwise
   */
  removeRule(name) {
    if (!name || typeof name !== 'string') {
      return false;
    }
    const deleted = this.rules.delete(name);
    if (deleted) {
      logger.debug('Rule removed from gate', { name });
    }
    return deleted;
  }

  /**
   * Checks if a rule with the given name exists in the gate.
   * 
   * @param {string} name - Rule name
   * @returns {boolean} True if rule is present
   */
  hasRule(name) {
    return this.rules.has(name);
  }

  /**
   * Retrieves an active rule by name.
   * 
   * @param {string} name - Rule name
   * @returns {Object|null} Rule object or null if not found
   */
  getRule(name) {
    return this.rules.get(name) || null;
  }

  /**
   * Returns a list of all active rules currently registered in the gate.
   * 
   * @returns {Array<{ name: string, type: string, description: string, evaluate: Function }>} List of rules
   */
  getRules() {
    return Array.from(this.rules.values()).map((r) => ({
      name: r.name,
      type: r.type,
      description: r.description,
      evaluate: r.evaluate,
    }));
  }

  /**
   * Resets all stateful rules (such as rate limits).
   * 
   * @returns {DecisionGate} this instance for method chaining
   */
  reset() {
    for (const rule of this.rules.values()) {
      if (typeof rule.reset === 'function') {
        rule.reset();
      }
    }
    return this;
  }

  /**
   * Evaluates a candidate action evaluation against all active gate rules under the configured policy.
   * 
   * @param {Object} evaluation - Evaluation result object from evaluator or raw evaluation data
   * @param {Object} [context={}] - Dynamic evaluation context (e.g. now, calibrator, dryRun)
   * @returns {GateResult} Comprehensive gate evaluation result
   */
  evaluate(evaluation, context = {}) {
    if (!evaluation || typeof evaluation !== 'object') {
      throw new TypeError('DecisionGate.evaluate requires an evaluation object.');
    }

    const now = context.now ?? Date.now();
    const ctx = { ...context, now, inGate: true, dryRun: true };

    // If no rules are active, action is unconditionally permitted
    if (this.rules.size === 0) {
      const emptyResult = {
        decision: 'pass',
        passed: true,
        reason: 'No gating rules active; action automatically permitted.',
        rules: [],
        blockingRules: [],
        escalationRules: [],
        timestamp: now,
        policy: this.policy,
      };
      return emptyResult;
    }

    const ruleEvaluations = [];
    const blockingRules = [];
    const escalationRules = [];

    // Evaluate all rules
    for (const rule of this.rules.values()) {
      let rawResult;
      try {
        rawResult = rule.evaluate(evaluation, ctx);
      } catch (err) {
        rawResult = {
          passed: false,
          status: 'block',
          reason: `Rule execution threw error: ${err.message}`,
        };
      }

      // Normalize rule outcome
      let passed;
      let status;
      let reason;

      if (typeof rawResult === 'boolean') {
        passed = rawResult;
        status = passed ? 'pass' : 'block';
        reason = passed ? 'Rule passed.' : 'Rule blocked action.';
      } else if (rawResult && typeof rawResult === 'object') {
        status = rawResult.status || (rawResult.passed ? 'pass' : (rawResult.escalate ? 'escalate' : 'block'));
        passed = status === 'pass';
        reason = rawResult.reason || (passed ? 'Rule passed.' : (status === 'escalate' ? 'Action requires escalation.' : 'Rule blocked action.'));
      } else {
        passed = false;
        status = 'block';
        reason = 'Rule returned unrecognized output.';
      }

      const item = {
        name: rule.name,
        passed,
        reason,
        status,
      };
      ruleEvaluations.push(item);

      if (status === 'block') {
        blockingRules.push(rule.name);
      } else if (status === 'escalate') {
        escalationRules.push(rule.name);
      }
    }

    // Determine composite decision based on policy
    let decision = 'pass';
    const totalCount = ruleEvaluations.length;
    const passedCount = ruleEvaluations.filter((r) => r.passed).length;

    switch (this.policy) {
      case 'ALL_MUST_PASS':
      case 'ANY_BLOCKS':
        if (blockingRules.length > 0) {
          decision = 'block';
        } else if (escalationRules.length > 0) {
          decision = 'escalate';
        } else {
          decision = 'pass';
        }
        break;

      case 'MAJORITY_PASS':
        if (passedCount > totalCount / 2) {
          // More than half passed! High-stakes escalation rules still require human review
          if (escalationRules.length > 0) {
            decision = 'escalate';
          } else {
            decision = 'pass';
          }
        } else {
          // Majority failed
          if (blockingRules.length > 0) {
            decision = 'block';
          } else if (escalationRules.length > 0) {
            decision = 'escalate';
          } else {
            decision = 'block';
          }
        }
        break;

      default:
        decision = blockingRules.length > 0 ? 'block' : (escalationRules.length > 0 ? 'escalate' : 'pass');
        break;
    }

    // If final decision is 'pass' and execution is not a dry-run, commit stateful rules (e.g. rate limiters)
    if (decision === 'pass' && context.dryRun !== true) {
      for (const rule of this.rules.values()) {
        if (typeof rule.commit === 'function') {
          rule.commit({ ...context, now });
        }
      }
    }

    // Construct user-facing summary reason
    let summaryReason = '';
    if (decision === 'pass') {
      summaryReason = this.policy === 'MAJORITY_PASS'
        ? `Gating passed under MAJORITY_PASS: ${passedCount} of ${totalCount} rules passed.`
        : 'All gate rules passed successfully.';
    } else if (decision === 'block') {
      summaryReason = `Action blocked by ${blockingRules.length} rule(s): ${blockingRules.join(', ')}.`;
    } else if (decision === 'escalate') {
      summaryReason = `Action escalated for human authorization by ${escalationRules.length} rule(s): ${escalationRules.join(', ')}.`;
    }

    const result = {
      decision,
      passed: decision === 'pass',
      reason: summaryReason,
      rules: ruleEvaluations,
      blockingRules,
      escalationRules,
      timestamp: now,
      policy: this.policy,
    };

    logger.debug('Gate evaluation concluded', {
      decision,
      passedCount,
      totalCount,
      blockingRules,
      escalationRules,
    });

    return result;
  }

  /**
   * Static helper for one-off evaluation without instantiating a persistent gate.
   * 
   * @param {Object} evaluation - Evaluation data
   * @param {Object} [config=MODERATE_GATE] - Gate configuration
   * @param {Object} [context={}] - Context options
   * @returns {GateResult} Evaluation outcome
   */
  static evaluate(evaluation, config = MODERATE_GATE, context = {}) {
    const gate = new DecisionGate(config);
    return gate.evaluate(evaluation, context);
  }

  /**
   * Adapts a GateResult to the ActionLedger GateDecisionSchema format.
   * 
   * @param {GateResult} gateResult - Output from evaluate()
   * @param {Object} [thresholds={}] - Optional thresholds record
   * @returns {Object} Compliant with ActionLedger GateDecisionSchema
   */
  static toLedgerGateDecision(gateResult, thresholds = {}) {
    return {
      passed: gateResult.decision === 'pass',
      reason: gateResult.reason || (gateResult.decision === 'pass' ? 'Gate passed' : gateResult.blockingRules.join('; ')),
      thresholds,
    };
  }
}

// ---------------------------------------------------------------------------
// 6. Class Constructors / Aliases for Direct Invocation
// ---------------------------------------------------------------------------

export const BudgetGate = createBudgetGate;
export const RiskGate = createRiskGate;
export const ConfidenceGate = createConfidenceGate;
export const UtilityGate = createUtilityGate;
export const CalibrationGate = createCalibrationGate;
export const EscalationGate = createEscalationGate;
export const RateLimitGate = createRateLimitGate;

// Default export
export default {
  DecisionGate,
  GateConfigSchema,
  GateResultSchema,
  GateResultRuleSchema,
  GatePolicyEnum,
  GATE_POLICIES,
  CONSERVATIVE_GATE,
  MODERATE_GATE,
  PERMISSIVE_GATE,
  BudgetGate,
  RiskGate,
  ConfidenceGate,
  UtilityGate,
  CalibrationGate,
  EscalationGate,
  RateLimitGate,
  createBudgetGate,
  createRiskGate,
  createConfidenceGate,
  createUtilityGate,
  createCalibrationGate,
  createEscalationGate,
  createRateLimitGate,
  createRuleFromSpec,
};
