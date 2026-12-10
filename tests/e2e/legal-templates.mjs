import '../tools/require-test-target.mjs';
// Bộ mẫu biểu pháp lý (P0-1 phần schema + cổng phát hành D3=b): mẫu là dữ
// liệu có version theo legal_regime; tạo mới luôn DRAFT; sang
// LAWYER_REVIEWED/ACTIVE phải có lawyer_opinion_ref; phân giải ưu tiên mẫu
// của đơn vị hơn mẫu quốc gia; bản in văn bản nêu luật đang áp dụng.
import { api, ok, summary, loginAs, auth } from './lib.mjs';
import { apiBase } from '../tools/env.mjs';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';
import { getOwnerDb, closeDb } from '../../backend/src/db/index.js';

const db = getOwnerDb();
const stamp = Date.now();
const CODE = `legal-test-${stamp}`;
const tenant = await db.prepare('SELECT id FROM tenants ORDER BY id LIMIT 1').getAsync();

cleanupRowsOnExit([
  ['audit_log', `resource_type = 'legal_template' AND context::text LIKE '%${CODE}%' OR note LIKE '%${CODE}%'`],
  ['legal_templates', `code = '${CODE}' OR code = 'correspondence_letter'`],
  ['correspondence_files', `correspondence_id IN (SELECT id FROM correspondences WHERE project_id IN (SELECT id FROM projects WHERE code LIKE 'LEGAL-${stamp}'))`],
  ['correspondences', `project_id IN (SELECT id FROM projects WHERE code LIKE 'LEGAL-${stamp}')`],
  ['projects', `code LIKE 'LEGAL-${stamp}'`],
]);

const H = (t) => auth(t);
const post = (path, token, body) => api(path, { method: 'POST', headers: H(token), body: JSON.stringify(body) });
const patch = (path, token, body) => api(path, { method: 'PATCH', headers: H(token), body: JSON.stringify(body) });
const get = (path, token) => api(path, { headers: H(token) });

const admin = await loginAs('admin@hbg.com');
ok(!!admin, 'admin login');
const pm = await loginAs('pm@hbg.com');

const proj = await post('/api/projects', admin, { code: `LEGAL-${stamp}`, name_vi: 'Legal template test' });
const PID = proj.data?.id;
ok(!!PID, `tạo dự án (regime mặc định post_2026_07, id=${PID})`);

// 1. Tạo mẫu: dù body đòi ACTIVE cũng luôn về DRAFT (cổng D3).
const created = await post('/api/legal-templates', admin, {
  code: CODE, regime: 'post_2026_07', title_vi: 'Mẫu thử', effective_from: '2026-07-01',
  status: 'ACTIVE', source_ref: 'NĐ 207/2026 (thử)',
});
ok(created.status === 201 && created.data?.status === 'DRAFT', `tạo mẫu luôn DRAFT (status=${created.status}, body.status=${created.data?.status})`);
const TID = created.data?.id;

// 2. PM không quản lý được mẫu.
const pmCreate = await post('/api/legal-templates', pm, {
  code: CODE, regime: 'post_2026_07', title_vi: 'PM thử', effective_from: '2026-07-01',
});
ok(pmCreate.status === 403, `PM tạo mẫu -> 403 (got ${pmCreate.status})`);

// 3. DRAFT -> LAWYER_REVIEWED thiếu văn bản luật sư: 422.
const noOpinion = await patch(`/api/legal-templates/${TID}`, admin, { status: 'LAWYER_REVIEWED' });
ok(noOpinion.status === 422 && noOpinion.data?.code === 'LAWYER_OPINION_REQUIRED',
  `thiếu lawyer_opinion_ref -> 422 LAWYER_OPINION_REQUIRED (got ${noOpinion.status} ${noOpinion.data?.code})`);

// 4. Có văn bản luật sư: duyệt -> phát hành.
const reviewed = await patch(`/api/legal-templates/${TID}`, admin, {
  status: 'LAWYER_REVIEWED', lawyer_opinion_ref: `van-ban-luat-su-${stamp}.pdf`,
});
ok(reviewed.status === 200 && reviewed.data?.status === 'LAWYER_REVIEWED', `có văn bản -> LAWYER_REVIEWED (${reviewed.status})`);
const active = await patch(`/api/legal-templates/${TID}`, admin, { status: 'ACTIVE' });
ok(active.status === 200 && active.data?.status === 'ACTIVE', `phát hành ACTIVE (${active.status})`);

// 5. Phân giải: mẫu ACTIVE của đơn vị được chọn.
const resolved = await get(`/api/legal-templates/resolve?code=${CODE}&regime=post_2026_07&as_of=2026-12-10`, admin);
ok(resolved.status === 200 && resolved.data?.template?.id === TID, `resolve ra mẫu ACTIVE của đơn vị (v=${resolved.data?.template?.version})`);
const wrongRegime = await get(`/api/legal-templates/resolve?code=${CODE}&regime=pre_2026_07&as_of=2026-12-10`, admin);
ok(wrongRegime.data?.template === null, 'resolve sai regime -> null (không bịa mẫu)');

// 6. Mẫu quốc gia (tenant_id NULL, version cao hơn) không thắng mẫu đơn vị.
await db.prepare(
  `INSERT INTO legal_templates (tenant_id, code, regime, version, effective_from, title_vi, status, lawyer_opinion_ref)
   VALUES (NULL, ?, 'post_2026_07', 99, '2026-07-01', 'Mẫu quốc gia thử', 'ACTIVE', 'national-opinion')`,
).runAsync(CODE);
const resolved2 = await get(`/api/legal-templates/resolve?code=${CODE}&regime=post_2026_07&as_of=2026-12-10`, admin);
ok(resolved2.data?.template?.id === TID, `mẫu đơn vị thắng mẫu quốc gia (v=${resolved2.data?.template?.version}, không phải 99)`);

// 7. Endpoint theo dự án dùng legal_regime của dự án.
const forProject = await get(`/api/projects/${PID}/legal-template?code=${CODE}`, admin);
ok(forProject.status === 200 && forProject.data?.regime === 'post_2026_07' && forProject.data?.template?.id === TID,
  `resolve theo dự án (regime=${forProject.data?.regime})`);

// 8. Bản in văn bản nêu luật đang áp dụng + mẫu ACTIVE correspondence_letter.
await db.prepare(
  `INSERT INTO legal_templates (tenant_id, code, regime, version, effective_from, title_vi, status, lawyer_opinion_ref)
   VALUES (NULL, 'correspondence_letter', 'post_2026_07', 3, '2026-07-01', 'Mẫu thư chính thức', 'ACTIVE', 'national-opinion-print')`,
).runAsync();
const letter = await post(`/api/projects/${PID}/correspondences`, admin, {
  kind: 'LETTER', direction: 'OUT', subject: 'Thư kiểm tra bản in P0-1', body: 'Nội dung.',
});
ok(!!letter.data?.id, `tạo văn bản cho bản in (${letter.data?.id})`);
// Helper api() nuốt body không-phải-JSON: fetch thô cho bản in HTML.
const printRaw = await fetch(`${apiBase()}/api/correspondences/${letter.data.id}/print.html`, { headers: H(admin) });
const printRes = { status: printRaw.status };
const html = await printRaw.text();
ok(printRes.status === 200 && html.includes('Luật áp dụng') && html.includes('correspondence_letter v3'),
  `bản in nêu mẫu luật đang áp dụng (status=${printRes.status}, excerpt=${html.slice(0, 400)})`);

// 9. RETIRED là cuối đường: không quay lại ACTIVE.
const retired = await patch(`/api/legal-templates/${TID}`, admin, { status: 'RETIRED' });
const revive = await patch(`/api/legal-templates/${TID}`, admin, { status: 'ACTIVE' });
ok(retired.status === 200 && revive.status === 422, `RETIRED -> ACTIVE bị chặn 422 (got ${revive.status})`);

await closeDb();
summary();
