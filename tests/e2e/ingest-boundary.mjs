// Ingest/upload boundary cases (BUG_REPORT_ROUND3 mục 5.6, 7.6 và 12.8).
//
// Mỗi khối là một ca đã đo, khẳng định bám mã/hành vi (HTTP status + code, giá trị
// cột trong DB, số ms) chứ không bám nhãn hiển thị. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T67 -- node tests/e2e/ingest-boundary.mjs
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import XLSX from 'xlsx';
import { api, loginAs, auth, ok, summary, BASE } from './lib.mjs';
import { getOwnerDb, closeDb } from '../../backend/src/db/index.js';
import { findOrCreateProject, findOrCreateZone } from '../../backend/src/services/ingest/index.js';
import { parse as parseProjectLevel } from '../../backend/src/services/ingest/project_level.js';
import { parse as parseRfa, commit as commitRfa } from '../../backend/src/services/ingest/rfa_log.js';
import { parse as parseSpAp, commit as commitSpAp } from '../../backend/src/services/ingest/sp_ap.js';
import { parse as parseShop, commit as commitShop } from '../../backend/src/services/ingest/shop_drawing.js';
import { commit as commitBp } from '../../backend/src/services/ingest/business_process.js';
import { emitWebhook } from '../../backend/src/lib/erp-webhook.js';
import { pushFastPRs } from '../../backend/src/lib/erp-fast.js';
import { assertPublicOutboundUrl } from '../../backend/src/lib/erp-guard.js';

const ts = Date.now();
const tmp = mkdtempSync(join(tmpdir(), 'ingest-boundary-'));
const owner = getOwnerDb();
const projectIds = [];
const userIds = [];
const profileIds = [];
const HOOK_SECRET_ENV = 'WEBHOOK_INGEST_BOUNDARY_SECRET';
const FAST_SECRET_ENV = 'FAST_INGEST_BOUNDARY_SECRET';
let hookServer = null;

const writeBook = (name, sheets) => {
  const wb = XLSX.utils.book_new();
  for (const [sheet, aoa] of sheets) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), sheet);
  const path = join(tmp, name);
  writeFileSync(path, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  return path;
};

const uploadBuffer = async (token, buffer, filename, fields = {}) => {
  const fd = new FormData();
  fd.append('file', new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), filename);
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  const r = await fetch(`${BASE}/api/upload`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd });
  return { status: r.status, body: await r.json().catch(() => null) };
};

const post = (token, path, body = {}) => api(path, { method: 'POST', headers: auth(token), body: JSON.stringify(body) });

async function cleanupProject(id) {
  if (!id) return;
  const q = (sql, ...params) => owner.prepare(sql).runAsync(...params).catch(() => {});
  await q('DELETE FROM progress_entries WHERE project_id = ?', id);
  await q('DELETE FROM activities WHERE project_id = ?', id);
  await q('DELETE FROM boq_items WHERE project_id = ?', id);
  await q('DELETE FROM construction_schedule_items WHERE project_id = ?', id);
  await q('DELETE FROM work_items WHERE project_id = ?', id);
  await q('DELETE FROM payments WHERE project_id = ?', id);
  await q('DELETE FROM payment_requests WHERE invoice_id IN (SELECT i.id FROM invoices i JOIN contracts c ON c.id = i.contract_id WHERE c.project_id = ?)', id);
  await q('DELETE FROM invoices WHERE contract_id IN (SELECT id FROM contracts WHERE project_id = ?)', id);
  await q('DELETE FROM contracts WHERE project_id = ?', id);
  await q('DELETE FROM file_uploads WHERE project_id = ?', id);
  await q('DELETE FROM project_members WHERE project_id = ?', id);
  await q('DELETE FROM zones WHERE project_id = ?', id);
  await q('DELETE FROM projects WHERE id = ?', id);
}

try {
  const tenantId = (await owner.prepare('SELECT id FROM tenants ORDER BY id LIMIT 1').getAsync()).id;
  const adminId = (await owner.prepare("SELECT id FROM users WHERE tenant_id = ? AND email = 'admin@hbg.com'").getAsync(tenantId)).id;
  const adminToken = await loginAs('admin@hbg.com');
  const pmToken = await loginAs('pm@hbg.com');
  ok(!!adminToken && !!pmToken, 'đăng nhập admin + pm');

  const createProject = async (suffix) => {
    const r = await post(adminToken, '/api/projects', { code: `BOUNDARY-${suffix}-${ts}`, name_vi: `Boundary ${suffix}` });
    if (r.status !== 201) throw new Error(`tạo dự án ${suffix}: HTTP ${r.status} ${JSON.stringify(r.data)}`);
    projectIds.push(r.data.id);
    return r.data;
  };

  // ────────────────────────────────────────────────────────────────────────
  // 1. Nạp lại file đã SUCCESS: 409 nói đúng trạng thái, không dùng lại id của
  //    người khác, không ghi đè dữ liệu đã sửa tay.
  // ────────────────────────────────────────────────────────────────────────
  const reProject = await createProject('REUP');
  const schedBuffer = XLSX.write((() => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['ingest-boundary', 'reupload'],
      ['-'],
      [null, null, null, 'STT', null, 'Hạng mục'],
      [null, null, null, '1', null, 'Hạng mục 1', '01/01/2026', null, null, null, '31/01/2026'],
    ]), 'TĐ KHU A');
    return wb;
  })(), { type: 'buffer', bookType: 'xlsx' });

  const staged = await uploadBuffer(adminToken, schedBuffer, `Tien do ${ts}.xlsx`, { project_code: reProject.code, zone_code: 'KA' });
  ok(staged.status === 201 && staged.body?.upload_id > 0 && staged.body?.status === 'SUCCESS' && staged.body?.ok_rows >= 1,
    `nạp thẳng vào dự án lần đầu SUCCESS (HTTP ${staged.status}, status=${staged.body?.status}, ok=${staged.body?.ok_rows})`);
  const uploadId = staged.body.upload_id;
  const written = await owner.prepare('SELECT id FROM construction_schedule_items WHERE upload_id = ?').allAsync(uploadId);
  ok(written.length >= 1, `dòng ingest mang upload_id của file (đếm ${written.length})`);
  // Người dùng sửa tay trong ứng dụng.
  await owner.prepare("UPDATE construction_schedule_items SET name_vi = 'USER-EDIT' WHERE upload_id = ?").runAsync(uploadId);

  const again = await uploadBuffer(adminToken, schedBuffer, `Tien do ${ts}.xlsx`);
  ok(again.status === 409 && again.body?.code === 'UPLOAD_ALREADY_COMMITTED',
    `nạp lại file SUCCESS bị chặn 409 kèm code (got ${again.status} code=${again.body?.code})`);
  ok(again.body?.status === 'SUCCESS', `response nói đúng trạng thái SUCCESS, không phải STAGED (got ${again.body?.status})`);
  ok(Number(again.body?.upload_id) === Number(uploadId), `upload_id trả về là của chính người nạp (${again.body?.upload_id})`);
  const reCfg = await post(adminToken, `/api/upload/${uploadId}/configure`, { project_id: reProject.id, doc_type: 'construction_schedule' });
  ok(reCfg.status === 409 && reCfg.data?.code === 'UPLOAD_ALREADY_COMMITTED',
    `configure lại upload SUCCESS cũng bị chặn (HTTP ${reCfg.status} code=${reCfg.data?.code})`);
  // N7 (vòng 5): đổi doc_type sang daily_report không mở khoá upload SUCCESS.
  const reCfgDaily = await post(adminToken, `/api/upload/${uploadId}/configure`, { project_id: reProject.id, doc_type: 'daily_report' });
  ok(reCfgDaily.status === 409 && reCfgDaily.data?.code === 'UPLOAD_ALREADY_COMMITTED',
    `configure SUCCESS bằng doc_type daily_report vẫn bị chặn 409 (HTTP ${reCfgDaily.status} code=${reCfgDaily.data?.code})`);

  // N8 (vòng 5): nạp thẳng file 0 dòng parse được -> 422 + FAILED, không khoá SUCCESS.
  const garbageBook = (() => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['code'], ['XYZ']]), 'S1');
    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  })();
  const garbageProject = await createProject('GARBAGE');
  const garbage = await uploadBuffer(adminToken, garbageBook, `Tien do garbage ${ts}.xlsx`, { project_code: garbageProject.code });
  const garbageStatus = garbage.body?.upload_id
    ? (await owner.prepare('SELECT status FROM file_uploads WHERE id = ?').getAsync(garbage.body.upload_id))?.status : null;
  ok(garbage.status === 422 && garbage.body?.code === 'NO_ROWS_PARSED' && garbageStatus === 'FAILED',
    `nạp thẳng 0 dòng -> 422 NO_ROWS_PARSED + FAILED (HTTP ${garbage.status} code=${garbage.body?.code} db=${garbageStatus})`);

  const edited = await owner.prepare('SELECT name_vi FROM construction_schedule_items WHERE upload_id = ?').allAsync(uploadId);
  ok(edited.some((r) => r.name_vi === 'USER-EDIT'), `dữ liệu sửa tay còn nguyên (${edited.map((r) => r.name_vi).join(',')})`);

  const other = await uploadBuffer(pmToken, schedBuffer, `Tien do ${ts}.xlsx`);
  ok(other.status === 409 && other.body?.code === 'UPLOAD_ALREADY_COMMITTED' && other.body?.upload_id === undefined,
    `người khác nạp cùng bytes: 409, không nhận upload_id của người tạo (got ${other.status} upload_id=${other.body?.upload_id})`);

  // ────────────────────────────────────────────────────────────────────────
  // 1b. (Batch E) Ingestor shop ghi legacy PHẢI song sinh submittals v2.
  // ────────────────────────────────────────────────────────────────────────
  {
    const shopProject = await createProject('SHOPV2');
    const shopPath = writeBook('shop-v2.xlsx', [['SHOP KHU A', [
      ['Mã hiệu', 'Tên bản vẽ'],
      [`SH-${ts}-01`, 'Bản vẽ test song sinh', null, null],
      [`SH-${ts}-02`, 'Bản vẽ test hai', null, null],
    ]]]);
    const parsedShop = await parseShop(shopPath, shopProject.id, 'KA');
    const committedShop = await commitShop(parsedShop, shopProject.id, 'KA');
    const mirrored = await owner.prepare(
      `SELECT code, type, status, upload_id FROM submittals WHERE project_id = ? AND code LIKE 'SH-${ts}-%' ORDER BY code`,
    ).allAsync(shopProject.id);
    ok(committedShop.ok >= 2 && mirrored.length >= 2 && mirrored.every((r) => r.type === 'SHOP_DRAWING'),
      `shop ingest song sinh submittals v2 (ok=${committedShop.ok} mirrored=${mirrored.length})`);
  }

  // ────────────────────────────────────────────────────────────────────────
  // 2. project_level: sheet thiếu cột STT không được ném TypeError.
  // ────────────────────────────────────────────────────────────────────────
  const sttPath = writeBook('stt-missing.xlsx', [['TĐ KHU A', [
    ['header'],
    [null, null, null, 'STT', null, 'Hạng mục'],
    [null, null, null, '1', null, 'Hạng mục 1', '01/01/2026', null, null, null, '31/01/2026'],
    [null, null, null, null, null, 'Hạng mục thiếu STT'],
  ]]]);
  let sttParsed = null;
  let sttThrew = null;
  try {
    sttParsed = await parseProjectLevel(sttPath, reProject.id, { docType: 'construction_schedule' });
  } catch (e) {
    sttThrew = e;
  }
  ok(!sttThrew, `parse không ném khi thiếu STT (${sttThrew?.message || 'ok'})`);
  ok((sttParsed?.errors || []).length === 1 && sttParsed.errors[0].sheet === 'TĐ KHU A' && sttParsed.errors[0].row === 4,
    `dòng thiếu STT được ghi vào errors (${JSON.stringify(sttParsed?.errors)})`);
  ok(sttParsed?.sheets?.[0]?.rows?.length === 1, `dòng hợp lệ vẫn được parse (${sttParsed?.sheets?.[0]?.rows?.length})`);

  const { readFileSync } = await import('node:fs');
  const sttHttp = await uploadBuffer(adminToken, readFileSync(sttPath), `Tien do STT ${ts}.xlsx`, { project_code: reProject.code });
  ok(sttHttp.status >= 200 && sttHttp.status < 300, `upload file thiếu STT trả 2xx, không 500 (HTTP ${sttHttp.status})`);

  // ────────────────────────────────────────────────────────────────────────
  // 3. rfa_log: mỗi cột vai trò đọc đúng cột theo header, không cùng một ô.
  // ────────────────────────────────────────────────────────────────────────
  const rfaPath = writeBook('rfa.xlsx', [['RFA LOG', [
    ['RFA LOG'],
    ['Dự án boundary'],
    ['STT', 'Mã RFA', '', 'Mô tả', '', '', 'Ngày MA', 'Ngày SP', 'Ngày PM', 'Ngày TP', 'Ngày SH', '', 'Ngày phê duyệt'],
    [1, `RFA-BT-1-${ts}`, '', 'Mô tả A', '', '', '01/01/2026', '02/01/2026', '03/01/2026', '04/01/2026', '05/01/2026', '', '06/01/2026'],
    [2, `RFA-BT-2-${ts}`, '', 'Mô tả B', '', '', '11/02/2026', '12/02/2026', '13/02/2026', '14/02/2026', '15/02/2026', '', '16/02/2026'],
  ]]]);
  const rfaParsed = await parseRfa(rfaPath, reProject.id);
  const rfaRow = rfaParsed.sheets?.[0]?.rows?.[0];
  ok(rfaRow && rfaRow.date_ma !== rfaRow.date_sp && rfaRow.date_sp !== rfaRow.date_pm && rfaRow.date_pm !== rfaRow.date_tp && rfaRow.date_tp !== rfaRow.date_sh,
    `bốn cột vai trò khác nhau (${rfaRow ? [rfaRow.date_ma, rfaRow.date_sp, rfaRow.date_pm, rfaRow.date_tp, rfaRow.date_sh].join('|') : 'no row'})`);
  const rfaRep = await commitRfa(rfaParsed, reProject.id);
  ok(rfaRep.ok === 2 && rfaRep.errors === 0, `rfa commit (ok=${rfaRep.ok} errors=${rfaRep.errors})`);
  const rfaDb = await owner.prepare(
    'SELECT date_ma::text AS ma, date_sp::text AS sp, date_pm::text AS pm, date_tp::text AS tp, date_sh::text AS sh, approval_date::text AS ap FROM rfa_log WHERE project_id = ? AND rfa_code = ?',
  ).getAsync(reProject.id, `RFA-BT-1-${ts}`);
  ok(rfaDb?.ma === '2026-01-01' && rfaDb?.sp === '2026-01-02' && rfaDb?.pm === '2026-01-03' && rfaDb?.tp === '2026-01-04' && rfaDb?.sh === '2026-01-05' && rfaDb?.ap === '2026-01-06',
    `giá trị DB đúng từng cột (${JSON.stringify(rfaDb)})`);

  // ────────────────────────────────────────────────────────────────────────
  // 4. sp_ap: invoice_date phải được ghi (trước đây luôn NULL).
  // ────────────────────────────────────────────────────────────────────────
  const apPath = writeBook('sp-ap.xlsx', [['TIEN DO THANH TOAN NCC', [
    ['BANG KE THANH TOAN NCC'],
    ['Dung de kiem logic ingest'],
    ['Ma hieu', 'Ten vat tu', 'So HD', 'Nha cung cap', 'Nhan hieu', 'Yeu cau so', 'Lan giao', 'Thoi gian giao',
      'Ngay yeu cau', 'Ngay ky hop dong', 'Ngay du kien', 'Ngay thuc te giao', 'Nghiem thu', 'Status', 'Ghi chu',
      'Gia tri hop dong', 'Tam ung', 'Gia tri con lai', 'Ho so TT', 'Den han du kien', 'Ngay den han', 'Ngay thuc te TT'],
    ['VT-0001', 'Vật tư A', 'HD-1', 'NCC A', 'ABC', `REQ-${ts}`, 1, null,
      '01/03/2026', '02/03/2026', '10/03/2026', null, null, 'PENDING', null,
      1000, 0, 1000, '15/03/2026', '18/03/2026', '20/03/2026', null],
    ['---'],
  ]]]);
  const apParsed = await parseSpAp(apPath, reProject.id, 'Z-AP');
  const apRep = await commitSpAp(apParsed, reProject.id, 'Z-AP');
  ok(apRep.ok === 1 && apRep.errors === 0, `sp_ap commit (ok=${apRep.ok} errors=${apRep.errors} items=${JSON.stringify(apRep.items).slice(0, 200)})`);
  const inv = await owner.prepare(
    'SELECT i.invoice_date::text AS invoice_date, pr.request_date::text AS request_date, pr.due_date::text AS due_date FROM invoices i JOIN contracts c ON c.id = i.contract_id LEFT JOIN payment_requests pr ON pr.invoice_id = i.id WHERE c.project_id = ? AND i.invoice_no = ?',
  ).getAsync(reProject.id, `REQ-${ts}`);
  ok(inv?.invoice_date === '2026-03-15', `invoice_date đọc từ cột hồ sơ TT, không NULL (got ${inv?.invoice_date})`);
  ok(inv?.request_date === '2026-03-15' && inv?.due_date === '2026-03-20', `các cột ngày khác vẫn đúng (${JSON.stringify(inv)})`);

  // ────────────────────────────────────────────────────────────────────────
  // 4b. business_process (tx một lượt nạp): dòng hỏng ở tầng khiến lỗi lan ra
  //     ngoài savepoint từng dòng ⇒ cả lượt rollback — bước cũ còn nguyên, dòng
  //     tốt trong cùng batch không commit lẻ. (Dòng hỏng tại DB thì savepoint
  //     cô lập đúng thiết kế: dòng tốt vẫn vào, dòng hỏng chỉ vào errors.)
  // ────────────────────────────────────────────────────────────────────────
  const bpCode = `BOUNDARY-BP-${ts}`;
  const bpCount = async () => Number((await owner.prepare(
    'SELECT count(*)::int AS n FROM business_process_steps s JOIN business_processes p ON p.id = s.process_id WHERE p.tenant_id = ? AND p.code = ?',
  ).getAsync(tenantId, bpCode)).n);
  const bpSeed = await commitBp({ sheets: [{ sheet: 'Quy trình thực hiện dự án', rows: [
    { rowIndex: 2, ordinal: 1, name_vi: `BP-seed-1-${ts}`, content_vi: null, responsibility_vi: null, verification_vi: null },
    { rowIndex: 3, ordinal: 2, name_vi: `BP-seed-2-${ts}`, content_vi: null, responsibility_vi: null, verification_vi: null },
  ] }] }, tenantId, bpCode);
  ok(bpSeed.ok === 2 && bpSeed.errors === 0, `business_process seed 2 bước (ok=${bpSeed.ok} errors=${bpSeed.errors})`);
  const bpBefore = await bpCount();
  let bpThrew = null;
  try {
    await commitBp({ sheets: [{ sheet: 'Quy trình thực hiện dự án', rows: [
      { rowIndex: 2, ordinal: 3, name_vi: `BP-good-${ts}`, content_vi: null, responsibility_vi: null, verification_vi: null },
      null,
    ] }] }, tenantId, bpCode);
  } catch (e) { bpThrew = e; }
  ok(!!bpThrew, `batch có dòng hỏng (null) ⇒ commit ném lỗi thay vì nuốt (${bpThrew?.message || 'không ném'})`);
  const bpAfter = await bpCount();
  ok(bpBefore === 2 && bpAfter === 2, `tx rollback: số bước không đổi sau batch hỏng (${bpBefore} → ${bpAfter})`);
  const bpOrdinal3 = Number((await owner.prepare(
    'SELECT count(*)::int AS n FROM business_process_steps s JOIN business_processes p ON p.id = s.process_id WHERE p.tenant_id = ? AND p.code = ? AND s.ordinal = 3',
  ).getAsync(tenantId, bpCode)).n);
  ok(bpOrdinal3 === 0, `dòng tốt ordinal 3 không commit lẻ khi batch rollback (đếm ${bpOrdinal3})`);
  await owner.prepare('DELETE FROM business_process_steps WHERE process_id IN (SELECT id FROM business_processes WHERE tenant_id = ? AND code = ?)').runAsync(tenantId, bpCode);
  await owner.prepare('DELETE FROM business_processes WHERE tenant_id = ? AND code = ?').runAsync(tenantId, bpCode);

  // ────────────────────────────────────────────────────────────────────────
  // 5. data-catalog: available:false không được rò total; work-items chỉ sang
  //    progress_entries khi dữ liệu v2 thực sự đại diện.
  // ────────────────────────────────────────────────────────────────────────
  const catProject = await createProject('CAT');
  const catZone = (await owner.prepare('INSERT INTO zones (project_id, code, name_en) VALUES (?, ?, ?) RETURNING id').getAsync(catProject.id, 'CZ', 'cz')).id;
  await owner.prepare(
    `INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, progress_pct)
     VALUES (?, ?, 'BOUNDARY', 'I', 1, 0, 1, 'Thiếu thời lượng để có gap', 0.5)`,
  ).runAsync(catProject.id, catZone);
  await owner.prepare('INSERT INTO work_items (project_id, zone_id, code, name_vi, item_type, unit, planned_qty) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .runAsync(catProject.id, catZone, `BW-${ts}`, 'Work item legacy', 'TASK', 'm3', 10);
  // Vai lạ (không có trong ma trận) nhưng là thành viên dự án: summary vẫn mở,
  // từng dataset bị ẩn. Đây là ca đo được `available:false` mà `total` có số.
  const viewerEmail = `viewer-${ts}@hbg.com`;
  const viewer = await owner.prepare(
    `INSERT INTO users (tenant_id, email, name, role, password_hash)
     SELECT ?, ?, 'Viewer boundary', 'viewer', password_hash FROM users WHERE tenant_id = ? AND email = 'site@hbg.com'
     RETURNING id`,
  ).getAsync(tenantId, viewerEmail, tenantId);
  userIds.push(viewer.id);
  await owner.prepare('INSERT INTO project_members (project_id, user_id) VALUES (?, ?)').runAsync(catProject.id, viewer.id);
  const viewerToken = await loginAs(viewerEmail);
  ok(!!viewerToken, 'viewer (vai lạ) đăng nhập được');
  const viewerCat = await api(`/api/data-catalog?project_id=${catProject.id}`, { headers: auth(viewerToken) });
  ok(viewerCat.status === 200, `viewer đọc được summary (HTTP ${viewerCat.status})`);
  const hidden = (viewerCat.data?.datasets || []).filter((d) => d.available === false);
  ok(hidden.length > 0, `có dataset bị ẩn với viewer (${hidden.map((d) => d.id).join(',')})`);
  ok(hidden.every((d) => d.total == null && d.quality_count == null && d.last_record == null),
    `available:false không rò total/quality_count (${JSON.stringify(hidden.filter((d) => d.total != null).map((d) => [d.id, d.total, d.quality_count]))})`);
  const dq = hidden.find((d) => d.id === 'data-quality');
  ok(!!dq, `data-quality nằm trong nhóm bị ẩn (${hidden.map((d) => d.id).join(',')})`);

  // work-items: có 1 activity (miền progress = v2) nhưng 0 progress_entries.
  const boq = (await owner.prepare(
    `INSERT INTO boq_items (tenant_id, project_id, code, description_vi, unit, contract_qty, unit_rate, created_by)
     VALUES (?, ?, ?, 'BOQ boundary', 'm3', 100, 50, ?) RETURNING id`,
  ).getAsync(tenantId, catProject.id, `BB-${ts}`, adminId)).id;
  const activity = (await owner.prepare(
    `INSERT INTO activities (tenant_id, project_id, boq_item_id, code, name_vi, planned_start, planned_end, duration_days, status, created_by)
     VALUES (?, ?, ?, ?, 'Hoạt động v2', CURRENT_DATE - 10, CURRENT_DATE + 10, 20, 'IN_PROGRESS', ?) RETURNING id`,
  ).getAsync(tenantId, catProject.id, boq, `BA-${ts}`, adminId)).id;
  const catBefore = await api(`/api/data-catalog?project_id=${catProject.id}`, { headers: auth(adminToken) });
  const wiBefore = catBefore.data?.datasets?.find((d) => d.id === 'work-items');
  const schBefore = catBefore.data?.datasets?.find((d) => d.id === 'schedule');
  const legacyWi = Number((await owner.prepare('SELECT count(*)::int AS n FROM work_items WHERE project_id = ?').getAsync(catProject.id)).n);
  ok(schBefore?.source === 'v2' && Number(schBefore?.total) === 1, `schedule theo v2 khi có activity (source=${schBefore?.source} total=${schBefore?.total})`);
  ok(wiBefore?.source === 'legacy' && wiBefore?.source_reason === 'v2_has_no_progress_entries' && Number(wiBefore?.total) === legacyWi,
    `work-items giữ legacy khi chưa có progress_entries (source=${wiBefore?.source} reason=${wiBefore?.source_reason} total=${wiBefore?.total} legacy=${legacyWi})`);

  await owner.prepare(
    `INSERT INTO progress_entries (tenant_id, project_id, boq_item_id, activity_id, entry_date, qty, status, created_by)
     VALUES (?, ?, ?, ?, CURRENT_DATE, 5, 'VERIFIED', ?)`,
  ).runAsync(tenantId, catProject.id, boq, activity, adminId);
  const catAfter = await api(`/api/data-catalog?project_id=${catProject.id}`, { headers: auth(adminToken) });
  const wiAfter = catAfter.data?.datasets?.find((d) => d.id === 'work-items');
  ok(wiAfter?.source === 'v2' && Number(wiAfter?.total) === 1 && Number(wiAfter?.hidden_legacy) === legacyWi,
    `work-items sang v2 khi có progress_entries (source=${wiAfter?.source} total=${wiAfter?.total} hidden=${wiAfter?.hidden_legacy})`);

  // ────────────────────────────────────────────────────────────────────────
  // 6. Webhook: emit không chờ endpoint chậm, nhưng vẫn giao xong và ghi log.
  // ────────────────────────────────────────────────────────────────────────
  let hookHits = 0;
  hookServer = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      hookHits++;
      setTimeout(() => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}'); }, 400);
    });
  });
  await new Promise((r) => hookServer.listen(0, '127.0.0.1', r));
  const hookPort = hookServer.address().port;
  process.env[HOOK_SECRET_ENV] = 'boundary-test-secret';
  const profile = await owner.prepare(
    `INSERT INTO erp_profiles (tenant_id, name, secret_env, connector, config, enabled)
     VALUES (?, ?, ?, 'webhook', ?, true) RETURNING id`,
  ).getAsync(tenantId, `BOUNDARY-HOOK-${ts}`, HOOK_SECRET_ENV, JSON.stringify({ url: `http://127.0.0.1:${hookPort}/hook`, events: ['ping'] }));
  profileIds.push(profile.id);
  const t0 = Date.now();
  await emitWebhook(tenantId, 'ping', { boundary: ts });
  const emitMs = Date.now() - t0;
  ok(emitMs < 200, `emitWebhook không chờ endpoint 400ms (đo ${emitMs} ms)`);
  const deadline = Date.now() + 5000;
  while (hookHits === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
  ok(hookHits === 1, `webhook vẫn được giao ở nền (hits=${hookHits})`);

  // N9 (vòng 5): SSRF guard chặn IPv6 nội bộ + host một nhãn khi không phải test.
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  delete process.env.ERP_ALLOW_LOOPBACK;
  delete process.env.ERP_ALLOW_PRIVATE_HOSTS;
  try {
    for (const [label, url] of [
      ['ULA fd00::1', 'https://[fd00::1]/x'],
      ['link-local fe80::1', 'https://[fe80::1]/x'],
      ['IPv4-mapped ::ffff:127.0.0.1', 'https://[::ffff:127.0.0.1]/x'],
      ['IPv4-mapped hex ::ffff:7f00:1', 'https://[::ffff:7f00:1]/x'],
      ['host một nhãn', 'https://intranet-corp/x'],
      ['localhost', 'https://localhost/x'],
    ]) {
      let blocked = false;
      try { await assertPublicOutboundUrl(url, 'test url'); } catch { blocked = true; }
      ok(blocked, `SSRF chặn ${label} (production)`);
    }
  } finally {
    if (prevEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevEnv;
  }
  let hookLog = null;
  while (Date.now() < deadline) {
    hookLog = await owner.prepare('SELECT status FROM erp_push_log WHERE profile_id = ? ORDER BY id DESC LIMIT 1').getAsync(profile.id);
    if (hookLog?.status === 'ok') break;
    await new Promise((r) => setTimeout(r, 50));
  }
  ok(hookLog?.status === 'ok', `giao nền xong vẫn ghi log ok (got ${hookLog?.status})`);

  // ────────────────────────────────────────────────────────────────────────
  // 6b. FAST push: Idempotency-Key ổn định và log ghi TRƯỚC khi gửi.
  // ────────────────────────────────────────────────────────────────────────
  process.env.ERP_ALLOW_LOOPBACK = '1';
  process.env[FAST_SECRET_ENV] = 'boundary-fast-secret';
  const fastProfile = await owner.prepare(
    `INSERT INTO erp_profiles (tenant_id, name, secret_env, connector, config, enabled)
     VALUES (?, ?, ?, 'fast', ?, true) RETURNING id`,
  ).getAsync(tenantId, `BOUNDARY-FAST-${ts}`, FAST_SECRET_ENV, JSON.stringify({ base_url: 'http://127.0.0.1:1', app_id: 'boundary' }));
  profileIds.push(fastProfile.id);
  await owner.prepare(
    `UPDATE payment_requests SET status = 'APPROVED'
      WHERE invoice_id IN (SELECT i.id FROM invoices i JOIN contracts c ON c.id = i.contract_id WHERE c.project_id = ?)`,
  ).runAsync(reProject.id);
  const seenKeys = [];
  const pendingSeen = [];
  const fastSender = async (args) => {
    seenKeys.push(args.idempotencyKey);
    // Đọc log NGAY TRONG lúc gửi: dòng phải đã tồn tại (pending), không phải ghi sau.
    const row = await owner.prepare('SELECT status FROM erp_push_log WHERE profile_id = ? ORDER BY id DESC LIMIT 1').getAsync(fastProfile.id);
    pendingSeen.push(row?.status ?? null);
    return { ok: true };
  };
  await pushFastPRs({ tenantId, profileId: fastProfile.id, projectId: reProject.id, sender: fastSender });
  await pushFastPRs({ tenantId, profileId: fastProfile.id, projectId: reProject.id, sender: fastSender });
  ok(/^[0-9a-f]{64}$/.test(seenKeys[0] || ''), `FAST gửi Idempotency-Key (${String(seenKeys[0]).slice(0, 12)}…)`);
  ok(seenKeys[0] === seenKeys[1], 'cùng payload ⇒ cùng Idempotency-Key');
  ok(pendingSeen.length === 2 && pendingSeen.every((s) => s === 'pending'), `log đã ghi TRƯỚC khi gửi (${pendingSeen.join(',')})`);
  const fastLog = await owner.prepare('SELECT status FROM erp_push_log WHERE profile_id = ? ORDER BY id').allAsync(fastProfile.id);
  ok(fastLog.length === 2 && fastLog.every((r) => r.status === 'ok'), `log sau khi xong là ok (${fastLog.map((r) => r.status).join(',')})`);

  // ────────────────────────────────────────────────────────────────────────
  // 7. 413: thông điệp dùng giới hạn thật, không "NaNMB".
  // ────────────────────────────────────────────────────────────────────────
  const bigBuf = Buffer.alloc(50 * 1024 * 1024 + 1024);
  const big = await uploadBuffer(adminToken, bigBuf, 'qua-gioi-han.xlsx');
  ok(big.status === 413, `file > 50MB bị chặn 413 (got ${big.status})`);
  ok(/50MB/.test(String(big.body?.error)) && !/NaN/.test(String(big.body?.error)),
    `thông điệp 413 có số MB thật, không NaN (got "${big.body?.error}")`);

  // ────────────────────────────────────────────────────────────────────────
  // 8. findOrCreateProject song song cùng mã: một dòng, không 500.
  // ────────────────────────────────────────────────────────────────────────
  const raceCode = `BOUNDARY-RACE-${ts}`;
  const race = await Promise.allSettled([
    findOrCreateProject(tenantId, raceCode, {}, adminId),
    findOrCreateProject(tenantId, raceCode, {}, adminId),
  ]);
  const rejected = race.filter((r) => r.status === 'rejected');
  const raceIds = new Set(race.filter((r) => r.status === 'fulfilled').map((r) => Number(r.value?.id)));
  ok(rejected.length === 0, `findOrCreateProject song song không ném (rejected=${rejected.length}${rejected[0] ? ': ' + rejected[0].reason?.message : ''})`);
  ok(raceIds.size === 1 && ![...raceIds].includes(NaN), `hai lời gọi trả cùng một dự án (ids=${[...raceIds].join(',')})`);
  for (const id of raceIds) if (Number.isInteger(id)) projectIds.push(id);
  const raceRow = await owner.prepare('SELECT id FROM projects WHERE tenant_id = ? AND code = ?').allAsync(tenantId, raceCode);
  ok(raceRow.length === 1, `chỉ một dòng projects cho mã tranh chấp (đếm ${raceRow.length})`);
  if (raceRow[0]) {
    const raceZone = await Promise.allSettled([
      findOrCreateZone(raceRow[0].id, 'RZ'),
      findOrCreateZone(raceRow[0].id, 'RZ'),
    ]);
    ok(raceZone.every((r) => r.status === 'fulfilled') && new Set(raceZone.map((r) => Number(r.value?.id))).size === 1,
      `findOrCreateZone song song cũng một zone (${raceZone.map((r) => r.status === 'fulfilled' ? r.value?.id : r.reason?.message).join(',')})`);
  }
} finally {
  hookServer?.close();
  delete process.env[HOOK_SECRET_ENV];
  delete process.env[FAST_SECRET_ENV];
  for (const id of profileIds) {
    await owner.prepare('DELETE FROM erp_push_log WHERE profile_id = ?').runAsync(id).catch(() => {});
    await owner.prepare('DELETE FROM erp_profiles WHERE id = ?').runAsync(id).catch(() => {});
  }
  for (const id of projectIds) await cleanupProject(id);
  for (const id of userIds) {
    await owner.prepare('DELETE FROM auth_refresh_tokens WHERE user_id = ?').runAsync(id).catch(() => {});
    await owner.prepare('DELETE FROM users WHERE id = ?').runAsync(id).catch(() => {});
  }
  await closeDb().catch(() => {});
  rmSync(tmp, { recursive: true, force: true });
}

summary();
