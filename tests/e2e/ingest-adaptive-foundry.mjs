import '../tools/require-test-target.mjs';
// Adaptive Foundry-style ingest verification:
// 1. Content schema profiler detects English Primavera/MS Project schedules from headers
//    even when the filename gives no clue, and construction_schedule ingestor parses them.
// 2. Generic CSV/Excel ingestor adapts cleanly when there is NO integer STT column at col 0.
import { createRequire } from 'node:module';
import { api, loginAs, auth, ok, summary, psql } from './lib.mjs';
import { apiBase } from '../tools/env.mjs';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';

const require = createRequire(new URL('../../backend/package.json', import.meta.url));
const XLSX = require('xlsx');

const stamp = Date.now();
const BASE = apiBase();
const CODE = `ADAPT-${stamp}`;

cleanupRowsOnExit([
  ['construction_schedule_items', `project_id IN (SELECT id FROM projects WHERE code = '${CODE}')`],
  ['work_items', `project_id IN (SELECT id FROM projects WHERE code = '${CODE}')`],
  ['zones', `project_id IN (SELECT id FROM projects WHERE code = '${CODE}')`],
  ['generic_sheets', `project_id IN (SELECT id FROM projects WHERE code = '${CODE}')`],
  ['file_uploads', `project_id IN (SELECT id FROM projects WHERE code = '${CODE}') OR original_filename LIKE 'adaptive-${stamp}%'`],
  ['audit_log', `note LIKE '%${CODE}%' OR context::text LIKE '%${CODE}%'`],
  ['projects', `code = '${CODE}'`],
]);

const T = await loginAs('admin@hbg.com');
ok(!!T, 'admin login');

const proj = await api('/api/projects', {
  method: 'POST',
  headers: auth(T),
  body: JSON.stringify({ code: CODE, name_vi: 'Adaptive Foundry Ingest Test' }),
});
const PID = proj.data?.id;
ok(!!PID, `tạo dự án thử (id=${PID})`);

async function stageBlob(name, mime, bufOrText) {
  const fd = new FormData();
  fd.append('file', new Blob([bufOrText], { type: mime }), name);
  const r = await fetch(`${BASE}/api/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${T}` },
    body: fd,
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}
const get = (path) => api(path, { headers: auth(T) });
const post = (path, body = {}) => api(path, { method: 'POST', headers: auth(T), body: JSON.stringify(body) });

// 1. English Primavera/MS Project-style Excel with neutral filename -> content profile + schedule ingest
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
  ['Task ID', 'Activity Name', 'Start', 'Finish', '% Complete', 'Duration'],
  ['A100', 'Foundation Piling Zone A', new Date(2026, 10, 1), new Date(2026, 10, 20), 100, 20],
  ['A110', 'Pile Cap Concrete Zone A', new Date(2026, 10, 21), new Date(2026, 11, 10), 40, 20],
]), 'ScheduleExport');
const xlsxBuf = Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));

const up1 = await stageBlob(
  `adaptive-${stamp}-export.xlsx`,
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xlsxBuf,
);
ok(up1.status === 201 && up1.body?.upload_id, `stage English schedule XLSX (HTTP ${up1.status})`);

const prof1 = await get(`/api/upload/${up1.body.upload_id}/profile`);
ok(prof1.status === 200, `profile English XLSX (HTTP ${prof1.status})`);
ok(
  prof1.data?.suggested_doc_type?.doc_type === 'construction_schedule',
  `content classifier suggests construction_schedule (got ${prof1.data?.suggested_doc_type?.doc_type})`,
);
const cols1 = prof1.data?.sheets?.[0]?.columns || [];
ok(
  cols1.some((c) => c.name === 'Start' && c.inferred_type === 'date'),
  `schema profiler infers Start as date (${JSON.stringify(cols1.map((c) => [c.name, c.inferred_type]))})`,
);

const cfg1 = await post(`/api/upload/${up1.body.upload_id}/configure`, { project_id: PID, doc_type: 'construction_schedule' });
ok(cfg1.status === 200 && cfg1.data?.total_rows === 2, `configure bilingual schedule parses 2 rows (got ${cfg1.data?.total_rows})`);
const cmt1 = await post(`/api/upload/${up1.body.upload_id}/commit`, {});
ok(cmt1.status === 200 && cmt1.data?.status === 'SUCCESS' && cmt1.data?.ok === 2, `commit bilingual schedule ok=2 (${cmt1.status}/${cmt1.data?.ok})`);

const sched = await get(`/api/projects/${PID}/construction-schedule`);
const schedRows = Array.isArray(sched.data) ? sched.data : sched.data?.rows || [];
ok(schedRows.length === 2, `schedule API returns 2 English activities (got ${schedRows.length})`);
ok(
  schedRows.some((r) => r.name_vi === 'Foundation Piling Zone A' && Number(r.progress_pct) === 1),
  'Foundation Piling Zone A committed with progress=1',
);

// 2. Headered CSV WITHOUT STT ordinal column at col 0
const csvNoStt = 'code,name,qty,unit,due_date\nMAT-01,Steel Rebar D16,12.5,ton,2026-12-20\nMAT-02,Ready-mix Concrete C30,45,m3,2026-12-22\n';
const up2 = await stageBlob(`adaptive-${stamp}-materials.csv`, 'text/csv', csvNoStt);
ok(up2.status === 201 && up2.body?.upload_id, `stage headered CSV without STT (HTTP ${up2.status})`);

const prof2 = await get(`/api/upload/${up2.body.upload_id}/profile`);
const cols2 = prof2.data?.sheets?.[0]?.columns || [];
ok(
  prof2.status === 200 && cols2.some((c) => c.name === 'due_date' && c.inferred_type === 'date'),
  `schema profiler infers due_date as date on CSV (${JSON.stringify(cols2.map((c) => [c.name, c.inferred_type]))})`,
);

const cfg2 = await post(`/api/upload/${up2.body.upload_id}/configure`, { project_id: PID, doc_type: 'work_management' });
ok(cfg2.status === 200 && cfg2.data?.total_rows === 2, `configure headerless-STT CSV parses 2 rows (got ${cfg2.data?.total_rows})`);
const cmt2 = await post(`/api/upload/${up2.body.upload_id}/commit`, {});
ok(cmt2.status === 200 && cmt2.data?.status === 'SUCCESS' && cmt2.data?.ok === 2, `commit CSV ok=2 (${cmt2.status}/${cmt2.data?.ok})`);

const rows2 = await get(`/api/uploads/${up2.body.upload_id}/rows`);
const r2List = Array.isArray(rows2.data) ? rows2.data : rows2.data?.rows || [];
ok(r2List.length === 2 && r2List.some((r) => r.col_1 === 'MAT-01' && r.col_2 === 'Steel Rebar D16'), `upload rows lineage intact (n=${r2List.length})`);
ok(psql(`SELECT count(*) FROM generic_sheets WHERE project_id = ${PID}`) === '2', 'generic_sheets has exact 2 rows');

// 3. Classifier & multi-sheet subcontractor regression (Quy trình thuê thầu phụ, tổ đội + zone_map + business_process sheet fallback)
const { classifyFile } = await import('../../backend/src/lib/classify.js');
const subClass = classifyFile('2019.04.28 HBG-HBC-BCTT/QUY TRÌNH/Quy trình thuê thầu phụ, tổ đội.xlsx');
ok(subClass.docType === 'subcontractor_directory', `accented subcontractor file routes to subcontractor_directory (got ${subClass.docType})`);
const zoneMapClass = classifyFile('2019.04.28 HBG-HBC-BCTT/TIẾN ĐỘ THI CÔNG/Sơ  đồ khu vực thi công.xlsx');
ok(zoneMapClass.docType === 'zone_map' && zoneMapClass.family === 'reference', `zone_map inside schedule folder routes to reference/zone_map (got ${zoneMapClass.family}/${zoneMapClass.docType})`);

const subWb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(subWb, XLSX.utils.aoa_to_sheet([
  ['STT', 'NỘI DUNG CÔNG VIỆC', 'ĐƠN VỊ THẦU PHỤ'],
  [1, 'Hệ thống cấp thoát nước', 'C.TY A'],
]), 'Danh mục theo dõi');
XLSX.utils.book_append_sheet(subWb, XLSX.utils.aoa_to_sheet([
  ['STT', 'Họ và tên', 'Số điện thoại', 'Hạng mục', '', '', '', '', 'Ghi chú'],
  [1, `Tổ đội Adaptive ${stamp}`, '0901234567', 'MEP', '', '', '', '', 'Thi công tầng hầm & Podium'],
]), 'THÔNG TIN TPTĐ');
const subBuf = Buffer.from(XLSX.write(subWb, { type: 'buffer', bookType: 'xlsx' }));
const upSub = await stageBlob(`adaptive-${stamp}-thau-phu.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', subBuf);
const cfgSub = await post(`/api/upload/${upSub.body.upload_id}/configure`, { project_id: PID, doc_type: 'subcontractor_directory' });
ok(cfgSub.status === 200 && cfgSub.data?.total_rows === 1, `subcontractor skips work-package matrix sheet, parses 1 contractor (got ${cfgSub.data?.total_rows})`);
const cmtSub = await post(`/api/upload/${upSub.body.upload_id}/commit`, {});
ok(cmtSub.status === 200 && cmtSub.data?.status === 'SUCCESS' && cmtSub.data?.ok === 1, `subcontractor normalizes free-text col 8 -> ACTIVE (${cmtSub.data?.status}/${cmtSub.data?.ok})`);
await psql(`DELETE FROM subcontractors WHERE name = 'Tổ đội Adaptive ${stamp}'`);

// 4. Visual diagram-only file_index -> SKIPPED_REFERENCE cleanly (never errors)
const diagWb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(diagWb, XLSX.utils.aoa_to_sheet([[null], [null, '1290']]), 'SƠ ĐỒ CÂY');
const diagBuf = Buffer.from(XLSX.write(diagWb, { type: 'buffer', bookType: 'xlsx' }));
const upDiag = await stageBlob(`adaptive-${stamp}-file-start.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', diagBuf);
await post(`/api/upload/${upDiag.body.upload_id}/configure`, { project_id: PID, doc_type: 'file_index' });
const cmtDiag = await post(`/api/upload/${upDiag.body.upload_id}/commit`, {});
ok(cmtDiag.status === 200 && cmtDiag.data?.status === 'SKIPPED_REFERENCE', `diagram file_index commits as SKIPPED_REFERENCE (got ${cmtDiag.status}/${cmtDiag.data?.status})`);

summary();
