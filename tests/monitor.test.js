import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ActionMonitor,
  WelfordAccumulator,
  RollingWindow,
  CusumDetector,
  EwmaDetector,
  PageHinkleyDetector,
  MonitorConfig,
  AnomalySchema,
  DriftResult,
} from '../kernel/math/monitor.js';

// ===========================================================================
// 1. WelfordAccumulator Tests
// ===========================================================================

test('WelfordAccumulator: empty and single-value states', () => {
  const acc = new WelfordAccumulator();

  assert.equal(acc.count(), 0);
  assert.equal(acc.mean(), 0);
  assert.equal(acc.variance(), 0);
  assert.equal(acc.stddev(), 0);
  assert.equal(acc.min(), 0);
  assert.equal(acc.max(), 0);
  assert.equal(acc.sum(), 0);

  acc.update(42);
  assert.equal(acc.count(), 1);
  assert.equal(acc.mean(), 42);
  assert.equal(acc.variance(true), 0);
  assert.equal(acc.variance(false), 0);
  assert.equal(acc.stddev(), 0);
  assert.equal(acc.min(), 42);
  assert.equal(acc.max(), 42);
  assert.equal(acc.sum(), 42);
});

test('WelfordAccumulator: standard textbook sample moments', () => {
  // Known sample: [2, 4, 4, 4, 5, 5, 7, 9]
  // n = 8, sum = 40, mean = 5.0
  // sample variance = 32 / 7 = 4.57142857..., sample std = 2.1380899...
  // population variance = 32 / 8 = 4.0, population std = 2.0
  const acc = new WelfordAccumulator();
  const dataset = [2, 4, 4, 4, 5, 5, 7, 9];
  for (const x of dataset) {
    acc.update(x);
  }

  assert.equal(acc.count(), 8);
  assert.equal(acc.sum(), 40);
  assert.equal(acc.mean(), 5.0);
  assert.equal(acc.min(), 2);
  assert.equal(acc.max(), 9);

  const sampleVar = acc.variance(true);
  const popVar = acc.variance(false);
  assert.ok(Math.abs(sampleVar - (32 / 7)) < 1e-10);
  assert.ok(Math.abs(popVar - 4.0) < 1e-10);
  assert.ok(Math.abs(acc.stddev(false) - 2.0) < 1e-10);

  // Z-Score checks
  const zVal = acc.zScore(5.0);
  assert.equal(zVal, 0.0);
  const zOutlier = acc.zScore(5.0 + 2 * acc.stddev(true));
  assert.ok(Math.abs(zOutlier - 2.0) < 1e-10);
});

test('WelfordAccumulator: catastrophic cancellation resistance', () => {
  // Large offset test: values clustered near 1e9
  const acc = new WelfordAccumulator();
  const base = 1e9;
  const offsets = [1, 2, 3, 4, 5];
  for (const o of offsets) {
    acc.update(base + o);
  }

  assert.equal(acc.count(), 5);
  assert.equal(acc.mean(), base + 3);
  // Sample variance of [1, 2, 3, 4, 5] is 2.5
  assert.ok(Math.abs(acc.variance(true) - 2.5) < 1e-8);
});

test('WelfordAccumulator: non-finite input guards', () => {
  const acc = new WelfordAccumulator();
  assert.throws(() => acc.update(NaN), TypeError);
  assert.throws(() => acc.update(Infinity), TypeError);
  assert.throws(() => acc.update(-Infinity), TypeError);
  assert.throws(() => acc.update('not a number'), TypeError);
});

test('WelfordAccumulator: parallel merge (Chan et al., 1979)', () => {
  const datasetA = [1, 2, 3, 4];
  const datasetB = [5, 6, 7, 8, 9, 10];

  const accA = new WelfordAccumulator();
  for (const v of datasetA) accA.update(v);

  const accB = new WelfordAccumulator();
  for (const v of datasetB) accB.update(v);

  const accFull = new WelfordAccumulator();
  for (const v of [...datasetA, ...datasetB]) accFull.update(v);

  accA.merge(accB);

  assert.equal(accA.count(), accFull.count());
  assert.ok(Math.abs(accA.mean() - accFull.mean()) < 1e-10);
  assert.ok(Math.abs(accA.variance(true) - accFull.variance(true)) < 1e-10);
  assert.equal(accA.min(), accFull.min());
  assert.equal(accA.max(), accFull.max());
  assert.equal(accA.sum(), accFull.sum());
});

test('WelfordAccumulator: serialization round-trip', () => {
  const acc = new WelfordAccumulator();
  acc.update(10).update(20).update(30);

  const json = acc.toJSON();
  const restored = WelfordAccumulator.fromJSON(json);

  assert.equal(restored.count(), acc.count());
  assert.equal(restored.mean(), acc.mean());
  assert.equal(restored.variance(true), acc.variance(true));
  assert.equal(restored.min(), acc.min());
  assert.equal(restored.max(), acc.max());
  assert.equal(restored.sum(), acc.sum());
});

// ===========================================================================
// 2. RollingWindow Tests (Quantiles & IQR)
// ===========================================================================

test('RollingWindow: capacity bounding and quantiles', () => {
  const win = new RollingWindow(5);
  for (let i = 1; i <= 10; i++) {
    win.push(i);
  }

  assert.equal(win.count(), 5);
  assert.deepEqual(win.values(), [6, 7, 8, 9, 10]);

  // Quantiles on [6, 7, 8, 9, 10]
  assert.equal(win.median(), 8);
  assert.equal(win.q1(), 7);
  assert.equal(win.q3(), 9);
  assert.equal(win.iqr(), 2);

  const fences = win.fences(1.5);
  assert.equal(fences.lower, 7 - 1.5 * 2); // 4
  assert.equal(fences.upper, 9 + 1.5 * 2); // 12
});

test('RollingWindow: serialization round-trip', () => {
  const win = new RollingWindow(10);
  win.push(5);
  win.push(15);
  win.push(25);

  const json = win.toJSON();
  const restored = RollingWindow.fromJSON(json);

  assert.equal(restored.count(), 3);
  assert.equal(restored.median(), 15);
  assert.equal(restored.capacity, 10);
});

// ===========================================================================
// 3. Drift Detectors Tests (CUSUM, EWMA, Page-Hinkley)
// ===========================================================================

test('CusumDetector: detects significant positive shift', () => {
  const cusum = new CusumDetector({
    slackMultiplier: 0.5,
    thresholdMultiplier: 3.0,
    minSamples: 5,
  });

  const baselineMean = 50;
  const baselineStd = 5;

  // In-control stream
  for (let i = 0; i < 10; i++) {
    const res = cusum.update(baselineMean + (i % 2 === 0 ? 1 : -1), baselineMean, baselineStd);
    assert.equal(res.detected, false);
    assert.equal(res.method, 'cusum');
  }

  // Out-of-control shift
  let detected = false;
  let finalRes = null;
  for (let i = 0; i < 10; i++) {
    finalRes = cusum.update(75, baselineMean, baselineStd);
    if (finalRes.detected) {
      detected = true;
      break;
    }
  }

  assert.equal(detected, true);
  assert.equal(finalRes.direction, 'increase');
  assert.ok(finalRes.statistic > finalRes.threshold);
  assert.ok(finalRes.changePoint !== undefined);
});

test('EwmaDetector: detects persistent mean drift', () => {
  const ewma = new EwmaDetector({
    lambda: 0.2,
    lMultiplier: 2.5,
    minSamples: 5,
  });

  const baselineMean = 100;
  const baselineStd = 10;

  // Stable sequence
  for (let i = 0; i < 10; i++) {
    const res = ewma.update(100, baselineMean, baselineStd);
    assert.equal(res.detected, false);
    assert.equal(res.method, 'ewma');
  }

  // Step decrease
  let detected = false;
  let finalRes = null;
  for (let i = 0; i < 15; i++) {
    finalRes = ewma.update(40, baselineMean, baselineStd);
    if (finalRes.detected) {
      detected = true;
      break;
    }
  }

  assert.equal(detected, true);
  assert.equal(finalRes.direction, 'decrease');
});

test('PageHinkleyDetector: detects mean shift in sequence', () => {
  const ph = new PageHinkleyDetector({
    delta: 0.5,
    threshold: 10.0,
    minSamples: 5,
  });

  // Flat series near 10
  for (let i = 0; i < 15; i++) {
    const res = ph.update(10.0 + (i % 2 === 0 ? 0.2 : -0.2));
    assert.equal(res.detected, false);
    assert.equal(res.method, 'page-hinkley');
  }

  // Large upward jump
  let detected = false;
  let finalRes = null;
  for (let i = 0; i < 15; i++) {
    finalRes = ph.update(35.0);
    if (finalRes.detected) {
      detected = true;
      break;
    }
  }

  assert.equal(detected, true);
  assert.equal(finalRes.direction, 'increase');
});

// ===========================================================================
// 4. ActionMonitor End-to-End Tests
// ===========================================================================

test('ActionMonitor: basic lifecycle and standard metrics accumulation', () => {
  const monitor = new ActionMonitor({
    minSamplesForAnomaly: 5,
    zScoreThreshold: 3.0,
  });

  // Action 1: TOOL_CALL
  const start1 = monitor.startAction('act_001', 'TOOL_CALL');
  assert.equal(start1.actionId, 'act_001');
  assert.equal(start1.actionType, 'TOOL_CALL');

  const end1 = monitor.endAction('act_001', {
    success: true,
    cost: 0.05,
    confidence: 0.95,
    utility: 12.0,
    executionTimeMs: 150,
  });

  assert.equal(end1.actionId, 'act_001');
  assert.equal(end1.actionType, 'TOOL_CALL');
  assert.equal(end1.durationMs, 150);
  assert.equal(end1.metrics.cost, 0.05);
  assert.equal(end1.metrics.confidence, 0.95);
  assert.equal(end1.metrics.utility, 12.0);
  assert.equal(end1.metrics.successRate, 1);
  assert.equal(end1.anomalies.length, 0);

  // Check statistics
  const stats = monitor.getStatistics('TOOL_CALL');
  assert.equal(stats.actionCount, 1);
  assert.equal(stats.totalCost, 0.05);
  assert.equal(stats.performance.successRate, 1.0);
  assert.equal(stats.metrics.executionTimeMs.mean, 150);
  assert.equal(stats.metrics.cost.mean, 0.05);
});

test('ActionMonitor: Z-Score anomaly detection', () => {
  const monitor = new ActionMonitor({
    minSamplesForAnomaly: 5,
    zScoreThreshold: 3.0,
  });

  // Seed baseline distribution with 10 normal actions
  for (let i = 0; i < 10; i++) {
    monitor.startAction(`normal_${i}`, 'INFERENCE');
    monitor.endAction(`normal_${i}`, {
      executionTimeMs: 100 + (i % 2 === 0 ? 5 : -5),
      cost: 0.01,
      confidence: 0.9,
    });
  }

  // Trigger outlier (> 3 sigma)
  monitor.startAction('outlier_act', 'INFERENCE');
  const endOutlier = monitor.endAction('outlier_act', {
    executionTimeMs: 800, // Massive spike
    cost: 0.01,
    confidence: 0.9,
  });

  assert.ok(endOutlier.anomalies.length > 0);
  const zAnomaly = endOutlier.anomalies.find((a) => a.method === 'z-score' && a.metric === 'executionTimeMs');
  assert.ok(zAnomaly);
  assert.ok(zAnomaly.zScore > 3.0);
  assert.equal(zAnomaly.actionId, 'outlier_act');

  // Verify schema validation
  AnomalySchema.parse(zAnomaly);

  // Check monitor anomalies retrieval
  const recorded = monitor.getAnomalies({ metric: 'executionTimeMs' });
  assert.ok(recorded.length >= 1);
});

test('ActionMonitor: Hard threshold anomaly detection', () => {
  const monitor = new ActionMonitor({
    thresholds: {
      cost: { max: 0.50 }, // max 50 cents
      confidence: { min: 0.40 }, // min 40%
    },
  });

  monitor.startAction('cost_spike', 'DB_QUERY');
  const res = monitor.endAction('cost_spike', {
    cost: 2.50, // Violates max 0.50
    confidence: 0.20, // Violates min 0.40
    executionTimeMs: 50,
  });

  assert.ok(res.anomalies.length >= 2);
  const costAnom = res.anomalies.find((a) => a.metric === 'cost' && a.method === 'threshold');
  const confAnom = res.anomalies.find((a) => a.metric === 'confidence' && a.method === 'threshold');

  assert.ok(costAnom);
  assert.ok(confAnom);
  assert.equal(costAnom.severity, 'critical'); // Exceeded by > 50%
});

test('ActionMonitor: Custom metric recording via recordMetric', () => {
  const monitor = new ActionMonitor();

  const res1 = monitor.recordMetric('AGENT_REASONING', 'tokenCount', 500);
  assert.equal(res1.actionType, 'AGENT_REASONING');
  assert.equal(res1.metric, 'tokenCount');
  assert.equal(res1.value, 500);
  assert.equal(res1.statistics.count, 1);
  assert.equal(res1.statistics.mean, 500);

  const res2 = monitor.recordMetric('AGENT_REASONING', 'tokenCount', 700);
  assert.equal(res2.statistics.count, 2);
  assert.equal(res2.statistics.mean, 600);
  assert.equal(res2.statistics.min, 500);
  assert.equal(res2.statistics.max, 700);
});

test('ActionMonitor: Performance metrics (success rate, trends, throughput)', () => {
  const monitor = new ActionMonitor({ throughputWindowMs: 60000 });

  // 4 successes, 1 failure
  for (let i = 0; i < 5; i++) {
    monitor.startAction(`step_${i}`, 'PIPELINE');
    monitor.endAction(`step_${i}`, {
      success: i !== 4, // 5th fails
      executionTimeMs: 100 + i * 20,
      cost: 0.10,
    });
  }

  const stats = monitor.getStatistics('PIPELINE');
  assert.equal(stats.actionCount, 5);
  assert.equal(stats.totalCost, 0.50);
  assert.equal(stats.performance.successRate, 0.8);
  assert.equal(stats.performance.rollingSuccessRate, 0.8);
  assert.ok(stats.throughputActionsPerMinute > 0);
  assert.ok(stats.performance.executionTimeTrend.ratio > 0);
});

test('ActionMonitor: Drift report generation', () => {
  const monitor = new ActionMonitor({
    cusum: { slackMultiplier: 0.5, thresholdMultiplier: 2.0, minSamples: 5 },
  });

  // Feed 10 steady observations
  for (let i = 0; i < 10; i++) {
    monitor.startAction(`steady_${i}`, 'TASK');
    monitor.endAction(`steady_${i}`, { executionTimeMs: 100, cost: 0.05 });
  }

  // Feed 10 shifted observations
  for (let i = 0; i < 10; i++) {
    monitor.startAction(`shifted_${i}`, 'TASK');
    monitor.endAction(`shifted_${i}`, { executionTimeMs: 400, cost: 0.05 });
  }

  const driftReport = monitor.getDriftReport({ actionType: 'TASK', metric: 'executionTimeMs' });
  assert.equal(typeof driftReport.timestamp, 'number');
  assert.equal(typeof driftReport.detected, 'boolean');
  assert.ok(driftReport.results.length > 0);

  // Validate each result against DriftResult schema
  for (const r of driftReport.results) {
    DriftResult.parse(r);
  }
});

test('ActionMonitor: Serialization toJSON / fromJSON round-trip', () => {
  const original = new ActionMonitor({
    zScoreThreshold: 2.8,
  });

  // Populate data
  for (let i = 0; i < 6; i++) {
    original.startAction(`act_${i}`, 'SYSTEM');
    original.endAction(`act_${i}`, {
      executionTimeMs: 200 + i * 10,
      cost: 0.02,
      confidence: 0.9,
      success: true,
    });
  }

  const json = original.toJSON();
  const restored = ActionMonitor.fromJSON(json);

  const origStats = original.getStatistics('SYSTEM');
  const restStats = restored.getStatistics('SYSTEM');

  assert.equal(restStats.actionCount, origStats.actionCount);
  assert.equal(restStats.totalCost, origStats.totalCost);
  assert.equal(restStats.performance.successRate, origStats.performance.successRate);
  assert.equal(restStats.metrics.executionTimeMs.mean, origStats.metrics.executionTimeMs.mean);
  assert.equal(restStats.metrics.executionTimeMs.count, origStats.metrics.executionTimeMs.count);
  assert.equal(restored.config.zScoreThreshold, 2.8);
});

test('ActionMonitor: Reset clears all internal state', () => {
  const monitor = new ActionMonitor();
  monitor.startAction('temp', 'TEMP');
  monitor.endAction('temp', { executionTimeMs: 100, cost: 0.05 });

  assert.equal(monitor.completedActionsCount, 1);
  assert.equal(monitor.totalCost, 0.05);

  monitor.reset();

  assert.equal(monitor.completedActionsCount, 0);
  assert.equal(monitor.totalCost, 0);
  assert.equal(monitor.inFlightActions.size, 0);
  assert.equal(monitor.anomalies.length, 0);

  const stats = monitor.getStatistics();
  assert.equal(stats.global.totalActions, 0);
  assert.equal(stats.global.totalCost, 0);
});
