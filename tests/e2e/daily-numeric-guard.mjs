// Biên số của báo cáo ngày / tiến độ / AT-VS.
//
//   (a,b) NUMERIC(18,4): 0.00004 qua được `> 0` nhưng Postgres lưu 0.0000 và
//         CHECK `> 0` ném 23514. Phải là 422 kèm mã riêng, KHÔNG phải 500.
//   (c)   material / manpower cùng quy tắc biên (không 500, không lưu rác).
//   (d)   progress entry quantize trước khi kiểm và ghi, cả POST lẫn PATCH.
//   (e)   occurred_at = ngày không tồn tại (2026-02-31) phải 422, không được
//         cuộn sang 2026-03-03.
//   (f)   nạp lại Excel rỗng cho báo cáo DRAFT có dữ liệu: cột đếm phải khớp
//         số dòng thật còn lại trong bảng, không bị ghi đè về 0.
//
// Chạy dưới with-test-db, DB scratch riêng, tự dọn (drop database khi đóng).
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import XLSX from 'xlsx';
import { scratch } from './support/scratch.mjs';
import { freePort } from './lib.mjs';
import { seedTestAccounts } from '../tools/fixture-data.mjs';

const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok });
  console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? `: ${detail}` : ''}`);
};

const work = mkdtempSync(join(tmpdir(), 'daily-numeric-'));
const s = await scratch({ port: await freePort(), prefix: 'daily_numeric' });
const base = s.base;

async function api(token, path, opts = {}) {
  const res = await fetch(`${base}${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text.slice(0, 300); }
  return { status: res.status, data };
}
async function login(email) {
  const r = await api(null, '/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password: 'admin123' }) });
  assert.equal(r.status, 200, `login ${email}: ${JSON.stringify(r.data)}`);
  return r.data.token;
}

const rows = async (sql, params = []) => (await s.db.query(sql, params)).rows;
const count = async (sql, params = []) => Number((await rows(sql, params))[0].n);

// Sheet C20-mini rỗng: đủ dòng để bộ đọc thấy sheet, nhưng không dòng nào rơi
// vào các dải 27-37 / 42-57 / 63-82 nên parse ra 0 work item/material/manpower.
const blank = () => { const r = Array(33).fill(null); r[32] = '.'; return r; };
function dailyBuffer(sheetName) {
  const grid = Array.from({ length: 85 }, blank);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(grid), sheetName);
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

async function uploadDaily(token, projectId, sheetName) {
  const fd = new FormData();
  fd.append('file', new Blob([dailyBuffer(sheetName)]), 'Bao cao cong viec.xlsx');
  const stagedRes = await fetch(`${base}/api/upload`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd });
  const staged = await stagedRes.json();
  assert.ok(staged.upload_id, `stage file: ${JSON.stringify(staged).slice(0, 300)}`);
  const cfg = await api(token, `/api/upload/${staged.upload_id}/configure`, {
    method: 'POST', body: JSON.stringify({ project_id: projectId, doc_type: 'daily_report' }),
  });
  assert.equal(cfg.status, 200, `configure: ${JSON.stringify(cfg.data).slice(0, 300)}`);
  const commit = await api(token, `/api/upload/${staged.upload_id}/commit`, { method: 'POST', body: '{}' });
  return { uploadId: staged.upload_id, cfg, commit };
}

try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  await seedTestAccounts(s.db);
  const admin = await login('admin@hbg.com');

  const project = await api(admin, '/api/projects', {
    method: 'POST', body: JSON.stringify({ code: `DAILY-NUM-${Date.now()}`, name_vi: 'Dự án kiểm biên số' }),
  });
  assert.equal(project.status, 201, JSON.stringify(project.data));
  const pid = project.data.id;
  const boq = await api(admin, `/api/projects/${pid}/construction/boq-items`, {
    method: 'POST', body: JSON.stringify({ code: 'NUM-1', description_vi: 'Bê tông', unit: 'm3', contract_qty: 10, unit_rate: 100 }),
  });
  assert.equal(boq.status, 201, JSON.stringify(boq.data));
  const boqId = boq.data.id;

  const mkReport = async (date) => {
    const r = await api(admin, `/api/projects/${pid}/daily-reports`, { method: 'POST', body: JSON.stringify({ report_date: date }) });
    assert.ok([200, 201].includes(r.status), `tạo báo cáo ${date}: ${r.status} ${JSON.stringify(r.data)}`);
    return r.data.id;
  };
  const reportId = await mkReport('2026-03-10');

  // ── (a) 0.00004 làm tròn về 0: 422, không 500, không ghi dòng ────────────
  const a = await api(admin, `/api/daily-reports/${reportId}/work-items`, {
    method: 'POST', body: JSON.stringify({ boq_item_id: boqId, qty: 0.00004 }),
  });
  check('(a) work item qty=0.00004 → 4xx (không 500)',
    a.status >= 400 && a.status < 500, `${a.status} ${JSON.stringify(a.data).slice(0, 120)}`);
  check('(a) work item qty=0.00004 → mã lỗi riêng',
    a.status === 422 && a.data?.code === 'INVALID_QTY', `code=${a.data?.code}`);
  check('(a) không có dòng work item / progress entry',
    await count('SELECT count(*)::int AS n FROM daily_work_items WHERE daily_report_id = $1', [reportId]) === 0
    && await count('SELECT count(*)::int AS n FROM progress_entries WHERE project_id = $1', [pid]) === 0);

  // ── (b) 0.0001 là biên còn sống: lưu đúng 4 chữ số ─────────────────────
  const b = await api(admin, `/api/daily-reports/${reportId}/work-items`, {
    method: 'POST', body: JSON.stringify({ boq_item_id: boqId, qty: 0.0001 }),
  });
  assert.equal(b.status, 201, `work item 0.0001: ${JSON.stringify(b.data)}`);
  const [bRow] = await rows('SELECT quantity::text AS q FROM daily_work_items WHERE id = $1', [b.data.id]);
  const [bEntry] = await rows('SELECT qty::text AS q FROM progress_entries WHERE id = $1', [b.data.progress_entry_id]);
  check('(b) work item qty=0.0001 → 201 và lưu đúng 0.0001',
    b.status === 201 && bRow.q === '0.0001' && bEntry.q === '0.0001', `daily=${bRow.q} progress=${bEntry.q}`);

  // ── (c) material / manpower cùng quy tắc biên ──────────────────────────
  const cMatBad = await api(admin, `/api/daily-reports/${reportId}/materials`, {
    method: 'POST', body: JSON.stringify({ name_vi: 'Vật tư A', quantity: 0.00004 }),
  });
  check('(c) material quantity=0.00004 → 4xx (không 500)',
    cMatBad.status >= 400 && cMatBad.status < 500, `${cMatBad.status} ${JSON.stringify(cMatBad.data).slice(0, 120)}`);
  check('(c) không lưu material 0.00004',
    await count('SELECT count(*)::int AS n FROM daily_materials WHERE daily_report_id = $1', [reportId]) === 0);
  const cMatOk = await api(admin, `/api/daily-reports/${reportId}/materials`, {
    method: 'POST', body: JSON.stringify({ name_vi: 'Vật tư A', quantity: 0.0001 }),
  });
  const [cMat] = cMatOk.status === 201
    ? await rows('SELECT quantity::numeric(18,4)::text AS q FROM daily_materials WHERE id = $1', [cMatOk.data.id])
    : [{ q: null }];
  check('(c) material quantity=0.0001 → 201 và lưu 0.0001', cMatOk.status === 201 && cMat.q === '0.0001', `${cMatOk.status} q=${cMat.q}`);

  const cMpBad = await api(admin, `/api/daily-reports/${reportId}/manpower`, {
    method: 'POST', body: JSON.stringify({ role_name_vi: 'Thợ chính', headcount: 0.00004 }),
  });
  check('(c) manpower headcount=0.00004 → 4xx (không 500)',
    cMpBad.status >= 400 && cMpBad.status < 500, `${cMpBad.status} ${JSON.stringify(cMpBad.data).slice(0, 120)}`);
  check('(c) không lưu manpower 0.00004',
    await count('SELECT count(*)::int AS n FROM daily_manpower WHERE daily_report_id = $1', [reportId]) === 0);
  const cMpOk = await api(admin, `/api/daily-reports/${reportId}/manpower`, {
    method: 'POST', body: JSON.stringify({ role_name_vi: 'Thợ chính', headcount: 1 }),
  });
  check('(c) manpower headcount=1 → 201', cMpOk.status === 201, `${cMpOk.status} ${JSON.stringify(cMpOk.data).slice(0, 120)}`);

  // ── (d) progress entry: POST + PATCH đều quantize trước khi kiểm/ghi ────
  const dCount = () => count('SELECT count(*)::int AS n FROM progress_entries WHERE project_id = $1', [pid]);
  const dBefore = await dCount();
  const dBad = await api(admin, `/api/projects/${pid}/construction/progress-entries`, {
    method: 'POST', body: JSON.stringify({ boq_item_id: boqId, entry_date: '2026-03-10', qty: 0.00004 }),
  });
  check('(d) POST progress entry qty=0.00004 → 422 (không 500)',
    dBad.status === 422 && dBad.data?.code === 'INVALID_QTY', `${dBad.status} code=${dBad.data?.code}`);
  check('(d) không ghi progress entry 0.00004', await dCount() === dBefore);
  const dOk = await api(admin, `/api/projects/${pid}/construction/progress-entries`, {
    method: 'POST', body: JSON.stringify({ boq_item_id: boqId, entry_date: '2026-03-10', qty: 0.0001 }),
  });
  assert.equal(dOk.status, 201, `progress entry 0.0001: ${JSON.stringify(dOk.data)}`);
  const [dSaved] = await rows('SELECT qty::text AS q FROM progress_entries WHERE id = $1', [dOk.data.id]);
  check('(d) POST progress entry qty=0.0001 → lưu 0.0001', dSaved.q === '0.0001', `q=${dSaved.q}`);
  const dPatchBad = await api(admin, `/api/progress-entries/${dOk.data.id}`, {
    method: 'PATCH', body: JSON.stringify({ qty: 0.00004 }),
  });
  const [dAfterBad] = await rows('SELECT qty::text AS q FROM progress_entries WHERE id = $1', [dOk.data.id]);
  check('(d) PATCH progress entry qty=0.00004 → 422 và giữ nguyên giá trị',
    dPatchBad.status === 422 && dPatchBad.data?.code === 'INVALID_QTY' && dAfterBad.q === '0.0001',
    `${dPatchBad.status} code=${dPatchBad.data?.code} q=${dAfterBad.q}`);
  const dPatchOk = await api(admin, `/api/progress-entries/${dOk.data.id}`, {
    method: 'PATCH', body: JSON.stringify({ qty: 0.0002 }),
  });
  const [dAfterOk] = await rows('SELECT qty::text AS q FROM progress_entries WHERE id = $1', [dOk.data.id]);
  check('(d) PATCH progress entry qty=0.0002 → 200 và lưu 0.0002',
    dPatchOk.status === 200 && dAfterOk.q === '0.0002', `${dPatchOk.status} q=${dAfterOk.q}`);

  // ── (e) occurred_at ngày không tồn tại không được cuộn sang ngày khác ───
  const stamp = Date.now();
  const eBad = await api(admin, `/api/projects/${pid}/quality/hse-incidents`, {
    method: 'POST',
    body: JSON.stringify({ code: `HS-BAD-${stamp}`, title_vi: 'Thử ngày sai', occurred_at: '2026-02-31T10:00:00+07:00' }),
  });
  check('(e) occurred_at=2026-02-31 → 422',
    eBad.status === 422 && eBad.data?.code === 'DATE_INVALID', `${eBad.status} code=${eBad.data?.code}`);
  check('(e) không tạo sự cố với ngày không tồn tại',
    await count("SELECT count(*)::int AS n FROM hse_incidents WHERE project_id = $1 AND title_vi = 'Thử ngày sai'", [pid]) === 0);
  const eOk = await api(admin, `/api/projects/${pid}/quality/hse-incidents`, {
    method: 'POST',
    body: JSON.stringify({ code: `HS-OK-${stamp}`, title_vi: 'Thử ngày đúng', occurred_at: '2026-02-28T10:00:00+07:00' }),
  });
  assert.equal(eOk.status, 201, `sự cố ngày đúng: ${JSON.stringify(eOk.data)}`);
  const [eRow] = await rows('SELECT occurred_at FROM hse_incidents WHERE id = $1', [eOk.data.id]);
  check('(e) occurred_at hợp lệ vẫn nhận và giữ đúng instant',
    new Date(eRow.occurred_at).toISOString() === '2026-02-28T03:00:00.000Z',
    new Date(eRow.occurred_at).toISOString());

  // ── (f) nạp lại Excel rỗng không ghi đè cột đếm ─────────────────────────
  const reportF = await mkReport('2026-03-11');
  const addWork = await api(admin, `/api/daily-reports/${reportF}/work-items`, {
    method: 'POST', body: JSON.stringify({ boq_item_id: boqId, qty: 2 }),
  });
  assert.equal(addWork.status, 201, JSON.stringify(addWork.data));
  const addMat = await api(admin, `/api/daily-reports/${reportF}/materials`, {
    method: 'POST', body: JSON.stringify({ name_vi: 'Vật tư F', quantity: 3 }),
  });
  assert.equal(addMat.status, 201, JSON.stringify(addMat.data));
  const addMp = await api(admin, `/api/daily-reports/${reportF}/manpower`, {
    method: 'POST', body: JSON.stringify({ role_name_vi: 'Thợ F', headcount: 4 }),
  });
  assert.equal(addMp.status, 201, JSON.stringify(addMp.data));
  const actual = async () => ({
    work: await count('SELECT count(*)::int AS n FROM daily_work_items WHERE daily_report_id = $1', [reportF]),
    materials: await count('SELECT count(*)::int AS n FROM daily_materials WHERE daily_report_id = $1', [reportF]),
    manpower: await count('SELECT count(*)::int AS n FROM daily_manpower WHERE daily_report_id = $1', [reportF]),
  });
  const beforeF = await actual();
  const reupload = await uploadDaily(admin, pid, '11.03.2026');
  const [reportRow] = await rows('SELECT work_items_count, materials_count, manpower_count FROM daily_reports WHERE id = $1', [reportF]);
  const afterF = await actual();
  const counters = { work: Number(reportRow.work_items_count), materials: Number(reportRow.materials_count), manpower: Number(reportRow.manpower_count) };
  check('(f) sheet rỗng: bảng vẫn còn 1 work/1 material/1 manpower',
    reupload.commit.status === 200 && JSON.stringify(afterF) === JSON.stringify(beforeF),
    `commit=${reupload.commit.status} before=${JSON.stringify(beforeF)} after=${JSON.stringify(afterF)}`);
  check('(f) cột đếm khớp số dòng thật, không bị ghi đè 0',
    JSON.stringify(counters) === JSON.stringify(afterF) && counters.work === 1 && counters.materials === 1 && counters.manpower === 1,
    `counters=${JSON.stringify(counters)} actual=${JSON.stringify(afterF)}`);

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n=== Daily numeric guard: ${checks.length - failed.length}/${checks.length} PASS ===\n`);
  if (failed.length) {
    console.log('FAILED:', failed.map((f) => f.name));
    process.exitCode = 1;
  }
} finally {
  await s.close();
  rmSync(work, { recursive: true, force: true });
}
