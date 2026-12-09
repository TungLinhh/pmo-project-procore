import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { scratch } from './support/scratch.mjs';

// UI submittal v2: tạo → mở chi tiết → tạo bản sửa → ghi lượt duyệt.
// Chạy trên scratch DB có fixture tổng hợp; không đụng dữ liệu vận hành.
const s = await scratch({ prefix: 'submittals_ui', port: 3519, fixture: true });
const base = 'http://127.0.0.1:3519';
const result = { status: 'FAIL', pageErrors: [], apiFailures: [], writesOnLoad: [] };
// Chặn ghi trong lúc tải trang; sau đó mở để bài tự bấm nút mới kiểm được luồng.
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
    if (gate.allowWrites) return route.continue();
    result.writesOnLoad.push(`${request.method()} ${url.pathname}`);
    return route.abort('blockedbyclient');
  });

  await page.goto(`${base}/hq/submittals?project=${project.id}`);
  await page.getByTestId('submittal-new').waitFor();
  gate.allowWrites = true;
  await page.getByTestId('submittal-new').click();

  const code = `UI-SUB-${Date.now()}`;
  await page.getByTestId('submittal-code').fill(code);
  await page.getByTestId('submittal-title').fill('Hồ sơ kiểm thử giao diện');
  await page.getByTestId('submittal-levels').fill('1');
  await page.getByTestId('submittal-save').click();
  await page.getByTestId('submittals-table').waitFor();
  await page.getByText(code, { exact: true }).waitFor();
  assert.equal(await page.locator('[data-testid="submittal-row"]').count(), 1, 'new submittal appears in the list');

  // Mỗi dòng phải có control mở hồ sơ rõ ràng (không chỉ click ngầm vào <tr>),
  // cột cấp duyệt là tiến độ đã duyệt/tổng, và badge trạng thái có nền màu thật.
  const listRow = page.getByTestId('submittal-row').first();
  const openButton = listRow.getByTestId('submittal-open');
  assert.equal(await openButton.count(), 1, 'each row exposes an explicit open control');
  assert.match((await listRow.getByTestId('submittal-levels').innerText()).trim(), /^\d+\/\d+$/,
    'review level cell shows approved/total progress, not only the total');
  assert.equal(await page.getByTestId('submittals-table').locator('xpath=..').evaluate((el) => getComputedStyle(el).overflowX), 'auto',
    'wide table scrolls on narrow screens instead of clipping the action column');
  const statusBadge = listRow.locator('.badge').first();
  assert.notEqual(await statusBadge.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)',
    'status badge has a semantic background colour');
  await openButton.click();
  await page.getByTestId('submittal-detail').waitFor();
  await page.getByTestId('submittal-add-revision').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="submittal-detail"]')?.textContent.includes('Đã trình'));

  await page.getByTestId('submittal-add-review').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="submittal-detail"]')?.textContent.includes('Đã duyệt'));

  // Đóng chi tiết, danh sách phải phản ánh trạng thái mới.
  await page.getByTestId('submittal-detail').getByRole('button', { name: 'Đóng', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="submittal-detail"]'));
  await page.locator('[data-testid="submittals-table"]').getByText('Đã duyệt', { exact: true }).waitFor();
  assert.equal((await page.getByTestId('submittal-levels').first().innerText()).trim(), '1/1',
    'level progress counts the recorded review');
  // F2: danh sách phải nói ai đã trình bản sửa mới nhất, không bắt người dùng
  // mở từng hồ sơ. Một dòng = một ô (join 1-1, không nhân dòng).
  const submittedRow = page.getByTestId('submittal-row').first();
  assert.equal(await submittedRow.getByTestId('submittal-submitter').count(), 1,
    'each row has exactly one submitter cell');
  assert.equal((await submittedRow.getByTestId('submittal-submitter').innerText()).trim(), session.user.full_name,
    'submitter cell names the user who submitted the latest revision');

  const row = await s.db.query('SELECT id, status, current_revision_no FROM submittals WHERE code=$1', [code]);
  assert.equal(row.rows[0]?.status, 'APPROVED', 'database status is APPROVED');
  assert.equal(row.rows[0]?.current_revision_no, 1, 'database revision is 1');
  const rowId = row.rows[0].id;

  // Vai chỉ ĐỌC hồ sơ IFC không được thấy nút chuyển trạng thái: server đòi
  // `shop.write`, nên nút chỉ mời người dùng bấm rồi ăn 403. PMO đọc được
  // (assigned) nhưng không ghi.
  await fetch(`${base}/api/submittals/${rowId}/transition`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ to_status: 'IFC' }),
  });
  const pmoEmail = `pmo-ui-${Date.now()}@hbg.com`;
  const bcrypt = (await import('bcryptjs')).default;
  const pmo = (await s.db.query(
    "INSERT INTO users (tenant_id, email, name, role, password_hash) VALUES ($1,$2,'PMO UI','pmo',$3) RETURNING id",
    [session.user.tenant_id, pmoEmail, await bcrypt.hash('pmo-ui-test-1', 10)],
  )).rows[0];
  await s.db.query('INSERT INTO project_members (project_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [project.id, pmo.id]);
  const pmoSession = await (await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: pmoEmail, password: 'pmo-ui-test-1' }),
  })).json();
  assert(pmoSession.token, 'PMO login succeeds');
  const pmoContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await pmoContext.addInitScript(({ token, user }) => {
    localStorage.setItem('pmo_token', token);
    localStorage.setItem('pmo_user', JSON.stringify(user));
    localStorage.setItem('pmo_lang', 'vi');
    window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
  }, { token: pmoSession.token, user: pmoSession.user });
  const pmoPage = await pmoContext.newPage();
  await pmoPage.goto(`${base}/hq/submittals?project=${project.id}`);
  await pmoPage.locator('[data-testid="submittal-row"]').first().click();
  await pmoPage.getByTestId('submittal-detail').waitFor();
  assert(
    (await pmoPage.getByTestId('submittal-detail').textContent()).includes('IFC'),
    'PMO sees the IFC submittal',
  );
  assert.equal(await pmoPage.getByRole('button', { name: 'Ghi as-built', exact: true }).count(), 0,
    'read-only role is not offered the as-built transition');
  assert.equal(await pmoPage.getByRole('button', { name: 'Huỷ hồ sơ', exact: true }).count(), 0,
    'read-only role is not offered the void transition');
  await pmoContext.close();
  await s.db.query('DELETE FROM project_members WHERE user_id = $1', [pmo.id]);
  await s.db.query('DELETE FROM users WHERE id = $1', [pmo.id]);

  // Mobile: bảng rộng hơn khung nhưng card cuộn ngang được, nên cột thao tác
  // vẫn tới được thay vì bị cắt mất.
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileAction = page.getByTestId('submittal-open').first();
  await mobileAction.scrollIntoViewIfNeeded();
  const actionBox = await mobileAction.boundingBox();
  assert.ok(actionBox && actionBox.x >= 0 && actionBox.x + actionBox.width <= 390,
    `row action is reachable on mobile by scrolling the table (got ${JSON.stringify(actionBox)})`);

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
  writeFileSync('artifacts/ui/step1/submittals-ui.json', JSON.stringify(result, null, 2));
}
