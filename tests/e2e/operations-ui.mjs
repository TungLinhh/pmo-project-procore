import '../tools/require-test-target.mjs';
// Browser acceptance for the operations console. No business writes or inference.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const output = process.env.OPERATIONS_SHOTS || '/tmp/pmo-operations-shots';
mkdirSync(output, { recursive: true });
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
const errors = []; page.on('pageerror', e => errors.push(e.message));
// Request bị huỷ giữa đường không phải lỗi mạng của server, nhưng là dấu hiệu
// UI tự huỷ việc đang tải (effect dọn dẹp rồi gọi lại) — người dùng thấy màn
// nhấp nháy và log mạng đầy ERR_ABORTED. Chỉ theo dõi đúng endpoint một lần.
const abortedScenarioLoads = [];
page.on('requestfailed', request => {
  const failure = request.failure()?.errorText || '';
  if (request.url().includes('/schedule-scenarios') && failure.includes('ERR_ABORTED')) abortedScenarioLoads.push(request.url());
});
try {
  const login = await (await context.request.post(`${base}/api/auth/login`, { data: { email: 'admin@hbg.com', password: 'admin123' } })).json();
  assert.ok(login.token, 'admin login');
  await context.addInitScript(j => {
    localStorage.setItem('pmo_token', j.token); localStorage.setItem('pmo_user', JSON.stringify(j.user));
    if (j.refresh_token) localStorage.setItem('pmo_refresh', j.refresh_token);
    localStorage.setItem('pmo_lang', 'en');
  }, login);
  const projects = await (await context.request.get(`${base}/api/projects`, { headers: { Authorization: `Bearer ${login.token}` } })).json();
  const project = projects.find(p => p.code === 'TEST-PROJECT') || projects[0];
  assert.ok(project);
  for (const route of ['hq', 'hq/attention', 'hq/progress', 'hq/shop', 'hq/materials', 'hq/manpower', 'hq/payment', 'hq/assistant', 'hq/ai-config']) {
    await page.goto(`${base}/${route}?project=${project.id}`);
    await page.waitForLoadState('networkidle');
    assert.equal(await page.locator('h1').count(), 1, `${route} renders one title`);
    assert.ok(await page.locator('.workspace-project [role=combobox]').inputValue(), `${route} keeps project context`);
    assert.equal(await page.locator('[role=alert]').count(), 0, `${route} loads without errors`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${route} fits viewport`);
  }
  // /hq/progress tải danh sách kịch bản nén; quyền Enterprise về sau lần render
  // đầu không được làm request đang bay bị huỷ.
  assert.equal(abortedScenarioLoads.length, 0, `schedule-scenarios request was aborted: ${abortedScenarioLoads.join(', ')}`);
  await page.route('**/api/me/locale', route => route.fulfill({ status: 204, body: '' }));
  await page.goto(`${base}/hq/notifications?project=${project.id}`); await page.waitForLoadState('networkidle');
  await page.getByRole('button', { name: 'VI', exact: true }).click();
  assert.doesNotMatch(await page.locator('.data-table').innerText(), /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/, 'Vietnamese notifications localize embedded weekday and month names');
  await page.getByRole('button', { name: 'EN', exact: true }).click(); await page.unroute('**/api/me/locale');
  await page.screenshot({ path: `${output}/desktop-ai-config.png`, fullPage: true });
  await page.goto(`${base}/hq/materials?project=${project.id}`); await page.waitForLoadState('networkidle');
  await page.locator('.shell-menu a[href*="/hq/payment"]').click(); await page.waitForLoadState('networkidle');
  assert.equal(new URL(page.url()).searchParams.get('project'), String(project.id), 'navigation keeps project scope');
  await page.route('**/api/projects/*/procurement/**', route => route.fulfill({ status: 503, json: { error: 'Acceptance test outage' } }));
  await page.goto(`${base}/hq/materials?project=${project.id}`); await page.waitForLoadState('networkidle');
  await page.getByRole('alert').waitFor();
  assert.equal(await page.getByTestId('procurement-summary').count(), 0, 'failed loads do not render zero KPIs');
  await page.unroute('**/api/projects/*/procurement/**');
  const recovered=page.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/procurement/summary')&&r.status()===200);
  await page.getByRole('button', { name: 'Retry', exact: true }).click(); await recovered;await page.getByRole('alert').waitFor({state:'hidden'});
  assert.equal(await page.getByRole('alert').count(), 0, 'retry recovers procurement');
  await page.goto(`${base}/hq/assistant?project=${project.id}`); await page.waitForLoadState('networkidle');
  await page.route('**/api/ai/ask', route => route.fulfill({ status: 503, json: { error: 'Acceptance test provider outage', code: 'AI_PROVIDER_ERROR', citations: [{ resource_type: 'schedule_item', resource_id: 12, project_id: project.id }] } }));
  await page.getByTestId('ai-question').fill('Which work is delayed?');
  await page.getByTestId('ai-ask').click();
  await page.getByTestId('assistant-result').getByTestId('page-state').waitFor();
  await page.getByTestId('assistant-result').getByRole('button', { name: 'Retry', exact: true }).waitFor();
  assert.equal(await page.getByText('Acceptance test provider outage', { exact: false }).count(), 0, 'Provider internals stay out of the user message');
  assert.equal(await page.getByRole('button', { name: 'Open sources: Schedule activity 12', exact: true }).count(), 1, 'AI error retains retrieved source');
  await page.screenshot({ path: `${output}/desktop-assistant-error.png`, fullPage: true });
  await page.unroute('**/api/ai/ask');
  await page.setViewportSize({ width: 390, height: 844 });
  // B16: `/field/daily-progress` đã nghỉ hưu (chuyển hướng sang `/field/daily-report`); đi thẳng màn v2.
  for (const route of ['hq', 'hq/progress', 'hq/construction', 'hq/attention', 'hq/payment', 'hq/assistant', 'field/home', 'field/daily-report']) {
    await page.goto(`${base}/${route}?project=${project.id}`); await page.waitForLoadState('networkidle');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${route} fits phone`);
  }
  await page.screenshot({ path: `${output}/mobile-field.png`, fullPage: true });
  await page.goto(`${base}/hq?project=${project.id}`); await page.waitForLoadState('networkidle');
  await page.screenshot({ path: `${output}/mobile-control.png`, fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: `${output}/desktop-control.png`, fullPage: true });
  await page.getByRole('button', { name: 'VI', exact: true }).click();
  await page.getByRole('button', { name: 'EN', exact: true }).waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'), 'vi');
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log(`PASS — operations routes, project context, recovery, AI sources, language switching, desktop/mobile; screenshots: ${output}`);
} finally { await browser.close(); }
