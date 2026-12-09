// Additional role/state coverage. Runs only inside with-test-db.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import pg from 'pg';
import { chromium } from 'playwright';
import { resolveTestTarget } from '../tools/test-target.mjs';
import { seedResumeProject } from './fixtures/phase4-project.mjs';
import { seedTestAccounts } from '../tools/fixture-data.mjs';
const target = resolveTestTarget(process.env);
assert(process.env.TEST_NONCE && !['5432', '5433'].includes(target.port));
const output = process.argv.find(a => a.startsWith('--output='))?.slice(9) || 'artifacts/role-states/before';
const only = process.argv.find(a => a.startsWith('--only='))?.slice(7)?.split(',');
mkdirSync(output, { recursive: true });
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const results = [], sessions = new Map();
let browser, context, page, pid, work;
async function run(id, fn) {
  if (only && !only.includes(id)) return;
  try { await fn(); results.push({ id, status: 'PASS' }); }
  catch (e) { results.push({ id, status: 'FAIL', reason: e.message }); await page?.screenshot({ path: `${output}/${id}.png`, fullPage: true }).catch(() => {}); }
  console.log(JSON.stringify(results.at(-1)));
  await page?.keyboard.press('Escape').catch(() => {});
}
async function api(role, path, body, method = 'POST', status = 200) {
  const r = await fetch(`${target.httpBase}/api${path}`, { method, headers: { Authorization: `Bearer ${sessions.get(role).token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = await r.json(); assert.equal(r.status, status, `${method} ${path}: ${JSON.stringify(data)}`); return data;
}
async function asRole(role) {
  await context?.close(); context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(s => { localStorage.setItem('pmo_token', s.token); localStorage.setItem('pmo_user', JSON.stringify(s.user)); localStorage.setItem('pmo_lang', 'en'); }, sessions.get(role));
  page = await context.newPage(); page.setDefaultTimeout(6000);
}
async function visit(path, query = '') {
  await page.goto(`${target.httpBase}${path}?project=${pid}${query}`, { waitUntil: 'domcontentloaded' });
  await page.locator('.workflow-frame').waitFor();
  await page.mouse.move(1000, 80);
  await page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => {});
}
async function scalar(sql, params = []) { return Object.values((await db.query(sql, params)).rows[0])[0]; }
async function progressProposal(role, percent, text) {
  return (await api(role, '/ai/progress-proposals', { project_id: pid, work_item_id: work, progress_pct: percent, text: text || `Update SYNTHETIC-A to ${percent}%` }, 'POST', 201)).proposal;
}
try {
  await seedTestAccounts(db);
  await db.query("UPDATE tenants SET plan='enterprise' WHERE code='hbg'");
  ({ project: pid } = await seedResumeProject(db));
  work = await scalar('SELECT id FROM work_items WHERE project_id=$1', [pid]);
  await db.query('UPDATE work_items SET progress_pct=.4 WHERE id=$1', [work]);
  for (const u of (await db.query('SELECT id,email,role,is_ceo FROM users WHERE tenant_id=1 ORDER BY id')).rows) {
    await db.query('INSERT INTO project_members(project_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [pid, u.id]);
    const r = await fetch(`${target.httpBase}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: u.email, password: 'admin123' }) });
    const s = await r.json(); assert(s.token); sessions.set(u.is_ceo ? 'ceo' : u.role, s);
  }
  browser = await chromium.launch(); await asRole('admin');
  await run('admin-user-department-change-and-clear', async () => {
    const department = await scalar('SELECT min(id) FROM departments WHERE tenant_id=1');
    const user = sessions.get('site').user;
    await visit('/hq/settings/users');
    const row = page.getByTestId('settings-users-table').locator('tr').filter({ hasText: user.email });
    const changed = page.waitForResponse(r => r.url().endsWith(`/admin/users/${user.id}`) && r.request().method() === 'PATCH');
    await row.locator('select').selectOption(String(department)); await changed;
    assert.equal(await scalar('SELECT department_id FROM users WHERE id=$1', [user.id]), department);
    const response = page.waitForResponse(r => r.url().endsWith(`/admin/users/${user.id}`) && r.request().method() === 'PATCH');
    await row.locator('select').selectOption(''); await response;
    assert.equal(await scalar('SELECT department_id FROM users WHERE id=$1', [user.id]), null);
  });
  await run('admin-approval-chain-edit-delete-cancel-confirm', async () => {
    await visit('/hq/settings/approval-rules');
    await page.getByRole('button', { name: '+ Approval level', exact: true }).click();
    const card = page.locator('.card').filter({ has: page.getByRole('button', { name: 'Save chain', exact: true }) });
    await card.locator('select').last().selectOption('CEO');
    await card.locator('input').first().fill('Synthetic review');
    const saved = page.waitForResponse(r => r.url().endsWith('/api/approval-chains') && r.request().method() === 'POST');
    await card.getByRole('button', { name: 'Save chain', exact: true }).click(); assert.equal((await saved).status(), 200);
    const chain = (await db.query("SELECT id,levels FROM approval_chains WHERE tenant_id=1 AND department_id IS NULL AND resource_type='shop_drawing'")).rows[0];
    assert.equal(chain.levels.length, 2); assert.equal(chain.levels[1].role, 'CEO');
    await page.getByRole('button', { name: 'Delete', exact: true }).first().click();
    await page.keyboard.press('Escape'); assert.equal(await scalar('SELECT count(*)::int FROM approval_chains WHERE id=$1', [chain.id]), 1);
    await page.getByRole('button', { name: 'Delete', exact: true }).first().click();
    const removed = page.waitForResponse(r => r.url().endsWith(`/approval-chains/${chain.id}`) && r.request().method() === 'DELETE');
    await page.getByTestId('confirm-accept').click(); assert.equal((await removed).status(), 200);
    assert.equal(await scalar('SELECT count(*)::int FROM approval_chains WHERE id=$1', [chain.id]), 0);
  });
  await run('admin-health-threshold-invalid-and-save', async () => {
    await visit('/hq/settings/work-calendar');
    const metric = page.locator('tr').filter({ has: page.locator('code', { hasText: /^overdue_items$/ }) });
    await metric.locator('input').first().fill('');
    const writes = []; const listener = r => { if (r.method() === 'PUT' && r.url().includes('/health-thresholds')) writes.push(r); }; page.on('request', listener);
    await page.getByRole('button', { name: 'Save thresholds', exact: true }).click();
    await page.locator('.toast').filter({ hasText: /enter numbers/ }).waitFor();
    assert.equal(writes.length, 0); page.off('request', listener);
    await metric.locator('input').first().fill('3'); await metric.locator('input').last().fill('7');
    const saved = page.waitForResponse(r => r.url().includes('/health-thresholds') && r.request().method() === 'PUT');
    await page.getByRole('button', { name: 'Save thresholds', exact: true }).click(); assert.equal((await saved).status(), 200);
    const rows = await api('admin', `/projects/${pid}/health-thresholds`, undefined, 'GET');
    assert.equal(rows.find(r => r.metric === 'overdue_items').yellow_at, 3);
    assert.equal((await db.query("SELECT direction FROM health_thresholds WHERE project_id=$1 AND metric='ncr_open'", [pid])).rows[0]?.direction, 'high_bad');
  });
  await run('admin-progress-apply-reload-history-rollback', async () => {
    const proposal = await progressProposal('admin', 65);
    await visit('/hq/assistant', '&tab=progress');
    await page.getByRole('button').filter({ hasText: proposal.title }).click();
    await page.getByRole('button', { name: 'Apply progress', exact: true }).click();
    assert(await page.getByTestId('confirm-accept').isDisabled());
    await page.keyboard.press('Escape'); assert.equal(Number(await scalar('SELECT progress_pct FROM work_items WHERE id=$1', [work])), .4);
    await page.getByRole('button', { name: 'Apply progress', exact: true }).click();
    await page.getByTestId('approval-reason').fill('Synthetic verified progress');
    await page.getByTestId('confirm-accept').click(); await page.getByRole('button', { name: 'Undo update', exact: true }).waitFor();
    assert.equal(Number(await scalar('SELECT progress_pct FROM work_items WHERE id=$1', [work])), .65);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByTestId('progress-status-filter').selectOption('approved');
    await page.getByRole('button').filter({ hasText: proposal.title }).click();
    await page.getByRole('button', { name: 'Undo update', exact: true }).waitFor();
    await page.screenshot({ path: `${output}/progress-approved-history.png`, fullPage: true });
    await page.getByRole('button', { name: 'Undo update', exact: true }).click();
    await page.getByTestId('approval-reason').fill('Synthetic reversible verification');
    const restored = page.waitForResponse(r => r.url().endsWith(`/progress-proposals/${proposal.id}/rollback`));
    await page.getByTestId('confirm-accept').click(); assert.equal((await restored).status(), 200);
    assert.equal(Number(await scalar('SELECT progress_pct FROM work_items WHERE id=$1', [work])), .4);
  });
  await run('admin-incomplete-progress-inbox-no-approve', async () => {
    const { proposal } = await api('admin', '/ai/progress-proposals', { project_id: pid, text: 'Need more information about an unknown work item' }, 'POST', 201);
    await visit('/hq/assistant', '&tab=drafts');
    const incomplete = page.locator('.section').filter({ hasText: proposal.title }).last();
    await incomplete.waitFor();
    assert.equal(await incomplete.getByTestId('assistant-draft-approve').count(), 0, 'Incomplete progress must not offer an approval that always fails');
  });
  await run('admin-holiday-create-global-protected-delete', async () => {
    await visit('/hq/settings/work-calendar');
    const name = page.getByTestId('holiday-name');
    const panel = name.locator('..'); await panel.locator('input[type=date]').fill('2030-07-11'); await name.fill('STATE Synthetic holiday');
    const created = page.waitForResponse(r => r.url().endsWith('/api/holidays') && r.request().method() === 'POST');
    await panel.getByRole('button', { name: 'Add', exact: true }).click(); assert.equal((await created).status(), 201);
    const id = await scalar("SELECT id FROM site_holidays WHERE tenant_id=1 AND name='STATE Synthetic holiday'");
    const row = page.locator('tr').filter({ hasText: 'STATE Synthetic holiday' });
    await row.getByRole('button').click(); await page.keyboard.press('Escape'); assert.equal(await scalar('SELECT count(*)::int FROM site_holidays WHERE id=$1', [id]), 1);
    await row.getByRole('button').click(); const removed = page.waitForResponse(r => r.url().endsWith(`/holidays/${id}`) && r.request().method() === 'DELETE');
    await page.getByTestId('confirm-accept').click(); assert.equal((await removed).status(), 200);
    const global = await scalar('SELECT min(id) FROM site_holidays WHERE tenant_id IS NULL');
    assert(global); await api('admin', `/holidays/${global}`, undefined, 'DELETE', 404);
  });
  await run('admin-catalog-create-edit-clear-optional-field', async () => {
    await visit('/hq/settings/catalogs', '&r=subcontractors');
    await page.getByRole('button', { name: 'Add new', exact: true }).click();
    const save = page.getByRole('button', { name: 'Save', exact: true }); await save.waitFor(); assert(await save.isDisabled());
    await page.locator('.settings-page-content .card input').first().fill('STATE Browser subcontractor');
    await page.locator('.settings-page-content .card input').nth(1).fill('Synthetic capability to clear');
    const created = page.waitForResponse(r => r.url().endsWith('/master-data/subcontractors') && r.request().method() === 'POST');
    await save.click(); const response = await created; assert.equal(response.status(), 201); const row = await response.json();
    await visit('/hq/settings/catalogs/edit', `&r=subcontractors&id=${row.id}`);
    await page.locator('.settings-page-content .card input').nth(1).waitFor();
    assert.equal(await page.locator('.settings-page-content .card input').nth(1).inputValue(), 'Synthetic capability to clear');
    await page.locator('.settings-page-content .card input').nth(1).fill('');
    const changed = page.waitForResponse(r => r.url().endsWith(`/subcontractors/${row.id}`) && r.request().method() === 'PATCH');
    await page.getByRole('button', { name: 'Save', exact: true }).click(); assert.equal((await changed).status(), 200);
    assert.equal(await scalar('SELECT capability_summary FROM subcontractors WHERE id=$1', [row.id]), null);
  });
  for (const role of sessions.keys()) {
    await asRole(role);
    if (['admin', 'pmo', 'procurement', 'accounting'].includes(role)) await run(`${role}-catalog-write-controls`, async () => {
      await visit('/hq/settings/catalogs', '&r=subcontractors');
      await page.locator('.settings-page-content .data-table').waitFor();
      const allowed = role !== 'accounting';
      assert.equal(await page.getByRole('button', { name: 'Add new', exact: true }).count() > 0, allowed);
      if (!allowed) {
        assert.equal(await page.locator('.settings-page-content button[title="Edit"]').count(), 0);
        await visit('/hq/settings/catalogs/edit', '&r=subcontractors');
        assert.equal(await page.getByRole('button', { name: 'Save', exact: true }).count(), 0);
        await api(role, '/master-data/subcontractors', { name: 'STATE denied create' }, 'POST', 403);
        const protectedId = await scalar("INSERT INTO subcontractors(tenant_id,name) VALUES(1,'STATE Protected catalog') RETURNING id");
        await api(role, `/master-data/subcontractors/${protectedId}`, { name: 'STATE forbidden edit' }, 'PATCH', 403);
        await api(role, `/master-data/subcontractors/${protectedId}`, undefined, 'DELETE', 403);
        await api(role, `/master-data/subcontractors/${protectedId}/restore`, {}, 'POST', 403);
        assert.equal(await scalar('SELECT status FROM subcontractors WHERE id=$1', [protectedId]), 'ACTIVE');
      }
    });
    if (['admin', 'pmo', 'procurement'].includes(role)) await run(`${role}-catalog-hide-restore`, async () => {
      const catalog = await api(role, '/master-data/subcontractors', { name: `STATE-CATALOG-${role}` }, 'POST', 201);
      await visit('/hq/settings/catalogs', '&r=subcontractors');
      const row = page.locator('tr').filter({ hasText: `STATE-CATALOG-${role}` });
      await row.getByRole('button', { name: 'Hide', exact: true }).click(); await page.keyboard.press('Escape');
      assert.equal(await scalar('SELECT status FROM subcontractors WHERE id=$1', [catalog.id]), 'ACTIVE');
      await row.getByRole('button', { name: 'Hide', exact: true }).click();
      const hidden = page.waitForResponse(r => r.url().endsWith(`/subcontractors/${catalog.id}`) && r.request().method() === 'DELETE');
      await page.getByTestId('confirm-accept').click(); assert.equal((await hidden).status(), 200);
      assert.equal(await scalar('SELECT status FROM subcontractors WHERE id=$1', [catalog.id]), 'INACTIVE');
      await page.locator('.settings-page-content input[type=checkbox]').check();
      await row.getByRole('button', { name: 'Restore', exact: true }).click();
      const restored = page.waitForResponse(r => r.url().endsWith(`/subcontractors/${catalog.id}/restore`));
      await page.getByTestId('confirm-accept').click(); assert.equal((await restored).status(), 200);
      assert.equal(await scalar('SELECT status FROM subcontractors WHERE id=$1', [catalog.id]), 'ACTIVE');
      const outsider = await scalar('SELECT min(id) FROM tenants WHERE id<>1'); assert(outsider);
      const foreign = await scalar('INSERT INTO subcontractors(tenant_id,name) VALUES($1,$2) RETURNING id', [outsider, `STATE-FOREIGN-${role}`]);
      await api(role, `/master-data/subcontractors/${foreign}`, undefined, 'DELETE', 404);
      await api(role, `/master-data/subcontractors/${foreign}/restore`, {}, 'POST', 404);
      assert.equal(await scalar('SELECT status FROM subcontractors WHERE id=$1', [foreign]), 'ACTIVE');
    });
    if (['admin', 'ceo', 'pmo', 'procurement', 'accounting'].includes(role)) await run(`${role}-holiday-write-controls`, async () => {
      await visit(['admin', 'ceo', 'pmo'].includes(role) ? '/hq/settings/work-calendar' : '/hq/settings/catalogs', ['procurement', 'accounting'].includes(role) ? '&r=holidays' : '');
      const allowed = role === 'admin';
      await page.getByTestId('holiday-refresh').waitFor();
      assert.equal(await page.getByTestId('holiday-name').count() > 0, allowed);
      if (!allowed) await api(role, '/holidays', { holiday_date: '2030-07-12', name: 'STATE denied holiday' }, 'POST', 403);
    });
    await run(`${role}-qa-state-actions`, async () => {
      await visit('/hq/qa'); await page.getByTestId('qa-kpis').waitFor();
      const allowed = ['admin', 'pm', 'site', 'technical'].includes(role);
      assert.equal(await page.getByTestId('qa-create-form').count() > 0, allowed);
      const code = `STATE-QA-${role}`;
      if (!allowed) { await api(role, `/projects/${pid}/qa-inspections`, { code, title_vi: 'Synthetic read-only rejection' }, 'POST', 403); return; }
      const form = page.getByTestId('qa-create-form');
      await form.getByPlaceholder('Code', { exact: true }).fill(code); await form.getByPlaceholder('Work item', { exact: true }).fill('Synthetic state cycle');
      // Ngày nhập theo dd/mm/yyyy (ô chữ), không phải input date native vẽ
      // mm/dd/yyyy theo locale trình duyệt.
      const createDate = form.getByTestId('qa-date-create');
      assert.equal(await createDate.getAttribute('type'), 'text', 'create date is a text field');
      assert.equal(await createDate.getAttribute('placeholder'), 'dd/mm/yyyy', 'create date advertises dd/mm/yyyy');
      await createDate.fill('07/12/2026');
      const created = page.waitForResponse(r => r.url().endsWith('/qa-inspections') && r.request().method() === 'POST');
      await form.getByRole('button').click(); assert.equal((await created).status(), 201);
      assert.equal(await scalar("SELECT to_char(inspected_at,'YYYY-MM-DD') FROM qa_inspections WHERE project_id=$1 AND code=$2", [pid, code]), '2026-12-07',
        'dd/mm/yyyy input is parsed to the stored ISO date');
      const row = page.locator('tr').filter({ hasText: code });
      // Placeholder khu vực không còn sentinel tiếng Anh "-- Zone --".
      const zonePlaceholder = form.locator('select').first().locator('option').first();
      assert.doesNotMatch((await zonePlaceholder.innerText()).trim(), /^--\s*Zone\s*--$/, 'zone placeholder is localized');
      // Một dòng thì không dựng thanh phân trang "Trang 1/1".
      assert.equal(await page.locator('.table-pagination').count(), 0, 'single row does not render pagination');
      // "Đạt" là chuyển trạng thái, không phải nút primary.
      assert.ok(!(await row.getByTestId('qa-pass').getAttribute('class')).includes('btn-primary'), 'pass is not the primary action');
      // Bộ lọc ngày dùng đúng định dạng hiển thị dd/mm/yyyy.
      const dateFilter = page.getByTestId('qa-date-filter');
      assert.equal(await dateFilter.getAttribute('placeholder'), 'dd/mm/yyyy', 'date filter advertises dd/mm/yyyy');
      await dateFilter.fill('01/01/2030'); await row.waitFor({ state: 'detached' });
      await dateFilter.fill(''); await row.waitFor();
      for (const [button, status] of [['qa-fail', 'FAILED'], ['qa-reopen', 'OPEN'], ['qa-pass', 'PASSED'], ['qa-reopen', 'OPEN']]) {
        const changed = page.waitForResponse(r => r.url().includes('/api/qa-inspections/') && r.request().method() === 'PATCH');
        await row.getByTestId(button).click(); assert.equal((await changed).status(), 200);
        assert.equal(await scalar('SELECT status FROM qa_inspections WHERE project_id=$1 AND code=$2', [pid, code]), status);
        if (status === 'PASSED') {
          assert.equal(await row.getByTestId('qa-fail').count(), 0, 'Passed QA must reopen before failing');
          if (role === 'admin') await page.screenshot({ path: `${output}/qa-passed-actions.png`, fullPage: true });
        }
      }
    });
    await run(`${role}-bim-file-picker`, async () => {
      await visit('/hq/bim');
      const input = page.getByTestId('bim-file-input');
      await input.waitFor();
      assert.equal(await input.getAttribute('type'), 'file', 'file input stays the real control');
      assert.equal(await input.evaluate((el) => el.closest('label')?.getAttribute('data-testid')), 'bim-file-label',
        'native picker is wrapped in a styled label');
      assert.equal(await input.evaluate((el) => getComputedStyle(el).opacity), '0', 'native "No file chosen" text is visually hidden');
      assert.ok((await page.getByTestId('bim-file-label').innerText()).trim().length > 0, 'label shows its own text');
      // VI: placeholder khu vực không còn từ tiếng Anh "Zone".
      await page.getByRole('button', { name: 'VI', exact: true }).click();
      await page.getByRole('button', { name: 'EN', exact: true }).waitFor();
      assert.doesNotMatch(await page.getByTestId('bim-zone-code').getAttribute('placeholder') || '', /\bZone\b/,
        'VI placeholder is fully Vietnamese');
      await page.getByRole('button', { name: 'EN', exact: true }).click();
      await page.getByRole('button', { name: 'VI', exact: true }).waitFor();
    });
    await run(`${role}-ai-draft-authority-and-state`, async () => {
      const generic = await scalar("INSERT INTO ai_drafts(tenant_id,project_id,kind,title,body,payload) VALUES(1,$1,'sla_nudge',$2,'Synthetic pending reminder','{}') RETURNING id", [pid, `STATE-DRAFT-${role}`]);
      const schedule = await scalar("INSERT INTO ai_drafts(tenant_id,project_id,kind,title,body,payload) VALUES(1,$1,'schedule_replan',$2,'Synthetic schedule proposal','{}') RETURNING id", [pid, `STATE-SCHEDULE-${role}`]);
      await visit('/hq/assistant', '&tab=drafts');
      const draft = page.locator('.section').filter({ hasText: `STATE-DRAFT-${role}` }).last(); await draft.waitFor();
      const privileged = ['admin', 'ceo'].includes(role);
      assert.equal(await draft.getByTestId('assistant-draft-approve').count() > 0, privileged);
      const scheduleRow = page.locator('.section').filter({ hasText: `STATE-SCHEDULE-${role}` }).last();
      assert.equal(await scheduleRow.getByTestId('assistant-draft-dismiss').count() > 0, privileged);
      if (privileged) {
        await scheduleRow.getByTestId('assistant-draft-approve').click();
        assert((await page.getByRole('dialog').innerText()).includes('changes planned dates'), 'Schedule approval explains its actual write effect');
        assert(await page.getByTestId('confirm-accept').isDisabled());
        await page.keyboard.press('Escape');
        assert.equal(await scalar('SELECT status FROM ai_drafts WHERE id=$1', [schedule]), 'pending');
      }
      if (!privileged) { await api(role, `/ai/drafts/${generic}/approve`, {}, 'POST', 403); await api(role, `/ai/drafts/${schedule}/dismiss`, {}, 'POST', 403); }
      await draft.getByTestId('assistant-draft-dismiss').click(); await page.keyboard.press('Escape');
      assert.equal(await scalar('SELECT status FROM ai_drafts WHERE id=$1', [generic]), 'pending');
      await draft.getByTestId('assistant-draft-dismiss').click();
      const dismissed = page.waitForResponse(r => r.url().endsWith(`/drafts/${generic}/dismiss`));
      await page.getByTestId('confirm-accept').click(); assert.equal((await dismissed).status(), 200);
      assert.equal(await scalar('SELECT status FROM ai_drafts WHERE id=$1', [generic]), 'dismissed');
      await api(role, `/ai/drafts/${generic}/dismiss`, {}, 'POST', 409);
    });
  }
} finally {
  await browser?.close(); await db.end();
  writeFileSync(`${output}/results.json`, JSON.stringify({ dataset: 'SYNTHETIC_SCRATCH', results }, null, 2));
  if (!results.length || results.some(r => r.status !== 'PASS')) process.exitCode = 1;
}
