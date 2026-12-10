import '../tools/require-test-target.mjs';
// UI hồi quy cho các màn HQ: Approval Center (KPI/tổng phân trang sau khi
// duyệt), Quality (ô chọn nghiệm thu ngoài trang + panel không tự đóng),
// AuditLog (nhãn phạm vi), ProgressDetail (danh sách zone từ dự án),
// OTDPage (mốc cuối bao gồm).
//
// Chạy dưới harness (dựng DB + build frontend + server):
//   node scripts/with-test-db.mjs --task T71 --ui -- node tests/e2e/hq-screens-fixes.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { psqlQuery, apiBase } from '../tools/env.mjs';

const BASE = apiBase();
let pass = 0;
let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`  PASS — ${name}${detail ? `: ${detail}` : ''}`); }
  else { fail += 1; console.log(`  FAIL — ${name}${detail ? `: ${detail}` : ''}`); }
};
const section = (title) => console.log(`\n# ${title}`);

const exec = (sql) => psqlQuery(sql);
const one = (sql) => exec(sql).split('\n')[0];

async function api(token, path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(BASE + path, { ...opts, headers });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text.slice(0, 300); }
  return { status: res.status, data };
}
const post = (token, path, body) => api(token, path, { method: 'POST', body: JSON.stringify(body) });

// Dọn dấu vết của chính bài: chỉ các dòng mang tiền tố HQSF-.
const cleanup = () => {
  exec(`
    DELETE FROM qa_inspection_items WHERE inspection_id IN (SELECT id FROM qa_inspections WHERE code LIKE 'HQSF-QA-%');
    DELETE FROM qa_inspections WHERE code LIKE 'HQSF-QA-%';
    DELETE FROM payment_requests WHERE request_no LIKE 'HQSF-PR-%';
  `);
};
process.on('exit', () => { try { cleanup(); } catch (e) { console.error(`[cleanup] ${e.message}`); } });

let browser;
try {
  const login = await post(null, '/api/auth/login', { email: 'admin@hbg.com', password: 'admin123' });
  const TOKEN = login.data?.token || null;
  const USER = login.data?.user || null;
  ok('đăng nhập admin', !!TOKEN, `status=${login.status}`);
  const PID = Number(one("SELECT id FROM projects WHERE code = 'TEST-PROJECT'"));
  ok('có dự án fixture TEST-PROJECT', Number.isInteger(PID) && PID > 0, `id=${PID}`);

  // ── Dựng dữ liệu ────────────────────────────────────────────────────────
  section('Dựng dữ liệu');
  exec(`
    INSERT INTO payment_requests (invoice_id, request_no, request_date, amount, due_date, status)
    SELECT i.id, 'HQSF-PR-' || g, CURRENT_DATE, 1000000, CURRENT_DATE + 10, 'PENDING'::workflow_status
      FROM invoices i JOIN contracts c ON c.id = i.contract_id
     CROSS JOIN generate_series(1, 21) g
     WHERE c.project_id = ${PID} AND i.invoice_no = 'TEST-INV-1';
  `);
  const pendingPrs = Number(one(`
    SELECT count(*) FROM payment_requests pr JOIN invoices i ON i.id = pr.invoice_id
      JOIN contracts c ON c.id = i.contract_id
     WHERE c.project_id = ${PID} AND pr.status = 'PENDING' AND pr.request_no LIKE 'HQSF-PR-%';
  `));
  ok('tạo 21 payment request chờ duyệt', pendingPrs === 21, `n=${pendingPrs}`);

  exec(`
    INSERT INTO qa_inspections (tenant_id, project_id, code, title_vi, status, inspected_at, created_by)
    SELECT p.tenant_id, p.id, 'HQSF-QA-' || lpad(g::text, 3, '0'), 'Nghiệm thu kiểm thử ' || g,
           'OPEN', CURRENT_DATE, u.id
      FROM projects p
      CROSS JOIN generate_series(1, 520) g
      JOIN users u ON u.tenant_id = p.tenant_id AND u.email = 'admin@hbg.com'
     WHERE p.id = ${PID};
  `);
  const qaCount = Number(one("SELECT count(*) FROM qa_inspections WHERE code LIKE 'HQSF-QA-%'"));
  ok('tạo 520 nghiệm thu (> 500)', qaCount === 520, `n=${qaCount}`);
  const oldestQaId = Number(one("SELECT id FROM qa_inspections WHERE code = 'HQSF-QA-001'"));
  ok('có id nghiệm thu cũ nhất', Number.isInteger(oldestQaId) && oldestQaId > 0, `id=${oldestQaId}`);

  // ── Trình duyệt ─────────────────────────────────────────────────────────
  section('Trình duyệt');
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const consoleErrors = [];
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
  await context.addInitScript((session) => {
    localStorage.setItem('pmo_token', session.token);
    localStorage.setItem('pmo_user', JSON.stringify(session.user));
    localStorage.setItem('pmo_lang', 'vi');
  }, { token: TOKEN, user: USER });

  // ── 1. Approval Center ──────────────────────────────────────────────────
  section('Approval Center: KPI và tổng phân trang sau khi duyệt');
  try {
    await page.goto(`${BASE}/hq/approval?project=${PID}`);
    const pendingKpi = () => page.locator('.stat-strip .stat .value').first().innerText();
    await page.waitForFunction(() => document.querySelector('.stat-strip .stat .value')?.textContent === '21', null, { timeout: 20000 });
    ok('KPI đang chờ ban đầu = 21', (await pendingKpi()) === '21', await pendingKpi());

    await Promise.all([
      page.waitForResponse((r) => r.url().includes('/payment-requests?') && r.url().includes('offset=20') && r.status() === 200),
      page.getByTestId('table-pagination-next').click(),
    ]);
    await page.getByRole('button', { name: 'Duyệt' }).first().waitFor();
    await page.getByRole('button', { name: 'Duyệt' }).first().click();
    await page.getByTestId('confirm-accept').click();

    // KPI giảm 1 và trang tự lùi vì trang 2 vừa rỗng.
    await page.waitForFunction(() => document.querySelector('.stat-strip .stat .value')?.textContent === '20', null, { timeout: 15000 });
    ok('KPI đang chờ giảm còn 20', (await pendingKpi()) === '20', await pendingKpi());
    ok('thanh phân trang biến mất (21 → 20 = một trang)', await page.getByTestId('table-pagination').count() === 0);
    // KPI giảm ngay từ state cục bộ; danh sách trang 1 về sau khi effect tải lại.
    await page.getByTestId('approval-section-payment').getByRole('button', { name: 'Duyệt' }).first().waitFor({ timeout: 15000 });
    const approveButtons = await page.getByTestId('approval-section-payment').getByRole('button', { name: 'Duyệt' }).count();
    ok('trang 1 hiện lại 20 mục', approveButtons === 20, `n=${approveButtons}`);
  } catch (e) {
    ok('Approval Center: KPI/tổng cập nhật sau khi duyệt', false, e.message.split('\n')[0]);
  }

  // ── 2. Quality ─────────────────────────────────────────────────────────
  section('Quality: ô chọn nghiệm thu ngoài trang + panel giữ mở');
  try {
    await page.goto(`${BASE}/hq/quality?project=${PID}`);
    await page.getByTestId('quality-summary').waitFor({ timeout: 20000 });
    await page.getByTestId('qual-tab-ncr').click();
    await page.getByTestId('qual-new-ncr').click();
    await page.getByTestId('qual-ncr-form').waitFor();

    // select thứ hai trong form NCR là "Nghiệm thu liên quan".
    const inspectionSelect = page.getByTestId('qual-ncr-form').locator('select').nth(1);
    await page.waitForFunction(() => {
      const form = document.querySelector('[data-testid="qual-ncr-form"]');
      const selects = form ? form.querySelectorAll('select') : [];
      // Trang chỉ có 25 dòng ⇒ 26 option (kể cả '--'). Nhiều hơn nghĩa là đã
      // nạp được nghiệm thu ngoài trang hiện tại.
      return selects[1] && selects[1].options.length > 26;
    }, null, { timeout: 20000 });
    const optionCount = await inspectionSelect.locator('option').count();
    ok('ô chọn có nghiệm thu ngoài trang hiện tại', optionCount > 26, `options=${optionCount}`);
    await inspectionSelect.selectOption(String(oldestQaId));
    ok('chọn được nghiệm thu cũ nhất (ngoài trang)', (await inspectionSelect.inputValue()) === String(oldestQaId));
    // Nút huỷ là nút duy nhất type=button trong form (nút lưu là submit).
    await page.getByTestId('qual-ncr-form').locator('button[type="button"]').click();

    // Về tab nghiệm thu, phóng trang 100 dòng rồi đi tới trang cuối. Chờ đúng
    // response offset của từng trang, không bấm dồn khi danh sách còn đang tải.
    await page.getByTestId('qual-tab-inspection').click();
    const waitPage = (offset) => page.waitForResponse((r) => r.url().includes('/qa-inspections?') && r.url().includes(`offset=${offset}`) && r.status() === 200);
    await Promise.all([waitPage(0), page.locator('[data-testid="table-pagination"] select').selectOption('100')]);
    const oldestRow = page.getByTestId('qual-inspection-row').filter({ hasText: 'HQSF-QA-001' });
    for (let pageNo = 2; pageNo <= 6; pageNo += 1) {
      await Promise.all([waitPage((pageNo - 1) * 100), page.getByTestId('table-pagination-next').click()]);
    }
    await oldestRow.waitFor();
    await oldestRow.getByTestId('qual-open-inspection').click();
    await page.getByTestId('qual-checklist').waitFor();
    const dialogTitle = page.locator('[role="dialog"] h2');
    ok('panel mở đúng nghiệm thu', (await dialogTitle.innerText()).includes('HQSF-QA-001'), await dialogTitle.innerText());

    await page.getByPlaceholder('Yêu cầu kiểm tra').fill('Kiểm thử giữ panel');
    await page.getByTestId('qual-add-item').click();
    await page.getByTestId('qual-checklist-row').first().waitFor({ timeout: 20000 });
    ok('panel vẫn mở sau thao tác (không đóng im lặng)', (await dialogTitle.innerText()).includes('HQSF-QA-001'), await dialogTitle.innerText());
  } catch (e) {
    ok('Quality: chọn ngoài trang + panel giữ mở', false, e.message.split('\n')[0]);
  }

  // ── 3. AuditLog ────────────────────────────────────────────────────────
  section('AuditLog: nhãn nói đúng phạm vi');
  try {
    await page.goto(`${BASE}/hq/audit?project=${PID}`);
    await page.waitForFunction(() => document.querySelectorAll('.stat-strip .stat .label').length >= 3, null, { timeout: 20000 });
    const labels = await page.locator('.stat-strip .stat .label').allInnerTexts();
    ok('thẻ "Hôm nay" ghi rõ trong trang này', /trang này/i.test(labels[1] || ''), labels[1]);
    ok('thẻ "Thao tác nhạy cảm" ghi rõ trong trang này', /trang này/i.test(labels[2] || ''), labels[2]);
    ok('thẻ "Tổng số thao tác" không thêm phạm vi trang', !/trang này/i.test(labels[0] || ''), labels[0]);
  } catch (e) {
    ok('AuditLog: nhãn phạm vi', false, e.message.split('\n')[0]);
  }

  // ── 4. ProgressDetail ─────────────────────────────────────────────────
  section('ProgressDetail: danh sách zone từ dự án, không từ dữ liệu đã lọc');
  try {
    await page.goto(`${BASE}/hq/progress?project=${PID}`);
    const zoneSelect = page.getByTestId('progress-zone-filter');
    await zoneSelect.waitFor({ timeout: 20000 });
    await Promise.all([
      page.waitForResponse((r) => r.url().includes('/construction-schedule') && r.url().includes('zone=Z1') && r.status() === 200),
      zoneSelect.selectOption('Z1'),
    ]);
    const options = await zoneSelect.locator('option').allInnerTexts();
    ok('đang lọc Z1', (await zoneSelect.inputValue()) === 'Z1');
    ok('vẫn còn lựa chọn Z2', options.includes('Z2'), options.join(','));
    ok('vẫn còn lựa chọn Z3', options.includes('Z3'), options.join(','));
  } catch (e) {
    ok('ProgressDetail: danh sách zone đầy đủ', false, e.message.split('\n')[0]);
  }

  // ── 5. OTDPage ────────────────────────────────────────────────────────
  section('OTDPage: mốc cuối là ngày bao gồm');
  try {
    const otdApi = await api(TOKEN, `/api/projects/${PID}/otd`);
    assert.equal(otdApi.status, 200, `API otd status=${otdApi.status}`);
    const exclusive = otdApi.data.window_end_exclusive;
    const inclusive = otdApi.data.to;
    assert.ok(exclusive && inclusive, 'API có window_end_exclusive và to');
    await page.goto(`${BASE}/hq/otd?project=${PID}`);
    await page.getByTestId('otd-window').waitFor({ timeout: 20000 });
    const windowText = await page.getByTestId('otd-window').innerText();
    // Đọc chính con số đang hiện (d/m/yyyy) rồi so dạng ISO với API, không so
    // chuỗi đã format: vi-VN của trình duyệt không đệm số 0.
    const shownMatch = windowText.match(/→\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    const shownDay = shownMatch
      ? `${shownMatch[3]}-${shownMatch[2].padStart(2, '0')}-${shownMatch[1].padStart(2, '0')}`
      : null;
    ok('hiện mốc cuối bao gồm', shownDay === String(inclusive).slice(0, 10),
      `"${windowText}" hiện ${shownDay}, API to=${inclusive}`);
    ok('không in mốc mở như mốc bao gồm', shownDay !== String(exclusive).slice(0, 10),
      `không được hiện window_end_exclusive=${exclusive}`);
  } catch (e) {
    ok('OTDPage: mốc cuối bao gồm', false, e.message.split('\n')[0]);
  }

  ok('không có lỗi console', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' | '));
} catch (e) {
  ok('không có lỗi ngoài dự kiến', false, e.message);
} finally {
  await browser?.close();
}

console.log(`\n${fail ? `${fail} FAILURE(S)` : 'ALL PASS'} — ${pass} pass, ${fail} fail`);
process.exitCode = fail ? 1 : 0;
