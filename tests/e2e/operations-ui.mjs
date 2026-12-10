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
  // Nhãn phụ của Manpower ở EN không được còn câu tiếng Việt viết cứng.
  await page.goto(`${base}/hq/manpower?project=${project.id}`); await page.waitForLoadState('networkidle');
  const manpowerSubs = await page.locator('.kpi-card .sub').allInnerTexts();
  assert.ok(manpowerSubs.every((text) => !/PMO nhập|tuần \d/.test(text)), `manpower EN labels leak VI: ${manpowerSubs.join(' | ')}`);
  // /hq/progress tải danh sách kịch bản nén; quyền Enterprise về sau lần render
  // đầu không được làm request đang bay bị huỷ.
  assert.equal(abortedScenarioLoads.length, 0, `schedule-scenarios request was aborted: ${abortedScenarioLoads.join(', ')}`);
  await page.route('**/api/me/locale', route => route.fulfill({ status: 204, body: '' }));
  // Đủ thông báo để vượt một trang (50): màn cũ chỉ tải trang đầu nên phần dư
  // biến mất im lặng. Tạo qua API chứ không sửa DB trực tiếp (bài này chỉ có BASE_URL).
  for (let i = 0; i < 60; i += 1) {
    const seed = await context.request.post(`${base}/api/notifications`, {
      headers: { Authorization: `Bearer ${login.token}` },
      data: { user_ids: [login.user.id], title: `Pagination probe ${i}` },
    });
    assert.equal(seed.status(), 200, `seed notification ${i}`);
  }
  // Khớp đúng request của màn danh sách: `limit=50&offset=0`. Chuông trên shell
  // cũng gọi cùng endpoint với `limit=50` nhưng KHÔNG có `offset`, và nó tự tải
  // lại theo SSE trong lúc seed 60 thông báo — nếu chỉ lọc `limit=50` thì race
  // bắt được response của chuông với tổng cũ hơn (đo trong bộ đầy đủ: got 59).
  const notificationPage = page.waitForResponse((r) => {
    if (r.status() !== 200) return false;
    const u = new URL(r.url());
    return u.pathname === '/api/notifications' && u.searchParams.get('limit') === '50' && u.searchParams.get('offset') === '0';
  });
  await page.goto(`${base}/hq/notifications?project=${project.id}`); await page.waitForLoadState('networkidle');
  const notificationTotal = Number((await notificationPage).headers()['x-total-count']);
  assert.ok(notificationTotal >= 60, `notifications total comes from X-Total-Count (got ${notificationTotal})`);
  // Xác minh độc lập: cùng token, gọi thẳng API và đọc X-Total-Count. Không so
  // bằng tuyệt đối vì job nền có thể chèn thông báo mới giữa hai lần đọc; tổng
  // server chỉ tăng, nên khẳng định quan hệ mới là bất biến ổn định.
  const apiTotal = Number((await context.request.get(`${base}/api/notifications?limit=1`, { headers: { Authorization: `Bearer ${login.token}` } })).headers()['x-total-count']);
  assert.ok(apiTotal >= notificationTotal, `server total ${apiTotal} must be at least the page total ${notificationTotal}`);
  assert.equal(await page.getByTestId('notification-row').count(), 50, 'notifications render one server page');
  await page.getByRole('button', { name: 'VI', exact: true }).click();
  assert.match(await page.getByTestId('table-pagination-count').innerText(), new RegExp(`/ ${notificationTotal} mục`), 'notification pager shows the server total');
  assert.doesNotMatch(await page.locator('.data-table').innerText(), /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/, 'Vietnamese notifications localize embedded weekday and month names');
  const notificationSecondPage = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/notifications' && r.url().includes('offset=50') && r.status() === 200);
  await page.getByTestId('table-pagination-next').click();
  await notificationSecondPage;
  assert.equal(await page.getByTestId('notification-row').count(), notificationTotal - 50, 'notification page 2 shows the remaining rows');
  // Bộ lọc mức độ đi xuống server: tổng trên thanh phân trang là tổng của tập
  // đã lọc, không phải của danh sách chưa lọc.
  const infoPage = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/notifications' && r.url().includes('severity=info') && r.status() === 200);
  await page.getByTestId('notification-filter').selectOption('info');
  const infoTotal = Number((await infoPage).headers()['x-total-count']);
  await page.waitForFunction((total) => document.querySelector('[data-testid="table-pagination-count"]')?.textContent.includes(`/ ${total} `), infoTotal);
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
  for (const route of ['hq', 'hq/progress', 'hq/construction', 'hq/attention', 'hq/issues', 'hq/approval', 'hq/payment', 'hq/manpower', 'hq/settings', 'hq/assistant', 'field/home', 'field/daily-report']) {
    await page.goto(`${base}/${route}?project=${project.id}`); await page.waitForLoadState('networkidle');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${route} fits phone`);
  }
  // Tap target của điều khiển trong header và cỡ chữ ô nhập trên điện thoại.
  await page.goto(`${base}/hq/payment?project=${project.id}`); await page.waitForLoadState('networkidle');
  for (const selector of ['.shell-header-right .bell-wrap .field-icon-btn', '.shell-hamburger']) {
    const box = await page.locator(selector).first().boundingBox();
    assert.ok(box && box.width >= 44 && box.height >= 44, `${selector} tap target is ${box?.width}x${box?.height}, expected >=44`);
  }
  const mobileInputFonts = await page.evaluate(() => [...document.querySelectorAll('.shell-content input, .shell-content select, .shell-content textarea')]
    .filter((el) => el.offsetParent !== null).map((el) => parseFloat(getComputedStyle(el).fontSize)));
  assert.ok(mobileInputFonts.length === 0 || mobileInputFonts.every((size) => size >= 16), `mobile inputs below 16px: ${mobileInputFonts.join(',')}`);
  await page.screenshot({ path: `${output}/mobile-field.png`, fullPage: true });
  await page.goto(`${base}/hq?project=${project.id}`); await page.waitForLoadState('networkidle');
  await page.screenshot({ path: `${output}/mobile-control.png`, fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: `${output}/desktop-control.png`, fullPage: true });
  await page.getByRole('button', { name: 'VI', exact: true }).click();
  await page.getByRole('button', { name: 'EN', exact: true }).waitFor();
  assert.equal(await page.locator('html').getAttribute('lang'), 'vi');

  // ── UX governance: 7 màn HQ của workstream, ở chế độ VI ────────────────────
  // addInitScript đặt pmo_lang=en sau MỖI navigation, nên phải bấm VI lại trên
  // trang vừa mở trước khi kiểm chữ tiếng Việt.
  const ensureVi = async () => {
    const toVi = page.getByRole('button', { name: 'VI', exact: true });
    if (await toVi.count()) {
      await toVi.click();
      await page.getByRole('button', { name: 'EN', exact: true }).waitFor();
    }
  };
  for (const route of ['hq/approval', 'hq/issues', 'hq/manpower', 'hq/settings']) {
    await page.goto(`${base}/${route}?project=${project.id}`); await page.waitForLoadState('networkidle');
    await ensureVi();
    assert.equal(await page.locator('[role=alert]').count(), 0, `${route} loads without errors`);
  }
  // Payment: phụ đề không treo dấu phân cách, cột ngày không kèm giờ, phân trang ẩn khi một trang.
  await page.goto(`${base}/hq/payment?project=${project.id}`); await page.waitForLoadState('networkidle');
  const paymentMeta = (await page.locator('.page-header .meta').first().innerText()).replace(/\s+/g, ' ');
  assert.doesNotMatch(paymentMeta, /·\s*[—…]\s*$/, `payment subtitle has a dangling separator: ${paymentMeta}`);
  for (const text of await page.locator('[data-testid="pay-queue"] tbody tr td:nth-child(4)').allInnerTexts()) {
    assert.doesNotMatch(text, /\d{1,2}:\d{2}/, `payment due date carries a clock: ${text}`);
  }
  assert.equal(await page.locator('.table-pagination').filter({ hasText: /1\/1/ }).count(), 0, 'single-page pagination is hidden');
  // Approval: không lọt mã trạng thái EN, không bịa "cấp đang chờ", tiêu đề nhóm không trộn nhãn hành động.
  await page.goto(`${base}/hq/approval?project=${project.id}`); await page.waitForLoadState('networkidle');
  await ensureVi();
  const approvalText = await page.locator('.shell-content').innerText();
  assert.doesNotMatch(approvalText, /\bREVIEWING\b|\bPENDING\b/, 'approval VI leaks raw status codes');
  assert.doesNotMatch(approvalText, /Cấp đang chờ:\s*[—–-]/, 'approval claims an unknown pending level');
  assert.doesNotMatch(approvalText, /·\s*Duyệt\s*\/\s*Từ chối/, 'approval group heading mixes the action labels into the title');
  // Attention: tab mặc định phải có việc nếu tổng > 0; KPI "chưa gán" không được đặt nhãn như bộ lọc.
  await page.goto(`${base}/hq/attention?project=${project.id}`); await page.waitForLoadState('networkidle');
  await ensureVi();
  const attention = await page.evaluate(() => {
    const selected = document.querySelector('[data-testid="attention-group-tab"][aria-selected="true"]');
    const totalText = document.querySelector('[data-testid="attention-kpi-total"] .value')?.textContent || '';
    return { group: selected?.dataset.group, total: Number((totalText.match(/\d+/) || [0])[0]), rows: document.querySelectorAll('[data-testid="attention-row"]').length };
  });
  if (attention.total > 0) assert.ok(attention.rows > 0, `attention opens on an empty tab (${attention.group}) while ${attention.total} items are overdue`);
  assert.notEqual((await page.locator('[data-testid="attention-kpi-unassigned"] .label').innerText()).trim(), 'Người phụ trách', 'unassigned KPI is labelled like a filter');
  // Issues: cột ngày không kèm giờ; không có "1/1".
  await page.goto(`${base}/hq/issues?project=${project.id}`); await page.waitForLoadState('networkidle');
  for (const text of await page.locator('[data-testid="incident-table"] tbody tr td:nth-child(8)').allInnerTexts()) {
    assert.doesNotMatch(text, /\d{1,2}:\d{2}/, `issue created column carries a clock: ${text}`);
  }
  assert.equal(await page.locator('.table-pagination').filter({ hasText: /1\/1/ }).count(), 0, 'single-page pagination is hidden on issues');
  assert.equal(errors.length, 0, errors.join('\n'));
  console.log(`PASS — operations routes, project context, recovery, AI sources, language switching, desktop/mobile; screenshots: ${output}`);
} finally { await browser.close(); }
