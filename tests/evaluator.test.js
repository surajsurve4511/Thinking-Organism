import assert from 'node:assert';
import {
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
} from '../kernel/math/evaluator.js';
import { PreEvaluationSchema } from '../kernel/math/ledger.js';

console.log('=== TESTING PRE-ACTION MATHEMATICAL EVALUATOR ===\n');

// ---------------------------------------------------------------------------
// 1. Shannon Entropy & Numerical Epsilon Guards
// ---------------------------------------------------------------------------
console.log('1. Testing Shannon Entropy & Epsilon Guards...');
assert.strictEqual(calculateShannonEntropy(0), 0);
assert.strictEqual(calculateShannonEntropy(1), 0);
assert.strictEqual(calculateShannonEntropy(-0.1), 0);
assert.strictEqual(calculateShannonEntropy(1.1), 0);
assert.ok(Math.abs(calculateShannonEntropy(0.5) - 1.0) < 1e-12, 'H(0.5) must equal 1 bit');
assert.ok(calculateShannonEntropy(0.9) > 0 && calculateShannonEntropy(0.9) < 1);
assert.ok(calculateShannonEntropy(0.1) > 0 && calculateShannonEntropy(0.1) < 1);
console.log('  ✅ Shannon entropy exact values and epsilon guards verified');

// ---------------------------------------------------------------------------
// 2. Expected Utility Calculations
// ---------------------------------------------------------------------------
console.log('2. Testing Expected Utility Calculations...');
// p = 0.8, B = 100, L = 50, C = 10
// E[U] = 0.8 * 100 - 0.2 * 50 - 10 = 80 - 10 - 10 = 60
const u1 = calculateExpectedUtility(0.8, 100, 50, 10, 0.7, 0.9);
assert.strictEqual(u1.expected, 60);
// Conservative: 0.7 * 100 - 0.3 * 50 - 10 = 70 - 15 - 10 = 45
assert.strictEqual(u1.conservative, 45);
// Optimistic: 0.9 * 100 - 0.1 * 50 - 10 = 90 - 5 - 10 = 75
assert.strictEqual(u1.optimistic, 75);
// Variance: 0.8 * 0.2 * 150^2 = 0.16 * 22500 = 3600
assert.ok(Math.abs(u1.variance - 3600) < 1e-9, 'Variance matches expectation');
assert.ok(Math.abs(u1.standardDeviation - 60) < 1e-9, 'StdDev matches expectation');
console.log('  ✅ Expected, conservative, optimistic utility and variance verified');

// ---------------------------------------------------------------------------
// 3. Tail Risk Metrics: VaR, CVaR, Max Loss, Risk-Reward
// ---------------------------------------------------------------------------
console.log('3. Testing Tail Risk Metrics (VaR, CVaR, Max Loss)...');
// p = 0.8 => failureProb = 0.2 >= 0.05 (for 95% confidence)
// Loss on failure = C + L = 10 + 50 = 60
// VaR95 = 60, CVaR95 = 60, maxLoss = 60
const r1 = calculateRiskMetrics(0.8, 100, 50, 10, 8, 2, 0.95, 60);
assert.strictEqual(r1.maximumPossibleLoss, 60);
assert.strictEqual(r1.var, 60);
assert.strictEqual(r1.cvar, 60);
assert.strictEqual(r1.riskRewardRatio, 60 / 60); // 1.0

// Case where failureProb is very small: p = 0.98 => failureProb = 0.02 < 0.05
// lossFailure = 60, lossSuccess = 10 - 100 = -90
// VaR = -90 (gain of 90)
// CVaR = (0.02 * 60 + 0.03 * (-90)) / 0.05 = (1.2 - 2.7) / 0.05 = -1.5 / 0.05 = -30
const r2 = calculateRiskMetrics(0.98, 100, 50, 10, 98, 2, 0.95, 87);
assert.strictEqual(r2.var, -90);
assert.ok(Math.abs(r2.cvar - (-30)) < 1e-9);
assert.ok(r2.cvar >= r2.var, 'Coherent risk property: CVaR >= VaR');
console.log('  ✅ VaR, CVaR, max loss, and coherent risk properties verified');

// ---------------------------------------------------------------------------
// 4. Information Value: EVPI & EVSI (Beta Posterior Math)
// ---------------------------------------------------------------------------
console.log('4. Testing Information Value (EVPI & EVSI)...');
// Prior: alpha = 5, beta = 5 (mean = 0.5)
// B = 100, L = 50, C = 20
// E[U] = 0.5 * 100 - 0.5 * 50 - 20 = 50 - 25 - 20 = 5
const info = calculateInformationValue(5, 5, 100, 50, 20, 10, 5);
assert.ok(info.evpi >= 0, 'EVPI must be non-negative');
assert.ok(info.evsi >= 0, 'EVSI must be non-negative');
assert.ok(info.evsi <= info.evpi + 1e-9, 'EVSI cannot exceed EVPI');
assert.strictEqual(info.sampleSize, 10);
assert.ok(info.criticalSuccessThreshold !== null, 'Critical threshold exists');
console.log('  ✅ EVPI and EVSI satisfy Blackwell information bounds');

// ---------------------------------------------------------------------------
// 5. Sensitivity Analysis: Derivatives, Break-Even, Elasticity
// ---------------------------------------------------------------------------
console.log('5. Testing Sensitivity Analysis...');
// p = 0.8, B = 100, L = 50, C = 10, E[U] = 60
const sens = calculateSensitivity(0.8, 100, 50, 10, 60);
// dU/dp = B + L = 150
assert.strictEqual(sens.partialDerivatives.dUtility_dProbability, 150);
// dU/dB = p = 0.8
assert.strictEqual(sens.partialDerivatives.dUtility_dBenefit, 0.8);
// dU/dL = p - 1 = -0.2
assert.ok(Math.abs(sens.partialDerivatives.dUtility_dLoss - (-0.2)) < 1e-9);
// dU/dC = -1
assert.strictEqual(sens.partialDerivatives.dUtility_dCost, -1);
// Break-even: p* = (L + C) / (B + L) = (50 + 10) / 150 = 60 / 150 = 0.4
assert.ok(Math.abs(sens.breakEvenProbability - 0.4) < 1e-9);
assert.strictEqual(sens.isBreakEvenAchievable, true);
assert.ok(Math.abs(sens.safetyMargin - 0.4) < 1e-9);
// Elasticity:
// eps_p = 150 * 0.8 / 60 = 120 / 60 = 2.0
assert.ok(Math.abs(sens.elasticity.probability - 2.0) < 1e-9);
// eps_B = 0.8 * 100 / 60 = 80 / 60 = 1.3333333333333333
assert.ok(Math.abs(sens.elasticity.benefit - 4/3) < 1e-9);
// eps_L = -0.2 * 50 / 60 = -10 / 60 = -0.16666666666666666
assert.ok(Math.abs(sens.elasticity.loss - (-1/6)) < 1e-9);
// eps_C = -1 * 10 / 60 = -1/6
assert.ok(Math.abs(sens.elasticity.cost - (-1/6)) < 1e-9);

// Test zero-utility singular guard
const sensZero = calculateSensitivity(0.4, 100, 50, 10, 0);
assert.strictEqual(sensZero.elasticity.isSingular, true);
assert.strictEqual(sensZero.elasticity.probability, null);
console.log('  ✅ Sensitivity partial derivatives, break-even, and elasticity verified');

// ---------------------------------------------------------------------------
// 6. Kelly Criterion: Optimal Fraction & Position Sizing
// ---------------------------------------------------------------------------
console.log('6. Testing Kelly Criterion...');
// p = 0.8, B = 100, L = 50
// f* = (p * B - (1 - p) * L) / B = (0.8 * 100 - 0.2 * 50) / 100 = (80 - 10) / 100 = 0.70
const kelly = calculateKellyCriterion(0.8, 100, 50, 1000, 0.7, 50);
assert.strictEqual(kelly.optimalFraction, 0.7);
assert.strictEqual(kelly.halfKellyFraction, 0.35);
assert.strictEqual(kelly.quarterKellyFraction, 0.175);
assert.strictEqual(kelly.adjustedPositionSize, 700);
assert.strictEqual(kelly.halfKellyPositionSize, 350);
assert.strictEqual(kelly.isKellyCompliant, true); // cost 50 <= 700

// Negative edge test: p = 0.2, B = 100, L = 50
// f* = (0.2 * 100 - 0.8 * 50) / 100 = (20 - 40) / 100 = -0.20 => clamped to 0
const kellyNeg = calculateKellyCriterion(0.2, 100, 50, 1000);
assert.strictEqual(kellyNeg.rawFraction, -0.2);
assert.strictEqual(kellyNeg.optimalFraction, 0);
assert.strictEqual(kellyNeg.adjustedPositionSize, 0);
console.log('  ✅ Kelly criterion, clamping, and position sizing verified');

// ---------------------------------------------------------------------------
// 7. ActionEvaluator Class Full Evaluation
// ---------------------------------------------------------------------------
console.log('7. Testing ActionEvaluator class evaluate()...');
const evaluator = new ActionEvaluator({
  budget: 500,
  maxLoss: 200,
  defaultConfidenceLevel: 0.95,
});

const actionSpec = {
  name: 'lead_enrichment_query',
  type: 'api_request',
  cost: 15,
  successProbability: 0.85,
  successBenefit: 120,
  failureLoss: 30,
  parameters: { query: 'test' },
};

const result = evaluator.evaluate(actionSpec);
assert.strictEqual(result.action.name, 'lead_enrichment_query');
assert.strictEqual(result.action.type, 'api_request');
assert.strictEqual(result.action.cost, 15);
assert.strictEqual(result.action.successProbability, 0.85);
assert.ok(result.expectedUtility.expected > 0);
assert.ok(result.expectedUtility.conservative > 0);
assert.strictEqual(result.decision.recommendation, 'EXECUTE');
assert.strictEqual(result.decision.approved, true);
assert.ok(result.decision.score >= 50 && result.decision.score <= 100);

// Validate interoperability with ActionLedger PreEvaluationSchema
const preEval = ActionEvaluator.toPreEvaluation(result);
PreEvaluationSchema.parse(preEval);
assert.strictEqual(preEval.expectedUtility, result.expectedUtility.expected);
assert.strictEqual(preEval.risk.maxLoss, result.riskMetrics.maximumPossibleLoss);
console.log('  ✅ ActionEvaluator.evaluate() returns comprehensive evaluation and conforms to PreEvaluationSchema');

// ---------------------------------------------------------------------------
// 8. Evaluation with Beta Observations Estimate
// ---------------------------------------------------------------------------
console.log('8. Testing Evaluation with Beta Observations...');
const obsAction = {
  name: 'db_transaction',
  type: 'mutation',
  cost: 5,
  successBenefit: 50,
  failureLoss: 10,
  estimate: {
    kind: 'observations',
    successes: 18,
    failures: 2,
    priorAlpha: 1,
    priorBeta: 1,
  },
};
const obsResult = evaluator.evaluate(obsAction);
// alpha = 1 + 18 = 19, beta = 1 + 2 = 3. Mean p = 19 / 22 ~ 0.8636
assert.ok(Math.abs(obsResult.action.successProbability - 19/22) < 1e-9);
assert.strictEqual(obsResult.uncertainty.posteriorAlpha, 19);
assert.strictEqual(obsResult.uncertainty.posteriorBeta, 3);
assert.strictEqual(obsResult.uncertainty.effectiveSampleSize, 22);
console.log('  ✅ Observation-derived Beta posterior accurately calculated');

// ---------------------------------------------------------------------------
// 9. Batch Evaluation & Ranking
// ---------------------------------------------------------------------------
console.log('9. Testing batchEvaluate and ranking...');
const actions = [
  { name: 'low_yield', cost: 10, successProbability: 0.6, successBenefit: 20, failureLoss: 20 },
  { name: 'high_yield', cost: 10, successProbability: 0.9, successBenefit: 150, failureLoss: 20 },
  { name: 'medium_yield', cost: 10, successProbability: 0.75, successBenefit: 80, failureLoss: 20 },
];
const batch = evaluator.batchEvaluate(actions);
assert.strictEqual(batch.length, 3);
// Ranked descending by conservative utility
assert.strictEqual(batch[0].action.name, 'high_yield');
assert.strictEqual(batch[1].action.name, 'medium_yield');
assert.strictEqual(batch[2].action.name, 'low_yield');
console.log('  ✅ batchEvaluate correctly sorts actions by conservative utility descending');

// ---------------------------------------------------------------------------
// 10. Comparative Action Analysis
// ---------------------------------------------------------------------------
console.log('10. Testing Action Comparison...');
const comp = evaluator.compare(actions[1], actions[0]); // high vs low
assert.strictEqual(comp.preferred, 'high_yield');
assert.ok(comp.deltas.expectedUtility > 0);
assert.ok(comp.deltas.conservativeUtility > 0);
console.log('  ✅ compare() correctly identifies preferred action and deltas');

// ---------------------------------------------------------------------------
// 11. Edge Cases & Constraints
// ---------------------------------------------------------------------------
console.log('11. Testing Edge Cases & Constraints...');
// A. Budget violation
const overBudgetAction = {
  name: 'expensive_op',
  cost: 600, // Budget is 500
  successProbability: 0.99,
  successBenefit: 10000,
  failureLoss: 0,
};
const resBudget = evaluator.evaluate(overBudgetAction);
assert.strictEqual(resBudget.decision.recommendation, 'REJECT_CONSTRAINT_VIOLATION');
assert.strictEqual(resBudget.decision.approved, false);

// B. Negative expected utility -> Abstain
const negativeAction = {
  name: 'bad_bet',
  cost: 50,
  successProbability: 0.1,
  successBenefit: 10,
  failureLoss: 100,
};
const resNeg = evaluator.evaluate(negativeAction);
assert.strictEqual(resNeg.decision.recommendation, 'ABSTAIN');
assert.strictEqual(resNeg.decision.approved, false);

// C. Standalone evaluate function
const standaloneRes = evaluate({
  name: 'quick_check',
  cost: 0,
  successProbability: 0.7,
  successBenefit: 10,
  failureLoss: 0,
});
assert.strictEqual(standaloneRes.action.name, 'quick_check');
assert.strictEqual(standaloneRes.decision.approved, true);

// D. Aliases support: benefitIfSuccess / lossIfFailure
const aliasAction = {
  name: 'alias_action',
  cost: 5,
  successProbability: 0.8,
  benefitIfSuccess: 50,
  lossIfFailure: 10,
};
const aliasRes = evaluate(aliasAction);
assert.strictEqual(aliasRes.action.successBenefit, 50);
assert.strictEqual(aliasRes.action.failureLoss, 10);
assert.strictEqual(aliasRes.decision.approved, true);

console.log('  ✅ Edge cases, constraint rejections, and aliases verified');

console.log('\n🎉 ALL MATHEMATICAL ACTION EVALUATOR TESTS PASSED SUCCESSFULLY! 🎉');
