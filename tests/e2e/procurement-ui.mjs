import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { scratch } from './support/scratch.mjs';

// UI mua hàng & kho: yêu cầu → duyệt → đơn hàng → phát hành → nhận → ghi sổ → tồn kho.
// Scratch DB có fixture tổng hợp; không đụng dữ liệu vận hành.
const s = await scratch({ prefix: 'proc_ui', port: 3519, fixture: true });
const base = 'http://127.0.0.1:3519';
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
  const tenant = (await s.db.query("SELECT tenant_id FROM users WHERE email='admin@hbg.com'")).rows[0].tenant_id;
  await s.db.query(
    "INSERT INTO vendors (tenant_id, code, name, status) VALUES ($1, $2, $3, 'ACTIVE')",
    [tenant, `V-UI-${Date.now()}`, 'NCC giao diện'],
  );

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

  await page.goto(`${base}/hq/procurement?project=${project.id}`);
  await page.getByTestId('procurement-summary').waitFor();
  gate.allowWrites = true;

  // KPI là dải thẻ ngang, mỗi thẻ có giá trị; tiền phải có đơn vị; câu lead-time
  // không được nhét vào một ô KPI.
  const kpiStrip = page.getByTestId('proc-kpi-strip');
  const kpiCards = kpiStrip.locator('.kpi-card');
  assert.ok(await kpiCards.count() >= 4, `KPI strip has at least 4 cards (got ${await kpiCards.count()})`);
  const kpiValues = (await kpiStrip.locator('.value').allInnerTexts()).map((value) => value.trim());
  assert.equal(kpiValues.length, await kpiCards.count(), 'every KPI card renders a value');
  assert.ok(kpiValues.every(Boolean), 'no KPI value is empty');
  const kpiTops = await kpiCards.evaluateAll((cards) => cards.slice(0, 2).map((card) => Math.round(card.getBoundingClientRect().top)));
  assert.equal(kpiTops[0], kpiTops[1], 'KPI cards sit on one row, not a vertical list');
  assert.match((await page.getByTestId('proc-po-value').innerText()).trim(), /[₫$]|VND/,
    'money KPI carries a currency unit');
  assert.equal(await page.getByTestId('proc-lead-time').evaluate((el) => !!el.closest('.kpi-card')), false,
    'lead-time sentence is not crammed into a KPI cell');

  // ── Kho ─────────────────────────────────────────────────────────────────
  const whCode = `UI-WH-${Date.now()}`;
  await page.getByTestId('proc-new-warehouse').click();
  await page.getByTestId('proc-warehouse-code').fill(whCode);
  await page.getByTestId('proc-warehouse-name').fill('Kho giao diện');
  await page.getByTestId('proc-warehouse-save').click();
  await page.getByTestId('proc-warehouse-code').waitFor({ state: 'detached' });

  // ── Yêu cầu vật tư ───────────────────────────────────────────────────────
  const mrCode = `UI-MR-${Date.now()}`;
  await page.getByTestId('proc-new-mr').click();
  await page.getByTestId('proc-mr-code').fill(mrCode);
  await page.getByTestId('proc-mr-line-code-0').fill('THEP-UI');
  await page.getByTestId('proc-mr-line-name-0').fill('Thép giao diện');
  await page.getByTestId('proc-mr-line-qty-0').fill('100');
  await page.getByTestId('proc-mr-save').click();
  await page.getByTestId('proc-mr-table').getByText(mrCode, { exact: true }).waitFor();
  assert.equal(await page.getByTestId('proc-mr-table').locator('xpath=..').evaluate((el) => getComputedStyle(el).overflowX), 'auto',
    'wide procurement table scrolls on narrow screens instead of clipping the action column');
  await page.waitForFunction(() => document.querySelector('[data-testid="proc-mr-row"]')?.textContent.includes('Bản nháp'));

  await page.getByTestId('proc-mr-submit').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="proc-mr-row"]')?.textContent.includes('Đã trình'));
  await page.getByTestId('proc-mr-approve').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="proc-mr-row"]')?.textContent.includes('Đã duyệt'));

  // ── Đơn đặt hàng ────────────────────────────────────────────────────────
  await page.getByTestId('proc-tab-po').click();
  const poCode = `UI-PO-${Date.now()}`;
  await page.getByTestId('proc-new-po').click();
  await page.getByTestId('proc-po-code').fill(poCode);
  await page.getByTestId('proc-po-mr').selectOption({ label: mrCode });
  await page.getByTestId('proc-po-line-code-0').waitFor();
  await page.getByTestId('proc-po-line-price-0').fill('10');
  await page.getByTestId('proc-po-vendor').selectOption({ label: 'NCC giao diện' });
  await page.getByTestId('proc-po-save').click();
  await page.getByTestId('proc-po-table').getByText(poCode, { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid="proc-po-row"]')?.textContent.includes('Bản nháp'));

  await page.getByTestId('proc-po-issue').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="proc-po-row"]')?.textContent.includes('Đã phát hành'));

  // ── Nhận hàng → ghi sổ ──────────────────────────────────────────────────
  await page.getByTestId('proc-po-receive').click();
  await page.getByTestId('proc-grn-code').waitFor();
  await page.getByTestId('proc-grn-warehouse').selectOption({ label: `${whCode} — Kho giao diện` });
  assert.equal(await page.getByTestId('proc-grn-line-qty-0').inputValue(), '100', 'remaining quantity prefilled');
  await page.getByTestId('proc-grn-save').click();
  await page.getByTestId('proc-tab-grn').click();
  await page.getByTestId('proc-grn-row').waitFor();
  await page.getByTestId('proc-grn-post').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="proc-grn-row"]')?.textContent.includes('Đã ghi sổ'));

  // ── Tồn kho ─────────────────────────────────────────────────────────────
  await page.getByTestId('proc-tab-stock').click();
  const stockRow = page.getByTestId('proc-stock-row').filter({ hasText: 'THEP-UI' });
  await stockRow.waitFor();
  assert.equal((await stockRow.getByTestId('proc-stock-qty').textContent()).replace(/\D/g, ''), '100', 'stock shows 100');

  const mrRow = await s.db.query(
    'SELECT status FROM material_requests WHERE code=$1', [mrCode],
  );
  assert.equal(mrRow.rows[0]?.status, 'ORDERED', 'MR moved to ORDERED');
  const poRow = await s.db.query(
    'SELECT status FROM purchase_orders WHERE code=$1', [poCode],
  );
  assert.equal(poRow.rows[0]?.status, 'RECEIVED', 'PO reached RECEIVED');
  const stock = await s.db.query(
    'SELECT SUM(qty_delta) AS qty FROM inventory_transactions WHERE material_code=$1', ['THEP-UI'],
  );
  assert.equal(Number(stock.rows[0]?.qty), 100, 'stock ledger sums to 100');

  // ── Phân trang danh sách MR ở server ────────────────────────────────────
  // Trước đây chỉ tải trang đầu (50 dòng) và không có điều khiển chuyển trang:
  // MR thứ 51 không hiện ra và cũng không có dấu hiệu nào cho biết còn nữa.
  await s.db.query(
    `INSERT INTO material_requests (tenant_id, project_id, code, created_by, status)
     SELECT p.tenant_id, p.id, 'PG-MR-' || g, $2, 'DRAFT'
     FROM projects p, generate_series(1, 60) g WHERE p.id = $1`,
    [project.id, session.user.id],
  );
  const mrFirstPage = page.waitForResponse((r) => r.url().includes('/procurement/material-requests?') && r.url().includes('offset=0') && r.status() === 200);
  await page.reload();
  const mrTotal = Number((await mrFirstPage).headers()['x-total-count']);
  assert.ok(mrTotal >= 60, `MR total comes from X-Total-Count (got ${mrTotal})`);
  await page.getByTestId('proc-mr-table').waitFor();
  assert.equal(await page.getByTestId('proc-mr-row').count(), 50, 'MR table renders one server page');
  assert.match(await page.getByTestId('table-pagination-count').innerText(), new RegExp(`/ ${mrTotal} `), 'MR pager shows the server total');
  const mrSecondPage = page.waitForResponse((r) => r.url().includes('/procurement/material-requests?') && r.url().includes('offset=50') && r.status() === 200);
  await page.getByTestId('table-pagination-next').click();
  await mrSecondPage;
  // Chờ React vẽ lại: ngay sau response bảng còn ở trạng thái đang tải.
  await page.waitForFunction((expected) => document.querySelectorAll('[data-testid="proc-mr-row"]').length === expected, mrTotal - 50);
  assert.equal(await page.getByTestId('proc-mr-row').count(), mrTotal - 50, 'MR page 2 shows the remaining rows');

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
  writeFileSync('artifacts/ui/step1/procurement-ui.json', JSON.stringify(result, null, 2));
}
