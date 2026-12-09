import '../tools/require-test-target.mjs';
// URL không tồn tại không được đẩy người đang đăng nhập về màn đăng nhập.
//
// Vì sao có bài này: tuyến `*` cũ `<Navigate to="/login" />`. Bookmark cũ
// (`/hq/control`, màn đã bị gộp vào `/hq`) hoặc một chữ gõ sai đưa người dùng
// CÓ phiên hợp lệ về form đăng nhập — họ tưởng mình bị đăng xuất, đăng nhập
// lại và tạo phiên mới, trong khi không có gì hỏng. Khẳng định ở đây bám URL
// cuối, sự tồn tại của khối `data-testid="not-found"` và việc shell vẫn còn
// (tức là chưa bị đăng xuất), không bám nhãn i18n.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const login = await (await context.request.post(`${base}/api/auth/login`, {
    data: { email: 'admin@hbg.com', password: 'admin123' },
  })).json();
  assert.ok(login.token, 'admin login phải trả token');
  await context.addInitScript((j) => {
    localStorage.setItem('pmo_token', j.token);
    localStorage.setItem('pmo_user', JSON.stringify(j.user));
    if (j.refresh_token) localStorage.setItem('pmo_refresh', j.refresh_token);
    localStorage.setItem('pmo_lang', 'vi');
  }, login);

  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  const unknown = async (path) => {
    await page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded' });
    try {
      await page.waitForSelector('[data-testid="not-found"]', { timeout: 15000 });
    } catch (e) {
      const diag = await page.evaluate(() => ({
        pathname: location.pathname,
        text: (document.body.innerText || '').slice(0, 300),
        hasForm: !!document.querySelector('form'),
      }));
      console.error('DIAG', path, JSON.stringify(diag));
      throw e;
    }
    const state = await page.evaluate(() => ({
      pathname: location.pathname,
      hasToken: !!localStorage.getItem('pmo_token'),
      hasNotFound: !!document.querySelector('[data-testid="not-found"]'),
      hasShellMenu: !!document.querySelector('.shell-menu'),
      shownPath: document.querySelector('[data-testid="not-found-path"]')?.textContent?.trim() || null,
    }));
    assert.equal(state.pathname, path, `${path}: URL phải giữ nguyên, không chuyển hướng`);
    assert.equal(state.hasNotFound, true, `${path}: phải hiện trang không tìm thấy`);
    assert.equal(state.shownPath, path, `${path}: trang 404 phải in đúng đường dẫn người dùng gõ`);
    assert.equal(state.hasToken, true, `${path}: phiên đăng nhập không được bị xoá`);
    assert.equal(state.hasShellMenu, true, `${path}: phải render trong shell HQ (còn menu), không phải màn đăng nhập`);
    return state;
  };

  // Bookmark chết thật trong repo: màn điều khiển nay là `/hq`.
  await unknown('/hq/control');
  await unknown('/hq/khong-ton-tai');

  // Nút quay về phải dẫn tới bảng điều khiển thật.
  await page.click('[data-testid="not-found-home"]');
  await page.waitForFunction(() => location.pathname === '/hq', null, { timeout: 10000 });

  // `/hq/settings/<mục lạ>` cố ý rơi về mục đầu tiên (Settings tự điều hướng),
  // nên chỉ kiểm nó KHÔNG đẩy người dùng về màn đăng nhập.
  await page.goto(`${base}/hq/settings/khong-co-muc-nay`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => location.pathname.startsWith('/hq/settings/'), null, { timeout: 15000 });
  assert.equal(await page.evaluate(() => !!localStorage.getItem('pmo_token')), true, 'settings: phiên vẫn còn');

  // Người đã có phiên vào `/` không phải thấy form đăng nhập.
  await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => location.pathname === '/hq', null, { timeout: 10000 });
  assert.equal(await page.evaluate(() => !!document.querySelector('[data-testid="not-found"]')), false, '/: không phải trang 404');

  // Đường dẫn lạ ở cấp gốc cũng không được ném về /login; trang 404 đứng riêng
  // (không shell) nhưng vẫn nêu đúng đường dẫn.
  await page.goto(`${base}/khong-ton-tai`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="not-found"]', { timeout: 15000 });
  assert.equal(await page.evaluate(() => location.pathname), '/khong-ton-tai', 'URL gốc lạ phải giữ nguyên');

  assert.deepEqual(pageErrors, [], `không được có lỗi runtime: ${pageErrors.join('; ')}`);
  console.log('route-fallback-ui: PASS');
} finally {
  await browser.close();
}
