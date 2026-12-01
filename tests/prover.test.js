import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import {
  ActionProver,
  builtinPreconditions,
  builtinPostconditions,
  invariantTemplates,
  isConverging,
  convergenceRate,
  hasConverged,
  stableSum,
  clamp,
  ProverSpecSchema,
  VerificationResultSchema,
} from '../kernel/math/prover.js';
import { HoarePredicate } from '../kernel/math/invariants.js';

test('Numerical utilities: stableSum and clamp', () => {
  // stableSum
  assert.equal(stableSum([]), 0.0);
  assert.equal(stableSum([0.1, 0.2, 0.3]), 0.6);
  assert.ok(Math.abs(stableSum([1e16, 1, -1e16]) - 1) < 1e-12);
  assert.ok(Number.isNaN(stableSum([1, NaN])));
  assert.ok(Number.isNaN(stableSum([1, Infinity])));

  // clamp
  assert.equal(clamp(0.5, 0, 1), 0.5);
  assert.equal(clamp(-0.2, 0, 1), 0);
  assert.equal(clamp(1.5, 0, 1), 1);
  assert.equal(clamp(NaN, 0, 1), 0);
});

test('Built-in Preconditions: budgetSufficient', () => {
  const { budgetSufficient } = builtinPreconditions;

  // Direct numbers
  assert.equal(budgetSufficient(10, 50).passed, true);
  assert.equal(budgetSufficient(50, 50).passed, true);
  assert.equal(budgetSufficient(50.01, 50).passed, false);
  assert.equal(budgetSufficient(-5, 50).passed, false);
  assert.equal(budgetSufficient(10, -5).passed, false);
  assert.equal(budgetSufficient(NaN, 50).passed, false);

  // Object forms
  assert.equal(budgetSufficient({ cost: 10 }, 50).passed, true);
  assert.equal(budgetSufficient({ cost: 60, budget: 50 }).passed, false);

  // As HoarePredicate
  const pred = budgetSufficient.asPredicate(100);
  assert.equal(pred.evaluate({ cost: 80 }).valid, true);
  assert.equal(pred.evaluate({ cost: 120 }).valid, false);
});

test('Built-in Preconditions: probabilityValid', () => {
  const { probabilityValid } = builtinPreconditions;

  assert.equal(probabilityValid(0).passed, true);
  assert.equal(probabilityValid(1).passed, true);
  assert.equal(probabilityValid(0.42).passed, true);
  assert.equal(probabilityValid(-0.01).passed, false);
  assert.equal(probabilityValid(1.05).passed, false);
  assert.equal(probabilityValid(NaN).passed, false);
  assert.equal(probabilityValid(Infinity).passed, false);

  // Object
  assert.equal(probabilityValid({ probability: 0.8 }).passed, true);

  // As HoarePredicate
  const pred = probabilityValid.asPredicate('p');
  assert.equal(pred.evaluate({ p: 0.5 }).valid, true);
  assert.equal(pred.evaluate({ p: -1 }).valid, false);
});

test('Built-in Preconditions: parametersFinite', () => {
  const { parametersFinite } = builtinPreconditions;

  assert.equal(parametersFinite({ a: 1, b: [2, 3], c: { d: 4.5 } }).passed, true);
  assert.equal(parametersFinite({ a: 1, b: NaN }).passed, false);
  assert.equal(parametersFinite({ a: 1, b: [2, Infinity] }).passed, false);
  assert.equal(parametersFinite(null).passed, false);
  assert.equal(parametersFinite(undefined).passed, false);

  // Circular reference detection
  const circular = { a: 1 };
  circular.self = circular;
  assert.equal(parametersFinite(circular).passed, true);
});

test('Built-in Preconditions: inputNotEmpty', () => {
  const { inputNotEmpty } = builtinPreconditions;

  assert.equal(inputNotEmpty('valid').passed, true);
  assert.equal(inputNotEmpty([1, 2]).passed, true);
  assert.equal(inputNotEmpty({ a: 1 }).passed, true);
  assert.equal(inputNotEmpty(0).passed, true);
  assert.equal(inputNotEmpty(false).passed, true);

  // Empty cases
  assert.equal(inputNotEmpty(null).passed, false);
  assert.equal(inputNotEmpty(undefined).passed, false);
  assert.equal(inputNotEmpty('').passed, false);
  assert.equal(inputNotEmpty('   ').passed, false);
  assert.equal(inputNotEmpty([]).passed, false);
  assert.equal(inputNotEmpty({}).passed, false);
  assert.equal(inputNotEmpty(new Set()).passed, false);
});

test('Built-in Preconditions: riskWithinLimits', () => {
  const { riskWithinLimits } = builtinPreconditions;

  assert.equal(riskWithinLimits(50, 100).passed, true);
  assert.equal(riskWithinLimits(100, 100).passed, true);
  assert.equal(riskWithinLimits(101, 100).passed, false);
  assert.equal(riskWithinLimits(-5, 100).passed, false);
  assert.equal(riskWithinLimits(NaN, 100).passed, false);

  // Object
  assert.equal(riskWithinLimits({ maxLoss: 50, riskLimit: 100 }).passed, true);
});

test('Built-in Postconditions: outputNotNull', () => {
  const { outputNotNull } = builtinPostconditions;

  assert.equal(outputNotNull({ result: 42 }).passed, true);
  assert.equal(outputNotNull(0).passed, true);
  assert.equal(outputNotNull(false).passed, true);
  assert.equal(outputNotNull(null).passed, false);
  assert.equal(outputNotNull(undefined).passed, false);
});

test('Built-in Postconditions: executionWithinTimeout', () => {
  const { executionWithinTimeout } = builtinPostconditions;

  assert.equal(executionWithinTimeout(150, 500).passed, true);
  assert.equal(executionWithinTimeout(500, 500).passed, true);
  assert.equal(executionWithinTimeout(501, 500).passed, false);
  assert.equal(executionWithinTimeout(-1, 500).passed, false);
});

test('Built-in Postconditions: costWithinEstimate', () => {
  const { costWithinEstimate } = builtinPostconditions;

  // 100 estimated, 10% tolerance -> max 110
  assert.equal(costWithinEstimate(105, 100, 0.1).passed, true);
  assert.equal(costWithinEstimate(110, 100, 0.1).passed, true);
  assert.equal(costWithinEstimate(115, 100, 0.1).passed, false);
  assert.equal(costWithinEstimate(-1, 100).passed, false);
});

test('Built-in Postconditions: resultBounded', () => {
  const { resultBounded } = builtinPostconditions;

  assert.equal(resultBounded(5, null, 0, 10).passed, true);
  assert.equal(resultBounded(-1, null, 0, 10).passed, false);
  assert.equal(resultBounded(15, null, 0, 10).passed, false);

  // Nested field
  assert.equal(resultBounded({ metric: { score: 0.95 } }, 'metric.score', 0, 1).passed, true);
  assert.equal(resultBounded({ metric: { score: 1.5 } }, 'metric.score', 0, 1).passed, false);
  assert.equal(resultBounded({ metric: 'not_number' }, 'metric', 0, 1).passed, false);
});

test('Built-in Postconditions: monotonicProgress', () => {
  const { monotonicProgress } = builtinPostconditions;

  // Increase
  assert.equal(monotonicProgress(10, 15, null, 'increase').passed, true);
  assert.equal(monotonicProgress(15, 15, null, 'increase').passed, true);
  assert.equal(monotonicProgress(15, 10, null, 'increase').passed, false);

  // Strict increase
  assert.equal(monotonicProgress(10, 15, null, 'strict_increase').passed, true);
  assert.equal(monotonicProgress(15, 15, null, 'strict_increase').passed, false);

  // Decrease
  assert.equal(monotonicProgress(15, 10, null, 'decrease').passed, true);
  assert.equal(monotonicProgress(10, 15, null, 'decrease').passed, false);

  // Object / nested field
  assert.equal(monotonicProgress({ loss: 0.5 }, { loss: 0.3 }, 'loss', 'decrease').passed, true);
});

test('Invariant Templates: nonNegativeBalance', () => {
  const { nonNegativeBalance } = invariantTemplates;

  assert.equal(nonNegativeBalance({ balance: 100 }).held, true);
  assert.equal(nonNegativeBalance({ balance: 0 }).held, true);
  assert.equal(nonNegativeBalance({ balance: -0.01 }).held, false);
  assert.equal(nonNegativeBalance(50).held, true);
  assert.equal(nonNegativeBalance(-5).held, false);
});

test('Invariant Templates: conservationLaw', () => {
  const { conservationLaw } = invariantTemplates;

  // Numbers
  assert.equal(conservationLaw(100, 100, 1e-6).held, true);
  assert.equal(conservationLaw(100, 100.0000001, 1e-6).held, true);
  assert.equal(conservationLaw(100, 105, 1e-6).held, false);

  // Arrays
  assert.equal(conservationLaw([10, 20, 30], [25, 35], 1e-6).held, true);
  assert.equal(conservationLaw([10, 20], [50], 1e-6).held, false);
});

test('Invariant Templates: probabilityNormalization', () => {
  const { probabilityNormalization } = invariantTemplates;

  // Array
  assert.equal(probabilityNormalization([0.3, 0.7]).held, true);
  assert.equal(probabilityNormalization([0.25, 0.25, 0.25, 0.25]).held, true);
  assert.equal(probabilityNormalization([0.3, 0.8]).held, false);
  assert.equal(probabilityNormalization([-0.1, 1.1]).held, false);
  assert.equal(probabilityNormalization([]).held, false);

  // Object
  assert.equal(probabilityNormalization({ heads: 0.5, tails: 0.5 }).held, true);
});

test('Invariant Templates: monotonicity', () => {
  const { monotonicity } = invariantTemplates;

  assert.equal(monotonicity([1, 2, 3, 4], 'increasing').held, true);
  assert.equal(monotonicity([1, 2, 2, 4], 'increasing').held, true);
  assert.equal(monotonicity([1, 2, 2, 4], 'strictly_increasing').held, false);
  assert.equal(monotonicity([4, 3, 2, 1], 'decreasing').held, true);
  assert.equal(monotonicity([4, 3, 3, 1], 'strictly_decreasing').held, false);
  assert.equal(monotonicity([1, 3, 2], 'increasing').held, false);
});

test('Invariant Templates: boundedness', () => {
  const { boundedness } = invariantTemplates;

  assert.equal(boundedness(5, 0, 10).held, true);
  assert.equal(boundedness(-1, 0, 10).held, false);
  assert.equal(boundedness([1, 2, 5, 9], 0, 10).held, true);
  assert.equal(boundedness([1, 2, 15], 0, 10).held, false);
});

test('Convergence Checking: isConverging, convergenceRate, hasConverged', () => {
  // Geometric series converging to 0: 1, 0.5, 0.25, 0.125, 0.0625, 0.03125
  const seqGeo = [1, 0.5, 0.25, 0.125, 0.0625, 0.03125];
  const convGeo = isConverging(seqGeo);
  assert.equal(convGeo.converging, true);
  assert.equal(convGeo.trend, 'contracting');

  const rateGeo = convergenceRate(seqGeo);
  assert.ok(rateGeo.rate !== null && rateGeo.rate <= 0.51);

  // Oscillating divergent series: 1, -2, 4, -8, 16
  const seqDiv = [1, -2, 4, -8, 16];
  const convDiv = isConverging(seqDiv);
  assert.equal(convDiv.converging, false);

  // hasConverged with sliding window
  const convergedSeq = [1, 0.5, 0.2, 0.1, 0.1000001, 0.1000002, 0.1000001];
  const hasConv = hasConverged(convergedSeq, 3, 1e-4);
  assert.equal(hasConv.converged, true);
  assert.ok(hasConv.spread <= 1e-4);

  const notYet = hasConverged([1, 2, 3, 4], 3, 1e-4);
  assert.equal(notYet.converged, false);
});

test('ActionProver: verifyPreconditions, verifyPostconditions, verifyInvariants, verifyBounds', () => {
  const action = { cost: 20, probability: 0.8, params: { lr: 0.01 }, input: 'query' };
  const result = { actualCost: 22, durationMs: 150, score: 0.92, output: 'result data' };
  const state = { balance: 1000, dist: [0.4, 0.6] };

  // Preconditions
  const pre = ActionProver.verifyPreconditions(action, [
    builtinPreconditions.budgetSufficient.asPredicate(50),
    builtinPreconditions.probabilityValid.asPredicate(),
    builtinPreconditions.parametersFinite.asPredicate('params'),
    builtinPreconditions.inputNotEmpty.asPredicate('input'),
    z.object({ cost: z.number().max(100) }),
  ]);
  assert.equal(pre.passed, true);
  assert.equal(pre.results.length, 5);

  // Postconditions
  const post = ActionProver.verifyPostconditions(action, result, [
    builtinPostconditions.outputNotNull.asPredicate('output'),
    builtinPostconditions.executionWithinTimeout.asPredicate(500),
    builtinPostconditions.costWithinEstimate.asPredicate(20, 0.2),
    builtinPostconditions.resultBounded.asPredicate('score', 0, 1),
    (res, act) => res.actualCost >= act.cost * 0.5,
  ]);
  assert.equal(post.passed, true);
  assert.equal(post.results.length, 5);

  // Invariants
  const inv = ActionProver.verifyInvariants(state, [
    invariantTemplates.nonNegativeBalance.asPredicate('balance'),
    invariantTemplates.probabilityNormalization.asPredicate('dist'),
  ]);
  assert.equal(inv.held, true);
  assert.equal(inv.results.length, 2);

  // Bounds
  const bounds = ActionProver.verifyBounds(result, [
    { field: 'score', min: 0, max: 1 },
    { field: 'durationMs', min: 0, max: 1000 },
  ]);
  assert.equal(bounds.allInBounds, true);
  assert.equal(bounds.results.length, 2);
});

test('ActionProver: fullVerification pipeline', () => {
  const action = { cost: 15, query: 'search', p: 0.9 };
  const result = {
    answer: 'found',
    durationMs: 80,
    confidence: 0.95,
    iterations: [1.0, 0.5, 0.25, 0.125, 0.0625, 0.03125],
  };

  const spec = {
    name: 'SearchActionVerification',
    preconditions: [
      builtinPreconditions.budgetSufficient.asPredicate(50),
      builtinPreconditions.inputNotEmpty.asPredicate('query'),
    ],
    postconditions: [
      builtinPostconditions.outputNotNull.asPredicate('answer'),
      builtinPostconditions.executionWithinTimeout.asPredicate(200),
    ],
    invariants: [
      () => ({ held: true, name: 'AlwaysTrueInvariant' }),
    ],
    bounds: [
      { field: 'confidence', min: 0, max: 1, target: 'result' },
    ],
    convergence: {
      sequenceField: 'iterations',
      tolerance: 1e-4,
      windowSize: 4,
      requireConvergence: false,
    },
  };

  const fullResult = ActionProver.fullVerification(action, result, spec);

  // Check structure matches prompt exactly
  assert.equal(typeof fullResult.verified, 'boolean');
  assert.equal(fullResult.verified, true);
  assert.ok(Array.isArray(fullResult.preconditions));
  assert.ok(Array.isArray(fullResult.postconditions));
  assert.ok(Array.isArray(fullResult.invariants));
  assert.ok(Array.isArray(fullResult.bounds));
  assert.ok(typeof fullResult.convergence === 'object');
  assert.equal(typeof fullResult.timestamp, 'number');

  // Validate with Zod
  const validated = VerificationResultSchema.parse(fullResult);
  assert.equal(validated.verified, true);
  assert.equal(validated.convergence.converging, true);
});

test('ActionProver: executeAndVerify end-to-end with HoareTriple', async () => {
  const prover = new ActionProver();
  const action = { cost: 10, value: 5 };

  const outcome = await prover.executeAndVerify({
    action,
    command: async (input) => {
      return { outputValue: input.value * 2, durationMs: 20 };
    },
    spec: {
      preconditions: [
        builtinPreconditions.budgetSufficient.asPredicate(20),
      ],
      postconditions: [
        builtinPostconditions.outputNotNull.asPredicate('outputValue'),
      ],
      bounds: [
        { field: 'outputValue', min: 0, max: 100 },
      ],
    },
  });

  assert.equal(outcome.verified, true);
  assert.equal(outcome.result.outputValue, 10);
  assert.equal(outcome.triplePhase, 'complete');
});
