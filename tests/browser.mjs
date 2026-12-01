import { chromium } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const dir = await mkdtemp(path.join(os.tmpdir(), 'organism-browser-'));
process.env.DB_ENVIRONMENT = 'local'; process.env.DB_DATA_DIR = dir;
const { createDashboardServer } = await import('../src/dashboard/server.js');
const { getDb } = await import('../src/shared/db.js');
const server = createDashboardServer();
await new Promise(r => server.listen(0, '127.0.0.1', r));
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
  const page = await browser.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.getByText('Add a sourced lead', { exact: true }).click();
  await page.locator('#lead-json').fill(JSON.stringify({ businessName: 'Browser Cafe <b>literal</b>', email: 'contact@example.org', sourceUrl: 'https://example.org', observedAt: '2026-10-26T00:00:00Z' }));
  await page.getByRole('button', { name: 'Create review task' }).click();
  await page.getByRole('button', { name: 'Approve draft' }).waitFor();
  assert.equal(await page.getByRole('link', { name: 'Open email' }).count(), 0);
  assert.equal(await page.locator('article h2 b').count(), 0);
  await page.locator('#actor').fill('Browser reviewer');
  await page.getByRole('button', { name: 'Approve draft' }).click();
  await page.getByRole('link', { name: 'Open email' }).waitFor();
  await page.locator('article select').selectOption('REPLIED');
  await page.getByRole('button', { name: 'Record outcome' }).click();
  await page.getByText('Reported outcome: REPLIED by Browser reviewer').waitFor();
  await page.reload(); await page.getByText('Reported outcome: REPLIED by Browser reviewer').waitFor();
  const forecastResponse = await page.request.post(`http://127.0.0.1:${server.address().port}/api/business/forecast_record`, {
    data: { key: 'browser-forecast', question: 'Will the fixture complete?', probability: .7,
      dueAt: new Date(Date.now() + 3600000).toISOString(), origin: 'model_estimate',
      basis: 'Browser fixture only', cohort: 'browser-fixtures' },
  });
  assert.equal(forecastResponse.status(), 200);
  await page.reload();
  await page.getByRole('heading', { name: 'Will the fixture complete?' }).waitFor();
  await page.locator('#actor').fill('Browser reviewer');
  await page.getByLabel('Outcome evidence').fill('Independent browser fixture completed successfully');
  await page.getByRole('button', { name: 'Occurred', exact: true }).click();
  await page.getByText('Resolved: occurred · Browser reviewer').waitFor();
  await page.reload(); await page.getByText('Resolved: occurred · Browser reviewer').waitFor();
  assert.deepEqual(errors, []);
  console.log('Browser flow passed: submit → review → approve → outcome → reload; source text escaped; no console exceptions.');
} finally {
  await browser?.close(); await new Promise(r => server.close(r));
  await (await getDb()).close(); await rm(dir, { recursive: true, force: true });
}
