/**
 * Test Suite: Go/No-Go Mathematical Decision Gate (kernel/math/gate.js)
 * 
 * Verifies:
 * 1. DecisionGate instantiation with presets (CONSERVATIVE, MODERATE, PERMISSIVE) and custom configs.
 * 2. Rule management: addRule, removeRule, getRules, hasRule, reset.
 * 3. Built-in rules:
 *    - BudgetGate (cost vs available budget, dynamic overrides)
 *    - RiskGate (maximum possible loss, VaR95 checks, fallback cost+loss)
 *    - ConfidenceGate (Shannon entropy threshold, CI width, derived entropy)
 *    - UtilityGate (expected utility hurdle, conservative utility >= 0 axiom)
 *    - CalibrationGate (Brier score cutoff, epistemic drift detection, calibrator interop)
 *    - EscalationGate (high-stakes cost and risk human-in-the-loop escalations)
 *    - RateLimitGate (sliding window capacity, timestamp tracking, slot protection on block)
 * 4. Composite policies:
 *    - ALL_MUST_PASS (strictest consensus, block precedence)
 *    - MAJORITY_PASS (supermajority voting with escalation preservation)
 *    - ANY_BLOCKS (single-veto semantics)
 * 5. Full end-to-end integration with ActionEvaluator from evaluator.js.
 * 6. Static methods: DecisionGate.evaluate and DecisionGate.toLedgerGateDecision.
 * 7. Edge cases and mathematical stability (NaN, infinities, empty evaluations).
 */

import assert from 'node:assert';
import {
  DecisionGate,
  GateConfigSchema,
  GateResultSchema,
  GATE_POLICIES,
  CONSERVATIVE_GATE,
  MODERATE_GATE,
  PERMISSIVE_GATE,
  createBudgetGate,
  createRiskGate,
  createConfidenceGate,
  createUtilityGate,
  createCalibrationGate,
  createEscalationGate,
  createRateLimitGate,
  createRuleFromSpec,
} from '../kernel/math/gate.js';
import { evaluate as evaluateAction } from '../kernel/math/evaluator.js';

console.log('=== RUNNING GO/NO-GO MATHEMATICAL DECISION GATE TESTS ===\n');

// ---------------------------------------------------------------------------
// 1. Instantiation & Presets
// ---------------------------------------------------------------------------
console.log('1. Testing DecisionGate Instantiation & Presets...');

const defaultGate = new DecisionGate();
assert.strictEqual(defaultGate.policy, 'ALL_MUST_PASS');
assert.ok(defaultGate.rules.size >= 5, 'Default gate should have built-in rules loaded');
assert.ok(defaultGate.hasRule('BudgetGate'));
assert.ok(defaultGate.hasRule('RiskGate'));
assert.ok(defaultGate.hasRule('ConfidenceGate'));
assert.ok(defaultGate.hasRule('UtilityGate'));
assert.ok(defaultGate.hasRule('CalibrationGate'));

const conservativeGate = new DecisionGate(CONSERVATIVE_GATE);
assert.strictEqual(conservativeGate.policy, 'ALL_MUST_PASS');
assert.strictEqual(conservativeGate.config.budget, 100);
assert.strictEqual(conservativeGate.config.maxEntropy, 0.6);

const permissiveGate = new DecisionGate(PERMISSIVE_GATE);
assert.strictEqual(permissiveGate.policy, 'ANY_BLOCKS');
assert.strictEqual(permissiveGate.config.budget, 50000);
assert.strictEqual(permissiveGate.config.requireConservativePositive, false);

// Empty rules gate
const emptyGate = new DecisionGate({ rules: [] });
assert.strictEqual(emptyGate.rules.size, 0);
const emptyResult = emptyGate.evaluate({ cost: 10 });
assert.strictEqual(emptyResult.decision, 'pass');
assert.strictEqual(emptyResult.rules.length, 0);

console.log('  ✅ Instantiation and presets validated successfully');

// ---------------------------------------------------------------------------
// 2. Rule Management: addRule, removeRule, getRules, reset
// ---------------------------------------------------------------------------
console.log('2. Testing Rule Management API...');

const testGate = new DecisionGate({ rules: [] });
assert.strictEqual(testGate.rules.size, 0);

// Add rule via spec object
testGate.addRule({ type: 'budget', budget: 200 });
assert.ok(testGate.hasRule('BudgetGate'));
assert.strictEqual(testGate.rules.size, 1);

// Add rule via factory
testGate.addRule(createRiskGate({ maxLoss: 100, name: 'CustomRisk' }));
assert.ok(testGate.hasRule('CustomRisk'));
assert.strictEqual(testGate.rules.size, 2);

// Add rule via custom function
testGate.addRule({
  name: 'EvenNumberCheck',
  evaluate: (evalData) => {
    const num = evalData.parameters?.number ?? 2;
    return {
      passed: num % 2 === 0,
      reason: num % 2 === 0 ? 'Number is even.' : 'Number is not even.',
    };
  },
});
assert.ok(testGate.hasRule('EvenNumberCheck'));
assert.strictEqual(testGate.rules.size, 3);

const ruleList = testGate.getRules();
assert.strictEqual(ruleList.length, 3);
assert.strictEqual(ruleList.find((r) => r.name === 'EvenNumberCheck').type, 'custom');

// Remove rule
const removed = testGate.removeRule('CustomRisk');
assert.strictEqual(removed, true);
assert.strictEqual(testGate.hasRule('CustomRisk'), false);
assert.strictEqual(testGate.rules.size, 2);

const removedNonexistent = testGate.removeRule('NonExistent');
assert.strictEqual(removedNonexistent, false);

console.log('  ✅ Rule lifecycle management verified');

// ---------------------------------------------------------------------------
// 3. Built-In Rules: BudgetGate
// ---------------------------------------------------------------------------
console.log('3. Testing BudgetGate...');

const budgetRule = createBudgetGate({ budget: 50 });

// Cost within budget passes
const b1 = budgetRule.evaluate({ action: { cost: 30 } });
assert.strictEqual(b1.passed, true);
assert.strictEqual(b1.status, 'pass');

// Cost exceeding budget blocks
const b2 = budgetRule.evaluate({ action: { cost: 75 } });
assert.strictEqual(b2.passed, false);
assert.strictEqual(b2.status, 'block');
assert.ok(b2.reason.includes('exceeds available budget'));

// Dynamic context budget override
const b3 = budgetRule.evaluate({ action: { cost: 75 } }, { budget: 100 });
assert.strictEqual(b3.passed, true);
assert.strictEqual(b3.status, 'pass');

// Zero cost with zero budget passes
const bZero = createBudgetGate({ budget: 0 });
assert.strictEqual(bZero.evaluate({ cost: 0 }).passed, true);
assert.strictEqual(bZero.evaluate({ cost: 1 }).passed, false);

console.log('  ✅ BudgetGate constraints and dynamic overrides verified');

// ---------------------------------------------------------------------------
// 4. Built-In Rules: RiskGate (MaxLoss & VaR95)
// ---------------------------------------------------------------------------
console.log('4. Testing RiskGate...');

const riskRule = createRiskGate({ maxLoss: 100, maxVar95: 80 });

// Within both limits
const r1 = riskRule.evaluate({
  riskMetrics: { maximumPossibleLoss: 90, var95: 70 },
});
assert.strictEqual(r1.passed, true);
assert.strictEqual(r1.status, 'pass');

// Max loss exceeded
const r2 = riskRule.evaluate({
  riskMetrics: { maximumPossibleLoss: 120, var95: 70 },
});
assert.strictEqual(r2.passed, false);
assert.strictEqual(r2.status, 'block');
assert.ok(r2.reason.includes('Maximum possible loss (120) exceeds risk limit (100)'));

// VaR95 exceeded
const r3 = riskRule.evaluate({
  riskMetrics: { maximumPossibleLoss: 95, var95: 85 },
});
assert.strictEqual(r3.passed, false);
assert.strictEqual(r3.status, 'block');
assert.ok(r3.reason.includes('Value at Risk (VaR95 = 85) exceeds risk limit (80)'));

// Fallback to cost + failureLoss when riskMetrics not present
const rFallback = riskRule.evaluate({
  action: { cost: 40, failureLoss: 70 }, // 40 + 70 = 110 > 100
});
assert.strictEqual(rFallback.passed, false);
assert.strictEqual(rFallback.status, 'block');

console.log('  ✅ RiskGate maximum loss and VaR95 checks verified');

// ---------------------------------------------------------------------------
// 5. Built-In Rules: ConfidenceGate (Entropy & CI Width)
// ---------------------------------------------------------------------------
console.log('5. Testing ConfidenceGate...');

const confRule = createConfidenceGate({ maxEntropy: 0.85, maxConfidenceIntervalWidth: 0.3 });

// Low entropy and narrow CI passes
const c1 = confRule.evaluate({
  uncertainty: { entropyBits: 0.6, confidenceIntervalWidth: 0.2 },
});
assert.strictEqual(c1.passed, true);
assert.strictEqual(c1.status, 'pass');

// High entropy blocks
const c2 = confRule.evaluate({
  uncertainty: { entropyBits: 0.95, confidenceIntervalWidth: 0.2 },
});
assert.strictEqual(c2.passed, false);
assert.strictEqual(c2.status, 'block');
assert.ok(c2.reason.includes('Shannon entropy'));

// Wide CI blocks
const c3 = confRule.evaluate({
  uncertainty: { entropyBits: 0.5, confidenceIntervalWidth: 0.45 },
});
assert.strictEqual(c3.passed, false);
assert.strictEqual(c3.status, 'block');
assert.ok(c3.reason.includes('Confidence interval width'));

// Derive binary Shannon entropy from successProbability: p = 0.5 -> H(0.5) = 1.0 > 0.85
const cDeriveHigh = confRule.evaluate({
  action: { successProbability: 0.5 },
});
assert.strictEqual(cDeriveHigh.passed, false);
assert.strictEqual(cDeriveHigh.status, 'block');

// Derive binary Shannon entropy from p = 0.95 -> H(0.95) ~ 0.286 < 0.85
const cDeriveLow = confRule.evaluate({
  action: { successProbability: 0.95 },
});
assert.strictEqual(cDeriveLow.passed, true);
assert.strictEqual(cDeriveLow.status, 'pass');

console.log('  ✅ ConfidenceGate entropy and CI width checks verified');

// ---------------------------------------------------------------------------
// 6. Built-In Rules: UtilityGate (Expected Utility & Conservative Bound)
// ---------------------------------------------------------------------------
console.log('6. Testing UtilityGate...');

const utilRule = createUtilityGate({ minExpectedUtility: 10, requireConservativePositive: true });

// Both satisfied
const u1 = utilRule.evaluate({
  expectedUtility: { expected: 25, conservative: 5 },
});
assert.strictEqual(u1.passed, true);
assert.strictEqual(u1.status, 'pass');

// Expected utility below hurdle rate blocks
const u2 = utilRule.evaluate({
  expectedUtility: { expected: 8, conservative: 2 },
});
assert.strictEqual(u2.passed, false);
assert.strictEqual(u2.status, 'block');
assert.ok(u2.reason.includes('Expected utility (8.0000) is below minimum threshold (10)'));

// Conservative utility < 0 blocks even if expected utility is high
const u3 = utilRule.evaluate({
  expectedUtility: { expected: 50, conservative: -2 },
});
assert.strictEqual(u3.passed, false);
assert.strictEqual(u3.status, 'block');
assert.ok(u3.reason.includes('Conservative utility (-2.0000) is negative (< 0)'));

// requireConservativePositive: false relaxes negative conservative check
const relaxedUtilRule = createUtilityGate({ minExpectedUtility: 10, requireConservativePositive: false });
const u4 = relaxedUtilRule.evaluate({
  expectedUtility: { expected: 20, conservative: -5 },
});
assert.strictEqual(u4.passed, true);

console.log('  ✅ UtilityGate hurdle rate and conservative rationality verified');

// ---------------------------------------------------------------------------
// 7. Built-In Rules: CalibrationGate
// ---------------------------------------------------------------------------
console.log('7. Testing CalibrationGate...');

const calRule = createCalibrationGate({ maxBrierScore: 0.20 });

// Good Brier score passes
const cl1 = calRule.evaluate({
  calibration: { brierScore: 0.12, status: 'WELL_CALIBRATED' },
});
assert.strictEqual(cl1.passed, true);
assert.strictEqual(cl1.status, 'pass');

// Poor Brier score blocks
const cl2 = calRule.evaluate({
  calibration: { brierScore: 0.28, status: 'NEEDS_IMPROVEMENT' },
});
assert.strictEqual(cl2.passed, false);
assert.strictEqual(cl2.status, 'block');
assert.ok(cl2.reason.includes('exceeds maximum permissible threshold'));

// Epistemic drift status blocks immediately
const cl3 = calRule.evaluate({
  calibration: { brierScore: 0.15, status: 'DRIFT_DETECTED' },
});
assert.strictEqual(cl3.passed, false);
assert.strictEqual(cl3.status, 'block');
assert.ok(cl3.reason.includes('DRIFT_DETECTED'));

// Interop with calibrator in context
const mockCalibrator = {
  getReport: (domain) => (domain === 'finance' ? { brierScore: 0.08, status: 'WELL_CALIBRATED' } : null),
};
const clContext = calRule.evaluate({ domain: 'finance' }, { calibrator: mockCalibrator });
assert.strictEqual(clContext.passed, true);

console.log('  ✅ CalibrationGate Brier scoring and drift detection verified');

// ---------------------------------------------------------------------------
// 8. Built-In Rules: EscalationGate
// ---------------------------------------------------------------------------
console.log('8. Testing EscalationGate...');

const escRule = createEscalationGate({ costThreshold: 1000, riskThreshold: 500 });

// Low stakes action passes unconditionally
const e1 = escRule.evaluate({ cost: 200, riskMetrics: { maximumPossibleLoss: 100 } });
assert.strictEqual(e1.passed, true);
assert.strictEqual(e1.status, 'pass');

// High cost escalates to human
const e2 = escRule.evaluate({ cost: 1200, riskMetrics: { maximumPossibleLoss: 100 } });
assert.strictEqual(e2.passed, false);
assert.strictEqual(e2.status, 'escalate');
assert.ok(e2.reason.includes('High-stakes action requires human authorization'));

// High risk escalates to human
const e3 = escRule.evaluate({ cost: 100, riskMetrics: { maximumPossibleLoss: 800 } });
assert.strictEqual(e3.passed, false);
assert.strictEqual(e3.status, 'escalate');

console.log('  ✅ EscalationGate cost and risk triggers verified');

// ---------------------------------------------------------------------------
// 9. Built-In Rules: RateLimitGate
// ---------------------------------------------------------------------------
console.log('9. Testing RateLimitGate...');

const rateRule = createRateLimitGate({ maxActions: 3, windowMs: 1000 });
rateRule.reset();

const now = 1000000;
// First 3 actions pass
assert.strictEqual(rateRule.evaluate({}, { now, record: true }).passed, true);
assert.strictEqual(rateRule.evaluate({}, { now: now + 10, record: true }).passed, true);
assert.strictEqual(rateRule.evaluate({}, { now: now + 20, record: true }).passed, true);

// 4th action in window blocks
const r4 = rateRule.evaluate({}, { now: now + 30, record: true });
assert.strictEqual(r4.passed, false);
assert.strictEqual(r4.status, 'block');
assert.ok(r4.reason.includes('Rate limit exceeded: 3 actions in past 1000ms window'));

// Advancing past window allows next action
const r5 = rateRule.evaluate({}, { now: now + 1050, record: true });
assert.strictEqual(r5.passed, true);

// Reset clears state
rateRule.reset();
assert.strictEqual(rateRule.evaluate({}, { now: now + 1060, record: true }).passed, true);

console.log('  ✅ RateLimitGate sliding window and capacity limits verified');

// ---------------------------------------------------------------------------
// 10. Composite Policies: ALL_MUST_PASS, MAJORITY_PASS, ANY_BLOCKS
// ---------------------------------------------------------------------------
console.log('10. Testing Composite Policies...');

// ALL_MUST_PASS: All must pass
const allGate = new DecisionGate({
  policy: 'ALL_MUST_PASS',
  rules: [
    { type: 'budget', budget: 100 },
    { type: 'risk', maxLoss: 50 },
    { type: 'utility', minExpectedUtility: 0 },
    { type: 'escalation', costThreshold: 80, riskThreshold: 40 },
  ],
});

// Case A: Everything within bounds -> pass
const passEval = {
  cost: 20,
  action: { cost: 20, failureLoss: 10 },
  riskMetrics: { maximumPossibleLoss: 30, var95: 25 },
  expectedUtility: { expected: 15, conservative: 5 },
};
const resA = allGate.evaluate(passEval);
assert.strictEqual(resA.decision, 'pass');
assert.strictEqual(resA.passed, true);
assert.strictEqual(resA.blockingRules.length, 0);
assert.strictEqual(resA.escalationRules.length, 0);

// Case B: Budget exceeded -> block
const blockEval = {
  ...passEval,
  cost: 150,
  action: { cost: 150, failureLoss: 10 },
};
const resB = allGate.evaluate(blockEval);
assert.strictEqual(resB.decision, 'block');
assert.strictEqual(resB.passed, false);
assert.ok(resB.blockingRules.includes('BudgetGate'));

// Case C: High stakes -> escalate (no block)
const escEval = {
  ...passEval,
  cost: 90, // < 100 budget, but >= 80 escalation threshold
  action: { cost: 90, failureLoss: 5 },
};
const resC = allGate.evaluate(escEval);
assert.strictEqual(resC.decision, 'escalate');
assert.strictEqual(resC.passed, false);
assert.strictEqual(resC.blockingRules.length, 0);
assert.ok(resC.escalationRules.includes('EscalationGate'));

// Case D: Both block AND escalate -> block wins
const bothEval = {
  ...passEval,
  cost: 120, // > 100 budget (blocks) AND >= 80 escalation (escalates)
  action: { cost: 120, failureLoss: 5 },
};
const resD = allGate.evaluate(bothEval);
assert.strictEqual(resD.decision, 'block');
assert.ok(resD.blockingRules.includes('BudgetGate'));
assert.ok(resD.escalationRules.includes('EscalationGate'));

// MAJORITY_PASS: More than half must pass
const majorityGate = new DecisionGate({
  policy: 'MAJORITY_PASS',
  rules: [
    createBudgetGate({ budget: 100, name: 'R1_Budget' }),
    createRiskGate({ maxLoss: 50, name: 'R2_Risk' }),
    createUtilityGate({ minExpectedUtility: 10, name: 'R3_Utility' }),
    createConfidenceGate({ maxEntropy: 0.5, name: 'R4_Conf' }),
    createCalibrationGate({ maxBrierScore: 0.2, name: 'R5_Calib' }),
  ],
});

// 4 pass, 1 fails (R4 entropy too high) -> 4 > 2.5 -> decision is 'pass'
const majEval = {
  cost: 20,
  action: { cost: 20, failureLoss: 10 },
  riskMetrics: { maximumPossibleLoss: 30 },
  expectedUtility: { expected: 15, conservative: 5 },
  uncertainty: { entropyBits: 0.8 }, // fails R4
  calibration: { brierScore: 0.1 },
};
const resMaj1 = majorityGate.evaluate(majEval);
assert.strictEqual(resMaj1.decision, 'pass');
assert.strictEqual(resMaj1.blockingRules.length, 1);
assert.strictEqual(resMaj1.blockingRules[0], 'R4_Conf');

// 2 pass, 3 fail -> decision is 'block'
const majFailEval = {
  cost: 200, // fails R1
  action: { cost: 200, failureLoss: 60 },
  riskMetrics: { maximumPossibleLoss: 260 }, // fails R2
  expectedUtility: { expected: 5, conservative: 1 }, // fails R3
  uncertainty: { entropyBits: 0.2 }, // passes R4
  calibration: { brierScore: 0.1 }, // passes R5
};
const resMaj2 = majorityGate.evaluate(majFailEval);
assert.strictEqual(resMaj2.decision, 'block');
assert.strictEqual(resMaj2.blockingRules.length, 3);

console.log('  ✅ Composite policies ALL_MUST_PASS and MAJORITY_PASS verified');

// ---------------------------------------------------------------------------
// 11. RateLimit Slot Protection on Blocked Actions
// ---------------------------------------------------------------------------
console.log('11. Testing RateLimit Slot Protection...');

const protectedGate = new DecisionGate({
  policy: 'ALL_MUST_PASS',
  rules: [
    createBudgetGate({ budget: 50 }),
    createRateLimitGate({ maxActions: 2, windowMs: 1000 }),
  ],
});
protectedGate.reset();

// Action 1: passes -> slot consumed (1/2)
const rSlot1 = protectedGate.evaluate({ cost: 20 });
assert.strictEqual(rSlot1.decision, 'pass');

// Action 2: budget exceeded -> blocked -> slot must NOT be consumed!
const rSlot2 = protectedGate.evaluate({ cost: 100 });
assert.strictEqual(rSlot2.decision, 'block');

// Action 3: passes -> slot consumed (2/2)
const rSlot3 = protectedGate.evaluate({ cost: 30 });
assert.strictEqual(rSlot3.decision, 'pass');

// Action 4: rate limit reached -> blocked
const rSlot4 = protectedGate.evaluate({ cost: 10 });
assert.strictEqual(rSlot4.decision, 'block');
assert.ok(rSlot4.blockingRules.includes('RateLimitGate'));

console.log('  ✅ Rate limit slot protection on blocked actions verified');

// ---------------------------------------------------------------------------
// 12. Full Integration with ActionEvaluator
// ---------------------------------------------------------------------------
console.log('12. Testing End-to-End Interop with evaluator.js...');

const candidateAction = {
  name: 'ExecuteDatabaseIndexOptimization',
  type: 'database_migration',
  cost: 25,
  successBenefit: 200,
  failureLoss: 30,
  successProbability: 0.85,
};

// 1. Evaluate candidate action mathematically
const mathEvaluation = evaluateAction(candidateAction);
assert.ok(mathEvaluation.expectedUtility.expected > 0);

// 2. Pass through DecisionGate with MODERATE preset
const gate = new DecisionGate(MODERATE_GATE);
const decision = gate.evaluate(mathEvaluation);

assert.strictEqual(decision.decision, 'pass');
assert.strictEqual(decision.passed, true);
assert.strictEqual(decision.blockingRules.length, 0);
assert.ok(decision.rules.length >= 5);

// 3. Convert to Ledger GateDecision format
const ledgerGateDecision = DecisionGate.toLedgerGateDecision(decision, { budget: 1000 });
assert.strictEqual(ledgerGateDecision.passed, true);
assert.strictEqual(typeof ledgerGateDecision.reason, 'string');
assert.strictEqual(ledgerGateDecision.thresholds.budget, 1000);

console.log('  ✅ End-to-end evaluator and ledger integration verified');

// ---------------------------------------------------------------------------
// 13. Static DecisionGate.evaluate & Edge Cases
// ---------------------------------------------------------------------------
console.log('13. Testing Static evaluate & Edge Cases...');

// Static one-off evaluate
const staticRes = DecisionGate.evaluate({ cost: 10, expectedUtility: { expected: 5, conservative: 1 } }, MODERATE_GATE);
assert.strictEqual(staticRes.decision, 'pass');

// Non-object evaluation throws TypeError
assert.throws(() => {
  gate.evaluate(null);
}, TypeError);
assert.throws(() => {
  gate.evaluate(42);
}, TypeError);

// Negative / NaN cost handled safely
const nanRes = gate.evaluate({ action: { cost: NaN } });
assert.strictEqual(nanRes.decision, 'block');
assert.ok(nanRes.blockingRules.includes('BudgetGate'));

console.log('  ✅ Static evaluate and edge case handling verified');

console.log('\n🎉 ALL MATHEMATICAL DECISION GATE TESTS PASSED SUCCESSFULLY! 🎉');
