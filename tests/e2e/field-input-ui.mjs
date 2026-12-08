import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { scratch } from './support/scratch.mjs';

// UI nhập liệu hiện trường (Pha 6): màn báo cáo ngày ở 390px, bốn bước, tự lưu
// nháp, và khoá sửa sau khi duyệt. Không có ô "% tự khai" — khối lượng gắn BOQ.
const s = await scratch({ prefix: 'field_ui', port: 3520, fixture: true });
const base = 'http://127.0.0.1:3520';
const result = { status: 'FAIL', pageErrors: [], apiFailures: [], writesOnLoad: [] };
const gate = { allowWrites: false };
let browser;

try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  const session = await (await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  })).json();
  assert(session.token, 'scratch admin login succeeds');
  const project = (await s.db.query("SELECT id FROM projects WHERE code='TEST-PROJECT'")).rows[0];
  assert(project?.id, 'fixture project exists');

  // BOQ tổng hợp dựng bằng API trước khi mở trình duyệt (fixture không có BOQ v2).
  const boqCode = `FU-${Date.now()}`;
  const boqRes = await fetch(`${base}/api/projects/${project.id}/construction/boq-items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ code: boqCode, description_vi: 'Bê tông móng', unit: 'm3', contract_qty: 100, unit_rate: 50 }),
  });
  assert.equal(boqRes.status, 201, `seed BOQ: ${boqRes.status}`);
  const boq = await boqRes.json();

  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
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
    if (gate.allowWrites) return route.continue();
    result.writesOnLoad.push(`${request.method()} ${url.pathname}`);
    return route.abort('blockedbyclient');
  });

  await page.goto(`${base}/field/daily-report?project=${project.id}`);
  await page.getByTestId('daily-create').waitFor();
  gate.allowWrites = true;

  // Bước 1: tạo báo cáo hôm nay.
  await page.getByTestId('daily-create').click();
  await page.getByTestId('field-step-work').waitFor();

  // Không tràn ngang ở 390px (màn hiện trường dùng ngoài nắng).
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `form does not overflow 390px (overflow=${overflow})`);

  // Bước 3: hai dòng khối lượng gắn BOQ.
  const addWork = async (qty) => {
    await page.getByTestId('daily-work-boq').selectOption(String(boq.id));
    await page.getByTestId('daily-work-qty').fill(String(qty));
    await page.getByTestId('daily-work-add').click();
  };
  await addWork(40);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="daily-work-row"]').length === 1);
  await addWork(60);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="daily-work-row"]').length === 2);

  // Bước 4: vật tư + an toàn.
  await page.getByTestId('daily-mat-name').fill('Xi măng PCB40');
  await page.getByTestId('daily-mat-unit').fill('bao');
  await page.getByTestId('daily-mat-qty').fill('20');
  await page.getByTestId('daily-mat-add').click();
  await page.getByTestId('daily-material-list').waitFor();

  await page.getByTestId('daily-safety-category').fill('PPE');
  await page.getByTestId('daily-safety-desc').fill('Nhắc công nhân đội mũ bảo hộ');
  await page.getByTestId('daily-safety-add').click();
  await page.getByTestId('daily-safety-list').waitFor();

  // Tự lưu nháp phần đầu báo cáo.
  await page.getByTestId('daily-weather').fill('Nắng sáng');
  await page.getByTestId('daily-save-state').waitFor();
  const savedText = await page.getByTestId('daily-save-state').textContent();
  assert.ok(savedText.includes('Đã lưu'), `draft auto-save reports saved (got "${savedText}")`);

  // Gõ ghi chú rồi bấm Trình NGAY (không chờ debounce): phải flush trước khi
  // đổi trạng thái, nếu không chữ vừa gõ mất và PATCH chạy sau submit → 409.
  const flushNote = `ghi chú ngay trước submit ${Date.now()}`;
  await page.getByTestId('daily-note-edit').fill(flushNote);
  await page.getByTestId('daily-submit').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="daily-status"]')?.textContent.includes('Đã trình'));
  await page.getByTestId('daily-approve').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="daily-status"]')?.textContent.includes('Đã duyệt'));
  await page.getByTestId('daily-locked').waitFor();
  assert.equal(await page.getByTestId('daily-submit').count(), 0, 'submit button gone after approval');

  // Tạo báo cáo trùng ngày không được nuốt weather/note vừa nhập mà không báo:
  // phải cảnh báo và mở báo cáo cũ, dữ liệu cũ giữ nguyên.
  await page.getByTestId('daily-new-report').click();
  await page.getByTestId('daily-note').waitFor();
  await page.getByLabel('Thời tiết (sáng/chiều)').fill('Mưa thử');
  await page.getByTestId('daily-note').fill('ghi chú không được ghi đè');
  await page.getByTestId('daily-create').click();
  await page.locator('.toast-error .toast-msg').filter({ hasText: 'đã tồn tại' }).waitFor();
  await page.getByTestId('daily-locked').waitFor();

  // Số liệu thật trong DB: khối lượng đã VERIFIED, báo cáo APPROVED.
  const status = (await s.db.query(
    'SELECT status, submitted_by, approved_by FROM daily_reports WHERE project_id = $1 ORDER BY id DESC LIMIT 1', [project.id],
  )).rows[0];
  assert.equal(status?.status, 'APPROVED', 'report approved in database');
  assert(status?.submitted_by && status?.approved_by, 'submitter and approver recorded');
  const header = (await s.db.query(
    'SELECT weather_am, notes FROM daily_reports WHERE project_id = $1 ORDER BY id DESC LIMIT 1', [project.id],
  )).rows[0];
  assert.equal(header?.notes, flushNote, 'note typed right before submit was flushed first');
  assert.equal(header?.weather_am, 'Nắng sáng', 'existing header data is not overwritten by the duplicate create');
  const items = (await s.db.query(
    `SELECT w.quantity, w.progress_entry_id, p.status
       FROM daily_work_items w JOIN progress_entries p ON p.id = w.progress_entry_id
      WHERE w.daily_report_id = (SELECT id FROM daily_reports WHERE project_id = $1 ORDER BY id DESC LIMIT 1)
      ORDER BY w.id`, [project.id],
  )).rows;
  assert.equal(items.length, 2, 'two linked work items');
  assert(items.every((r) => r.status === 'VERIFIED'), `all linked entries VERIFIED: ${items.map((r) => r.status).join(',')}`);
  assert.equal(items.reduce((sum, r) => sum + Number(r.quantity), 0), 100, 'quantities saved');

  assert.deepEqual(result.apiFailures, [], `no API failures: ${result.apiFailures.join(' | ')}`);
  assert.deepEqual(result.pageErrors, [], `no browser errors: ${result.pageErrors.join(' | ')}`);
  assert.deepEqual(result.writesOnLoad, [], `page load performs no business writes: ${result.writesOnLoad.join(' | ')}`);
  result.status = 'PASS';
  console.log(JSON.stringify(result));
} catch (error) {
  result.failure = error.message;
  console.log(JSON.stringify(result));
  throw error;
} finally {
  await browser?.close();
  await s.close();
  mkdirSync('artifacts/ui/step1', { recursive: true });
  writeFileSync('artifacts/ui/step1/field-input-ui.json', JSON.stringify(result, null, 2));
}
