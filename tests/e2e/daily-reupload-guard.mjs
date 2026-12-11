// Nạp lại Excel báo cáo ngày không được phá dữ liệu đã duyệt.
//
// Ba lỗ được đo ở đây (xem FIX-D):
//   D1  commit() ghi đè báo cáo SUBMITTED/APPROVED và xoá dòng con đã có
//       progress_entry_id (progress entry mất liên kết nguồn).
//   D2  `status <> 'CLOSED'` trả NULL khi status NULL ⇒ dòng NULL không khớp
//       conflictWhere/unique index và bị nhân bản.
//   D3  tổng hợp nhân lực (manpower-loading, rollup, danh sách báo cáo) vẫn
//       tính báo cáo đã huỷ (CLOSED).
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

const work = mkdtempSync(join(tmpdir(), 'daily-reupload-'));
const s = await scratch({ port: await freePort(), prefix: 'daily_reupload' });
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

// File Excel C20-mini: một sheet đặt tên theo ngày, các dải dòng cố định.
// readSheet bỏ dòng trắng hoàn toàn (blankrows:false) nên mọi dòng phải có
// một ký tự lấp ở cột 32 (không bộ phân tích nào đọc quá cột 31).
const blank = () => { const r = Array(33).fill(null); r[32] = '.'; return r; };
function dailyBuffer(sheetName, { empty = false } = {}) {
  const grid = Array.from({ length: 85 }, blank);
  if (empty) {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(grid), sheetName);
    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  }
  grid[1][24] = 'Người lập';
  grid[27][0] = 1; grid[27][1] = 'HẠNG MỤC A';
  grid[28][7] = 1; grid[28][8] = 'CÔNG TÁC A1'; grid[28][10] = 2;
  grid[42][7] = 1; grid[42][8] = 'VẬT TƯ A';
  grid[63][10] = 'Thợ chính'; grid[63][19] = 10; grid[63][25] = 5; grid[63][31] = 1;
  grid[64][0] = 1; grid[64][2] = 5;
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(grid), sheetName);
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

async function uploadDaily(token, projectId, sheetName, opts = {}) {
  const fd = new FormData();
  fd.append('file', new Blob([dailyBuffer(sheetName, opts)]), 'Bao cao cong viec.xlsx');
  const stagedRes = await fetch(`${base}/api/upload`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd });
  const staged = await stagedRes.json();
  assert.ok(staged.upload_id, `stage file: ${JSON.stringify(staged).slice(0, 300)}`);
  const cfg = await api(token, `/api/upload/${staged.upload_id}/configure`, {
    method: 'POST', body: JSON.stringify({ project_id: projectId, doc_type: 'daily_report' }),
  });
  assert.equal(cfg.status, 200, `configure: ${JSON.stringify(cfg.data).slice(0, 300)}`);
  const cmt = await api(token, `/api/upload/${staged.upload_id}/commit`, { method: 'POST', body: '{}' });
  return { uploadId: staged.upload_id, cfg, commit: cmt };
}

const rows = async (sql, params = []) => (await s.db.query(sql, params)).rows;
const reportsOn = (pid, date) => rows('SELECT * FROM daily_reports WHERE project_id = $1 AND report_date = $2 ORDER BY id', [pid, date]);
const childCounts = async (reportId) => {
  const one = async (t) => Number((await rows(`SELECT count(*)::int AS n FROM ${t} WHERE daily_report_id = $1`, [reportId]))[0].n);
  return { work: await one('daily_work_items'), materials: await one('daily_materials'), manpower: await one('daily_manpower'), acceptance: await one('daily_acceptance') };
};
const sameCounts = (a, b) => Object.keys(a).every((k) => a[k] === b[k]);

try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  await seedTestAccounts(s.db);
  const admin = await login('admin@hbg.com');
  const pm = await login('pm@hbg.com');

  const project = await api(admin, '/api/projects', {
    method: 'POST', body: JSON.stringify({ code: `DAILY-RU-${Date.now()}`, name_vi: 'Dự án nạp lại báo cáo ngày' }),
  });
  assert.equal(project.status, 201, JSON.stringify(project.data));
  const pid = project.data.id;
  const zone = await api(admin, `/api/projects/${pid}/zones`, {
    method: 'POST', body: JSON.stringify({ code: 'Z1', name_vi: 'Khu 1' }),
  });
  assert.ok([200, 201].includes(zone.status), `zone: ${zone.status} ${JSON.stringify(zone.data)}`);
  const pmUser = (await rows("SELECT id FROM users WHERE email = 'pm@hbg.com'"))[0];
  await api(admin, `/api/projects/${pid}/members`, { method: 'POST', body: JSON.stringify({ user_id: pmUser.id }) });

  // ── D1a: nạp lại báo cáo DRAFT thay dòng; báo cáo APPROVED thì không ──────
  const dateA = '2026-01-15';
  const first = await uploadDaily(admin, pid, '15.01.2026');
  check('D1: nạp lần đầu → 200', first.commit.status === 200, `${first.commit.status} status=${first.commit.data?.status}`);
  const [reportA] = await reportsOn(pid, dateA);
  assert.ok(reportA, 'báo cáo ngày A phải được tạo');
  const c1 = await childCounts(reportA.id);
  check('D1: nạp lần đầu có dòng con', c1.work === 2 && c1.materials === 1 && c1.manpower === 1 && c1.acceptance === 1, JSON.stringify(c1));

  const oldWorkIds = (await rows('SELECT id FROM daily_work_items WHERE daily_report_id = $1 ORDER BY id', [reportA.id])).map((r) => r.id);
  const second = await uploadDaily(admin, pid, '15.01.2026');
  const c2 = await childCounts(reportA.id);
  const newWorkIds = (await rows('SELECT id FROM daily_work_items WHERE daily_report_id = $1 ORDER BY id', [reportA.id])).map((r) => r.id);
  check('D1: nạp lại khi DRAFT → 200', second.commit.status === 200, `${second.commit.status}`);
  check('D1: nạp lại khi DRAFT thay đúng dòng con', sameCounts(c1, c2) && !newWorkIds.some((id) => oldWorkIds.includes(id)), `before=${JSON.stringify(c1)} after=${JSON.stringify(c2)}`);

  // Duyệt báo cáo A: admin trình, PM duyệt (không tự duyệt).
  const submitted = await api(admin, `/api/daily-reports/${reportA.id}/submit`, { method: 'POST' });
  assert.equal(submitted.status, 200, `submit: ${JSON.stringify(submitted.data)}`);
  const approved = await api(pm, `/api/daily-reports/${reportA.id}/approve`, { method: 'POST' });
  assert.equal(approved.status, 200, `approve: ${JSON.stringify(approved.data)}`);
  assert.equal(approved.data.status, 'APPROVED');

  const beforeLock = await childCounts(reportA.id);
  const workIdsBeforeLock = (await rows('SELECT id FROM daily_work_items WHERE daily_report_id = $1 ORDER BY id', [reportA.id])).map((r) => r.id);
  const auditBefore = Number((await rows("SELECT count(*)::int AS n FROM audit_log WHERE resource_type = 'daily_report' AND resource_id = $1", [reportA.id]))[0].n);
  const relock = await uploadDaily(admin, pid, '15.01.2026');
  const afterLock = await childCounts(reportA.id);
  const workIdsAfterLock = (await rows('SELECT id FROM daily_work_items WHERE daily_report_id = $1 ORDER BY id', [reportA.id])).map((r) => r.id);
  const auditAfter = Number((await rows("SELECT count(*)::int AS n FROM audit_log WHERE resource_type = 'daily_report' AND resource_id = $1", [reportA.id]))[0].n);
  check('D1: nạp lại báo cáo APPROVED → 409 DAILY_REPORT_LOCKED',
    relock.commit.status === 409 && relock.commit.data?.code === 'DAILY_REPORT_LOCKED',
    `${relock.commit.status} code=${relock.commit.data?.code}`);
  check('D1: bị chặn trước khi xoá dòng con',
    sameCounts(beforeLock, afterLock) && workIdsBeforeLock.join(',') === workIdsAfterLock.join(','),
    `before=${JSON.stringify(beforeLock)} after=${JSON.stringify(afterLock)} ids ${workIdsBeforeLock.join(',')} → ${workIdsAfterLock.join(',')}`);
  check('D1: không có bản ghi audit ghi đè', auditBefore === auditAfter, `${auditBefore} → ${auditAfter}`);

  // ── D1b: dòng work item đã có progress_entry_id không bị xoá ─────────────
  const dateB = '2026-01-17';
  await uploadDaily(admin, pid, '17.01.2026');
  const [reportB] = await reportsOn(pid, dateB);
  assert.ok(reportB);
  const boq = await api(admin, `/api/projects/${pid}/construction/boq-items`, {
    method: 'POST', body: JSON.stringify({ code: 'RU-1', description_vi: 'Bê tông', unit: 'm3', contract_qty: 10, unit_rate: 10 }),
  });
  assert.equal(boq.status, 201, JSON.stringify(boq.data));
  const wi = await api(admin, `/api/daily-reports/${reportB.id}/work-items`, {
    method: 'POST', body: JSON.stringify({ boq_item_id: boq.data.id, qty: 3 }),
  });
  assert.equal(wi.status, 201, JSON.stringify(wi.data));
  const linkedId = wi.data.id;
  const entryId = wi.data.progress_entry_id;
  assert.ok(entryId, 'work item nhập từ app phải có progress_entry_id');
  const reB = await uploadDaily(admin, pid, '17.01.2026');
  const linkedAfter = await rows('SELECT id, progress_entry_id FROM daily_work_items WHERE id = $1', [linkedId]);
  const entryAfter = await rows('SELECT id FROM progress_entries WHERE id = $1', [entryId]);
  check('D1: nạp lại khi DRAFT giữ dòng đã có progress entry',
    reB.commit.status === 200 && linkedAfter.length === 1 && Number(linkedAfter[0].progress_entry_id) === Number(entryId) && entryAfter.length === 1,
    `commit=${reB.commit.status} work_item=${JSON.stringify(linkedAfter)} progress_entry=${entryAfter.length}`);

  // ── D2: mỗi ngày một báo cáo sống; index một phần chặn bản trùng ──────────
  // Ca cũ chèn thẳng `status NULL` rồi đòi index chặn dòng NULL thứ hai. Từ
  // 9999ca `daily_reports.status` là NOT NULL (dòng NULL đã backfill về
  // DRAFT/CLOSED), nên ca đó không còn dựng được. Bất biến thay thế: không tồn
  // tại dòng NULL, nạp lại cùng ngày không nhân bản, và index một phần vẫn là
  // chốt cuối (CLOSED không chiếm ngày, dòng sống thứ hai bị chặn).
  const dateC = '2026-01-18';
  const nullC = Number((await rows('SELECT count(*)::int AS n FROM daily_reports WHERE status IS NULL'))[0].n);
  check('D2: không còn dòng daily_reports.status NULL', nullC === 0, `rows=${nullC}`);

  const createdC = await api(admin, `/api/projects/${pid}/daily-reports`, { method: 'POST', body: JSON.stringify({ report_date: dateC }) });
  assert.ok([200, 201].includes(createdC.status), `tạo báo cáo ngày C: ${JSON.stringify(createdC.data)}`);
  const d2 = await uploadDaily(admin, pid, '18.01.2026');
  const rowsC = await reportsOn(pid, dateC);
  const liveC = rowsC.filter((r) => r.status !== 'CLOSED');
  check('D2: nạp lại ngày đã có báo cáo DRAFT → không nhân bản, không 500',
    d2.commit.status === 200 && rowsC.length === 1 && liveC.length === 1 && Number(liveC[0].id) === Number(createdC.data.id),
    `commit=${d2.commit.status} rows=${JSON.stringify(rowsC.map((r) => ({ id: r.id, status: r.status })))} created=${createdC.data.id}`);

  // Index một phần `WHERE status IS DISTINCT FROM 'CLOSED'`: dòng CLOSED không
  // chiếm ngày nên cùng ngày có thể có CLOSED + DRAFT; dòng sống thứ hai thì bị chặn.
  await s.db.query(
    "INSERT INTO daily_reports (project_id, report_date, status, voided_at, void_reason) VALUES ($1, $2, 'CLOSED', now(), 'D2: dòng đã huỷ')",
    [pid, dateC],
  );
  const rowsC2 = await reportsOn(pid, dateC);
  check('D2: dòng CLOSED cùng ngày không bị index chặn (CLOSED + DRAFT = 2 dòng)',
    rowsC2.length === 2 && rowsC2.filter((r) => r.status !== 'CLOSED').length === 1,
    JSON.stringify(rowsC2.map((r) => ({ id: r.id, status: r.status }))));

  let indexRejected = false;
  const client = await s.db.connect();
  try {
    await client.query('BEGIN');
    await client.query("INSERT INTO daily_reports (project_id, report_date, status) VALUES ($1, $2, 'DRAFT')", [pid, dateC]);
  } catch (e) {
    indexRejected = e.code === '23505';
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
  check('D2: unique index chặn dòng sống thứ hai cùng ngày (23505)', indexRejected, String(indexRejected));

  // ── N6 (vòng 5): nạp sheet rỗng vào báo cáo DRAFT không được ghi đè cột đếm ──
  const dateE = '2026-01-21';
  await uploadDaily(admin, pid, '21.01.2026');
  const [reportE] = await reportsOn(pid, dateE);
  assert.ok(reportE);
  const countsE1 = await childCounts(reportE.id);
  const emptyCommit = await uploadDaily(admin, pid, '21.01.2026', { empty: true });
  const [reportE2] = await reportsOn(pid, dateE);
  const countsE2 = await childCounts(reportE2.id);
  check('N6: nạp sheet rỗng không xoá dòng con',
    sameCounts(countsE1, countsE2), `before=${JSON.stringify(countsE1)} after=${JSON.stringify(countsE2)}`);
  check('N6: cột đếm khớp số dòng thật sau nạp rỗng',
    Number(reportE2.work_items_count) === countsE2.work && Number(reportE2.materials_count) === countsE2.materials
    && Number(reportE2.manpower_count) === countsE2.manpower && Number(reportE2.acceptance_count) === countsE2.acceptance,
    `counters=${reportE2.work_items_count}/${reportE2.materials_count}/${reportE2.manpower_count}/${reportE2.acceptance_count} commit=${emptyCommit.commit.status}`);

  // ── D3: tổng hợp nhân lực không tính báo cáo CLOSED ─────────────────────
  const dateD = '2026-01-19';
  const dr = await api(admin, `/api/projects/${pid}/daily-reports`, { method: 'POST', body: JSON.stringify({ report_date: dateD }) });
  assert.ok([200, 201].includes(dr.status), JSON.stringify(dr.data));
  const reportD = dr.data.id;
  const totals = async () => {
    const loading = await api(admin, `/api/projects/${pid}/manpower-loading?weeks=52`);
    const rollup = await api(admin, `/api/manpower/rollup?from=2026-01-01&to=2026-12-31&project_id=${pid}`);
    const list = await api(admin, `/api/projects/${pid}/daily-reports`);
    const rowD = (list.data || []).find((r) => Number(r.id) === Number(reportD));
    return {
      loading: loading.data?.total?.average_daily_workforce ?? null,
      rollup: (rollup.data?.rows || []).reduce((n, r) => n + Number(r.total_workers || 0), 0),
      list: rowD ? Number(rowD.manpower_total || 0) : null,
    };
  };
  // Mốc: các báo cáo phía trên đã có manpower riêng, nên đo **tương đối**:
  // sau khi huỷ, tổng phải quay về đúng mốc trước khi tạo báo cáo D.
  const baseline = await totals();
  const mp = await api(admin, `/api/daily-reports/${reportD}/manpower`, {
    method: 'POST', body: JSON.stringify({ role_name_vi: 'Thợ chính', headcount: 7 }),
  });
  assert.equal(mp.status, 201, JSON.stringify(mp.data));
  const withD = await totals();
  const voided = await api(admin, `/api/daily-reports/${reportD}/void`, { method: 'POST', body: JSON.stringify({ reason: 'Nhập nhầm ngày' }) });
  assert.equal(voided.status, 200, JSON.stringify(voided.data));
  assert.equal(voided.data.status, 'CLOSED');
  const afterVoid = await totals();
  check('D3: manpower-loading không tính báo cáo CLOSED',
    withD.loading !== baseline.loading && afterVoid.loading === baseline.loading,
    `baseline=${baseline.loading} có báo cáo=${withD.loading} sau huỷ=${afterVoid.loading}`);
  check('D3: rollup không tính báo cáo CLOSED',
    withD.rollup === baseline.rollup + 7 && afterVoid.rollup === baseline.rollup,
    `baseline=${baseline.rollup} có báo cáo=${withD.rollup} sau huỷ=${afterVoid.rollup}`);
  check('D3: danh sách báo cáo không tính manpower của báo cáo CLOSED',
    withD.list === 7 && afterVoid.list === 0,
    `có báo cáo=${withD.list} sau huỷ=${afterVoid.list}`);

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n=== Daily re-upload guard: ${checks.length - failed.length}/${checks.length} PASS ===\n`);
  if (failed.length) {
    console.log('FAILED:', failed.map((f) => f.name));
    process.exitCode = 1;
  }
} finally {
  await s.close();
  rmSync(work, { recursive: true, force: true });
}
