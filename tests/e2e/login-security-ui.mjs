// UI regression cho các lỗi bảo mật/tiện dụng ở màn đăng nhập, banner DB và picker:
//   1. nút mở/ẩn mật khẩu (giữ giá trị + vị trí con trỏ, dùng được bằng bàn phím),
//   2. banner "Cần cập nhật cơ sở dữ liệu" tự kiểm lại khi tab được focus,
//   2b. ProjectPicker có lựa chọn "Tất cả dự án" cho giá trị rỗng,
//   3. huỷ đổi mật khẩu bắt buộc phải thu hồi phiên, không để token nửa vời.
//
// Chạy dưới harness (cần BASE_URL + DATABASE_URL cho user tạm):
//   node scripts/with-test-db.mjs --task T62 --ui -- node tests/e2e/login-security-ui.mjs
import '../tools/require-test-target.mjs';
import assert from 'node:assert/strict';
import { chromium, request } from 'playwright';
import pg from 'pg';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';

const base = process.env.BASE_URL;
assert.ok(base, 'BASE_URL bắt buộc — chạy dưới scripts/with-test-db.mjs');
assert.ok(process.env.DATABASE_URL, 'DATABASE_URL bắt buộc để tạo user must_change_password tạm');

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const api = await request.newContext({ baseURL: base });
const stamp = `${process.pid}-${Date.now()}`;
const mustEmail = `must-change-${stamp}@test.local`;
// Dọn cả khi tiến trình chết vì SIGPIPE/exit giữa chừng, không chỉ qua finally.
cleanupRowsOnExit([
  ['auth_refresh_tokens', `user_id IN (SELECT id FROM users WHERE email LIKE 'must-change-${stamp}@%')`],
  ['users', `email LIKE 'must-change-${stamp}@%'`],
], { label: 'login-security-ui' });
let mustUserId = null;
let browser;
let passed = 0;

try {
  const adminResponse = await api.post('/api/auth/login', { data: { email: 'admin@hbg.com', password: 'admin123' } });
  assert.equal(adminResponse.status(), 200, `đăng nhập admin (${adminResponse.status()})`);
  const admin = await adminResponse.json();

  // User riêng cho lượt này: không đụng pm@hbg.com hay admin2-<nonce> mà bài khác
  // đang dùng, và dọn ở finally. Mật khẩu sao từ admin (admin123) để không phải
  // sinh hash ở phía test.
  mustUserId = Number((await db.query(
    `INSERT INTO users (tenant_id, email, name, role, password_hash, must_change_password)
     SELECT tenant_id, $1, 'Must change probe', 'site', password_hash, true FROM users WHERE id = $2
     RETURNING id`,
    [mustEmail, admin.user.id],
  )).rows[0].id);

  browser = await chromium.launch();

  // ── 1. Mở/ẩn mật khẩu ở /login ──────────────────────────────────────────
  {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${base}/login`);
    const input = page.locator('.login-card input[autocomplete="current-password"]').first();
    const toggle = page.getByTestId('password-visibility-toggle');
    await input.fill('MatKhau123!');
    assert.equal(await input.getAttribute('type'), 'password', 'ô mật khẩu bắt đầu ở type=password');
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false', 'aria-pressed=false khi đang ẩn');
    assert.ok((await toggle.getAttribute('aria-label') || '').length > 0, 'nút có aria-label đã dịch');

    await toggle.click();
    assert.equal(await input.getAttribute('type'), 'text', 'bấm nút ⇒ hiện mật khẩu');
    assert.equal(await input.inputValue(), 'MatKhau123!', 'giá trị đang gõ còn nguyên');
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true', 'aria-pressed=true khi đang hiện');

    // Đặt con trỏ giữa chuỗi rồi ẩn lại: vị trí phải được giữ, không nhảy về cuối.
    await input.evaluate((el) => el.setSelectionRange(3, 3));
    await toggle.click();
    assert.equal(await input.getAttribute('type'), 'password', 'bấm lại ⇒ ẩn mật khẩu');
    assert.equal(await input.inputValue(), 'MatKhau123!', 'giá trị không đổi khi ẩn lại');
    // Việc đặt lại vùng chọn chạy sau lượt xử lý sự kiện của trình duyệt.
    await page.waitForFunction(() => document.querySelector('.login-card input[autocomplete="current-password"]')?.selectionStart === 3);
    assert.equal(await input.evaluate((el) => el.selectionStart), 3, 'vị trí con trỏ được giữ');

    // Bàn phím: Tab tới nút rồi Enter/Space, và form không bị submit.
    await toggle.focus();
    await page.keyboard.press('Enter');
    assert.equal(await input.getAttribute('type'), 'text', 'Enter mở được mật khẩu');
    await toggle.focus();
    await page.keyboard.press('Space');
    assert.equal(await input.getAttribute('type'), 'password', 'Space ẩn được mật khẩu');
    assert.equal(new URL(page.url()).pathname, '/login', 'nút không submit form');
    passed += 1;
    await context.close();
  }

  // ── 2. Banner DB tự kiểm lại khi tab được focus ─────────────────────────
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(({ token, user, refresh }) => {
      localStorage.setItem('pmo_token', token);
      localStorage.setItem('pmo_user', JSON.stringify(user));
      if (refresh) localStorage.setItem('pmo_refresh', refresh);
      if (!localStorage.getItem('pmo_lang')) localStorage.setItem('pmo_lang', 'vi');
      window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
    }, { token: admin.token, user: admin.user, refresh: admin.refresh_token });
    // Chỉ chặn đúng /api/ready; mọi API khác vẫn đi tới server thật.
    await context.addInitScript(() => {
      window.__readyMode = 'migration_pending';
      const realFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url;
        const url = raw ? new URL(raw, location.origin) : null;
        if (url && url.pathname === '/api/ready') {
          const ok = window.__readyMode === 'ok';
          const body = ok
            ? { status: 'ok', db: { ok: true, latency_ms: 2 }, timestamp: new Date().toISOString() }
            : {
              status: 'migration_pending', code: 'DATABASE_MIGRATIONS_PENDING',
              db: { ok: true, latency_ms: 2 },
              migrations: { pending: ['9999zz_probe_pending.sql'], drift: [], applied: [] },
              timestamp: new Date().toISOString(),
            };
          return Promise.resolve(new Response(JSON.stringify(body), {
            status: ok ? 200 : 503, headers: { 'Content-Type': 'application/json' },
          }));
        }
        return realFetch(input, init);
      };
    });
    const page = await context.newPage();
    await page.goto(`${base}/hq`, { waitUntil: 'domcontentloaded' });
    const banner = page.getByTestId('db-migration-notice');
    await banner.waitFor();
    await page.getByTestId('db-last-checked').waitFor();
    // Đổi câu trả lời giả lập rồi dispatch focus: tab đã mở phải kiểm lại,
    // không cần bấm "Thử lại" hay F5.
    await page.evaluate(() => {
      window.__readyMode = 'ok';
      window.dispatchEvent(new Event('focus'));
    });
    await banner.waitFor({ state: 'detached' });
    passed += 1;

    // ── 2b. ProjectPicker có "Tất cả dự án" và chọn được giá trị rỗng ─────
    await page.goto(`${base}/hq/assistant`, { waitUntil: 'domcontentloaded' });
    const picker = page.locator('.workspace-project [role="combobox"]');
    await picker.waitFor();
    assert.equal(await picker.inputValue(), 'Tất cả dự án', 'giá trị rỗng hiện nhãn Tất cả dự án');
    await picker.click();
    const allOption = page.locator('.project-picker-dropdown [role="option"]').first();
    assert.equal(await allOption.getAttribute('aria-selected'), 'true', 'lựa chọn tất cả đang được chọn');
    await allOption.click();
    assert.equal(await picker.inputValue(), 'Tất cả dự án', 'chọn lại Tất cả dự án giữ nguyên nhãn');
    passed += 1;
    await context.close();
  }

  // ── 3. Huỷ đổi mật khẩu bắt buộc ⇒ thu hồi phiên ────────────────────────
  {
    const context = await browser.newContext();
    const page = await context.newPage();
    const logoutCalls = [];
    page.on('request', (req) => {
      if (new URL(req.url()).pathname === '/api/auth/logout') logoutCalls.push(req.method());
    });
    await page.goto(`${base}/login`);
    await page.locator('.login-card input[type="email"]').fill(mustEmail);
    await page.locator('.login-card input[autocomplete="current-password"]').fill('admin123');
    await page.locator('.login-card button[type="submit"]').first().click();
    await page.getByTestId('password-visibility-toggle-new').waitFor();
    assert.ok(await page.evaluate(() => !!localStorage.getItem('pmo_token')),
      'phiên tạm được lưu trước khi đổi mật khẩu');
    await page.getByTestId('cancel-forced-change').click();
    await page.waitForFunction(() => localStorage.getItem('pmo_token') === null);
    assert.equal(await page.evaluate(() => localStorage.getItem('pmo_refresh')), null, 'refresh token cũng bị xoá');
    assert.deepEqual(logoutCalls, ['POST'], `POST /api/auth/logout được gọi đúng một lần (got ${logoutCalls.length})`);
    passed += 1;
    await context.close();
  }

  console.log(`PASS login-security-ui: ${passed}/4 kịch bản`);
} finally {
  await browser?.close();
  if (mustUserId != null) {
    try {
      await db.query('DELETE FROM auth_refresh_tokens WHERE user_id = $1', [mustUserId]);
      await db.query('DELETE FROM users WHERE id = $1', [mustUserId]);
    } catch (e) {
      console.error(`[login-security-ui] dọn user tạm thất bại: ${e.message}`);
    }
  }
  await db.end();
  await api.dispose();
}
