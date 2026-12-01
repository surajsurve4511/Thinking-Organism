/**
 * Test Suite: Continuous Calibration Tracker (kernel/math/calibrator.js)
 * 
 * Tests:
 * 1. Zod schemas validation (PredictionSchema, CalibrationReportSchema, etc.)
 * 2. Record & Resolve lifecycle with probability clamping and edge cases
 * 3. Rolling metrics calculation (Brier, LogLoss, ECE, Sharpness, Resolution, Uncertainty)
 * 4. 10 Calibration bins & reliability diagram formatting
 * 5. Multi-domain, taskType filtering & domain-specific sliding windows
 * 6. Statistical Drift Detection: CUSUM, EWMA, Kolmogorov-Smirnov test
 * 7. Calibration Status Classification:
 *    - INSUFFICIENT_DATA (< 30)
 *    - WELL_CALIBRATED (ECE < 0.05, Brier < 0.15)
 *    - NEEDS_IMPROVEMENT (ECE < 0.10)
 *    - POORLY_CALIBRATED (ECE >= 0.10)
 *    - DRIFT_DETECTED
 * 8. Serialization: toJSON / fromJSON round-trip persistence
 */

import assert from 'node:assert';
import {
  Calibrator,
  PredictionSchema,
  CalibrationReportSchema,
  computeBrierScore,
  computeLogLoss,
  computeCalibrationBins,
  computeBrierDecomposition,
  computeKolmogorovSmirnov2Sample,
  computeCusumDrift,
  computeEwmaDrift,
} from './kernel/math/calibrator.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ [FAIL] ${name}:`, err);
    failed++;
  }
}

console.log('--- RUNNING CALIBRATOR TEST SUITE ---');

// 1. Zod Schema Verification
test('Zod Schemas validate correct prediction and reject invalid', () => {
  const valid = {
    id: 'pred-1',
    probability: 0.75,
    domain: 'search',
    taskType: 'relevance',
    timestamp: Date.now(),
    metadata: { query: 'test' },
    actual: null,
    resolvedAt: null,
  };
  assert.doesNotThrow(() => PredictionSchema.parse(valid));

  assert.throws(() => PredictionSchema.parse({ ...valid, probability: 1.5 }));
  assert.throws(() => PredictionSchema.parse({ ...valid, probability: -0.1 }));
  assert.throws(() => PredictionSchema.parse({ ...valid, actual: 2 }));
});

// 2. Numerical primitives: Brier, Log Loss, Decomposition
test('computeBrierScore & computeLogLoss evaluate accurately', () => {
  const pairs = [
    { probability: 0.8, actual: 1 }, // (0.8 - 1)^2 = 0.04
    { probability: 0.2, actual: 0 }, // (0.2 - 0)^2 = 0.04
  ];
  const brier = computeBrierScore(pairs);
  assert(Math.abs(brier - 0.04) < 1e-10, `Expected 0.04, got ${brier}`);

  const loss = computeLogLoss(pairs);
  const expectedLoss = -(Math.log(0.8) + Math.log(0.8)) / 2;
  assert(Math.abs(loss - expectedLoss) < 1e-10, `Expected ${expectedLoss}, got ${loss}`);

  // Empty pairs
  assert.strictEqual(computeBrierScore([]), null);
  assert.strictEqual(computeLogLoss([]), null);
});

// 3. Calibration bins & Murphy's Decomposition
test('computeCalibrationBins partitions into 10 bins correctly', () => {
  const pairs = [
    { probability: 0.05, actual: 0 }, // Bin 0
    { probability: 0.15, actual: 0 }, // Bin 1
    { probability: 0.55, actual: 1 }, // Bin 5
    { probability: 1.0, actual: 1 },  // Bin 9 (edge case: p=1.0)
  ];
  const bins = computeCalibrationBins(pairs, 10);
  assert.strictEqual(bins.length, 10);
  assert.strictEqual(bins[0].count, 1);
  assert.strictEqual(bins[1].count, 1);
  assert.strictEqual(bins[5].count, 1);
  assert.strictEqual(bins[9].count, 1);
  assert.strictEqual(bins[2].count, 0);
  assert.strictEqual(bins[2].meanPrediction, null);
  assert.strictEqual(bins[9].meanPrediction, 1.0);
  assert.strictEqual(bins[9].observedFrequency, 1.0);
  assert.strictEqual(bins[9].gap, 0);

  const decomp = computeBrierDecomposition(pairs, bins);
  assert(decomp.expectedCalibrationError !== null);
  assert(decomp.sharpness !== null);
  assert(decomp.resolution !== null);
  assert(decomp.uncertainty !== null);
});

// 4. Kolmogorov-Smirnov Two-Sample Test
test('computeKolmogorovSmirnov2Sample detects identical vs divergent distributions', () => {
  const s1 = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
  const s2 = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
  const resSame = computeKolmogorovSmirnov2Sample(s1, s2);
  assert.strictEqual(resSame.statistic, 0);
  assert.strictEqual(resSame.pValue, 1.0);

  // Divergent distribution
  const divergent1 = Array.from({ length: 50 }, () => 0.1);
  const divergent2 = Array.from({ length: 50 }, () => 0.9);
  const resDiff = computeKolmogorovSmirnov2Sample(divergent1, divergent2);
  assert.strictEqual(resDiff.statistic, 1.0);
  assert(resDiff.pValue < 0.001, `Expected p-value < 0.001, got ${resDiff.pValue}`);
});

// 5. CUSUM & EWMA Drift Algorithms
test('CUSUM and EWMA trigger on persistent error increases', () => {
  // Baseline in control errors around 0.05
  const inControl = Array.from({ length: 30 }, () => 0.05);
  const cusumIn = computeCusumDrift(inControl, { baselineMean: 0.05, baselineStd: 0.02 });
  assert.strictEqual(cusumIn.exceeded, false);

  const ewmaIn = computeEwmaDrift(inControl, { baselineMean: 0.05, baselineStd: 0.02 });
  assert.strictEqual(ewmaIn.exceeded, false);

  // Out of control high errors
  const outOfControl = Array.from({ length: 20 }, () => 0.81); // (0.9 - 0)^2
  const cusumOut = computeCusumDrift(outOfControl, { baselineMean: 0.05, baselineStd: 0.02 });
  assert.strictEqual(cusumOut.exceeded, true);

  const ewmaOut = computeEwmaDrift(outOfControl, { baselineMean: 0.05, baselineStd: 0.02 });
  assert.strictEqual(ewmaOut.exceeded, true);
});

// 6. Calibrator Record & Resolve Lifecycle
test('Calibrator record and resolve manages predictions', () => {
  const c = new Calibrator();
  const rec1 = c.record({ id: 'p1', probability: 0.85, domain: 'code' });
  assert.strictEqual(rec1.id, 'p1');
  assert.strictEqual(rec1.probability, 0.85);
  assert.strictEqual(rec1.actual, null);

  const resolved = c.resolve('p1', 1);
  assert.strictEqual(resolved.actual, 1);
  assert(resolved.resolvedAt > 0);

  // Check getPrediction and hasPrediction
  assert(c.hasPrediction('p1'));
  assert.strictEqual(c.getPrediction('p1').actual, 1);

  // Auto-generated ID
  const rec2 = c.record({ probability: 0.3 });
  assert(rec2.id && rec2.id.length > 10);
  assert.strictEqual(rec2.domain, 'default');

  // Throws on resolving nonexistent
  assert.throws(() => c.resolve('nonexistent-id', 1));
});

// 7. Status: INSUFFICIENT_DATA when resolved < minSampleSize
test('Calibrator reports INSUFFICIENT_DATA when < 30 resolved', () => {
  const c = new Calibrator({ minSampleSize: 30 });
  for (let i = 0; i < 20; i++) {
    c.record({ id: `item-${i}`, probability: 0.9, domain: 'test' });
    c.resolve(`item-${i}`, 1);
  }
  const rep = c.getReport({ domain: 'test' });
  assert.strictEqual(rep.resolvedCount, 20);
  assert.strictEqual(rep.status, 'INSUFFICIENT_DATA');
});

// 8. Status: WELL_CALIBRATED when ECE < 0.05 and Brier < 0.15
test('Calibrator classifies WELL_CALIBRATED correctly', () => {
  const c = new Calibrator({ minSampleSize: 30 });
  // Generate 100 well-calibrated predictions:
  // 50 at 0.1 (5 with y=1, 45 with y=0) -> obs = 0.10, p = 0.10
  // 50 at 0.9 (45 with y=1, 5 with y=0) -> obs = 0.90, p = 0.90
  for (let i = 0; i < 50; i++) {
    const id = `low-${i}`;
    c.record({ id, probability: 0.1, domain: 'well' });
    c.resolve(id, i % 10 === 0 ? 1 : 0);
  }
  for (let i = 0; i < 50; i++) {
    const id = `high-${i}`;
    c.record({ id, probability: 0.9, domain: 'well' });
    c.resolve(id, i % 10 !== 0 ? 1 : 0);
  }

  const rep = c.getReport({ domain: 'well' });
  assert.strictEqual(rep.resolvedCount, 100);
  assert(rep.expectedCalibrationError < 0.05, `ECE was ${rep.expectedCalibrationError}`);
  assert(rep.brierScore < 0.15, `Brier was ${rep.brierScore}`);
  assert.strictEqual(rep.status, 'WELL_CALIBRATED');
  assert.doesNotThrow(() => CalibrationReportSchema.parse(rep));
});

// 9. Status: POORLY_CALIBRATED when ECE >= 0.10
test('Calibrator classifies POORLY_CALIBRATED when ECE >= 0.10', () => {
  const c = new Calibrator({ minSampleSize: 30 });
  // Severe miscalibration: predict 0.9, but actual is 0.1 (only 4 out of 40 are 1)
  for (let i = 0; i < 40; i++) {
    const id = `mis-${i}`;
    c.record({ id, probability: 0.9, domain: 'bad' });
    c.resolve(id, i < 4 ? 1 : 0);
  }
  const rep = c.getReport({ domain: 'bad' });
  assert(rep.expectedCalibrationError >= 0.10, `ECE was ${rep.expectedCalibrationError}`);
  // Either POORLY_CALIBRATED or DRIFT_DETECTED
  assert(['POORLY_CALIBRATED', 'DRIFT_DETECTED'].includes(rep.status));
});

// 10. Status: DRIFT_DETECTED when abrupt distribution shift occurs
test('Calibrator detects sudden drift and flags DRIFT_DETECTED', () => {
  const c = new Calibrator({ minSampleSize: 30, defaultWindowSize: 100 });
  // Phase 1: 40 well calibrated predictions
  for (let i = 0; i < 40; i++) {
    const id = `init-${i}`;
    c.record({ id, probability: 0.9, domain: 'drift-test' });
    c.resolve(id, 1);
  }
  // Phase 2: sudden shift, predictions of 0.9 all fail (actual = 0)
  for (let i = 0; i < 25; i++) {
    const id = `shift-${i}`;
    c.record({ id, probability: 0.9, domain: 'drift-test' });
    c.resolve(id, 0);
  }

  const drift = c.getDrift({ domain: 'drift-test' });
  assert.strictEqual(drift.detected, true);
  assert(drift.reasons.length > 0);

  const rep = c.getReport({ domain: 'drift-test' });
  assert.strictEqual(rep.status, 'DRIFT_DETECTED');
});

// 11. Multi-domain & TaskType tracking
test('Calibrator tracks distinct domains and taskTypes with independent windows', () => {
  const c = new Calibrator();
  c.setDomainWindow('nlp', 20);
  assert.strictEqual(c.getDomainWindow('nlp'), 20);

  for (let i = 0; i < 15; i++) {
    c.record({ id: `nlp-${i}`, probability: 0.7, domain: 'nlp', taskType: 'classification' });
    c.resolve(`nlp-${i}`, 1);
  }
  for (let i = 0; i < 10; i++) {
    c.record({ id: `vision-${i}`, probability: 0.3, domain: 'vision', taskType: 'detection' });
    c.resolve(`vision-${i}`, 0);
  }

  const domains = c.getDomains();
  assert.deepStrictEqual(domains, ['nlp', 'vision']);

  const nlpTasks = c.getTaskTypes('nlp');
  assert.deepStrictEqual(nlpTasks, ['classification']);

  const allReports = c.getAllDomainReports();
  assert(allReports.combined);
  assert.strictEqual(allReports.combined.totalRecorded, 25);
  assert.strictEqual(allReports.domains.nlp.totalRecorded, 15);
  assert.strictEqual(allReports.domains.vision.totalRecorded, 10);
});

// 12. Serialization: toJSON() / fromJSON()
test('Calibrator serializes to JSON and recovers identical state', () => {
  const c1 = new Calibrator({ defaultWindowSize: 250 });
  c1.setDomainWindow('finance', 50);
  c1.record({ id: 's1', probability: 0.65, domain: 'finance', taskType: 'arbitrage' });
  c1.resolve('s1', 1);
  c1.record({ id: 's2', probability: 0.25, domain: 'finance', taskType: 'arbitrage' });

  const serialized = c1.toJSON();
  const jsonStr = JSON.stringify(serialized);

  // Restore via static method
  const c2 = Calibrator.fromJSON(jsonStr);
  assert.strictEqual(c2.defaultWindowSize, 250);
  assert.strictEqual(c2.getDomainWindow('finance'), 50);
  assert.strictEqual(c2.getPrediction('s1').actual, 1);
  assert.strictEqual(c2.getPrediction('s2').actual, null);

  const rep1 = c1.getReport({ domain: 'finance' });
  const rep2 = c2.getReport({ domain: 'finance' });
  assert.strictEqual(rep1.totalRecorded, rep2.totalRecorded);
  assert.strictEqual(rep1.resolvedCount, rep2.resolvedCount);
});

console.log(`\nTests finished: ${passed} passed, ${failed} failed.`);
if (failed > 0) {
  process.exit(1);
}
