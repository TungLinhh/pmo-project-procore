import '../tools/require-test-target.mjs';
// Submittals v2 — vòng đời tài liệu: bản sửa tuyến tính + nhiều cấp duyệt.
//
// Bài này dựng dự án throwaway của chính nó, không dựa vào dữ liệu demo và
// không giả định id=1. Mọi dòng tạo ra được xoá ở `process.on('exit')` để
// chạy trong bộ không để lại rác.
import { psqlQuery, apiBase } from '../tools/env.mjs';

const BASE = apiBase();
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, ok: !!cond });
  console.log(`  ${cond ? '✅' : '❌'} ${name}${detail ? `: ${detail}` : ''}`);
};

async function api(token, path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(opts.headers || {}) },
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text.slice(0, 300); }
  return { status: res.status, data };
}

const login = await api(null, '/api/auth/login', {
  method: 'POST',
  body: JSON.stringify({
    email: process.env.ADMIN_EMAIL || 'admin@hbg.com',
    password: process.env.ADMIN_PASSWORD || process.env.ADMIN_INITIAL_PASSWORD || 'admin123',
  }),
});
const T = login.data?.token;
if (!T) { console.error('login failed', login.status, login.data); process.exit(1); }
ok('login', login.status === 200 && !!T);

const pj = await api(T, '/api/projects', {
  method: 'POST',
  body: JSON.stringify({ code: `SUB-E2E-${Date.now()}`, name_vi: 'Dự án kiểm thử submittals' }),
});
const PID = pj.data?.id;
if (!PID) { console.error('project setup failed', pj.status, pj.data); process.exit(1); }
ok('setup throwaway project', pj.status === 201, `id=${PID}`);

// Dọn dẹp: xoá con trước, cha sau. `submittals` xoá thì revision/review/
// transmittal theo ON DELETE CASCADE, nhưng xoá tường minh để lỗi FK lộ ra.
process.on('exit', () => {
  try {
    psqlQuery(`DELETE FROM notifications WHERE project_id = ${PID}`);
    psqlQuery(`DELETE FROM submittal_transmittals WHERE submittal_id IN (SELECT id FROM submittals WHERE project_id = ${PID})`);
    psqlQuery(`DELETE FROM submittal_reviews WHERE revision_id IN (SELECT r.id FROM submittal_revisions r JOIN submittals s ON s.id = r.submittal_id WHERE s.project_id = ${PID})`);
    psqlQuery(`DELETE FROM submittal_revisions WHERE submittal_id IN (SELECT id FROM submittals WHERE project_id = ${PID})`);
    psqlQuery(`DELETE FROM submittals WHERE project_id = ${PID}`);
    psqlQuery(`DELETE FROM project_members WHERE project_id = ${PID}`);
    psqlQuery(`DELETE FROM zones WHERE project_id = ${PID}`);
    psqlQuery(`DELETE FROM audit_log WHERE resource_type IN ('submittal','submittal_revision','submittal_review','submittal_transmittal') AND context::text LIKE '%"project_id":${PID}%'`);
    psqlQuery(`DELETE FROM audit_log WHERE resource_type = 'projects' AND resource_id = ${PID}`);
    psqlQuery(`DELETE FROM projects WHERE id = ${PID}`);
    console.log(`cleanup: project ${PID} + submittal rows removed`);
  } catch (e) {
    console.error('cleanup failed:', e.message.slice(0, 200));
  }
});

// ── Luồng 1 cấp duyệt ────────────────────────────────────────────────────────
const code = `SUB-${Date.now()}`;
const created = await api(T, `/api/projects/${PID}/submittals`, {
  method: 'POST',
  body: JSON.stringify({ type: 'SHOP_DRAWING', code, title_vi: 'Bản vẽ thử' }),
});
const SID = created.data?.id;
ok('create submittal', created.status === 201 && SID > 0, `status=${created.status} id=${SID}`);
ok('create: DRAFT + revision 0', created.data?.status === 'DRAFT' && created.data?.current_revision_no === 0);

const dupCode = await api(T, `/api/projects/${PID}/submittals`, {
  method: 'POST',
  body: JSON.stringify({ type: 'SHOP_DRAWING', code }),
});
ok('duplicate code → 409', dupCode.status === 409, `status=${dupCode.status}`);

const noRev = await api(T, `/api/submittals/${SID}/transition`, { method: 'POST', body: JSON.stringify({ to_status: 'SUBMITTED' }) });
ok('submit without revision → 422 REVISION_REQUIRED', noRev.status === 422 && noRev.data?.code === 'REVISION_REQUIRED', `status=${noRev.status} code=${noRev.data?.code}`);

const rev1 = await api(T, `/api/submittals/${SID}/revisions`, {
  method: 'POST',
  body: JSON.stringify({ note: 'Bản trình lần 1', files: [{ name: 'a.pdf' }] }),
});
ok('create revision 1', rev1.status === 201 && rev1.data?.revision_no === 1, `status=${rev1.status} rev=${rev1.data?.revision_no}`);

const afterRev = await api(T, `/api/submittals/${SID}`);
ok('revision đưa submittal sang SUBMITTED', afterRev.data?.status === 'SUBMITTED' && afterRev.data?.current_revision_no === 1, `status=${afterRev.data?.status}`);

const review1 = await api(T, `/api/submittals/${SID}/reviews`, {
  method: 'POST',
  body: JSON.stringify({ level: 1, result: 'APPROVED', comment: 'Đạt' }),
});
ok('review cấp 1 APPROVED', review1.status === 201, `status=${review1.status}`);
const afterReview = await api(T, `/api/submittals/${SID}`);
ok('đủ cấp ⇒ APPROVED + approved_at', afterReview.data?.status === 'APPROVED' && !!afterReview.data?.approved_at, `status=${afterReview.data?.status}`);

const dupReview = await api(T, `/api/submittals/${SID}/reviews`, {
  method: 'POST',
  body: JSON.stringify({ level: 1, result: 'REJECTED' }),
});
ok('review trùng cấp → 422 (đã duyệt xong)', dupReview.status === 422, `status=${dupReview.status}`);

const revOnApproved = await api(T, `/api/submittals/${SID}/revisions`, { method: 'POST', body: JSON.stringify({}) });
ok('không tạo bản sửa khi APPROVED → 422', revOnApproved.status === 422, `status=${revOnApproved.status}`);

const ifc = await api(T, `/api/submittals/${SID}/transition`, { method: 'POST', body: JSON.stringify({ to_status: 'IFC' }) });
ok('APPROVED → IFC', ifc.status === 200 && ifc.data?.status === 'IFC' && !!ifc.data?.ifc_at, `status=${ifc.status}`);

const tr = await api(T, `/api/submittals/${SID}/transmittals`, {
  method: 'POST',
  body: JSON.stringify({ direction: 'OUT', counterparty: 'TVGS' }),
});
ok('transmittal OUT', tr.status === 201 && tr.data?.direction === 'OUT', `status=${tr.status}`);

const detail = await api(T, `/api/submittals/${SID}`);
ok('detail có revisions/reviews/transmittals',
  detail.data?.revisions?.length === 1 && detail.data?.reviews?.length === 1 && detail.data?.transmittals?.length === 1,
  `rev=${detail.data?.revisions?.length} review=${detail.data?.reviews?.length} tr=${detail.data?.transmittals?.length}`);

// ── Luồng 2 cấp duyệt: cấp 1 xong chưa được coi là APPROVED ─────────────────
const code2 = `SUB-MULTI-${Date.now()}`;
const c2 = await api(T, `/api/projects/${PID}/submittals`, {
  method: 'POST',
  body: JSON.stringify({ type: 'MATERIAL', code: code2, required_levels: 2 }),
});
const SID2 = c2.data?.id;
ok('create submittal 2 cấp', c2.status === 201 && c2.data?.required_levels === 2, `id=${SID2}`);

const r2 = await api(T, `/api/submittals/${SID2}/revisions`, { method: 'POST', body: JSON.stringify({}) });
ok('revision 1 cho chuỗi 2 cấp', r2.status === 201, `status=${r2.status}`);

const m1 = await api(T, `/api/submittals/${SID2}/reviews`, { method: 'POST', body: JSON.stringify({ level: 1, result: 'APPROVED' }) });
const d2a = await api(T, `/api/submittals/${SID2}`);
ok('cấp 1/2 ⇒ REVIEWING (chưa duyệt xong)', m1.status === 201 && d2a.data?.status === 'REVIEWING', `status=${d2a.data?.status}`);

const m2 = await api(T, `/api/submittals/${SID2}/reviews`, { method: 'POST', body: JSON.stringify({ level: 2, result: 'APPROVED_WITH_COMMENTS' }) });
const d2b = await api(T, `/api/submittals/${SID2}`);
ok('cấp 2/2 có comment ⇒ APPROVED_WITH_COMMENTS', m2.status === 201 && d2b.data?.status === 'APPROVED_WITH_COMMENTS', `status=${d2b.data?.status}`);

// Từ chối phải chặn cả chuỗi, không chờ đủ cấp.
const code3 = `SUB-REJ-${Date.now()}`;
const c3 = await api(T, `/api/projects/${PID}/submittals`, {
  method: 'POST',
  body: JSON.stringify({ type: 'METHOD_STATEMENT', code: code3, required_levels: 3 }),
});
const SID3 = c3.data?.id;
await api(T, `/api/submittals/${SID3}/revisions`, { method: 'POST', body: JSON.stringify({}) });
await api(T, `/api/submittals/${SID3}/reviews`, { method: 'POST', body: JSON.stringify({ level: 1, result: 'REJECTED', comment: 'Sai biện pháp' }) });
const d3 = await api(T, `/api/submittals/${SID3}`);
ok('một cấp REJECTED ⇒ REJECTED (dừng chuỗi)', d3.data?.status === 'REJECTED', `status=${d3.data?.status}`);

// ── Ràng buộc tenant/route ──────────────────────────────────────────────────
const missing = await api(T, `/api/submittals/99999999`);
ok('submittal không tồn tại → 404', missing.status === 404, `status=${missing.status}`);

const badType = await api(T, `/api/projects/${PID}/submittals`, {
  method: 'POST',
  body: JSON.stringify({ type: 'NOPE', code: `SUB-BAD-${Date.now()}` }),
});
ok('type lạ → 422', badType.status === 422, `status=${badType.status}`);

const list = await api(T, `/api/projects/${PID}/submittals`);
ok('list theo dự án trả đủ 3', list.status === 200 && list.data?.length === 3, `count=${list.data?.length}`);

// ── Một đường quyết định duyệt: transition không được duyệt thay engine ────
const decCode = `SUB-DEC-${Date.now()}`;
const cDec = await api(T, `/api/projects/${PID}/submittals`, {
  method: 'POST',
  body: JSON.stringify({ type: 'MATERIAL', code: decCode, required_levels: 2 }),
});
const SID_DEC = cDec.data?.id;
ok('tạo submittal cho ca transition→APPROVED', cDec.status === 201 && SID_DEC > 0, `id=${SID_DEC}`);
await api(T, `/api/submittals/${SID_DEC}/revisions`, { method: 'POST', body: JSON.stringify({}) });

const trApprove = await api(T, `/api/submittals/${SID_DEC}/transition`, {
  method: 'POST', body: JSON.stringify({ to_status: 'APPROVED' }),
});
ok('transition SUBMITTED → APPROVED bị chặn', trApprove.status === 422, `status=${trApprove.status} code=${trApprove.data?.code}`);
const dDec = await api(T, `/api/submittals/${SID_DEC}`);
ok('transition bị chặn không đổi trạng thái', dDec.data?.status === 'SUBMITTED', `status=${dDec.data?.status}`);
const stepsDecision = psqlQuery(`SELECT count(*)::int FROM approval_steps WHERE instance_id IN (SELECT id FROM approval_instances WHERE resource_type = 'submittal' AND resource_id = ${SID_DEC})`);
ok('transition không sinh approval_steps quyết định', stepsDecision === '0', `steps=${stepsDecision}`);

// Duyệt đủ cấp qua engine rồi kiểm vòng duyệt đã đóng (không còn PENDING).
const dec1 = await api(T, `/api/submittals/${SID_DEC}/reviews`, { method: 'POST', body: JSON.stringify({ level: 1, result: 'APPROVED' }) });
const dec2 = await api(T, `/api/submittals/${SID_DEC}/reviews`, { method: 'POST', body: JSON.stringify({ level: 2, result: 'APPROVED' }) });
const dDec2 = await api(T, `/api/submittals/${SID_DEC}`);
ok('duyệt đủ cấp qua engine ⇒ APPROVED', dec1.status === 201 && dec2.status === 201 && dDec2.data?.status === 'APPROVED',
  `review=${dec1.status}/${dec2.status} status=${dDec2.data?.status}`);
const pendingDecision = psqlQuery(`SELECT count(*)::int FROM approval_instances WHERE resource_type = 'submittal' AND resource_id = ${SID_DEC} AND status = 'PENDING'`);
ok('duyệt đủ cấp ⇒ không còn approval PENDING', pendingDecision === '0', `pending=${pendingDecision}`);

// ── Trình lại sau từ chối phải qua bản sửa mới ──────────────────────────────
const rejCode = `SUB-RESUB-${Date.now()}`;
const cRej = await api(T, `/api/projects/${PID}/submittals`, {
  method: 'POST',
  body: JSON.stringify({ type: 'MATERIAL', code: rejCode, required_levels: 2 }),
});
const SID_REJ = cRej.data?.id;
ok('tạo submittal cho ca trình lại', cRej.status === 201 && SID_REJ > 0, `id=${SID_REJ}`);
await api(T, `/api/submittals/${SID_REJ}/revisions`, { method: 'POST', body: JSON.stringify({}) });
const rej1 = await api(T, `/api/submittals/${SID_REJ}/reviews`, { method: 'POST', body: JSON.stringify({ level: 1, result: 'REJECTED', comment: 'Thiếu chữ ký' }) });
const dRej = await api(T, `/api/submittals/${SID_REJ}`);
ok('từ chối cấp 1 ⇒ REJECTED', rej1.status === 201 && dRej.data?.status === 'REJECTED', `status=${dRej.data?.status}`);

const trResubmit = await api(T, `/api/submittals/${SID_REJ}/transition`, { method: 'POST', body: JSON.stringify({ to_status: 'SUBMITTED' }) });
ok('transition REJECTED → SUBMITTED bị chặn', trResubmit.status === 422, `status=${trResubmit.status} code=${trResubmit.data?.code}`);

const revResubmit = await api(T, `/api/submittals/${SID_REJ}/revisions`, { method: 'POST', body: JSON.stringify({ note: 'Sửa sau từ chối' }) });
ok('bản sửa mới sau từ chối', revResubmit.status === 201 && revResubmit.data?.revision_no === 2, `status=${revResubmit.status} rev=${revResubmit.data?.revision_no}`);
const dResubmit = await api(T, `/api/submittals/${SID_REJ}`);
ok('bản sửa mới ⇒ SUBMITTED', dResubmit.data?.status === 'SUBMITTED' && dResubmit.data?.current_revision_no === 2,
  `status=${dResubmit.data?.status} rev=${dResubmit.data?.current_revision_no}`);
const reviewNewRound = await api(T, `/api/submittals/${SID_REJ}/reviews`, { method: 'POST', body: JSON.stringify({ level: 1, result: 'APPROVED' }) });
ok('review cấp 1 vòng mới không 409', reviewNewRound.status === 201, `status=${reviewNewRound.status} code=${reviewNewRound.data?.code}`);

// ── required_levels không được vượt trần của chain ──────────────────────────
const tooManyLevels = await api(T, `/api/projects/${PID}/submittals`, {
  method: 'POST',
  body: JSON.stringify({ type: 'MATERIAL', code: `SUB-LVL10-${Date.now()}`, required_levels: 10 }),
});
ok('required_levels 10 → 422 REQUIRED_LEVELS_EXCEEDED',
  tooManyLevels.status === 422 && tooManyLevels.data?.code === 'REQUIRED_LEVELS_EXCEEDED',
  `status=${tooManyLevels.status} code=${tooManyLevels.data?.code}`);
const fiveLevels = await api(T, `/api/projects/${PID}/submittals`, {
  method: 'POST',
  body: JSON.stringify({ type: 'MATERIAL', code: `SUB-LVL5-${Date.now()}`, required_levels: 5 }),
});
const SID_L5 = fiveLevels.data?.id;
ok('required_levels 5 vẫn nhận', fiveLevels.status === 201 && fiveLevels.data?.required_levels === 5, `status=${fiveLevels.status}`);
await api(T, `/api/submittals/${SID_L5}/revisions`, { method: 'POST', body: JSON.stringify({}) });
const dL5 = await api(T, `/api/submittals/${SID_L5}`);
ok('required_levels 5 ⇒ total_levels 5', dL5.data?.approval?.total_levels === 5, `total=${dL5.data?.approval?.total_levels}`);

// N3 (vòng 5): PATCH không ghi status vào audit after (chỉ trường được sửa).
const patchAudit = await api(T, `/api/submittals/${SID}`, { method: 'PATCH', body: JSON.stringify({ title_vi: 'Bản vẽ sửa tên', status: 'APPROVED' }) });
const auditText = psqlQuery(`SELECT after::text AS a FROM audit_log WHERE resource_type = 'submittal' AND resource_id = ${SID} ORDER BY id DESC LIMIT 1`);
ok('PATCH submittal audit khong chua status bi chua ghi', patchAudit.status === 200 && !/"status"\s*:\s*"APPROVED"/.test(auditText),
  `status=${patchAudit.status} audit_after=${auditText.slice(0, 120)}`);
const badId = await api(T, '/api/submittals/abc');
ok('GET /submittals/abc -> 404 (khong 500)', badId.status === 404, `status=${badId.status}`);

const failed = results.filter((r) => !r.ok);
console.log(`\n=== Submittals: ${results.length - failed.length}/${results.length} PASS ===`);
process.exit(failed.length ? 1 : 0);
