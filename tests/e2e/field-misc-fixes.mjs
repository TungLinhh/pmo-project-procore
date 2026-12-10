// UI hồi quy hiện trường + Ops:
//   * FieldHome hiện TÊN người lập, không phải id số;
//   * FieldIssue đổi sang "chưa lưu" khi sửa nội dung sau lần lưu;
//   * FieldReview hiện ghi chú của báo cáo (`notes`, không phải `note`);
//   * chọn ảnh khi CHƯA có dự án: báo lỗi rõ, không mở hộp chọn file;
//   * blob URL của ảnh được thu hồi khi đổi ảnh / rời màn;
//   * Ops đọc quyền của phiên đang đăng nhập, không cần F5.
//
// Chạy dưới harness (dựng DB + build frontend + server):
//   node scripts/with-test-db.mjs --task T77 --ui -- node tests/e2e/field-misc-fixes.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { scratch } from './support/scratch.mjs';

const s = await scratch({ prefix: 'field_misc', port: 3530, fixture: true });
let browser;

const authHeaders = (token) => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` });

try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  const base = s.base;

  const session = await (await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  })).json();
  assert(session.token && session.user?.id, 'scratch admin login succeeds');
  const projectId = (await s.db.query("SELECT id FROM projects WHERE code = 'TEST-PROJECT'")).rows[0]?.id;
  assert(projectId, 'fixture project exists');

  // Báo cáo ngày có ghi chú: FieldReview phải đọc `notes` (API trả `notes`,
  // không phải `note`), và FieldHome phải hiện tên người lập của nó.
  const noteText = `GHI-CHU-REVIEW-${Date.now()}`;
  const createdRes = await fetch(`${base}/api/projects/${projectId}/daily-reports`, {
    method: 'POST', headers: authHeaders(session.token), body: JSON.stringify({ notes: noteText }),
  });
  assert(createdRes.ok, `seed daily report: ${createdRes.status}`);
  const report = await createdRes.json();
  assert.equal(Number(report.prepared_by), Number(session.user.id), 'report records its creator');

  // Ảnh thật cho báo cáo (blob URL chỉ sinh ra khi tải được ảnh).
  const photo = new FormData();
  photo.append('photos', new Blob(['Synthetic field photo'], { type: 'image/png' }), 'hien-truong.png');
  const photoRes = await fetch(`${base}/api/daily-reports/${report.id}/photos`, {
    method: 'POST', headers: { Authorization: `Bearer ${session.token}` }, body: photo,
  });
  assert.equal(photoRes.status, 200, `seed daily photo: ${photoRes.status}`);

  browser = await chromium.launch();

  // ── Phiên admin trên một dự án ─────────────────────────────────────────
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(({ token, user }) => {
    localStorage.setItem('pmo_token', token);
    localStorage.setItem('pmo_user', JSON.stringify(user));
    localStorage.setItem('pmo_lang', 'vi');
    window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
    // Theo dõi vòng đời blob URL: mọi URL tạo ra phải được thu hồi.
    window.__blobUrls = { created: [], revoked: [] };
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (value) => { const url = create(value); window.__blobUrls.created.push(url); return url; };
    URL.revokeObjectURL = (url) => { window.__blobUrls.revoked.push(url); return revoke(url); };
  }, { token: session.token, user: session.user });
  const page = await context.newPage();

  // FieldHome: cột người lập là tên, không phải id.
  await page.goto(`${base}/field/home?project=${projectId}`);
  await page.locator('.field-list li').first().waitFor();
  const homeMeta = (await page.locator('.field-list .meta').first().textContent()).trim();
  assert.ok(homeMeta.includes(session.user.full_name),
    `FieldHome shows the creator name "${session.user.full_name}" (got "${homeMeta}")`);
  assert.ok(!homeMeta.startsWith(`${session.user.id} ·`),
    `FieldHome creator slot is not the numeric user id (got "${homeMeta}")`);

  // FieldReview: ghi chú đã nhập hiện đúng (dữ liệu là `notes`).
  await page.goto(`${base}/field/review/${report.id}`);
  // Chờ báo cáo nạp xong (khối thống kê chỉ có ở trạng thái đã có dữ liệu).
  await page.locator('.field-stat').first().waitFor();
  const notes = page.getByTestId('field-review-notes');
  assert.equal(await notes.count(), 1, 'FieldReview renders a notes paragraph');
  assert.equal((await notes.textContent()).trim(), noteText, 'FieldReview shows the report notes');

  // FieldIssue: sửa nội dung sau khi lưu ⇒ nhãn "đã lưu" biến mất, hiện "chưa lưu".
  await page.goto(`${base}/field/issue?project=${projectId}`);
  await page.getByTestId('field-issue-title').fill('Sự cố kiểm thử nhãn lưu');
  await page.getByTestId('field-issue-save').click();
  await page.getByTestId('field-issue-saved').waitFor();
  await page.getByTestId('field-issue-body').fill('Mô tả sửa sau khi đã lưu');
  assert.equal(await page.getByTestId('field-issue-unsaved').count(), 1,
    'FieldIssue shows the "not saved" label after editing a saved issue');
  assert.equal(await page.getByTestId('field-issue-saved').count(), 0,
    'FieldIssue no longer claims the issue is saved after it was edited');

  // Blob URL: đổi ảnh (tải ảnh mới) và rời màn đều phải thu hồi URL cũ.
  await page.goto(`${base}/field/home?project=${projectId}`);
  await page.getByTestId('field-task-daily').click();
  await page.getByTestId('daily-form').waitFor();
  await page.locator('.photo-gallery img').first().waitFor();
  const firstBatch = await page.evaluate(() => [...window.__blobUrls.created]);
  assert.ok(firstBatch.length >= 1, 'loading the photo created a blob URL');

  // Hai tab cùng sửa: API PATCH chưa có version/If-Match, nên tab này phải
  // CẢNH BÁO khi `updated_at` đã đổi thay vì ghi đè bản mới hơn.
  await page.getByTestId('daily-note-edit').fill('ghi chú của tab này');
  const otherTab = await fetch(`${base}/api/daily-reports/${report.id}`, {
    method: 'PATCH', headers: authHeaders(session.token), body: JSON.stringify({ notes: 'bản của tab khác' }),
  });
  assert(otherTab.ok, `second tab saves: ${otherTab.status}`);
  await page.getByTestId('daily-stale-banner').waitFor({ timeout: 15000 });
  await page.getByTestId('daily-photo-input').setInputFiles({
    name: 'them.png', mimeType: 'image/png', buffer: Buffer.from('Second synthetic field photo'),
  });
  await page.waitForFunction((old) => window.__blobUrls.created.length > old.length
    && old.every((url) => window.__blobUrls.revoked.includes(url)), firstBatch);
  await page.goBack();
  await page.waitForFunction(() => window.__blobUrls.created.length > 0
    && window.__blobUrls.created.every((url) => window.__blobUrls.revoked.includes(url)));

  // ── Chưa có dự án: nút chọn ảnh không được mở hộp chọn file ─────────────
  const noProject = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await noProject.addInitScript(({ token, user }) => {
    localStorage.setItem('pmo_token', token);
    localStorage.setItem('pmo_user', JSON.stringify(user));
    localStorage.setItem('pmo_lang', 'vi');
    window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
    // Đếm lượt click thật vào input file: mở được picker nghĩa là có click.
    window.__fileClicks = 0;
    document.addEventListener('click', (event) => {
      const el = event.target;
      if (el && el.tagName === 'INPUT' && el.type === 'file') window.__fileClicks += 1;
    }, true);
  }, { token: session.token, user: session.user });
  const noProjectPage = await noProject.newPage();
  // Danh sách dự án rỗng ⇒ shell không có dự án mặc định để chọn.
  await noProjectPage.route('**/api/projects', (route) => route.fulfill({
    status: 200, contentType: 'application/json', body: '[]',
  }));
  await noProjectPage.goto(`${base}/field/issue`);
  const picker = noProjectPage.getByTestId('field-photo-pick');
  assert.equal(await picker.count(), 1, 'photo picker is rendered without a project');
  await picker.click();
  await noProjectPage.getByTestId('field-photo-no-project').waitFor();
  assert.equal(await noProjectPage.evaluate(() => window.__fileClicks), 0,
    'clicking the photo picker without a project does not open the file chooser');

  // ── Ops: quyền đọc từ phiên đang đăng nhập, không cần F5 ───────────────
  // App nạp ở /login (chưa có user) rồi đăng nhập trong CÙNG document: module
  // Ops không được đóng băng quyền lúc import.
  const loginContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const loginPage = await loginContext.newPage();
  await loginPage.goto(`${base}/login`);
  await loginPage.locator('input[type="email"]').fill('admin@hbg.com');
  await loginPage.locator('input[autocomplete="current-password"]').fill('admin123');
  await loginPage.locator('button[type="submit"]').first().click();
  await loginPage.waitForURL(/\/hq(\/|\?|$)/);
  await loginPage.locator('[data-workspace-id="settings"]').click();
  await loginPage.locator('.settings-subnav a[href*="system/operations"]').click();
  await loginPage.getByTestId('ops-run-job').first().waitFor();
  assert.equal(await loginPage.getByTestId('ops-run-job').count(), 5,
    'Ops shows all five "run now" buttons for an admin right after login (no F5)');

  console.log('PASS field-misc-fixes');
} finally {
  await browser?.close();
  await s.close();
}
