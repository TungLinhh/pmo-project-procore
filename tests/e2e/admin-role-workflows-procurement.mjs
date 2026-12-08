// Real browser + API + PostgreSQL writes, only on an attested synthetic harness.
// B16 lô 4b: tách từ admin-role-workflows.mjs. File này giữ phần mua hàng &
// duyệt: MR/PO trên màn v2 (/hq/procurement), từ chối ở Approval Center v2 và
// ghi as-built trên submittal v2. Tự dựng fixture trên scratch DB riêng.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { chromium } from 'playwright';
import { resolveTestTarget } from '../tools/test-target.mjs';
import { seedResumeProject } from './fixtures/phase4-project.mjs';
const target = resolveTestTarget(process.env);
assert(!['5432', '5433'].includes(target.port) && process.env.TEST_NONCE);
const output = process.argv.find(arg => arg.startsWith('--output='))?.slice(9) || 'artifacts/role-workflows/procurement-browser';
mkdirSync(output, { recursive: true });
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const results = [];
let browser, context, page, pid, po;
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
  const fixture = await seedResumeProject(db, '-PROC');
  pid = fixture.project;
  const creator = fixture.user;
  const users = (await db.query("SELECT id,email,role,is_ceo FROM users WHERE tenant_id=1 ORDER BY id")).rows;
  for (const user of users) {
    await db.query('INSERT INTO project_members(project_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [pid, user.id]);
    const response = await fetch(`${target.httpBase}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: user.email, password: 'admin123' }) });
    const session = await response.json();
    assert(session.token, `Login ${user.role}: ${response.status}`);
    sessions.set(user.is_ceo ? 'ceo' : user.role, session);
  }
  const admin = sessions.get('admin');
  await db.query("INSERT INTO vendors(tenant_id,code,name,status) VALUES(1,'ROLE-VENDOR','Synthetic vendor','ACTIVE')");
  await db.query("INSERT INTO warehouses(tenant_id,project_id,code,name_vi,type,created_by) VALUES(1,$1,'ROLE-WH','Synthetic warehouse','SITE',$2)", [pid, creator]);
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
  await test('admin-material-add-modal-accessibility', async () => {
    await visit('/hq/procurement'); await page.getByTestId('proc-new-mr').click(); await modalChecks();
  });
  await test('admin-material-create-persists', async () => {
    await visit('/hq/procurement'); await page.getByTestId('proc-new-mr').click();
    const dialog = page.getByRole('dialog');
    await dialog.getByTestId('proc-mr-code').fill('ROLE-NEW');
    await dialog.getByTestId('proc-mr-line-code-0').fill('ROLE-MAT');
    await dialog.getByTestId('proc-mr-line-name-0').fill('Synthetic added material');
    await dialog.getByTestId('proc-mr-line-qty-0').fill('5');
    await dialog.getByTestId('proc-mr-save').click(); await dialog.waitFor({ state: 'hidden' });
    assert.equal((await db.query("SELECT count(*)::int n FROM material_requests WHERE project_id=$1 AND code='ROLE-NEW'", [pid])).rows[0].n, 1);
  });
  const mr = (await db.query("SELECT id FROM material_requests WHERE project_id=$1 AND code='ROLE-NEW'", [pid])).rows[0];
  await api(admin, `/material-requests/${mr.id}/submit`, {});
  await api(admin, `/material-requests/${mr.id}/approve`, {});
  await test('admin-material-po-cancel-no-write', async () => {
    await visit('/hq/procurement'); await page.getByTestId('proc-tab-po').click(); await page.getByTestId('proc-new-po').click();
    const dialog = page.getByRole('dialog'); await dialog.waitFor();
    assert.equal(await page.getByTestId('proc-po-vendor').inputValue(), '');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
    assert.equal((await db.query('SELECT count(*)::int n FROM purchase_orders WHERE project_id=$1', [pid])).rows[0].n, 0);
  });
  await test('admin-material-po-confirm-persists', async () => {
    await visit('/hq/procurement'); await page.getByTestId('proc-tab-po').click(); await page.getByTestId('proc-new-po').click();
    const dialog = page.getByRole('dialog'); await dialog.waitFor();
    await dialog.getByTestId('proc-po-code').fill('ROLE-PO-001');
    await dialog.getByTestId('proc-po-mr').selectOption(String(mr.id));
    await dialog.getByTestId('proc-po-vendor').selectOption({ label: 'Synthetic vendor' });
    await dialog.getByTestId('proc-po-line-price-0').fill('10');
    await dialog.getByTestId('proc-po-save').click(); await dialog.waitFor({ state: 'hidden' });
    po = (await db.query("SELECT id, material_request_id FROM purchase_orders WHERE project_id=$1 AND code='ROLE-PO-001'", [pid])).rows[0];
    assert.ok(po, 'PO phải được ghi');
    assert.equal(po.material_request_id, mr.id);
  });
  await api(admin, `/purchase-orders/${po.id}/issue`, {});
  // B16: port của `admin-material-acceptance-explicit-evidence` sang v2. Màn materials
  // legacy đã nghỉ và v2 không có nghiệm thu PASS/FAIL; bất biến giữ lại là "không có
  // bằng chứng (số lượng) thì không ghi": GRN 0 tấn không tạo dòng, có số lượng thì tạo.
  await test('admin-material-receipt-explicit-qty', async () => {
    await visit('/hq/procurement'); await page.getByTestId('proc-tab-po').click();
    await page.getByTestId('proc-po-row').filter({ hasText: 'ROLE-PO-001' }).getByTestId('proc-po-receive').click();
    const dialog = page.getByRole('dialog'); await dialog.waitFor();
    await dialog.getByTestId('proc-grn-line-qty-0').fill('0');
    await dialog.getByTestId('proc-grn-save').click();
    assert.equal((await db.query('SELECT count(*)::int n FROM goods_receipts WHERE project_id=$1', [pid])).rows[0].n, 0, 'không có số lượng thì không ghi GRN');
    await dialog.getByTestId('proc-grn-line-qty-0').fill('5');
    const response = page.waitForResponse(r => new URL(r.url()).pathname === `/api/purchase-orders/${po.id}/goods-receipts`);
    await dialog.getByTestId('proc-grn-save').click();
    const saved = await response; assert(saved.ok(), await saved.text());
    await dialog.waitFor({ state: 'hidden' });
    assert.equal((await db.query('SELECT count(*)::int n FROM goods_receipts WHERE project_id=$1 AND purchase_order_id=$2', [pid, po.id])).rows[0].n, 1);
  });
  const asbuilt = (await db.query("INSERT INTO submittals(tenant_id,project_id,type,code,status,created_by) VALUES(1,$1,'SHOP_DRAWING','ROLE-ASBUILT','IFC',$2) RETURNING id", [pid, creator])).rows[0].id;
  await test('admin-asbuilt-modal-save', async () => {
    await visit('/hq/submittals');
    await page.getByTestId('submittal-row').filter({ hasText: 'ROLE-ASBUILT' }).click();
    const dialog = page.getByRole('dialog'); await dialog.waitFor();
    const response = page.waitForResponse(r => new URL(r.url()).pathname === `/api/submittals/${asbuilt}/transition` && r.request().method() === 'POST');
    await dialog.getByRole('button', { name: 'Record as-built', exact: true }).click();
    const saved = await response;
    assert(saved.ok(), `transition AS_BUILT: ${saved.status()} ${await saved.text()}`);
    const row = (await db.query('SELECT status, as_built_at FROM submittals WHERE id=$1', [asbuilt])).rows[0];
    assert.equal(row.status, 'AS_BUILT');
    assert.ok(row.as_built_at, 'as_built_at phải được đặt');
  });
  const reject = await api(admin, `/projects/${pid}/submittals`, { code: 'ROLE-REJECT-SUB', type: 'MATERIAL', required_levels: 1 });
  await api(admin, `/submittals/${reject.id}/revisions`, {});
  await test('admin-approval-rejection-modal-persists', async () => {
    await visit('/hq/approval');
    await page.getByRole('button', { name: 'Reject', exact: true }).first().click(); await modalChecks();
    const dialog = page.getByRole('dialog'); await dialog.locator('textarea').fill('Synthetic documented rejection');
    await dialog.getByRole('button', { name: 'Confirm rejection', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
    assert.equal((await db.query('SELECT status FROM submittals WHERE id=$1', [reject.id])).rows[0].status, 'REJECTED');
  });
} catch (e) { results.push({ id: 'setup', status: 'FAIL', reason: e.message }); }
finally {
  // Scratch DB do with-test-db sở hữu và sẽ bị drop; dọn tường minh các dòng file này tạo.
  if (pid) {
    for (const [sql, params] of [
      ['DELETE FROM goods_receipts WHERE purchase_order_id IN (SELECT id FROM purchase_orders WHERE project_id=$1)', [pid]],
      ['DELETE FROM purchase_orders WHERE project_id=$1', [pid]],
      ['DELETE FROM material_requests WHERE project_id=$1', [pid]],
      ['DELETE FROM submittals WHERE project_id=$1', [pid]],
      ["DELETE FROM vendors WHERE code='ROLE-VENDOR'", []],
    ]) await db.query(sql, params).catch((e) => console.error(`cleanup: ${e.message}`));
  }
  await browser?.close(); await db.end();
  writeFileSync(`${output}/results.json`, JSON.stringify({ dataset: 'SYNTHETIC_SCRATCH', results }, null, 2));
  process.exitCode = results.some(r => r.status === 'FAIL') ? 1 : 0;
}
