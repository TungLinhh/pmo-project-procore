import '../tools/require-test-target.mjs';
// CSV tùy ý vào đường generic: file .csv nạp qua cùng wizard
// configure -> preview -> commit như Excel, ghi generic_sheets truy được
// theo upload_id; doc_type nghiệp vụ trên file CSV bị chặn 422 tường minh.
import { api, loginAs, auth, ok, summary, psql } from './lib.mjs';
import { apiBase } from '../tools/env.mjs';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';

const stamp = Date.now();
const BASE = apiBase();
const CODE = `CSVTEST-${stamp}`;

cleanupRowsOnExit([
  ['generic_sheets', `project_id IN (SELECT id FROM projects WHERE code = '${CODE}')`],
  ['file_uploads', `project_id IN (SELECT id FROM projects WHERE code = '${CODE}') OR original_filename LIKE 'bang-chung-${stamp}%'`],
  ['notifications', `project_id IN (SELECT id FROM projects WHERE code = '${CODE}')`],
  ['audit_log', `note LIKE '%${CODE}%' OR context::text LIKE '%${CODE}%'`],
  ['projects', `code = '${CODE}'`],
]);

const T = await loginAs('admin@hbg.com');
ok(!!T, 'admin login');
const proj = await api('/api/projects', { method: 'POST', headers: auth(T), body: JSON.stringify({ code: CODE, name_vi: 'CSV ingest test' }) });
const PID = proj.data?.id;
ok(!!PID, `tạo dự án thử (id=${PID})`);

async function stageCsv(name, text) {
  const fd = new FormData();
  fd.append('file', new Blob([text], { type: 'text/csv' }), name);
  const r = await fetch(`${BASE}/api/upload`, { method: 'POST', headers: { Authorization: `Bearer ${T}` }, body: fd });
  return { status: r.status, body: await r.json().catch(() => null) };
}
const post = (path, body = {}) => api(path, { method: 'POST', headers: auth(T), body: JSON.stringify(body) });

// 1. CSV dấu phẩy + trường quoted chứa dấu phẩy.
const csvComma = `STT,Hạng mục,Ghi chú\n1,Thép D10,"Cây, có dấu phẩy"\n2,Xi măng PCB40,bao 50kg\n`;
const up1 = await stageCsv(`bang-chung-${stamp}-comma.csv`, csvComma);
ok(up1.status === 201 && up1.body?.upload_id, `stage CSV dấu phẩy (HTTP ${up1.status})`);
const cfg1 = await post(`/api/upload/${up1.body.upload_id}/configure`, { project_id: PID, doc_type: 'work_management' });
ok(cfg1.status === 200, `configure CSV work_management (HTTP ${cfg1.status})`);
await post(`/api/upload/${up1.body.upload_id}/preview`, {});
const commit1 = await post(`/api/upload/${up1.body.upload_id}/commit`, {});
ok(commit1.status === 200 && commit1.data?.status === 'SUCCESS', `commit CSV -> SUCCESS (HTTP ${commit1.status} status=${commit1.data?.status} ok=${commit1.data?.ok})`);
const rows1 = await api(`/api/uploads/${up1.body.upload_id}/rows`, { headers: auth(T) });
const rowList = Array.isArray(rows1.data) ? rows1.data : rows1.data?.rows || [];
ok(rows1.status === 200 && rowList.length >= 2, `đọc lại dòng theo upload (n=${rowList.length})`);
ok(rowList.some((r) => String(r.col_2 || '').includes('Cây, có dấu phẩy')), 'trường quoted giữ nguyên dấu phẩy');

// 2. CSV dấu chấm phẩy (số thập phân VN hay dùng ';').
const csvSemi = `STT;Hạng mục;Ghi chú\n1;Thép D8;thanh 12m\n2;Ống nước;đoạn 3m`;
const up2 = await stageCsv(`bang-chung-${stamp}-semi.csv`, csvSemi);
const cfg2 = await post(`/api/upload/${up2.body.upload_id}/configure`, { project_id: PID, doc_type: 'other_approved' });
await post(`/api/upload/${up2.body.upload_id}/preview`, {});
const commit2 = await post(`/api/upload/${up2.body.upload_id}/commit`, {});
ok(cfg2.status === 200 && commit2.status === 200, `CSV dấu chấm phẩy nạp được (cfg=${cfg2.status} commit=${commit2.status} body=${JSON.stringify(commit2.data).slice(0, 200)})`);

// 3. CSV + doc_type nghiệp vụ -> 422 CSV_GENERIC_ONLY.
const up3 = await stageCsv(`bang-chung-${stamp}-schedule.csv`, csvComma);
const cfg3 = await post(`/api/upload/${up3.body.upload_id}/configure`, { project_id: PID, doc_type: 'construction_schedule' });
ok(cfg3.status === 422 && cfg3.data?.code === 'CSV_GENERIC_ONLY', `CSV + construction_schedule -> 422 CSV_GENERIC_ONLY (got ${cfg3.status} ${cfg3.data?.code})`);

ok(psql(`SELECT count(*) FROM generic_sheets WHERE project_id = ${PID}`) === '4', 'generic_sheets có đủ 4 dòng từ 2 file CSV');

summary();
