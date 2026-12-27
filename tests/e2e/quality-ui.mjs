import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { scratch } from './support/scratch.mjs';

// UI chất lượng & AT/VS: nghiệm thu → checklist FAIL → NCR → hành động → đóng,
// và sự cố AT/VS → điều tra → hành động → đóng. Scratch DB riêng.
const s = await scratch({ prefix: 'quality_ui', port: 3521, fixture: true });
const base = 'http://127.0.0.1:3521';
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

  await page.goto(`${base}/hq/quality?project=${project.id}`);
  await page.getByTestId('quality-summary').waitFor();
  gate.allowWrites = true;

  // Phụ đề là câu mô tả thật, không phải placeholder "Mô tả"/"Description";
  // KPI là dải thẻ ngang có giá trị.
  const subtitle = (await page.locator('.page-header p.meta').first().innerText()).trim();
  assert.ok(!['Mô tả', 'Description'].includes(subtitle), `subtitle is real copy, not a placeholder (got "${subtitle}")`);
  const kpiStrip = page.getByTestId('quality-kpi-strip');
  const kpiCards = kpiStrip.locator('.kpi-card');
  assert.ok(await kpiCards.count() >= 4, `quality KPI strip has at least 4 cards (got ${await kpiCards.count()})`);
  const kpiValues = (await kpiStrip.locator('.value').allInnerTexts()).map((value) => value.trim());
  assert.equal(kpiValues.length, await kpiCards.count(), 'every quality KPI card renders a value');
  assert.ok(kpiValues.every(Boolean), 'no quality KPI value is empty');
  const kpiTops = await kpiCards.evaluateAll((cards) => cards.slice(0, 2).map((card) => Math.round(card.getBoundingClientRect().top)));
  assert.equal(kpiTops[0], kpiTops[1], 'quality KPI cards sit on one row');

  // ── Nghiệm thu + checklist ─────────────────────────────────────────────
  const insCode = `UI-INS-${Date.now()}`;
  await page.getByTestId('qual-new-inspection').click();
  const insForm = page.getByTestId('qual-inspection-form');
  await insForm.getByLabel('Mã').fill(insCode);
  await insForm.getByLabel('Nội dung').fill('Nghiệm thu cốt thép giao diện');
  await page.getByTestId('qual-submit-inspection').click();
  await page.getByTestId('qual-inspection-table').getByText(insCode, { exact: true }).waitFor();
  assert.equal(await page.getByTestId('qual-inspection-table').locator('xpath=..').evaluate((el) => getComputedStyle(el).overflowX), 'auto',
    'wide quality table scrolls on narrow screens instead of clipping the action column');

  const insRow = page.getByTestId('qual-inspection-row').filter({ hasText: insCode });
  await insRow.getByTestId('qual-open-inspection').click();
  await page.getByTestId('qual-checklist').waitFor();
  await page.getByPlaceholder('Yêu cầu kiểm tra').fill('Đúng đường kính thiết kế');
  await page.getByTestId('qual-item-form').getByRole('button', { name: 'Thêm dòng' }).click();
  await page.getByTestId('qual-checklist-row').first().waitFor();
  const resultSelect = page.getByTestId('qual-checklist-row').first().getByTestId('qual-item-result');
  await resultSelect.selectOption('FAIL');
  await page.waitForFunction(() => document.querySelector('[data-testid="qual-checklist-row"] select')?.value === 'FAIL');
  await page.keyboard.press('Escape');

  await insRow.getByTestId('qual-fail').click();
  await page.getByTestId('confirm-accept').click();
  // Chờ đúng dòng của bài này và đúng trạng thái nghiệp vụ (data-status), không
  // dựa vào class trang trí.
  await page.waitForFunction((code) => {
    const row = [...document.querySelectorAll('[data-testid="qual-inspection-row"]')]
      .find((r) => r.textContent.includes(code));
    return row?.dataset.status === 'FAILED';
  }, insCode);
  // Badge trạng thái phải có nền màu thật.
  assert.notEqual(await insRow.locator('.badge').first().evaluate((el) => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)',
    'failed inspection badge has a semantic background');
  // "Đạt" là một chuyển trạng thái, không được là nút primary cạnh các hành động khác.
  assert.ok(!(await insRow.getByTestId('qual-pass').getAttribute('class')).includes('btn-primary'),
    'pass is not styled as the primary action');
  // Nhãn nút NCR tự sinh không nhồi mã sinh tự động vào chữ hiển thị.
  const autoNcr = insRow.getByTestId('qual-inspection-ncr');
  await autoNcr.waitFor();
  const autoNcrLabel = (await autoNcr.innerText()).trim();
  assert.doesNotMatch(autoNcrLabel, /NCR-\S+/i, `auto-NCR button label stays short (got "${autoNcrLabel}")`);
  assert.match(await autoNcr.getAttribute('title') || '', /^NCR-/, 'the generated code remains available as a tooltip');

  // ── NCR từ nghiệm thu ──────────────────────────────────────────────────
  // B1: nghiệm thu FAILED tự sinh đúng một NCR. Không lập thêm NCR thứ hai
  // gắn cùng nghiệm thu (partial unique index chặn), dùng chính NCR tự sinh.
  await page.getByTestId('qual-tab-ncr').click();
  const insId = (await s.db.query('SELECT id FROM qa_inspections WHERE code=$1', [insCode])).rows[0].id;
  const ncrCode = (await s.db.query(
    "SELECT code FROM ncrs WHERE inspection_id=$1 AND status <> 'VOID' ORDER BY id LIMIT 1", [insId],
  )).rows[0]?.code;
  const insRowDb = (await s.db.query('SELECT id,status FROM qa_inspections WHERE code=$1', [insCode])).rows[0];
  const ncrRows = (await s.db.query('SELECT id,code,status,inspection_id FROM ncrs WHERE inspection_id=$1', [insId])).rows;
  assert.ok(ncrCode, `nghiệm thu FAILED có NCR tự sinh (status=${insRowDb?.status}, ncrs=${JSON.stringify(ncrRows)})`);
  const ncrRow = page.getByTestId('qual-ncr-row').filter({ hasText: ncrCode });
  await ncrRow.waitFor();

  async function openNcrDetail() {
    await ncrRow.getByTestId('qual-open-ncr').click();
    await page.getByRole('dialog').waitFor();
  }
  await openNcrDetail();
  await page.getByPlaceholder('Hành động').fill('Bổ sung 2 thanh và kiểm tra lại');
  await page.getByTestId('qual-ncr-action-form').getByRole('button', { name: 'Thêm hành động' }).click();
  await page.getByTestId('qual-ncr-action-row').first().waitFor();
  await page.getByTestId('qual-ncr-action-row').first().getByTestId('qual-toggle-action').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="qual-ncr-action-row"]')?.textContent.includes('Đã xong'));

  await page.getByRole('dialog').getByRole('button', { name: 'Chuyển sang khắc phục' }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await openNcrDetail();
  await page.getByRole('dialog').getByRole('button', { name: 'Chuyển sang kiểm tra lại' }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await openNcrDetail();
  await page.getByTestId('qual-close-ncr').click();
  await page.getByTestId('approval-reason').fill('Nguyên nhân gốc kiểm thử');
  await page.getByTestId('confirm-accept').click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="qual-ncr-row"]')].some((row) => row.textContent.includes('Đã đóng')));

  // ── Sự cố AT/VS ────────────────────────────────────────────────────────
  await page.getByTestId('qual-tab-incident').click();
  const hseCode = `UI-HSE-${Date.now()}`;
  await page.getByTestId('qual-new-incident').click();
  const incidentForm = page.getByTestId('qual-incident-form');
  await incidentForm.getByLabel('Mã').fill(hseCode);
  await incidentForm.getByLabel('Nội dung').fill('Ngã giàn giáo giao diện');
  await incidentForm.getByLabel('Loại').selectOption('INJURY');
  await incidentForm.getByLabel('Mức độ').selectOption('HIGH');
  await incidentForm.getByLabel('Ngày nghỉ').fill('2');
  await page.getByTestId('qual-submit-incident').click();
  const incidentRow = page.getByTestId('qual-incident-row').filter({ hasText: hseCode });
  await incidentRow.waitFor();

  await incidentRow.getByTestId('qual-open-incident').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Chuyển sang điều tra' }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await incidentRow.getByTestId('qual-open-incident').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Chuyển sang khắc phục' }).click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await incidentRow.getByTestId('qual-open-incident').click();
  await page.getByPlaceholder('Hành động').fill('Huấn luyện lại và khoá chân giàn giáo');
  await page.getByTestId('qual-incident-action-form').getByRole('button', { name: 'Thêm hành động' }).click();
  await page.getByTestId('qual-incident-action-row').first().getByTestId('qual-toggle-action').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="qual-incident-action-row"]')?.textContent.includes('Đã xong'));
  await page.getByTestId('qual-close-incident').click();
  await page.getByTestId('approval-reason').fill('Nguyên nhân gốc kiểm thử');
  await page.getByTestId('confirm-accept').click();
  await page.getByRole('dialog').waitFor({ state: 'detached' });
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="qual-incident-row"]')].some((row) => row.textContent.includes('Đã đóng')));

  // ── Phân trang danh sách NCR ở server ─────────────────────────────────
  // Trước đây màn tải một lần `limit: 200`: NCR thứ 201 biến mất mà không có
  // dấu hiệu nào. Nay đặt đủ dòng để vượt cả trần cũ, rồi kiểm tổng và trang 2.
  await s.db.query(
    `INSERT INTO ncrs (tenant_id, project_id, code, title_vi, created_by)
     SELECT p.tenant_id, p.id, 'PG-NCR-' || g, 'Phân trang NCR ' || g, $2
     FROM projects p, generate_series(1, 230) g WHERE p.id = $1`,
    [project.id, session.user.id],
  );
  const ncrFirstPage = page.waitForResponse((r) => r.url().includes('/quality/ncrs?') && r.url().includes('offset=0') && r.status() === 200);
  await page.reload();
  const ncrTotal = Number((await ncrFirstPage).headers()['x-total-count']);
  assert.ok(ncrTotal >= 230, `NCR total comes from X-Total-Count (got ${ncrTotal})`);
  await page.getByTestId('qual-tab-ncr').click();
  await page.getByTestId('table-pagination').waitFor();
  assert.equal(await page.getByTestId('qual-ncr-row').count(), 25, 'NCR table renders one server page');
  assert.match(await page.getByTestId('table-pagination-count').innerText(), new RegExp(`/ ${ncrTotal} `), 'NCR pager shows the server total');
  const firstNcr = await page.getByTestId('qual-ncr-row').first().innerText();
  const ncrSecondPage = page.waitForResponse((r) => r.url().includes('/quality/ncrs?') && r.url().includes('offset=25') && r.status() === 200);
  await page.getByTestId('table-pagination-next').click();
  await ncrSecondPage;
  await page.waitForFunction((before) => document.querySelector('[data-testid="qual-ncr-row"]')?.textContent !== before, firstNcr);

  // ── DB xác nhận ────────────────────────────────────────────────────────
  const ncr = (await s.db.query('SELECT status, root_cause FROM ncrs WHERE code=$1', [ncrCode])).rows[0];
  assert.equal(ncr?.status, 'CLOSED', 'NCR closed');
  const incident = (await s.db.query('SELECT status FROM hse_incidents WHERE code=$1', [hseCode])).rows[0];
  assert.equal(incident?.status, 'CLOSED', 'incident closed');
  const item = (await s.db.query(
    'SELECT result FROM qa_inspection_items i JOIN qa_inspections h ON h.id=i.inspection_id WHERE h.code=$1',
    [insCode],
  )).rows[0];
  assert.equal(item?.result, 'FAIL', 'checklist line kept FAIL result');

  assert.deepEqual(result.writesOnLoad, [], 'no writes during initial load');
  assert.deepEqual(result.pageErrors, [], 'no page errors');
  assert.deepEqual(result.apiFailures, [], 'no API failures');
  result.status = 'PASS';
} finally {
  if (browser) await browser.close();
  await s.close();
}

console.log(JSON.stringify(result, null, 2));
if (result.status !== 'PASS') process.exit(1);
