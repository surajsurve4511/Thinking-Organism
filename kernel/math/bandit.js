/**
 * Thinking Organism 2.0 — Mathematical Substrate: Bayesian Multi-Armed Bandit
 * 
 * Neuroscience Metaphor:
 * Modeled after the dopaminergic and noradrenergic neuromodulatory circuits of the
 * basal ganglia and locus coeruleus (Aston-Jones & Cohen, 2005; Schultz et al., 1997).
 * The striatum and ventral tegmental area continuously update action-value distributions
 * based on observed reward prediction errors. Tonic noradrenaline regulates the balance
 * between exploitation of known high-yield behavioral policies (striatal habits) and
 * exploration of uncertain alternative strategies (cortical-hippocampal divergence).
 * 
 * Research Basis:
 * - Thompson Sampling: Posterior sampling for multi-armed bandits (Thompson, 1933; Agrawal & Goyal, 2012).
 * - Bayes-UCB: Bayesian upper confidence bounds using posterior quantiles (Kaufmann, Cappé, & Garivier, 2012).
 * - Marsaglia-Tsang Gamma Variable Generation: Fast and exact gamma/beta pseudo-random generation (Marsaglia & Tsang, 2000).
 * - Pareto Dominance & Multi-Objective Scalarization: Non-dominated frontier filtering across accuracy, cost, and latency (Deb et al., 2002; Miettinen, 1999).
 */

import { z } from 'zod';
import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('MATH:BANDIT');

// ---------------------------------------------------------------------------
// 1. Numerical & Statistical Fundamentals (Lanczos, Incomplete Beta, Marsaglia)
// ---------------------------------------------------------------------------

/**
 * Lanczos approximation for log-gamma ln(Gamma(z)) with g=7, n=9.
 * High precision approximation valid for Re(z) > 0 with error < 1e-14.
 * 
 * @param {number} z - Real argument (z > 0)
 * @returns {number} Natural log of Gamma(z)
 */
export function logGamma(z) {
  if (z <= 0) {
    throw new RangeError(`logGamma requires z > 0, received ${z}`);
  }

  // Reflection formula for small z
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }

  const p = [
    0.99999999999980993,
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.138571095857209,
    9.9843695780195716e-6,
    1.5056327351493116e-7
  ];

  const g = 7;
  const x = z - 1;
  let a = p[0];
  for (let i = 1; i < p.length; i++) {
    a += p[i] / (x + i);
  }

  const t = x + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

/**
 * Logarithm of the Beta function ln(B(a, b)) = ln(Gamma(a)) + ln(Gamma(b)) - ln(Gamma(a + b)).
 * 
 * @param {number} a - Shape parameter a > 0
 * @param {number} b - Shape parameter b > 0
 * @returns {number}
 */
export function logBeta(a, b) {
  return logGamma(a) + logGamma(b) - logGamma(a + b);
}

/**
 * Evaluates the continued fraction for the regularized incomplete beta function
 * using modified Lentz's method.
 * 
 * @param {number} a - Shape parameter a > 0
 * @param {number} b - Shape parameter b > 0
 * @param {number} x - Evaluation point in (0, 1)
 * @param {number} [maxIter=200]
 * @param {number} [eps=1e-15]
 * @returns {number}
 */
function betacf(a, b, x, maxIter = 200, eps = 1e-15) {
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1.0;
  let d = 1.0 - (qab * x) / qap;

  if (Math.abs(d) < 1e-30) d = 1e-30;
  d = 1.0 / d;
  let h = d;

  for (let m = 1; m <= maxIter; m++) {
    const m2 = 2 * m;
    // Even step
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1.0 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1.0 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1.0 / d;
    h *= d * c;

    // Odd step
    aa = -((a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1.0 + aa * d;
    if (Math.abs(d) < 1e-30) d = 1e-30;
    c = 1.0 + aa / c;
    if (Math.abs(c) < 1e-30) c = 1e-30;
    d = 1.0 / d;
    const del = d * c;
    h *= del;

    if (Math.abs(del - 1.0) < eps) break;
  }

  return h;
}

/**
 * Regularized Incomplete Beta function I_x(a, b).
 * Satisfies I_0(a, b) = 0 and I_1(a, b) = 1.
 * 
 * @param {number} a - Shape parameter a > 0
 * @param {number} b - Shape parameter b > 0
 * @param {number} x - Value between 0 and 1
 * @returns {number} Cumulative probability P(X <= x) for X ~ Beta(a, b)
 */
export function regularizedIncompleteBeta(a, b, x) {
  if (x <= 0) return 0.0;
  if (x >= 1) return 1.0;

  // Use symmetry relation if x > (a + 1) / (a + b + 2)
  if (x > (a + 1.0) / (a + b + 2.0)) {
    return 1.0 - regularizedIncompleteBeta(b, a, 1.0 - x);
  }

  const factor = Math.exp(a * Math.log(x) + b * Math.log(1.0 - x) - logBeta(a, b)) / a;
  return factor * betacf(a, b, x);
}

/**
 * Probability Density Function (PDF) of the Beta(a, b) distribution at x.
 * 
 * @param {number} a - Shape parameter a > 0
 * @param {number} b - Shape parameter b > 0
 * @param {number} x - Point in [0, 1]
 * @returns {number} Density value
 */
export function betaPdf(a, b, x) {
  if (x < 0 || x > 1) return 0.0;
  if (x === 0) return a < 1 ? Infinity : (a === 1 ? b : 0);
  if (x === 1) return b < 1 ? Infinity : (b === 1 ? a : 0);

  const logDensity = (a - 1) * Math.log(x) + (b - 1) * Math.log(1 - x) - logBeta(a, b);
  return Math.exp(logDensity);
}

/**
 * Inverse standard normal CDF (quantile function Phi^-1(p)) via rational approximation (Acklam / Beasley).
 * 
 * @param {number} p - Probability in (0, 1)
 * @returns {number} Quantile z such that Phi(z) = p
 */
function standardNormalQuantile(p) {
  if (p <= 0 || p >= 1) {
    throw new RangeError(`p must be strictly between 0 and 1, got ${p}`);
  }

  // Rational approximation coefficients
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.383577518672690e2, -3.066479806614716e1, 2.506628277459239e0];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838e0, -2.549732539343734e0, 4.374664141464968e0, 2.938163982698783e0];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996e0, 3.754408661907416e0];

  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  let q;
  if (p < pLow) {
    q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
           ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else if (p <= pHigh) {
    q = p - 0.5;
    const r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
           (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  } else {
    q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
            ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
}

/**
 * Beta distribution quantile approximation (Inverse CDF) using Newton-Raphson
 * refinement with Carter-Peizer / normal initialization.
 * 
 * Computes x in (0, 1) such that I_x(a, b) = p.
 * 
 * @param {number} a - Shape parameter a > 0
 * @param {number} b - Shape parameter b > 0
 * @param {number} p - Desired quantile level in (0, 1)
 * @param {number} [tolerance=1e-8] - Convergence threshold
 * @param {number} [maxIter=50] - Maximum Newton iterations
 * @returns {number} Quantile value x in (0, 1)
 */
export function betaQuantile(a, b, p, tolerance = 1e-8, maxIter = 50) {
  if (p <= 0.0) return 0.0;
  if (p >= 1.0) return 1.0;
  if (a <= 0 || b <= 0) {
    throw new RangeError(`Shape parameters a and b must be positive. Received a=${a}, b=${b}`);
  }

  // Handle analytical cases
  if (a === 1 && b === 1) return p;
  if (a === 1) return 1.0 - Math.pow(1.0 - p, 1.0 / b);
  if (b === 1) return Math.pow(p, 1.0 / a);

  // Mean and standard deviation for initial guess
  const mean = a / (a + b);
  const variance = (a * b) / ((a + b) * (a + b) * (a + b + 1));
  const sd = Math.sqrt(variance);

  // Normal quantile initial estimate
  const zNorm = standardNormalQuantile(p);
  let x = mean + zNorm * sd;

  // Clamp within safe interior of [0, 1]
  if (x <= 0.0001 || x >= 0.9999) {
    x = Math.max(1e-4, Math.min(1.0 - 1e-4, mean));
  }

  // Bracket bounds [low, high]
  let low = 0.0;
  let high = 1.0;

  for (let iter = 0; iter < maxIter; iter++) {
    const cdf = regularizedIncompleteBeta(a, b, x);
    const diff = cdf - p;

    if (Math.abs(diff) < tolerance) {
      return x;
    }

    if (diff < 0) {
      low = Math.max(low, x);
    } else {
      high = Math.min(high, x);
    }

    const pdf = betaPdf(a, b, x);

    // Newton step: x_new = x - diff / pdf
    let step = 0;
    if (pdf > 1e-18) {
      step = diff / pdf;
    }

    let xNew = x - step;

    // If Newton step jumps outside the current bracket, fallback to bisection
    if (xNew <= low || xNew >= high || isNaN(xNew)) {
      xNew = 0.5 * (low + high);
    }

    if (Math.abs(xNew - x) < tolerance) {
      return xNew;
    }

    x = xNew;
  }

  return x;
}

// ---------------------------------------------------------------------------
// 2. Random Variate Generation (Marsaglia-Tsang Gamma & Beta Sampler)
// ---------------------------------------------------------------------------

/**
 * Standard Normal N(0, 1) variate generator using Box-Muller transform.
 * 
 * @returns {number} Standard normal deviate
 */
export function sampleStandardNormal() {
  let u1 = 0;
  let u2 = 0;
  while (u1 === 0) u1 = Math.random();
  while (u2 === 0) u2 = Math.random();
  return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
}

/**
 * Marsaglia & Tsang (2000) Gamma random variate generator.
 * Produces X ~ Gamma(shape, scale = 1.0) for any shape > 0.
 * 
 * @param {number} shape - Shape parameter k > 0
 * @param {number} [scale=1.0] - Scale parameter theta > 0
 * @returns {number} Gamma-distributed random variable
 */
export function sampleGamma(shape, scale = 1.0) {
  if (shape <= 0 || scale <= 0) {
    throw new RangeError(`Shape and scale must be positive, got shape=${shape}, scale=${scale}`);
  }

  // For shape < 1, use the boost transformation: Gamma(shape + 1) * U^(1 / shape)
  if (shape < 1.0) {
    const u = Math.random();
    return sampleGamma(shape + 1.0, scale) * Math.pow(u, 1.0 / shape);
  }

  // Marsaglia-Tsang method for shape >= 1.0
  const d = shape - 1.0 / 3.0;
  const c = 1.0 / Math.sqrt(9.0 * d);

  while (true) {
    const z = sampleStandardNormal();
    const v = Math.pow(1.0 + c * z, 3);

    if (v <= 0) continue;

    const u = Math.random();

    // Fast acceptance squeeze test
    if (u < 1.0 - 0.0331 * Math.pow(z, 4)) {
      return d * v * scale;
    }

    // Exact log acceptance test
    if (Math.log(u) < 0.5 * z * z + d * (1.0 - v + Math.log(v))) {
      return d * v * scale;
    }
  }
}

/**
 * Beta(alpha, beta) random variate generator via Marsaglia-Tsang Gamma ratios.
 * Property: If X ~ Gamma(alpha, 1) and Y ~ Gamma(beta, 1), then X / (X + Y) ~ Beta(alpha, beta).
 * 
 * @param {number} alpha - Alpha shape parameter > 0
 * @param {number} beta - Beta shape parameter > 0
 * @returns {number} Sample in (0, 1)
 */
export function sampleBeta(alpha, beta) {
  if (alpha <= 0 || beta <= 0) {
    throw new RangeError(`Alpha and Beta must be strictly positive. Got alpha=${alpha}, beta=${beta}`);
  }

  const x = sampleGamma(alpha, 1.0);
  const y = sampleGamma(beta, 1.0);
  const sum = x + y;

  if (sum === 0) return 0.5;
  const sample = x / sum;
  return Math.min(1.0 - 1e-12, Math.max(1e-12, sample));
}

// ---------------------------------------------------------------------------
// 3. Bayesian Multi-Armed Bandit Implementation
// ---------------------------------------------------------------------------

/**
 * Zod schema for arm definition and telemetry validation
 */
export const ArmTelemetrySchema = z.object({
  latencyMs: z.number().nonnegative().optional(),
  cost: z.number().nonnegative().optional(),
  accuracy: z.number().min(0).max(1).optional(),
  tokenCount: z.number().nonnegative().optional(),
  taskType: z.string().optional(),
  metadata: z.record(z.string(), z.any()).optional(),
}).passthrough();

/**
 * Bayesian Multi-Armed Bandit class supporting:
 * - Thompson Sampling (Posterior Sampling)
 * - Bayes-UCB (Bayesian Upper Confidence Bound)
 * - Multi-objective telemetry tracking
 */
export class BayesianBandit {
  /**
   * @param {Object} [options={}]
   * @param {Array<string|Object>} [options.arms=[]] - Initial arm identifiers or configurations
   * @param {number} [options.defaultAlpha=1.0] - Prior success parameter (alpha >= 1)
   * @param {number} [options.defaultBeta=1.0] - Prior failure parameter (beta >= 1)
   * @param {string} [options.name='BayesianBandit'] - Identifier for telemetry logging
   */
  constructor(options = {}) {
    this.name = options.name || 'BayesianBandit';
    this.defaultAlpha = Math.max(0.001, options.defaultAlpha || 1.0);
    this.defaultBeta = Math.max(0.001, options.defaultBeta || 1.0);

    /** @type {Map<string, Object>} */
    this.arms = new Map();
    this.totalPulls = 0;

    if (Array.isArray(options.arms)) {
      for (const arm of options.arms) {
        if (typeof arm === 'string') {
          this.addArm(arm);
        } else if (arm && typeof arm === 'object' && arm.id) {
          this.addArm(arm.id, arm);
        }
      }
    }
  }

  /**
   * Register a new candidate arm with custom priors or metadata.
   * 
   * @param {string} armId - Unique identifier of the arm
   * @param {Object} [config={}] - Arm configuration
   * @param {number} [config.priorAlpha] - Custom alpha prior
   * @param {number} [config.priorBeta] - Custom beta prior
   * @param {Object} [config.metadata] - Descriptive properties
   * @returns {Object} Newly registered arm
   */
  addArm(armId, config = {}) {
    if (!armId || typeof armId !== 'string') {
      throw new TypeError(`Arm ID must be a non-empty string, received ${armId}`);
    }

    if (this.arms.has(armId)) {
      return this.arms.get(armId);
    }

    const arm = {
      id: armId,
      alpha: Math.max(0.001, config.priorAlpha || this.defaultAlpha),
      beta: Math.max(0.001, config.priorBeta || this.defaultBeta),
      priorAlpha: Math.max(0.001, config.priorAlpha || this.defaultAlpha),
      priorBeta: Math.max(0.001, config.priorBeta || this.defaultBeta),
      pulls: 0,
      totalReward: 0,
      telemetry: {
        avgLatencyMs: 0,
        totalCost: 0,
        history: [],
      },
      metadata: config.metadata || {},
    };

    this.arms.set(armId, arm);
    log.info(`[${this.name}] Registered arm "${armId}" with prior Beta(${arm.alpha.toFixed(2)}, ${arm.beta.toFixed(2)})`);
    return arm;
  }

  /**
   * Select an arm using Thompson Sampling.
   * Samples theta_i ~ Beta(alpha_i, beta_i) for each arm and selects argmax theta_i.
   * 
   * @returns {{ armId: string, arm: Object, sampledValue: number, samples: Record<string, number> }}
   */
  selectThompson() {
    if (this.arms.size === 0) {
      throw new Error(`[${this.name}] Cannot select arm: No arms registered.`);
    }

    let bestArmId = null;
    let maxSample = -Infinity;
    const samples = {};

    for (const [armId, arm] of this.arms.entries()) {
      const sample = sampleBeta(arm.alpha, arm.beta);
      samples[armId] = sample;

      if (sample > maxSample) {
        maxSample = sample;
        bestArmId = armId;
      }
    }

    return {
      armId: bestArmId,
      arm: this.arms.get(bestArmId),
      sampledValue: maxSample,
      samples,
    };
  }

  /**
   * Select an arm using Bayes-UCB (Bayesian Upper Confidence Bound).
   * Computes the quantile Q_i(q) of Beta(alpha_i, beta_i) and selects argmax Q_i(q).
   * By default, q = 1 - 1 / (t + 1) or a fixed confidence level (e.g. 0.95).
   * 
   * @param {number} [quantile=0.95] - Confidence quantile level in (0, 1)
   * @returns {{ armId: string, arm: Object, score: number, scores: Record<string, number>, quantile: number }}
   */
  selectBayesUCB(quantile = 0.95) {
    if (this.arms.size === 0) {
      throw new Error(`[${this.name}] Cannot select arm: No arms registered.`);
    }

    // Dynamic horizon-aware quantile if quantile <= 0: q(t) = 1 - 1 / (t + 1)
    let effectiveQuantile = quantile;
    if (effectiveQuantile <= 0 || effectiveQuantile >= 1.0) {
      effectiveQuantile = Math.max(0.5, 1.0 - 1.0 / (this.totalPulls + 2));
    }

    let bestArmId = null;
    let maxScore = -Infinity;
    const scores = {};

    for (const [armId, arm] of this.arms.entries()) {
      const score = betaQuantile(arm.alpha, arm.beta, effectiveQuantile);
      scores[armId] = score;

      if (score > maxScore) {
        maxScore = score;
        bestArmId = armId;
      }
    }

    return {
      armId: bestArmId,
      arm: this.arms.get(bestArmId),
      score: maxScore,
      scores,
      quantile: effectiveQuantile,
    };
  }

  /**
   * Update the posterior distribution of an arm given an observed reward.
   * 
   * @param {string} armId - Arm identifier
   * @param {number} reward - Real-valued reward normalized to [0, 1]
   * @param {Object} [telemetry={}] - Accompanying execution telemetry
   * @returns {{ success: boolean, armId: string, arm: Object, updatedDistribution: Object }}
   */
  update(armId, reward, telemetry = {}) {
    if (!this.arms.has(armId)) {
      this.addArm(armId);
    }

    // Validate and clamp reward to [0, 1]
    const clampedReward = Math.max(0.0, Math.min(1.0, Number(reward) || 0.0));
    const arm = this.arms.get(armId);

    // Bayesian conjugate update for Bernoulli/fractional likelihood
    arm.alpha += clampedReward;
    arm.beta += (1.0 - clampedReward);
    arm.pulls += 1;
    arm.totalReward += clampedReward;
    this.totalPulls += 1;

    // Update telemetry metrics
    if (telemetry) {
      if (typeof telemetry.latencyMs === 'number') {
        const prevAvg = arm.telemetry.avgLatencyMs || 0;
        arm.telemetry.avgLatencyMs = prevAvg + (telemetry.latencyMs - prevAvg) / arm.pulls;
      }
      if (typeof telemetry.cost === 'number') {
        arm.telemetry.totalCost = (arm.telemetry.totalCost || 0) + telemetry.cost;
      }

      // Keep recent sliding window history (up to 50 items)
      if (!arm.telemetry.history) arm.telemetry.history = [];
      arm.telemetry.history.push({
        timestamp: Date.now(),
        reward: clampedReward,
        latencyMs: telemetry.latencyMs,
        cost: telemetry.cost,
        taskType: telemetry.taskType,
      });
      if (arm.telemetry.history.length > 50) {
        arm.telemetry.history.shift();
      }
    }

    const mean = arm.alpha / (arm.alpha + arm.beta);
    const variance = (arm.alpha * arm.beta) / (Math.pow(arm.alpha + arm.beta, 2) * (arm.alpha + arm.beta + 1));

    return {
      success: true,
      armId,
      arm,
      updatedDistribution: {
        alpha: arm.alpha,
        beta: arm.beta,
        mean,
        variance,
        pulls: arm.pulls,
      },
    };
  }

  /**
   * Retrieve summary statistics for all registered arms.
   * 
   * @returns {Array<Object>}
   */
  getDistributionSummary() {
    const summary = [];
    for (const [id, arm] of this.arms.entries()) {
      const mean = arm.alpha / (arm.alpha + arm.beta);
      const variance = (arm.alpha * arm.beta) / (Math.pow(arm.alpha + arm.beta, 2) * (arm.alpha + arm.beta + 1));
      summary.push({
        id,
        alpha: arm.alpha,
        beta: arm.beta,
        mean,
        variance,
        pulls: arm.pulls,
        totalReward: arm.totalReward,
        avgLatencyMs: arm.telemetry.avgLatencyMs || 0,
        totalCost: arm.telemetry.totalCost || 0,
      });
    }
    return summary;
  }

  /**
   * Reset the bandit state back to initial priors.
   */
  reset() {
    for (const arm of this.arms.values()) {
      arm.alpha = arm.priorAlpha;
      arm.beta = arm.priorBeta;
      arm.pulls = 0;
      arm.totalReward = 0;
      arm.telemetry = { avgLatencyMs: 0, totalCost: 0, history: [] };
    }
    this.totalPulls = 0;
    log.info(`[${this.name}] Bandit states reset to initial priors.`);
  }

  /**
   * Serialize bandit model to JSON.
   * @returns {Object}
   */
  toJSON() {
    return {
      name: this.name,
      defaultAlpha: this.defaultAlpha,
      defaultBeta: this.defaultBeta,
      totalPulls: this.totalPulls,
      arms: Array.from(this.arms.values()),
    };
  }

  /**
   * Rehydrate bandit model from JSON.
   * @param {Object} data 
   * @returns {BayesianBandit}
   */
  static fromJSON(data) {
    const bandit = new BayesianBandit({
      name: data.name,
      defaultAlpha: data.defaultAlpha,
      defaultBeta: data.defaultBeta,
    });
    bandit.totalPulls = data.totalPulls || 0;
    if (Array.isArray(data.arms)) {
      for (const a of data.arms) {
        bandit.arms.set(a.id, a);
      }
    }
    return bandit;
  }
}

// ---------------------------------------------------------------------------
// 4. Pareto Frontier Multi-Objective Optimization
// ---------------------------------------------------------------------------

/**
 * Validates whether candidate A Pareto-dominates candidate B.
 * A dominates B iff A is at least as good as B in all objectives,
 * and strictly better than B in at least one objective.
 * 
 * @param {Object} candidateA
 * @param {Object} candidateB
 * @param {Record<string, 'max'|'min'>} objectives - Map of metric keys to optimization direction
 * @returns {boolean} True if A strictly dominates B
 */
export function dominates(candidateA, candidateB, objectives) {
  let atLeastAsGoodInAll = true;
  let strictlyBetterInAtLeastOne = false;

  for (const [key, direction] of Object.entries(objectives)) {
    const valA = Number(candidateA[key]);
    const valB = Number(candidateB[key]);

    if (isNaN(valA) || isNaN(valB)) continue;

    if (direction === 'max') {
      if (valA < valB) {
        atLeastAsGoodInAll = false;
        break;
      }
      if (valA > valB) {
        strictlyBetterInAtLeastOne = true;
      }
    } else {
      // 'min'
      if (valA > valB) {
        atLeastAsGoodInAll = false;
        break;
      }
      if (valA < valB) {
        strictlyBetterInAtLeastOne = true;
      }
    }
  }

  return atLeastAsGoodInAll && strictlyBetterInAtLeastOne;
}

/**
 * Computes the non-dominated Pareto frontier for multi-objective candidates.
 * Supports arbitrary objective sets, defaulting to { accuracy: 'max', cost: 'min', latency: 'min' }.
 * 
 * @param {Array<Object>} candidates - List of candidate models, tools, or plans
 * @param {Object} [options={}]
 * @param {Record<string, 'max'|'min'>} [options.objectives] - Optimization objectives and directions
 * @returns {{ frontier: Array<Object>, dominated: Array<Object>, allRanked: Array<Object> }}
 */
export function computeParetoFrontier(candidates, options = {}) {
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return { frontier: [], dominated: [], allRanked: [] };
  }

  const objectives = options.objectives || {
    accuracy: 'max',
    cost: 'min',
    latency: 'min',
  };

  const n = candidates.length;
  const dominationCount = new Array(n).fill(0);
  const dominatesList = Array.from({ length: n }, () => []);

  // Compute pairwise dominance
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      if (dominates(candidates[i], candidates[j], objectives)) {
        dominatesList[i].push(j);
      } else if (dominates(candidates[j], candidates[i], objectives)) {
        dominationCount[i]++;
      }
    }
  }

  const frontier = [];
  const dominated = [];
  const allRanked = [];

  for (let i = 0; i < n; i++) {
    const enriched = {
      ...candidates[i],
      paretoMetadata: {
        dominatedByCount: dominationCount[i],
        dominatesCount: dominatesList[i].length,
        isParetoOptimal: dominationCount[i] === 0,
      },
    };

    allRanked.push(enriched);
    if (dominationCount[i] === 0) {
      frontier.push(enriched);
    } else {
      dominated.push(enriched);
    }
  }

  // Sort frontier by accuracy descending if available
  frontier.sort((a, b) => (Number(b.accuracy) || 0) - (Number(a.accuracy) || 0));

  return { frontier, dominated, allRanked };
}

// ---------------------------------------------------------------------------
// 5. Multi-Objective Scalarization
// ---------------------------------------------------------------------------

/**
 * Normalizes and scalarizes a multi-objective item into a unified scalar utility score.
 * Supports weighted sum and augmented Chebyshev scalarization.
 * 
 * @param {Object} item - Object containing metric values (e.g., accuracy, cost, latency)
 * @param {Record<string, number>} weights - Weight vector (e.g., { accuracy: 0.5, cost: 0.3, latency: 0.2 })
 * @param {Record<string, { min: number, max: number, direction?: 'max'|'min' }>} idealBounds - Normalization range
 * @param {Object} [options={}]
 * @param {'weighted_sum'|'chebyshev'} [options.method='weighted_sum'] - Scalarization function
 * @param {number} [options.rho=0.01] - Augmented Chebyshev regularization factor
 * @returns {{ score: number, normalizedValues: Record<string, number>, method: string }}
 */
export function scalarizeMultiObjective(item, weights, idealBounds, options = {}) {
  const method = options.method || 'weighted_sum';
  const rho = options.rho || 0.01;

  if (!item || !weights || !idealBounds) {
    throw new Error('item, weights, and idealBounds are required for scalarization');
  }

  // Normalize weight vector so sum(w) = 1
  let totalWeight = 0;
  for (const w of Object.values(weights)) totalWeight += Number(w) || 0;
  if (totalWeight <= 0) totalWeight = 1.0;

  const normalizedWeights = {};
  for (const [k, w] of Object.entries(weights)) {
    normalizedWeights[k] = (Number(w) || 0) / totalWeight;
  }

  // Normalize each metric to [0, 1] utility where 1 is optimal and 0 is worst
  const normalizedValues = {};
  for (const [key, bounds] of Object.entries(idealBounds)) {
    const rawVal = Number(item[key]);
    const min = Number(bounds.min);
    const max = Number(bounds.max);
    const dir = bounds.direction || (key === 'accuracy' ? 'max' : 'min');

    if (isNaN(rawVal)) {
      normalizedValues[key] = 0.0;
      continue;
    }

    const clamped = Math.max(min, Math.min(max, rawVal));
    const range = max - min;

    let utility = 0.5;
    if (range > 1e-12) {
      if (dir === 'max') {
        utility = (clamped - min) / range;
      } else {
        // 'min' -> lower is better utility
        utility = (max - clamped) / range;
      }
    } else {
      utility = 1.0;
    }

    normalizedValues[key] = Math.max(0.0, Math.min(1.0, utility));
  }

  let score = 0;

  if (method === 'chebyshev') {
    // Chebyshev: min max_k w_k * (1 - u_k) => maximize 1 - max_k w_k * (1 - u_k)
    let maxWeightedRegret = -Infinity;
    let sumWeightedRegret = 0;

    for (const [k, u] of Object.entries(normalizedValues)) {
      const w = normalizedWeights[k] || 0;
      const regret = 1.0 - u;
      const weightedRegret = w * regret;
      if (weightedRegret > maxWeightedRegret) {
        maxWeightedRegret = weightedRegret;
      }
      sumWeightedRegret += weightedRegret;
    }

    // Augmented Chebyshev utility score
    score = 1.0 - (maxWeightedRegret + rho * sumWeightedRegret);
  } else {
    // Weighted sum
    for (const [k, u] of Object.entries(normalizedValues)) {
      const w = normalizedWeights[k] || 0;
      score += w * u;
    }
  }

  return {
    score: Math.max(0.0, Math.min(1.0, score)),
    normalizedValues,
    method,
  };
}
