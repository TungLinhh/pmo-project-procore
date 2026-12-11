import assert from 'node:assert/strict';
import { scratch } from './support/scratch.mjs';
import { seedTestAccounts } from '../tools/fixture-data.mjs';

// QA/QC & AT/VS v2: checklist nghiệm thu → NCR (nguyên nhân + hành động) và
// sự cố an toàn (điều tra → hành động → đóng). DB scratch riêng.
const s = await scratch({ prefix: 'quality', port: 3520 });
const base = 'http://127.0.0.1:3520';
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok, detail });
  console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? `: ${detail}` : ''}`);
};

async function api(as, path, opts = {}) {
  const res = await fetch(`${base}${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(as ? { Authorization: `Bearer ${as}` } : {}),
      ...(opts.headers || {}),
    },
  });
  const raw = await res.text();
  let data;
  try { data = JSON.parse(raw); } catch { data = raw.slice(0, 300); }
  return { status: res.status, data, headers: res.headers };
}
async function login(email) {
  const r = await api(null, '/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password: 'admin123' }) });
  assert.equal(r.status, 200, `login ${email}: ${JSON.stringify(r.data)}`);
  return r.data.token;
}

try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  await seedTestAccounts(s.db);
  const admin = await login('admin@hbg.com');
  const site = await login('site@hbg.com');

  // ── Dự án + thành viên ─────────────────────────────────────────────────
  const project = await api(admin, '/api/projects', {
    method: 'POST', body: JSON.stringify({ code: `QA-${Date.now()}`, name_vi: 'Dự án kiểm thử QA/AT' }),
  });
  assert.equal(project.status, 201, JSON.stringify(project.data));
  const pid = project.data.id;
  const siteUser = (await s.db.query("SELECT id FROM users WHERE email='site@hbg.com'")).rows[0];
  const member = await api(admin, `/api/projects/${pid}/members`, {
    method: 'POST', body: JSON.stringify({ user_id: siteUser.id }),
  });
  assert.ok([200, 201].includes(member.status), `add site member: ${member.status}`);

  const other = await api(admin, '/api/projects', {
    method: 'POST', body: JSON.stringify({ code: `QA-OTHER-${Date.now()}`, name_vi: 'Dự án khác' }),
  });
  const otherPid = other.data.id;

  // ── Nghiệm thu + checklist ─────────────────────────────────────────────
  const inspection = await api(site, `/api/projects/${pid}/qa-inspections`, {
    method: 'POST', body: JSON.stringify({ code: `INS-${Date.now()}`, title_vi: 'Nghiệm thu cốt thép tầng 1' }),
  });
  check('site tạo nghiệm thu OPEN', inspection.status === 201 && inspection.data.status === 'OPEN', `${inspection.status}`);
  const inspectionId = inspection.data.id;

  const items = await api(site, `/api/projects/${pid}/quality/qa-inspections/${inspectionId}/items`, {
    method: 'POST',
    body: JSON.stringify({ items: [
      { requirement_vi: 'Đúng đường kính thiết kế' },
      { requirement_vi: 'Khoảng cách đai đúng bản vẽ', result: 'PASS' },
    ] }),
  });
  check('thêm checklist 2 dòng', items.status === 201 && items.data.length === 2, `${items.status} rows=${items.data?.length}`);
  check('seq checklist tăng dần', items.data?.[0]?.seq === 1 && items.data?.[1]?.seq === 2, JSON.stringify(items.data?.map((r) => r.seq)));

  const more = await api(site, `/api/projects/${pid}/quality/qa-inspections/${inspectionId}/items`, {
    method: 'POST', body: JSON.stringify({ items: [{ requirement_vi: 'Vệ sinh bề mặt' }] }),
  });
  check('thêm tiếp không trùng seq', more.status === 201 && more.data[0].seq === 3, String(more.data?.[0]?.seq));

  const badItem = await api(site, `/api/projects/${pid}/quality/qa-inspections/${inspectionId}/items`, {
    method: 'POST', body: JSON.stringify({ items: [{ requirement_vi: 'Sai kết quả', result: 'MAYBE' }] }),
  });
  check('kết quả checklist sai → 422', badItem.status === 422 && badItem.data.code === 'ITEM_INVALID', `${badItem.status} ${badItem.data.code}`);

  const failedItem = await api(site, `/api/qa-inspection-items/${items.data[0].id}`, {
    method: 'PATCH', body: JSON.stringify({ result: 'FAIL', note: 'Thiếu 2 thanh' }),
  });
  check('đánh FAIL một dòng checklist', failedItem.status === 200 && failedItem.data.result === 'FAIL', `${failedItem.status} ${failedItem.data.result}`);

  const failed = await api(site, `/api/qa-inspections/${inspectionId}`, {
    method: 'PATCH', body: JSON.stringify({ status: 'FAILED' }),
  });
  check('nghiệm thu FAILED', failed.status === 200 && failed.data.status === 'FAILED', `${failed.status} ${failed.data.status}`);
  // B1: FAILED tự sinh NCR, nên NCR thủ công dưới đây không gắn lại nghiệm thu đó
  // (partial unique index chặn hai NCR còn sống cho một nghiệm thu).
  check('nghiệm thu FAILED tự sinh NCR', failed.data.auto_ncr?.created === true, JSON.stringify(failed.data.auto_ncr));
  const autoNcr = await api(site, `/api/ncrs/${failed.data.auto_ncr?.id}`);
  check('NCR tự sinh giữ liên kết nghiệm thu', autoNcr.data.inspection_id === inspectionId, String(autoNcr.data.inspection_id));

  // Nghiệm thu PASSED thì checklist bị khoá.
  const passedInspection = await api(site, `/api/projects/${pid}/qa-inspections`, {
    method: 'POST', body: JSON.stringify({ code: `INS-P-${Date.now()}`, title_vi: 'Nghiệm thu đã đạt' }),
  });
  const passedItem = await api(site, `/api/projects/${pid}/quality/qa-inspections/${passedInspection.data.id}/items`, {
    method: 'POST', body: JSON.stringify({ items: [{ requirement_vi: 'Dòng trước khi duyệt' }] }),
  });
  await api(site, `/api/qa-inspections/${passedInspection.data.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'PASSED' }) });
  const lockedItem = await api(site, `/api/qa-inspection-items/${passedItem.data[0].id}`, {
    method: 'PATCH', body: JSON.stringify({ result: 'FAIL' }),
  });
  check('nghiệm thu PASSED khoá checklist → 422', lockedItem.status === 422 && lockedItem.data.code === 'INSPECTION_LOCKED', `${lockedItem.status} ${lockedItem.data.code}`);
  await api(site, `/api/qa-inspections/${passedInspection.data.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'OPEN' }) });
  await api(site, `/api/qa-inspections/${passedInspection.data.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'FAILED' }) });

  // ── NCR ────────────────────────────────────────────────────────────────
  const ncrCode = `NCR-${Date.now()}`;
  const ncr = await api(site, `/api/projects/${pid}/quality/ncrs`, {
    method: 'POST',
    body: JSON.stringify({
      code: ncrCode, title_vi: 'Cốt thép thiếu thanh', severity: 'MAJOR',
      due_date: '2026-12-20',
    }),
  });
  check('tạo NCR thủ công', ncr.status === 201 && ncr.data.status === 'OPEN', `${ncr.status} ${ncr.data.status}`);
  const ncrId = ncr.data.id;

  const duplicate = await api(site, `/api/projects/${pid}/quality/ncrs`, {
    method: 'POST', body: JSON.stringify({ code: ncrCode, title_vi: 'Trùng mã' }),
  });
  check('mã NCR trùng → 409', duplicate.status === 409, `${duplicate.status} ${duplicate.data.code}`);

  const badSeverity = await api(site, `/api/projects/${pid}/quality/ncrs`, {
    method: 'POST', body: JSON.stringify({ code: `NCR-BAD-${Date.now()}`, title_vi: 'Sai mức độ', severity: 'HUGE' }),
  });
  check('mức độ NCR sai → 422', badSeverity.status === 422 && badSeverity.data.code === 'SEVERITY_INVALID', `${badSeverity.status} ${badSeverity.data.code}`);

  // B4: id trong body không phải số không được xuống SQL thành 500; mã >100 ký tự → 422.
  for (const [label, body] of [
    ['zone_id rác', { code: `NCR-GZ-${Date.now()}`, title_vi: 'Zone rác', zone_id: 'abc' }],
    ['owner_id rác', { code: `NCR-GO-${Date.now()}`, title_vi: 'Owner rác', owner_id: 'abc' }],
    ['inspection_id rác', { code: `NCR-GI-${Date.now()}`, title_vi: 'Nghiệm thu rác', inspection_id: 'abc' }],
  ]) {
    const garbage = await api(site, `/api/projects/${pid}/quality/ncrs`, { method: 'POST', body: JSON.stringify(body) });
    check(`tạo NCR: ${label} → 422, không 500`, garbage.status === 422, `${garbage.status}`);
  }
  const patchGarbage = await api(site, `/api/ncrs/${ncrId}`, {
    method: 'PATCH', body: JSON.stringify({ owner_id: 'abc' }),
  });
  check('sửa NCR: owner_id rác → 422, không 500', patchGarbage.status === 422, `${patchGarbage.status}`);
  const longNcr = await api(site, `/api/projects/${pid}/quality/ncrs`, {
    method: 'POST', body: JSON.stringify({ code: 'N'.repeat(101), title_vi: 'Mã quá dài' }),
  });
  check('mã NCR dài hơn 100 ký tự → 422', longNcr.status === 422 && longNcr.data.code === 'CODE_TOO_LONG', `${longNcr.status} ${longNcr.data.code}`);
  const longHse = await api(site, `/api/projects/${pid}/quality/hse-incidents`, {
    method: 'POST', body: JSON.stringify({ code: 'H'.repeat(101), title_vi: 'Mã sự cố quá dài' }),
  });
  check('mã sự cố dài hơn 100 ký tự → 422', longHse.status === 422 && longHse.data.code === 'CODE_TOO_LONG', `${longHse.status} ${longHse.data.code}`);
  const garbageHseZone = await api(site, `/api/projects/${pid}/quality/hse-incidents`, {
    method: 'POST', body: JSON.stringify({ code: `HSE-GZ-${Date.now()}`, title_vi: 'Zone rác', zone_id: 'abc' }),
  });
  check('tạo sự cố: zone_id rác → 422, không 500', garbageHseZone.status === 422, `${garbageHseZone.status}`);

  const jump = await api(site, `/api/ncrs/${ncrId}/transition`, {
    method: 'POST', body: JSON.stringify({ to: 'CLOSED' }),
  });
  check('NCR không nhảy thẳng OPEN → CLOSED', jump.status === 422 && jump.data.code === 'INVALID_TRANSITION', `${jump.status} ${jump.data.code}`);

  const action1 = await api(site, `/api/ncrs/${ncrId}/transition`, {
    method: 'POST', body: JSON.stringify({ to: 'ACTION' }),
  });
  check('NCR OPEN → ACTION', action1.status === 200 && action1.data.status === 'ACTION', `${action1.status} ${action1.data.status}`);
  await api(site, `/api/ncrs/${ncrId}/transition`, { method: 'POST', body: JSON.stringify({ to: 'VERIFY' }) });

  const noCause = await api(site, `/api/ncrs/${ncrId}/transition`, {
    method: 'POST', body: JSON.stringify({ to: 'CLOSED' }),
  });
  check('đóng NCR thiếu nguyên nhân → 422', noCause.status === 422 && noCause.data.code === 'ROOT_CAUSE_REQUIRED', `${noCause.status} ${noCause.data.code}`);

  const noAction = await api(site, `/api/ncrs/${ncrId}/transition`, {
    method: 'POST', body: JSON.stringify({ to: 'CLOSED', root_cause: 'Thiếu kiểm tra trước khi buộc' }),
  });
  check('đóng NCR thiếu hành động → 422', noAction.status === 422 && noAction.data.code === 'ACTION_REQUIRED', `${noAction.status} ${noAction.data.code}`);

  const added = await api(site, `/api/ncrs/${ncrId}/actions`, {
    method: 'POST', body: JSON.stringify({ action_vi: 'Bổ sung 2 thanh và kiểm tra lại', due_date: '2026-12-18' }),
  });
  check('thêm hành động khắc phục', added.status === 201 && added.data.status === 'OPEN', `${added.status} ${added.data.status}`);
  const actionId = added.data.id;

  const stillOpen = await api(site, `/api/ncrs/${ncrId}/transition`, {
    method: 'POST', body: JSON.stringify({ to: 'CLOSED', root_cause: 'Thiếu kiểm tra trước khi buộc' }),
  });
  check('hành động chưa DONE thì chưa đóng được', stillOpen.status === 422 && stillOpen.data.code === 'ACTION_REQUIRED', `${stillOpen.status} ${stillOpen.data.code}`);

  const done = await api(site, `/api/ncr-actions/${actionId}`, {
    method: 'PATCH', body: JSON.stringify({ status: 'DONE' }),
  });
  check('đánh dấu hành động DONE', done.status === 200 && done.data.status === 'DONE' && done.data.completed_at, `${done.status} ${done.data.status}`);

  // Chỉ sửa ghi chú: không được dời completed_at, audit không được ghi COMPLETE.
  const noteOnly = await api(site, `/api/ncr-actions/${actionId}`, {
    method: 'PATCH', body: JSON.stringify({ note: 'Chỉ sửa ghi chú' }),
  });
  check('PATCH chỉ note: completed_at không đổi',
    noteOnly.status === 200 && noteOnly.data.completed_at === done.data.completed_at,
    `${done.data.completed_at} → ${noteOnly.data.completed_at}`);
  const noteAudit = (await s.db.query(
    "SELECT action FROM audit_log WHERE resource_type = 'ncr_action' AND resource_id = $1 ORDER BY id DESC LIMIT 1",
    [actionId],
  )).rows[0];
  check('PATCH chỉ note: audit là UPDATE, không COMPLETE', noteAudit?.action === 'UPDATE', String(noteAudit?.action));

  // Có status DONE lần đầu: completed_at phải được đặt.
  const secondAction = await api(site, `/api/ncrs/${ncrId}/actions`, {
    method: 'POST', body: JSON.stringify({ action_vi: 'Hành động thứ hai' }),
  });
  const firstDone = await api(site, `/api/ncr-actions/${secondAction.data.id}`, {
    method: 'PATCH', body: JSON.stringify({ status: 'DONE' }),
  });
  check('PATCH status DONE lần đầu: completed_at được đặt',
    firstDone.status === 200 && firstDone.data.status === 'DONE' && !!firstDone.data.completed_at,
    String(firstDone.data.completed_at));

  const selfClose = await api(site, `/api/ncrs/${ncrId}/transition`, {
    method: 'POST', body: JSON.stringify({ to: 'CLOSED', root_cause: 'Thiếu kiểm tra trước khi buộc' }),
  });
  check('người tạo không tự đóng NCR → 403', selfClose.status === 403 && selfClose.data.code === 'SELF_APPROVAL_FORBIDDEN', `${selfClose.status} ${selfClose.data.code}`);

  const closed = await api(admin, `/api/ncrs/${ncrId}/transition`, {
    method: 'POST', body: JSON.stringify({ to: 'CLOSED', root_cause: 'Thiếu kiểm tra trước khi buộc' }),
  });
  check('người khác đóng NCR', closed.status === 200 && closed.data.status === 'CLOSED' && closed.data.root_cause, `${closed.status} ${closed.data.status}`);

  const reopenAction = await api(admin, `/api/ncrs/${ncrId}/actions`, {
    method: 'POST', body: JSON.stringify({ action_vi: 'Mở lại' }),
  });
  check('NCR đã đóng không thêm hành động → 409', reopenAction.status === 409 && reopenAction.data.code === 'NCR_LOCKED', `${reopenAction.status} ${reopenAction.data.code}`);

  // ── Sự cố AT/VS ────────────────────────────────────────────────────────
  const incidentCode = `HSE-${Date.now()}`;
  const incident = await api(site, `/api/projects/${pid}/quality/hse-incidents`, {
    method: 'POST',
    body: JSON.stringify({
      code: incidentCode, title_vi: 'Ngã giàn giáo', incident_type: 'INJURY', severity: 'HIGH',
      occurred_at: '2026-12-01T08:30:00.000Z', lost_days: 2, location: 'Trục B tầng 3',
      description: 'Công nhân trượt chân khi tháo giàn giáo',
    }),
  });
  check('tạo sự cố AT/VS', incident.status === 201 && incident.data.status === 'REPORTED', `${incident.status} ${incident.data.status}`);
  check('sự cố lưu số ngày nghỉ', Number(incident.data.lost_days) === 2, String(incident.data.lost_days));
  const incidentId = incident.data.id;

  const badType = await api(site, `/api/projects/${pid}/quality/hse-incidents`, {
    method: 'POST', body: JSON.stringify({ code: `HSE-B-${Date.now()}`, title_vi: 'Sai loại', incident_type: 'FIRE' }),
  });
  check('loại sự cố sai → 422', badType.status === 422 && badType.data.code === 'TYPE_INVALID', `${badType.status} ${badType.data.code}`);

  const jumpIncident = await api(site, `/api/hse-incidents/${incidentId}/transition`, {
    method: 'POST', body: JSON.stringify({ to: 'ACTION' }),
  });
  check('sự cố không nhảy REPORTED → ACTION', jumpIncident.status === 422 && jumpIncident.data.code === 'INVALID_TRANSITION', `${jumpIncident.status} ${jumpIncident.data.code}`);

  const investigating = await api(site, `/api/hse-incidents/${incidentId}/transition`, {
    method: 'POST', body: JSON.stringify({ to: 'INVESTIGATING', investigator: 'An toàn lao động' }),
  });
  check('sự cố REPORTED → INVESTIGATING', investigating.status === 200 && investigating.data.status === 'INVESTIGATING', `${investigating.status} ${investigating.data.status}`);

  const patched = await api(site, `/api/hse-incidents/${incidentId}`, {
    method: 'PATCH', body: JSON.stringify({ root_cause: 'Giàn giáo chưa được khoá chân' }),
  });
  check('ghi nguyên nhân gốc', patched.status === 200 && patched.data.root_cause, `${patched.status}`);

  const incidentAction = await api(site, `/api/hse-incidents/${incidentId}/transition`, {
    method: 'POST', body: JSON.stringify({ to: 'ACTION' }),
  });
  check('sự cố INVESTIGATING → ACTION', incidentAction.status === 200 && incidentAction.data.status === 'ACTION', `${incidentAction.status} ${incidentAction.data.status}`);

  const closeNoHseAction = await api(admin, `/api/hse-incidents/${incidentId}/transition`, {
    method: 'POST', body: JSON.stringify({ to: 'CLOSED' }),
  });
  check('sự cố mức cao thiếu hành động → 422', closeNoHseAction.status === 422 && closeNoHseAction.data.code === 'ACTION_REQUIRED', `${closeNoHseAction.status} ${closeNoHseAction.data.code}`);

  const hseAdded = await api(site, `/api/hse-incidents/${incidentId}/actions`, {
    method: 'POST', body: JSON.stringify({ action_vi: 'Huấn luyện lại và khoá chân giàn giáo' }),
  });
  check('thêm hành động AT/VS', hseAdded.status === 201, String(hseAdded.status));
  await api(site, `/api/hse-actions/${hseAdded.data.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'DONE' }) });

  const selfCloseIncident = await api(site, `/api/hse-incidents/${incidentId}/transition`, {
    method: 'POST', body: JSON.stringify({ to: 'CLOSED' }),
  });
  check('người báo cáo không tự đóng sự cố → 403', selfCloseIncident.status === 403 && selfCloseIncident.data.code === 'SELF_APPROVAL_FORBIDDEN', `${selfCloseIncident.status} ${selfCloseIncident.data.code}`);

  const closedIncident = await api(admin, `/api/hse-incidents/${incidentId}/transition`, {
    method: 'POST', body: JSON.stringify({ to: 'CLOSED' }),
  });
  check('người khác đóng sự cố', closedIncident.status === 200 && closedIncident.data.status === 'CLOSED', `${closedIncident.status} ${closedIncident.data.status}`);

  // ── Tổng hợp + việc cần xử lý ──────────────────────────────────────────
  const failedOnly = await api(site, `/api/projects/${pid}/qa-inspections`, {
    method: 'POST', body: JSON.stringify({ code: `INS-F-${Date.now()}`, title_vi: 'Nghiệm thu hỏng chưa lập NCR' }),
  });
  await api(site, `/api/qa-inspections/${failedOnly.data.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'FAILED' }) });

  const overdueNcr = await api(site, `/api/projects/${pid}/quality/ncrs`, {
    method: 'POST', body: JSON.stringify({ code: `NCR-LATE-${Date.now()}`, title_vi: 'NCR quá hạn', due_date: '2020-01-01' }),
  });
  check('tạo NCR quá hạn', overdueNcr.status === 201, String(overdueNcr.status));

  const openIncident = await api(site, `/api/projects/${pid}/quality/hse-incidents`, {
    method: 'POST', body: JSON.stringify({ code: `HSE-OPEN-${Date.now()}`, title_vi: 'Near-miss chưa đóng' }),
  });
  check('tạo sự cố đang mở', openIncident.status === 201, String(openIncident.status));

  const summary = await api(site, `/api/projects/${pid}/quality/summary`);
  const dq = (code) => (summary.data.data_quality || []).find((row) => row.code === code)?.count;
  check('summary trả về 200', summary.status === 200, String(summary.status));
  check('summary đếm NCR đang mở', summary.data.open_ncr === 4, `open_ncr=${summary.data.open_ncr}`);
  check('summary báo NCR quá hạn', dq('NCR_OVERDUE') === 1, JSON.stringify(summary.data.data_quality));
  check('summary báo NCR chưa có hành động', dq('NCR_NO_ACTION') === 4, JSON.stringify(summary.data.data_quality));
  // B1: mỗi nghiệm thu FAILED giờ tự có NCR, nên nhóm lỗ hổng này phải rỗng.
  check('summary không còn nghiệm thu FAILED chưa có NCR', dq('FAILED_INSPECTION_NO_NCR') === undefined, JSON.stringify(summary.data.data_quality));
  check('summary báo sự cố đang mở', dq('INCIDENT_OPEN') === 1 && summary.data.open_incidents === 1, JSON.stringify(summary.data.data_quality));

  // ── Cách ly dự án ──────────────────────────────────────────────────────
  const crossList = await api(site, `/api/projects/${otherPid}/quality/ncrs`);
  check('site xem NCR dự án khác → 404', crossList.status === 404, String(crossList.status));
  const crossNcr = await api(site, `/api/ncrs/${ncrId}`);
  check('site đọc NCR dự án mình theo id', crossNcr.status === 200, String(crossNcr.status));

  const audit = (await s.db.query(
    "SELECT count(*)::int AS n FROM audit_log WHERE resource_type IN ('ncr','hse_incident','ncr_action','hse_action','qa_inspection_item')",
  )).rows[0].n;
  check('mọi thao tác QA/AT đều ghi audit', audit >= 10, `audit_rows=${audit}`);

  // ── Audit NCR duyệt nhiều cấp: ghi trạng thái THẬT sau commit ──────────
  const chain = await api(admin, '/api/approval-chains', {
    method: 'POST',
    body: JSON.stringify({ resource_type: 'ncr', levels: [{ level: 1, role: 'PM' }, { level: 2, role: 'TECHNICAL' }] }),
  });
  check('cấu hình chain NCR 2 cấp', chain.status === 200, `${chain.status}`);

  const multi = await api(site, `/api/projects/${pid}/quality/ncrs`, {
    method: 'POST',
    body: JSON.stringify({ code: `NCR-MULTI-${Date.now()}`, title_vi: 'NCR duyệt hai cấp', severity: 'MAJOR' }),
  });
  const multiId = multi.data.id;
  await api(site, `/api/ncrs/${multiId}/transition`, { method: 'POST', body: JSON.stringify({ to: 'ACTION' }) });
  await api(site, `/api/ncrs/${multiId}/transition`, { method: 'POST', body: JSON.stringify({ to: 'VERIFY' }) });
  const multiAction = await api(site, `/api/ncrs/${multiId}/actions`, {
    method: 'POST', body: JSON.stringify({ action_vi: 'Khắc phục mối hàn' }),
  });
  await api(site, `/api/ncr-actions/${multiAction.data.id}`, {
    method: 'PATCH', body: JSON.stringify({ status: 'DONE' }),
  });
  const lastNcrAudit = async () => {
    const row = (await s.db.query(
      "SELECT action, after FROM audit_log WHERE resource_type = 'ncr' AND resource_id = $1 ORDER BY id DESC LIMIT 1",
      [multiId],
    )).rows[0];
    return { action: row?.action, after: typeof row?.after === 'string' ? JSON.parse(row.after) : row?.after };
  };

  const level1 = await api(admin, `/api/ncrs/${multiId}/transition`, {
    method: 'POST', body: JSON.stringify({ to: 'CLOSED', root_cause: 'Que hàn ẩm' }),
  });
  const audit1 = await lastNcrAudit();
  check('NCR cấp 1/2: bản ghi vẫn chưa đóng',
    level1.status === 200 && level1.data.status === 'VERIFY' && level1.data.approval?.status === 'PENDING',
    `${level1.data?.status} approval=${level1.data?.approval?.status}`);
  check('NCR cấp 1/2: audit ghi trạng thái thật, không CLOSED',
    audit1.after?.status === level1.data?.status && audit1.after?.status !== 'CLOSED',
    `audit=${JSON.stringify(audit1.after)}`);

  const level2 = await api(admin, `/api/ncrs/${multiId}/transition`, {
    method: 'POST', body: JSON.stringify({ to: 'CLOSED', root_cause: 'Que hàn ẩm' }),
  });
  const audit2 = await lastNcrAudit();
  check('NCR cấp 2/2: đóng thật', level2.status === 200 && level2.data.status === 'CLOSED', `${level2.status} ${level2.data?.status}`);
  check('NCR cấp 2/2: audit ghi CLOSED', audit2.action === 'APPROVE' && audit2.after?.status === 'CLOSED',
    `action=${audit2.action} after=${JSON.stringify(audit2.after)}`);

  // B5: đóng sự cố nhiều cấp — investigator nhập ở cấp 1 phải còn sau khi cấp 1 duyệt.
  const hseChain = await api(admin, '/api/approval-chains', {
    method: 'POST',
    body: JSON.stringify({ resource_type: 'hse_incident', levels: [{ level: 1, role: 'PM' }, { level: 2, role: 'TECHNICAL' }] }),
  });
  check('cấu hình chain sự cố 2 cấp', hseChain.status === 200, `${hseChain.status}`);
  const multiHse = await api(site, `/api/projects/${pid}/quality/hse-incidents`, {
    method: 'POST',
    body: JSON.stringify({ code: `HSE-MULTI-${Date.now()}`, title_vi: 'Sự cố duyệt hai cấp', incident_type: 'INJURY', severity: 'HIGH' }),
  });
  const multiHseId = multiHse.data.id;
  await api(site, `/api/hse-incidents/${multiHseId}/transition`, { method: 'POST', body: JSON.stringify({ to: 'INVESTIGATING' }) });
  await api(site, `/api/hse-incidents/${multiHseId}/transition`, { method: 'POST', body: JSON.stringify({ to: 'ACTION' }) });
  const multiHseAction = await api(site, `/api/hse-incidents/${multiHseId}/actions`, {
    method: 'POST', body: JSON.stringify({ action_vi: 'Khắc phục giàn giáo' }),
  });
  await api(site, `/api/hse-actions/${multiHseAction.data.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'DONE' }) });
  const hseLevel1 = await api(admin, `/api/hse-incidents/${multiHseId}/transition`, {
    method: 'POST', body: JSON.stringify({ to: 'CLOSED', root_cause: 'Giàn giáo chưa khoá', investigator: 'Nguyễn Văn An' }),
  });
  const hseAfterLevel1 = await api(site, `/api/hse-incidents/${multiHseId}`);
  check('sự cố cấp 1/2: chưa đóng nhưng đã lưu investigator',
    hseLevel1.status === 200 && hseAfterLevel1.data?.status === 'ACTION' && hseAfterLevel1.data?.investigator === 'Nguyễn Văn An',
    `${hseLevel1.status} status=${hseAfterLevel1.data?.status} investigator=${hseAfterLevel1.data?.investigator}`);
  const hseLevel2 = await api(admin, `/api/hse-incidents/${multiHseId}/transition`, {
    method: 'POST', body: JSON.stringify({ to: 'CLOSED', root_cause: 'Giàn giáo chưa khoá' }),
  });
  check('sự cố cấp 2/2: đóng thật và vẫn giữ investigator',
    hseLevel2.status === 200 && hseLevel2.data?.status === 'CLOSED' && hseLevel2.data?.investigator === 'Nguyễn Văn An',
    `${hseLevel2.status} ${hseLevel2.data?.status} investigator=${hseLevel2.data?.investigator}`);
  const badNcr = await api(admin, '/api/ncrs/abc');
  check('GET /ncrs/abc -> 404 (khong 500)', badNcr.status === 404, String(badNcr.status));
} finally {
  await s.close();
}

const failedChecks = checks.filter((row) => !row.ok);
console.log(`\n=== QA/QC & AT/VS: ${checks.length - failedChecks.length}/${checks.length} PASS ===\n`);
if (failedChecks.length) process.exitCode = 1;
