/**
 * Test Suite: Thinking Organism 2.0 Formal Mathematics Substrate
 * Tests:
 * 1. Bayesian Multi-Armed Bandit, Beta quantiles, Marsaglia-Tsang Gamma generator, Pareto frontier, and scalarization.
 * 2. POMDP BeliefState exact Bayesian updating, Shannon entropy, and BellmanValueEstimator.
 * 3. Hoare logic {P} C {Q} triples, schema/bound/relational predicates, and AST/lexical loop termination.
 * 4. Unified math module exports.
 */

import assert from 'node:assert';
import { z } from 'zod';
import {
  // Bandit
  BayesianBandit,
  logGamma,
  logBeta,
  regularizedIncompleteBeta,
  betaPdf,
  betaQuantile,
  sampleGamma,
  sampleBeta,
  computeParetoFrontier,
  scalarizeMultiObjective,

  // POMDP
  BeliefState,
  BellmanValueEstimator,

  // Invariants
  HoareTriple,
  HoarePredicate,
  createSchemaPredicate,
  createNumericBoundPredicate,
  createRelationalPredicate,
  evaluateHoareTriple,
  verifyTermination,

  // Calibrator
  Calibrator,
  PredictionSchema,
  CalibrationReportSchema,
} from './kernel/math/index.js';

let passedTests = 0;
let failedTests = 0;

function runTest(name, fn) {
  try {
    fn();
    console.log(`✅ [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`❌ [FAIL] ${name}:`, err.message);
    failedTests++;
  }
}

async function runAsyncTest(name, fn) {
  try {
    await fn();
    console.log(`✅ [PASS] ${name}`);
    passedTests++;
  } catch (err) {
    console.error(`❌ [FAIL] ${name}:`, err.message);
    failedTests++;
  }
}

console.log('=== RUNNING THINKING ORGANISM 2.0 MATH SUBSTRATE TESTS ===\n');

// ---------------------------------------------------------------------------
// 1. Bandit & Statistical Foundations
// ---------------------------------------------------------------------------

runTest('Gamma & Beta Special Functions', () => {
  // Gamma(5) = 4! = 24 => ln(24) = 3.17805383
  const lnG5 = logGamma(5);
  assert(Math.abs(lnG5 - Math.log(24)) < 1e-10, `logGamma(5) mismatch: ${lnG5}`);

  // Beta(1, 1) = 1.0 => ln(1) = 0
  const lnB11 = logBeta(1, 1);
  assert(Math.abs(lnB11) < 1e-10, `logBeta(1, 1) mismatch: ${lnB11}`);

  // Incomplete beta at 0 and 1
  assert.strictEqual(regularizedIncompleteBeta(2, 3, 0), 0);
  assert.strictEqual(regularizedIncompleteBeta(2, 3, 1), 1);

  // Incomplete beta(1, 1, x) = x
  assert(Math.abs(regularizedIncompleteBeta(1, 1, 0.42) - 0.42) < 1e-10);
});

runTest('Beta Quantile Inversion', () => {
  // Uniform Beta(1, 1): quantile(p) = p
  for (const p of [0.1, 0.25, 0.5, 0.75, 0.95]) {
    const q = betaQuantile(1, 1, p);
    assert(Math.abs(q - p) < 1e-6, `Uniform beta quantile failed for p=${p}: got ${q}`);
  }

  // Monotonicity: higher quantile must yield higher value
  const q30 = betaQuantile(4, 2, 0.3);
  const q70 = betaQuantile(4, 2, 0.7);
  const q95 = betaQuantile(4, 2, 0.95);
  assert(q30 < q70, `Monotonicity check 1 failed: ${q30} >= ${q70}`);
  assert(q70 < q95, `Monotonicity check 2 failed: ${q70} >= ${q95}`);

  // Check roundtrip CDF(Quantile(p)) ≈ p
  const testP = 0.85;
  const quant = betaQuantile(5, 3, testP);
  const cdf = regularizedIncompleteBeta(5, 3, quant);
  assert(Math.abs(cdf - testP) < 1e-6, `CDF roundtrip mismatch: expected ${testP}, got ${cdf}`);
});

runTest('Marsaglia-Tsang Gamma & Beta Sampling', () => {
  // Sample shapes < 1 and shapes >= 1
  for (let i = 0; i < 20; i++) {
    const gSmall = sampleGamma(0.5);
    const gLarge = sampleGamma(4.2);
    assert(gSmall > 0, 'Gamma sample must be strictly positive');
    assert(gLarge > 0, 'Gamma sample must be strictly positive');

    const bSample = sampleBeta(2, 5);
    assert(bSample > 0 && bSample < 1, `Beta sample must be in (0, 1), got ${bSample}`);
  }
});

runTest('BayesianBandit Thompson & Bayes-UCB Operations', () => {
  const bandit = new BayesianBandit({ name: 'TestBandit', arms: ['arm1', 'arm2'] });

  // Update arm1 with positive reward, arm2 with zero
  for (let i = 0; i < 10; i++) {
    bandit.update('arm1', 1.0, { latencyMs: 30, cost: 0.0002 });
    bandit.update('arm2', 0.0, { latencyMs: 15, cost: 0.0001 });
  }

  // Bayes-UCB must favor arm1 over arm2
  const ucb = bandit.selectBayesUCB(0.95);
  assert.strictEqual(ucb.armId, 'arm1', `Bayes-UCB should select arm1, selected ${ucb.armId}`);
  assert(ucb.scores.arm1 > ucb.scores.arm2, 'arm1 score should exceed arm2');

  // Thompson sampling must select valid arm
  const th = bandit.selectThompson();
  assert(th.armId === 'arm1' || th.armId === 'arm2');

  // Serialization round-trip
  const json = bandit.toJSON();
  const rehydrated = BayesianBandit.fromJSON(json);
  assert.strictEqual(rehydrated.totalPulls, 20);
  assert.strictEqual(rehydrated.arms.get('arm1').pulls, 10);
});

runTest('Pareto Frontier Multi-Objective Optimization', () => {
  const candidates = [
    { id: 'fast_cheap_moderate', accuracy: 0.85, cost: 0.001, latency: 150 },
    { id: 'high_acc_moderate_cost', accuracy: 0.98, cost: 0.02, latency: 450 },
    { id: 'dominated_inferior', accuracy: 0.70, cost: 0.05, latency: 600 },
  ];

  const { frontier, dominated } = computeParetoFrontier(candidates);

  const frontierIds = frontier.map(c => c.id);
  assert(frontierIds.includes('fast_cheap_moderate'), 'fast_cheap_moderate must be Pareto-optimal');
  assert(frontierIds.includes('high_acc_moderate_cost'), 'high_acc_moderate_cost must be Pareto-optimal');
  assert(!frontierIds.includes('dominated_inferior'), 'dominated_inferior must not be in Pareto frontier');
  assert.strictEqual(dominated.length, 1);
  assert.strictEqual(dominated[0].id, 'dominated_inferior');
});

runTest('Multi-Objective Scalarization (Weighted Sum & Chebyshev)', () => {
  const item = { accuracy: 0.90, cost: 0.01, latency: 200 };
  const weights = { accuracy: 0.5, cost: 0.3, latency: 0.2 };
  const bounds = {
    accuracy: { min: 0.5, max: 1.0, direction: 'max' },
    cost: { min: 0.0, max: 0.05, direction: 'min' },
    latency: { min: 50, max: 500, direction: 'min' },
  };

  const ws = scalarizeMultiObjective(item, weights, bounds, { method: 'weighted_sum' });
  assert(ws.score > 0 && ws.score <= 1.0, `Weighted sum score invalid: ${ws.score}`);

  const cheb = scalarizeMultiObjective(item, weights, bounds, { method: 'chebyshev' });
  assert(cheb.score > 0 && cheb.score <= 1.0, `Chebyshev score invalid: ${cheb.score}`);
});

// ---------------------------------------------------------------------------
// 2. POMDP & Belief States
// ---------------------------------------------------------------------------

runTest('POMDP BeliefState Normalization & Entropy', () => {
  // 1. Uniform 2-state entropy = 1.0 bit
  const bUniform = new BeliefState({ states: ['s0', 's1'], probabilities: [0.5, 0.5] });
  assert.strictEqual(bUniform.probabilityOf('s0'), 0.5);
  assert.strictEqual(bUniform.probabilityOf('s1'), 0.5);
  assert.strictEqual(bUniform.entropy(2), 1.0);

  // 2. Deterministic state entropy = 0.0 bits
  const bCertain = new BeliefState({ states: ['s0', 's1'], probabilities: [1.0, 0.0] });
  assert.strictEqual(bCertain.entropy(2), 0.0);
  assert.strictEqual(bCertain.mostLikelyState().state, 's0');

  // 3. Normalization of unnormalized inputs
  const bUnnormalized = new BeliefState({ states: ['a', 'b', 'c'], probabilities: [10, 20, 10] });
  assert(Math.abs(bUnnormalized.probabilityOf('a') - 0.25) < 1e-10);
  assert(Math.abs(bUnnormalized.probabilityOf('b') - 0.50) < 1e-10);
  assert(Math.abs(bUnnormalized.probabilityOf('c') - 0.25) < 1e-10);

  // 4. Distance metrics
  const tv = bCertain.distanceTo(bUniform, 'tv');
  assert.strictEqual(tv, 0.5, `Total variation distance should be 0.5, got ${tv}`);
});

runTest('POMDP Exact Bayesian Belief Update & Bellman Value Iteration', () => {
  const states = ['S0', 'S1'];
  const actions = ['act_sense', 'act_commit'];
  const observations = ['obs_0', 'obs_1'];

  // Transition: act_sense preserves state, act_commit resets to uniform
  const transitionMatrix = {
    act_sense: { S0: { S0: 1.0, S1: 0.0 }, S1: { S0: 0.0, S1: 1.0 } },
    act_commit: { S0: { S0: 0.5, S1: 0.5 }, S1: { S0: 0.5, S1: 0.5 } },
  };

  // Observation: act_sense has 80% accuracy
  const observationModel = {
    act_sense: {
      S0: { obs_0: 0.8, obs_1: 0.2 },
      S1: { obs_0: 0.2, obs_1: 0.8 },
    },
    act_commit: {
      S0: { obs_0: 0.5, obs_1: 0.5 },
      S1: { obs_0: 0.5, obs_1: 0.5 },
    },
  };

  // Rewards: sense costs -1, commit yields +20 in S0, -20 in S1
  const rewardModel = {
    act_sense: { S0: -1, S1: -1 },
    act_commit: { S0: +20, S1: -20 },
  };

  const b0 = new BeliefState({ states, probabilities: [0.5, 0.5] });

  // Bayesian update after observing obs_0
  const b1 = b0.bayesianUpdate('act_sense', 'obs_0', transitionMatrix, observationModel);
  assert(Math.abs(b1.probabilityOf('S0') - 0.8) < 1e-10, `Posterior for S0 should be 0.8, got ${b1.probabilityOf('S0')}`);
  assert(Math.abs(b1.probabilityOf('S1') - 0.2) < 1e-10, `Posterior for S1 should be 0.2, got ${b1.probabilityOf('S1')}`);
  assert(b1.entropy() < b0.entropy(), 'Entropy must decrease after informative observation');

  // Bellman Value Estimator
  const estimator = new BellmanValueEstimator({
    states,
    actions,
    observations,
    transitionMatrix,
    observationModel,
    rewardModel,
    discount: 0.9,
  });

  // At high certainty of S0, optimal action should be act_commit
  const bConfident = new BeliefState({ states, probabilities: [0.95, 0.05] });
  const solConfident = estimator.solve(bConfident, 2);
  assert.strictEqual(solConfident.bestAction, 'act_commit', 'When confident in S0, should commit');

  // At high uncertainty (0.5, 0.5), act_commit has expected immediate reward 0.5 * 20 + 0.5 * (-20) = 0
  const solUncertain = estimator.solve(b0, 2);
  assert.strictEqual(solUncertain.bestAction, 'act_sense', 'When uncertain, should sense first');
});

// ---------------------------------------------------------------------------
// 3. Hoare Logic Invariants & Loop Termination
// ---------------------------------------------------------------------------

await runAsyncTest('Hoare Triple {P} C {Q} Contract Verification', async () => {
  // Test valid contract
  const triple = new HoareTriple({
    name: 'AddPositive',
    preconditions: [
      createSchemaPredicate('PositiveNumbers', z.object({
        a: z.number().positive(),
        b: z.number().positive(),
      })),
      new HoarePredicate({
        name: 'MaxInputCap',
        evaluator: (input) => input.a < 1000 && input.b < 1000,
      }),
    ],
    command: async (input) => ({ sum: input.a + input.b }),
    postconditions: [
      createNumericBoundPredicate('BoundSum', { field: 'sum', min: 2, max: 2000 }),
      createRelationalPredicate('RelationalCorrectness', (output, input) => {
        return output.sum === input.a + input.b;
      }),
    ],
  });

  // 1. Success case
  const resValid = await triple.verify({ input: { a: 15, b: 25 } });
  assert.strictEqual(resValid.verified, true);
  assert.strictEqual(resValid.result.sum, 40);

  // 2. Precondition failure
  const resPreFail = await triple.verify({ input: { a: -5, b: 25 } });
  assert.strictEqual(resPreFail.verified, false);
  assert.strictEqual(resPreFail.phase, 'precondition');

  // 3. Postcondition failure test
  const buggyTriple = new HoareTriple({
    name: 'BuggyTriple',
    command: async () => ({ count: -10 }),
    postconditions: [
      createNumericBoundPredicate('NonNegativeCount', { field: 'count', min: 0 }),
    ],
  });
  const resPostFail = await buggyTriple.verify();
  assert.strictEqual(resPostFail.verified, false);
  assert.strictEqual(resPostFail.phase, 'postcondition');
});

runTest('Static Loop Termination & Non-Divergence Analyzer', () => {
  // Valid terminating numeric for-loop
  const validFor = `
    function processArray(items) {
      let total = 0;
      for (let i = 0; i < items.length; i++) {
        total += items[i];
      }
      return total;
    }
  `;
  const resValidFor = verifyTermination(validFor);
  assert.strictEqual(resValidFor.terminates, true);
  assert.strictEqual(resValidFor.nonDivergenceScore, 1.0);
  assert.strictEqual(resValidFor.loopsFound.length, 1);
  assert(resValidFor.loopsFound[0].rankingFunction.includes('V(i)'));

  // Blatant infinite while loop without exit
  const infiniteWhile = `
    function spin() {
      while (true) {
        doSomething();
      }
    }
  `;
  const resInfinite = verifyTermination(infiniteWhile);
  assert.strictEqual(resInfinite.terminates, false);
  assert(resInfinite.violations.some(v => v.includes('while(true)')));

  // Diverging loop counter (i-- with i < 100)
  const divergentFor = `
    function loopWrong() {
      for (let i = 0; i < 100; i--) {
        work();
      }
    }
  `;
  const resDivergent = verifyTermination(divergentFor);
  assert.strictEqual(resDivergent.terminates, false);
  assert(resDivergent.violations.some(v => v.includes('Divergent loop counter')));

  // Well-founded recursion with base case guard
  const safeRecursion = `
    function factorial(n) {
      if (n <= 1) return 1;
      return n * factorial(n - 1);
    }
  `;
  const resSafeRec = verifyTermination(safeRecursion);
  assert.strictEqual(resSafeRec.terminates, true);
  assert.strictEqual(resSafeRec.recursiveFunctions.length, 1);
  assert.strictEqual(resSafeRec.recursiveFunctions[0].hasBaseCaseGuard, true);

  // Unbounded recursion without base case guard
  const unboundedRecursion = `
    function explode(x) {
      return explode(x + 1);
    }
  `;
  const resUnboundedRec = verifyTermination(unboundedRecursion);
  assert.strictEqual(resUnboundedRec.terminates, false);
  assert(resUnboundedRec.violations.some(v => v.includes('lacks conditional base-case guard')));
});

runTest('Continuous Calibration Tracker & Metacognitive Drift Monitoring', () => {
  const c = new Calibrator({ minSampleSize: 30 });
  for (let i = 0; i < 50; i++) {
    const id = `low-${i}`;
    c.record({ id, probability: 0.1, domain: 'test' });
    c.resolve(id, i % 10 === 0 ? 1 : 0);
  }
  for (let i = 0; i < 50; i++) {
    const id = `high-${i}`;
    c.record({ id, probability: 0.9, domain: 'test' });
    c.resolve(id, i % 10 !== 0 ? 1 : 0);
  }

  const report = c.getReport({ domain: 'test' });
  assert.strictEqual(report.resolvedCount, 100);
  assert(report.expectedCalibrationError < 0.05);
  assert(report.brierScore < 0.15);
  assert.strictEqual(report.status, 'WELL_CALIBRATED');
  assert.strictEqual(report.bins.length, 10);
  assert.strictEqual(report.reliabilityDiagram.points.length > 0, true);

  // Test drift detection: sudden sequence of wrong predictions
  for (let i = 0; i < 30; i++) {
    const id = `drift-${i}`;
    c.record({ id, probability: 0.9, domain: 'test' });
    c.resolve(id, 0);
  }
  const driftedReport = c.getReport({ domain: 'test' });
  assert.strictEqual(driftedReport.status, 'DRIFT_DETECTED');
  assert.strictEqual(driftedReport.drift.detected, true);

  // Serialization round-trip
  const json = JSON.stringify(c.toJSON());
  const restored = Calibrator.fromJSON(json);
  assert.strictEqual(restored.predictions.size, c.predictions.size);
});

console.log('\n==================================================');
console.log(`ALL TESTS FINISHED: Passed: ${passedTests}, Failed: ${failedTests}`);
console.log('==================================================');

if (failedTests > 0) {
  process.exit(1);
}
