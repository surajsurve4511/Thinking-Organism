import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { assessDecision, calibration, calculateQuote } from '../kernel/math/decision.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
const dir = await mkdtemp(path.join(os.tmpdir(), 'organism-hermes-test-'));
process.env.DB_DATA_DIR = dir; process.env.DB_ENVIRONMENT = 'local';
const { createDashboardServer } = await import('../src/dashboard/server.js');
const { getDb } = await import('../src/shared/db.js');
const server = createDashboardServer();
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const client = new Client({ name: 'business-integration-test', version: '1.0' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: ['integrations/hermes/mcp-server.js'], env: { ...process.env, ORGANISM_URL: base }, stderr: 'pipe' }));
test.after(async () => { await client.close(); await new Promise(r => server.close(r)); await (await getDb()).close(); await rm(dir, { recursive: true, force: true }); });
const input = { question: 'Choose pilot', unit: 'INR', budget: 100, maxLoss: 150, actions: [
  { name: 'A', cost: 100, benefitIfSuccess: 500, lossIfFailure: 50, estimate: { kind: 'observations', successes: 8, failures: 2, source: 'fixture trials' } },
] };
test('Bayesian posterior, credible bounds and utility constraints', () => {
  const result = assessDecision(input); const a = result.actions[0];
  assert.equal(a.probability, .75); assert.equal(a.expectedUtility, 262.5);
  assert.ok(a.interval[0] < .75 && a.interval[1] > .75);
  assert.equal(result.recommendation, 'A');
  assert.equal(assessDecision({ ...input, maxLoss: 149 }).recommendation, 'ABSTAIN');
  assert.equal(assessDecision({ ...input, budget: 99 }).recommendation, 'ABSTAIN');
  assert.equal(assessDecision({ ...input, actions: [{ ...input.actions[0], estimate: { kind: 'assumption', probability: .9, lower: .1, upper: 1, rationale: 'Sensitivity only' } }] }).recommendation, 'ABSTAIN');
  assert.throws(() => assessDecision({ ...input, actions: [{ ...input.actions[0], estimate: { kind: 'assumption', probability: .9, lower: .95, upper: 1, rationale: 'invalid' } }] }));
});
test('calibration metrics and gross-margin math', () => {
  assert.equal(calibration({ predictions: [] }).brierScore, null);
  const report = calibration({ predictions: [{ probability: .8, actual: 1 }, { probability: .2, actual: 0 }] });
  assert.ok(Math.abs(report.brierScore - .04) < 1e-10);
  assert.ok(Math.abs(report.expectedCalibrationError - .2) < 1e-10);
  const quote = calculateQuote({ materialGrams: 100, materialPricePerKg: 1000, machineHours: 0, machineCostPerHour: 0, laborCost: 0, quantity: 2, targetGrossMargin: .5 });
  assert.equal(quote.unitPrice, 200); assert.equal(quote.totalPrice, 400);
});
test('MCP exposes real schemas, math and knowledge but no approval or label-writing tool', async () => {
  const { tools } = await client.listTools();
  assert.equal(tools.length, 14);
  assert.ok(tools.find(t => t.name === 'decision_analyze').inputSchema.properties.actions);
  assert.ok(!tools.some(t => /approve|resolve|send/.test(t.name)));
  const response = await client.callTool({ name: 'decision_analyze', arguments: input });
  assert.equal(response.isError, false);
  const analysis = JSON.parse(response.content[0].text);
  assert.equal(analysis.recommendation, 'A'); assert.ok(analysis.analysisId);
  const knowledge = await client.callTool({ name: 'knowledge_search', arguments: { query: 'confidence' } });
  assert.ok(JSON.parse(knowledge.content[0].text).documents.length > 0);
});
test('prospective forecasts persist, cannot self-label through MCP, and operator outcomes calibrate', async () => {
  const forecast = { key: 'forecast-test', question: 'Does fixture pass?', probability: .8, dueAt: new Date(Date.now() + 3600000).toISOString(), origin: 'model_estimate', basis: 'Explicit test fixture assumption', cohort: 'test-fixtures' };
  const first = await client.callTool({ name: 'forecast_record', arguments: forecast });
  assert.equal(first.isError, false); const row = JSON.parse(first.content[0].text);
  const duplicate = await client.callTool({ name: 'forecast_record', arguments: forecast });
  assert.equal(JSON.parse(duplicate.content[0].text).id, row.id);
  const report = await client.callTool({ name: 'calibration_report', arguments: { cohort: forecast.cohort } });
  assert.equal(JSON.parse(report.content[0].text).count, 0);
  const response = await fetch(`${base}/api/forecasts/${row.id}/resolve`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actual: 1, actor: 'test operator', evidence: 'Independent fixture execution succeeded' }) });
  assert.equal(response.status, 200);
  const calibrated = JSON.parse((await client.callTool({ name: 'calibration_report', arguments: { cohort: forecast.cohort } })).content[0].text);
  assert.equal(calibrated.count, 1); assert.ok(Math.abs(calibrated.brierScore - .04) < 1e-10);
  const mismatch = await client.callTool({ name: 'forecast_record', arguments: { ...forecast, probability: .1 } });
  assert.equal(mismatch.isError, true);
});
test('MCP invokes Hospitality, PrintLab, POMDP and Evolution tools correctly', async () => {
  // 1. Hospitality Dispatch
  const orderRes = await client.callTool({
    name: 'hospitality_dispatch',
    arguments: { orderId: 'ORD_99', tableNumber: 4, items: [{ name: 'Craft IPA Beer', qty: 2 }, { name: 'Smoked BBQ Steak', qty: 1 }] }
  });
  assert.equal(orderRes.isError, false);
  const order = JSON.parse(orderRes.content[0].text);
  assert.equal(order.orderId, 'ORD_99');
  assert.equal(order.dispatches.find(d => d.item === 'Craft IPA Beer').station, 'BAR');
  assert.equal(order.dispatches.find(d => d.item === 'Smoked BBQ Steak').station, 'GRILL');

  // 2. Hospitality Review & Recovery
  const revRes = await client.callTool({
    name: 'hospitality_review',
    arguments: { reviewText: 'The soup was cold and service was very slow', customerPhone: '+919876543210' }
  });
  assert.equal(revRes.isError, false);
  const rev = JSON.parse(revRes.content[0].text);
  assert.equal(rev.sentiment, 'NEGATIVE');
  assert.ok(rev.voucherCode.startsWith('APOLOGY_'));
  assert.ok(rev.whatsAppLink.includes('wa.me'));

  // 3. PrintLab Quote v2
  const quoteRes = await client.callTool({
    name: 'printlab_quote_v2',
    arguments: { modelName: 'Gearbox Housing', material: 'PETG', weightGrams: 80, printTimeHours: 4.0, quantity: 2 }
  });
  assert.equal(quoteRes.isError, false);
  const quote = JSON.parse(quoteRes.content[0].text);
  assert.equal(quote.material, 'PETG');
  assert.ok(quote.unitPrice > 0);
  assert.equal(quote.totalPrice, quote.unitPrice * 2);

  // 4. PrintLab Schedule
  const schedRes = await client.callTool({
    name: 'printlab_schedule',
    arguments: { modelName: 'Gearbox Housing', material: 'PETG', printTimeHours: 4.0 }
  });
  assert.equal(schedRes.isError, false);
  const sched = JSON.parse(schedRes.content[0].text);
  assert.equal(sched.scheduled, true);
  assert.ok(sched.printerName.includes('Bambu') || sched.printerName.includes('Prusa'));

  // 5. POMDP Qualify
  const pomdpRes = await client.callTool({
    name: 'pomdp_qualify',
    arguments: { businessName: 'Café Mocha', sampleReview: 'Terrible delay, wait times exceeded 45 minutes and billing was wrong!' }
  });
  assert.equal(pomdpRes.isError, false);
  const pomdp = JSON.parse(pomdpRes.content[0].text);
  assert.equal(pomdp.businessName, 'Café Mocha');
  assert.equal(pomdp.mostLikelyState, 'HOT');
  assert.ok(pomdp.posteriorBelief.HOT > 0.5);
  assert.ok(pomdp.shannonEntropyBits >= 0);

  // 6. Evolution STOP Optimizer
  const optRes = await client.callTool({
    name: 'evolution_optimize',
    arguments: {
      sourceCode: 'function execute(n) { return n * 2; }',
      testCases: [{ input: 5, expectedOutput: 10 }, { input: 12, expectedOutput: 24 }]
    }
  });
  assert.equal(optRes.isError, false);
  const opt = JSON.parse(optRes.content[0].text);
  assert.ok(opt.speedup >= 1.0);
});
