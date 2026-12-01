/**
 * Test Suite: Thinking Organism 2.0 Domain Applications (Phase 6)
 * 
 * Verifies:
 * 1. LeadGenOrganism: POMDP qualification, angle selection, WhatsApp links, memory persistence
 * 2. HospitalityOrganism: KDS station load balancing, review sentiment recovery vouchers
 * 3. PrintLabOrganism: JIT 3D print quote calculator, printer bed scheduling
 */

import assert from 'node:assert';
import { createLeadGenOrganism } from './applications/leadgen/index.js';
import { createHospitalityOrganism } from './applications/hospitality/index.js';
import { createPrintLabOrganism } from './applications/printlab/index.js';

let passedTests = 0;
let failedTests = 0;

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

console.log('=== RUNNING PHASE 6 DOMAIN APPLICATION TESTS ===\n');

// Lead workflow behavior is covered by tests/runtime.test.js with isolated storage.

// 2. HospitalityOS Organism Test
await runAsyncTest('HospitalityOrganism: KDS Station Routing & Review Recovery', async () => {
  const hospitality = createHospitalityOrganism({ restaurantName: 'Surve Royal Kitchen', city: 'Pune' });

  // Test Order Dispatch to KDS
  const order = {
    orderId: 'ORD_101',
    tableNumber: 4,
    items: [
      { name: 'Craft IPA Beer', qty: 2 },
      { name: 'Smoked BBQ Chicken Kebab', qty: 1 },
      { name: 'Chocolate Lava Cake', qty: 1 },
      { name: 'Paneer Butter Masala', qty: 1 },
    ],
  };

  const dispatched = hospitality.dispatchOrder(order);
  assert.strictEqual(dispatched.dispatches.length, 4);

  const barItem = dispatched.dispatches.find(d => d.station === 'BAR');
  const grillItem = dispatched.dispatches.find(d => d.station === 'GRILL');
  const dessertItem = dispatched.dispatches.find(d => d.station === 'DESSERT');
  const kitchenItem = dispatched.dispatches.find(d => d.station === 'MAIN_KITCHEN');

  assert(Boolean(barItem), 'Beer must route to BAR');
  assert(Boolean(grillItem), 'Kebab must route to GRILL');
  assert(Boolean(dessertItem), 'Cake must route to DESSERT');
  assert(Boolean(kitchenItem), 'Curry must route to MAIN_KITCHEN');

  // Test Review Sentiment Guardian
  const negReview = 'We waited an hour and the food arrived cold. Manager was rude.';
  const recovery = hospitality.processReview(negReview, '+919922334455');
  assert.strictEqual(recovery.sentiment, 'NEGATIVE');
  assert(recovery.voucherCode.startsWith('APOLOGY_'));
  assert(Boolean(recovery.whatsAppLink), 'Must generate 1-click WhatsApp recovery link');
});

// 3. PrintLabOS Organism Test
await runAsyncTest('PrintLabOrganism: JIT 3D Print Quoting & Machine Scheduling', async () => {
  const printlab = createPrintLabOrganism({ labName: 'Surve 3D Innovations' });

  // Test Quote Calculation
  const quote = printlab.calculateQuote({
    modelName: 'Drone Propeller Guard',
    weightGrams: 80,
    printTimeHours: 4.0,
    material: 'PETG',
    infillPercent: 30,
    quantity: 2,
    customerPhone: '+919876500000',
  });

  assert.strictEqual(quote.material, 'PETG');
  assert(quote.unitPrice > 0, 'Unit price must be calculated');
  assert.strictEqual(quote.totalPrice, quote.unitPrice * 2, 'Total price must match quantity');
  assert(quote.breakdown.materialCost > 0);
  assert(quote.breakdown.machineCost === 100); // 4 hours * 25 INR
  assert(Boolean(quote.whatsAppLink), 'Must generate 1-click WhatsApp quote link');

  // Test Machine Scheduling
  const fdmJob = { modelName: 'Gear Box', material: 'PLA', printTimeHours: 2.5 };
  const scheduleFDM = printlab.schedulePrint(fdmJob);
  assert.strictEqual(scheduleFDM.scheduled, true);
  assert(scheduleFDM.printerName.includes('Bambu Lab'));

  const resinJob = { modelName: 'Miniature Figurine', material: 'STANDARD_RESIN', printTimeHours: 3.0 };
  const scheduleResin = printlab.schedulePrint(resinJob);
  assert.strictEqual(scheduleResin.scheduled, true);
  assert(scheduleResin.printerName.includes('Elegoo Saturn'));
});

console.log('\n==================================================');
console.log(`ALL APPLICATION TESTS FINISHED: Passed: ${passedTests}, Failed: ${failedTests}`);
console.log('==================================================');

if (failedTests > 0) {
  process.exit(1);
}
