import '../tools/require-test-target.mjs';
// P0-6: sổ văn bản — số tuần tự race-safe, thread trả lời, đính kèm snapshot
// hash, ack/void, bản in có mã + hash. Upload đính kèm dựng thẳng qua owner
// DB (hàng file_uploads) vì route chỉ nhận upload đã stage thuộc dự án.
import { api, loginAs, J, ok, summary, BASE } from './lib.mjs';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';
import { getOwnerDb, closeDb } from '../../backend/src/db/index.js';

const T = await loginAs('admin@hbg.com');
ok(!!T, 'login admin');
const H = { Authorization: `Bearer ${T}` };
const code = `CORR-${Date.now()}`;
const proj = await api('/api/projects', { method: 'POST', ...J(T, { code, name_vi: 'Correspondence test' }) });
ok(!!proj.data?.id, `tạo dự án thử (${proj.data?.id || JSON.stringify(proj.data).slice(0, 200)})`);
const PID = proj.data.id;
const other = await api('/api/projects', { method: 'POST', ...J(T, { code: `${code}-OTHER`, name_vi: 'Dự án khác' }) });
const OID = other.data.id;

const owner = getOwnerDb();
const tenantId = Number((await owner.prepare('SELECT tenant_id FROM projects WHERE id = ?').getAsync(PID)).tenant_id);
const adminId = Number((await owner.prepare(
  "SELECT id FROM users WHERE tenant_id = ? AND role = 'admin' ORDER BY id LIMIT 1",
).getAsync(tenantId)).id);
const up = await owner.prepare(
  `INSERT INTO file_uploads (tenant_id, project_id, original_filename, storage_key, file_hash, created_by)
   VALUES (?, ?, 'hop-dong.pdf', 'corrtest-hash.pdf', ?, ?) RETURNING id`,
).getAsync(tenantId, PID, 'abc123corrhash', adminId);
const upOther = await owner.prepare(
  `INSERT INTO file_uploads (tenant_id, project_id, original_filename, storage_key, file_hash, created_by)
   VALUES (?, ?, 'cua-du-an-khac.pdf', 'other.pdf', 'zzzother', ?) RETURNING id`,
).getAsync(tenantId, OID, adminId);
const UP = Number(up.id); const UP_OTHER = Number(upOther.id);

cleanupRowsOnExit([
  ['correspondence_files', `correspondence_id IN (SELECT id FROM correspondences WHERE project_id IN (${PID}, ${OID}))`],
  ['correspondences', `project_id IN (${PID}, ${OID})`],
  ['file_uploads', `id IN (${UP}, ${UP_OTHER})`],
  ['audit_log', `context->>'project_id' IN ('${PID}', '${OID}') OR resource_id IN (SELECT id FROM correspondences WHERE project_id IN (${PID}, ${OID}))`],
  ['projects', `id IN (${PID}, ${OID})`],
]);

const create = (body) => api(`/api/projects/${PID}/correspondences`, { method: 'POST', ...J(T, body) });
const first = await create({
  kind: 'LETTER', direction: 'OUT', subject: 'V/v tiến độ thi công', body: 'Nội dung thư 1',
  counterparty_org: 'TVGS X', method: 'EMAIL', sent_at: '2026-09-01T08:00:00.000Z', proof_no: 'EM-001',
  attachments: [{ upload_id: UP }],
});
ok(first.status === 201 && first.data?.seq === 1 && first.data?.code === 'CV-0001' && first.data?.status === 'SENT',
  `thư đầu seq=1 code=CV-0001 status=SENT (status=${first.status} code=${first.data?.code} st=${first.data?.status})`);
const badAttach = await create({ subject: 'Đính kèm lạc dự án', attachments: [{ upload_id: UP_OTHER }] });
ok(badAttach.status === 404, `đính kèm upload dự án khác -> 404 (got ${badAttach.status})`);

const raced = await Promise.all([1, 2, 3, 4].map((i) => create({ subject: `Thư đua ${i}` })));
ok(raced.every((r) => r.status === 201), `4 thư song song đều 201 (got ${raced.map((r) => r.status).join(',')})`);
const seqs = [1, ...raced.map((r) => r.data?.seq)].sort((a, b) => a - b);
ok(JSON.stringify(seqs) === JSON.stringify([1, 2, 3, 4, 5]), `seq đúng {1..5} (got ${JSON.stringify(seqs)})`);

const detail = await api(`/api/correspondences/${first.data.id}`, { headers: H });
ok(detail.data?.files?.length === 1 && detail.data.files[0].file_hash === 'abc123corrhash',
  `snapshot hash đính kèm đúng (got ${JSON.stringify(detail.data?.files)})`);

const reply = await api(`/api/correspondences/${first.data.id}/replies`, {
  method: 'POST', ...J(T, { body: 'Đã nhận và sẽ xử lý', direction: 'IN', sent_at: '2026-09-03T08:00:00.000Z' }),
});
ok(reply.status === 201 && reply.data?.parent_id === first.data.id && reply.data?.kind === 'REPLY',
  `trả lời tạo thư con thread đúng, kind mặc định REPLY (status=${reply.status} parent=${reply.data?.parent_id} kind=${reply.data?.kind})`);
const parentAfter = await api(`/api/correspondences/${first.data.id}`, { headers: H });
ok(parentAfter.data?.status === 'REPLIED' && parentAfter.data?.replies?.length === 1,
  `thư gốc chuyển REPLIED + thấy replies (status=${parentAfter.data?.status} replies=${parentAfter.data?.replies?.length})`);

const ackBad = await api(`/api/correspondences/${first.data.id}/ack`, { method: 'POST', ...J(T, {}) });
ok(ackBad.status === 422, `ack từ REPLIED bị chặn 422 (got ${ackBad.status})`);
const ack = await api(`/api/correspondences/${reply.data.id}/ack`, { method: 'POST', ...J(T, {}) });
ok(ack.status === 200 && ack.data?.status === 'ACKNOWLEDGED' && ack.data?.acknowledged_by === adminId,
  `ack thư trả lời (status=${ack.data?.status} by=${ack.data?.acknowledged_by})`);

const voidNoReason = await api(`/api/correspondences/${reply.data.id}/void`, { method: 'POST', ...J(T, {}) });
ok(voidNoReason.status === 422, `void không lý do -> 422 (got ${voidNoReason.status})`);
const voided = await api(`/api/correspondences/${reply.data.id}/void`, { method: 'POST', ...J(T, { reason: 'Gửi nhầm bản' }) });
ok(voided.status === 200 && voided.data?.status === 'VOID' && voided.data?.void_reason === 'Gửi nhầm bản',
  `void kèm lý do (status=${voided.data?.status})`);

// print.html là HTML thô — api() JSON helper làm mất nội dung, fetch thẳng.
const printRes = await fetch(`${BASE}/api/correspondences/${first.data.id}/print.html`, { headers: H });
const printText = await printRes.text();
ok(printRes.status === 200 && printText.includes('CV-0001') && printText.includes('abc123corrhash')
  && printText.includes('V/v tiến độ thi công'),
  `bản in chứa mã + hash + tiêu đề (status=${printRes.status})`);

// Thư nháp gửi sau: tạo không sent_at -> DRAFT, POST /send -> SENT có sent_at.
const draft = await create({ subject: 'Thư nháp gửi sau' });
ok(draft.status === 201 && draft.data?.status === 'DRAFT', `thư không sent_at là DRAFT (status=${draft.data?.status})`);
const sent = await api(`/api/correspondences/${draft.data.id}/send`, { method: 'POST', ...J(T, {}) });
ok(sent.status === 200 && sent.data?.status === 'SENT' && !!sent.data?.sent_at,
  `gửi thư nháp -> SENT kèm sent_at (status=${sent.data?.status})`);
const resend = await api(`/api/correspondences/${draft.data.id}/send`, { method: 'POST', ...J(T, {}) });
ok(resend.status === 422, `gửi lại thư đã SENT -> 422 (got ${resend.status})`);

const list = await api(`/api/projects/${PID}/correspondences`, { headers: H });
ok(Array.isArray(list.data) && list.data.length === 7, `list sổ văn bản = 7 gồm thư trả lời + thư nháp đã gửi (got ${list.data?.length})`);

const badId = await api('/api/correspondences/abc', { headers: H });
ok(badId.status === 404, `GET /correspondences/abc -> 404 (got ${badId.status})`);

await closeDb();
summary();
