import '../tools/require-test-target.mjs';
// P0-3: RFI đánh số tuần tự race-safe + sổ bản vẽ theo revision.
// Bất biến đỏ được: 5 POST RFI song song -> seq đúng {1..5} (MAX+1 không khóa
// sẽ trùng số); phát hành rev2 -> rev1 SUPERSEDED và đúng 1 bản ISSUED;
// DRAFT nhảy thẳng ANSWERED -> 422; trả lời rỗng -> 422.
import { api, loginAs, J, ok, summary } from './lib.mjs';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';

const T = await loginAs('admin@hbg.com');
ok(!!T, 'login admin');
const code = `RFIDRAW-${Date.now()}`;
const proj = await api('/api/projects', { method: 'POST', ...J(T, { code, name_vi: 'RFI drawing test' }) });
ok(!!proj.data?.id, `tạo dự án thử (${proj.data?.id || JSON.stringify(proj.data).slice(0, 200)})`);
const PID = proj.data.id;

cleanupRowsOnExit([
  ['rfis', `project_id = ${PID}`],
  ['drawing_revisions', `tenant_id IN (SELECT tenant_id FROM projects WHERE id = ${PID}) AND sheet_id IN (SELECT id FROM drawing_sheets WHERE project_id = ${PID})`],
  ['drawing_sheets', `project_id = ${PID}`],
  ['audit_log', `context->>'project_id' = '${PID}' OR resource_id = ${PID}`],
  ['projects', `id = ${PID}`],
]);

// --- Sổ bản vẽ ---
const sheet = await api(`/api/projects/${PID}/drawing-sheets`, {
  method: 'POST', ...J(T, { code: 'A-101', title_vi: 'Mặt bằng tầng 1', discipline: 'ARCH' }),
});
ok(sheet.status === 201 && sheet.data?.id, `tạo tờ bản vẽ A-101 (status=${sheet.status})`);
const sheetId = sheet.data.id;
const dup = await api(`/api/projects/${PID}/drawing-sheets`, {
  method: 'POST', ...J(T, { code: 'A-101', title_vi: 'Trùng mã' }),
});
ok(dup.status === 409, `trùng mã bản vẽ -> 409 (got ${dup.status})`);

const rev1 = await api(`/api/drawing-sheets/${sheetId}/revisions`, {
  method: 'POST', ...J(T, { rev_label: 'P1', change_note: 'phát hành lần đầu' }),
});
ok(rev1.status === 201 && rev1.data?.revision_no === 1, `tạo revision 1 (no=${rev1.data?.revision_no})`);
const iss1 = await api(`/api/drawing-revisions/${rev1.data.id}/transition`, {
  method: 'POST', ...J(T, { to_status: 'ISSUED', issued_on: '2026-09-01' }),
});
ok(iss1.status === 200 && iss1.data?.status === 'ISSUED', `phát hành rev1 (status=${iss1.data?.status})`);

const rev2 = await api(`/api/drawing-sheets/${sheetId}/revisions`, {
  method: 'POST', ...J(T, { rev_label: 'P2' }),
});
ok(rev2.status === 201 && rev2.data?.revision_no === 2, `tạo revision 2 (no=${rev2.data?.revision_no})`);
const iss2 = await api(`/api/drawing-revisions/${rev2.data.id}/transition`, {
  method: 'POST', ...J(T, { to_status: 'ISSUED' }),
});
ok(iss2.status === 200 && iss2.data?.status === 'ISSUED', `phát hành rev2 (status=${iss2.data?.status})`);

const sheetDetail = await api(`/api/drawing-sheets/${sheetId}`, { headers: { Authorization: `Bearer ${T}` } });
const revs = sheetDetail.data?.revisions || [];
const byNo = Object.fromEntries(revs.map((r) => [r.revision_no, r.status]));
ok(byNo[1] === 'SUPERSEDED' && byNo[2] === 'ISSUED' && revs.filter((r) => r.status === 'ISSUED').length === 1,
  `rev1 SUPERSEDED, đúng 1 ISSUED (got ${JSON.stringify(byNo)})`);
ok(sheetDetail.data?.current_revision_no === 2, `current_revision_no=2 (got ${sheetDetail.data?.current_revision_no})`);

const badIss = await api(`/api/drawing-revisions/${rev2.data.id}/transition`, {
  method: 'POST', ...J(T, { to_status: 'DRAFT' }),
});
ok(badIss.status === 422, `ISSUED quay lại DRAFT -> 422 (got ${badIss.status})`);

// --- RFI: đánh số đua nhau ---
const mkRfi = (i) => api(`/api/projects/${PID}/rfis`, {
  method: 'POST', ...J(T, { title_vi: `Hỏi ${i}`, question: `Câu hỏi ${i}?`, drawing_revision_id: rev2.data.id }),
});
const created = await Promise.all([1, 2, 3, 4, 5].map(mkRfi));
ok(created.every((r) => r.status === 201), `5 RFI song song đều 201 (got ${created.map((r) => r.status).join(',')})`);
const seqs = created.map((r) => r.data?.seq).sort((a, b) => a - b);
ok(JSON.stringify(seqs) === JSON.stringify([1, 2, 3, 4, 5]),
  `seq đúng {1..5} không trùng/không nhảy (got ${JSON.stringify(seqs)})`);
ok(created.every((r) => /^RFI-\d{4}$/.test(r.data?.code || '')), 'mã RFI-XXXX đúng định dạng');
const first = created.find((r) => r.data?.seq === 1);

// --- Vòng đời RFI ---
const jump = await api(`/api/rfis/${first.data.id}/transition`, {
  method: 'POST', ...J(T, { to_status: 'ANSWERED', answer: 'nhảy cóc' }),
});
ok(jump.status === 422, `DRAFT -> ANSWERED thẳng bị chặn 422 (got ${jump.status})`);
const open = await api(`/api/rfis/${first.data.id}/transition`, {
  method: 'POST', ...J(T, { to_status: 'OPEN' }),
});
ok(open.status === 200 && open.data?.status === 'OPEN' && !!open.data?.submitted_at, `DRAFT -> OPEN kèm submitted_at (status=${open.data?.status})`);
const emptyAns = await api(`/api/rfis/${first.data.id}/transition`, {
  method: 'POST', ...J(T, { to_status: 'ANSWERED', answer: '   ' }),
});
ok(emptyAns.status === 422, `trả lời rỗng -> 422 (got ${emptyAns.status})`);
const answered = await api(`/api/rfis/${first.data.id}/transition`, {
  method: 'POST', ...J(T, { to_status: 'ANSWERED', answer: 'Dùng thép hộp 100x100 theo bản vẽ' }),
});
ok(answered.status === 200 && answered.data?.status === 'ANSWERED' && !!answered.data?.answered_at && !!answered.data?.answer,
  `OPEN -> ANSWERED lưu nội dung + answered_at (status=${answered.data?.status})`);
const closed = await api(`/api/rfis/${first.data.id}/transition`, {
  method: 'POST', ...J(T, { to_status: 'CLOSED' }),
});
ok(closed.status === 200 && closed.data?.status === 'CLOSED', `ANSWERED -> CLOSED (status=${closed.data?.status})`);

// --- Phạm vi ---
const missing = await api('/api/rfis/99999999', { headers: { Authorization: `Bearer ${T}` } });
ok(missing.status === 404, `RFI không tồn tại -> 404 (got ${missing.status})`);
const list = await api(`/api/projects/${PID}/rfis`, { headers: { Authorization: `Bearer ${T}` } });
ok(Array.isArray(list.data) && list.data.length === 5, `list RFI của dự án = 5 (got ${list.data?.length})`);

summary();
