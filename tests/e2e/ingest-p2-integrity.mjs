import '../tools/require-test-target.mjs';
// P2 — toàn vẹn ingest/upload: chín lỗi ở BUG_REPORT_FULL_VI.md mục 5.6 (và 3.3/3.5/3.6).
// Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T21 -- node tests/e2e/ingest-p2-integrity.mjs
//
// Mỗi khối ứng với một lỗi và phải có thể ĐỎ: khẳng định đo hành vi thật
// (giá trị trả về, số dòng trong DB, HTTP status), không bám nhãn hiển thị.
import { deflateRawSync } from 'node:zlib';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import XLSX from 'xlsx';
import { api, loginAs, auth, ok, summary, BASE } from './lib.mjs';
import { cleanupProjectsOnExit, cleanupRowsOnExit } from './lib-cleanup.mjs';
import { seedTestAccounts } from '../tools/fixture-data.mjs';
import { toDate, toFloat } from '../../backend/src/lib/excel.js';
import { classifyWorkbook } from '../../backend/src/lib/aggregate-workbook.js';
import { commit as commitProjectLevel } from '../../backend/src/services/ingest/project_level.js';
import { parse as parseDaily, commit as commitDaily } from '../../backend/src/services/ingest/daily_report.js';
import { commit as commitPaymentAr } from '../../backend/src/services/ingest/payment_ar.js';
import { commit as commitBusinessProcess } from '../../backend/src/services/ingest/business_process.js';
import { storage } from '../../backend/src/lib/storage.js';
import { closeDb } from '../../backend/src/db/index.js';

const ts = Date.now();
const CODE = `P2-INT-${ts}`;
// Dọn nếu bài dừng giữa chừng (process.exit không chạy finally).
cleanupProjectsOnExit(['P2-INT-%'], { label: 'ingest-p2-integrity' });
cleanupRowsOnExit([
  ['business_process_steps', `process_id IN (SELECT id FROM business_processes WHERE code LIKE 'p2-int-bp-%')`],
  ['business_processes', `code LIKE 'p2-int-bp-%'`],
], { label: 'ingest-p2-integrity-bp' });

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tmp = mkdtempSync(join(tmpdir(), 'p2-int-'));
let bombUploadKeys = [];

try {
  // ------------------------------------------------------------------
  // Lỗi 4: toFloat phải hiểu dấu phân cách, không tự cắt.
  // ------------------------------------------------------------------
  ok(toFloat('1.234,5') === 1234.5, `toFloat('1.234,5') = ${toFloat('1.234,5')} (mong 1234.5)`);
  ok(toFloat('1,234.5') === 1234.5, `toFloat('1,234.5') = ${toFloat('1,234.5')} (mong 1234.5)`);
  ok(toFloat('1 234,5') === 1234.5, `toFloat('1 234,5') = ${toFloat('1 234,5')} (mong 1234.5)`);
  ok(toFloat('1,5') === 1.5 && toFloat('1234.5') === 1234.5 && toFloat('.5') === 0.5, `toFloat giữ số thường (1,5 → ${toFloat('1,5')}, 1234.5 → ${toFloat('1234.5')}, .5 → ${toFloat('.5')})`);
  ok(toFloat('1.234') === null, `toFloat('1.234') mơ hồ nên từ chối, got ${toFloat('1.234')}`);

  // ------------------------------------------------------------------
  // Lỗi 9: toDate hiểu ISO và không lệch ngày theo múi giờ.
  // ------------------------------------------------------------------
  ok(toDate('2026-01-15') === '2026-01-15', `toDate('2026-01-15') = ${toDate('2026-01-15')}`);
  ok(toDate('15/01/2026') === '2026-01-15', `toDate('15/01/2026') = ${toDate('15/01/2026')}`);
  ok(toDate('15/01/26') === null, `toDate('15/01/26') = ${toDate('15/01/26')} (mong null)`);
  ok(toDate('2026-02-30') === null, `toDate('2026-02-30') = ${toDate('2026-02-30')} (mong null, không đoán)`, );
  const localMidnight = new Date(2026, 0, 15);
  ok(toDate(localMidnight) === '2026-01-15', `toDate(Date local 15/01) = ${toDate(localMidnight)} (TZ=${process.env.TZ || 'local'})`);
  const utcMidnight = new Date(Date.UTC(2026, 0, 15));
  ok(toDate(utcMidnight) === '2026-01-15', `toDate(Date UTC 15/01) = ${toDate(utcMidnight)}`);

  // ------------------------------------------------------------------
  // Lỗi 5: file chi tiết *-01.xlsx không được coi là aggregate.
  // ------------------------------------------------------------------
  ok(classifyWorkbook({ originalFilename: 'BTE-SHOP-01.xlsx', parsedRows: 5, sheetNames: ['SHOP'] }).aggregate === false,
    'BTE-SHOP-01.xlsx là file chi tiết, không bị chặn aggregate');
  ok(classifyWorkbook({ originalFilename: 'Tiến độ thi công tổng thể các khu vực.xlsx', parsedRows: 48, sheetNames: ['Tổng thể'] }).aggregate === true,
    'workbook tổng thể vẫn bị chặn aggregate (không nới khẳng định cũ)');

  // ------------------------------------------------------------------
  // Dự án scratch cho các commit trực tiếp.
  // ------------------------------------------------------------------
  const tenant = (await pool.query('SELECT id FROM tenants ORDER BY id LIMIT 1')).rows[0];
  const proj = (await pool.query(
    `INSERT INTO projects (tenant_id, code, name_vi) VALUES ($1, $2, 'x') RETURNING id`,
    [tenant.id, `${CODE}-DIRECT`],
  )).rows[0];
  const pid = proj.id;
  const zone = (await pool.query(
    'INSERT INTO zones (project_id, code, name_en) VALUES ($1, $2, $3) RETURNING id',
    [pid, 'P2Z', 'p2z'],
  )).rows[0];

  // ------------------------------------------------------------------
  // Lỗi 8 / 3.6: upsert với khoá NULL không được nhân bản khi nạp lại.
  // ------------------------------------------------------------------
  const matPayload = {
    docType: 'material_supply',
    sheets: [{ sheet: 'MAT NULL', zone_id: zone.id, zone_name: 'P2Z', rows: [{ material_code: null, name_vi: 'Vật tư không mã', progress_pct: 10 }] }],
  };
  await commitProjectLevel(matPayload, pid);
  await commitProjectLevel(matPayload, pid);
  const matCount = (await pool.query('SELECT count(*)::int AS n FROM materials WHERE project_id = $1', [pid])).rows[0].n;
  ok(matCount === 1, `upsert materials khoá NULL: 2 lần commit → ${matCount} dòng (mong 1)`);

  const schPayload = {
    docType: 'construction_schedule',
    sheets: [{ sheet: 'TD NULL', zone_id: zone.id, zone_name: 'P2Z', rows: [{ ordinal: null, name_vi: 'Hạng mục không STT', progress_pct: 20 }] }],
  };
  await commitProjectLevel(schPayload, pid);
  await commitProjectLevel(schPayload, pid);
  const schCount = (await pool.query(
    'SELECT count(*)::int AS n FROM construction_schedule_items WHERE project_id = $1 AND source_sheet = $2', [pid, 'TD NULL'],
  )).rows[0].n;
  ok(schCount === 1, `upsert schedule khoá ordinal NULL: 2 lần commit → ${schCount} dòng (mong 1)`);

  // ------------------------------------------------------------------
  // Lỗi 3 + 3.5: parent_index phải trỏ cha, và parent_id ghi được trong tx.
  // ------------------------------------------------------------------
  const aoa = [];
  for (let r = 0; r < 27; r++) aoa.push(['-']);
  aoa.push([1, 'NHÓM CHA']);
  aoa.push([null, null, null, null, null, null, null, 1, 'CON A']);
  aoa.push([null, null, null, null, null, null, null, 2, 'CON B']);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), '15.01.2026');
  const dailyPath = join(tmp, 'Bao cao ngay.xlsx');
  writeFileSync(dailyPath, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));

  const parsedDaily = await parseDaily(dailyPath, pid);
  const items = parsedDaily.sheets[0]?.work_items || [];
  const subIndexes = items.map((it, i) => (String(it.name_vi || '').startsWith('CON ') ? i : -1)).filter((i) => i >= 0);
  ok(items[0]?.name_vi === 'NHÓM CHA' && subIndexes.length === 2
    && subIndexes.every((i) => items[i].parent_index === 0),
    `parent_index của 2 dòng con cùng trỏ cha index 0 (got ${subIndexes.map((i) => items[i].parent_index).join(',')})`);

  const dailyRep = await commitDaily(parsedDaily, pid);
  ok(dailyRep.total.errors === 0, `daily commit không lỗi (errors=${dailyRep.total.errors})`);
  const dailyRows = (await pool.query(
    `SELECT i.id, i.name_vi, i.parent_id FROM daily_work_items i
     JOIN daily_reports r ON r.id = i.daily_report_id WHERE r.project_id = $1 ORDER BY i.id`, [pid],
  )).rows;
  const parentRow = dailyRows.find((r) => r.name_vi === 'NHÓM CHA');
  const childRows = dailyRows.filter((r) => String(r.name_vi || '').startsWith('CON '));
  ok(parentRow && childRows.length === 2 && childRows.every((c) => Number(c.parent_id) === Number(parentRow.id)),
    `daily_work_items.parent_id của 2 dòng con trỏ cha (got ${childRows.map((c) => c.parent_id).join(',')})`);

  // Báo cáo CLOSED (đã huỷ) không được chặn việc nạp lại cùng ngày: unique
  // index một phần 9999bv + upsert có conflictWhere. Trước đây upsert khớp bản
  // CLOSED, ghi đè nó và nhét dòng mới vào một báo cáo đã huỷ.
  const dailyDate = parsedDaily.sheets[0].report_date;
  await pool.query("UPDATE daily_reports SET status = 'CLOSED' WHERE project_id = $1 AND report_date = $2", [pid, dailyDate]);
  const dailyRep2 = await commitDaily(parsedDaily, pid);
  const reportsAfter = (await pool.query(
    'SELECT id, status FROM daily_reports WHERE project_id = $1 AND report_date = $2 ORDER BY id', [pid, dailyDate],
  )).rows;
  ok(dailyRep2.total.errors === 0 && reportsAfter.length === 2
    && reportsAfter.some((r) => r.status === 'CLOSED') && reportsAfter.some((r) => r.status !== 'CLOSED'),
    `nạp lại sau CLOSED tạo báo cáo sống mới (rows=${JSON.stringify(reportsAfter.map((r) => r.status))}, errors=${dailyRep2.total.errors})`);

  // ------------------------------------------------------------------
  // 3.3: một dòng hỏng trong transaction không được giết dòng tốt.
  // ------------------------------------------------------------------
  const arRow = (ordinal, name) => ({
    kind: 'summary', ordinal, project_name: name, client_name: name,
    contract_value: null, settled_value: null, paid_value: null, remaining_value: null,
    invoiced_value: null, due_now_value: null, forecast_1: null, forecast_2: null,
    invoice_debt: null, note: null,
  });
  const arRep = await commitPaymentAr(
    { sheets: [{ sheet: 'SUM P2', kind: 'summary', rows: [arRow('bad-ordinal', 'bad'), arRow(2, 'good')] }] },
    pid, null, null,
  );
  const arCount = (await pool.query(
    'SELECT count(*)::int AS n FROM ar_contracts WHERE project_id = $1 AND project_name = $2', [pid, 'good'],
  )).rows[0].n;
  ok(arRep.ok === 1 && arRep.errors === 1, `payment_ar: dòng hỏng không giết dòng tốt (ok=${arRep.ok} errors=${arRep.errors})`);
  ok(arCount === 1, `payment_ar: dòng tốt thật sự được ghi (đếm ${arCount})`);

  const bpCode = `p2-int-bp-${ts}`;
  const bpRep = await commitBusinessProcess(
    { sheets: [{ sheet: 'S', rows: [
      { ordinal: 'bad-ordinal', name_vi: 'bad step', content_vi: null, responsibility_vi: null, verification_vi: null },
      { ordinal: 2, name_vi: 'good step', content_vi: null, responsibility_vi: null, verification_vi: null },
    ] }] },
    tenant.id, bpCode,
  );
  const bpCount = (await pool.query(
    'SELECT count(*)::int AS n FROM business_process_steps WHERE process_id IN (SELECT id FROM business_processes WHERE code = $1) AND ordinal = 2', [bpCode],
  )).rows[0].n;
  ok(bpRep.ok === 1 && bpRep.errors === 1, `business_process: dòng hỏng không giết dòng tốt (ok=${bpRep.ok} errors=${bpRep.errors})`);
  ok(bpCount === 1, `business_process: bước tốt thật sự được ghi (đếm ${bpCount})`);

  // ------------------------------------------------------------------
  // Lỗi 1 + 7: upload trực tiếp phải cập nhật file_uploads và tạo membership.
  // ------------------------------------------------------------------
  await seedTestAccounts(pool);
  const pmToken = await loginAs('pm@hbg.com');
  const adminToken = await loginAs('admin@hbg.com');

  const schedBuffer = (marker) => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['p2-int', marker], ['-'], [null, null, null, 'STT', null, 'Hạng mục'],
      [null, null, null, '1', null, 'Hạng mục 1', '01/01/2026', null, '31/01/2026'],
    ]), 'TĐ BOH');
    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  };
  const schedBuf = schedBuffer(`pm-${ts}`);
  const uploadFile = async (token, filename, projectCode, buffer = schedBuf) => {
    const fd = new FormData();
    fd.append('file', new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), filename);
    fd.append('project_code', projectCode);
    fd.append('zone_code', 'P2Z');
    const r = await fetch(BASE + '/api/upload', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd });
    return { status: r.status, body: await r.json().catch(() => null) };
  };

  const pmProjectCode = `${CODE}-PM`;
  const up = await uploadFile(pmToken, `Tien do PM ${ts}.xlsx`, pmProjectCode);
  ok(up.status === 201 && up.body?.upload_id > 0, `PM upload tạo dự án (HTTP ${up.status}, upload=${up.body?.upload_id})`);
  const stored = (await pool.query('SELECT status FROM file_uploads WHERE id = $1', [up.body.upload_id])).rows[0];
  ok(stored && stored.status !== 'STAGED', `file_uploads được cập nhật trạng thái thật, không kẹt STAGED (got ${stored?.status})`);
  const pmRead = await api(`/api/projects/${up.body.project?.id}/members`, { headers: auth(pmToken) });
  ok(pmRead.status === 200, `PM tạo dự án qua upload rồi đọc lại được (HTTP ${pmRead.status})`);

  // ------------------------------------------------------------------
  // Lỗi 6: chốt aggregate cũng áp cho upload trực tiếp.
  // ------------------------------------------------------------------
  const agg = await uploadFile(adminToken, `Tiến độ tổng thể các khu vực ${ts}.xlsx`, `${CODE}-AGG`, schedBuffer(`agg-${ts}`));
  ok(agg.status === 201 && agg.body?.status === 'SKIPPED_REFERENCE',
    `upload trực tiếp workbook tổng hợp bị chốt aggregate (HTTP ${agg.status}, status=${agg.body?.status})`);
  const aggRows = (await pool.query('SELECT count(*)::int AS n FROM construction_schedule_items WHERE upload_id = $1', [agg.body?.upload_id])).rows[0].n;
  ok(aggRows === 0, `rollup không ghi thành dòng chi tiết (đếm ${aggRows})`);

  // ------------------------------------------------------------------
  // Lỗi 2: zip bomb khai 1000 byte nhưng giải nén 50 MB.
  // ------------------------------------------------------------------
  const lyingZip = (name, actualSize, declaredSize) => {
    const data = Buffer.alloc(actualSize);
    const comp = deflateRawSync(data, { level: 9 });
    const nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(declaredSize, 22); // nói dối kích thước
    local.writeUInt16LE(nameBuf.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(declaredSize, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(0, 42); // local header offset
    const cdOffset = local.length + nameBuf.length + comp.length;
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 8);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(cd.length + nameBuf.length, 12);
    eocd.writeUInt32LE(cdOffset, 16);
    return Buffer.concat([local, nameBuf, comp, cd, nameBuf, eocd]);
  };
  const bombName = `bomb-${ts}.xlsx`;
  const bomb = lyingZip(bombName, 50 * 1024 * 1024, 1000);
  const bombFd = new FormData();
  bombFd.append('file', new Blob([bomb], { type: 'application/zip' }), 'bomb.zip');
  const bombRes = await fetch(BASE + '/api/upload/batch', { method: 'POST', headers: { Authorization: `Bearer ${adminToken}` }, body: bombFd });
  ok(bombRes.status === 413, `zip bomb (header nói dối) bị chặn với 4xx rõ ràng (got ${bombRes.status})`);
  const bombRows = (await pool.query('SELECT storage_key FROM file_uploads WHERE original_filename = $1', [bombName])).rows;
  bombUploadKeys = bombRows.map((r) => r.storage_key).filter(Boolean);

  // Tỉ lệ nén khai báo: 40 MB từ vài chục byte nén → chặn TRƯỚC khi giải nén.
  const ratioBomb = lyingZip(`ratio-${ts}.xlsx`, 1024, 40 * 1024 * 1024);
  const ratioFd = new FormData();
  ratioFd.append('file', new Blob([ratioBomb], { type: 'application/zip' }), 'ratio.zip');
  const ratioRes = await fetch(BASE + '/api/upload/batch', { method: 'POST', headers: { Authorization: `Bearer ${adminToken}` }, body: ratioFd });
  ok(ratioRes.status === 413, `zip bomb (tỉ lệ nén khai báo quá lớn) bị chặn 413 (got ${ratioRes.status})`);
} finally {
  for (const key of bombUploadKeys) {
    try { await storage.remove(key); } catch (e) { console.error(`[p2-int] không xoá được ${key}: ${e.message}`); }
  }
  try {
    await pool.query("DELETE FROM file_uploads WHERE original_filename LIKE 'bomb-%'");
    await pool.query("DELETE FROM file_uploads WHERE project_id IN (SELECT id FROM projects WHERE code LIKE 'P2-INT-%')");
  } catch (e) { console.error(`[p2-int] dọn file_uploads: ${e.message}`); }
  await pool.end().catch(() => {});
  await closeDb().catch(() => {});
  rmSync(tmp, { recursive: true, force: true });
}
summary();
