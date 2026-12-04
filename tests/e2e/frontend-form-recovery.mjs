import '../tools/require-test-target.mjs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

// Use the harness's freshly built UI and synthetic project. A failed write must
// leave the input available for correction and retry, then persist it once.
const base = process.env.BASE_URL;
const login = await (await fetch(`${base}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
})).json();
assert(login.token, 'scratch login succeeds');
const headers = { Authorization: `Bearer ${login.token}` };
const projects = await (await fetch(`${base}/api/projects`, { headers })).json();
const project = projects.find(row => row.code === 'TEST-PROJECT');
assert(project, 'synthetic project exists');
const browser = await chromium.launch();
try {
  const context = await browser.newContext();
  await context.addInitScript(session => {
    localStorage.setItem('pmo_token', session.token);
    localStorage.setItem('pmo_user', JSON.stringify(session.user));
    localStorage.setItem('pmo_lang', 'vi');
    window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
  }, login);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let rejectedBoq = false, rejectedEntry = false;
  await page.route('**/api/**', route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    if (req.method() === 'POST' && path.endsWith('/construction/boq-items') && !rejectedBoq) {
      rejectedBoq = true;
      return route.fulfill({ status: 409, json: { error: 'Synthetic duplicate code' } });
    }
    if (req.method() === 'POST' && path.endsWith('/construction/progress-entries') && !rejectedEntry) {
      rejectedEntry = true;
      return route.fulfill({ status: 422, json: { error: 'Synthetic validation failure' } });
    }
    if (path === '/api/stream/ticket') return route.fulfill({ json: { ticket: 'scratch-only' } });
    return route.continue();
  });
  await page.goto(`${base}/hq/construction?project=${project.id}`);
  await page.getByTestId('boq-new').click();
  const code = `RECOVERY-${Date.now()}`;
  await page.getByTestId('boq-code').fill(code);
  await page.getByTestId('boq-desc').fill('Retry without losing typed data');
  await page.getByTestId('boq-unit').fill('m3');
  await page.getByTestId('boq-qty').fill('100');
  await page.getByTestId('boq-rate').fill('50');
  await page.getByTestId('boq-save').click();
  await page.waitForFunction(() => document.querySelector('[role="alert"]')?.textContent.includes('Synthetic duplicate code')
    || [...document.querySelectorAll('.toast')].some(node => node.textContent.includes('Synthetic duplicate code')));
  assert(await page.getByTestId('boq-code').isVisible(), 'failed BOQ write preserves the form');
  assert.equal(await page.getByTestId('boq-code').inputValue(), code, 'failed BOQ write preserves the form');
  assert.equal(await page.getByTestId('boq-desc').inputValue(), 'Retry without losing typed data');
  await page.getByTestId('boq-save').click();
  await page.getByTestId('boq-table').getByText(code, { exact: true }).waitFor();

  await page.getByTestId('progress-new').click();
  await page.getByTestId('progress-boq-select').selectOption({ label: `${code} — Retry without losing typed data` });
  await page.getByTestId('progress-date').fill('2026-12-01');
  await page.getByTestId('progress-qty').fill('40');
  await page.getByTestId('progress-note').fill('Preserve this note');
  await page.getByTestId('progress-save').click();
  await page.waitForFunction(() => [...document.querySelectorAll('[role="alert"],.toast')]
    .some(node => node.textContent.includes('Synthetic validation failure')));
  assert(await page.getByTestId('progress-qty').isVisible(), 'failed quantity write preserves the form');
  assert.equal(await page.getByTestId('progress-qty').inputValue(), '40', 'failed quantity write preserves the form');
  assert.equal(await page.getByTestId('progress-note').inputValue(), 'Preserve this note');
  assert.equal(await page.getByTestId('progress-date').inputValue(), '2026-12-01');
  await page.getByTestId('progress-save').click();
  await page.getByTestId('progress-entry-row').filter({ hasText: code }).waitFor();
  const entries = await (await fetch(`${base}/api/projects/${project.id}/construction/progress-entries`, { headers })).json();
  const created = entries.filter(row => row.boq_code === code);
  assert.equal(created.length, 1, 'successful retry creates exactly one entry');
  assert.equal(Number(created[0].qty), 40);
  assert.equal(created[0].note, 'Preserve this note');
  assert(rejectedBoq && rejectedEntry, 'both error paths were exercised');
  assert.deepEqual(errors, [], 'no browser runtime errors');
  console.log('PASS: failed BOQ and progress writes preserve inputs; retry saves them once');
} finally {
  await browser.close();
}
