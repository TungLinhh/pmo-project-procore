import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { scratch } from './support/scratch.mjs';

const s = await scratch({ prefix: 'dashboard_redesign', port: 3497, fixture: true });
const base = 'http://127.0.0.1:3497';
let browser;
const result = { status: 'FAIL', apiFailures: [], pageErrors: [], writesOnLoad: [], screenshots: [], observations: {} };

try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  });
  const session = await login.json();
  assert(session.token, 'scratch admin login succeeds');
  const projectsResponse = await fetch(`${base}/api/projects`, { headers: { Authorization: `Bearer ${session.token}` } });
  assert.equal(projectsResponse.status, 200);
  const projects = await projectsResponse.json();
  const project = projects.find((row) => row.code === 'TEST-PROJECT') || projects[0];
  assert(project?.id, 'fixture project is present');
  // This scenario checks unknown delivery dates, independently of the generic
  // fixture's overdue deliveries. Arrived material keeps its recorded dates.
  await s.db.query('UPDATE materials SET expected_delivery_at=NULL WHERE project_id=$1 AND delivered_at IS NULL', [project.id]);
  const metricResponse = await fetch(`${base}/api/projects/${project.id}/metrics`, { headers: { Authorization: `Bearer ${session.token}` } });
  assert.equal(metricResponse.status, 200, 'dashboard metric snapshot is available');
  const metrics = await metricResponse.json();
  assert(metrics.dashboard?.shop?.available, 'shop status distribution is part of the computed snapshot');
  assert(metrics.dashboard?.materials?.available, 'material delivery profile is part of the computed snapshot');
  const shopSource = await s.db.query('SELECT status,count(*)::int count FROM shop_drawings WHERE project_id=$1 GROUP BY status ORDER BY status', [project.id]);
  const shopCounts = new Map(shopSource.rows.map((row) => [row.status || 'UNKNOWN', row.count]));
  assert.equal(metrics.dashboard.shop.total, shopSource.rows.reduce((sum, row) => sum + row.count, 0), 'shop chart total equals its source rows');
  assert.deepEqual(new Map(metrics.dashboard.shop.statuses.map((row) => [row.status, row.count])), shopCounts, 'shop chart preserves the exact status counts');
  const materialSource = await s.db.query('SELECT count(*)::int total FROM materials WHERE project_id=$1', [project.id]);
  assert.equal(metrics.dashboard.materials.total, materialSource.rows[0].total, 'material chart total equals its source rows');
  const materialClassified = [metrics.dashboard.materials.arrived, metrics.dashboard.materials.overdue, metrics.dashboard.materials.unknown, metrics.dashboard.materials.waiting];
  assert(materialClassified.every(Number.isInteger), 'material distribution contains code-computed integer classes');
  assert.equal(materialClassified.reduce((sum, value) => sum + value, 0), materialSource.rows[0].total, 'material categories reconcile to source rows');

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

  await page.goto(`${base}/hq?project=${project.id}`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('executive-dashboard').waitFor();
  await page.getByTestId('dashboard-pillars').waitFor();
  await page.getByTestId('s-curve').first().waitFor();
  await page.waitForTimeout(100);
  mkdirSync('artifacts/ui/v2-after/dashboard', { recursive: true });
  result.screenshots.push('artifacts/ui/v2-after/dashboard/dashboard-vi-1440x900.png');
  await page.screenshot({ path: result.screenshots.at(-1) });
  assert.equal(await page.locator('h1:visible').count(), 1, 'dashboard has one page title');
  assert.equal(await page.locator('[data-testid="dashboard-status-strip"]').count(), 1, 'project status strip appears once');
  assert.equal(await page.locator('.workspace-project').count(), 1, 'project selector remains only in the shared top bar');
  result.observations.desktop = await page.evaluate(() => ({
    order: [...document.querySelector('[data-testid="executive-dashboard"]').children].map((element) => element.dataset.testid || element.className),
    pillarCount: document.querySelectorAll('[data-testid="pillar-card"]').length,
    pillarBounds: [...document.querySelectorAll('[data-testid="pillar-card"]')].map((element) => {
      const box = element.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom, visible: box.bottom <= window.innerHeight };
    }),
    duplicateDigestTitles: [...document.querySelectorAll('summary,h2')].filter((element) => /Tổng hợp tuần/.test(element.textContent)).length,
    attentionBeforePillars: document.querySelector('[data-testid="dashboard-priority"]')?.compareDocumentPosition(document.querySelector('[data-testid="dashboard-pillars"]')) === Node.DOCUMENT_POSITION_FOLLOWING,
    columns: new Set([...document.querySelectorAll('[data-testid="pillar-card"]')].map((element) => Math.round(element.getBoundingClientRect().left))).size,
    secondaryCounts: [...document.querySelectorAll('[data-testid="pillar-card"]')].map((element) => element.querySelectorAll('.dashboard-measure').length),
  }));
  assert.equal(result.observations.desktop.pillarCount, 4, 'dashboard has four pillar cards');
  assert.equal(result.observations.desktop.columns, 2, 'four pillars use a 2-by-2 desktop grid');
  assert(result.observations.desktop.pillarBounds.every((box) => box.visible), 'all four pillar cards fit in the first 900px viewport');
  assert.deepEqual(result.observations.desktop.secondaryCounts, [3, 3, 3, 3], 'each pillar shows three secondary measures');
  assert.equal(result.observations.desktop.attentionBeforePillars, false, 'pillar cards precede the attention queue');
  assert.equal(result.observations.desktop.duplicateDigestTitles, 0, 'weekly summary stays in the closed analysis section');
  const visibleVi = await page.locator('.workflow-frame').innerText();
  assert(!/\b(count|routing|embedding|provenance|SPI)\b|&amp;|\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/i.test(visibleVi), 'Vietnamese dashboard hides technical labels, double-escaped entities, and English dates');
  assert(!/\bInternal error\b/.test(visibleVi), 'dashboard does not expose an internal error message');
  assert.equal(await page.locator('[data-pillar="materials"] .dashboard-pillar-heading .badge').innerText(), 'Cần theo dõi', 'missing material dates are a warning, not a healthy green state');
  assert.equal(await page.getByTestId('dashboard-more').evaluate(el => el.open), false, 'analysis starts collapsed');
  await page.getByTestId('dashboard-more').locator(':scope > summary').click();
  assert.equal(await page.getByTestId('dashboard-model-off').isChecked(), true, 'computed-only mode is enabled by default');
  await page.getByTestId('dashboard-weekly').locator('details').click();
  await page.getByTestId('digest-source').waitFor();
  assert((await page.getByTestId('digest-source').innerText()).includes('Kết quả tính toán'), 'weekly summary identifies deterministic results');
  const weeklyText = await page.getByTestId('dashboard-weekly').innerText();
  assert(!/\b(count|routing|embedding|provenance)\b|&amp;/.test(weeklyText), 'deterministic weekly summary does not expose technical labels');
  await page.getByTestId('dashboard-weekly').locator('details').click();
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  await page.getByRole('heading', { name: 'Project Control Center', exact: true }).waitFor();
  const visibleEn = await page.locator('.workflow-frame').innerText();
  assert(!/\b(count|routing|embedding|provenance|SPI)\b|&amp;/.test(visibleEn), 'English dashboard hides technical labels and double-escaped entities');
  result.screenshots.push('artifacts/ui/v2-after/dashboard/dashboard-en-1440x900.png');
  await page.locator('.shell-content').evaluate((element) => element.scrollTo(0, 0));
  await page.screenshot({ path: result.screenshots.at(-1) });

  await page.setViewportSize({ width: 390, height: 844 });
  if (await page.locator('.shell-sidebar').evaluate((element) => element.classList.contains('open'))) await page.locator('.drawer-close').evaluate((element) => element.click());
  await page.waitForFunction(() => !document.querySelector('.shell-sidebar')?.classList.contains('open'));
  await page.waitForFunction(() => document.querySelector('.shell-sidebar')?.getBoundingClientRect().right <= 0.5);
  result.observations.mobileDrawerClosed = await page.locator('.shell-sidebar').evaluate((element) => ({
    className: element.className,
    transform: getComputedStyle(element).transform,
    boxLeft: element.getBoundingClientRect().left,
    backdropVisible: Boolean(document.querySelector('.drawer-backdrop')),
  }));
  assert.equal(result.observations.mobileDrawerClosed.backdropVisible, false, 'mobile screenshot has no open navigation overlay');
  assert(result.observations.mobileDrawerClosed.boxLeft < -270, 'mobile navigation drawer finishes sliding off screen before capture');
  await page.getByTestId('dashboard-pillars').waitFor();
  await page.locator('.shell-content').evaluate((element) => element.scrollTo(0, 0));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false, 'dashboard fits a 390px viewport');
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="dashboard-pillars"]')).gridTemplateColumns.split(' ').length), 1, 'mobile dashboard uses one pillar column');
  result.screenshots.push('artifacts/ui/v2-after/dashboard/dashboard-en-390x844.png');
  await page.screenshot({ path: result.screenshots.at(-1) });
  await page.getByRole('button', { name: 'VI', exact: true }).click();
  await page.getByRole('heading', { name: 'Trung tâm điều khiển', exact: true }).waitFor();
  if (await page.locator('.shell-sidebar').evaluate((element) => element.classList.contains('open'))) await page.getByRole('button', { name: 'Đóng menu', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('.shell-sidebar')?.classList.contains('open'));
  await page.waitForFunction(() => document.querySelector('.shell-sidebar')?.getBoundingClientRect().right <= 0.5);
  await page.locator('.shell-content').evaluate((element) => element.scrollTo(0, 0));
  result.observations.mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert.equal(result.observations.mobileOverflow, false, 'Vietnamese dashboard fits a 390px viewport');
  result.screenshots.push('artifacts/ui/v2-after/dashboard/dashboard-vi-390x844.png');
  await page.screenshot({ path: result.screenshots.at(-1) });

  assert.deepEqual(result.apiFailures, [], `dashboard requests have no HTTP errors: ${result.apiFailures.join(' | ')}`);
  assert.deepEqual(result.pageErrors, [], `dashboard has no browser errors: ${result.pageErrors.join(' | ')}`);
  assert.deepEqual(result.writesOnLoad, [], `dashboard makes no business writes while loading: ${result.writesOnLoad.join(' | ')}`);
  result.status = 'PASS';
  console.log(JSON.stringify(result));
} catch (error) {
  result.failure = error.message;
  console.log(JSON.stringify(result));
  throw error;
} finally {
  await browser?.close();
  await s.close();
  mkdirSync('artifacts/ui/step4', { recursive: true });
  writeFileSync('artifacts/ui/step4/dashboard-green.json', JSON.stringify(result, null, 2));
}
