import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { scratch } from './support/scratch.mjs';

// UI thi công v2: tạo BOQ → nhập khối lượng → trình → duyệt → thẻ tiến độ đổi.
// Chạy trên scratch DB có fixture tổng hợp; không đụng dữ liệu vận hành.
const s = await scratch({ prefix: 'progress_ui', port: 3518, fixture: true });
const base = 'http://127.0.0.1:3518';
const result = { status: 'FAIL', pageErrors: [], apiFailures: [], writesOnLoad: [] };
const gate = { allowWrites: false };
let browser;

try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  const session = await (await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  })).json();
  assert(session.token, 'scratch admin login succeeds');
  const project = (await s.db.query("SELECT id FROM projects WHERE code='TEST-PROJECT'")).rows[0];
  assert(project?.id, 'fixture project exists');

  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(({ token, user }) => {
    localStorage.setItem('pmo_token', token);
    localStorage.setItem('pmo_user', JSON.stringify(user));
    localStorage.setItem('pmo_lang', 'vi');
    window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
  }, { token: session.token, user: session.user });
  const page = await context.newPage();
  page.on('pageerror', (error) => result.pageErrors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') result.pageErrors.push(`console: ${message.text()}`); });
  page.on('response', (response) => { if (response.url().includes('/api/') && response.status() >= 400) result.apiFailures.push(`${response.status()} ${response.url()}`); });
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'GET' || request.method() === 'HEAD') return route.continue();
    if (url.pathname === '/api/stream/ticket') return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ticket":"scratch-only"}' });
    if (url.pathname === '/api/me/locale') return route.continue();
    if (gate.allowWrites) return route.continue();
    result.writesOnLoad.push(`${request.method()} ${url.pathname}`);
    return route.abort('blockedbyclient');
  });

  await page.goto(`${base}/hq/construction?project=${project.id}`);
  await page.getByTestId('progress-new').waitFor();
  // Trang tải xong mới cho ghi — nếu không, bài không phân biệt được "tải trang
  // có ghi bậy" với "người dùng bấm nút".
  gate.allowWrites = true;

  const code = `UI-BOQ-${Date.now()}`;
  await page.getByTestId('boq-new').click();
  await page.getByTestId('boq-code').fill(code);
  await page.getByTestId('boq-desc').fill('Bê tông móng kiểm thử');
  await page.getByTestId('boq-unit').fill('m3');
  await page.getByTestId('boq-qty').fill('100');
  await page.getByTestId('boq-rate').fill('50');
  await page.getByTestId('boq-save').click();
  await page.getByTestId('boq-table').getByText(code, { exact: true }).waitFor();

  await page.getByTestId('progress-new').click();
  await page.getByTestId('progress-boq-select').selectOption({ label: `${code} — Bê tông móng kiểm thử` });
  await page.getByTestId('progress-date').fill('2026-12-01');
  await page.getByTestId('progress-qty').fill('40');
  await page.getByTestId('progress-save').click();
  await page.getByTestId('progress-entry-row').waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid="progress-entry-row"]')?.textContent.includes('Bản nháp'));

  // Sửa khối lượng qua hộp thoại Confirm có ô nhập (thay window.prompt của trình duyệt).
  await page.getByTestId('progress-edit').click();
  const qtyInput = page.getByTestId('confirm-input');
  await qtyInput.waitFor();
  assert.equal(await qtyInput.inputValue(), '40', 'edit dialog is prefilled with the current qty');
  await qtyInput.fill('0');
  await page.getByTestId('confirm-accept').click();
  await page.getByText('Khối lượng phải là số dương').waitFor();
  assert.equal(await page.getByRole('dialog').count(), 1, 'invalid input keeps the dialog open');
  await qtyInput.fill('45');
  await page.getByTestId('confirm-accept').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="progress-entry-row"]')?.textContent.includes('45'));

  await page.getByTestId('progress-submit').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="progress-entry-row"]')?.textContent.includes('Đã trình'));

  await page.getByTestId('progress-verify').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="progress-entry-row"]')?.textContent.includes('Đã duyệt'));
  // Tiến độ = 45/100 khối lượng × đơn giá 50 → 45%.
  await page.waitForFunction(() => document.querySelector('[data-testid="progress-pct"]')?.textContent.includes('45'));
  assert.equal(await page.getByTestId('progress-basis').textContent(), 'Theo giá trị', 'weight basis shown');
  assert.equal(await page.getByTestId('progress-unverified').textContent(), '0', 'no unapproved entries left');

  const boqRow = await s.db.query('SELECT contract_qty, unit_rate FROM boq_items WHERE code=$1', [code]);
  assert.equal(Number(boqRow.rows[0]?.contract_qty), 100, 'BOQ contract qty saved');
  const entryRow = await s.db.query(
    `SELECT p.status, p.qty, p.verified_by FROM progress_entries p
       JOIN boq_items b ON b.id = p.boq_item_id WHERE b.code = $1`, [code],
  );
  assert.equal(entryRow.rows[0]?.status, 'VERIFIED', 'entry verified in database');
  assert.equal(Number(entryRow.rows[0]?.qty), 45, 'entry qty saved');
  assert(entryRow.rows[0]?.verified_by, 'verifier recorded');

  assert.deepEqual(result.apiFailures, [], `no API failures: ${result.apiFailures.join(' | ')}`);
  assert.deepEqual(result.pageErrors, [], `no browser errors: ${result.pageErrors.join(' | ')}`);
  assert.deepEqual(result.writesOnLoad, [], `page load performs no business writes: ${result.writesOnLoad.join(' | ')}`);
  result.status = 'PASS';
  console.log(JSON.stringify(result));
} catch (error) {
  result.failure = error.message;
  console.log(JSON.stringify(result));
  throw error;
} finally {
  await browser?.close();
  await s.close();
  mkdirSync('artifacts/ui/step1', { recursive: true });
  writeFileSync('artifacts/ui/step1/progress-ui.json', JSON.stringify(result, null, 2));
}
