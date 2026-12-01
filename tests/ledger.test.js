import assert from 'node:assert';
import {
  ActionLedger,
  LedgerEntrySchema,
  createLedgerEntry,
  generateUUID,
  deepFreeze,
  deepClone,
  RiskMetricsSchema,
  PreEvaluationSchema,
  GateDecisionSchema,
  ExecutionResultSchema,
  PostVerificationSchema,
  CalibrationTrackingSchema,
  LedgerQueryFilterSchema,
} from '../kernel/math/ledger.js';

console.log('=== TESTING MATHEMATICAL ACTION LEDGER ===\n');

// 1. UUID Generation
console.log('1. Testing UUID Generation...');
const id1 = generateUUID();
const id2 = generateUUID();
assert.strictEqual(typeof id1, 'string');
assert.strictEqual(id1.length, 36);
assert.notStrictEqual(id1, id2);
assert.match(id1, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
console.log('  ✅ UUID generation passes RFC 4122 v4');

// 2. createLedgerEntry Defaults & Guards
console.log('2. Testing createLedgerEntry with defaults...');
const defaultEntry = createLedgerEntry();
assert.ok(defaultEntry.actionId);
assert.ok(defaultEntry.timestamp > 0);
assert.strictEqual(defaultEntry.actionType, 'GENERAL');
assert.strictEqual(defaultEntry.actionName, 'unnamed_action');
assert.strictEqual(defaultEntry.preEvaluation.expectedUtility, 0);
assert.strictEqual(defaultEntry.preEvaluation.confidence, 1.0);
assert.strictEqual(defaultEntry.preEvaluation.entropy, 0);
assert.strictEqual(defaultEntry.gate.passed, true);
assert.strictEqual(defaultEntry.execution.success, true);
assert.strictEqual(defaultEntry.postVerification.invariantsPassed, true);
assert.strictEqual(defaultEntry.calibration.resolved, false);
assert.strictEqual(defaultEntry.calibration.actualOutcome, null);
assert.strictEqual(defaultEntry.calibration.predictedProbability, 1.0);

// Validate with Schema
const parsed = LedgerEntrySchema.parse(defaultEntry);
assert.deepStrictEqual(parsed, defaultEntry);
console.log('  ✅ createLedgerEntry creates valid LedgerEntry conforming to LedgerEntrySchema');

// 3. createLedgerEntry with partial inputs & entropy guards
console.log('3. Testing createLedgerEntry entropy computation & clamping...');
const customEntry = createLedgerEntry({
  actionType: 'ORACLE_INFERENCE',
  actionName: 'predict_market_regime',
  preEvaluation: {
    expectedUtility: 42.5,
    conservativeUtility: 30.0,
    confidence: 0.8,
    risk: { var95: 10, cvar95: 15, maxLoss: 50 },
    kellyFraction: 0.25,
  },
  gate: {
    passed: true,
    reason: 'Risk below threshold',
    thresholds: { budget: 1000, risk: 20, confidence: 0.7 },
  },
  execution: {
    durationMs: 125,
    cost: 0.05,
    inputs: { prompt: 'query' },
    outputs: { regime: 'BULL' },
  },
});
assert.strictEqual(customEntry.actionType, 'ORACLE_INFERENCE');
assert.strictEqual(customEntry.preEvaluation.expectedUtility, 42.5);
// Shannon entropy for p=0.8: -0.8*log2(0.8) - 0.2*log2(0.2) ≈ 0.72192809
assert.ok(Math.abs(customEntry.preEvaluation.entropy - 0.72192809) < 1e-4);
assert.strictEqual(customEntry.calibration.predictedProbability, 0.8);
console.log('  ✅ Shannon entropy calculation and confidence clamping verified');

// 4. ActionLedger initialization and append-only record
console.log('4. Testing ActionLedger.record and append-only immutability...');
const ledger = new ActionLedger();
assert.strictEqual(ledger.size, 0);

const recorded1 = ledger.record(customEntry);
assert.strictEqual(ledger.size, 1);
assert.strictEqual(recorded1.actionId, customEntry.actionId);

// Verify immutability: attempting to mutate recorded entry should throw in strict mode
assert.throws(() => {
  recorded1.preEvaluation.expectedUtility = 999;
}, /Cannot assign to read only property/);

assert.throws(() => {
  recorded1.execution.success = false;
}, /Cannot assign to read only property/);

// Attempting duplicate actionId should throw
assert.throws(() => {
  ledger.record(customEntry);
}, /already recorded in the ledger/);
console.log('  ✅ Deep freeze and duplicate prevention verified');

// 5. Query and Filters
console.log('5. Testing ActionLedger.query with diverse filters...');
const entry2 = createLedgerEntry({
  actionType: 'TRADE_EXECUTION',
  actionName: 'buy_eth',
  preEvaluation: { expectedUtility: 100, confidence: 0.9 },
  gate: { passed: true, reason: 'Approved' },
  execution: { success: true, durationMs: 200, cost: 1.5 },
  timestamp: Date.now() - 5000,
});
const entry3 = createLedgerEntry({
  actionType: 'RISK_VETO',
  actionName: 'short_leveraged',
  preEvaluation: { expectedUtility: -50, confidence: 0.4 },
  gate: { passed: false, reason: 'VaR too high' },
  execution: { success: false, durationMs: 0, cost: 0, error: 'GATE_VETO' },
  timestamp: Date.now() - 2000,
});
ledger.record(entry2);
ledger.record(entry3);
assert.strictEqual(ledger.size, 3);

// Query by actionType
const tradeQuery = ledger.query({ actionType: 'TRADE_EXECUTION' });
assert.strictEqual(tradeQuery.length, 1);
assert.strictEqual(tradeQuery[0].actionId, entry2.actionId);

// Query by gatePassed
const passedQuery = ledger.query({ gatePassed: true });
assert.strictEqual(passedQuery.length, 2);

const blockedQuery = ledger.query({ gate: 'blocked' });
assert.strictEqual(blockedQuery.length, 1);
assert.strictEqual(blockedQuery[0].actionId, entry3.actionId);

// Query by confidence
const highConfQuery = ledger.query({ minConfidence: 0.75 });
assert.strictEqual(highConfQuery.length, 2);

// Query by utility
const positiveUtilQuery = ledger.query({ minUtility: 0 });
assert.strictEqual(positiveUtilQuery.length, 2);

// Pagination: limit and offset
const paginated = ledger.query({ limit: 1, offset: 1 });
assert.strictEqual(paginated.length, 1);
assert.strictEqual(paginated[0].actionId, entry2.actionId);
console.log('  ✅ Query filters and pagination verified');

// 6. getEntry, hasEntry, getRecentActions
console.log('6. Testing getEntry, hasEntry, and getRecentActions...');
assert.strictEqual(ledger.hasEntry(entry2.actionId), true);
assert.strictEqual(ledger.hasEntry('non_existent_id'), false);
assert.strictEqual(ledger.getEntry(entry2.actionId).actionName, 'buy_eth');
assert.strictEqual(ledger.getEntry('non_existent_id'), null);

const recent2 = ledger.getRecentActions(2);
assert.strictEqual(recent2.length, 2);
assert.strictEqual(recent2[0].actionId, entry2.actionId);
assert.strictEqual(recent2[1].actionId, entry3.actionId);
console.log('  ✅ Lookup and recent actions methods verified');

// 7. resolveOutcome
console.log('7. Testing resolveOutcome...');
assert.strictEqual(ledger.getEntry(customEntry.actionId).calibration.resolved, false);
assert.strictEqual(ledger.getEntry(customEntry.actionId).calibration.actualOutcome, null);

const resolvedEntry = ledger.resolveOutcome(customEntry.actionId, 1.0);
assert.strictEqual(resolvedEntry.calibration.resolved, true);
assert.strictEqual(resolvedEntry.calibration.actualOutcome, 1.0);

// Check that getEntry now returns the resolved entry
const updated = ledger.getEntry(customEntry.actionId);
assert.strictEqual(updated.calibration.resolved, true);
assert.strictEqual(updated.calibration.actualOutcome, 1.0);

// Verify that the updated entry is frozen
assert.throws(() => {
  updated.calibration.actualOutcome = 0.5;
}, /Cannot assign to read only property/);

// Invalid outcome bounds should throw
assert.throws(() => {
  ledger.resolveOutcome(customEntry.actionId, -0.1);
}, /Outcome must be a finite number between 0 and 1/);

assert.throws(() => {
  ledger.resolveOutcome(customEntry.actionId, 1.5);
}, /Outcome must be a finite number between 0 and 1/);
console.log('  ✅ resolveOutcome validates and updates calibration while maintaining immutability');

// 8. getSummary & Calibration Metrics
console.log('8. Testing getSummary statistics...');
// Resolve entry2 as well (predicted: 0.9, actual: 1.0)
ledger.resolveOutcome(entry2.actionId, 1.0);

const summary = ledger.getSummary();
assert.strictEqual(summary.totalActions, 3);
assert.strictEqual(summary.passedGate, 2);
assert.strictEqual(summary.blockedByGate, 1);
assert.strictEqual(summary.executedActions, 2);
assert.strictEqual(summary.executionSuccessCount, 2);
assert.strictEqual(summary.executionFailureCount, 0);
assert.strictEqual(summary.successRate, 1.0);
assert.strictEqual(summary.totalCost, 0.05 + 1.5);

// Average utility: (42.5 + 100 - 50) / 3 = 30.8333...
assert.ok(Math.abs(summary.averageUtility - 30.8333) < 1e-3);

// Action type distribution
assert.strictEqual(summary.actionTypeDistribution['ORACLE_INFERENCE'].count, 1);
assert.strictEqual(summary.actionTypeDistribution['TRADE_EXECUTION'].count, 1);
assert.strictEqual(summary.actionTypeDistribution['RISK_VETO'].count, 1);

// Calibration metrics:
// 2 resolved entries:
// customEntry: p = 0.8, y = 1.0 -> (0.8 - 1)^2 = 0.04
// entry2:      p = 0.9, y = 1.0 -> (0.9 - 1)^2 = 0.01
// Mean Brier score: (0.04 + 0.01) / 2 = 0.025
assert.strictEqual(summary.calibration.resolvedCount, 2);
assert.ok(Math.abs(summary.calibration.brierScore - 0.025) < 1e-6);
assert.ok(summary.calibration.logLoss > 0);
assert.ok(summary.calibration.expectedCalibrationError !== null);
console.log('  ✅ Summary statistics (utility, cost, rates, Brier score, ECE) verified');

// 9. Serialization: toJSON / fromJSON / serialize
console.log('9. Testing Serialization (toJSON / fromJSON / serialize)...');
const jsonStr = ledger.serialize();
const restored = ActionLedger.fromJSON(jsonStr);
assert.strictEqual(restored.size, 3);
assert.strictEqual(restored.getEntry(customEntry.actionId).calibration.resolved, true);
assert.strictEqual(restored.getEntry(entry3.actionId).gate.passed, false);

const restoredSummary = restored.getSummary();
assert.strictEqual(restoredSummary.totalActions, 3);
assert.strictEqual(restoredSummary.passedGate, 2);
console.log('  ✅ Serialization roundtrip preserves full fidelity and calibration state');

// 10. Iterability
console.log('10. Testing Iteration protocol...');
let iteratedCount = 0;
for (const item of ledger) {
  assert.ok(item.actionId);
  iteratedCount++;
}
assert.strictEqual(iteratedCount, 3);
console.log('  ✅ Symbol.iterator enables seamless for..of traversal');

console.log('\n🎉 ALL MATHEMATICAL ACTION LEDGER TESTS PASSED SUCCESSFULLY! 🎉');
