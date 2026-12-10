import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { scratch } from './support/scratch.mjs';

const s = await scratch({ prefix: 'settings_hub', port: 3494 });
const base = 'http://127.0.0.1:3494';
let browser;
const result = { status: 'FAIL', writesOnLoad: [], pages: [] };

try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  const response = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  });
  const session = await response.json();
  assert(session.token, 'scratch CEO login must succeed');

  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(({ token, user }) => {
    localStorage.setItem('pmo_token', token);
    localStorage.setItem('pmo_user', JSON.stringify(user));
    if (!localStorage.getItem('pmo_lang')) localStorage.setItem('pmo_lang', 'vi');
    window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
  }, { token: session.token, user: session.user });
  const page = await context.newPage();
  const pageErrors = [];
  const apiFailures = [];
  const writes = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  page.on('response', (res) => {
    if (res.url().includes('/api/') && res.status() >= 400) apiFailures.push(`${res.status()} ${res.url()}`);
  });
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'GET' || request.method() === 'HEAD') return route.continue();
    if (url.pathname === '/api/stream/ticket') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ticket":"test-only"}' });
    }
    writes.push(`${request.method()} ${url.pathname}`);
    return route.abort('blockedbyclient');
  });

  await page.goto(`${base}/hq/settings`, { waitUntil: 'domcontentloaded' });
  await page.waitForURL(/\/hq\/settings\/ai-models/);
  await page.getByTestId('settings-layout').waitFor();
  await page.locator('.settings-nav a').nth(8).waitFor();
  assert.equal(await page.locator('.settings-nav a').count(), 9, 'settings navigation has nine primary areas');
  assert.equal(await page.locator('h1:visible').count(), 1, 'settings pages show one primary title');

  const pages = [
    ['work-calendar', /Lịch làm việc|Work calendar/, /Work calendar/],
    ['productivity', /Định mức năng suất|Productivity norms/, /Productivity norms/],
    ['approval-rules', /Quy tắc phê duyệt|Approval rules/, /Approval rules/],
    ['users', /Người dùng & quyền|Users & permissions/, /Users & permissions/],
    ['catalogs', /Danh mục|Catalogs/, /Catalogs/],
    ['notifications', /Thông báo|Notifications/, /Notifications/],
    ['audit', /Nhật ký kiểm tra|Audit log/, /Audit log/],
    ['system', /Hệ thống|System/, /System/],
    ['system/security', /Bảo mật|Security/, /Security/],
    ['system/backups', /Sao lưu|Backups/, /Backups/],
    ['system/operations', /Vận hành|Operations/, /Operations/],
    ['system/privacy', /Kết nối & dữ liệu|Connections & data/, /Connections & data/],
  ];
  for (const [path, heading] of pages) {
    await page.goto(`${base}/hq/settings/${path}`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('settings-layout').waitFor();
    await page.getByRole('heading', { name: heading }).waitFor();
    assert.equal(await page.locator('h1:visible').count(), 1, `${path} has one visible page title`);
    result.pages.push(path);
  }

  for (const [oldPath, newPath] of [
    ['/hq/settings?section=health-config', '/hq/settings/work-calendar'],
    ['/hq/ai-config', '/hq/settings/ai-models'],
    ['/hq/health-config', '/hq/settings/work-calendar'],
    ['/hq/approval-chains', '/hq/settings/approval-rules'],
    ['/hq/master-data', '/hq/settings/catalogs'],
    ['/hq/master-data/edit?r=vendors', '/hq/settings/catalogs/edit?r=vendors'],
    ['/hq/notifications', '/hq/settings/notifications'],
    ['/hq/audit', '/hq/settings/audit'],
    ['/hq/ops', '/hq/settings/system/operations'],
    ['/hq/security', '/hq/settings/system/security'],
    ['/hq/data-security', '/hq/settings/system/privacy'],
    ['/hq/backups', '/hq/settings/system/backups'],
  ]) {
    await page.goto(`${base}${oldPath}`, { waitUntil: 'domcontentloaded' });
    const destination = new URL(newPath, base);
    await page.waitForFunction(({ pathname, search }) => location.pathname === pathname && location.search === search,
      { pathname: destination.pathname, search: destination.search });
  }

  await page.goto(`${base}/hq/settings/ai-models`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('ai-credential-form').waitFor();
  assert.equal(await page.getByTestId('ai-api-key').inputValue(), '', 'write-only key field starts blank');
  const visibleAiText = await page.locator('.settings-page-content').innerText();
  assert(!/OPENAI_API_KEY|ANTHROPIC_API_KEY|NVIDIA/i.test(visibleAiText), 'secret variable names and obsolete providers stay inside closed technical details');
  const english = await page.getByTestId('settings-layout').innerText();
  mkdirSync('artifacts/ui/v2-after/settings', { recursive: true });
  await page.screenshot({ path: 'artifacts/ui/v2-after/settings/settings-vi-1440x900.png', fullPage: true });
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  await page.getByRole('link', { name: /calendar & calculation/i }).waitFor();
  writes.length = 0;
  for (const [path, , englishHeading] of pages) {
    await page.goto(`${base}/hq/settings/${path}`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: englishHeading }).waitFor();
    assert.equal(await page.locator('h1:visible').count(), 1, `${path} keeps one title in English`);
  }
  await page.goto(`${base}/hq/settings/ai-models`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('ai-credential-form').waitFor();
  await page.screenshot({ path: 'artifacts/ui/v2-after/settings/settings-en-1440x900.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  let mobileOverflow = false;
  for (const [path, , englishHeading] of pages) {
    await page.goto(`${base}/hq/settings/${path}`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('heading', { name: englishHeading }).waitFor();
    mobileOverflow ||= await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false, `${path} does not overflow at 390px`);
  }
  await page.goto(`${base}/hq/settings/ai-models`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('ai-credential-form').waitFor();
  await page.screenshot({ path: 'artifacts/ui/v2-after/settings/settings-en-390x844.png', fullPage: true });
  await page.goto(`${base}/hq/settings/ai-models`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('ai-credential-form').waitFor();
  await page.getByRole('button', { name: 'VI', exact: true }).click();
  writes.length = 0;
  await page.getByRole('heading', { name: /Mô hình AI & khóa kết nối/ }).waitFor();
  await page.screenshot({ path: 'artifacts/ui/v2-after/settings/settings-vi-390x844.png', fullPage: true });
  // ── Danh mục không cắt cụt ở trần 500 của API ──────────────────────────
  // Route master-data trả tối đa 500 dòng mỗi lần + X-Total-Count. Màn hình
  // phải tải hết các trang; trước đây nó coi trang đầu là cả danh mục.
  const tenantId = (await s.db.query("SELECT tenant_id FROM users WHERE email='admin@hbg.com'")).rows[0].tenant_id;
  await s.db.query(
    `INSERT INTO vendors (tenant_id, code, name)
     SELECT $1, 'PG-V-' || g, 'Phân trang ' || g FROM generate_series(1, 510) g`,
    [tenantId],
  );
  const vendorsSecondPage = page.waitForResponse((r) => r.url().includes('/master-data/vendors') && r.url().includes('offset=500') && r.status() === 200);
  await page.goto(`${base}/hq/settings/catalogs?r=vendors`, { waitUntil: 'domcontentloaded' });
  await vendorsSecondPage;
  await page.getByTestId('table-pagination').waitFor();
  assert.match(await page.getByTestId('table-pagination-count').innerText(), /\/ 510 bản ghi/, 'catalog loads every server page, not just the first 500');

  assert(english.includes('AI'), 'settings page includes translated AI configuration content');
  assert.equal(writes.length, 0, `page loading must not write to the API: ${writes.join(', ')}`);
  assert.deepEqual(apiFailures, [], `settings routes load without API errors: ${apiFailures.join(' | ')}`);
  assert.deepEqual(pageErrors, [], `settings routes have no browser errors: ${pageErrors.join(' | ')}`);
  result.status = 'PASS';
  result.writesOnLoad = writes;
  result.apiFailures = apiFailures;
  result.pageErrors = pageErrors;
  result.mobileOverflow = mobileOverflow;
  console.log(JSON.stringify(result));
} finally {
  await browser?.close();
  await s.close();
  mkdirSync('artifacts/ui/step2', { recursive: true });
  const suffix = process.argv.includes('--red') ? 'red' : 'green';
  writeFileSync(`artifacts/ui/step2/settings-hub-${suffix}.json`, JSON.stringify(result, null, 2));
}
