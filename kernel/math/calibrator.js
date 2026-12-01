/**
 * Thinking Organism 2.0 — Mathematical Substrate: Continuous Calibration Tracker
 * 
 * Epistemological & Neuroscience Foundations:
 * Modeled after the metacognitive reality-monitoring and epistemic self-calibration
 * circuits of the anterior prefrontal cortex (aPFC / Brodmann Area 10) and anterior
 * cingulate cortex (ACC) (Fleming et al., 2012; Yeung & Summerfield, 2012).
 * 
 * Biological reality monitoring continuously correlates subjective confidence
 * representations against objective behavioral outcomes, preventing cognitive divergence,
 * delusional confirmation bias, and hallucinatory overconfidence. When prediction
 * accuracy degrades or environmental contingencies drift, ACC prediction error signals
 * elevate epistemic vigilance and trigger exploratory behavioral recalibration.
 * 
 * Formal Research Basis:
 * - Proper Scoring Rules: Strictly proper scoring rules for probability evaluation
 *   (Brier, 1950; Good, 1952; Gneiting & Raftery, 2007).
 * - Murphy's Brier Score Decomposition: Partitioning Brier score into Reliability,
 *   Resolution, and Climatological Uncertainty (Murphy, 1973).
 * - Expected Calibration Error (ECE) & Reliability Diagrams: Empirical binning and
 *   maximum calibration error for modern predictive systems (Guo et al., 2017;
 *   DeGroot & Fienberg, 1983; Niculescu-Mizil & Caruana, 2005).
 * - Cumulative Sum Control Chart (CUSUM): Sequential change-point detection for
 *   prediction scoring drift (Page, 1954; Montgomery, 2009).
 * - Exponentially Weighted Moving Average (EWMA): Time-discounted error tracking
 *   with dynamic variance limits (Roberts, 1959; Lucas & Saccucci, 1990).
 * - Two-Sample Kolmogorov-Smirnov Test: Non-parametric empirical distribution shift
 *   test with Stephens finite-sample correction (Kolmogorov, 1933; Smirnov, 1939;
 *   Stephens, 1970).
 */

import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { createLogger } from '../../src/shared/logger.js';

const log = createLogger('MATH:CALIBRATOR');

// ===========================================================================
// 1. Zod Schemas & Validation Contracts
// ===========================================================================

/**
 * Probability value bounded to closed interval [0, 1].
 */
export const ProbabilitySchema = z.number().min(0).max(1);

/**
 * Binary actual outcome (0 = failure/negative, 1 = success/positive).
 */
export const ActualOutcomeSchema = z.union([z.literal(0), z.literal(1)]);

/**
 * Single predictive hypothesis recorded by an agent or kernel component.
 */
export const PredictionSchema = z.object({
  id: z.string().min(1),
  probability: ProbabilitySchema,
  domain: z.string().default('default'),
  taskType: z.string().default('default'),
  timestamp: z.number().int().positive(),
  metadata: z.record(z.unknown()).default({}),
  actual: ActualOutcomeSchema.nullable().default(null),
  resolvedAt: z.number().int().positive().nullable().default(null),
}).strict();

/**
 * Input payload schema for recording a prediction.
 */
export const RecordPredictionInputSchema = z.object({
  id: z.string().min(1).optional(),
  probability: z.number(),
  domain: z.string().min(1).optional().default('default'),
  taskType: z.string().min(1).optional().default('default'),
  timestamp: z.number().int().positive().optional(),
  metadata: z.record(z.unknown()).optional().default({}),
});

/**
 * Single calibration bin data structure for reliability diagrams.
 */
export const CalibrationBinSchema = z.object({
  index: z.number().int().min(0).max(9),
  lower: z.number().min(0).max(1),
  upper: z.number().min(0).max(1),
  count: z.number().int().min(0),
  meanPrediction: z.number().nullable(),
  observedFrequency: z.number().nullable(),
  gap: z.number().nullable(),
}).strict();

/**
 * Reliability diagram payload for visualization.
 */
export const ReliabilityDiagramSchema = z.object({
  points: z.array(z.object({
    binIndex: z.number().int().min(0).max(9),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    count: z.number().int().min(1),
  }).strict()),
  idealLine: z.array(z.object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
  }).strict()),
}).strict();

/**
 * Sequential statistical drift diagnostics.
 */
export const DriftReportSchema = z.object({
  detected: z.boolean(),
  reasons: z.array(z.string()),
  cusum: z.object({
    score: z.number(),
    threshold: z.number(),
    targetMean: z.number(),
    slack: z.number(),
    exceeded: z.boolean(),
  }).strict(),
  ewma: z.object({
    currentEwma: z.number(),
    ucl: z.number(),
    baselineMean: z.number(),
    lambda: z.number(),
    exceeded: z.boolean(),
  }).strict(),
  kolmogorovSmirnov: z.object({
    statistic: z.number(),
    pValue: z.number(),
    alpha: z.number(),
    referenceSampleSize: z.number().int().min(0),
    recentSampleSize: z.number().int().min(0),
    driftDetected: z.boolean(),
  }).strict(),
}).strict();

/**
 * Epistemic calibration status classifications.
 */
export const CalibrationStatusSchema = z.enum([
  'WELL_CALIBRATED',
  'NEEDS_IMPROVEMENT',
  'POORLY_CALIBRATED',
  'INSUFFICIENT_DATA',
  'DRIFT_DETECTED',
]);

/**
 * Comprehensive calibration report schema.
 */
export const CalibrationReportSchema = z.object({
  domain: z.string(),
  taskType: z.string().nullable().optional(),
  windowSize: z.number().int().positive(),
  totalRecorded: z.number().int().min(0),
  resolvedCount: z.number().int().min(0),
  unresolvedCount: z.number().int().min(0),
  brierScore: z.number().nullable(),
  logLoss: z.number().nullable(),
  expectedCalibrationError: z.number().nullable(),
  maximumCalibrationError: z.number().nullable(),
  sharpness: z.number().nullable(),
  resolution: z.number().nullable(),
  uncertainty: z.number().nullable(),
  reliability: z.number().nullable(),
  baseRate: z.number().nullable(),
  meanPrediction: z.number().nullable(),
  status: CalibrationStatusSchema,
  bins: z.array(CalibrationBinSchema),
  reliabilityDiagram: ReliabilityDiagramSchema,
  drift: DriftReportSchema,
  generatedAt: z.number().int().positive(),
}).strict();

/**
 * Serialized Calibrator engine snapshot.
 */
export const CalibratorStateSchema = z.object({
  version: z.number().int().positive(),
  defaultWindowSize: z.number().int().positive(),
  domainWindows: z.record(z.number().int().positive()),
  minSampleSize: z.number().int().positive(),
  driftConfig: z.record(z.unknown()),
  predictions: z.array(PredictionSchema),
}).strict();

// ===========================================================================
// 2. Numerical Fundamentals & Statistical Functions
// ===========================================================================

/** Numerical guard epsilon against log(0) and division by zero */
const EPSILON = 1e-15;

/**
 * Clamps numeric value strictly into [min, max].
 * 
 * @param {number} val - Input number
 * @param {number} min - Lower bound
 * @param {number} max - Upper bound
 * @returns {number} Clamped value
 */
export function clamp(val, min, max) {
  if (Number.isNaN(val)) return min;
  return Math.max(min, Math.min(max, val));
}

/**
 * Computes the empirical Brier score over resolved prediction pairs:
 * \text{Brier} = \frac{1}{N} \sum_{i=1}^N (p_i - y_i)^2
 * 
 * Strictly proper scoring rule in [0, 1].
 * 
 * @param {Array<{ probability: number, actual: number }>} pairs - Prediction-outcome pairs
 * @returns {number|null} Brier score or null if empty
 */
export function computeBrierScore(pairs) {
  if (!pairs || pairs.length === 0) return null;
  let sumSq = 0;
  for (let i = 0; i < pairs.length; i++) {
    const diff = pairs[i].probability - pairs[i].actual;
    sumSq += diff * diff;
  }
  return sumSq / pairs.length;
}

/**
 * Computes logarithmic loss (binary cross-entropy) with epsilon guard:
 * \text{LogLoss} = -\frac{1}{N} \sum_{i=1}^N [y_i \ln(p_i^*) + (1 - y_i) \ln(1 - p_i^*)]
 * where p_i^* = \text{clamp}(p_i, \varepsilon, 1 - \varepsilon).
 * 
 * @param {Array<{ probability: number, actual: number }>} pairs - Prediction-outcome pairs
 * @param {number} [eps=EPSILON] - Epsilon guard
 * @returns {number|null} Log loss or null if empty
 */
export function computeLogLoss(pairs, eps = EPSILON) {
  if (!pairs || pairs.length === 0) return null;
  let totalLoss = 0;
  for (let i = 0; i < pairs.length; i++) {
    const y = pairs[i].actual;
    const p = clamp(pairs[i].probability, eps, 1 - eps);
    totalLoss -= (y * Math.log(p) + (1 - y) * Math.log(1 - p));
  }
  return totalLoss / pairs.length;
}

/**
 * Partitions predictions into K uniform bins over [0, 1] and aggregates statistics.
 * 
 * Bin intervals:
 * - Bin 0: [0.0, 0.1)
 * - Bin 1: [0.1, 0.2)
 * ...
 * - Bin 9: [0.9, 1.0] (inclusive of 1.0)
 * 
 * @param {Array<{ probability: number, actual: number }>} pairs - Prediction-outcome pairs
 * @param {number} [numBins=10] - Number of bins (default 10)
 * @returns {Array<z.infer<typeof CalibrationBinSchema>>} 10 calibration bins
 */
export function computeCalibrationBins(pairs, numBins = 10) {
  const bins = Array.from({ length: numBins }, (_, i) => ({
    index: i,
    lower: i / numBins,
    upper: (i + 1) / numBins,
    count: 0,
    sumP: 0,
    sumY: 0,
  }));

  if (pairs && pairs.length > 0) {
    for (let i = 0; i < pairs.length; i++) {
      const p = pairs[i].probability;
      const y = pairs[i].actual;
      // Guarantee p = 1.0 falls in bin numBins - 1
      const binIdx = Math.min(numBins - 1, Math.max(0, Math.floor(p * numBins)));
      bins[binIdx].count++;
      bins[binIdx].sumP += p;
      bins[binIdx].sumY += y;
    }
  }

  return bins.map(b => {
    if (b.count === 0) {
      return {
        index: b.index,
        lower: b.lower,
        upper: b.upper,
        count: 0,
        meanPrediction: null,
        observedFrequency: null,
        gap: null,
      };
    }
    const meanP = b.sumP / b.count;
    const obsY = b.sumY / b.count;
    return {
      index: b.index,
      lower: b.lower,
      upper: b.upper,
      count: b.count,
      meanPrediction: meanP,
      observedFrequency: obsY,
      gap: Math.abs(meanP - obsY),
    };
  });
}

/**
 * Computes Murphy's Brier Score Decomposition (Murphy, 1973):
 * 
 * \text{Brier} = \text{Reliability} - \text{Resolution} + \text{Uncertainty} + \text{WithinBinResidual}
 * 
 * Definitions:
 * - Base rate \bar{y} = \frac{1}{N} \sum y_i
 * - Uncertainty (Climatology variance): \text{UNC} = \bar{y} (1 - \bar{y})
 * - Reliability (Calibration penalty): \text{REL} = \frac{1}{N} \sum_{k: n_k > 0} n_k (\bar{p}_k - \bar{y}_k)^2
 * - Resolution (Sorting capability): \text{RES} = \frac{1}{N} \sum_{k: n_k > 0} n_k (\bar{y}_k - \bar{y})^2
 * - Sharpness (Variance of predictions): \text{Sharpness} = \frac{1}{N} \sum (p_i - \bar{p})^2
 * 
 * @param {Array<{ probability: number, actual: number }>} pairs - Prediction-outcome pairs
 * @param {Array<z.infer<typeof CalibrationBinSchema>>} bins - Calibration bins
 * @returns {{
 *   expectedCalibrationError: number|null,
 *   maximumCalibrationError: number|null,
 *   sharpness: number|null,
 *   resolution: number|null,
 *   reliability: number|null,
 *   uncertainty: number|null,
 *   baseRate: number|null,
 *   meanPrediction: number|null
 * }}
 */
export function computeBrierDecomposition(pairs, bins) {
  if (!pairs || pairs.length === 0) {
    return {
      expectedCalibrationError: null,
      maximumCalibrationError: null,
      sharpness: null,
      resolution: null,
      reliability: null,
      uncertainty: null,
      baseRate: null,
      meanPrediction: null,
    };
  }

  const N = pairs.length;
  let sumP = 0;
  let sumY = 0;

  for (let i = 0; i < N; i++) {
    sumP += pairs[i].probability;
    sumY += pairs[i].actual;
  }

  const meanP = sumP / N;
  const baseRate = sumY / N;

  // Sharpness: variance of predictions Var(p)
  let sumSqDevP = 0;
  for (let i = 0; i < N; i++) {
    const dev = pairs[i].probability - meanP;
    sumSqDevP += dev * dev;
  }
  const sharpness = sumSqDevP / N;

  // Uncertainty: base rate variance y_bar * (1 - y_bar)
  const uncertainty = baseRate * (1 - baseRate);

  // ECE, MCE, Reliability and Resolution over non-empty bins
  let eceSum = 0;
  let mce = 0;
  let relSum = 0;
  let resSum = 0;

  for (let k = 0; k < bins.length; k++) {
    const b = bins[k];
    if (b.count > 0 && b.meanPrediction !== null && b.observedFrequency !== null) {
      const absDiff = Math.abs(b.meanPrediction - b.observedFrequency);
      eceSum += b.count * absDiff;
      if (absDiff > mce) {
        mce = absDiff;
      }
      relSum += b.count * Math.pow(b.meanPrediction - b.observedFrequency, 2);
      resSum += b.count * Math.pow(b.observedFrequency - baseRate, 2);
    }
  }

  const expectedCalibrationError = eceSum / N;
  const reliability = relSum / N;
  const resolution = resSum / N;

  return {
    expectedCalibrationError,
    maximumCalibrationError: mce,
    sharpness,
    resolution,
    reliability,
    uncertainty,
    baseRate,
    meanPrediction: meanP,
  };
}

/**
 * Two-Sample Kolmogorov-Smirnov Test (Kolmogorov, 1933; Smirnov, 1939).
 * 
 * Non-parametric hypothesis test evaluating whether two continuous empirical
 * distributions are drawn from the same underlying probability distribution.
 * 
 * Test Statistic:
 * D = \sup_x |F_{1, n_1}(x) - F_{2, n_2}(x)|
 * 
 * Asymptotic P-Value approximation using Stephens (1970) finite-sample correction:
 * \lambda = \left( \sqrt{n_e} + 0.12 + \frac{0.11}{\sqrt{n_e}} \right) D
 * P(K > \lambda) = 2 \sum_{j=1}^\infty (-1)^{j-1} e^{-2 j^2 \lambda^2}
 * where n_e = \frac{n_1 n_2}{n_1 + n_2}.
 * 
 * @param {number[]} sample1 - Historical sample
 * @param {number[]} sample2 - Recent sample
 * @returns {{ statistic: number, pValue: number }}
 */
export function computeKolmogorovSmirnov2Sample(sample1, sample2) {
  const n1 = sample1 ? sample1.length : 0;
  const n2 = sample2 ? sample2.length : 0;

  if (n1 === 0 || n2 === 0) {
    return { statistic: 0, pValue: 1.0 };
  }

  const s1 = [...sample1].sort((a, b) => a - b);
  const s2 = [...sample2].sort((a, b) => a - b);

  let i1 = 0;
  let i2 = 0;
  let dMax = 0;
  const floatEps = 1e-9;

  // Joint linear sweep over merged empirical distribution with float-epsilon grouping
  while (i1 < n1 || i2 < n2) {
    let t;
    if (i1 < n1 && i2 < n2) {
      t = Math.min(s1[i1], s2[i2]);
    } else if (i1 < n1) {
      t = s1[i1];
    } else {
      t = s2[i2];
    }

    // Advance all entries within epsilon tolerance of t (handles float rounding ties)
    while (i1 < n1 && s1[i1] <= t + floatEps) {
      i1++;
    }
    while (i2 < n2 && s2[i2] <= t + floatEps) {
      i2++;
    }

    const cdf1 = i1 / n1;
    const cdf2 = i2 / n2;
    const diff = Math.abs(cdf1 - cdf2);
    if (diff > dMax) {
      dMax = diff;
    }
  }

  // Effective sample size
  const ne = Math.sqrt((n1 * n2) / (n1 + n2));
  if (ne === 0) {
    return { statistic: dMax, pValue: 1.0 };
  }

  // Stephens (1970) finite-sample lambda modifier
  const lambda = (ne + 0.12 + 0.11 / ne) * dMax;

  let pValue = 1.0;
  if (lambda <= 0.2) {
    pValue = 1.0;
  } else if (lambda >= 4.0) {
    pValue = 0.0;
  } else {
    let sum = 0;
    const lambdaSq2 = 2 * lambda * lambda;
    for (let k = 1; k <= 60; k++) {
      const term = Math.exp(-lambdaSq2 * k * k);
      if (k % 2 === 1) {
        sum += term;
      } else {
        sum -= term;
      }
      if (term < 1e-15) break;
    }
    pValue = clamp(2 * sum, 0, 1);
  }

  return { statistic: dMax, pValue };
}

/**
 * Tabular One-Sided CUSUM (Cumulative Sum) on Brier prediction errors (Page, 1954).
 * 
 * Detects persistent increases in prediction error (e_i = (p_i - y_i)^2) above baseline.
 * 
 * Recursive Formulation:
 * S_0^+ = 0
 * S_i^+ = \max(0, S_{i-1}^+ + (e_i - \mu_0 - k))
 * where:
 * - \mu_0: in-control baseline target Brier score
 * - k: allowance / slack parameter (typically 0.5 * \sigma_0)
 * - h: decision threshold (typically 4.0 * \sigma_0)
 * 
 * @param {number[]} errors - Sequence of squared errors (p - y)^2
 * @param {{
 *   baselineMean?: number,
 *   baselineStd?: number,
 *   slack?: number,
 *   threshold?: number
 * }} [options={}] - CUSUM tuning parameters
 * @returns {{
 *   score: number,
 *   threshold: number,
 *   targetMean: number,
 *   slack: number,
 *   exceeded: boolean
 * }}
 */
export function computeCusumDrift(errors, options = {}) {
  const n = errors ? errors.length : 0;
  const mu0 = options.baselineMean ?? 0.10;
  const sigma0 = Math.max(0.01, options.baselineStd ?? 0.15);
  const k = options.slack ?? (0.5 * sigma0);
  const h = options.threshold ?? (4.0 * sigma0);

  if (n === 0) {
    return {
      score: 0,
      threshold: h,
      targetMean: mu0,
      slack: k,
      exceeded: false,
    };
  }

  let s = 0;
  let maxS = 0;
  for (let i = 0; i < n; i++) {
    s = Math.max(0, s + (errors[i] - mu0 - k));
    if (s > maxS) {
      maxS = s;
    }
  }

  return {
    score: s,
    threshold: h,
    targetMean: mu0,
    slack: k,
    exceeded: s > h || maxS > h,
  };
}

/**
 * Exponentially Weighted Moving Average (EWMA) control chart (Roberts, 1959).
 * 
 * Tracks geometric moving average of prediction errors with dynamic time-varying
 * upper control limit (UCL):
 * 
 * Z_0 = \mu_0
 * Z_i = \lambda e_i + (1 - \lambda) Z_{i-1}
 * \sigma_{Z_i} = \sigma_0 \sqrt{\frac{\lambda}{2 - \lambda} \left[1 - (1 - \lambda)^{2i}\right]}
 * \text{UCL}_i = \mu_0 + L \cdot \sigma_{Z_i}
 * 
 * @param {number[]} errors - Sequence of squared errors (p - y)^2
 * @param {{
 *   baselineMean?: number,
 *   baselineStd?: number,
 *   lambda?: number,
 *   lMultiplier?: number
 * }} [options={}] - EWMA tuning parameters
 * @returns {{
 *   currentEwma: number,
 *   ucl: number,
 *   baselineMean: number,
 *   lambda: number,
 *   exceeded: boolean
 * }}
 */
export function computeEwmaDrift(errors, options = {}) {
  const n = errors ? errors.length : 0;
  const mu0 = options.baselineMean ?? 0.10;
  const sigma0 = Math.max(0.01, options.baselineStd ?? 0.15);
  const lambda = clamp(options.lambda ?? 0.15, 0.01, 1.0);
  const L = options.lMultiplier ?? 2.5;

  if (n === 0) {
    return {
      currentEwma: mu0,
      ucl: mu0 + L * sigma0 * Math.sqrt(lambda / (2 - lambda)),
      baselineMean: mu0,
      lambda,
      exceeded: false,
    };
  }

  let z = mu0;
  let exceeded = false;
  let finalUcl = mu0;

  for (let i = 1; i <= n; i++) {
    const e = errors[i - 1];
    z = lambda * e + (1 - lambda) * z;
    const finiteFactor = 1 - Math.pow(1 - lambda, 2 * i);
    const sigmaZ = sigma0 * Math.sqrt((lambda / (2 - lambda)) * finiteFactor);
    const ucl = mu0 + L * sigmaZ;
    finalUcl = ucl;
    if (z > ucl) {
      exceeded = true;
    }
  }

  return {
    currentEwma: z,
    ucl: finalUcl,
    baselineMean: mu0,
    lambda,
    exceeded,
  };
}

// ===========================================================================
// 3. Calibrator Engine Class
// ===========================================================================

/**
 * Continuous Metacognitive Calibration Tracker for Agent Predictions.
 * 
 * In-memory calibration engine tracking prospective probability predictions,
 * resolving binary ground-truth outcomes, calculating rolling proper scoring rules
 * and Expected Calibration Error (ECE), and executing sequential drift detection.
 */
export class Calibrator {
  /**
   * Initializes the continuous calibration tracker.
   * 
   * @param {Object} [options={}]
   * @param {number} [options.defaultWindowSize=500] - Rolling sliding window size
   * @param {Record<string, number>} [options.domainWindows={}] - Domain-specific window sizes
   * @param {number} [options.minSampleSize=30] - Minimum resolved outcomes for reliable classification
   * @param {number} [options.numBins=10] - Number of reliability diagram bins
   * @param {Object} [options.driftConfig={}] - Default drift detection overrides
   */
  constructor(options = {}) {
    this.defaultWindowSize = options.defaultWindowSize ?? 500;
    this.domainWindows = { ...(options.domainWindows || {}) };
    this.minSampleSize = options.minSampleSize ?? 30;
    this.numBins = options.numBins ?? 10;
    this.driftConfig = { ...(options.driftConfig || {}) };

    /** @type {Map<string, z.infer<typeof PredictionSchema>>} */
    this.predictions = new Map();

    /** @type {string[]} Chronological list of recorded prediction IDs */
    this.chronologicalIds = [];

    log.debug('Calibrator initialized', {
      defaultWindowSize: this.defaultWindowSize,
      minSampleSize: this.minSampleSize,
    });
  }

  /**
   * Records a prospective probabilistic prediction.
   * 
   * @param {z.infer<typeof RecordPredictionInputSchema>} predictionInput - Prediction details
   * @returns {z.infer<typeof PredictionSchema>} The recorded prediction object
   * @throws {TypeError|z.ZodError} If inputs violate validation invariants
   */
  record(predictionInput) {
    if (!predictionInput || typeof predictionInput !== 'object') {
      throw new TypeError('Calibrator.record: predictionInput must be an object');
    }

    const validatedInput = RecordPredictionInputSchema.parse(predictionInput);
    const clampedProb = clamp(validatedInput.probability, 0, 1);
    const id = validatedInput.id || randomUUID();
    const timestamp = validatedInput.timestamp || Date.now();

    /** @type {z.infer<typeof PredictionSchema>} */
    const record = {
      id,
      probability: clampedProb,
      domain: validatedInput.domain,
      taskType: validatedInput.taskType,
      timestamp,
      metadata: validatedInput.metadata,
      actual: null,
      resolvedAt: null,
    };

    PredictionSchema.parse(record);

    if (this.predictions.has(id)) {
      // Overwriting existing prediction retains chronological order
      this.predictions.set(id, record);
      log.debug('Prediction updated in memory', { id, domain: record.domain });
    } else {
      this.predictions.set(id, record);
      this.chronologicalIds.push(id);
      log.debug('Prediction recorded', { id, domain: record.domain, p: clampedProb });
    }

    return { ...record };
  }

  /**
   * Resolves a prediction with the objective ground truth outcome.
   * 
   * @param {string} id - The unique prediction ID
   * @param {number|boolean} actualOutcome - Ground truth outcome: 0/1 or false/true
   * @returns {z.infer<typeof PredictionSchema>} The resolved prediction record
   * @throws {Error} If prediction not found or actualOutcome is invalid
   */
  resolve(id, actualOutcome) {
    if (typeof id !== 'string' || !id) {
      throw new TypeError('Calibrator.resolve: id must be a non-empty string');
    }

    const prediction = this.predictions.get(id);
    if (!prediction) {
      throw new Error(`Calibrator.resolve: Prediction with id "${id}" not found`);
    }

    let actualInt;
    if (actualOutcome === 1 || actualOutcome === true) {
      actualInt = 1;
    } else if (actualOutcome === 0 || actualOutcome === false) {
      actualInt = 0;
    } else {
      throw new TypeError(`Calibrator.resolve: actualOutcome must be 0, 1, false, or true. Received: ${actualOutcome}`);
    }

    prediction.actual = actualInt;
    prediction.resolvedAt = Date.now();

    log.debug('Prediction resolved', { id, actual: actualInt, p: prediction.probability });
    return { ...prediction };
  }

  /**
   * Retrieves a prediction record by its ID.
   * 
   * @param {string} id - Prediction ID
   * @returns {z.infer<typeof PredictionSchema>|null}
   */
  getPrediction(id) {
    const p = this.predictions.get(id);
    return p ? { ...p } : null;
  }

  /**
   * Checks whether a prediction exists in memory.
   * 
   * @param {string} id - Prediction ID
   * @returns {boolean}
   */
  hasPrediction(id) {
    return this.predictions.has(id);
  }

  /**
   * Configures a custom window size for a specific domain.
   * 
   * @param {string} domain - Domain name
   * @param {number} windowSize - Positive integer window size
   */
  setDomainWindow(domain, windowSize) {
    if (typeof domain !== 'string' || !domain) {
      throw new TypeError('Calibrator.setDomainWindow: domain must be a non-empty string');
    }
    if (!Number.isInteger(windowSize) || windowSize <= 0) {
      throw new RangeError('Calibrator.setDomainWindow: windowSize must be a positive integer');
    }
    this.domainWindows[domain] = windowSize;
  }

  /**
   * Retrieves configured window size for a domain.
   * 
   * @param {string} domain - Domain name
   * @returns {number}
   */
  getDomainWindow(domain) {
    return this.domainWindows[domain] ?? this.defaultWindowSize;
  }

  /**
   * Returns list of all recorded unique domains.
   * 
   * @returns {string[]}
   */
  getDomains() {
    const domains = new Set();
    for (const p of this.predictions.values()) {
      domains.add(p.domain);
    }
    return Array.from(domains).sort();
  }

  /**
   * Returns list of recorded task types, optionally filtered by domain.
   * 
   * @param {string} [domain] - Optional domain filter
   * @returns {string[]}
   */
  getTaskTypes(domain) {
    const taskTypes = new Set();
    for (const p of this.predictions.values()) {
      if (!domain || domain === '*' || p.domain === domain) {
        taskTypes.add(p.taskType);
      }
    }
    return Array.from(taskTypes).sort();
  }

  /**
   * Filters and retrieves resolved predictions based on options.
   * 
   * @private
   * @param {Object} [options={}]
   * @param {string} [options.domain] - Filter by domain (or '*' for all)
   * @param {string} [options.taskType] - Filter by taskType
   * @param {number} [options.fromTimestamp] - Inclusive start time
   * @param {number} [options.toTimestamp] - Inclusive end time
   * @param {number} [options.windowSize] - Sliding window size
   * @returns {{
   *   filteredResolved: Array<z.infer<typeof PredictionSchema>>,
   *   windowResolved: Array<z.infer<typeof PredictionSchema>>,
   *   totalRecorded: number,
   *   unresolvedCount: number,
   *   windowSize: number
   * }}
   */
  _getFilteredPredictions(options = {}) {
    const domain = options.domain ?? '*';
    const taskType = options.taskType ?? null;
    const fromTimestamp = options.fromTimestamp ?? null;
    const toTimestamp = options.toTimestamp ?? null;

    const windowSize = options.windowSize ??
      (domain !== '*' ? this.getDomainWindow(domain) : this.defaultWindowSize);

    let totalRecorded = 0;
    let unresolvedCount = 0;
    /** @type {Array<z.infer<typeof PredictionSchema>>} */
    const filteredResolved = [];

    for (let i = 0; i < this.chronologicalIds.length; i++) {
      const p = this.predictions.get(this.chronologicalIds[i]);
      if (!p) continue;

      if (domain !== '*' && p.domain !== domain) continue;
      if (taskType && p.taskType !== taskType) continue;
      if (fromTimestamp !== null && p.timestamp < fromTimestamp) continue;
      if (toTimestamp !== null && p.timestamp > toTimestamp) continue;

      totalRecorded++;
      if (p.actual === null) {
        unresolvedCount++;
      } else {
        filteredResolved.push(p);
      }
    }

    // Apply sliding window to most recent resolved predictions
    const startIndex = Math.max(0, filteredResolved.length - windowSize);
    const windowResolved = filteredResolved.slice(startIndex);

    return {
      filteredResolved,
      windowResolved,
      totalRecorded,
      unresolvedCount,
      windowSize,
    };
  }

  /**
   * Evaluates sequential drift detection across resolved predictions in the window.
   * 
   * Drift checks:
   * 1. CUSUM: Cumulative sum change detection on squared Brier errors.
   * 2. EWMA: Exponentially weighted moving average on prediction errors.
   * 3. Kolmogorov-Smirnov: Two-sample distribution comparison (recent vs historical residuals).
   * 
   * @param {Object} [options={}]
   * @param {string} [options.domain] - Domain to evaluate
   * @param {string} [options.taskType] - TaskType to evaluate
   * @param {number} [options.windowSize] - Evaluation window
   * @param {number} [options.recentRatio=0.35] - Fraction of window for recent split
   * @param {number} [options.cusumSlack] - Custom CUSUM slack
   * @param {number} [options.cusumThreshold] - Custom CUSUM threshold
   * @param {number} [options.ewmaLambda=0.15] - EWMA smoothing parameter
   * @param {number} [options.ewmaL=2.5] - EWMA control limit multiplier
   * @param {number} [options.ksAlpha=0.05] - KS test alpha significance
   * @returns {z.infer<typeof DriftReportSchema>}
   */
  getDrift(options = {}) {
    const { windowResolved } = this._getFilteredPredictions(options);
    const N = windowResolved.length;
    const recentRatio = clamp(options.recentRatio ?? 0.35, 0.1, 0.5);
    const alpha = options.ksAlpha ?? 0.05;

    // Minimum samples required to compute statistical drift tests
    if (N < 10) {
      return {
        detected: false,
        reasons: ['Insufficient resolved samples (<10) to perform statistical drift tests.'],
        cusum: {
          score: 0,
          threshold: 4.0 * 0.15,
          targetMean: 0.10,
          slack: 0.5 * 0.15,
          exceeded: false,
        },
        ewma: {
          currentEwma: 0.10,
          ucl: 0.25,
          baselineMean: 0.10,
          lambda: options.ewmaLambda ?? 0.15,
          exceeded: false,
        },
        kolmogorovSmirnov: {
          statistic: 0,
          pValue: 1.0,
          alpha,
          referenceSampleSize: 0,
          recentSampleSize: 0,
          driftDetected: false,
        },
      };
    }

    // Split window into reference historical set and recent monitoring set
    const recentCount = Math.max(5, Math.min(N - 5, Math.round(N * recentRatio)));
    const histCount = N - recentCount;

    const histPairs = windowResolved.slice(0, histCount);
    const recentPairs = windowResolved.slice(histCount);

    const histErrors = histPairs.map(p => Math.pow(p.probability - /** @type {number} */ (p.actual), 2));
    const recentErrors = recentPairs.map(p => Math.pow(p.probability - /** @type {number} */ (p.actual), 2));

    // Calibration errors e = |p - y| measuring calibration distribution
    const histCalibrationErrors = histPairs.map(p => Math.abs(p.probability - /** @type {number} */ (p.actual)));
    const recentCalibrationErrors = recentPairs.map(p => Math.abs(p.probability - /** @type {number} */ (p.actual)));

    // Compute baseline statistics from historical segment
    let sumHist = 0;
    for (let i = 0; i < histErrors.length; i++) {
      sumHist += histErrors[i];
    }
    const mu0 = histErrors.length > 0 ? (sumHist / histErrors.length) : 0.10;

    let sumSqDiff = 0;
    for (let i = 0; i < histErrors.length; i++) {
      sumSqDiff += Math.pow(histErrors[i] - mu0, 2);
    }
    const sigma0 = histErrors.length > 1
      ? Math.sqrt(sumSqDiff / (histErrors.length - 1))
      : 0.15;

    // 1. CUSUM Change Detection on recent errors
    const cusumOptions = {
      baselineMean: options.baselineMean ?? mu0,
      baselineStd: options.baselineStd ?? sigma0,
      slack: options.cusumSlack,
      threshold: options.cusumThreshold,
    };
    const cusum = computeCusumDrift(recentErrors, cusumOptions);

    // 2. EWMA Control Chart on recent errors
    const ewmaOptions = {
      baselineMean: options.baselineMean ?? mu0,
      baselineStd: options.baselineStd ?? sigma0,
      lambda: options.ewmaLambda ?? 0.15,
      lMultiplier: options.ewmaL ?? 2.5,
    };
    const ewma = computeEwmaDrift(recentErrors, ewmaOptions);

    // 3. Two-Sample Kolmogorov-Smirnov test on calibration errors
    const ks = computeKolmogorovSmirnov2Sample(histCalibrationErrors, recentCalibrationErrors);
    const ksDriftDetected = ks.pValue < alpha;

    const reasons = [];
    if (cusum.exceeded) {
      reasons.push(
        `CUSUM threshold exceeded (score: ${cusum.score.toFixed(4)} > threshold: ${cusum.threshold.toFixed(4)}, targetMean: ${cusum.targetMean.toFixed(4)})`
      );
    }
    if (ewma.exceeded) {
      reasons.push(
        `EWMA control limit breached (current: ${ewma.currentEwma.toFixed(4)} > UCL: ${ewma.ucl.toFixed(4)}, baselineMean: ${ewma.baselineMean.toFixed(4)})`
      );
    }
    if (ksDriftDetected) {
      reasons.push(
        `Kolmogorov-Smirnov empirical distribution shift detected (D = ${ks.statistic.toFixed(4)}, p-value = ${ks.pValue.toFixed(4)} < alpha: ${alpha})`
      );
    }

    const detected = cusum.exceeded || ewma.exceeded || ksDriftDetected;

    return {
      detected,
      reasons,
      cusum,
      ewma,
      kolmogorovSmirnov: {
        statistic: ks.statistic,
        pValue: ks.pValue,
        alpha,
        referenceSampleSize: histCount,
        recentSampleSize: recentCount,
        driftDetected: ksDriftDetected,
      },
    };
  }

  /**
   * Generates a complete calibration report for the specified domain and period.
   * 
   * Classification Rules:
   * - 'INSUFFICIENT_DATA': resolvedCount < minSampleSize (default 30)
   * - 'DRIFT_DETECTED': drift.detected === true
   * - 'WELL_CALIBRATED': ECE < 0.05 and Brier < 0.15
   * - 'NEEDS_IMPROVEMENT': ECE < 0.10
   * - 'POORLY_CALIBRATED': ECE >= 0.10
   * 
   * @param {Object} [options={}]
   * @param {string} [options.domain] - Domain name (or '*' for all combined)
   * @param {string} [options.taskType] - Specific taskType filter
   * @param {number} [options.fromTimestamp] - Inclusive start time
   * @param {number} [options.toTimestamp] - Inclusive end time
   * @param {number} [options.windowSize] - Sliding window size override
   * @returns {z.infer<typeof CalibrationReportSchema>}
   */
  getReport(options = {}) {
    const domain = options.domain ?? '*';
    const taskType = options.taskType ?? null;

    const {
      windowResolved,
      totalRecorded,
      unresolvedCount,
      windowSize,
    } = this._getFilteredPredictions(options);

    const resolvedCount = windowResolved.length;

    // Pairs of { probability, actual }
    const pairs = windowResolved.map(p => ({
      probability: p.probability,
      actual: /** @type {number} */ (p.actual),
    }));

    // Brier score and Log Loss
    const brierScore = computeBrierScore(pairs);
    const logLoss = computeLogLoss(pairs);

    // Calibration Bins
    const bins = computeCalibrationBins(pairs, this.numBins);

    // Decomposition & Calibration Errors
    const decomp = computeBrierDecomposition(pairs, bins);

    // Reliability diagram data
    const diagramPoints = [];
    for (let i = 0; i < bins.length; i++) {
      const b = bins[i];
      if (b.count > 0 && b.meanPrediction !== null && b.observedFrequency !== null) {
        diagramPoints.push({
          binIndex: b.index,
          x: b.meanPrediction,
          y: b.observedFrequency,
          count: b.count,
        });
      }
    }

    const reliabilityDiagram = {
      points: diagramPoints,
      idealLine: [
        { x: 0, y: 0 },
        { x: 1, y: 1 },
      ],
    };

    // Sequential Drift Analysis
    const drift = this.getDrift(options);

    // Calibration Status Determination
    let status;
    if (resolvedCount < this.minSampleSize) {
      status = 'INSUFFICIENT_DATA';
    } else if (drift.detected) {
      status = 'DRIFT_DETECTED';
    } else if (
      decomp.expectedCalibrationError !== null &&
      decomp.expectedCalibrationError < 0.05 &&
      brierScore !== null &&
      brierScore < 0.15
    ) {
      status = 'WELL_CALIBRATED';
    } else if (
      decomp.expectedCalibrationError !== null &&
      decomp.expectedCalibrationError < 0.10
    ) {
      status = 'NEEDS_IMPROVEMENT';
    } else {
      status = 'POORLY_CALIBRATED';
    }

    /** @type {z.infer<typeof CalibrationReportSchema>} */
    const report = {
      domain,
      taskType,
      windowSize,
      totalRecorded,
      resolvedCount,
      unresolvedCount,
      brierScore,
      logLoss,
      expectedCalibrationError: decomp.expectedCalibrationError,
      maximumCalibrationError: decomp.maximumCalibrationError,
      sharpness: decomp.sharpness,
      resolution: decomp.resolution,
      uncertainty: decomp.uncertainty,
      reliability: decomp.reliability,
      baseRate: decomp.baseRate,
      meanPrediction: decomp.meanPrediction,
      status,
      bins,
      reliabilityDiagram,
      drift,
      generatedAt: Date.now(),
    };

    return CalibrationReportSchema.parse(report);
  }

  /**
   * Generates reports for all individual domains plus an overall combined report.
   * 
   * @param {Object} [options={}] - Options passed to individual getReport calls
   * @returns {{
   *   combined: z.infer<typeof CalibrationReportSchema>,
   *   domains: Record<string, z.infer<typeof CalibrationReportSchema>>
   * }}
   */
  getAllDomainReports(options = {}) {
    const combined = this.getReport({ ...options, domain: '*' });
    const domainNames = this.getDomains();
    /** @type {Record<string, z.infer<typeof CalibrationReportSchema>>} */
    const domainReports = {};

    for (let i = 0; i < domainNames.length; i++) {
      const d = domainNames[i];
      domainReports[d] = this.getReport({ ...options, domain: d });
    }

    return {
      combined,
      domains: domainReports,
    };
  }

  /**
   * Resets all in-memory calibration data.
   */
  clear() {
    this.predictions.clear();
    this.chronologicalIds = [];
    log.debug('Calibrator memory cleared');
  }

  /**
   * Serializes the current calibrator engine state to a plain JavaScript object.
   * 
   * @returns {z.infer<typeof CalibratorStateSchema>}
   */
  toJSON() {
    const predictionsList = [];
    for (let i = 0; i < this.chronologicalIds.length; i++) {
      const p = this.predictions.get(this.chronologicalIds[i]);
      if (p) {
        predictionsList.push({ ...p });
      }
    }

    const state = {
      version: 1,
      defaultWindowSize: this.defaultWindowSize,
      domainWindows: { ...this.domainWindows },
      minSampleSize: this.minSampleSize,
      driftConfig: { ...this.driftConfig },
      predictions: predictionsList,
    };

    return CalibratorStateSchema.parse(state);
  }

  /**
   * Restores calibrator state from serialized JSON object or string.
   * 
   * @param {string|z.infer<typeof CalibratorStateSchema>} jsonOrObj - Serialized state
   */
  fromJSON(jsonOrObj) {
    const rawObj = typeof jsonOrObj === 'string' ? JSON.parse(jsonOrObj) : jsonOrObj;
    const validated = CalibratorStateSchema.parse(rawObj);

    this.defaultWindowSize = validated.defaultWindowSize;
    this.domainWindows = { ...validated.domainWindows };
    this.minSampleSize = validated.minSampleSize;
    this.driftConfig = { ...validated.driftConfig };

    this.predictions.clear();
    this.chronologicalIds = [];

    for (let i = 0; i < validated.predictions.length; i++) {
      const p = validated.predictions[i];
      this.predictions.set(p.id, { ...p });
      this.chronologicalIds.push(p.id);
    }

    log.debug('Calibrator state restored from JSON', {
      predictionsCount: this.predictions.size,
    });
  }

  /**
   * Factory method to instantiate and restore a Calibrator from serialized state.
   * 
   * @param {string|z.infer<typeof CalibratorStateSchema>} jsonOrObj - Serialized state
   * @returns {Calibrator} Reconstructed calibrator instance
   */
  static fromJSON(jsonOrObj) {
    const instance = new Calibrator();
    instance.fromJSON(jsonOrObj);
    return instance;
  }
}

export default Calibrator;
