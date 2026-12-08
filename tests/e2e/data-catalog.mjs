import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { scratch } from './support/scratch.mjs';
import { DATASETS } from '../../frontend/src/hq/data-catalog-definitions.js';

const s = await scratch({ prefix: 'data_catalog', port: 3495, fixture: true });
const base = 'http://127.0.0.1:3495';
let browser;
const result = { status: 'FAIL', tables: [], apiFailures: [], pageErrors: [], writesOnLoad: [], missingHeadcountRows: null, mobileOverflow: false };

try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  });
  const session = await login.json();
  assert(session.token, 'scratch admin login succeeds');
  const request = async (path, options = {}) => fetch(`${base}${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${session.token}`, ...(options.headers || {}) },
  });
  const projectResponse = await request('/api/projects');
  assert.equal(projectResponse.status, 200, 'project list API responds');
  const projects = await projectResponse.json();
  const project = projects.find((row) => row.code === 'TEST-PROJECT') || projects[0];
  assert(project?.id, 'fixture project is present');

  const noProjectSummary = await request('/api/data-catalog');
  assert.equal(noProjectSummary.status, 200, 'hub can load without a selected project');
  const noProjectRows = (await noProjectSummary.json()).datasets;
  assert.equal(noProjectRows.find((row) => row.id === 'schedule').available, false, 'project tables explain missing scope instead of showing zero');
  assert.equal(noProjectRows.find((row) => row.id === 'projects').available, true, 'project list is available without a project selection');

  const summaryResponse = await request(`/api/data-catalog?project_id=${project.id}`);
  assert.equal(summaryResponse.status, 200, 'selected project summary loads');
  const summary = await summaryResponse.json();
  assert.deepEqual(summary.datasets.map((row) => row.id), DATASETS.map((row) => row.id), 'every data card has a matching server dataset');
  assert(summary.datasets.every((row) => row.available), 'fixture makes each catalog table available');
  for (const dataset of DATASETS) {
    const params = new URLSearchParams({ limit: '7', offset: '7', sort: 'id', direction: 'asc' });
    if (dataset.id !== 'projects' && dataset.id !== 'departments') params.set('project_id', String(project.id));
    const response = await request(`/api/data-catalog/tables/${dataset.id}?${params}`);
    assert.equal(response.status, 200, `${dataset.id} server table returns successfully`);
    const total = Number(response.headers.get('X-Total-Count'));
    const rows = await response.json();
    assert(Number.isInteger(total) && total >= 0, `${dataset.id} has an exact total header`);
    assert(rows.length <= 7, `${dataset.id} respects the server page size`);
    assert(total === 0 || rows.length > 0 || total <= 7, `${dataset.id} offset page is consistent with its total`);
    result.tables.push({ id: dataset.id, total, pageRows: rows.length });
  }
  const projectSearch = await request(`/api/data-catalog/tables/projects?search=TEST-PROJECT&limit=25&offset=0&sort=code&direction=asc`);
  assert.equal(projectSearch.status, 200);
  assert.equal(Number(projectSearch.headers.get('X-Total-Count')), 1, 'server search narrows the exact project total');
  // B16: dataset `shop-drawings` đã đổi tên thành `submittals`
  // (backend/src/routes/data-catalog.js:69). Seed hai trạng thái để khẳng định
  // lọc status không thể xanh rỗng khi bảng chưa có dòng nào.
  const tenantId = (await s.db.query('SELECT tenant_id FROM projects WHERE id = $1', [project.id])).rows[0].tenant_id;
  const adminId = (await s.db.query("SELECT id FROM users WHERE tenant_id = $1 AND email = 'admin@hbg.com'", [tenantId])).rows[0].id;
  const submittalTag = `CAT-${Date.now()}`;
  await s.db.query(
    `INSERT INTO submittals (tenant_id, project_id, type, code, title_vi, status, created_by) VALUES
       ($1,$2,'SHOP_DRAWING',$3,'Catalog SUBMITTED','SUBMITTED',$4),
       ($1,$2,'SHOP_DRAWING',$5,'Catalog DRAFT','DRAFT',$4)`,
    [tenantId, project.id, `${submittalTag}-S`, adminId, `${submittalTag}-D`],
  );
  const filteredSubmittals = await request(`/api/data-catalog/tables/submittals?project_id=${project.id}&status=SUBMITTED&limit=7&offset=0`);
  assert.equal(filteredSubmittals.status, 200);
  const filteredRows = await filteredSubmittals.json();
  assert(filteredRows.length > 0 && filteredRows.every((row) => row.status === 'SUBMITTED'), 'allowlisted status filtering is applied on the server');
  const privateProject = await request('/api/data-catalog/tables/schedule?project_id=999999&limit=25');
  assert.equal(privateProject.status, 404, 'unknown project cannot be used to enumerate a table');
  const nullHeadcounts = await request(`/api/data-catalog/tables/data-quality?project_id=${project.id}&search=NULL_HEADCOUNT_UNAVAILABLE_NO_IMPUTATION&limit=100&offset=0`);
  assert.equal(nullHeadcounts.status, 200);
  result.missingHeadcountRows = Number(nullHeadcounts.headers.get('X-Total-Count'));
  const sourceNullHeadcounts = await s.db.query(
    'SELECT count(*)::int AS total FROM daily_manpower m JOIN daily_reports r ON r.id=m.daily_report_id WHERE r.project_id=$1 AND m.headcount IS NULL',
    [project.id],
  );
  assert.equal(result.missingHeadcountRows, sourceNullHeadcounts.rows[0].total, 'the catalog preserves the scratch source NULL headcount count without imputation');

  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(({ token, user }) => {
    localStorage.setItem('pmo_token', token);
    localStorage.setItem('pmo_user', JSON.stringify(user));
    if (!localStorage.getItem('pmo_lang')) localStorage.setItem('pmo_lang', 'vi');
    window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
  }, { token: session.token, user: session.user });
  const page = await context.newPage();
  page.on('pageerror', (error) => result.pageErrors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') result.pageErrors.push(`console: ${message.text()}`); });
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) result.apiFailures.push(`${response.status()} ${response.url()}`);
  });
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'GET' || request.method() === 'HEAD') return route.continue();
    if (url.pathname === '/api/stream/ticket') return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ticket":"test-only"}' });
    if (url.pathname === '/api/me/locale') return route.continue();
    result.writesOnLoad.push(`${request.method()} ${url.pathname}`);
    return route.abort('blockedbyclient');
  });

  await page.goto(`${base}/hq/data?project=${project.id}`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('data-hub').waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid="data-catalog-card"]') || document.querySelector('[data-testid="page-state"][role="alert"]'));
  assert.equal(await page.locator('h1:visible').count(), 1, 'data hub shows one primary title');
  assert.equal(await page.getByTestId('data-catalog-card').count(), DATASETS.length, 'hub presents each table as a card');
  assert.equal(await page.locator('.workspace-project').count(), 1, 'project selector appears only in the shared top bar');
  mkdirSync('artifacts/ui/v2-after/data-hub', { recursive: true });
  await page.screenshot({ path: 'artifacts/ui/v2-after/data-hub/hub-vi-1440x900.png' });
  const visibleVi = await page.locator('.workflow-frame').innerText();
  assert(!/\b(count|routing|embedding|provenance)\b|&amp;|\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/i.test(visibleVi), 'Vietnamese hub hides technical labels, HTML entities, and English month names');

  await page.getByRole('button', { name: 'EN', exact: true }).click();
  await page.getByRole('heading', { name: 'Data', exact: true }).waitFor();
  await page.screenshot({ path: 'artifacts/ui/v2-after/data-hub/hub-en-1440x900.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${base}/hq/data?project=${project.id}`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('data-hub').waitFor();
  await page.locator('[data-testid="data-catalog-card"]').first().waitFor();
  await page.evaluate(() => document.querySelector('.drawer-close')?.click());
  result.mobileOverflow ||= await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false, 'hub fits a 390px viewport');
  await page.screenshot({ path: 'artifacts/ui/v2-after/data-hub/hub-en-390x844.png' });
  await page.getByRole('button', { name: 'VI', exact: true }).click();
  await page.goto(`${base}/hq/data?project=${project.id}`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('data-hub').waitFor();
  await page.locator('[data-testid="data-catalog-card"]').first().waitFor();
  await page.screenshot({ path: 'artifacts/ui/v2-after/data-hub/hub-vi-390x844.png' });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${base}/hq/data/tables/schedule?project=${project.id}`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('data-table').waitFor();
  assert.equal(await page.getByTestId('data-table-status-filter').count(), 1, 'tables with workflow status expose a filter');
  const filteredScheduleResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname.endsWith('/data-catalog/tables/schedule') && url.searchParams.get('status') === 'IN_PROGRESS';
  });
  await page.getByTestId('data-table-status-filter').selectOption('IN_PROGRESS');
  assert.equal((await filteredScheduleResponse).status(), 200, 'status filter reaches the table endpoint');
  const clearedScheduleResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname.endsWith('/data-catalog/tables/schedule') && !url.searchParams.has('status');
  });
  await page.getByTestId('data-table-status-filter').selectOption('');
  await clearedScheduleResponse;
  await page.getByTestId('data-table').waitFor();
  assert.equal(await page.locator('h1:visible').count(), 1, 'table page shows one primary title');
  assert(await page.locator('.table-pagination').count() <= 1, 'table pagination is shared and appears once');
  const visibleScheduleVi = await page.locator('.workflow-frame').innerText();
  assert(!/\b(count|routing|embedding|provenance)\b|&amp;|\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/i.test(visibleScheduleVi), 'Vietnamese table hides technical labels, HTML entities, and English month names');
  await page.screenshot({ path: 'artifacts/ui/v2-after/data-hub/schedule-vi-1440x900.png' });
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  await page.getByRole('heading', { name: 'Construction schedule' }).waitFor();
  await page.screenshot({ path: 'artifacts/ui/v2-after/data-hub/schedule-en-1440x900.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${base}/hq/data/tables/schedule?project=${project.id}`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('data-table').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false, 'table page fits a 390px viewport');
  await page.screenshot({ path: 'artifacts/ui/v2-after/data-hub/schedule-en-390x844.png' });
  await page.getByRole('button', { name: 'VI', exact: true }).click();
  await page.goto(`${base}/hq/data/tables/schedule?project=${project.id}`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('data-table').waitFor();
  await page.screenshot({ path: 'artifacts/ui/v2-after/data-hub/schedule-vi-390x844.png' });

  const emptyTable = summary.datasets.find((row) => row.id === 'bim-models' && row.total === 0);
  if (emptyTable) {
    await page.goto(`${base}/hq/data/tables/bim-models?project=${project.id}`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('page-state').waitFor();
    assert.equal(await page.locator('.table-pagination').count(), 0, 'empty data table does not show pagination');
  }
  for (const dataset of DATASETS) {
    await page.goto(`${base}/hq/data/tables/${dataset.id}?project=${project.id}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('[data-testid="data-table"]') || document.querySelector('[data-testid="page-state"]'));
    assert.equal(await page.locator('h1:visible').count(), 1, `${dataset.id} page has one visible title`);
    result.tables.find((table) => table.id === dataset.id).uiOpened = true;
  }

  assert.deepEqual(result.apiFailures, [], `data catalog requests have no HTTP errors: ${result.apiFailures.join(' | ')}`);
  assert.deepEqual(result.pageErrors, [], `data catalog pages have no browser errors: ${result.pageErrors.join(' | ')}`);
  assert.deepEqual(result.writesOnLoad, [], `data pages make no writes while loading: ${result.writesOnLoad.join(' | ')}`);
  result.status = 'PASS';
  console.log(JSON.stringify(result));
} finally {
  await browser?.close();
  await s.close();
  mkdirSync('artifacts/ui/step3', { recursive: true });
  writeFileSync(`artifacts/ui/step3/data-catalog-${process.argv.includes('--red') ? 'red' : 'green'}.json`, JSON.stringify(result, null, 2));
}
