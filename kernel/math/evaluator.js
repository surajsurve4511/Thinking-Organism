/**
 * Thinking Organism 2.0 — Pre-Action Mathematical Evaluator
 * 
 * Formal Pre-Execution Mathematical Scoring Substrate:
 * Evaluates proposed AI actions prior to execution against decision theory,
 * risk metrics, information value theory, uncertainty quantification,
 * sensitivity analysis, and the Kelly criterion.
 * 
 * Neuroscience & Cognitive Architecture Metaphor:
 * Modeled after the prefrontal-striatal-amygdalar action valuation circuit
 * (Daw, Niv, & Daw, 2005; Schultz, Dayan, & Montague, 1997; Miller & Cohen, 2001).
 * In mammalian neurobiology, before the motor cortex emits an efference copy to drive
 * physical or linguistic execution, the ventromedial prefrontal cortex (vmPFC) computes
 * expected subjective utility, the basolateral amygdala estimates downside risk (tail loss),
 * and the locus coeruleus modulates noradrenergic arousal in response to information
 * entropy. If downside tail risk (VaR/CVaR) violates homeostatic safety bounds or if
 * the value of gathering additional sensory evidence (EVSI) exceeds immediate execution
 * yield, the striatal indirect pathway initiates action veto / exploratory pause.
 * 
 * Research Basis:
 * - Expected Utility Theory & Clairvoyance Value:
 *   Raiffa, H., & Schlaifer, R. (1961). Applied Statistical Decision Theory. Harvard University Press.
 *   Howard, R. A. (1966). Information Value Theory. IEEE Transactions on Systems Science and Cybernetics.
 * - Coherent Risk Measures (VaR & CVaR / Expected Shortfall):
 *   Artzner, P., Delbaen, F., Eber, J. M., & Heath, D. (1999). Coherent measures of risk.
 *   Mathematical Finance, 9(3), 203-228.
 *   Rockafellar, R. T., & Uryasev, S. (2000). Optimization of conditional value-at-risk.
 *   Journal of Risk, 2, 21-42.
 * - Information Theory & Statistical Entropy:
 *   Shannon, C. E. (1948). A mathematical theory of communication.
 *   Bell System Technical Journal, 27(3), 379-423.
 * - Capital Growth & Position Sizing:
 *   Kelly, J. L. (1956). A new interpretation of information rate.
 *   Bell System Technical Journal, 35(4), 917-926.
 * - Bayesian Sample Information & Bandit Foundations:
 *   Thompson, W. R. (1933). On the likelihood that one unknown probability exceeds another.
 *   Biometrika, 25(3/4), 285-294.
 */

import { z } from 'zod';
import { createLogger } from '../../src/shared/logger.js';
import {
  betaQuantile,
  regularizedIncompleteBeta,
  sampleBeta,
  logBeta,
  logGamma,
} from './bandit.js';
import { assessDecision } from './decision.js';

const logger = createLogger('MATH:EVALUATOR');

// ---------------------------------------------------------------------------
// 1. Zod Schemas for Action Specification and Evaluation
// ---------------------------------------------------------------------------

/**
 * Probability schema bounded strictly to [0, 1].
 */
const ProbabilitySchema = z.number().finite().min(0).max(1);

/**
 * Non-negative finite currency, budget, or cost amount.
 */
const AmountSchema = z.number().finite().min(0).max(1e12);

/**
 * Prior / posterior observation counts schema for Beta distribution.
 */
export const EstimateObservationsSchema = z.object({
  kind: z.literal('observations'),
  successes: z.number().int().min(0).max(1e9),
  failures: z.number().int().min(0).max(1e9),
  source: z.string().min(1).max(2000).optional(),
  priorAlpha: z.number().positive().max(1e6).default(1),
  priorBeta: z.number().positive().max(1e6).default(1),
}).strict();

/**
 * Explicit assumption schema with probability bounds and rationale.
 */
export const EstimateAssumptionSchema = z.object({
  kind: z.literal('assumption'),
  probability: ProbabilitySchema,
  lower: ProbabilitySchema.optional(),
  upper: ProbabilitySchema.optional(),
  rationale: z.string().min(1).max(2000).optional(),
}).strict().refine(
  (v) => (v.lower === undefined || v.upper === undefined) || (v.lower <= v.probability && v.probability <= v.upper),
  { message: 'Assumption must satisfy lower <= probability <= upper' }
);

/**
 * Direct Beta distribution parameter schema.
 */
export const EstimateBetaSchema = z.object({
  kind: z.literal('beta'),
  alpha: z.number().positive().max(1e9),
  beta: z.number().positive().max(1e9),
  source: z.string().min(1).max(2000).optional(),
}).strict();

/**
 * Discriminated union of supported probability estimation sources.
 */
export const EstimateSchema = z.discriminatedUnion('kind', [
  EstimateObservationsSchema,
  EstimateAssumptionSchema,
  EstimateBetaSchema,
]);

/**
 * Comprehensive input schema for evaluating a proposed AI action.
 * Spec: { name, type, cost, successProbability, successBenefit, failureLoss, parameters, estimate? }
 */
export const EvaluationSchema = z.object({
  name: z.string().min(1).max(200),
  type: z.string().min(1).max(100).default('action'),
  cost: AmountSchema.default(0),
  successProbability: ProbabilitySchema.optional(),
  successBenefit: AmountSchema.optional(),
  benefitIfSuccess: AmountSchema.optional(),
  failureLoss: AmountSchema.optional(),
  lossIfFailure: AmountSchema.optional(),
  parameters: z.record(z.unknown()).default({}),
  estimate: EstimateSchema.optional(),
  budget: AmountSchema.optional(),
  maxLoss: AmountSchema.optional(),
  confidenceLevel: z.number().min(0.5).max(0.9999).optional(),
  sampleSizeEVSI: z.number().int().positive().max(1000).optional(),
}).strict().refine(
  (v) => v.successProbability !== undefined || v.estimate !== undefined,
  { message: 'Action must specify either successProbability or estimate.' }
).transform((v) => {
  const successBenefit = v.successBenefit ?? v.benefitIfSuccess ?? 0;
  const failureLoss = v.failureLoss ?? v.lossIfFailure ?? 0;
  const { benefitIfSuccess, lossIfFailure, ...rest } = v;
  return {
    ...rest,
    successBenefit,
    failureLoss,
  };
});

/**
 * Evaluator configuration schema.
 */
export const EvaluatorConfigSchema = z.object({
  defaultConfidenceLevel: z.number().min(0.5).max(0.9999).default(0.95),
  defaultSampleSizeEVSI: z.number().int().positive().max(1000).default(10),
  budget: AmountSchema.optional(),
  maxLoss: AmountSchema.optional(),
  defaultPriorWeight: z.number().positive().default(10),
  requireConservativePositive: z.boolean().default(false),
}).strict();

// ---------------------------------------------------------------------------
// 2. Numerical & Distribution Extraction Helpers
// ---------------------------------------------------------------------------

/**
 * Normalizes input action objects, resolving field aliases (e.g. benefitIfSuccess -> successBenefit).
 * 
 * @param {Object} rawAction - Raw action object
 * @returns {Object} Normalized action input
 */
function normalizeActionInput(rawAction) {
  if (!rawAction || typeof rawAction !== 'object') {
    return rawAction;
  }
  const action = { ...rawAction };
  if (action.benefitIfSuccess !== undefined) {
    if (action.successBenefit === undefined) {
      action.successBenefit = action.benefitIfSuccess;
    }
    delete action.benefitIfSuccess;
  }
  if (action.lossIfFailure !== undefined) {
    if (action.failureLoss === undefined) {
      action.failureLoss = action.lossIfFailure;
    }
    delete action.lossIfFailure;
  }
  return action;
}

/**
 * Resolves Beta distribution shape parameters (alpha, beta) and point probability
 * from an action specification with mathematical stability and parameter validation.
 * 
 * @param {Object} action - Validated action specification
 * @param {number} [defaultPriorWeight=10] - Effective prior weight when only probability is known
 * @returns {{ alpha: number, beta: number, probability: number, lower?: number, upper?: number, origin: string }}
 */
export function extractBetaParameters(action, defaultPriorWeight = 10) {
  if (action.estimate) {
    const est = action.estimate;
    if (est.kind === 'observations') {
      const priorA = est.priorAlpha ?? 1;
      const priorB = est.priorBeta ?? 1;
      const alpha = priorA + est.successes;
      const beta = priorB + est.failures;
      const probability = alpha / (alpha + beta);
      return { alpha, beta, probability, origin: 'observations' };
    }
    if (est.kind === 'beta') {
      const alpha = est.alpha;
      const beta = est.beta;
      const probability = alpha / (alpha + beta);
      return { alpha, beta, probability, origin: 'beta' };
    }
    if (est.kind === 'assumption') {
      const p = est.probability;
      const lower = est.lower;
      const upper = est.upper;
      let alpha, beta;
      if (lower !== undefined && upper !== undefined && upper > lower && p > 0 && p < 1) {
        // Fit pseudo-sample size N via normal approximation: width = 2 * z * sqrt(p(1-p)/N)
        const width = upper - lower;
        const zScore = 1.95996398454; // 95% two-sided normal quantile
        const varTarget = Math.pow(width / (2 * zScore), 2);
        const nEff = Math.max(2, Math.min(10000, (p * (1 - p)) / Math.max(varTarget, 1e-6) - 1));
        alpha = Math.max(0.5, p * nEff);
        beta = Math.max(0.5, (1 - p) * nEff);
      } else {
        const nEff = Math.max(2, defaultPriorWeight);
        alpha = Math.max(0.1, p * nEff);
        beta = Math.max(0.1, (1 - p) * nEff);
      }
      return { alpha, beta, probability: p, lower, upper, origin: 'assumption' };
    }
  }

  // Explicit successProbability without estimate structure
  const rawP = action.successProbability !== undefined ? action.successProbability : 0.5;
  const p = Math.max(0, Math.min(1, rawP));
  const nEff = Math.max(2, defaultPriorWeight);
  const alpha = Math.max(1e-4, p * nEff);
  const beta = Math.max(1e-4, (1 - p) * nEff);
  return { alpha, beta, probability: p, origin: 'point_probability' };
}

// ---------------------------------------------------------------------------
// 3. Expected Utility Formulation
// ---------------------------------------------------------------------------

/**
 * Computes expected utility, conservative utility (at lower credible bound),
 * optimistic utility (at upper credible bound), and payoff variance.
 * 
 * Formula: E[U] = p * B - (1 - p) * L - C
 * Payoff Variance: Var(U) = p * (1 - p) * (B + L)^2
 * 
 * @param {number} p - Mean probability of success in [0, 1]
 * @param {number} benefit - Payoff benefit if action succeeds (B >= 0)
 * @param {number} loss - Penalty loss if action fails (L >= 0)
 * @param {number} cost - Sunk execution cost (C >= 0)
 * @param {number} pLower - Lower bound of probability credible interval
 * @param {number} pUpper - Upper bound of probability credible interval
 * @returns {{
 *   expected: number,
 *   conservative: number,
 *   optimistic: number,
 *   variance: number,
 *   standardDeviation: number
 * }}
 */
export function calculateExpectedUtility(p, benefit, loss, cost, pLower, pUpper) {
  const clampedP = Math.max(0, Math.min(1, p));
  const clampedLower = Math.max(0, Math.min(1, pLower !== undefined ? pLower : clampedP));
  const clampedUpper = Math.max(0, Math.min(1, pUpper !== undefined ? pUpper : clampedP));

  const expected = clampedP * benefit - (1 - clampedP) * loss - cost;
  const conservative = clampedLower * benefit - (1 - clampedLower) * loss - cost;
  const optimistic = clampedUpper * benefit - (1 - clampedUpper) * loss - cost;

  const spread = benefit + loss;
  const variance = clampedP * (1 - clampedP) * spread * spread;
  const standardDeviation = Math.sqrt(variance);

  return {
    expected,
    conservative,
    optimistic,
    variance,
    standardDeviation,
  };
}

// ---------------------------------------------------------------------------
// 4. Coherent Tail Risk Metrics: VaR, CVaR, Max Loss, Risk-Reward
// ---------------------------------------------------------------------------

/**
 * Computes tail risk metrics including Value-at-Risk (VaR), Conditional Value-at-Risk (CVaR / Expected Shortfall),
 * maximum possible loss, and risk-reward ratio.
 * 
 * Theoretical Basis:
 * Artzner et al. (1999) Coherent Measures of Risk; Rockafellar & Uryasev (2000).
 * 
 * Realization Risk (Binary Trial):
 * Loss random variable L in { C - B (success with prob p), C + L (failure with prob 1 - p) }.
 * For confidence level gamma (e.g. 0.95), tail probability tau = 1 - gamma (e.g. 0.05).
 * - If failure probability (1 - p) >= tau: VaR = C + L, CVaR = C + L.
 * - If failure probability (1 - p) < tau: VaR = C - B,
 *   CVaR = ((1 - p) * (C + L) + (tau - (1 - p)) * (C - B)) / tau.
 * 
 * Epistemic Parameter Risk:
 * Under posterior P ~ Beta(alpha, beta), expected loss given P is l(P) = C + L - P * (B + L).
 * VaR_param = C + L - betaQuantile(alpha, beta, 1 - gamma) * (B + L).
 * 
 * @param {number} p - Point probability in [0, 1]
 * @param {number} benefit - Benefit on success (B >= 0)
 * @param {number} loss - Collateral loss on failure (L >= 0)
 * @param {number} cost - Sunk cost (C >= 0)
 * @param {number} alpha - Posterior Beta shape parameter alpha > 0
 * @param {number} beta - Posterior Beta shape parameter beta > 0
 * @param {number} [confidenceLevel=0.95] - Confidence level in (0.5, 0.9999]
 * @param {number} [expectedUtility=0] - Precomputed expected utility
 * @returns {{
 *   var: number,
 *   cvar: number,
 *   var95: number,
 *   cvar95: number,
 *   maximumPossibleLoss: number,
 *   worstCaseLoss: number,
 *   riskRewardRatio: number,
 *   confidenceLevel: number,
 *   tailRiskProbability: number,
 *   posteriorVaR: number,
 *   posteriorCVaR: number
 * }}
 */
export function calculateRiskMetrics(p, benefit, loss, cost, alpha, beta, confidenceLevel = 0.95, expectedUtility = 0) {
  const gamma = Math.max(0.5, Math.min(0.9999, confidenceLevel));
  const tau = 1 - gamma; // Tail probability (e.g. 0.05)
  const failureProb = Math.max(0, Math.min(1, 1 - p));

  const lossSuccess = cost - benefit; // Net loss on success (negative if gain)
  const lossFailure = cost + loss;    // Net loss on failure (always >= 0)
  const maximumPossibleLoss = lossFailure;

  // 1. Realization VaR & CVaR (Outcome level)
  let outcomeVaR;
  let outcomeCVaR;

  if (failureProb >= tau) {
    // 95% quantile is squarely in the failure outcome
    outcomeVaR = lossFailure;
    outcomeCVaR = lossFailure;
  } else {
    // Failure is very unlikely (< 5%), so the 95% quantile is in the success state
    outcomeVaR = lossSuccess;
    // Expected loss in the worst tau tail integrates the entire failure probability
    // and the remaining portion of the success probability
    const successPortion = tau - failureProb;
    outcomeCVaR = (failureProb * lossFailure + successPortion * lossSuccess) / tau;
  }

  // 2. Epistemic Posterior VaR & CVaR (Parameter level)
  const pTau = betaQuantile(alpha, beta, tau);
  const posteriorVaR = cost + loss - pTau * (benefit + loss);

  // Conditional expectation E[P | P <= pTau] via incomplete beta identity:
  // E[P | P <= x] = (alpha / (alpha + beta)) * (I_x(alpha + 1, beta) / I_x(alpha, beta))
  let conditionalTailMeanP = 0;
  try {
    const incBetaAlphaPlus = regularizedIncompleteBeta(alpha + 1, beta, Math.max(1e-12, Math.min(1 - 1e-12, pTau)));
    const incBetaAlpha = regularizedIncompleteBeta(alpha, beta, Math.max(1e-12, Math.min(1 - 1e-12, pTau)));
    if (incBetaAlpha > 1e-15) {
      conditionalTailMeanP = (alpha / (alpha + beta)) * (incBetaAlphaPlus / incBetaAlpha);
    } else {
      conditionalTailMeanP = pTau * 0.5;
    }
  } catch {
    conditionalTailMeanP = pTau * 0.5;
  }
  const posteriorCVaR = cost + loss - conditionalTailMeanP * (benefit + loss);

  // 3. Risk-Reward Ratio: E[U] / maximumPossibleLoss
  let riskRewardRatio;
  if (maximumPossibleLoss <= 1e-12) {
    riskRewardRatio = expectedUtility > 0 ? Infinity : (expectedUtility < 0 ? -Infinity : 0);
  } else {
    riskRewardRatio = expectedUtility / maximumPossibleLoss;
  }

  return {
    var: outcomeVaR,
    cvar: outcomeCVaR,
    var95: Math.max(0, outcomeVaR),
    cvar95: Math.max(0, outcomeCVaR),
    maximumPossibleLoss,
    worstCaseLoss: maximumPossibleLoss,
    riskRewardRatio,
    confidenceLevel: gamma,
    tailRiskProbability: failureProb,
    posteriorVaR,
    posteriorCVaR,
  };
}

// ---------------------------------------------------------------------------
// 5. Information Value Analysis: EVPI & EVSI (Beta Posterior Math)
// ---------------------------------------------------------------------------

/**
 * Computes Expected Value of Perfect Information (EVPI) and Expected Value of Sample Information (EVSI).
 * 
 * Theoretical Basis:
 * Raiffa & Schlaifer (1961); Howard (1966).
 * 
 * 1. Parameter EVPI (Value of clairvoyance on true success rate theta ~ Beta(alpha, beta)):
 *    Break-even probability p* = (L + C) / (B + L).
 *    Payoff(theta) = max(0, theta * (B + L) - (L + C)).
 *    E_theta[max(0, U(theta))] = (B + L) * (alpha / (alpha + beta)) * (1 - I_{p*}(alpha + 1, beta))
 *                                - (L + C) * (1 - I_{p*}(alpha, beta)).
 *    EVPI_param = max(0, E_theta[max(0, U(theta))] - max(0, E[U])).
 * 
 * 2. Outcome EVPI (Value of knowing the immediate binary outcome):
 *    EVPI_outcome = (1 - p) * (L + C) if E[U] > 0 else p * max(0, B - C).
 * 
 * 3. EVSI (Value of observing N more trials):
 *    K ~ BetaBinomial(N, alpha, beta).
 *    Probabilities computed stably via logBeta and logGamma.
 *    For each k in 0..N, posterior mean p_k = (alpha + k) / (alpha + beta + N).
 *    EVSI = max(0, sum_k P(K = k) * max(0, U(k)) - max(0, E[U])).
 * 
 * @param {number} alpha - Posterior shape alpha > 0
 * @param {number} beta - Posterior shape beta > 0
 * @param {number} benefit - Payoff benefit (B >= 0)
 * @param {number} loss - Failure loss (L >= 0)
 * @param {number} cost - Action cost (C >= 0)
 * @param {number} [sampleSizeN=10] - Number of hypothetical observations N
 * @param {number} [expectedUtility=null] - Precalculated utility
 * @returns {{
 *   evpi: number,
 *   evpiOutcome: number,
 *   evsi: number,
 *   sampleSize: number,
 *   criticalSuccessThreshold: number | null,
 *   recommendation: string
 * }}
 */
export function calculateInformationValue(alpha, beta, benefit, loss, cost, sampleSizeN = 10, expectedUtility = null) {
  const pMean = alpha / (alpha + beta);
  const spread = benefit + loss;
  const breakEvenDenom = spread;
  const eU = expectedUtility !== null ? expectedUtility : (pMean * benefit - (1 - pMean) * loss - cost);
  const uZero = Math.max(0, eU);

  // A. Outcome-level EVPI (Immediate clairvoyance)
  let evpiOutcome = 0;
  if (eU > 0) {
    evpiOutcome = (1 - pMean) * (loss + cost);
  } else {
    evpiOutcome = pMean * Math.max(0, benefit - cost);
  }

  // B. Parameter-level EVPI (Posterior clairvoyance on theta)
  let evpiParam = 0;
  if (breakEvenDenom > 1e-12) {
    const pStar = (loss + cost) / breakEvenDenom;
    if (pStar <= 0) {
      evpiParam = 0; // Always profitable across entire distribution
    } else if (pStar >= 1) {
      evpiParam = 0; // Cannot break even even with 100% success rate
    } else {
      const clampedPStar = Math.max(1e-12, Math.min(1 - 1e-12, pStar));
      const iAlphaPlus = regularizedIncompleteBeta(alpha + 1, beta, clampedPStar);
      const iAlpha = regularizedIncompleteBeta(alpha, beta, clampedPStar);
      const expectedUtilityWithClairvoyance =
        spread * (alpha / (alpha + beta)) * (1.0 - iAlphaPlus) -
        (loss + cost) * (1.0 - iAlpha);
      evpiParam = Math.max(0, expectedUtilityWithClairvoyance - uZero);
    }
  }

  // C. EVSI Calculation for N Observations (Beta-Binomial predictive distribution)
  const n = Math.max(1, Math.min(1000, Math.floor(sampleSizeN)));
  let evsi = 0;
  let criticalK = null;

  try {
    const logBetaPrior = logBeta(alpha, beta);
    const logFactN = logGamma(n + 1);

    // Compute log probabilities for each k in 0..N
    const logProbs = new Float64Array(n + 1);
    let maxLogP = -Infinity;

    for (let k = 0; k <= n; k++) {
      const logComb = logFactN - logGamma(k + 1) - logGamma(n - k + 1);
      const logBetaPosterior = logBeta(alpha + k, beta + n - k);
      const lp = logComb + logBetaPosterior - logBetaPrior;
      logProbs[k] = lp;
      if (lp > maxLogP) maxLogP = lp;
    }

    // Exponentiate with maxLogP stabilization and normalize
    let sumP = 0;
    const probs = new Float64Array(n + 1);
    for (let k = 0; k <= n; k++) {
      probs[k] = Math.exp(logProbs[k] - maxLogP);
      sumP += probs[k];
    }
    const invSumP = sumP > 0 ? 1.0 / sumP : 1.0;
    for (let k = 0; k <= n; k++) {
      probs[k] *= invSumP;
    }

    // Expectation of max(0, U(k)) under predictive distribution
    let expectedPayoffWithSample = 0;
    for (let k = 0; k <= n; k++) {
      const posteriorMeanP = (alpha + k) / (alpha + beta + n);
      const uK = posteriorMeanP * benefit - (1 - posteriorMeanP) * loss - cost;
      if (uK > 0) {
        if (criticalK === null) {
          criticalK = k;
        }
        expectedPayoffWithSample += probs[k] * uK;
      }
    }

    evsi = Math.max(0, expectedPayoffWithSample - uZero);
  } catch (err) {
    logger.warn('Error during EVSI computation, falling back to approximation', { message: err.message });
    evsi = 0;
  }

  // Recommendation on whether information gathering is mathematically justified
  let recommendation = 'SUFFICIENT_INFORMATION';
  if (evsi > 0.05 * Math.max(1, Math.abs(eU)) || evpiParam > 0.15 * Math.max(1, Math.abs(eU))) {
    recommendation = 'GATHER_MORE_DATA';
  }

  return {
    evpi: evpiParam,
    evpiOutcome,
    evsi,
    sampleSize: n,
    criticalSuccessThreshold: criticalK,
    recommendation,
  };
}

// ---------------------------------------------------------------------------
// 6. Uncertainty Quantification: Entropy, Credible Interval, CV
// ---------------------------------------------------------------------------

/**
 * Computes Shannon entropy of the probability estimate (in bits) with strict epsilon guards.
 * Formula: H(p) = -p * log2(p) - (1 - p) * log2(1 - p)
 * 
 * @param {number} p - Probability in [0, 1]
 * @param {number} [eps=1e-15] - Numerical epsilon guard
 * @returns {number} Shannon entropy in bits in [0, 1]
 */
export function calculateShannonEntropy(p, eps = 1e-15) {
  if (p <= 0 || p >= 1) return 0.0;
  const clamped = Math.max(eps, Math.min(1.0 - eps, p));
  return -clamped * Math.log2(clamped) - (1.0 - clamped) * Math.log2(1.0 - clamped);
}

/**
 * Quantifies Bayesian posterior uncertainty including Shannon entropy (bits),
 * 95% credible interval width, and coefficient of variation.
 * 
 * Beta Distribution Variance: Var(P) = (alpha * beta) / ((alpha + beta)^2 * (alpha + beta + 1))
 * Coefficient of Variation: CV = sigma / mu = sqrt(beta / (alpha * (alpha + beta + 1)))
 * 
 * @param {number} p - Mean probability
 * @param {number} alpha - Posterior Beta alpha > 0
 * @param {number} beta - Posterior Beta beta > 0
 * @param {number} [confidenceLevel=0.95] - Credible level (default 0.95)
 * @param {number} [lowerOverride] - User provided lower bound override
 * @param {number} [upperOverride] - User provided upper bound override
 * @returns {{
 *   entropyBits: number,
 *   credibleInterval: [number, number],
 *   credibleIntervalWidth: number,
 *   coefficientOfVariation: number,
 *   posteriorAlpha: number,
 *   posteriorBeta: number,
 *   effectiveSampleSize: number
 * }}
 */
export function calculateUncertainty(p, alpha, beta, confidenceLevel = 0.95, lowerOverride = undefined, upperOverride = undefined) {
  const entropyBits = calculateShannonEntropy(p);

  const gamma = Math.max(0.5, Math.min(0.9999, confidenceLevel));
  const halfAlpha = (1 - gamma) * 0.5;

  let lower = lowerOverride;
  let upper = upperOverride;

  if (lower === undefined || upper === undefined) {
    try {
      lower = betaQuantile(alpha, beta, halfAlpha);
      upper = betaQuantile(alpha, beta, 1.0 - halfAlpha);
    } catch {
      lower = Math.max(0, p - 0.1);
      upper = Math.min(1, p + 0.1);
    }
  }

  lower = Math.max(0, Math.min(1, lower));
  upper = Math.max(0, Math.min(1, upper));
  if (lower > upper) {
    const tmp = lower;
    lower = upper;
    upper = tmp;
  }

  const credibleIntervalWidth = upper - lower;

  // Coefficient of Variation: CV = sigma / mu
  let coefficientOfVariation = 0;
  if (alpha > 0 && beta > 0) {
    const denom = alpha * (alpha + beta + 1);
    coefficientOfVariation = Math.sqrt(beta / denom);
  }

  return {
    entropyBits,
    credibleInterval: [lower, upper],
    credibleIntervalWidth,
    coefficientOfVariation,
    posteriorAlpha: alpha,
    posteriorBeta: beta,
    effectiveSampleSize: alpha + beta,
  };
}

// ---------------------------------------------------------------------------
// 7. Sensitivity Analysis: Partial Derivatives, Break-Even, Elasticity
// ---------------------------------------------------------------------------

/**
 * Performs analytical sensitivity analysis of utility w.r.t. probability, benefit, loss, and cost.
 * 
 * Utility Function: U(p, B, L, C) = p * B - (1 - p) * L - C = p * (B + L) - (L + C)
 * Partial Derivatives:
 *   dU/dp = B + L
 *   dU/dB = p
 *   dU/dL = -(1 - p) = p - 1
 *   dU/dC = -1
 * 
 * Break-Even Probability:
 *   U = 0 => p* = (L + C) / (B + L)
 * 
 * Elasticity (Normalized Sensitivity):
 *   epsilon_x = (dU / dx) * (x / U) = % change in U per 1% change in x
 * 
 * @param {number} p - Probability in [0, 1]
 * @param {number} benefit - Benefit B >= 0
 * @param {number} loss - Loss L >= 0
 * @param {number} cost - Cost C >= 0
 * @param {number} expectedUtility - Precomputed utility E[U]
 * @returns {{
 *   partialDerivatives: {
 *     dUtility_dProbability: number,
 *     dUtility_dBenefit: number,
 *     dUtility_dLoss: number,
 *     dUtility_dCost: number
 *   },
 *   breakEvenProbability: number | null,
 *   isBreakEvenAchievable: boolean,
 *   safetyMargin: number,
 *   elasticity: {
 *     probability: number | null,
 *     benefit: number | null,
 *     loss: number | null,
 *     cost: number | null,
 *     isSingular: boolean
 *   }
 * }}
 */
export function calculateSensitivity(p, benefit, loss, cost, expectedUtility) {
  const dU_dp = benefit + loss;
  const dU_dB = p;
  const dU_dL = p - 1.0;
  const dU_dC = -1.0;

  // Break-even probability
  const denom = benefit + loss;
  let breakEvenProbability = null;
  let isBreakEvenAchievable = false;

  if (denom > 1e-12) {
    breakEvenProbability = (loss + cost) / denom;
    isBreakEvenAchievable = breakEvenProbability >= 0 && breakEvenProbability <= 1.0;
  } else {
    // Zero benefit and zero loss
    if (cost === 0) {
      breakEvenProbability = 0;
      isBreakEvenAchievable = true;
    } else {
      breakEvenProbability = null;
      isBreakEvenAchievable = false;
    }
  }

  const safetyMargin = breakEvenProbability !== null ? p - breakEvenProbability : -Infinity;

  // Elasticity of utility w.r.t parameters: epsilon_x = (dU/dx) * (x / U)
  const isSingular = Math.abs(expectedUtility) < 1e-12;
  const elasticity = {
    probability: isSingular ? null : (dU_dp * p) / expectedUtility,
    benefit: isSingular ? null : (dU_dB * benefit) / expectedUtility,
    loss: isSingular ? null : (dU_dL * loss) / expectedUtility,
    cost: isSingular ? null : (dU_dC * cost) / expectedUtility,
    isSingular,
  };

  return {
    partialDerivatives: {
      dUtility_dProbability: dU_dp,
      dUtility_dBenefit: dU_dB,
      dUtility_dLoss: dU_dL,
      dUtility_dCost: dU_dC,
    },
    breakEvenProbability,
    isBreakEvenAchievable,
    safetyMargin,
    elasticity,
  };
}

// ---------------------------------------------------------------------------
// 8. Kelly Criterion & Position Sizing
// ---------------------------------------------------------------------------

/**
 * Computes optimal capital allocation fraction using the Kelly Criterion and position sizes.
 * 
 * Formula: f* = (p * B - (1 - p) * L) / B
 * References: Kelly (1956) "A New Interpretation of Information Rate".
 * 
 * @param {number} p - Mean success probability in [0, 1]
 * @param {number} benefit - Success benefit B > 0
 * @param {number} loss - Failure loss L >= 0
 * @param {number} [budget] - Available capital or resource budget
 * @param {number} [pLower] - Conservative probability lower bound
 * @param {number} [cost=0] - Proposed action cost
 * @returns {{
 *   rawFraction: number,
 *   optimalFraction: number,
 *   halfKellyFraction: number,
 *   quarterKellyFraction: number,
 *   conservativeFraction: number,
 *   adjustedPositionSize: number | null,
 *   halfKellyPositionSize: number | null,
 *   conservativePositionSize: number | null,
 *   isKellyCompliant: boolean
 * }}
 */
export function calculateKellyCriterion(p, benefit, loss, budget = undefined, pLower = undefined, cost = 0) {
  if (benefit <= 1e-12) {
    return {
      rawFraction: 0,
      optimalFraction: 0,
      halfKellyFraction: 0,
      quarterKellyFraction: 0,
      conservativeFraction: 0,
      adjustedPositionSize: budget !== undefined ? 0 : null,
      halfKellyPositionSize: budget !== undefined ? 0 : null,
      conservativePositionSize: budget !== undefined ? 0 : null,
      isKellyCompliant: cost <= 0,
    };
  }

  const rawFraction = (p * benefit - (1 - p) * loss) / benefit;
  const optimalFraction = Math.max(0, Math.min(1.0, rawFraction));
  const halfKellyFraction = 0.5 * optimalFraction;
  const quarterKellyFraction = 0.25 * optimalFraction;

  let conservativeFraction = 0;
  if (pLower !== undefined) {
    const rawConservative = (pLower * benefit - (1 - pLower) * loss) / benefit;
    conservativeFraction = Math.max(0, Math.min(1.0, rawConservative));
  } else {
    conservativeFraction = halfKellyFraction;
  }

  let adjustedPositionSize = null;
  let halfKellyPositionSize = null;
  let conservativePositionSize = null;
  let isKellyCompliant = true;

  if (budget !== undefined && budget !== null && budget > 0) {
    adjustedPositionSize = optimalFraction * budget;
    halfKellyPositionSize = halfKellyFraction * budget;
    conservativePositionSize = conservativeFraction * budget;
    isKellyCompliant = cost <= adjustedPositionSize;
  }

  return {
    rawFraction,
    optimalFraction,
    halfKellyFraction,
    quarterKellyFraction,
    conservativeFraction,
    adjustedPositionSize,
    halfKellyPositionSize,
    conservativePositionSize,
    isKellyCompliant,
  };
}

// ---------------------------------------------------------------------------
// 9. Holistic Pre-Action Decision Recommendation & Scoring
// ---------------------------------------------------------------------------

/**
 * Synthesizes all mathematical metrics into a comprehensive pre-action decision recommendation,
 * compliance status, risk rating, and normalized score in [0, 100].
 * 
 * @param {Object} params
 * @returns {{
 *   recommendation: 'EXECUTE' | 'EXECUTE_WITH_CAUTION' | 'GATHER_INFORMATION' | 'REJECT_CONSTRAINT_VIOLATION' | 'ABSTAIN',
 *   approved: boolean,
 *   score: number,
 *   reasons: string[],
 *   warnings: string[]
 * }}
 */
function synthesizeDecision({
  cost,
  budget,
  maxLoss,
  expectedUtility,
  conservativeUtility,
  maximumPossibleLoss,
  entropyBits,
  evsi,
  evpi,
  safetyMargin,
  kellyFraction,
  requireConservativePositive,
}) {
  const reasons = [];
  const warnings = [];

  // 1. Budget and maximum loss constraint checks
  if (budget !== undefined && cost > budget) {
    reasons.push(`Action cost (${cost}) exceeds available budget (${budget}).`);
    return {
      recommendation: 'REJECT_CONSTRAINT_VIOLATION',
      approved: false,
      score: 0,
      reasons,
      warnings,
    };
  }

  if (maxLoss !== undefined && maximumPossibleLoss > maxLoss) {
    reasons.push(`Worst-case maximum loss (${maximumPossibleLoss}) exceeds allowed threshold (${maxLoss}).`);
    return {
      recommendation: 'REJECT_CONSTRAINT_VIOLATION',
      approved: false,
      score: 0,
      reasons,
      warnings,
    };
  }

  // 2. Expected utility check
  if (expectedUtility <= 0) {
    reasons.push(`Expected utility is non-positive (${expectedUtility.toFixed(4)} <= 0).`);
    return {
      recommendation: 'ABSTAIN',
      approved: false,
      score: Math.max(0, 20 + safetyMargin * 20),
      reasons,
      warnings,
    };
  }

  // 3. Information gathering recommendation
  const informationYieldsAdvantage = (evsi > 0.1 * expectedUtility || evpi > 0.25 * expectedUtility) && entropyBits > 0.7;
  if (informationYieldsAdvantage && conservativeUtility <= 0) {
    reasons.push(`High epistemic uncertainty (entropy: ${entropyBits.toFixed(3)} bits) and high value of sample information (EVSI: ${evsi.toFixed(4)}).`);
    warnings.push('Information gathering prior to execution has strictly positive expected net gain.');
    return {
      recommendation: 'GATHER_INFORMATION',
      approved: false,
      score: 45,
      reasons,
      warnings,
    };
  }

  // 4. Execution check
  if (conservativeUtility > 0) {
    reasons.push(`Positive expected utility (${expectedUtility.toFixed(4)}) and robust conservative utility lower-bound (${conservativeUtility.toFixed(4)} > 0).`);
    if (kellyFraction < 0.1) {
      warnings.push(`Kelly capital fraction is low (${(kellyFraction * 100).toFixed(1)}%). Consider fractional execution.`);
    }

    // Normalized score calculation in [50, 100]
    const marginComponent = Math.min(25, Math.max(0, safetyMargin * 50));
    const kellyComponent = Math.min(15, kellyFraction * 15);
    const entropyBonus = (1 - entropyBits) * 10;
    const score = Math.round(50 + marginComponent + kellyComponent + entropyBonus);

    return {
      recommendation: 'EXECUTE',
      approved: true,
      score: Math.min(100, Math.max(50, score)),
      reasons,
      warnings,
    };
  }

  // Conservative utility is non-positive, but expected utility is positive
  if (requireConservativePositive) {
    reasons.push(`Conservative utility is non-positive (${conservativeUtility.toFixed(4)} <= 0) and strict conservatism is mandated.`);
    return {
      recommendation: 'ABSTAIN',
      approved: false,
      score: 40,
      reasons,
      warnings,
    };
  }

  reasons.push(`Positive expected utility (${expectedUtility.toFixed(4)}), but conservative utility is vulnerable to estimation error (${conservativeUtility.toFixed(4)} <= 0).`);
  warnings.push('Execution permitted under risk tolerance, but action is fragile at lower credible boundary.');

  const score = Math.round(50 + Math.max(0, safetyMargin * 30));
  return {
    recommendation: 'EXECUTE_WITH_CAUTION',
    approved: true,
    score: Math.min(80, Math.max(45, score)),
    reasons,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 10. ActionEvaluator Class
// ---------------------------------------------------------------------------

/**
 * Pre-Action Mathematical Evaluator for the AI Agent Kernel.
 * Evaluates, validates, and rigorously scores proposed actions against Bayesian decision theory.
 */
export class ActionEvaluator {
  /**
   * Initializes the ActionEvaluator with optional default configuration.
   * 
   * @param {Object} [config]
   * @param {number} [config.defaultConfidenceLevel=0.95]
   * @param {number} [config.defaultSampleSizeEVSI=10]
   * @param {number} [config.budget]
   * @param {number} [config.maxLoss]
   * @param {number} [config.defaultPriorWeight=10]
   * @param {boolean} [config.requireConservativePositive=false]
   */
  constructor(config = {}) {
    const parsed = EvaluatorConfigSchema.parse(config);
    this.config = parsed;
    logger.debug('ActionEvaluator initialized', { config: this.config });
  }

  /**
   * Evaluates a proposed action returning a comprehensive mathematical evaluation result.
   * 
   * @param {Object} rawAction - Proposed action specification
   * @param {Object} [options] - Dynamic evaluation overrides
   * @returns {EvaluationResult} Comprehensive evaluation object
   */
  evaluate(rawAction, options = {}) {
    const normalizedInput = normalizeActionInput(rawAction);
    const action = EvaluationSchema.parse(normalizedInput);

    const confidenceLevel = action.confidenceLevel ?? options.confidenceLevel ?? this.config.defaultConfidenceLevel;
    const sampleSizeEVSI = action.sampleSizeEVSI ?? options.sampleSizeEVSI ?? this.config.defaultSampleSizeEVSI;
    const budget = action.budget ?? options.budget ?? this.config.budget;
    const maxLoss = action.maxLoss ?? options.maxLoss ?? this.config.maxLoss;
    const defaultPriorWeight = options.defaultPriorWeight ?? this.config.defaultPriorWeight;
    const requireConservativePositive = options.requireConservativePositive ?? this.config.requireConservativePositive;

    // 1. Beta Distribution Parameters
    const { alpha, beta, probability: p, lower: explicitLower, upper: explicitUpper, origin } =
      extractBetaParameters(action, defaultPriorWeight);

    // 2. Uncertainty Quantification
    const uncertainty = calculateUncertainty(p, alpha, beta, confidenceLevel, explicitLower, explicitUpper);
    const [pLower, pUpper] = uncertainty.credibleInterval;

    // 3. Expected Utility
    const expectedUtility = calculateExpectedUtility(
      p,
      action.successBenefit,
      action.failureLoss,
      action.cost,
      pLower,
      pUpper
    );

    // 4. Tail Risk Metrics
    const riskMetrics = calculateRiskMetrics(
      p,
      action.successBenefit,
      action.failureLoss,
      action.cost,
      alpha,
      beta,
      confidenceLevel,
      expectedUtility.expected
    );

    // 5. Information Value (EVPI / EVSI)
    const informationValue = calculateInformationValue(
      alpha,
      beta,
      action.successBenefit,
      action.failureLoss,
      action.cost,
      sampleSizeEVSI,
      expectedUtility.expected
    );

    // 6. Sensitivity Analysis
    const sensitivity = calculateSensitivity(
      p,
      action.successBenefit,
      action.failureLoss,
      action.cost,
      expectedUtility.expected
    );

    // 7. Kelly Criterion
    const kelly = calculateKellyCriterion(
      p,
      action.successBenefit,
      action.failureLoss,
      budget,
      pLower,
      action.cost
    );

    // 8. Holistic Decision Recommendation
    const decision = synthesizeDecision({
      cost: action.cost,
      budget,
      maxLoss,
      expectedUtility: expectedUtility.expected,
      conservativeUtility: expectedUtility.conservative,
      maximumPossibleLoss: riskMetrics.maximumPossibleLoss,
      entropyBits: uncertainty.entropyBits,
      evsi: informationValue.evsi,
      evpi: informationValue.evpi,
      safetyMargin: sensitivity.safetyMargin,
      kellyFraction: kelly.optimalFraction,
      requireConservativePositive,
    });

    const result = {
      action: {
        name: action.name,
        type: action.type,
        cost: action.cost,
        successProbability: p,
        successBenefit: action.successBenefit,
        failureLoss: action.failureLoss,
        parameters: action.parameters,
        origin,
      },
      expectedUtility,
      riskMetrics,
      informationValue,
      uncertainty,
      sensitivity,
      kelly,
      decision,
      timestamp: Date.now(),
    };

    logger.debug('Action evaluated', {
      actionName: action.name,
      recommendation: decision.recommendation,
      score: decision.score,
      expectedUtility: expectedUtility.expected,
    });

    return result;
  }

  /**
   * Evaluates a batch of actions, ranking them by optimal conservative and expected utility.
   * 
   * @param {Array<Object>} actions - Array of action specifications
   * @param {Object} [options] - Dynamic evaluation options
   * @returns {Array<EvaluationResult>} Array of evaluation results sorted by conservative utility descending
   */
  batchEvaluate(actions, options = {}) {
    if (!Array.isArray(actions)) {
      throw new TypeError('batchEvaluate requires an array of actions.');
    }
    const results = actions.map((act) => this.evaluate(act, options));
    results.sort((a, b) => {
      // Primary sort: conservative utility descending
      const diffConservative = b.expectedUtility.conservative - a.expectedUtility.conservative;
      if (Math.abs(diffConservative) > 1e-9) return diffConservative;
      // Secondary sort: expected utility descending
      return b.expectedUtility.expected - a.expectedUtility.expected;
    });
    return results;
  }

  /**
   * Compares two actions mathematically, calculating relative advantages across all dimensions.
   * 
   * @param {Object} actionA - First action
   * @param {Object} actionB - Second action
   * @param {Object} [options] - Dynamic evaluation options
   * @returns {Object} Comprehensive comparative report
   */
  compare(actionA, actionB, options = {}) {
    const evalA = this.evaluate(actionA, options);
    const evalB = this.evaluate(actionB, options);

    const utilityDelta = evalA.expectedUtility.expected - evalB.expectedUtility.expected;
    const conservativeDelta = evalA.expectedUtility.conservative - evalB.expectedUtility.conservative;
    const riskDelta = evalA.riskMetrics.maximumPossibleLoss - evalB.riskMetrics.maximumPossibleLoss;
    const evsiDelta = evalA.informationValue.evsi - evalB.informationValue.evsi;

    let preferred = null;
    if (conservativeDelta > 0 && utilityDelta >= 0) {
      preferred = evalA.action.name;
    } else if (conservativeDelta < 0 && utilityDelta <= 0) {
      preferred = evalB.action.name;
    } else if (evalA.decision.score !== evalB.decision.score) {
      preferred = evalA.decision.score > evalB.decision.score ? evalA.action.name : evalB.action.name;
    } else {
      preferred = 'TIE';
    }

    return {
      actionA: evalA,
      actionB: evalB,
      deltas: {
        expectedUtility: utilityDelta,
        conservativeUtility: conservativeDelta,
        maxLoss: riskDelta,
        evsi: evsiDelta,
      },
      preferred,
    };
  }

  /**
   * Adapts evaluated actions to the format required by assessDecision from ./decision.js
   * and runs formal multi-action assessment under budgetary constraints.
   * 
   * @param {string} question - Decision question
   * @param {string} unit - Currency / utility unit (e.g. 'USD', 'TOKENS')
   * @param {number} budget - Total budget
   * @param {number} maxLoss - Maximum permissible loss
   * @param {Array<Object>} actions - Proposed actions
   * @returns {Object} assessDecision output from ./decision.js
   */
  assessDecisionContext(question, unit, budget, maxLoss, actions) {
    const decisionActions = actions.map((a) => {
      const norm = normalizeActionInput(a);
      return {
        name: norm.name,
        cost: norm.cost,
        benefitIfSuccess: norm.successBenefit,
        lossIfFailure: norm.failureLoss,
        estimate: norm.estimate ?? {
          kind: 'assumption',
          probability: norm.successProbability ?? 0.5,
          lower: Math.max(0, (norm.successProbability ?? 0.5) - 0.1),
          upper: Math.min(1, (norm.successProbability ?? 0.5) + 0.1),
          rationale: 'Derived from action point estimate',
        },
      };
    });

    return assessDecision({
      question,
      unit,
      budget,
      maxLoss,
      actions: decisionActions,
    });
  }

  /**
   * Helper to convert an EvaluationResult into a PreEvaluation payload
   * directly compatible with the ActionLedger PreEvaluationSchema.
   * 
   * @param {EvaluationResult} evaluationResult - Result from evaluate()
   * @returns {Object} PreEvaluation compliant object
   */
  static toPreEvaluation(evaluationResult) {
    return {
      expectedUtility: evaluationResult.expectedUtility.expected,
      conservativeUtility: evaluationResult.expectedUtility.conservative,
      risk: {
        var95: evaluationResult.riskMetrics.var95,
        cvar95: evaluationResult.riskMetrics.cvar95,
        maxLoss: evaluationResult.riskMetrics.maximumPossibleLoss,
      },
      confidence: evaluationResult.action.successProbability,
      entropy: evaluationResult.uncertainty.entropyBits,
      kellyFraction: evaluationResult.kelly.optimalFraction,
    };
  }
}

// ---------------------------------------------------------------------------
// 11. Standalone evaluate Function
// ---------------------------------------------------------------------------

/**
 * Standalone evaluation function that initializes a transient ActionEvaluator instance.
 * 
 * @param {Object} action - Action specification
 * @param {Object} [options] - Dynamic evaluation options
 * @returns {EvaluationResult} Comprehensive evaluation object
 */
export function evaluate(action, options = {}) {
  const evaluator = new ActionEvaluator(options);
  return evaluator.evaluate(action, options);
}

// Default export
export default {
  ActionEvaluator,
  EvaluationSchema,
  EvaluatorConfigSchema,
  EstimateSchema,
  evaluate,
  calculateExpectedUtility,
  calculateRiskMetrics,
  calculateInformationValue,
  calculateShannonEntropy,
  calculateUncertainty,
  calculateSensitivity,
  calculateKellyCriterion,
  extractBetaParameters,
};
