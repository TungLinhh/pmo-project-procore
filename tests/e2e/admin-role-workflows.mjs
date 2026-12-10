// Real browser + API + PostgreSQL writes, only on an attested synthetic harness.
// B16 lô 4b: tách từ admin-role-workflows.mjs (204s · SIGKILL ở hạn 180s của runner).
// File này giữ phần "admin core": dashboard, issue, progress drilldown, payment,
// upload wizard, backup, mobile và legacy reports. Mỗi file tự dựng fixture riêng
// trên scratch DB của chính nó (with-test-db --task ... --ui) và tự dọn ở finally.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { chromium } from 'playwright';
import * as XLSX from 'xlsx';
import { resolveTestTarget } from '../tools/test-target.mjs';
import { seedResumeProject } from './fixtures/phase4-project.mjs';
const target = resolveTestTarget(process.env);
assert(!['5432', '5433'].includes(target.port) && process.env.TEST_NONCE);
const output = process.argv.find(arg => arg.startsWith('--output='))?.slice(9) || 'artifacts/role-workflows/core-browser';
mkdirSync(output, { recursive: true });
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const results = [];
let browser, context, page, pid;
const sessions = new Map();
const test = async (id, fn) => {
  try { await fn(); results.push({ id, status: 'PASS' }); }
  catch (e) { results.push({ id, status: 'FAIL', reason: e.message }); await page?.screenshot({ path: `${output}/${id.replace(/[^a-z0-9-]/gi, '_')}.png`, fullPage: true }).catch(() => {}); }
  console.log(JSON.stringify(results.at(-1)));
  await page?.keyboard.press('Escape').catch(() => {});
};
const api = async (session, path, body, method = 'POST') => {
  const response = await fetch(`${target.httpBase}/api${path}`, { method, headers: { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const json = await response.json();
  assert(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(json)}`);
  return json;
};
const modalChecks = async () => {
  const dialog = page.getByRole('dialog').last();
  await dialog.waitFor();
  assert.equal(await dialog.getAttribute('aria-modal'), 'true');
  const label = await dialog.getAttribute('aria-labelledby');
  assert(label && await page.locator(`[id="${label}"]`).innerText(), 'Dialog needs an accessible title');
  assert(await dialog.evaluate(el => el.contains(document.activeElement)), 'focus moves inside dialog');
  for (let i = 0; i < 15; i++) { await page.keyboard.press('Tab'); assert(await dialog.evaluate(el => el.contains(document.activeElement)), 'Tab stays inside top dialog'); }
};
try {
  await db.query("UPDATE tenants SET plan='enterprise' WHERE code='hbg'");
  const fixture = await seedResumeProject(db, '');
  pid = fixture.project;
  const users = (await db.query("SELECT id,email,role,is_ceo FROM users WHERE tenant_id=1 ORDER BY id")).rows;
  for (const user of users) {
    await db.query('INSERT INTO project_members(project_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [pid, user.id]);
    const response = await fetch(`${target.httpBase}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: user.email, password: 'admin123' }) });
    const session = await response.json();
    assert(session.token, `Login ${user.role}: ${response.status}`);
    sessions.set(user.is_ceo ? 'ceo' : user.role, session);
  }
  const admin = sessions.get('admin');
  const contract = await api(admin, `/projects/${pid}/contracts`, { contract_no: 'ROLE-CONTRACT', contract_name: 'Synthetic contract', total_value: 1000 });
  const invoice = await api(admin, `/contracts/${contract.id}/invoices`, { invoice_no: 'ROLE-INVOICE', invoice_date: '2026-10-25', amount: 1000, vat_amount: 0 });
  const payment = await api(admin, `/invoices/${invoice.id}/payment-requests`, { request_no: 'ROLE-PAYMENT', request_date: '2026-10-25', amount: 100, retention_amount: 0, due_date: '2026-10-30' });
  await api(admin, `/payment-requests/${payment.id}`, { status: 'APPROVED' }, 'PUT');
  browser = await chromium.launch();
  const asRole = async role => {
    await context?.close();
    context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(session => { localStorage.setItem('pmo_token', session.token); localStorage.setItem('pmo_user', JSON.stringify(session.user)); localStorage.setItem('pmo_lang', 'en'); }, sessions.get(role));
    page = await context.newPage();
    page.setDefaultTimeout(8000);
  };
  const visit = async path => {
    await page.goto(`${target.httpBase}${path}?project=${pid}`, { waitUntil: 'domcontentloaded' });
    await page.locator('.workflow-frame').waitFor();
    await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
  };
  await asRole('admin');
  await test('admin-dashboard-compact-and-expand', async () => {
    await visit('/hq');
    assert.equal(await page.getByTestId('pillar-card').count(), 4);
    assert.equal(await page.getByTestId('dashboard-weekly').count(), 0);
    assert.equal(await page.getByTestId('dashboard-metric-ledger').count(), 0);
    assert.equal(await page.getByTestId('shop-draft-hint').count(), 0, 'Approved drawings must not be described as drafts just because the backlog is zero');
    await page.mouse.move(1000, 200);
    await page.waitForFunction(() => document.querySelector('.shell-sidebar')?.dataset.expanded === 'false');
    await page.screenshot({ path: `${output}/dashboard-compact.png`, fullPage: true });
    await page.getByTestId('dashboard-more').locator(':scope > summary').click();
    await page.getByTestId('dashboard-weekly').waitFor();
    await page.getByTestId('dashboard-metric-ledger').locator(':scope > summary').click();
    await page.getByTestId('project-history').waitFor();
    await page.getByTestId('dashboard-more').locator(':scope > summary').click();
    await page.getByTestId('dashboard-weekly').waitFor({ state: 'detached' });
  });
  await test('admin-issue-modal-accessibility', async () => {
    await visit('/hq/issues'); await page.getByRole('button', { name: 'Create issue', exact: true }).click();
    await modalChecks(); await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'Create issue');
  });
  await test('admin-create-issue-persists', async () => {
    await visit('/hq/issues'); await page.getByRole('button', { name: 'Create issue', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.locator('input').fill('ROLE Synthetic browser issue');
    await dialog.locator('textarea').fill('Synthetic inspection evidence');
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.equal((await db.query("SELECT count(*)::int n FROM issues WHERE project_id=$1 AND title='ROLE Synthetic browser issue' AND body='Synthetic inspection evidence'", [pid])).rows[0].n, 1);
  });
  await test('admin-progress-stacked-modal-escape', async () => {
    await visit('/hq/progress'); await page.locator('.data-table tbody tr').first().click();
    await page.getByRole('dialog').getByRole('button', { name: 'Create issue', exact: true }).click();
    assert.equal(await page.getByRole('dialog').count(), 2); await modalChecks();
    await page.keyboard.press('Escape'); assert.equal(await page.getByRole('dialog').count(), 1);
  });
  await test('admin-payment-create-modal-accessibility', async () => {
    await visit('/hq/payment'); await page.locator('.page-header-right button').click(); await modalChecks();
    assert.equal(await page.getByRole('dialog').locator('select').nth(1).isDisabled(), true);
    await page.getByRole('dialog').locator('select').first().selectOption(String(contract.id));
    assert.equal(await page.getByRole('dialog').locator('select').nth(1).isEnabled(), true);
  });
  await test('admin-payment-pay-confirmation-cancel', async () => {
    await visit('/hq/payment'); await page.locator('[data-testid="pay-queue-row"]').filter({ hasText: 'ROLE-PAYMENT' }).getByRole('button', { name: 'Pay', exact: true }).click();
    await modalChecks(); await page.keyboard.press('Escape');
    assert.equal((await db.query('SELECT status FROM payment_requests WHERE id=$1', [payment.id])).rows[0].status, 'APPROVED');
  });
  await test('admin-upload-wizard-keyboard', async () => {
    await page.goto(`${target.httpBase}/upload?project=${pid}`, { waitUntil: 'domcontentloaded' });
    await modalChecks();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    assert.equal(new URL(page.url()).pathname, '/hq/uploads');
  });
  await test('admin-upload-keyboard-file-and-stage', async () => {
    await page.goto(`${target.httpBase}/upload?project=${pid}`, { waitUntil: 'domcontentloaded' });
    // Nhãn nút dịch theo pmo_lang ('en' ở đây) nên bám testid, không bám '1 file'.
    await page.getByTestId('upload-single-mode').click();
    const workbook = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Code', 'Name'], ['SYNTHETIC-1', 'Synthetic upload row']]), 'Synthetic');
    const chooser = page.waitForEvent('filechooser');
    await page.locator('.wizard-dropzone').focus(); await page.keyboard.press('Enter');
    await (await chooser).setFiles({ name: 'ROLE-synthetic.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) });
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/upload' && r.request().method() === 'POST');
    await page.locator('.wizard-footer button.btn-primary').click();
    const uploaded = await response; assert(uploaded.ok(), await uploaded.text());
    await page.getByTestId('wizard-configure').waitFor();
    assert.equal((await db.query("SELECT count(*)::int n FROM file_uploads WHERE original_filename='ROLE-synthetic.xlsx'")).rows[0].n, 1);
    await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'hidden' });
  });
  await test('admin-payment-submit-persists', async () => {
    await visit('/hq/payment');
    await page.locator('[data-testid="pay-queue-row"]').filter({ hasText: 'ROLE-PAYMENT' }).getByRole('button', { name: 'Pay', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Review and pay', exact: true }).click();
    await page.getByTestId('confirm-accept').waitFor();
    assert.equal(await page.getByRole('dialog').count(), 2);
    await modalChecks(); await page.getByTestId('confirm-accept').click();
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    assert.equal((await db.query('SELECT status FROM payment_requests WHERE id=$1', [payment.id])).rows[0].status, 'PAID');
    assert.equal((await db.query('SELECT count(*)::int n FROM payments WHERE payment_request_id=$1', [payment.id])).rows[0].n, 1);
  });
  await test('admin-backup-confirmation-and-file', async () => {
    await visit('/hq/settings/system/backups');
    await page.locator('.settings-page-content .page-header button').click();
    await modalChecks();
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/admin/backups/run');
    await page.getByTestId('confirm-accept').click();
    const backup = await response; const body = await backup.json();
    assert.equal(backup.status(), 201, JSON.stringify(body)); assert(body.file && body.size > 1000);
    const list = await api(admin, '/admin/backups', undefined, 'GET');
    assert(list.backups.some(row => row.file === body.file || row.name === body.file));
  });
  await test('admin-mobile-modals-fit', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    // B16: màn vật tư legacy đã nghỉ; modal tương đương ở v2 là "New MR" (/hq/procurement).
    for (const [path, button] of [['/hq/issues', 'Create issue'], ['/hq/procurement', 'New request'], ['/hq/payment', null]]) {
      await visit(path);
      if (button) await page.getByRole('button', { name: button, exact: true }).click();
      else await page.locator('.page-header-right button').click();
      const dialog = page.getByRole('dialog'); await dialog.waitFor();
      const geometry = await dialog.evaluate(el => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, fields: [...el.querySelectorAll('input,select,textarea')].map(field => { const r = field.getBoundingClientRect(); return { left: r.left, right: r.right }; }) }; });
      assert(geometry.left >= 0 && geometry.right <= 390, `${path}: dialog stays in viewport`);
      assert(geometry.fields.every(field => field.left >= geometry.left && field.right <= geometry.right + 1), `${path}: form controls stay inside dialog`);
      await page.screenshot({ path: `${output}/mobile-${path.split('/').pop()}-modal.png` });
      await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  });
  await test('admin-legacy-reports-no-duplicate-center', async () => {
    await visit('/hq'); await page.getByTestId('dashboard-more').locator(':scope > summary').click();
    const legacy = page.getByTestId('legacy-dashboard-reports'); await legacy.locator(':scope > summary').click();
    await legacy.locator('.page-header').first().waitFor();
    await legacy.getByTestId('legacy-upload-excel').click(); await modalChecks();
    await page.keyboard.press('Escape');
    assert.equal(await page.getByTestId('pillar-card').count(), 4, 'Legacy reports must not mount a second Control Center');
  });
} catch (e) { results.push({ id: 'setup', status: 'FAIL', reason: e.message }); }
finally {
  // Scratch DB do with-test-db sở hữu và sẽ bị drop; dọn tường minh các dòng file này tạo.
  if (pid) {
    for (const [sql, params] of [
      ['DELETE FROM payments WHERE payment_request_id IN (SELECT pr.id FROM payment_requests pr JOIN invoices i ON i.id=pr.invoice_id JOIN contracts c ON c.id=i.contract_id WHERE c.project_id=$1)', [pid]],
      ['DELETE FROM payment_requests WHERE id IN (SELECT pr.id FROM payment_requests pr JOIN invoices i ON i.id=pr.invoice_id JOIN contracts c ON c.id=i.contract_id WHERE c.project_id=$1)', [pid]],
      ['DELETE FROM invoices WHERE contract_id IN (SELECT id FROM contracts WHERE project_id=$1)', [pid]],
      ['DELETE FROM contracts WHERE project_id=$1', [pid]],
      ["DELETE FROM issues WHERE project_id=$1 AND title LIKE 'ROLE%'", [pid]],
      ["DELETE FROM file_uploads WHERE original_filename='ROLE-synthetic.xlsx'", []],
    ]) await db.query(sql, params).catch((e) => console.error(`cleanup: ${e.message}`));
  }
  await browser?.close(); await db.end();
  writeFileSync(`${output}/results.json`, JSON.stringify({ dataset: 'SYNTHETIC_SCRATCH', results }, null, 2));
  process.exitCode = results.some(r => r.status === 'FAIL') ? 1 : 0;
}
