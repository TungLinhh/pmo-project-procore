import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { scratch } from './support/scratch.mjs';

const repoFile = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

// S1-4: the field app is online-only. No field screen may promise an offline
// save, and the home screen must not link the retired /field/daily-progress
// route (it redirects to /field/daily-report since Phase 9).
for (const path of [
  'frontend/src/field/FieldHome.jsx',
  'frontend/src/field/FieldStubs.jsx',
  'frontend/src/components/FieldShell.jsx',
]) {
  assert.doesNotMatch(repoFile(path), /đã lưu offline|saved offline|đã lưu local|saved locally/i,
    `${path} must not promise an offline save`);
}
assert.doesNotMatch(repoFile('frontend/src/field/FieldHome.jsx'), /daily-progress/,
  'FieldHome must not link /field/daily-progress');
assert.doesNotMatch(repoFile('frontend/src/i18n/vi.js'), /'fld\.toast_offline'|'fsh\.st_saved_local'/,
  'offline-saved labels are gone from the VI dictionary');
assert.doesNotMatch(repoFile('frontend/src/i18n/en.js'), /'fld\.toast_offline'|'fsh\.st_saved_local'/,
  'offline-saved labels are gone from the EN dictionary');
// A failed autosave must land in the unsaved state, never on "Đã lưu".
const formSource = repoFile('frontend/src/components/DailyReportForm.jsx');
const autosaveStart = formSource.indexOf("setSaveState('saving')");
const autosaveCatch = formSource.slice(formSource.indexOf('} catch (error) {', autosaveStart), formSource.indexOf('}, 1200);'));
assert.match(autosaveCatch, /setSaveState\('idle'\)/, 'autosave failure returns to idle');
assert.doesNotMatch(autosaveCatch, /setSaveState\('saved'\)/, 'autosave failure must not claim saved');

// B16: `/field/daily-progress` đã nghỉ hưu ở Pha 9 và chuyển hướng sang
// `/field/daily-report`; màn đích là `components/DailyReportForm.jsx`.
// Giữ các bất biến còn nghĩa với màn v2:
//   - dự án lấy từ URL/context, không hardcode;
//   - đổi lựa chọn cha (BOQ) thì lựa chọn phụ thuộc (hạng mục) bị xoá;
//   - giá trị không hợp lệ bị giữ lại để sửa, không âm thầm lưu;
//   - khối lượng + ghi chú nhập tay xuống đúng dòng progress_entries.
// Bỏ (không áp dụng cho v2, xem ghi chú B16 trong từng khẳng định):
//   - "1% lưu thành 0.01": v2 nhập khối lượng theo BOQ, không có ô % tự khai;
//   - offline outbox/quota/reconnect: DailyReportForm không dùng outbox offline.
// S1-4 (thêm): ứng dụng hiện trường là online-only — không nhãn nào hứa lưu offline,
// không còn lối vào /field/daily-progress, và lỗi tự lưu không được báo "Đã lưu".
const s = await scratch({ prefix: 'field_progress_ui', port: 3533, fixture: true });
let browser;
try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  const login = await (await fetch(`${s.base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  })).json();
  assert(login.token);
  const projectId = (await s.db.query("SELECT id FROM projects WHERE code='TEST-PROJECT'")).rows[0].id;
  const api = async (path, body) => {
    const r = await fetch(`${s.base}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${login.token}` },
      body: JSON.stringify(body),
    });
    const text = await r.text();
    assert.equal(r.status, 201, `${path}: ${r.status} ${text}`);
    return JSON.parse(text);
  };
  const boq1 = await api(`/api/projects/${projectId}/construction/boq-items`, { code: `FP1-${Date.now()}`, description_vi: 'Bê tông móng', unit: 'm3', contract_qty: 100, unit_rate: 50 });
  const boq2 = await api(`/api/projects/${projectId}/construction/boq-items`, { code: `FP2-${Date.now()}`, description_vi: 'Cốt thép', unit: 'kg', contract_qty: 200, unit_rate: 25 });
  const act1 = await api(`/api/projects/${projectId}/construction/activities`, { code: `FPA-${Date.now()}`, name_vi: 'Đổ bê tông', boq_item_id: boq1.id, duration_days: 10 });

  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(session => {
    localStorage.setItem('pmo_token', session.token);
    localStorage.setItem('pmo_user', JSON.stringify(session.user));
    localStorage.setItem('pmo_lang', 'vi');
    window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
  }, login);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/stream/ticket', route => route.fulfill({ json: { ticket: 'scratch-only' } }));

  // S1-4: the field home carries no offline-save promise and no retired route.
  await page.goto(`${s.base}/field?project=${projectId}`);
  await page.locator('.field-shell').waitFor();
  assert.equal(await page.getByText(/Đã lưu (local|offline)/i).count(), 0, 'no offline-save label in the field shell');
  assert.equal(await page.getByText(/Queue:\s*\d/).count(), 0, 'no queue counter in the field shell');
  assert.equal(await page.locator('button', { hasText: 'Cập nhật tiến độ' }).count(), 0, 'no daily-progress tile');
  assert.equal(await page.locator('a[href*="/field/daily-progress"]').count(), 0, 'no daily-progress link');

  // Losing the connection shows a warning that promises nothing.
  await context.setOffline(true);
  const offlineBar = page.locator('.sync-bar');
  await offlineBar.waitFor();
  const offlineText = await offlineBar.innerText();
  assert.match(offlineText, /Mất kết nối/, 'offline bar names the lost connection');
  assert.doesNotMatch(offlineText, /sẽ sync|will sync|Đã lưu/i, 'offline bar must not promise a later sync');
  await context.setOffline(false);

  await page.goto(`${s.base}/field/daily-report?project=${projectId}`);
  await page.getByTestId('daily-create').waitFor();
  await page.getByTestId('daily-create').click();
  await page.getByTestId('field-step-work').waitFor();

  // Đổi BOQ cha ⇒ hạng mục phụ thuộc bị xoá (không mang lựa chọn cũ sang).
  await page.getByTestId('daily-work-boq').selectOption(String(boq1.id));
  await page.getByTestId('daily-work-activity').selectOption(String(act1.id));
  await page.getByTestId('daily-work-boq').selectOption(String(boq2.id));
  await page.getByTestId('daily-work-boq').selectOption(String(boq1.id));
  assert.equal(await page.getByTestId('daily-work-activity').inputValue(), '', 'changing BOQ clears the activity');

  // Khối lượng không hợp lệ: không thêm dòng, giữ nguyên input để sửa.
  await page.getByTestId('daily-work-qty').fill('0');
  await page.getByTestId('daily-work-add').click();
  assert.equal(await page.getByTestId('daily-work-row').count(), 0, 'invalid quantity is not saved');
  assert.equal(await page.getByTestId('daily-work-qty').inputValue(), '0', 'invalid input is retained for correction');
  assert(page.url().includes('/field/daily-report'), 'invalid input does not navigate away');

  // Khối lượng hợp lệ + ghi chú ⇒ một dòng báo cáo và một progress_entry.
  await page.getByTestId('daily-work-qty').fill('40');
  await page.getByTestId('daily-work-note').fill('B16 field note');
  await page.getByTestId('daily-work-add').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="daily-work-row"]').length === 1);

  const entry = (await s.db.query(
    `SELECT p.qty, p.note, p.status, p.project_id, p.boq_item_id
       FROM progress_entries p JOIN daily_work_items w ON w.progress_entry_id = p.id
      WHERE w.daily_report_id = (SELECT id FROM daily_reports WHERE project_id = $1 ORDER BY id DESC LIMIT 1)`,
    [projectId],
  )).rows[0];
  assert.equal(Number(entry?.qty), 40, 'quantity saved');
  assert.equal(entry?.note, 'B16 field note', 'note reaches the progress entry');
  assert.equal(entry?.status, 'DRAFT', 'entry starts DRAFT');
  assert.equal(entry?.project_id, projectId, 'entry belongs to the URL project');
  assert.equal(entry?.boq_item_id, boq1.id, 'entry linked to selected BOQ');

  // S1-4: a failed autosave must not claim the edit was saved.
  await page.route('**/api/daily-reports/*', (route) =>
    route.request().method() === 'PATCH' ? route.abort('failed') : route.continue());
  await page.getByTestId('daily-note-edit').fill('mất mạng khi tự lưu');
  const failedToast = page.locator('.toast-error', { hasText: /không thành công/i });
  await failedToast.waitFor({ timeout: 10000 });
  const failedToastText = await failedToast.innerText();
  assert.doesNotMatch(failedToastText, /Đã lưu|Saved/i, 'failed autosave must not claim saved');
  assert.match(failedToastText, /thử lại|chưa lưu|không thành công/i, 'failed autosave reports the failure');
  await page.waitForFunction(() => !document.querySelector('[data-testid="daily-save-state"]'));
  assert.equal(await page.getByTestId('daily-save-state').count(), 0, 'no saved indicator after a failed autosave');
  await page.unroute('**/api/daily-reports/*');

  assert.deepEqual(errors, [], 'no browser runtime errors');
  console.log('PASS: project context, BOQ clears activity, invalid qty retained, qty+note persisted');
} finally {
  await browser?.close();
  await s.close();
}
