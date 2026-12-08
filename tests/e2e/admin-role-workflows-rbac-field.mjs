// Real browser + API + PostgreSQL writes, only on an attested synthetic harness.
// B16 lô 4b: tách từ admin-role-workflows.mjs. File này giữ nửa vai hiện trường/
// khối hỗ trợ của vòng RBAC (site, technical, procurement, accounting); nửa còn
// lại ở admin-role-workflows-rbac.mjs. Mỗi file tự dựng fixture và tự dọn.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { chromium } from 'playwright';
import { resolveTestTarget } from '../tools/test-target.mjs';
import { seedResumeProject } from './fixtures/phase4-project.mjs';
const target = resolveTestTarget(process.env);
assert(!['5432', '5433'].includes(target.port) && process.env.TEST_NONCE);
const output = process.argv.find(arg => arg.startsWith('--output='))?.slice(9) || 'artifacts/role-workflows/rbac-field-browser';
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
try {
  await db.query("UPDATE tenants SET plan='enterprise' WHERE code='hbg'");
  const fixture = await seedResumeProject(db, '-RBACF');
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
  const readOnlyIssue = (await db.query("INSERT INTO issues(tenant_id,project_id,title,body,severity,status) VALUES(1,$1,'ROLE-READ-ISSUE','Synthetic role inspection','HIGH','OPEN') RETURNING id", [pid])).rows[0].id;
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
  // Every real seeded role gets navigation and its own settings landing checked.
  // B16 lô 4b: nửa vai hiện trường/khối hỗ trợ; nửa admin/ceo/pm/pmo ở
  // admin-role-workflows-rbac.mjs.
  const RBAC_ROLES = ['site', 'technical', 'procurement', 'accounting'];
  for (const role of RBAC_ROLES.filter((r) => sessions.has(r))) {
    await asRole(role);
    await test(`${role}-related-controls`, async () => {
      const { permissions } = await api(sessions.get(role), '/me/permissions', undefined, 'GET');
      const privileged = role === 'admin';
      await visit('/hq/progress'); await page.locator('.data-table tbody tr').first().click();
      assert.equal(await page.getByRole('dialog').getByRole('button', { name: 'Create issue', exact: true }).count() > 0, privileged || Boolean(permissions.issue?.write), 'Task drilldown obeys issue write permission');
      await page.keyboard.press('Escape');
      // B16: màn shop legacy đã nghỉ. As-built là transition của submittal v2, được ma trận
      // chặn ở server bằng shop.write (permission-middleware.js:134) — kiểm đúng hành vi đó,
      // thay vì nút trên danh sách cũ.
      const ifc = (await db.query("INSERT INTO submittals(tenant_id,project_id,type,code,status,created_by) VALUES(1,$1,'SHOP_DRAWING',$2,'IFC',$3) RETURNING id", [pid, `ROLE-RBAC-${role}`, creator])).rows[0].id;
      const transition = await fetch(`${target.httpBase}/api/submittals/${ifc}/transition`, { method: 'POST', headers: { Authorization: `Bearer ${sessions.get(role).token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ to_status: 'AS_BUILT' }) });
      assert.equal(transition.status, privileged || Boolean(permissions.shop?.write) ? 200 : 403, 'As-built obeys shop write permission');
      assert.equal((await db.query('SELECT status FROM submittals WHERE id=$1', [ifc])).rows[0].status, privileged || Boolean(permissions.shop?.write) ? 'AS_BUILT' : 'IFC');
      await page.goto(`${target.httpBase}/hq/issues/item?project=${pid}&item=${readOnlyIssue}`, { waitUntil: 'domcontentloaded' });
      await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
      assert.equal(await page.getByTestId('directive-compose').count() > 0, privileged || Boolean(permissions.directive?.write), 'Directive editor obeys directive write permission');
    });
    await test(`${role}-write-controls`, async () => {
      const permissions = await api(sessions.get(role), '/me/permissions', undefined, 'GET');
      const privileged = role === 'admin';
      await visit('/hq/issues');
      assert.equal(await page.getByRole('button', { name: 'Create issue', exact: true }).count() > 0, privileged || Boolean(permissions.permissions.issue?.write), 'Issue create control follows server permission matrix');
      await visit('/hq/procurement');
      const mayWriteMaterial = privileged || Boolean(permissions.permissions.material?.write);
      assert.equal(await page.getByTestId('proc-new-mr').count() > 0, mayWriteMaterial, 'Material create control follows server permission matrix');
      if (mayWriteMaterial) {
        await page.getByTestId('proc-new-mr').click();
        const dialog = page.getByRole('dialog');
        await dialog.getByTestId('proc-mr-code').fill(`ROLE-${role}-MAT`);
        await dialog.getByTestId('proc-mr-line-code-0').fill('ROLE-MAT');
        await dialog.getByTestId('proc-mr-line-name-0').fill('Synthetic role write');
        await dialog.getByTestId('proc-mr-line-qty-0').fill('1');
        await dialog.getByTestId('proc-mr-save').click(); await dialog.waitFor({ state: 'hidden' });
        assert.equal((await db.query('SELECT count(*)::int n FROM material_requests WHERE project_id=$1 AND code=$2', [pid, `ROLE-${role}-MAT`])).rows[0].n, 1);
      } else {
        const denied = await fetch(`${target.httpBase}/api/projects/${pid}/procurement/material-requests`, { method: 'POST', headers: { Authorization: `Bearer ${sessions.get(role).token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: `DENIED-${role}`, lines: [{ material_code: 'X', name_vi: 'Forbidden synthetic write', qty: 1 }] }) });
        assert.equal(denied.status, 403, 'Direct material POST is denied too');
      }
      if (privileged || permissions.permissions.issue?.write) {
        await visit('/hq/issues'); await page.getByRole('button', { name: 'Create issue', exact: true }).click();
        const dialog = page.getByRole('dialog'); await dialog.locator('input').fill(`ROLE-${role}-ISSUE`);
        await dialog.getByRole('button', { name: 'Create', exact: true }).click(); await dialog.waitFor({ state: 'hidden' });
        assert.equal((await db.query('SELECT count(*)::int n FROM issues WHERE project_id=$1 AND title=$2', [pid, `ROLE-${role}-ISSUE`])).rows[0].n, 1);
      } else {
        const denied = await fetch(`${target.httpBase}/api/projects/${pid}/issues`, { method: 'POST', headers: { Authorization: `Bearer ${sessions.get(role).token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: `DENIED-${role}` }) });
        assert.equal(denied.status, 403, 'Direct issue POST is denied too');
      }
    });
    await test(`${role}-workspace-navigation`, async () => {
      await visit('/hq');
      const links = await page.getByTestId('workspace-nav-item').evaluateAll(elements => elements.map(el => ({ id: el.dataset.workspaceId, href: el.getAttribute('href') })));
      const outcomes = [];
      for (const link of links) {
        await page.goto(`${target.httpBase}${link.href}`, { waitUntil: 'domcontentloaded' });
        await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
        const alert = page.locator('.workspace-access-error, .workflow-frame [role="alert"]');
        outcomes.push({ workspace: link.id, path: new URL(page.url()).pathname, alerts: await alert.allTextContents() });
      }
      writeFileSync(`${output}/${role}-navigation.json`, JSON.stringify(outcomes, null, 2));
      assert(outcomes.every(o => !o.alerts.length), JSON.stringify(outcomes.filter(o => o.alerts.length)));
    });
    if (!['admin', 'ceo'].includes(role)) await test(`${role}-admin-api-denied`, async () => {
      const response = await fetch(`${target.httpBase}/api/admin/users`, { headers: { Authorization: `Bearer ${sessions.get(role).token}` } });
      assert.equal(response.status, 403);
    });
  }
} catch (e) { results.push({ id: 'setup', status: 'FAIL', reason: e.message }); }
finally {
  // Scratch DB do with-test-db sở hữu và sẽ bị drop; dọn tường minh các dòng file này tạo.
  if (pid) {
    for (const sql of [
      'DELETE FROM submittals WHERE project_id=$1',
      'DELETE FROM material_requests WHERE project_id=$1',
      "DELETE FROM issues WHERE project_id=$1 AND title LIKE 'ROLE-%'",
    ]) await db.query(sql, [pid]).catch((e) => console.error(`cleanup: ${e.message}`));
  }
  await browser?.close(); await db.end();
  writeFileSync(`${output}/results.json`, JSON.stringify({ dataset: 'SYNTHETIC_SCRATCH', results }, null, 2));
  process.exitCode = results.some(r => r.status === 'FAIL') ? 1 : 0;
}
