import '../tools/require-test-target.mjs';
// Quyet dinh solo 2026-10-11 (DATA_DECISIONS_REQUIRED muc 1 + 12).
// Chay duoi harness:
//   node scripts/with-test-db.mjs --task SOLO -- node tests/e2e/solo-decisions.mjs
//
// Muc 1 (B'): trung khoa nghiep vu trong CUNG file van ghi (dong sau thang,
// de file sua ghi de duoc) nhung phai bao ro trong report (duplicate_rows +
// warnings), khong ghi de im lang. Muc 12 (C): unique mot phan
// (tenant_id, code) WHERE status='ACTIVE' — trung ma khi dang dung tra 409,
// an ban ghi cu (INACTIVE) roi tao lai ma do duoc 201.
import pg from 'pg';
import { classifyWorkbook, aggregateRefusal } from '../../backend/src/lib/aggregate-workbook.js';
import { commit as commitConstruction } from '../../backend/src/services/ingest/construction_schedule.js';
import { commit as commitShop } from '../../backend/src/services/ingest/shop_drawing.js';
import { commit as commitMaterial } from '../../backend/src/services/ingest/material_supply.js';

const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const TAG = `SOLO-${nonce.slice(0, 6).toUpperCase()}`;
let pass = 0, fail = 0;
const ok = (cond, msg, extra = '') => {
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}${extra ? ' ' + String(extra).slice(0, 200) : ''}`);
};

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const login = await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
})).json();
const H = { Authorization: `Bearer ${login.token}`, 'Content-Type': 'application/json' };
const api = (m, p, b) => fetch(`${BASE}${p}`, { method: m, headers: H, body: b ? JSON.stringify(b) : undefined })
  .then(async (r) => ({ s: r.status, j: await r.json().catch(() => null) }));

let pid = null;
try {
  // ---- 0. Aggregate guard van con (muc 2, phuong an A) ----
  const agg = classifyWorkbook({ originalFilename: 'Tiến độ thi công tổng thể các khu vực.xlsx', parsedRows: 48, sheetNames: ['Tổng thể'] });
  ok(agg.aggregate === true, 'workbook tong hop van bi chan (classify)');
  ok(aggregateRefusal({ originalFilename: 'Tiến độ thi công tổng thể các khu vực.xlsx', parsedRows: 48, sheetNames: ['Tổng thể'] })?.skipped === 'aggregate', 'aggregateRefusal tra skipped=aggregate');
  const normal = classifyWorkbook({ originalFilename: 'TĐ BOH.xlsx', parsedRows: 122, sheetNames: ['BOH'] });
  ok(normal.aggregate === false && aggregateRefusal({ originalFilename: 'TĐ BOH.xlsx', parsedRows: 122, sheetNames: ['BOH'] }) === null, 'file thuong khong bi chan');

  // ---- 1. Du an scratch cho commit truc tiep ----
  const created = await api('POST', '/api/projects', { code: `${TAG}-P`, name_vi: `Solo ${TAG}` });
  ok(created.s === 200 || created.s === 201, `tao du an scratch (${created.s})`);
  pid = created.j?.id;
  ok(Number.isInteger(pid), `du an co id (${pid})`);

  // ---- 2. Construction: 2 dong trung khoa ----
  const cRow = (name) => ({
    rowIndex: 1, level_roman: 'I', level_arabic: 1, sublevel: 0, ordinal: 1,
    wbs_code: 'I.1', name_vi: name, name_en: null, progress_pct: 0, source_status: null,
    plan_start_date: '2026-01-01', actual_start_date: null, plan_end_date: '2026-01-05',
    actual_end_date: null, plan_duration_days: 4,
  });
  const cRep = await commitConstruction({ sheets: [{ sheet: 'SOLO', rows: [cRow('Ban dau'), cRow('Ban sau')] }] }, pid, 'BOH');
  ok(cRep.ok === 2 && cRep.errors === 0, `construction ghi ca 2 dong (ok=${cRep.ok}, errors=${cRep.errors})`);
  ok(cRep.duplicate_rows === 1, `construction bao 1 dong lap (duplicate_rows=${cRep.duplicate_rows})`);
  ok(Array.isArray(cRep.warnings) && cRep.warnings.length === 1 && cRep.warnings[0].kind === 'duplicate-key', 'construction co warning duplicate-key');
  ok(!('_dupSeen' in JSON.parse(JSON.stringify(cRep))), 'report sach _dupSeen khi serialize');
  const cDb = await owner.query(`SELECT COUNT(*)::int AS n, MAX(name_vi) AS name FROM construction_schedule_items WHERE project_id = $1`, [pid]);
  ok(cDb.rows[0].n === 1 && cDb.rows[0].name === 'Ban sau', `DB chi 1 dong, dong sau thang (${cDb.rows[0].n}, ${cDb.rows[0].name})`);

  // ---- 3. Shop: 2 dong trung drawing_code ----
  const sRow = (name) => ({
    rowIndex: 1, drawing_code: `${TAG}-D1`, name_vi: name, name_en: null, progress_pct: 0,
    planned_submit_date: null, actual_submit_date: null,
    bql_l1_response: null, bql_l1_date: null, bql_l1_comment: null,
    bql_l2_response: null, bql_l2_date: null, bql_l2_comment: null,
    bql_l3_response: null, bql_l3_date: null, bql_l3_comment: null,
    bql_l4_response: null, bql_l4_date: null, bql_l4_comment: null,
    bql_l5_response: null, bql_l5_date: null, bql_l5_comment: null,
    rs1_planned_date: null, rs1_actual_date: null, rs2_planned_date: null, rs2_actual_date: null,
    approval_date: null,
  });
  const sRep = await commitShop({ sheets: [{ sheet: 'SOLO', rows: [sRow('A'), sRow('B')] }] }, pid, 'BOH');
  ok(sRep.ok === 2 && sRep.errors === 0 && sRep.duplicate_rows === 1, `shop bao lap (ok=${sRep.ok}, dup=${sRep.duplicate_rows})`);
  const sDb = await owner.query(`SELECT COUNT(*)::int AS n FROM shop_drawings WHERE project_id = $1`, [pid]);
  ok(sDb.rows[0].n === 1, `shop DB chi 1 dong (${sDb.rows[0].n})`);

  // ---- 4. Material: 2 dong trung ref_code ----
  const mRow = () => ({ rowIndex: 1, ref_code: `${TAG}-M1`, description: 'Solo mat', batches: [], status: 'moi' });
  const mRep = await commitMaterial({ sheets: [{ sheet: 'SOLO', rows: [mRow(), mRow()] }] }, pid, 'BOH');
  ok(mRep.ok === 2 && mRep.errors === 0 && mRep.duplicate_rows === 1, `material bao lap (ok=${mRep.ok}, dup=${mRep.duplicate_rows})`);
  const mDb = await owner.query(`SELECT COUNT(*)::int AS n FROM materials WHERE project_id = $1`, [pid]);
  ok(mDb.rows[0].n === 1, `material DB chi 1 dong (${mDb.rows[0].n})`);

  // ---- 5. Unique mot phan (muc 12): trung ma ACTIVE 409, an roi tao lai 201 ----
  const v1 = await api('POST', '/api/master-data/vendors', { code: `${TAG}-V1`, name: 'Solo NCC 1' });
  ok(v1.s === 200 || v1.s === 201, `tao vendor (${v1.s})`);
  const vDup = await api('POST', '/api/master-data/vendors', { code: `${TAG}-V1`, name: 'Solo NCC trung' });
  ok(vDup.s === 409, `trung ma khi dang dung tra 409 (got ${vDup.s})`);
  const vHide = await api('PATCH', `/api/master-data/vendors/${v1.j?.id}`, { status: 'INACTIVE' });
  ok(vHide.s === 200, `an vendor cu (${vHide.s})`);
  const vAgain = await api('POST', '/api/master-data/vendors', { code: `${TAG}-V1`, name: 'Solo NCC moi' });
  ok(vAgain.s === 200 || vAgain.s === 201, `tao lai ma sau khi an duoc (${vAgain.s})`);

  // ---- 6. Index ton tai that ----
  const idx = await owner.query(`SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname LIKE '%_code_active_uq' ORDER BY 1`);
  const names = idx.rows.map((r) => r.indexname).sort().join(',');
  ok(names === 'cost_codes_code_active_uq,resources_code_active_uq,teams_code_active_uq,vendors_code_active_uq,workers_code_active_uq', `du 5 partial index (${names})`);
} catch (e) {
  ok(false, `exception: ${e.message}`);
} finally {
  // Don: chi dong co TAG, tren DB scratch dung mot lan.
  try {
    if (pid) {
      await owner.query(`DELETE FROM work_items WHERE project_id = $1`, [pid]);
      await owner.query(`DELETE FROM construction_schedule_items WHERE project_id = $1`, [pid]);
      await owner.query(`DELETE FROM shop_drawings WHERE project_id = $1`, [pid]);
      await owner.query(`DELETE FROM materials WHERE project_id = $1`, [pid]);
      await owner.query(`DELETE FROM zones WHERE project_id = $1`, [pid]);
      await owner.query(`DELETE FROM projects WHERE id = $1`, [pid]);
    }
    await owner.query(`DELETE FROM vendors WHERE code LIKE '${TAG}%'`);
    const left = await owner.query(`SELECT
      (SELECT COUNT(*) FROM construction_schedule_items WHERE project_id = $1) +
      (SELECT COUNT(*) FROM shop_drawings WHERE project_id = $1) +
      (SELECT COUNT(*) FROM materials WHERE project_id = $1) +
      (SELECT COUNT(*) FROM vendors WHERE code LIKE '${TAG}%') AS n`, [pid || -1]);
    ok(Number(left.rows[0].n) === 0, `don sach fixture (${left.rows[0].n})`);
  } catch (e) {
    ok(false, `don that bai: ${e.message}`);
  }
  await owner.end();
}

console.log(fail ? `\n${fail} FAILURE(S)` : '\nALL PASS');
process.exit(fail ? 1 : 0);
