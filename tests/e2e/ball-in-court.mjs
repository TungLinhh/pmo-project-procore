import '../tools/require-test-target.mjs';
// P0-4: ball-in-court trên submittals — holder/hạn ghi theo stint, leo thang
// gọi hàm trực tiếp (cron không qua HTTP như AGENTS.md yêu cầu lớp này).
import { api, loginAs, J, ok, psql, summary } from './lib.mjs';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';
import { getOwnerDb, closeDb } from '../../backend/src/db/index.js';
import { runBallEscalation } from '../../backend/src/routes/jobs.js';

const T = await loginAs('admin@hbg.com');
ok(!!T, 'login admin');
const code = `BALL-${Date.now()}`;
const proj = await api('/api/projects', { method: 'POST', ...J(T, { code, name_vi: 'Ball in court test' }) });
ok(!!proj.data?.id, `tạo dự án thử (${proj.data?.id || JSON.stringify(proj.data).slice(0, 200)})`);
const PID = proj.data.id;
const tenantId = Number(psql(`SELECT tenant_id FROM projects WHERE id=${PID};`));

cleanupRowsOnExit([
  ['notifications', `project_id = ${PID}`],
  ['submittal_transmittals', `submittal_id IN (SELECT id FROM submittals WHERE project_id = ${PID})`],
  ['submittal_reviews', `revision_id IN (SELECT r.id FROM submittal_revisions r JOIN submittals s ON s.id = r.submittal_id WHERE s.project_id = ${PID})`],
  ['submittal_revisions', `submittal_id IN (SELECT id FROM submittals WHERE project_id = ${PID})`],
  ['approval_steps', `instance_id IN (SELECT id FROM approval_instances WHERE resource_id IN (SELECT id FROM submittals WHERE project_id = ${PID}))`],
  ['approval_instances', `project_id = ${PID}`],
  ['submittals', `project_id = ${PID}`],
  ['audit_log', `context->>'project_id' = '${PID}' OR resource_id IN (SELECT id FROM submittals WHERE project_id = ${PID})`],
  ['projects', `id = ${PID}`],
]);

const H = { Authorization: `Bearer ${T}` };
const created = await api(`/api/projects/${PID}/submittals`, {
  method: 'POST', ...J(T, { type: 'MATERIAL', code, required_levels: 2 }),
});
const SID = created.data?.id;
ok(created.status === 201, `tạo submittal 2 cấp (status=${created.status})`);
ok(created.data?.current_holder_id && !created.data?.due_at,
  `DRAFT: người tạo giữ, chưa đồng hồ (holder=${created.data?.current_holder_id} due=${created.data?.due_at})`);

const rev = await api(`/api/submittals/${SID}/revisions`, { method: 'POST', ...J(T, {}) });
ok(rev.status === 201, `tạo revision -> SUBMITTED (status=${rev.status})`);
const submitted = await api(`/api/submittals/${SID}`, { headers: H });
const sinceMs = new Date(submitted.data.holder_since).getTime();
const dueMs = new Date(submitted.data.due_at).getTime();
ok(submitted.data.status === 'SUBMITTED' && submitted.data.holder_since && submitted.data.due_at
  && Math.abs((dueMs - sinceMs) - 3 * 86400000) < 120000,
  `SUBMITTED: hạn = holder_since + 3 ngày (delta_days=${(dueMs - sinceMs) / 86400000})`);
ok(!submitted.data.current_holder_id && !submitted.data.escalated_at,
  `SUBMITTED (fallback chain): holder_id null, escalated_at null (role=${submitted.data.current_holder_role})`);

// Leo thang: lùi hạn qua owner DB rồi gọi job trực tiếp trong tiến trình test.
const owner = getOwnerDb();
await owner.prepare("UPDATE submittals SET due_at = now() - interval '1 day' WHERE id = ?").runAsync(SID);
const countNotes = () => Number(psql(`SELECT count(*) FROM notifications WHERE project_id=${PID} AND resource_type='submittal' AND resource_id=${SID};`));
const before = countNotes();
const run1 = await runBallEscalation(tenantId);
const mine1 = run1.items.filter((i) => Number(i.id) === Number(SID));
ok(mine1.length === 1, `job leo thang đúng submittal này (items=${JSON.stringify(run1.items)})`);
ok(countNotes() > before, `có notification leo thang (trước=${before} sau=${countNotes()})`);
const esc1 = await api(`/api/submittals/${SID}`, { headers: H });
ok(!!esc1.data?.escalated_at, `escalated_at được ghi (got ${esc1.data?.escalated_at})`);
const afterFirst = countNotes();
const run2 = await runBallEscalation(tenantId);
ok(run2.items.filter((i) => Number(i.id) === Number(SID)).length === 0 && countNotes() === afterFirst,
  'chạy lại cùng ngày không gửi trùng');

// Duyệt cấp 1: stint mới reset leo thang, hạn mới.
const r1 = await api(`/api/submittals/${SID}/reviews`, { method: 'POST', ...J(T, { level: 1, result: 'APPROVED' }) });
ok(r1.status === 201, `duyệt cấp 1 (status=${r1.status})`);
const mid = await api(`/api/submittals/${SID}`, { headers: H });
ok(mid.data.status === 'REVIEWING' && !mid.data.escalated_at
  && new Date(mid.data.holder_since).getTime() >= sinceMs
  && Math.abs((new Date(mid.data.due_at).getTime() - new Date(mid.data.holder_since).getTime()) - 3 * 86400000) < 120000,
  `REVIEWING: escalated reset, hạn mới = since + 3d (status=${mid.data.status} esc=${mid.data.escalated_at})`);

// Duyệt cuối: không ai giữ.
const r2 = await api(`/api/submittals/${SID}/reviews`, { method: 'POST', ...J(T, { level: 2, result: 'APPROVED' }) });
ok(r2.status === 201, `duyệt cấp 2 (status=${r2.status})`);
const fin = await api(`/api/submittals/${SID}`, { headers: H });
ok(fin.data.status === 'APPROVED' && !fin.data.current_holder_id && !fin.data.current_holder_role && !fin.data.due_at,
  `APPROVED: holder/hạn đều NULL (status=${fin.data.status} holder=${fin.data.current_holder_id}/${fin.data.current_holder_role} due=${fin.data.due_at})`);

await closeDb();
summary();
