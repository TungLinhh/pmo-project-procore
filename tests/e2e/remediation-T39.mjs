// T39 — Uploads/review/readiness (ONE configure→preview→commit). Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T39 -- node tests/e2e/remediation-T39.mjs
import assert from 'node:assert/strict';
import { assertLocalized } from './support/localized-source.mjs';
import { chromium } from 'playwright';
import pg from 'pg';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

let pass = 0, fail = 0;
const check = async (name, fn) => {
  try {
    await fn();
    pass++;
    console.log(`PASS — ${name}`);
  } catch (e) {
    fail++;
    console.log(`FAIL — ${name}: ${String(e.message).split('\n')[0]}`);
  }
};
const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const wizard = readFileSync(join(ROOT, 'frontend/src/components/UploadWizard.jsx'), 'utf8');
const review = readFileSync(join(ROOT, 'frontend/src/hq/ReviewQueue.jsx'), 'utf8');
const readiness = readFileSync(join(ROOT, 'frontend/src/hq/DataReadiness.jsx'), 'utf8');

check('ONE flow: bulk Finish không POST; commit khóa khi thiếu dòng', () => {
  assert.ok(wizard.includes('data-testid="wizard-commit"'), 'thiếu commit có testid');
  assert.ok(/disabled=\{committing \|\| !\(preview\?\.total_rows > 0\)\}/.test(wizard), 'commit phải khóa khi thiếu dòng');
  const bulkFinish = wizard.slice(wizard.indexOf('step === 0 && bulkMode'), wizard.indexOf('step === 0 && bulkMode') + 200);
  assert.ok(bulkFinish.includes('onClick={onClose}'), 'bulk Finish chỉ đóng, không POST');
});

check('review labels song ngữ; lỗi giữ mã yêu cầu + retry; có tải nguồn', () => {
  // Mọi chuỗi cứng cũ phải đi qua L(vi,en) — kiểm dương từng cái.
  for (const key of ['rq.toast_classified', 'rq.toast_configured', 'rq.toast_committed', 'rq.no_doc_type', 'rq.no_project', 'rq.skipped_prefix', 'rq.predicted_prefix']) assertLocalized(review, key);
  assert.ok(review.includes('download-source'), 'thiếu nút tải nguồn');
  assert.ok(review.includes('requestId') && review.includes('rq.btn_refresh'), 'lỗi phải có mã yêu cầu + retry');
});

check('readiness: lỗi có mã + retry; approve khóa khi còn lỗi', () => {
  assert.ok(readiness.includes('readiness-error') && readiness.includes('lastAct'), 'thiếu retry sau lỗi');
  assert.ok(readiness.includes('disabled={busy||draft.error_count>0}'), 'approve phải khóa khi còn lỗi');
});

// Synthetic workbook: BTE shop shape, 3 valid + 2 mã quá dài (varchar 100) → lỗi DB.
const XLSX = (await import('xlsx')).default;
const LONG = `T39-${nonce.slice(0, 6).toUpperCase()}-` + 'X'.repeat(140);
const aoa = [
  ['SHOPDRAWING SUBMISSION FOR APPROVAL'],
  [null, null, null, null, 'STT', 'Mã Hiệu', 'Tên bản vẽ', '% HT', null, 'Lần 1', null, null, null, 'Lần 2', 'Ngày phê duyệt', 'Ghi chú'],
  [null, null, null, null, null, null, null, null, null, 'Dự kiến', 'Thực tế', 'Phản hồi', null, 'Dự kiến', null, null],
  [null, null, null, null, null, null, null, null, null, null, null, 'BQL', 'Ngày', null, null, null],
  [1, null, null, null, null, `T39-${nonce.slice(0, 6).toUpperCase()}-001`, 'Sơ đồ một', 0.5, null, '2026-09-01', '2026-09-03', null, null, null, null, null],
  [2, null, null, null, null, `T39-${nonce.slice(0, 6).toUpperCase()}-002`, 'Sơ đồ hai', 0.7, null, '2026-09-02', '2026-09-04', null, null, null, null, null],
  [3, null, null, null, null, `T39-${nonce.slice(0, 6).toUpperCase()}-003`, 'Sơ đồ ba', 1, null, '2026-09-03', '2026-09-05', null, null, null, null, null],
  [4, null, null, null, null, `${LONG}-A`, 'Sơ đồ lỗi A', 0.2, null, '2026-09-04', null, null, null, null, null, null],
  [5, null, null, null, null, `${LONG}-B`, 'Sơ đồ lỗi B', 0.3, null, '2026-09-05', null, null, null, null, null, null],
];
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'SHOP T39');
const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const zone = (await owner.query('INSERT INTO zones (project_id, code, name_en) VALUES ($1,$2,$3) RETURNING id', [pid, `T39-${nonce.slice(0, 6)}`, 'T39 zone'])).rows[0].id;
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');
const H = { Authorization: `Bearer ${pm}` };
const post = async (path, body, key) => {
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, reqId: r.headers.get('x-request-id'), body: await r.json().catch(() => null) };
};

const fd = new FormData();
fd.append('file', new Blob([buf]), 'shop T39 BOH.xlsx');
const staged = await (await fetch(`${BASE}/api/upload`, { method: 'POST', headers: H, body: fd })).json();
assert.ok(staged.upload_id, `stage thất bại: ${JSON.stringify(staged).slice(0, 200)}`);
const uploadId = staged.upload_id;

await check('preview 5 dòng (3 valid + 2 invalid)', async () => {
  const cfg = await post(`/api/upload/${uploadId}/configure`, { project_id: pid, zone_id: zone, doc_type: 'shop_drawing' });
  assert.equal(cfg.status, 200, `configure: got ${cfg.status} ${JSON.stringify(cfg.body).slice(0, 160)}`);
  assert.equal(cfg.body.total_rows, 5, `preview phải 5, got ${cfg.body.total_rows}`);
  const prv = await post(`/api/upload/${uploadId}/preview`, {});
  assert.equal(prv.body.total_rows, 5, `re-preview phải 5, got ${prv.body.total_rows}`);
});

await check('commit 3 ok / 2 lỗi exact + audit trail; replay 409', async () => {
  const cmt = await post(`/api/upload/${uploadId}/commit`, {}, randomUUID());
  assert.equal(cmt.status, 200, `commit: got ${cmt.status} ${JSON.stringify(cmt.body).slice(0, 200)}`);
  const okCount = cmt.body.ok ?? cmt.body.total?.ok;
  const errCount = cmt.body.errors ?? cmt.body.total?.errors;
  assert.equal(okCount, 3, `ok phải 3, got ${okCount}`);
  assert.equal(errCount, 2, `errors phải 2, got ${errCount}`);
  const rows = (await owner.query('SELECT drawing_code FROM shop_drawings WHERE project_id = $1 AND upload_id = $2 ORDER BY drawing_code', [pid, uploadId])).rows;
  assert.equal(rows.length, 3, `SQL phải 3 dòng, got ${rows.length}`);
  const fu = (await owner.query('SELECT status, ok_rows, error_rows FROM file_uploads WHERE id = $1', [uploadId])).rows[0];
  assert.equal(fu.status, 'PARTIAL', `partial phải PARTIAL, got ${fu.status}`);
  assert.equal(Number(fu.ok_rows), 3);
  assert.equal(Number(fu.error_rows), 2);
  const again = await post(`/api/upload/${uploadId}/commit`, {}, randomUUID());
  // Partial (có lỗi dòng) không SUCCESS nên replay rơi vào 400 hết-preview;
  // tính idempotent là không ghi thêm — không 200 ghi đè.
  assert.ok([400, 409].includes(again.status), `replay phải từ chối, got ${again.status}`);
  const still = Number((await owner.query('SELECT count(*)::int n FROM shop_drawings WHERE project_id = $1 AND upload_id = $2', [pid, uploadId])).rows[0].n);
  assert.equal(still, 3, 'replay không được ghi thêm');
});

await check('mapping thiếu nêu explicit; approve có lỗi 422', async () => {
  const wi = (await owner.query(`INSERT INTO work_items (project_id, zone_id, code, name_vi, item_type, unit, planned_qty) VALUES ($1,$2,$3,'T39 w','TASK','m3',5) RETURNING id`, [pid, zone, `T39W-${nonce.slice(0, 6).toUpperCase()}`])).rows[0].id;
  const si = (await owner.query(`INSERT INTO construction_schedule_items (project_id, zone_id, work_item_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, plan_start_date, plan_end_date, progress_pct, status) VALUES ($1,$2,$3,'T39','I',1,0,1,'T39 act','2026-01-05','2026-02-05',0.5,'IN_PROGRESS') RETURNING id`, [pid, zone, wi])).rows[0].id;
  void si;
  const csv = `activity_code,department\nT39W-${nonce.slice(0, 6).toUpperCase()},NODEPT-X\nNOPE-${nonce.slice(0, 4).toUpperCase()},NODEPT-X`;
  const d = await post(`/api/projects/${pid}/data-readiness`, { csv }, randomUUID());
  assert.equal(d.status, 201, `draft: got ${d.status} ${JSON.stringify(d.body).slice(0, 160)}`);
  assert.equal(d.body.error_count, 2, `phải 2 lỗi explicit, got ${d.body.error_count}`);
  const rows = await (await fetch(`${BASE}/api/projects/${pid}/data-readiness/${d.body.id}/rows?limit=10`, { headers: H })).json();
  const errs = rows.flatMap((r) => r.errors);
  assert.ok(errs.includes('UNKNOWN_ACTIVITY') && errs.includes('UNKNOWN_DEPARTMENT'), `thiếu mã lỗi explicit: ${errs}`);
  const ceo = await login('ceo@hbg.com');
  const ap = await fetch(`${BASE}/api/projects/${pid}/data-readiness/${d.body.id}/approve`, { method: 'POST', headers: { Authorization: `Bearer ${ceo}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'T39' }) });
  assert.equal(ap.status, 422, `approve có lỗi phải 422, got ${ap.status}`);
});

await check('lỗi mang mã yêu cầu (kể cả 503-shape)', async () => {
  const nf = await fetch(`${BASE}/api/upload/99999999/commit`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' } });
  assert.equal(nf.status, 404);
  assert.ok(nf.headers.get('x-request-id'), 'thiếu X-Request-ID trên lỗi');
  const bad = await post(`/api/upload/${uploadId}/commit`, {}, randomUUID());
  assert.ok([400, 409].includes(bad.status), `commit lại phải từ chối, got ${bad.status}`);
});

// File vừa ghi xong rơi khỏi bộ lọc mặc định "Cần review": nếu không có lối
// thoát, người dùng tưởng dữ liệu biến mất. Kiểm bằng trình duyệt thật.
await check('review queue: file đã ghi không biến mất sau bộ lọc mặc định', async () => {
  const pmLogin = await (await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'pm@hbg.com', password: 'admin123' }),
  })).json();
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(({ token, user }) => {
      localStorage.setItem('pmo_token', token);
      localStorage.setItem('pmo_user', JSON.stringify(user));
      localStorage.setItem('pmo_lang', 'vi');
      window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
    }, { token: pmLogin.token, user: pmLogin.user });
    const page = await context.newPage();
    await page.goto(`${BASE}/hq/uploads?project=${pid}`, { waitUntil: 'domcontentloaded' });
    const row = page.locator(`[data-testid=upload-review-row][data-upload-id="${uploadId}"]`);
    await page.getByTestId('review-filter-hint').waitFor();
    assert.equal(await row.count(), 0, 'default filter hides the committed upload');
    assert.match(await page.locator('[data-testid=review-filter] option[value=done]').innerText(), /\(1\)/,
      'the done filter advertises how many files it holds');
    await page.getByTestId('review-filter-hint').getByRole('button').click();
    await row.waitFor();
  } finally {
    await browser.close();
  }
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't39-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel wizard/review/readiness VI/EN (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
