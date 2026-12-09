import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { scratch } from './support/scratch.mjs';
import { attentionDefaultGroup } from '../../frontend/src/hq/attention-groups.js';

// Chọn tab mặc định là hàm thuần: ca biên "nhóm đầu rỗng nhưng nhóm khác có
// việc" không phải lúc nào cũng dựng được bằng dữ liệu mẫu, nhưng đó đúng là
// lỗi người dùng thấy ("Chưa có dữ liệu" trong khi 2 việc nằm ở tab khác).
assert.equal(attentionDefaultGroup(null, { schedule: { total: 0 }, shop: { total: 2 } }), 'shop');
assert.equal(attentionDefaultGroup('payment', { schedule: { total: 3 } }), 'payment', 'requested tab wins');
assert.equal(attentionDefaultGroup(null, { schedule: { total: 0 }, shop: { total: 0 }, material: { total: 0 }, payment: { total: 0 } }), 'schedule');
assert.equal(attentionDefaultGroup(null, null), 'schedule', 'unknown totals fall back to schedule while loading');

const s = await scratch({ prefix: 'alerts_incidents_workspace', port: 3508, fixture: true });
const base = 'http://127.0.0.1:3508';
let browser;
const captureBeforeOnly = process.argv.includes('--capture-before-only');
const result = { status: 'FAIL', apiFailures: [], pageErrors: [], writesOnLoad: [], screenshots: [], observations: {} };

try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  const loginResponse = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  });
  const session = await loginResponse.json();
  assert(session.token, 'scratch admin login succeeds');
  const project = (await s.db.query("SELECT id,tenant_id FROM projects WHERE code='TEST-PROJECT'")).rows[0];
  assert(project?.id, 'fixture project exists only in scratch DB');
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
    result.writesOnLoad.push(`${request.method()} ${url.pathname}`);
    return route.abort('blockedbyclient');
  });

  mkdirSync('artifacts/ui/v2-before/alerts', { recursive: true });
  const captureRoute = async (route, prefix) => {
    await page.goto(`${base}${route}`, { waitUntil: 'domcontentloaded' });
    await page.locator('.shell-content').waitFor();
    await page.waitForTimeout(250);
    for (const locale of ['vi', 'en']) {
      if (locale === 'en') await page.getByRole('button', { name: 'EN', exact: true }).click();
      await page.getByRole('heading', { level: 1 }).waitFor();
      const expectedHeading = prefix === 'attention'
        ? (locale === 'vi' ? 'Cần xử lý' : 'Needs attention')
        : (locale === 'vi' ? 'Sự cố' : 'Incidents');
      assert.equal(await page.locator('h1:visible').innerText(), expectedHeading, `${prefix} heading matches ${locale.toUpperCase()}`);
      const visibleText = await page.locator('.shell-content').innerText();
      assert(!/&amp;|\b(count|routing|embedding|provenance|SPI)\b/i.test(visibleText), `${prefix} ${locale.toUpperCase()} hides raw entities and technical labels`);
      if (locale === 'vi') assert(!/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/i.test(visibleText), `${prefix} VI dates remain localized`);
      for (const [size, viewport] of [['1440x900', { width: 1440, height: 900 }], ['390x844', { width: 390, height: 844 }]]) {
        await page.setViewportSize(viewport);
        await page.waitForTimeout(250);
        if (size === '390x844') {
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
          assert.equal(overflow, false, `${prefix} ${locale.toUpperCase()} has no 390px horizontal overflow`);
          result.observations[`${prefix}-${locale}-mobile-overflow`] = overflow;
        }
        const visualRoot = process.argv.includes('--red') || captureBeforeOnly ? 'v2-before' : 'v2-after';
        mkdirSync(`artifacts/ui/${visualRoot}/alerts`, { recursive: true });
        const path = `artifacts/ui/${visualRoot}/alerts/${prefix}-${locale}-${size}.png`;
        result.screenshots.push(path);
        await page.screenshot({ path });
      }
      if (locale === 'en') await page.getByRole('button', { name: 'VI', exact: true }).click();
      await page.setViewportSize({ width: 1440, height: 900 });
    }
  };
  await captureRoute(`/hq/attention?project=${project.id}`, 'attention');
  await captureRoute(`/hq/issues?project=${project.id}`, 'incidents');

  if (captureBeforeOnly) {
    result.status = 'CAPTURE_ONLY';
    console.log(JSON.stringify(result));
  } else {
  await s.db.query(`
    INSERT INTO issues (tenant_id,project_id,title,body,category,severity,status,owner_user_id,created_at)
    SELECT $1,$2,'UI5-PAGE-' || lpad(n::text,2,'0'),'Synthetic issue for paging','PROGRESS',
      CASE WHEN n % 2 = 0 THEN 'HIGH' ELSE 'MEDIUM' END,
      CASE WHEN n % 3 = 0 THEN 'IN_PROGRESS' ELSE 'OPEN' END,$3,now() - make_interval(days => n)
    FROM generate_series(1,31) n
  `, [project.tenant_id, project.id, session.user.id]);
  // Group switching needs its own overdue submittal rows. Attention reads the
  // v2 queue after Phase 9; legacy shop_drawings are no longer its source.
  await s.db.query(`INSERT INTO submittals(tenant_id,project_id,type,code,title_vi,status,submitted_at,created_by)
    SELECT $1,$2,'SHOP_DRAWING','UI5-SHOP-'||n,'Synthetic overdue submittal '||n,'SUBMITTED',now()-interval '20 days',$3
    FROM generate_series(1,31)n`, [project.tenant_id, project.id, session.user.id]);
  await s.db.query(`INSERT INTO construction_schedule_items(project_id,zone_id,name_vi,plan_end_date,progress_pct)
    SELECT $1,(SELECT min(id) FROM zones WHERE project_id=$1),'UI5-SCHEDULE-'||n,CURRENT_DATE-20,0.2
    FROM generate_series(1,51)n`, [project.id]);

  const attentionResponse = await fetch(`${base}/api/jobs/attention?project_id=${project.id}&group=schedule&limit=25&offset=25`, {
    headers: { Authorization: `Bearer ${session.token}` },
  });
  const attentionPage = await attentionResponse.json();
  result.observations.attentionPage = { status: attentionResponse.status, metadata: attentionPage.page || null, rows: attentionPage.groups?.find((group) => group.key === 'schedule')?.items?.length ?? null };
  const firstDueDate = attentionPage.groups?.find((group) => group.key === 'schedule')?.items?.find((item) => item.due_date)?.due_date;
  assert.match(firstDueDate, /^\d{4}-\d{2}-\d{2}$/, 'attention API returns a date-only value for localized formatting');
  assert.match(attentionPage.groups.find((group) => group.key === 'schedule').items[0].href, /focus=\d+$/, 'schedule alert links to the exact activity');

  const firstIssuePage = await fetch(`${base}/api/projects/${project.id}/issues?limit=25&offset=0`, { headers: { Authorization: `Bearer ${session.token}` } });
  result.observations.issuePage = { status: firstIssuePage.status, total: firstIssuePage.headers.get('X-Total-Count'), rows: (await firstIssuePage.json()).length };
  const serverSearch = await fetch(`${base}/api/projects/${project.id}/issues?limit=25&offset=0&q=UI5-PAGE-31`, { headers: { Authorization: `Bearer ${session.token}` } });
  result.observations.searchRows = (await serverSearch.json()).length;
  const issueSummary = await fetch(`${base}/api/projects/${project.id}/issues/summary`, { headers: { Authorization: `Bearer ${session.token}` } });
  assert.equal((await issueSummary.json()).total, 31, 'incident summary is project-wide, independent of the page size');

  await page.goto(`${base}/hq/attention?project=${project.id}`, { waitUntil: 'domcontentloaded' });
  await page.locator('.shell-content').waitFor();
  result.observations.attentionProjectSelectors = await page.locator('.project-picker').count();
  assert.equal(await page.locator('.workspace-project').count(), 1, 'shared project selector remains in the top bar');
  assert.equal(result.observations.attentionProjectSelectors, 1, 'only the top-bar project selector remains on the attention page');
  assert.equal(await page.getByTestId('attention-group-tabs').count(), 1, 'overdue groups are directly browsable tabs');
  assert.equal(await page.getByTestId('attention-group-tab').count(), 4, 'all four overdue groups have a tab');
  await page.locator('[data-testid="attention-group-tab"][data-group="schedule"]').waitFor();
  await page.getByTestId('attention-table').waitFor();
  assert.equal(await page.getByTestId('attention-row').count(), 25, 'attention table is bounded to one server page');
  await page.locator('.table-pagination button').last().click();
  await page.waitForFunction(() => new URL(location.href).searchParams.get('offset') === '25');
  await page.waitForFunction(() => document.querySelector('.table-pagination-count')?.textContent.includes('26'));
  assert.equal(await page.getByTestId('attention-row').count(), 25, 'next attention page loads its own server rows');
  await page.locator('[data-testid="attention-group-tab"][data-group="shop"]').click();
  await page.waitForFunction(() => new URL(location.href).searchParams.get('group') === 'shop');
  await page.waitForFunction(() => document.querySelector('[data-testid="attention-group-tab"][data-group="shop"]')?.getAttribute('aria-selected') === 'true');
  await page.getByTestId('attention-table').waitFor();
  assert.equal(await page.getByTestId('attention-row').count(), 25, 'selecting another group loads its own first server page');
  await page.getByTestId('attention-severity').selectOption('HIGH');
  await page.waitForFunction(() => new URL(location.href).searchParams.get('priority') === 'HIGH');
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="attention-row"] .badge')].length > 0);
  assert((await page.locator('[data-testid="attention-row"] .badge').allInnerTexts()).every((text) => text === 'Cao'), 'severity filter is applied by the server');
  assert.equal(attentionResponse.status, 200);
  assert.equal(attentionPage.page?.page, 2, 'attention route honors server-side group offset');
  assert(attentionPage.page.total > 25, 'attention page metadata reports all overdue rows');
  assert(attentionPage.groups.find((group) => group.key === 'schedule').items.length > 0, 'second overdue page contains rows');

  // Regression: nhóm "schedule" rỗng nhưng nhóm khác có việc ⇒ tab mặc định
  // phải là nhóm có việc. Đẩy hạn các hạng mục tiến độ ra tương lai rồi khôi phục
  // đúng từng dòng (không đoán lại bằng CURRENT_DATE - 20).
  const scheduleDates = (await s.db.query(`SELECT id, plan_end_date FROM construction_schedule_items WHERE project_id=$1`, [project.id])).rows;
  await s.db.query(`UPDATE construction_schedule_items SET plan_end_date = CURRENT_DATE + 30 WHERE project_id=$1`, [project.id]);
  try {
    await page.goto(`${base}/hq/attention?project=${project.id}`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('attention-group-tabs').waitFor();
    const selectedGroup = () => page.evaluate(() => document.querySelector('[data-testid="attention-group-tab"][aria-selected="true"]')?.getAttribute('data-group'));
    await page.waitForFunction(() => document.querySelector('[data-testid="attention-group-tab"][aria-selected="true"]')?.getAttribute('data-group') === 'shop', null, { timeout: 15000 })
      .catch(async () => assert.fail(`attention opens on "${await selectedGroup()}" (empty) instead of the group that has overdue rows`));
    await page.getByTestId('attention-table').waitFor();
    assert(await page.getByTestId('attention-row').count() > 0, 'default tab shows the rows that exist in another group');
  } finally {
    for (const row of scheduleDates) await s.db.query('UPDATE construction_schedule_items SET plan_end_date=$1 WHERE id=$2', [row.plan_end_date, row.id]);
  }

  await page.goto(`${base}/hq/issues?project=${project.id}`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('issue-total').waitFor();
  assert.equal(await page.locator('.project-picker').count(), 1, 'only the top-bar project selector remains on the incident page');
  assert.equal(await page.getByTestId('issue-total').innerText(), '31', 'incident KPI uses the full server total');
  assert.equal(result.observations.issuePage.rows, 25, 'issue list page stays bounded at 25 rows');
  assert.equal(result.observations.issuePage.total, '31', 'server count includes rows beyond the first page');
  assert.equal(result.observations.searchRows, 1, 'server search finds a matching incident outside the first page');
  assert.equal(await page.getByTestId('issue-owner-filter').count(), 1, 'assignee filter is available');
  assert.equal(await page.getByTestId('issue-age-filter').count(), 1, 'incident age filter is available');
  assert.equal(await page.getByTestId('incident-table').locator('tbody tr').count(), 25, 'issue table shows only the selected server page');
  assert.equal(await page.locator('.table-pagination').count(), 1, 'pagination is shown when the filtered result has rows');
  await page.getByTestId('issue-search').fill('UI5-PAGE-31');
  await page.getByRole('link', { name: 'UI5-PAGE-31' }).waitFor();
  assert.equal(await page.locator('[data-testid="incident-table"] tbody tr').count(), 1, 'search finds an incident beyond the first page');
  await page.getByTestId('issue-search').fill('');
  await page.getByTestId('issue-owner-filter').selectOption(String(session.user.id));
  await page.waitForFunction(() => document.querySelector('.table-pagination-count')?.textContent.includes('31'));
  await page.getByTestId('issue-age-filter').selectOption('30');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="incident-table"] tbody tr').length === 2);
  assert.equal(await page.locator('[data-testid="incident-table"] tbody tr').count(), 2, 'age filter applies on the server and returns the full match set');
  // 2 dòng = 1 trang: thanh phân trang ("Trang 1/1") phải biến mất, không chỉ đổi số.
  assert.equal(await page.locator('.table-pagination').count(), 0, 'single page hides pagination');
  await page.getByTestId('issue-search').fill('UI5-NO-MATCH');
  await page.getByTestId('page-state').waitFor();
  assert.equal(await page.locator('.table-pagination').count(), 0, 'empty incidents hide pagination');

  // ── Issue detail: người phụ trách ──────────────────────────────────────
  // Nguồn tên phải là chính sự cố (`owner_name` do route join users), không
  // phải danh sách người nhận chỉ thị — danh sách đó chỉ tải được cho
  // CEO/Admin/PMO, nên người xem khác luôn thấy "Chưa phân công".
  const loginAs = async (email) => (await (await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'admin123' }),
  })).json());
  const openAs = async (session) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(({ token, user }) => {
      localStorage.setItem('pmo_token', token);
      localStorage.setItem('pmo_user', JSON.stringify(user));
      localStorage.setItem('pmo_lang', 'vi');
      window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
    }, { token: session.token, user: session.user });
    return ctx;
  };
  const site = await loginAs('site@hbg.com');
  assert(site.token, 'site persona login succeeds');
  await s.db.query('INSERT INTO project_members (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [project.id, site.user.id]);
  const ownedIssue = await (await fetch(`${base}/api/issues`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${site.token}` },
    body: JSON.stringify({ project_id: project.id, title: 'UI-G issue có người phụ trách', body: 'owner regression', severity: 'NORMAL' }),
  })).json();
  assert(ownedIssue.id, 'site creates an issue it owns');
  const siteContext = await openAs(site);
  try {
    const sitePage = await siteContext.newPage();
    await sitePage.goto(`${base}/hq/issues/item?item=${ownedIssue.id}`, { waitUntil: 'domcontentloaded' });
    const ownerLine = sitePage.getByTestId('issue-owner');
    await ownerLine.waitFor();
    const ownerText = await ownerLine.innerText();
    assert.match(ownerText, /Site \(test\)/, `issue detail shows the assigned owner's name (got "${ownerText}")`);
    assert.doesNotMatch(ownerText, /Chưa phân công/, `assigned issue is not reported as unassigned (got "${ownerText}")`);
  } finally {
    await siteContext.close();
  }

  // ── Project overview: bộ phận ──────────────────────────────────────────
  // Nhánh chỉ-đọc (không phải admin/CEO) từng in thẳng `department_id`.
  const pm = await loginAs('pm@hbg.com');
  assert(pm.token, 'pm persona login succeeds');
  const probeDept = (await s.db.query(
    "INSERT INTO departments (tenant_id, code, name_vi) VALUES ($1, 'UIG-DEPT', 'Phòng kỹ thuật thử') RETURNING id",
    [project.tenant_id],
  )).rows[0];
  await s.db.query('UPDATE projects SET department_id = $1, pm_user_id = $2 WHERE id = $3', [probeDept.id, pm.user.id, project.id]);
  const pmContext = await openAs(pm);
  try {
    const pmPage = await pmContext.newPage();
    await pmPage.goto(`${base}/hq/projects/${project.id}`, { waitUntil: 'domcontentloaded' });
    const deptMeta = pmPage.locator('.page-header .meta').filter({ hasText: 'Bộ phận' });
    await deptMeta.waitFor();
    const deptText = await deptMeta.innerText();
    assert.match(deptText, /UIG-DEPT · Phòng kỹ thuật thử/, `read-only overview shows department code and name (got "${deptText}")`);
    assert.doesNotMatch(deptText, new RegExp(`\\b${probeDept.id}\\b`), `read-only overview does not print the raw department id (got "${deptText}")`);
  } finally {
    await pmContext.close();
  }

  assert.deepEqual(result.apiFailures, [], `no page API failures: ${result.apiFailures.join(' | ')}`);
  assert.deepEqual(result.pageErrors, [], `no browser or console errors: ${result.pageErrors.join(' | ')}`);
  assert.deepEqual(result.writesOnLoad, [], `page load performs no business writes: ${result.writesOnLoad.join(' | ')}`);
  result.status = 'PASS';
  console.log(JSON.stringify(result));
  }
} catch (error) {
  result.failure = error.message;
  console.log(JSON.stringify(result));
  throw error;
} finally {
  await browser?.close();
  await s.close();
  mkdirSync('artifacts/ui/step5', { recursive: true });
  const evidenceName = captureBeforeOnly ? 'baseline-capture' : process.argv.includes('--red') ? 'red' : 'green';
  writeFileSync(`artifacts/ui/step5/alerts-incidents-${evidenceName}.json`, JSON.stringify(result, null, 2));
}
