/**
 * Thinking Organism 2.0 — Mathematical Substrate: Real-Time Action Monitor
 * 
 * Epistemological & Neuroscience Foundations:
 * Modeled after the Anterior Cingulate Cortex (ACC) conflict-monitoring circuit,
 * Dorsolateral Prefrontal Cortex (dlPFC) executive vigilance, and Locus Coeruleus (LC)
 * noradrenergic arousal system (Botvinick et al., 2001; Aston-Jones & Cohen, 2005;
 * Yeung & Summerfield, 2012).
 * 
 * In biological cognition, proprioceptive self-monitoring continuously evaluates
 * ongoing motor and cognitive executions against normative homeostatic setpoints.
 * When an action diverges in latency, energetic cost, or epistemic confidence,
 * ACC prediction error bursts trigger immediate vigilance escalation, prevent
 * catastrophic divergence, and detect non-stationary environmental drift.
 * 
 * Formal Research Basis:
 * - Welford's Algorithm: Numerically stable one-pass online variance and mean
 *   computation (Welford, 1962; Knuth, 1998, TAOCP Vol 2).
 * - Parallel Variance Merging: Numerically stable two-set variance combination
 *   (Chan, Golub, & LeVeque, 1979).
 * - Cumulative Sum Control Chart (CUSUM): Sequential detection of parameter shifts
 *   in continuous stochastic processes (Page, 1954).
 * - Exponentially Weighted Moving Average (EWMA): Time-discounted control chart
 *   with exact finite-sample dynamic variance limits (Roberts, 1959; Lucas & Saccucci, 1990).
 * - Page-Hinkley Change-Point Detection: Non-parametric cumulative monitoring of
 *   mean shifts in sequential data streams (Page, 1954; Hinkley, 1970).
 * - Tukey's Fences & Non-Parametric Quantile Estimators: Distribution-free
 *   interquartile range (IQR) anomaly bounds (Tukey, 1977; Hyndman & Fan, 1996).
 */

import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('MATH:MONITOR');

// ===========================================================================
// 1. Zod Schemas & Validation Contracts
// ===========================================================================

/**
 * Anomaly severity classification.
 */
export const SeveritySchema = z.enum(['low', 'medium', 'high', 'critical']);

/**
 * Detection algorithm used to identify an anomaly.
 */
export const AnomalyMethodSchema = z.enum(['z-score', 'iqr', 'threshold']);

/**
 * Change-point / drift detection algorithm identifier.
 */
export const DriftMethodSchema = z.enum(['cusum', 'ewma', 'page-hinkley']);

/**
 * Direction of distributional parameter shift.
 */
export const DriftDirectionSchema = z.enum(['increase', 'decrease']);

/**
 * Anomaly schema representing a detected metric outlier.
 */
export const AnomalySchema = z.object({
  actionId: z.string().min(1),
  actionType: z.string().min(1),
  metric: z.string().min(1),
  value: z.number(),
  expectedMean: z.number(),
  expectedStd: z.number(),
  zScore: z.number(),
  severity: SeveritySchema,
  method: AnomalyMethodSchema,
  message: z.string(),
  timestamp: z.number().int().positive(),
  details: z.record(z.unknown()).optional(),
}).strict();

/**
 * DriftResult schema representing change-point detection analysis.
 */
export const DriftResultSchema = z.object({
  detected: z.boolean(),
  method: DriftMethodSchema,
  statistic: z.number(),
  threshold: z.number(),
  direction: DriftDirectionSchema,
  changePoint: z.number().int().nonnegative().optional(),
  metric: z.string().min(1).optional(),
  actionType: z.string().min(1).optional(),
  baselineMean: z.number().optional(),
  baselineStd: z.number().optional(),
  currentMean: z.number().optional(),
}).strict();

/**
 * Alias exported as DriftResult per specification.
 */
export const DriftResult = DriftResultSchema;

/**
 * Hard numerical boundary constraint schema.
 */
export const ThresholdBoundSchema = z.object({
  min: z.number().optional(),
  max: z.number().optional(),
}).strict();

/**
 * Configuration schema for ActionMonitor.
 */
export const MonitorConfigSchema = z.object({
  zScoreThreshold: z.number().positive().default(3.0),
  iqrMultiplier: z.number().positive().default(1.5),
  iqrWindowSize: z.number().int().positive().default(200),
  minSamplesForAnomaly: z.number().int().positive().default(5),
  thresholds: z.record(ThresholdBoundSchema).default({
    executionTimeMs: { min: 0, max: 60000 },
    cost: { min: 0, max: 10.0 },
    confidence: { min: 0.0, max: 1.0 },
    utility: { min: -1000.0, max: 1000.0 },
    successRate: { min: 0.0, max: 1.0 },
  }),
  cusum: z.object({
    slackMultiplier: z.number().positive().default(0.5), // k = 0.5 * sigma
    thresholdMultiplier: z.number().positive().default(5.0), // h = 5.0 * sigma
    minSamples: z.number().int().positive().default(10),
  }).default({
    slackMultiplier: 0.5,
    thresholdMultiplier: 5.0,
    minSamples: 10,
  }),
  ewma: z.object({
    lambda: z.number().gt(0).lte(1).default(0.2), // smoothing parameter
    lMultiplier: z.number().positive().default(3.0), // control limit multiplier L
    minSamples: z.number().int().positive().default(10),
  }).default({
    lambda: 0.2,
    lMultiplier: 3.0,
    minSamples: 10,
  }),
  pageHinkley: z.object({
    delta: z.number().positive().default(0.05), // tolerance allowance
    threshold: z.number().positive().default(50.0), // decision threshold lambda
    minSamples: z.number().int().positive().default(10),
  }).default({
    delta: 0.05,
    threshold: 50.0,
    minSamples: 10,
  }),
  maxAnomalyLogSize: z.number().int().positive().default(1000),
  rollingWindowSize: z.number().int().positive().default(100),
  throughputWindowMs: z.number().int().positive().default(60000), // 1 minute
});

/**
 * Alias exported as MonitorConfig per specification.
 */
export const MonitorConfig = MonitorConfigSchema;

/**
 * Input schema for ending an action execution.
 */
export const ActionResultInputSchema = z.object({
  success: z.boolean().optional().default(true),
  cost: z.number().nonnegative().optional().default(0),
  confidence: z.number().min(0).max(1).optional().default(1.0),
  utility: z.number().optional().default(0),
  executionTimeMs: z.number().nonnegative().optional(),
  metadata: z.record(z.unknown()).optional().default({}),
  metrics: z.record(z.number()).optional().default({}),
});

// ===========================================================================
// 2. Numerical Stability Helpers
// ===========================================================================

/**
 * Clamps a number to the closed interval [min, max].
 * 
 * @param {number} value - Input value
 * @param {number} min - Lower bound
 * @param {number} max - Upper bound
 * @returns {number} Clamped value
 */
export function clamp(value, min, max) {
  if (Number.isNaN(value)) return min;
  return Math.min(Math.max(value, min), max);
}

/**
 * Verifies that a value is a finite number, throwing descriptive error if not.
 * 
 * @param {unknown} value - Value to check
 * @param {string} name - Variable name for error context
 * @returns {number} The finite number
 */
export function assertFiniteNumber(value, name = 'value') {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`Expected finite number for ${name}, got: ${value}`);
  }
  return value;
}

// ===========================================================================
// 3. WelfordAccumulator (Online Numerically Stable Moments)
// ===========================================================================

/**
 * Welford's Algorithm Accumulator for streaming mean and variance (Welford, 1962).
 * 
 * Eliminates catastrophic cancellation by computing the running mean and sum of squared
 * differences from the mean in a single pass without storing past data points:
 * 
 * M_1 = x_1, \quad S_1 = 0
 * M_k = M_{k-1} + \frac{x_k - M_{k-1}}{k}
 * S_k = S_{k-1} + (x_k - M_{k-1})(x_k - M_k)
 * 
 * Sample variance: s^2 = \frac{S_k}{k - 1} \quad (k \ge 2)
 * Population variance: \sigma^2 = \frac{S_k}{k} \quad (k \ge 1)
 */
export class WelfordAccumulator {
  /**
   * Initializes accumulator state.
   * 
   * @param {{
   *   count?: number,
   *   mean?: number,
   *   m2?: number,
   *   min?: number,
   *   max?: number,
   *   sum?: number
   * } | null} [initialData=null] - Optional serialized state to restore
   */
  constructor(initialData = null) {
    if (initialData) {
      this.countVal = Number.isFinite(initialData.count) ? Math.max(0, initialData.count) : 0;
      this.meanVal = Number.isFinite(initialData.mean) ? initialData.mean : 0;
      this.m2Val = Number.isFinite(initialData.m2) ? Math.max(0, initialData.m2) : 0;
      this.minVal = Number.isFinite(initialData.min) ? initialData.min : Infinity;
      this.maxVal = Number.isFinite(initialData.max) ? initialData.max : -Infinity;
      this.sumVal = Number.isFinite(initialData.sum) ? initialData.sum : 0;
    } else {
      this.countVal = 0;
      this.meanVal = 0;
      this.m2Val = 0;
      this.minVal = Infinity;
      this.maxVal = -Infinity;
      this.sumVal = 0;
    }
  }

  /**
   * Updates accumulator with an observed value.
   * 
   * @param {number} value - Finite numeric observation
   * @returns {WelfordAccumulator} this instance for chaining
   */
  update(value) {
    assertFiniteNumber(value, 'WelfordAccumulator.update');

    this.countVal += 1;
    const delta = value - this.meanVal;
    this.meanVal += delta / this.countVal;
    const delta2 = value - this.meanVal;
    this.m2Val = Math.max(0, this.m2Val + delta * delta2);

    if (value < this.minVal) {
      this.minVal = value;
    }
    if (value > this.maxVal) {
      this.maxVal = value;
    }
    this.sumVal += value;

    return this;
  }

  /**
   * Returns current running mean.
   * 
   * @returns {number} Mean (0 if empty)
   */
  mean() {
    return this.countVal === 0 ? 0 : this.meanVal;
  }

  /**
   * Returns running variance.
   * 
   * @param {boolean} [sample=true] - If true, returns unbiased sample variance (denominator n-1).
   *                                  If false, returns population variance (denominator n).
   * @returns {number} Variance (0 if insufficient observations)
   */
  variance(sample = true) {
    if (sample) {
      return this.countVal < 2 ? 0 : Math.max(0, this.m2Val / (this.countVal - 1));
    }
    return this.countVal < 1 ? 0 : Math.max(0, this.m2Val / this.countVal);
  }

  /**
   * Returns running standard deviation.
   * 
   * @param {boolean} [sample=true] - If true, returns sample stddev; otherwise population stddev.
   * @returns {number} Standard deviation
   */
  stddev(sample = true) {
    return Math.sqrt(this.variance(sample));
  }

  /**
   * Returns total count of observed values.
   * 
   * @returns {number} Observation count
   */
  count() {
    return this.countVal;
  }

  /**
   * Returns minimum observed value.
   * 
   * @returns {number} Minimum observed value (0 if empty)
   */
  min() {
    return this.countVal === 0 ? 0 : this.minVal;
  }

  /**
   * Returns maximum observed value.
   * 
   * @returns {number} Maximum observed value (0 if empty)
   */
  max() {
    return this.countVal === 0 ? 0 : this.maxVal;
  }

  /**
   * Returns total sum of observed values.
   * 
   * @returns {number} Sum
   */
  sum() {
    return this.sumVal;
  }

  /**
   * Returns raw sum of squared deviations (M2).
   * 
   * @returns {number} Sum of squared errors S_k
   */
  m2() {
    return this.m2Val;
  }

  /**
   * Computes Z-score of a candidate value against running distribution.
   * 
   * @param {number} value - Candidate observation
   * @returns {number} Z-score, or 0 if count < 2 or stddev is zero
   */
  zScore(value) {
    if (this.countVal < 2) return 0;
    const s = this.stddev(true);
    if (s < 1e-9) return 0;
    return (value - this.meanVal) / s;
  }

  /**
   * Parallel merge of another WelfordAccumulator into this accumulator (Chan et al., 1979).
   * 
   * Allows combine operations in distributed or hierarchical monitoring architectures:
   * n = n_A + n_B
   * \delta = M_B - M_A
   * M = M_A + \delta \frac{n_B}{n}
   * M_2 = M_{2,A} + M_{2,B} + \delta^2 \frac{n_A n_B}{n}
   * 
   * @param {WelfordAccumulator} other - Other accumulator to merge
   * @returns {WelfordAccumulator} this instance
   */
  merge(other) {
    if (!(other instanceof WelfordAccumulator) || other.countVal === 0) {
      return this;
    }
    if (this.countVal === 0) {
      this.countVal = other.countVal;
      this.meanVal = other.meanVal;
      this.m2Val = other.m2Val;
      this.minVal = other.minVal;
      this.maxVal = other.maxVal;
      this.sumVal = other.sumVal;
      return this;
    }

    const nA = this.countVal;
    const nB = other.countVal;
    const newCount = nA + nB;

    const delta = other.meanVal - this.meanVal;
    const newMean = this.meanVal + (delta * nB) / newCount;
    const newM2 = this.m2Val + other.m2Val + (delta * delta * nA * nB) / newCount;

    this.countVal = newCount;
    this.meanVal = newMean;
    this.m2Val = Math.max(0, newM2);
    this.minVal = Math.min(this.minVal, other.minVal);
    this.maxVal = Math.max(this.maxVal, other.maxVal);
    this.sumVal += other.sumVal;

    return this;
  }

  /**
   * Serializes accumulator to plain object.
   * 
   * @returns {{
   *   count: number,
   *   mean: number,
   *   m2: number,
   *   min: number,
   *   max: number,
   *   sum: number
   * }} Plain object
   */
  toJSON() {
    return {
      count: this.countVal,
      mean: this.mean(),
      m2: this.m2Val,
      min: this.min(),
      max: this.max(),
      sum: this.sumVal,
    };
  }

  /**
   * Reconstitutes WelfordAccumulator from serialized state.
   * 
   * @param {unknown} data - Serialized state
   * @returns {WelfordAccumulator} Restored accumulator
   */
  static fromJSON(data) {
    if (!data || typeof data !== 'object') {
      return new WelfordAccumulator();
    }
    return new WelfordAccumulator(data);
  }
}

// ===========================================================================
// 4. RollingWindow (Bounded Buffer for Non-Parametric Quantiles & IQR)
// ===========================================================================

/**
 * Fixed-capacity rolling window for streaming percentile and IQR computation
 * based on Hyndman & Fan (1996) Type 7 interpolation.
 */
export class RollingWindow {
  /**
   * @param {number} [capacity=200] - Maximum window size
   */
  constructor(capacity = 200) {
    this.capacity = Math.max(1, capacity);
    this.buffer = [];
  }

  /**
   * Adds an observed value to the rolling buffer.
   * 
   * @param {number} value - Finite numeric observation
   */
  push(value) {
    assertFiniteNumber(value, 'RollingWindow.push');
    this.buffer.push(value);
    if (this.buffer.length > this.capacity) {
      this.buffer.shift();
    }
  }

  /**
   * Returns current buffer values in arrival order.
   * 
   * @returns {number[]} Array of observations
   */
  values() {
    return [...this.buffer];
  }

  /**
   * Returns sorted copy of values.
   * 
   * @returns {number[]} Ascending sorted values
   */
  sortedValues() {
    return [...this.buffer].sort((a, b) => a - b);
  }

  /**
   * Returns count of elements currently in the window.
   * 
   * @returns {number} Window size
   */
  count() {
    return this.buffer.length;
  }

  /**
   * Computes empirical quantile using linear interpolation (Hyndman & Fan, 1996, Type 7).
   * 
   * @param {number} q - Quantile in [0, 1]
   * @returns {number} Computed quantile (0 if empty)
   */
  quantile(q) {
    if (this.buffer.length === 0) return 0;
    const clampedQ = clamp(q, 0, 1);
    const sorted = this.sortedValues();
    const n = sorted.length;
    if (n === 1) return sorted[0];

    const index = clampedQ * (n - 1);
    const low = Math.floor(index);
    const high = Math.ceil(index);
    const weight = index - low;

    return (1 - weight) * sorted[low] + weight * sorted[high];
  }

  /**
   * Returns first quartile (25th percentile).
   * @returns {number} Q1
   */
  q1() {
    return this.quantile(0.25);
  }

  /**
   * Returns median (50th percentile).
   * @returns {number} Median
   */
  median() {
    return this.quantile(0.50);
  }

  /**
   * Returns third quartile (75th percentile).
   * @returns {number} Q3
   */
  q3() {
    return this.quantile(0.75);
  }

  /**
   * Computes Interquartile Range (IQR = Q3 - Q1).
   * @returns {number} IQR
   */
  iqr() {
    return Math.max(0, this.q3() - this.q1());
  }

  /**
   * Computes Tukey's inner and outer fences for outlier detection (Tukey, 1977).
   * 
   * @param {number} [multiplier=1.5] - IQR multiplier (1.5 for inner, 3.0 for outer)
   * @returns {{ lower: number, upper: number, q1: number, q3: number, iqr: number }}
   */
  fences(multiplier = 1.5) {
    const q1Val = this.q1();
    const q3Val = this.q3();
    const iqrVal = Math.max(0, q3Val - q1Val);
    return {
      lower: q1Val - multiplier * iqrVal,
      upper: q3Val + multiplier * iqrVal,
      q1: q1Val,
      q3: q3Val,
      iqr: iqrVal,
    };
  }

  /**
   * Computes simple arithmetic mean of the window.
   * @returns {number} Mean
   */
  mean() {
    if (this.buffer.length === 0) return 0;
    const sum = this.buffer.reduce((acc, v) => acc + v, 0);
    return sum / this.buffer.length;
  }

  /**
   * Clears the rolling window.
   */
  clear() {
    this.buffer = [];
  }

  /**
   * Serializes window.
   * @returns {{ capacity: number, buffer: number[] }} Serialized state
   */
  toJSON() {
    return {
      capacity: this.capacity,
      buffer: [...this.buffer],
    };
  }

  /**
   * Reconstitutes RollingWindow from serialized state.
   * @param {unknown} data - Serialized data
   * @returns {RollingWindow} Restored window
   */
  static fromJSON(data) {
    if (!data || typeof data !== 'object') {
      return new RollingWindow();
    }
    const win = new RollingWindow(data.capacity ?? 200);
    if (Array.isArray(data.buffer)) {
      win.buffer = data.buffer.filter((v) => Number.isFinite(v));
    }
    return win;
  }
}

// ===========================================================================
// 5. Drift Detectors (CUSUM, EWMA, Page-Hinkley)
// ===========================================================================

/**
 * Cumulative Sum (CUSUM) Control Chart for Sequential Change-Point Detection (Page, 1954).
 * 
 * Tracks two one-sided cumulative sums of deviations from target mean:
 * S_t^+ = \max(0, S_{t-1}^+ + (x_t - \mu_0 - k))
 * S_t^- = \max(0, S_{t-1}^- + (\mu_0 - x_t - k))
 * 
 * Alert triggered when S_t^+ > h or S_t^- > h.
 * Reset when crossing zero.
 */
export class CusumDetector {
  /**
   * @param {{
   *   slackMultiplier?: number,
   *   thresholdMultiplier?: number,
   *   minSamples?: number
   * }} [options={}] - Tuning parameters
   */
  constructor(options = {}) {
    this.slackMultiplier = options.slackMultiplier ?? 0.5;
    this.thresholdMultiplier = options.thresholdMultiplier ?? 5.0;
    this.minSamples = options.minSamples ?? 10;

    this.sPlus = 0;
    this.sMinus = 0;
    this.t = 0;
    this.changePointPlus = 0;
    this.changePointMinus = 0;
    this.lastDetected = false;
    this.lastDirection = 'increase';
  }

  /**
   * Updates CUSUM state with a new observation.
   * 
   * @param {number} value - Current observed metric value
   * @param {number} baselineMean - Baseline/target mean \mu_0
   * @param {number} baselineStd - Baseline standard deviation \sigma_0
   * @returns {{
   *   detected: boolean,
   *   method: 'cusum',
   *   statistic: number,
   *   threshold: number,
   *   direction: 'increase' | 'decrease',
   *   changePoint?: number
   * }} Drift detection result
   */
  update(value, baselineMean, baselineStd) {
    assertFiniteNumber(value, 'CusumDetector.update: value');
    assertFiniteNumber(baselineMean, 'CusumDetector.update: baselineMean');
    assertFiniteNumber(baselineStd, 'CusumDetector.update: baselineStd');

    this.t += 1;
    const sigma = Math.max(1e-6, baselineStd);
    const k = this.slackMultiplier * sigma;
    const h = this.thresholdMultiplier * sigma;

    // Positive deviation (increase detection)
    if (this.sPlus === 0) {
      this.changePointPlus = this.t;
    }
    this.sPlus = Math.max(0, this.sPlus + (value - baselineMean - k));

    // Negative deviation (decrease detection)
    if (this.sMinus === 0) {
      this.changePointMinus = this.t;
    }
    this.sMinus = Math.max(0, this.sMinus + (baselineMean - value - k));

    let detected = false;
    let direction = 'increase';
    let statistic = this.sPlus;
    let changePoint = this.changePointPlus;

    if (this.t >= this.minSamples) {
      if (this.sPlus > h) {
        detected = true;
        direction = 'increase';
        statistic = this.sPlus;
        changePoint = this.changePointPlus;
      } else if (this.sMinus > h) {
        detected = true;
        direction = 'decrease';
        statistic = this.sMinus;
        changePoint = this.changePointMinus;
      } else {
        statistic = Math.max(this.sPlus, this.sMinus);
      }
    }

    this.lastDetected = detected;
    this.lastDirection = direction;

    return {
      detected,
      method: 'cusum',
      statistic,
      threshold: h,
      direction,
      changePoint: detected ? changePoint : undefined,
    };
  }

  /**
   * Resets CUSUM cumulative sums.
   */
  reset() {
    this.sPlus = 0;
    this.sMinus = 0;
    this.t = 0;
    this.changePointPlus = 0;
    this.changePointMinus = 0;
    this.lastDetected = false;
  }

  toJSON() {
    return {
      slackMultiplier: this.slackMultiplier,
      thresholdMultiplier: this.thresholdMultiplier,
      minSamples: this.minSamples,
      sPlus: this.sPlus,
      sMinus: this.sMinus,
      t: this.t,
      changePointPlus: this.changePointPlus,
      changePointMinus: this.changePointMinus,
      lastDetected: this.lastDetected,
      lastDirection: this.lastDirection,
    };
  }

  static fromJSON(data) {
    if (!data || typeof data !== 'object') return new CusumDetector();
    const inst = new CusumDetector(data);
    inst.sPlus = data.sPlus ?? 0;
    inst.sMinus = data.sMinus ?? 0;
    inst.t = data.t ?? 0;
    inst.changePointPlus = data.changePointPlus ?? 0;
    inst.changePointMinus = data.changePointMinus ?? 0;
    inst.lastDetected = data.lastDetected ?? false;
    inst.lastDirection = data.lastDirection ?? 'increase';
    return inst;
  }
}

/**
 * Exponentially Weighted Moving Average (EWMA) Control Chart (Roberts, 1959; Lucas & Saccucci, 1990).
 * 
 * Z_t = \lambda x_t + (1 - \lambda) Z_{t-1}, \quad Z_0 = \mu_0
 * \sigma_{Z_t} = \sigma_0 \sqrt{\frac{\lambda}{2 - \lambda} [1 - (1 - \lambda)^{2t}]}
 * \text{UCL}_t = \mu_0 + L \cdot \sigma_{Z_t}
 * \text{LCL}_t = \mu_0 - L \cdot \sigma_{Z_t}
 */
export class EwmaDetector {
  /**
   * @param {{
   *   lambda?: number,
   *   lMultiplier?: number,
   *   minSamples?: number
   * }} [options={}] - Tuning parameters
   */
  constructor(options = {}) {
    this.lambda = clamp(options.lambda ?? 0.2, 0.01, 1.0);
    this.lMultiplier = options.lMultiplier ?? 3.0;
    this.minSamples = options.minSamples ?? 10;

    this.z = null;
    this.t = 0;
    this.lastDetected = false;
    this.lastDirection = 'increase';
  }

  /**
   * Updates EWMA state with a new observation.
   * 
   * @param {number} value - Current observed metric value
   * @param {number} baselineMean - Baseline target mean \mu_0
   * @param {number} baselineStd - Baseline standard deviation \sigma_0
   * @returns {{
   *   detected: boolean,
   *   method: 'ewma',
   *   statistic: number,
   *   threshold: number,
   *   direction: 'increase' | 'decrease',
   *   changePoint?: number
   * }} Drift detection result
   */
  update(value, baselineMean, baselineStd) {
    assertFiniteNumber(value, 'EwmaDetector.update: value');
    assertFiniteNumber(baselineMean, 'EwmaDetector.update: baselineMean');
    assertFiniteNumber(baselineStd, 'EwmaDetector.update: baselineStd');

    this.t += 1;
    if (this.z === null) {
      this.z = baselineMean;
    }

    // Geometric recursion
    this.z = this.lambda * value + (1 - this.lambda) * this.z;

    const sigma0 = Math.max(1e-6, baselineStd);
    const finiteFactor = Math.max(0, 1 - Math.pow(1 - this.lambda, 2 * this.t));
    const sigmaZ = sigma0 * Math.sqrt((this.lambda / (2 - this.lambda)) * finiteFactor);

    const ucl = baselineMean + this.lMultiplier * sigmaZ;
    const lcl = baselineMean - this.lMultiplier * sigmaZ;

    let detected = false;
    let direction = 'increase';
    let threshold = ucl;

    if (this.t >= this.minSamples) {
      if (this.z > ucl) {
        detected = true;
        direction = 'increase';
        threshold = ucl;
      } else if (this.z < lcl) {
        detected = true;
        direction = 'decrease';
        threshold = lcl;
      }
    }

    this.lastDetected = detected;
    this.lastDirection = direction;

    return {
      detected,
      method: 'ewma',
      statistic: this.z,
      threshold,
      direction,
      changePoint: detected ? this.t : undefined,
    };
  }

  /**
   * Resets EWMA state.
   */
  reset() {
    this.z = null;
    this.t = 0;
    this.lastDetected = false;
  }

  toJSON() {
    return {
      lambda: this.lambda,
      lMultiplier: this.lMultiplier,
      minSamples: this.minSamples,
      z: this.z,
      t: this.t,
      lastDetected: this.lastDetected,
      lastDirection: this.lastDirection,
    };
  }

  static fromJSON(data) {
    if (!data || typeof data !== 'object') return new EwmaDetector();
    const inst = new EwmaDetector(data);
    inst.z = data.z ?? null;
    inst.t = data.t ?? 0;
    inst.lastDetected = data.lastDetected ?? false;
    inst.lastDirection = data.lastDirection ?? 'increase';
    return inst;
  }
}

/**
 * Page-Hinkley Change-Point Test for Mean Shift Detection (Page, 1954; Hinkley, 1970).
 * 
 * Non-parametric cumulative score test tracking cumulative deviations:
 * U_t = U_{t-1} + (x_t - \bar{x}_t - \delta)
 * m_t = \min_{1 \le i \le t} U_i
 * PH_t^+ = U_t - m_t
 * 
 * Flagged when PH_t^+ > \lambda_{ph}.
 */
export class PageHinkleyDetector {
  /**
   * @param {{
   *   delta?: number,
   *   threshold?: number,
   *   minSamples?: number
   * }} [options={}] - Tuning parameters
   */
  constructor(options = {}) {
    this.delta = options.delta ?? 0.05;
    this.threshold = options.threshold ?? 50.0;
    this.minSamples = options.minSamples ?? 10;

    this.t = 0;
    this.mean = 0;
    this.u = 0;
    this.minU = 0;
    this.minUTime = 0;

    this.tSum = 0;
    this.maxT = 0;
    this.maxTTime = 0;

    this.lastDetected = false;
    this.lastDirection = 'increase';
  }

  /**
   * Updates Page-Hinkley test with a new observation.
   * 
   * @param {number} value - Observed metric value
   * @returns {{
   *   detected: boolean,
   *   method: 'page-hinkley',
   *   statistic: number,
   *   threshold: number,
   *   direction: 'increase' | 'decrease',
   *   changePoint?: number
   * }} Detection result
   */
  update(value) {
    assertFiniteNumber(value, 'PageHinkleyDetector.update: value');

    this.t += 1;
    this.mean += (value - this.mean) / this.t;

    // Upward shift detection
    this.u += (value - this.mean - this.delta);
    if (this.u < this.minU) {
      this.minU = this.u;
      this.minUTime = this.t;
    }
    const phPlus = this.u - this.minU;

    // Downward shift detection
    this.tSum += (value - this.mean + this.delta);
    if (this.tSum > this.maxT) {
      this.maxT = this.tSum;
      this.maxTTime = this.t;
    }
    const phMinus = this.maxT - this.tSum;

    let detected = false;
    let direction = 'increase';
    let statistic = phPlus;
    let changePoint = this.minUTime;

    if (this.t >= this.minSamples) {
      if (phPlus > this.threshold) {
        detected = true;
        direction = 'increase';
        statistic = phPlus;
        changePoint = this.minUTime;
      } else if (phMinus > this.threshold) {
        detected = true;
        direction = 'decrease';
        statistic = phMinus;
        changePoint = this.maxTTime;
      } else {
        statistic = Math.max(phPlus, phMinus);
      }
    }

    this.lastDetected = detected;
    this.lastDirection = direction;

    return {
      detected,
      method: 'page-hinkley',
      statistic,
      threshold: this.threshold,
      direction,
      changePoint: detected ? changePoint : undefined,
    };
  }

  /**
   * Resets Page-Hinkley state.
   */
  reset() {
    this.t = 0;
    this.mean = 0;
    this.u = 0;
    this.minU = 0;
    this.minUTime = 0;
    this.tSum = 0;
    this.maxT = 0;
    this.maxTTime = 0;
    this.lastDetected = false;
  }

  toJSON() {
    return {
      delta: this.delta,
      threshold: this.threshold,
      minSamples: this.minSamples,
      t: this.t,
      mean: this.mean,
      u: this.u,
      minU: this.minU,
      minUTime: this.minUTime,
      tSum: this.tSum,
      maxT: this.maxT,
      maxTTime: this.maxTTime,
      lastDetected: this.lastDetected,
      lastDirection: this.lastDirection,
    };
  }

  static fromJSON(data) {
    if (!data || typeof data !== 'object') return new PageHinkleyDetector();
    const inst = new PageHinkleyDetector(data);
    inst.t = data.t ?? 0;
    inst.mean = data.mean ?? 0;
    inst.u = data.u ?? 0;
    inst.minU = data.minU ?? 0;
    inst.minUTime = data.minUTime ?? 0;
    inst.tSum = data.tSum ?? 0;
    inst.maxT = data.maxT ?? 0;
    inst.maxTTime = data.maxTTime ?? 0;
    inst.lastDetected = data.lastDetected ?? false;
    inst.lastDirection = data.lastDirection ?? 'increase';
    return inst;
  }
}

// ===========================================================================
// 6. ActionMonitor Main Class
// ===========================================================================

/**
 * ActionMonitor: Real-time action monitor for AI mathematical substrate.
 * 
 * Tracks AI actions during and after execution, recording statistical moments via
 * Welford's algorithm, detecting statistical anomalies (Z-Score, IQR, Hard Bounds),
 * identifying distributional concept drift (CUSUM, EWMA, Page-Hinkley), and tracking
 * rolling performance, cost, and throughput metrics in real time.
 */
export class ActionMonitor {
  /**
   * Constructs ActionMonitor with validated configuration.
   * 
   * @param {z.input<typeof MonitorConfigSchema>} [config={}] - Monitoring configuration
   */
  constructor(config = {}) {
    this.config = MonitorConfigSchema.parse(config ?? {});

    // Active in-flight actions map: actionId -> { actionId, actionType, startTime, hrStartTime }
    this.inFlightActions = new Map();

    // Streaming accumulators: actionType -> Map<metricName, WelfordAccumulator>
    this.accumulators = new Map();

    // Non-parametric rolling windows: actionType -> Map<metricName, RollingWindow>
    this.rollingWindows = new Map();

    // Drift detectors: actionType -> Map<metricName, CusumDetector>
    this.cusumDetectors = new Map();
    // actionType -> Map<metricName, EwmaDetector>
    this.ewmaDetectors = new Map();
    // actionType -> Map<metricName, PageHinkleyDetector>
    this.phDetectors = new Map();

    // Historical anomaly registry (bounded queue)
    this.anomalies = [];

    // Rolling performance trackers per actionType
    this.recentSuccesses = new Map(); // actionType -> RollingWindow (1 for success, 0 for failure)
    this.recentExecutionTimes = new Map(); // actionType -> RollingWindow (duration ms)

    // Throughput tracking (sliding window of completion timestamps)
    this.completedActionTimestamps = [];
    this.completedTimestampsByType = new Map(); // actionType -> number[]

    // Global performance aggregates
    this.totalCost = 0;
    this.costByActionType = new Map();
    this.completedActionsCount = 0;
    this.completedByTypeCount = new Map();

    log.debug('ActionMonitor initialized', {
      zScoreThreshold: this.config.zScoreThreshold,
      iqrMultiplier: this.config.iqrMultiplier,
    });
  }

  // -------------------------------------------------------------------------
  // Lifecycle: Action Execution Tracking
  // -------------------------------------------------------------------------

  /**
   * Begins monitoring an action execution.
   * 
   * @param {string} actionId - Unique identifier for the action
   * @param {string} actionType - Categorical action type (e.g. 'TOOL_CALL', 'LLM_INFERENCE')
   * @returns {{ actionId: string, actionType: string, startTime: number }} Registered action descriptor
   */
  startAction(actionId, actionType) {
    if (!actionId || typeof actionId !== 'string') {
      throw new TypeError(`ActionMonitor.startAction requires non-empty string actionId, got: ${actionId}`);
    }
    if (!actionType || typeof actionType !== 'string') {
      throw new TypeError(`ActionMonitor.startAction requires non-empty string actionType, got: ${actionType}`);
    }

    if (this.inFlightActions.has(actionId)) {
      log.warn(`Action "${actionId}" was already started. Overwriting previous in-flight registration.`);
    }

    const hrStartTime = typeof process !== 'undefined' && process.hrtime ? process.hrtime() : null;
    const actionRecord = {
      actionId,
      actionType,
      startTime: Date.now(),
      hrStartTime,
    };

    this.inFlightActions.set(actionId, actionRecord);
    return {
      actionId,
      actionType,
      startTime: actionRecord.startTime,
    };
  }

  /**
   * Concludes monitoring of an action execution, updating accumulators, evaluating
   * anomalies, and updating drift and performance tracking metrics.
   * 
   * @param {string} actionId - Unique identifier for the action
   * @param {z.input<typeof ActionResultInputSchema>} [result={}] - Execution outcome payload
   * @returns {{
   *   actionId: string,
   *   actionType: string,
   *   durationMs: number,
   *   metrics: {
   *     executionTimeMs: number,
   *     cost: number,
   *     confidence: number,
   *     utility: number,
   *     successRate: number
   *   },
   *   anomalies: z.infer<typeof AnomalySchema>[],
   *   driftWarnings: z.infer<typeof DriftResultSchema>[]
   * }} Computed execution metrics and anomaly report
   */
  endAction(actionId, result = {}) {
    if (!actionId || typeof actionId !== 'string') {
      throw new TypeError(`ActionMonitor.endAction requires non-empty string actionId, got: ${actionId}`);
    }

    const parsedResult = ActionResultInputSchema.parse(result ?? {});
    const inFlight = this.inFlightActions.get(actionId);

    let actionType = 'DEFAULT';
    let computedDurationMs = 0;

    if (inFlight) {
      this.inFlightActions.delete(actionId);
      actionType = inFlight.actionType;

      if (parsedResult.executionTimeMs !== undefined) {
        computedDurationMs = Math.max(0, parsedResult.executionTimeMs);
      } else if (inFlight.hrStartTime && typeof process !== 'undefined' && process.hrtime) {
        const diff = process.hrtime(inFlight.hrStartTime);
        computedDurationMs = Math.max(0, diff[0] * 1e3 + diff[1] / 1e6);
      } else {
        computedDurationMs = Math.max(0, Date.now() - inFlight.startTime);
      }
    } else {
      log.warn(`Action "${actionId}" was not found in inFlight actions. Using provided or fallback parameters.`);
      computedDurationMs = parsedResult.executionTimeMs ?? 0;
      if (parsedResult.metadata && typeof parsedResult.metadata.actionType === 'string') {
        actionType = parsedResult.metadata.actionType;
      }
    }

    // Standard metrics mapping
    const metricsToRecord = {
      executionTimeMs: computedDurationMs,
      cost: Math.max(0, parsedResult.cost ?? 0),
      confidence: clamp(parsedResult.confidence ?? 1.0, 0, 1),
      utility: Number.isFinite(parsedResult.utility) ? parsedResult.utility : 0,
      successRate: parsedResult.success ? 1 : 0,
      ...parsedResult.metrics,
    };

    const actionAnomalies = [];
    const actionDriftWarnings = [];
    const now = Date.now();

    // Record each metric
    for (const [metricName, metricValue] of Object.entries(metricsToRecord)) {
      if (!Number.isFinite(metricValue)) continue;

      const acc = this._getOrCreateAccumulator(actionType, metricName);
      const win = this._getOrCreateRollingWindow(actionType, metricName);

      // 1. Check for anomaly against existing baseline distribution BEFORE update
      const anomaliesFound = this._evaluateAnomalies(
        actionId,
        actionType,
        metricName,
        metricValue,
        acc,
        win,
        now
      );
      if (anomaliesFound.length > 0) {
        actionAnomalies.push(...anomaliesFound);
        this._recordAnomalies(anomaliesFound);
      }

      // 2. Update Welford accumulator and rolling window
      acc.update(metricValue);
      win.push(metricValue);

      // 3. Update sequential drift detectors (CUSUM, EWMA, Page-Hinkley)
      const driftResults = this._updateDriftDetectors(actionType, metricName, metricValue, acc);
      for (const drift of driftResults) {
        if (drift.detected) {
          actionDriftWarnings.push({
            ...drift,
            actionType,
            metric: metricName,
          });
        }
      }
    }

    // Performance tracking updates
    this.completedActionsCount += 1;
    this.completedActionTimestamps.push(now);

    const typeCount = this.completedByTypeCount.get(actionType) ?? 0;
    this.completedByTypeCount.set(actionType, typeCount + 1);

    const typeTimestamps = this._getOrCreateTypeTimestamps(actionType);
    typeTimestamps.push(now);

    // Cost tracking
    const cost = metricsToRecord.cost;
    this.totalCost += cost;
    const currentTypeCost = this.costByActionType.get(actionType) ?? 0;
    this.costByActionType.set(actionType, currentTypeCost + cost);

    // Rolling success & duration windows
    const successWin = this._getOrCreateSuccessWindow(actionType);
    successWin.push(parsedResult.success ? 1 : 0);

    const execWin = this._getOrCreateExecWindow(actionType);
    execWin.push(computedDurationMs);

    // Prune stale timestamps to bound memory
    this._pruneTimestamps(now);

    return {
      actionId,
      actionType,
      durationMs: computedDurationMs,
      metrics: metricsToRecord,
      anomalies: actionAnomalies,
      driftWarnings: actionDriftWarnings,
    };
  }

  /**
   * Records an arbitrary metric for a given action type.
   * 
   * @param {string} actionType - Categorical action type
   * @param {string} metricName - Name of the metric (e.g. 'tokenCount', 'memoryMb')
   * @param {number} value - Numeric observation
   * @param {string} [actionId=null] - Optional associated action ID
   * @returns {{
   *   actionType: string,
   *   metric: string,
   *   value: number,
   *   statistics: {
   *     count: number,
   *     mean: number,
   *     variance: number,
   *     stddev: number,
   *     min: number,
   *     max: number
   *   },
   *   anomalies: z.infer<typeof AnomalySchema>[],
   *   drift: z.infer<typeof DriftResultSchema>[]
   * }} Result of metric recording
   */
  recordMetric(actionType, metricName, value, actionId = null) {
    if (!actionType || typeof actionType !== 'string') {
      throw new TypeError(`ActionMonitor.recordMetric requires non-empty string actionType, got: ${actionType}`);
    }
    if (!metricName || typeof metricName !== 'string') {
      throw new TypeError(`ActionMonitor.recordMetric requires non-empty string metricName, got: ${metricName}`);
    }
    assertFiniteNumber(value, `ActionMonitor.recordMetric: ${metricName}`);

    const id = actionId || `metric_${randomUUID()}`;
    const now = Date.now();

    const acc = this._getOrCreateAccumulator(actionType, metricName);
    const win = this._getOrCreateRollingWindow(actionType, metricName);

    // Anomaly evaluation before distribution shift
    const anomaliesFound = this._evaluateAnomalies(
      id,
      actionType,
      metricName,
      value,
      acc,
      win,
      now
    );
    if (anomaliesFound.length > 0) {
      this._recordAnomalies(anomaliesFound);
    }

    // Accumulation
    acc.update(value);
    win.push(value);

    // Drift evaluation
    const driftResults = this._updateDriftDetectors(actionType, metricName, value, acc);

    return {
      actionType,
      metric: metricName,
      value,
      statistics: {
        count: acc.count(),
        mean: acc.mean(),
        variance: acc.variance(true),
        stddev: acc.stddev(true),
        min: acc.min(),
        max: acc.max(),
      },
      anomalies: anomaliesFound,
      drift: driftResults,
    };
  }

  // -------------------------------------------------------------------------
  // Statistics & Telemetry
  // -------------------------------------------------------------------------

  /**
   * Retrieves running statistics computed via Welford's algorithm and rolling windows.
   * 
   * If actionType is provided, returns statistics for that specific action type.
   * If omitted, returns global statistics alongside breakdown by action type.
   * 
   * @param {string} [actionType] - Optional action type filter
   * @returns {object} Statistical summary
   */
  getStatistics(actionType) {
    const now = Date.now();

    if (actionType) {
      return this._getActionTypeStatistics(actionType, now);
    }

    // Global summary
    const typeSummaries = {};
    for (const type of this._getAllActionTypes()) {
      typeSummaries[type] = this._getActionTypeStatistics(type, now);
    }

    const overallThroughput = this._computeThroughput(this.completedActionTimestamps, now);

    // Global success rate
    let totalSuccessCount = 0;
    let totalCompleted = 0;
    for (const [type, count] of this.completedByTypeCount.entries()) {
      const typeAcc = this.accumulators.get(type)?.get('successRate');
      if (typeAcc) {
        totalSuccessCount += typeAcc.sum();
        totalCompleted += typeAcc.count();
      } else {
        totalCompleted += count;
      }
    }
    const globalSuccessRate = totalCompleted > 0 ? clamp(totalSuccessCount / totalCompleted, 0, 1) : 1.0;

    return {
      global: {
        totalActions: this.completedActionsCount,
        inFlightCount: this.inFlightActions.size,
        totalCost: this.totalCost,
        throughputActionsPerMinute: overallThroughput,
        overallSuccessRate: globalSuccessRate,
        totalAnomaliesCount: this.anomalies.length,
      },
      actionTypes: typeSummaries,
    };
  }

  /**
   * Retrieves detected anomalies with optional filtering.
   * 
   * @param {{
   *   actionType?: string,
   *   metric?: string,
   *   severity?: 'low' | 'medium' | 'high' | 'critical',
   *   method?: 'z-score' | 'iqr' | 'threshold',
   *   since?: number,
   *   limit?: number
   * }} [options={}] - Filter criteria
   * @returns {z.infer<typeof AnomalySchema>[]} Filtered anomaly records
   */
  getAnomalies(options = {}) {
    let filtered = this.anomalies;

    if (options.actionType) {
      filtered = filtered.filter((a) => a.actionType === options.actionType);
    }
    if (options.metric) {
      filtered = filtered.filter((a) => a.metric === options.metric);
    }
    if (options.severity) {
      filtered = filtered.filter((a) => a.severity === options.severity);
    }
    if (options.method) {
      filtered = filtered.filter((a) => a.method === options.method);
    }
    if (Number.isFinite(options.since)) {
      filtered = filtered.filter((a) => a.timestamp >= options.since);
    }

    const limit = options.limit && options.limit > 0 ? options.limit : 100;
    return filtered.slice(-limit);
  }

  /**
   * Generates a comprehensive drift report across tracked metrics.
   * 
   * @param {{
   *   actionType?: string,
   *   metric?: string,
   *   method?: 'cusum' | 'ewma' | 'page-hinkley'
   * }} [options={}] - Filter criteria
   * @returns {{
   *   timestamp: number,
   *   detected: boolean,
   *   totalChecks: number,
   *   activeDriftsCount: number,
   *   results: z.infer<typeof DriftResultSchema>[]
   * }} Drift analysis report
   */
  getDriftReport(options = {}) {
    const results = [];
    let anyDetected = false;

    for (const [type, metricMap] of this.cusumDetectors.entries()) {
      if (options.actionType && type !== options.actionType) continue;

      for (const [metric, cusum] of metricMap.entries()) {
        if (options.metric && metric !== options.metric) continue;

        const acc = this.accumulators.get(type)?.get(metric);
        const baselineMean = acc ? acc.mean() : 0;
        const baselineStd = acc ? acc.stddev(true) : 0;

        // CUSUM
        if (!options.method || options.method === 'cusum') {
          const res = {
            detected: cusum.lastDetected,
            method: 'cusum',
            statistic: cusum.sPlus > cusum.thresholdMultiplier * (baselineStd || 1)
              ? cusum.sPlus
              : Math.max(cusum.sPlus, cusum.sMinus),
            threshold: cusum.thresholdMultiplier * Math.max(1e-6, baselineStd),
            direction: cusum.lastDirection,
            changePoint: cusum.lastDetected
              ? (cusum.lastDirection === 'increase' ? cusum.changePointPlus : cusum.changePointMinus)
              : undefined,
            metric,
            actionType: type,
            baselineMean,
            baselineStd,
            currentMean: baselineMean,
          };
          if (res.detected) anyDetected = true;
          results.push(res);
        }

        // EWMA
        if (!options.method || options.method === 'ewma') {
          const ewma = this.ewmaDetectors.get(type)?.get(metric);
          if (ewma) {
            const res = {
              detected: ewma.lastDetected,
              method: 'ewma',
              statistic: ewma.z ?? baselineMean,
              threshold: baselineMean + ewma.lMultiplier * baselineStd,
              direction: ewma.lastDirection,
              changePoint: ewma.lastDetected ? ewma.t : undefined,
              metric,
              actionType: type,
              baselineMean,
              baselineStd,
              currentMean: ewma.z ?? baselineMean,
            };
            if (res.detected) anyDetected = true;
            results.push(res);
          }
        }

        // Page-Hinkley
        if (!options.method || options.method === 'page-hinkley') {
          const ph = this.phDetectors.get(type)?.get(metric);
          if (ph) {
            const res = {
              detected: ph.lastDetected,
              method: 'page-hinkley',
              statistic: Math.max(ph.u - ph.minU, ph.maxT - ph.tSum),
              threshold: ph.threshold,
              direction: ph.lastDirection,
              changePoint: ph.lastDetected
                ? (ph.lastDirection === 'increase' ? ph.minUTime : ph.maxTTime)
                : undefined,
              metric,
              actionType: type,
              baselineMean,
              baselineStd,
              currentMean: ph.mean,
            };
            if (res.detected) anyDetected = true;
            results.push(res);
          }
        }
      }
    }

    const activeDriftsCount = results.filter((r) => r.detected).length;

    return {
      timestamp: Date.now(),
      detected: anyDetected,
      totalChecks: results.length,
      activeDriftsCount,
      results,
    };
  }

  /**
   * Clears all internal monitor state, accumulators, and logs.
   */
  reset() {
    this.inFlightActions.clear();
    this.accumulators.clear();
    this.rollingWindows.clear();
    this.cusumDetectors.clear();
    this.ewmaDetectors.clear();
    this.phDetectors.clear();
    this.anomalies = [];
    this.recentSuccesses.clear();
    this.recentExecutionTimes.clear();
    this.completedActionTimestamps = [];
    this.completedTimestampsByType.clear();
    this.totalCost = 0;
    this.costByActionType.clear();
    this.completedActionsCount = 0;
    this.completedByTypeCount.clear();
    log.debug('ActionMonitor reset completed');
  }

  // -------------------------------------------------------------------------
  // Serialization & Persistence
  // -------------------------------------------------------------------------

  /**
   * Serializes ActionMonitor state to plain JSON-compatible object.
   * 
   * @returns {object} Serialized monitor state
   */
  toJSON() {
    const serializedAccumulators = {};
    for (const [type, metricMap] of this.accumulators.entries()) {
      serializedAccumulators[type] = {};
      for (const [metric, acc] of metricMap.entries()) {
        serializedAccumulators[type][metric] = acc.toJSON();
      }
    }

    const serializedWindows = {};
    for (const [type, metricMap] of this.rollingWindows.entries()) {
      serializedWindows[type] = {};
      for (const [metric, win] of metricMap.entries()) {
        serializedWindows[type][metric] = win.toJSON();
      }
    }

    const serializedCusum = {};
    for (const [type, metricMap] of this.cusumDetectors.entries()) {
      serializedCusum[type] = {};
      for (const [metric, det] of metricMap.entries()) {
        serializedCusum[type][metric] = det.toJSON();
      }
    }

    const serializedEwma = {};
    for (const [type, metricMap] of this.ewmaDetectors.entries()) {
      serializedEwma[type] = {};
      for (const [metric, det] of metricMap.entries()) {
        serializedEwma[type][metric] = det.toJSON();
      }
    }

    const serializedPH = {};
    for (const [type, metricMap] of this.phDetectors.entries()) {
      serializedPH[type] = {};
      for (const [metric, det] of metricMap.entries()) {
        serializedPH[type][metric] = det.toJSON();
      }
    }

    const serializedRecentSuccess = {};
    for (const [type, win] of this.recentSuccesses.entries()) {
      serializedRecentSuccess[type] = win.toJSON();
    }

    const serializedRecentExec = {};
    for (const [type, win] of this.recentExecutionTimes.entries()) {
      serializedRecentExec[type] = win.toJSON();
    }

    return {
      version: 2,
      config: this.config,
      totalCost: this.totalCost,
      completedActionsCount: this.completedActionsCount,
      costByActionType: Object.fromEntries(this.costByActionType),
      completedByTypeCount: Object.fromEntries(this.completedByTypeCount),
      accumulators: serializedAccumulators,
      rollingWindows: serializedWindows,
      cusumDetectors: serializedCusum,
      ewmaDetectors: serializedEwma,
      phDetectors: serializedPH,
      recentSuccesses: serializedRecentSuccess,
      recentExecutionTimes: serializedRecentExec,
      anomalies: [...this.anomalies],
    };
  }

  /**
   * Reconstitutes ActionMonitor from serialized state.
   * 
   * @param {unknown} data - Serialized state object
   * @param {z.input<typeof MonitorConfigSchema>} [configOverrides={}] - Optional config overrides
   * @returns {ActionMonitor} Restored ActionMonitor instance
   */
  static fromJSON(data, configOverrides = {}) {
    if (!data || typeof data !== 'object') {
      return new ActionMonitor(configOverrides);
    }

    const mergedConfig = {
      ...(data.config || {}),
      ...(configOverrides || {}),
    };
    const monitor = new ActionMonitor(mergedConfig);

    monitor.totalCost = Number.isFinite(data.totalCost) ? data.totalCost : 0;
    monitor.completedActionsCount = Number.isFinite(data.completedActionsCount)
      ? data.completedActionsCount
      : 0;

    if (data.costByActionType && typeof data.costByActionType === 'object') {
      for (const [type, cost] of Object.entries(data.costByActionType)) {
        if (Number.isFinite(cost)) monitor.costByActionType.set(type, cost);
      }
    }

    if (data.completedByTypeCount && typeof data.completedByTypeCount === 'object') {
      for (const [type, count] of Object.entries(data.completedByTypeCount)) {
        if (Number.isFinite(count)) monitor.completedByTypeCount.set(type, count);
      }
    }

    if (data.accumulators && typeof data.accumulators === 'object') {
      for (const [type, metrics] of Object.entries(data.accumulators)) {
        if (metrics && typeof metrics === 'object') {
          for (const [metric, accData] of Object.entries(metrics)) {
            monitor._getOrCreateAccumulator(type, metric);
            monitor.accumulators.get(type).set(metric, WelfordAccumulator.fromJSON(accData));
          }
        }
      }
    }

    if (data.rollingWindows && typeof data.rollingWindows === 'object') {
      for (const [type, metrics] of Object.entries(data.rollingWindows)) {
        if (metrics && typeof metrics === 'object') {
          for (const [metric, winData] of Object.entries(metrics)) {
            monitor._getOrCreateRollingWindow(type, metric);
            monitor.rollingWindows.get(type).set(metric, RollingWindow.fromJSON(winData));
          }
        }
      }
    }

    if (data.cusumDetectors && typeof data.cusumDetectors === 'object') {
      for (const [type, metrics] of Object.entries(data.cusumDetectors)) {
        if (metrics && typeof metrics === 'object') {
          for (const [metric, detData] of Object.entries(metrics)) {
            monitor._getOrCreateCusum(type, metric);
            monitor.cusumDetectors.get(type).set(metric, CusumDetector.fromJSON(detData));
          }
        }
      }
    }

    if (data.ewmaDetectors && typeof data.ewmaDetectors === 'object') {
      for (const [type, metrics] of Object.entries(data.ewmaDetectors)) {
        if (metrics && typeof metrics === 'object') {
          for (const [metric, detData] of Object.entries(metrics)) {
            monitor._getOrCreateEwma(type, metric);
            monitor.ewmaDetectors.get(type).set(metric, EwmaDetector.fromJSON(detData));
          }
        }
      }
    }

    if (data.phDetectors && typeof data.phDetectors === 'object') {
      for (const [type, metrics] of Object.entries(data.phDetectors)) {
        if (metrics && typeof metrics === 'object') {
          for (const [metric, detData] of Object.entries(metrics)) {
            monitor._getOrCreatePH(type, metric);
            monitor.phDetectors.get(type).set(metric, PageHinkleyDetector.fromJSON(detData));
          }
        }
      }
    }

    if (data.recentSuccesses && typeof data.recentSuccesses === 'object') {
      for (const [type, winData] of Object.entries(data.recentSuccesses)) {
        monitor.recentSuccesses.set(type, RollingWindow.fromJSON(winData));
      }
    }

    if (data.recentExecutionTimes && typeof data.recentExecutionTimes === 'object') {
      for (const [type, winData] of Object.entries(data.recentExecutionTimes)) {
        monitor.recentExecutionTimes.set(type, RollingWindow.fromJSON(winData));
      }
    }

    if (Array.isArray(data.anomalies)) {
      monitor.anomalies = data.anomalies.filter((a) => {
        try {
          AnomalySchema.parse(a);
          return true;
        } catch {
          return false;
        }
      });
    }

    return monitor;
  }

  // -------------------------------------------------------------------------
  // Internal Helpers & Anomaly / Drift Evaluation
  // -------------------------------------------------------------------------

  /**
   * Evaluates all anomaly detection strategies (Z-score, IQR, Threshold) for a candidate observation.
   * 
   * @private
   */
  _evaluateAnomalies(actionId, actionType, metric, value, accumulator, window, timestamp) {
    const anomalies = [];
    const minSamples = this.config.minSamplesForAnomaly;

    const currentCount = accumulator.count();
    const currentMean = accumulator.mean();
    const currentStd = accumulator.stddev(true);

    // 1. Z-Score Anomaly Detection
    if (currentCount >= minSamples && currentStd > 1e-9) {
      const zScore = (value - currentMean) / currentStd;
      const absZ = Math.abs(zScore);

      if (absZ > this.config.zScoreThreshold) {
        let severity = 'medium';
        if (absZ >= 4.5) {
          severity = 'critical';
        } else if (absZ >= 3.5) {
          severity = 'high';
        }

        const anomaly = {
          actionId,
          actionType,
          metric,
          value,
          expectedMean: currentMean,
          expectedStd: currentStd,
          zScore,
          severity,
          method: 'z-score',
          message: `Metric "${metric}" value ${value.toFixed(4)} deviates by ${zScore.toFixed(2)} sigma from mean ${currentMean.toFixed(4)}`,
          timestamp,
          details: {
            zScoreThreshold: this.config.zScoreThreshold,
            count: currentCount,
          },
        };
        anomalies.push(anomaly);
      }
    }

    // 2. Non-Parametric IQR Anomaly Detection (Tukey's Fences)
    if (window.count() >= 8) {
      const fences = window.fences(this.config.iqrMultiplier);
      if (fences.iqr > 1e-9) {
        if (value < fences.lower || value > fences.upper) {
          const outerFences = window.fences(this.config.iqrMultiplier * 2.0);
          const isOuter = value < outerFences.lower || value > outerFences.upper;
          const severity = isOuter ? 'critical' : 'high';

          const zApprox = currentStd > 1e-9 ? (value - currentMean) / currentStd : 0;
          const anomaly = {
            actionId,
            actionType,
            metric,
            value,
            expectedMean: currentMean,
            expectedStd: currentStd,
            zScore: zApprox,
            severity,
            method: 'iqr',
            message: `Metric "${metric}" value ${value.toFixed(4)} falls outside IQR fences [${fences.lower.toFixed(4)}, ${fences.upper.toFixed(4)}]`,
            timestamp,
            details: {
              q1: fences.q1,
              q3: fences.q3,
              iqr: fences.iqr,
              multiplier: this.config.iqrMultiplier,
            },
          };
          anomalies.push(anomaly);
        }
      }
    }

    // 3. Absolute Hard Threshold Detection
    const thresholdConstraint = this.config.thresholds[metric];
    if (thresholdConstraint) {
      let violated = false;
      let limitValue = 0;
      let violationDirection = 'upper';

      if (thresholdConstraint.max !== undefined && value > thresholdConstraint.max) {
        violated = true;
        limitValue = thresholdConstraint.max;
        violationDirection = 'upper';
      } else if (thresholdConstraint.min !== undefined && value < thresholdConstraint.min) {
        violated = true;
        limitValue = thresholdConstraint.min;
        violationDirection = 'lower';
      }

      if (violated) {
        const excess = Math.abs(value - limitValue);
        const margin = Math.abs(limitValue) > 1e-9 ? excess / Math.abs(limitValue) : excess;
        const severity = margin > 0.5 ? 'critical' : 'high';
        const zApprox = currentStd > 1e-9 ? (value - currentMean) / currentStd : 0;

        const anomaly = {
          actionId,
          actionType,
          metric,
          value,
          expectedMean: currentMean,
          expectedStd: currentStd,
          zScore: zApprox,
          severity,
          method: 'threshold',
          message: `Metric "${metric}" value ${value.toFixed(4)} violated ${violationDirection} threshold of ${limitValue}`,
          timestamp,
          details: {
            threshold: thresholdConstraint,
            margin,
          },
        };
        anomalies.push(anomaly);
      }
    }

    return anomalies;
  }

  /**
   * Appends anomalies to internal log, bounding queue size.
   * 
   * @private
   */
  _recordAnomalies(anomalies) {
    for (const anom of anomalies) {
      this.anomalies.push(anom);
      if (anom.severity === 'critical') {
        log.error(`[CRITICAL ANOMALY] ${anom.actionType}:${anom.metric} (${anom.method})`, anom);
      } else {
        log.warn(`[ANOMALY] ${anom.actionType}:${anom.metric} (${anom.method})`, anom);
      }
    }

    if (this.anomalies.length > this.config.maxAnomalyLogSize) {
      const overflow = this.anomalies.length - this.config.maxAnomalyLogSize;
      this.anomalies.splice(0, overflow);
    }
  }

  /**
   * Updates all three drift detectors (CUSUM, EWMA, Page-Hinkley).
   * 
   * @private
   */
  _updateDriftDetectors(actionType, metric, value, accumulator) {
    const cusum = this._getOrCreateCusum(actionType, metric);
    const ewma = this._getOrCreateEwma(actionType, metric);
    const ph = this._getOrCreatePH(actionType, metric);

    const baselineMean = accumulator.mean();
    const baselineStd = accumulator.stddev(true);

    const cusumRes = cusum.update(value, baselineMean, baselineStd);
    const ewmaRes = ewma.update(value, baselineMean, baselineStd);
    const phRes = ph.update(value);

    return [cusumRes, ewmaRes, phRes];
  }

  /**
   * Computes comprehensive statistics for a single action type.
   * 
   * @private
   */
  _getActionTypeStatistics(actionType, now) {
    const metricsSummary = {};
    const typeAccumulators = this.accumulators.get(actionType);
    const typeWindows = this.rollingWindows.get(actionType);

    if (typeAccumulators) {
      for (const [metric, acc] of typeAccumulators.entries()) {
        const win = typeWindows?.get(metric);
        metricsSummary[metric] = {
          mean: acc.mean(),
          variance: acc.variance(true),
          stddev: acc.stddev(true),
          min: acc.min(),
          max: acc.max(),
          count: acc.count(),
          sum: acc.sum(),
          p25: win ? win.q1() : null,
          median: win ? win.median() : null,
          p75: win ? win.q3() : null,
          iqr: win ? win.iqr() : null,
        };
      }
    }

    // Success rates
    const successAcc = typeAccumulators?.get('successRate');
    const cumulativeSuccessRate = successAcc ? clamp(successAcc.mean(), 0, 1) : 1.0;
    const successWin = this.recentSuccesses.get(actionType);
    const rollingSuccessRate = successWin && successWin.count() > 0 ? clamp(successWin.mean(), 0, 1) : cumulativeSuccessRate;

    // Execution time trend
    const execAcc = typeAccumulators?.get('executionTimeMs');
    const execWin = this.recentExecutionTimes.get(actionType);
    const longTermExecMean = execAcc ? execAcc.mean() : 0;
    const rollingExecMean = execWin && execWin.count() > 0 ? execWin.mean() : longTermExecMean;
    const trendRatio = longTermExecMean > 1e-6 ? rollingExecMean / longTermExecMean : 1.0;

    let trendStatus = 'stable';
    if (trendRatio > 1.15) {
      trendStatus = 'degrading';
    } else if (trendRatio < 0.85) {
      trendStatus = 'improving';
    }

    // Throughput
    const timestamps = this.completedTimestampsByType.get(actionType) || [];
    const throughput = this._computeThroughput(timestamps, now);

    return {
      actionType,
      actionCount: this.completedByTypeCount.get(actionType) ?? 0,
      totalCost: this.costByActionType.get(actionType) ?? 0,
      throughputActionsPerMinute: throughput,
      performance: {
        successRate: cumulativeSuccessRate,
        rollingSuccessRate,
        executionTimeTrend: {
          longTermMeanMs: longTermExecMean,
          rollingMeanMs: rollingExecMean,
          ratio: trendRatio,
          status: trendStatus,
        },
      },
      metrics: metricsSummary,
    };
  }

  /**
   * Computes actions per minute rate over throughputWindowMs.
   * 
   * @private
   */
  _computeThroughput(timestamps, now) {
    if (!timestamps || timestamps.length === 0) return 0;
    const windowMs = this.config.throughputWindowMs;
    const cutoff = now - windowMs;

    let count = 0;
    let oldestInWindow = now;
    for (let i = timestamps.length - 1; i >= 0; i--) {
      const ts = timestamps[i];
      if (ts >= cutoff) {
        count += 1;
        if (ts < oldestInWindow) oldestInWindow = ts;
      } else {
        break;
      }
    }

    if (count === 0) return 0;
    const elapsedMs = Math.max(1000, now - oldestInWindow);
    const elapsedMinutes = elapsedMs / 60000;
    return count / elapsedMinutes;
  }

  /**
   * Prunes completion timestamps older than twice throughput window to prevent memory leaks.
   * 
   * @private
   */
  _pruneTimestamps(now) {
    const maxAge = this.config.throughputWindowMs * 2;
    const cutoff = now - maxAge;

    while (this.completedActionTimestamps.length > 0 && this.completedActionTimestamps[0] < cutoff) {
      this.completedActionTimestamps.shift();
    }

    for (const [type, arr] of this.completedTimestampsByType.entries()) {
      while (arr.length > 0 && arr[0] < cutoff) {
        arr.shift();
      }
    }
  }

  /**
   * Collects all distinct action types seen.
   * 
   * @private
   */
  _getAllActionTypes() {
    const types = new Set();
    for (const t of this.accumulators.keys()) types.add(t);
    for (const t of this.completedByTypeCount.keys()) types.add(t);
    for (const item of this.inFlightActions.values()) types.add(item.actionType);
    return Array.from(types);
  }

  // -------------------------------------------------------------------------
  // Internal Lazy Instantiators
  // -------------------------------------------------------------------------

  _getOrCreateAccumulator(actionType, metric) {
    let map = this.accumulators.get(actionType);
    if (!map) {
      map = new Map();
      this.accumulators.set(actionType, map);
    }
    let acc = map.get(metric);
    if (!acc) {
      acc = new WelfordAccumulator();
      map.set(metric, acc);
    }
    return acc;
  }

  _getOrCreateRollingWindow(actionType, metric) {
    let map = this.rollingWindows.get(actionType);
    if (!map) {
      map = new Map();
      this.rollingWindows.set(actionType, map);
    }
    let win = map.get(metric);
    if (!win) {
      win = new RollingWindow(this.config.iqrWindowSize);
      map.set(metric, win);
    }
    return win;
  }

  _getOrCreateCusum(actionType, metric) {
    let map = this.cusumDetectors.get(actionType);
    if (!map) {
      map = new Map();
      this.cusumDetectors.set(actionType, map);
    }
    let det = map.get(metric);
    if (!det) {
      det = new CusumDetector(this.config.cusum);
      map.set(metric, det);
    }
    return det;
  }

  _getOrCreateEwma(actionType, metric) {
    let map = this.ewmaDetectors.get(actionType);
    if (!map) {
      map = new Map();
      this.ewmaDetectors.set(actionType, map);
    }
    let det = map.get(metric);
    if (!det) {
      det = new EwmaDetector(this.config.ewma);
      map.set(metric, det);
    }
    return det;
  }

  _getOrCreatePH(actionType, metric) {
    let map = this.phDetectors.get(actionType);
    if (!map) {
      map = new Map();
      this.phDetectors.set(actionType, map);
    }
    let det = map.get(metric);
    if (!det) {
      det = new PageHinkleyDetector(this.config.pageHinkley);
      map.set(metric, det);
    }
    return det;
  }

  _getOrCreateSuccessWindow(actionType) {
    let win = this.recentSuccesses.get(actionType);
    if (!win) {
      win = new RollingWindow(this.config.rollingWindowSize);
      this.recentSuccesses.set(actionType, win);
    }
    return win;
  }

  _getOrCreateExecWindow(actionType) {
    let win = this.recentExecutionTimes.get(actionType);
    if (!win) {
      win = new RollingWindow(this.config.rollingWindowSize);
      this.recentExecutionTimes.set(actionType, win);
    }
    return win;
  }

  _getOrCreateTypeTimestamps(actionType) {
    let arr = this.completedTimestampsByType.get(actionType);
    if (!arr) {
      arr = [];
      this.completedTimestampsByType.set(actionType, arr);
    }
    return arr;
  }
}

export default ActionMonitor;
