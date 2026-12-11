import assert from 'node:assert/strict';
import { scratch } from './support/scratch.mjs';
import { seedTestAccounts } from '../tools/fixture-data.mjs';

// Nhập liệu hiện trường (Pha 6): báo cáo ngày → dòng khối lượng gắn BOQ →
// trình → duyệt → khối lượng vào progress-summary. Duyệt xong thì khoá sửa;
// sai thì huỷ báo cáo (CLOSED + lý do) và nhập bản mới.
//
// DB scratch riêng, đúng một dự án kiểm thử; không đụng dữ liệu vận hành.
const s = await scratch({ prefix: 'field_input', port: 3519 });
const base = 'http://127.0.0.1:3519';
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
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text.slice(0, 300); }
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

  // ── Dự án + thành viên ───────────────────────────────────────────────────
  const projectRes = await api(admin, '/api/projects', {
    method: 'POST', body: JSON.stringify({ code: `FIELD-${Date.now()}`, name_vi: 'Dự án nhập liệu hiện trường' }),
  });
  assert.equal(projectRes.status, 201, JSON.stringify(projectRes.data));
  const pid = projectRes.data.id;
  const users = (await s.db.query("SELECT id, email FROM users WHERE email IN ('pm@hbg.com','site@hbg.com')")).rows;
  const pm = users.find((u) => u.email === 'pm@hbg.com');
  const site = users.find((u) => u.email === 'site@hbg.com');
  for (const user of [pm, site]) {
    const m = await api(admin, `/api/projects/${pid}/members`, { method: 'POST', body: JSON.stringify({ user_id: user.id }) });
    assert.ok([200, 201].includes(m.status), `add member ${user.email}: ${m.status}`);
  }
  const siteToken = await login('site@hbg.com');
  const pmToken = await login('pm@hbg.com');

  // ── BOQ + hoạt động ──────────────────────────────────────────────────────
  const boq = async (body) => api(admin, `/api/projects/${pid}/construction/boq-items`, { method: 'POST', body: JSON.stringify(body) });
  const b1 = await boq({ code: 'F-1', description_vi: 'Bê tông móng', unit: 'm3', contract_qty: 100, unit_rate: 50 });
  const b2 = await boq({ code: 'F-2', description_vi: 'Cốt thép', unit: 'kg', contract_qty: 200, unit_rate: 25 });
  check('tạo BOQ', b1.status === 201 && b2.status === 201, `${b1.status}/${b2.status}`);
  const act1 = await api(admin, `/api/projects/${pid}/construction/activities`, {
    method: 'POST', body: JSON.stringify({ code: 'FA-1', name_vi: 'Đổ bê tông', boq_item_id: b1.data.id, duration_days: 10 }),
  });
  check('tạo hoạt động', act1.status === 201, String(act1.status));

  // ── Báo cáo ngày: 2 dòng khối lượng + 1 vật tư + 1 an toàn ───────────────
  const dr = await api(siteToken, `/api/projects/${pid}/daily-reports`, {
    method: 'POST', body: JSON.stringify({ report_date: '2026-12-01', weather: 'Nắng' }),
  });
  check('site tạo báo cáo ngày', dr.status === 200 && dr.data.status === 'DRAFT', `${dr.status} ${dr.data.status}`);
  const reportId = dr.data.id;

  const autoSave = await api(siteToken, `/api/daily-reports/${reportId}`, {
    method: 'PATCH', body: JSON.stringify({ weather_am: 'Nắng sáng, mưa chiều', notes: 'Tự lưu nháp' }),
  });
  check('tự lưu đầu báo cáo', autoSave.status === 200 && autoSave.data.notes === 'Tự lưu nháp', `${autoSave.status} ${autoSave.data.notes}`);

  const w1 = await api(siteToken, `/api/daily-reports/${reportId}/work-items`, {
    method: 'POST', body: JSON.stringify({ boq_item_id: b1.data.id, activity_id: act1.data.id, qty: 40, note: 'Đổ móng trục A' }),
  });
  const w2 = await api(siteToken, `/api/daily-reports/${reportId}/work-items`, {
    method: 'POST', body: JSON.stringify({ boq_item_id: b2.data.id, qty: 50 }),
  });
  check('thêm 2 dòng khối lượng', w1.status === 201 && w2.status === 201, `${w1.status}/${w2.status}`);
  check('dòng khối lượng có progress_entry_id + BOQ', Boolean(w1.data.progress_entry_id) && Number(w1.data.boq_item_id) === Number(b1.data.id), JSON.stringify({ pe: w1.data.progress_entry_id, boq: w1.data.boq_item_id }));

  const mat = await api(siteToken, `/api/daily-reports/${reportId}/materials`, {
    method: 'POST', body: JSON.stringify({ material_code: 'XM-PCB40', name_vi: 'Xi măng PCB40', unit: 'bao', quantity: 20 }),
  });
  check('thêm vật tư', mat.status === 201 && Number(mat.data.quantity) === 20, `${mat.status} ${mat.data.quantity}`);
  const safety = await api(siteToken, `/api/daily-reports/${reportId}/safety`, {
    method: 'POST', body: JSON.stringify({ category: 'PPE', description: 'Nhắc 2 công nhân đội mũ bảo hộ' }),
  });
  check('thêm ghi nhận an toàn', safety.status === 201 && safety.data.description.includes('mũ bảo hộ'), `${safety.status}`);
  // ── PATCH bảng con không được ghi sang dòng khác (bind $1=id — hồi quy vòng 5) ──
  const mat2 = await api(siteToken, `/api/daily-reports/${reportId}/materials`, {
    method: 'POST', body: JSON.stringify({ material_code: 'THEP-D8', name_vi: 'Thép D8', unit: 'kg', quantity: 500 }),
  });
  const patchMat = await api(siteToken, `/api/daily-reports/${reportId}/materials/${mat.data.id}`, {
    method: 'PATCH', body: JSON.stringify({ name_vi: 'Xi măng PCB40 (sửa)', quantity: 25 }),
  });
  check('PATCH vật tư đúng dòng', patchMat.status === 200 && patchMat.data.name_vi === 'Xi măng PCB40 (sửa)' && Number(patchMat.data.quantity) === 25,
    `${patchMat.status} ${patchMat.data.name_vi} qty=${patchMat.data.quantity}`);
  const matRows = (await s.db.query('SELECT id, name_vi, quantity FROM daily_materials WHERE daily_report_id = $1 ORDER BY id', [reportId])).rows;
  check('dòng vật tư kề nguyên vẹn sau PATCH', matRows.length === 2 && matRows[1].name_vi === 'Thép D8' && Number(matRows[1].quantity) === 500,
    JSON.stringify(matRows));
  const safety2 = await api(siteToken, `/api/daily-reports/${reportId}/safety`, {
    method: 'POST', body: JSON.stringify({ category: 'PPE', description: 'Nhắc thêm găng tay' }),
  });
  const patchSafety = await api(siteToken, `/api/daily-reports/${reportId}/safety/${safety.data.id}`, {
    method: 'PATCH', body: JSON.stringify({ description: 'Đã nhắc mũ bảo hộ lần 2' }),
  });
  const safetyRows = (await s.db.query('SELECT id, description FROM daily_safety WHERE daily_report_id = $1 ORDER BY id', [reportId])).rows;
  check('PATCH an toàn đúng dòng', patchSafety.status === 200 && safetyRows.length === 2 && safetyRows[1].description === 'Nhắc thêm găng tay',
    `${patchSafety.status} ${JSON.stringify(safetyRows)}`);
  const mp = await api(siteToken, `/api/daily-reports/${reportId}/manpower`, {
    method: 'POST', body: JSON.stringify({ role_name_vi: 'Thợ điện', headcount: 4 }),
  });
  const mp2 = await api(siteToken, `/api/daily-reports/${reportId}/manpower`, {
    method: 'POST', body: JSON.stringify({ role_name_vi: 'Thợ nước', headcount: 2 }),
  });
  const patchMp = await api(siteToken, `/api/daily-reports/${reportId}/manpower/${mp.data.id}`, {
    method: 'PATCH', body: JSON.stringify({ headcount: 6, role_name_vi: 'Thợ điện (sửa)' }),
  });
  const mpRows = (await s.db.query('SELECT id, role_name_vi, headcount FROM daily_manpower WHERE daily_report_id = $1 ORDER BY id', [reportId])).rows;
  check('PATCH nhân lực đúng dòng', patchMp.status === 200 && mpRows.length === 2 && mpRows[0].role_name_vi === 'Thợ điện (sửa)' && mpRows[1].role_name_vi === 'Thợ nước' && Number(mpRows[1].headcount) === 2,
    `${patchMp.status} ${JSON.stringify(mpRows)}`);

  const info = await api(siteToken, `/api/daily-reports/${reportId}/infos`, {
    method: 'POST', body: JSON.stringify({ category: 'Thời tiết', description: 'Mưa chiều 30 phút' }),
  });
  const rec = await api(siteToken, `/api/daily-reports/${reportId}/recommendations`, {
    method: 'POST', body: JSON.stringify({ text: 'Bổ sung máy bơm nước' }),
  });
  check('thêm thông tin + kiến nghị', info.status === 201 && rec.status === 201, `${info.status}/${rec.status}`);

  // ── Trình — duyệt ────────────────────────────────────────────────────────
  const beforeSubmit = await api(siteToken, `/api/daily-reports/${reportId}/full`);
  check('báo cáo đầy đủ trước khi trình', beforeSubmit.status === 200
    && beforeSubmit.data.items.length === 2 && beforeSubmit.data.materials.length === 2
    && beforeSubmit.data.safety.length === 2, JSON.stringify({ items: beforeSubmit.data.items.length, mats: beforeSubmit.data.materials.length, safety: beforeSubmit.data.safety.length }));

  const submitted = await api(siteToken, `/api/daily-reports/${reportId}/submit`, { method: 'POST' });
  check('site trình báo cáo', submitted.status === 200 && submitted.data.status === 'SUBMITTED', `${submitted.status} ${submitted.data.status}`);
  const entriesAfterSubmit = (await s.db.query(
    'SELECT status FROM progress_entries WHERE id IN ($1,$2) ORDER BY id', [w1.data.progress_entry_id, w2.data.progress_entry_id],
  )).rows.map((r) => r.status);
  check('các dòng khối lượng chuyển SUBMITTED', entriesAfterSubmit.every((st) => st === 'SUBMITTED'), entriesAfterSubmit.join(','));

  const siteApprove = await api(siteToken, `/api/daily-reports/${reportId}/approve`, { method: 'POST' });
  check('site không được duyệt', siteApprove.status === 403, String(siteApprove.status));

  const approved = await api(pmToken, `/api/daily-reports/${reportId}/approve`, { method: 'POST' });
  check('PM duyệt báo cáo', approved.status === 200 && approved.data.status === 'APPROVED', `${approved.status} ${approved.data.status}`);

  const summary = await api(admin, `/api/projects/${pid}/construction/progress-summary`);
  check('khối lượng đã duyệt vào progress-summary', summary.status === 200 && summary.data.progress_pct === 32.5,
    `pct=${summary.data.progress_pct} basis=${summary.data.weight_basis}`);

  // ── Duyệt xong thì khoá sửa ──────────────────────────────────────────────
  const lockHeader = await api(siteToken, `/api/daily-reports/${reportId}`, { method: 'PATCH', body: JSON.stringify({ notes: 'Sửa sau khi duyệt' }) });
  check('sửa đầu báo cáo đã duyệt → 409', lockHeader.status === 409 && lockHeader.data.code === 'DAILY_REPORT_LOCKED', `${lockHeader.status} ${lockHeader.data.code}`);
  const lockWork = await api(siteToken, `/api/daily-reports/${reportId}/work-items`, { method: 'POST', body: JSON.stringify({ boq_item_id: b1.data.id, qty: 1 }) });
  check('thêm dòng khối lượng sau khi duyệt → 409', lockWork.status === 409 && lockWork.data.code === 'DAILY_REPORT_LOCKED', `${lockWork.status} ${lockWork.data.code}`);
  const lockMaterial = await api(siteToken, `/api/daily-reports/${reportId}/materials`, { method: 'POST', body: JSON.stringify({ name_vi: 'Cát', quantity: 1 }) });
  check('thêm vật tư sau khi duyệt → 409', lockMaterial.status === 409 && lockMaterial.data.code === 'DAILY_REPORT_LOCKED', `${lockMaterial.status} ${lockMaterial.data.code}`);
  const lockEntry = await api(siteToken, `/api/daily-reports/${reportId}/work-items/${w1.data.id}`, { method: 'PATCH', body: JSON.stringify({ qty: 99 }) });
  check('sửa dòng khối lượng đã duyệt → 409', lockEntry.status === 409 && lockEntry.data.code === 'DAILY_REPORT_LOCKED', `${lockEntry.status} ${lockEntry.data.code}`);

  // ── Từ chối → sửa → trình lại → duyệt ────────────────────────────────────
  const dr2 = await api(siteToken, `/api/projects/${pid}/daily-reports`, {
    method: 'POST', body: JSON.stringify({ report_date: '2026-12-02', weather: 'Mưa' }),
  });
  const report2 = dr2.data.id;
  const w3 = await api(siteToken, `/api/daily-reports/${report2}/work-items`, {
    method: 'POST', body: JSON.stringify({ boq_item_id: b1.data.id, qty: 10 }),
  });
  await api(siteToken, `/api/daily-reports/${report2}/submit`, { method: 'POST' });
  const rejected = await api(pmToken, `/api/daily-reports/${report2}/reject`, {
    method: 'POST', body: JSON.stringify({ reason: 'Thiếu ảnh nghiệm thu' }),
  });
  check('PM từ chối kèm lý do', rejected.status === 200 && rejected.data.status === 'REJECTED' && rejected.data.rejection_reason === 'Thiếu ảnh nghiệm thu', `${rejected.status} ${rejected.data.status}`);
  const editRejected = await api(siteToken, `/api/daily-reports/${report2}/work-items/${w3.data.id}`, {
    method: 'PATCH', body: JSON.stringify({ qty: 20 }),
  });
  check('sửa được dòng của báo cáo bị từ chối', editRejected.status === 200 && Number(editRejected.data.quantity) === 20, `${editRejected.status} ${editRejected.data.quantity}`);
  await api(siteToken, `/api/daily-reports/${report2}/submit`, { method: 'POST' });
  const approved2 = await api(pmToken, `/api/daily-reports/${report2}/approve`, { method: 'POST' });
  check('trình lại và duyệt', approved2.status === 200 && approved2.data.status === 'APPROVED', `${approved2.status} ${approved2.data.status}`);

  const summary2 = await api(admin, `/api/projects/${pid}/construction/progress-summary`);
  // (40+10)/100 → b1, 50/200 → b2; sau khi sửa 10 thành 20: (40+20)/100 = 0.6, 0.25
  // weight 5000/5000 → (3000+1250)/10000 = 42.5
  check('khối lượng duyệt lần hai vào tiến độ', summary2.data.progress_pct === 42.5, `pct=${summary2.data.progress_pct}`);

  // ── Người trình không tự duyệt (four-eyes) ───────────────────────────────
  const dr3 = await api(pmToken, `/api/projects/${pid}/daily-reports`, {
    method: 'POST', body: JSON.stringify({ report_date: '2026-12-03' }),
  });
  const report3 = dr3.data.id;
  await api(pmToken, `/api/daily-reports/${report3}/work-items`, {
    method: 'POST', body: JSON.stringify({ boq_item_id: b1.data.id, qty: 5 }),
  });
  await api(pmToken, `/api/daily-reports/${report3}/submit`, { method: 'POST' });
  const selfApprove = await api(pmToken, `/api/daily-reports/${report3}/approve`, { method: 'POST' });
  check('PM không tự duyệt báo cáo của mình', selfApprove.status === 403 && selfApprove.data.code === 'SELF_APPROVAL_FORBIDDEN', `${selfApprove.status} ${selfApprove.data.code}`);
  const adminApprove = await api(admin, `/api/daily-reports/${report3}/approve`, { method: 'POST' });
  check('admin duyệt thay', adminApprove.status === 200 && adminApprove.data.status === 'APPROVED', `${adminApprove.status} ${adminApprove.data.status}`);

  // ── Huỷ giữ lịch sử: CLOSED + lý do, khối lượng rời tiến độ ──────────────
  const voided = await api(pmToken, `/api/daily-reports/${report3}/void`, {
    method: 'POST', body: JSON.stringify({ reason: 'Nhập nhầm ngày' }),
  });
  check('huỷ báo cáo đã duyệt', voided.status === 200 && voided.data.status === 'CLOSED' && voided.data.void_reason === 'Nhập nhầm ngày', `${voided.status} ${voided.data.status}`);
  const voidedEntries = (await s.db.query(
    "SELECT status FROM progress_entries WHERE project_id = $1 AND entry_date = '2026-12-03'", [pid],
  )).rows.map((r) => r.status);
  check('khối lượng của báo cáo huỷ rời tiến độ (VOIDED)', voidedEntries.length > 0 && voidedEntries.every((st) => st === 'VOIDED'), voidedEntries.join(','));
  const summary3 = await api(admin, `/api/projects/${pid}/construction/progress-summary`);
  check('huỷ không làm tăng tiến độ', summary3.data.progress_pct === 42.5, `pct=${summary3.data.progress_pct}`);

  // ── Cách ly dự án + khối lượng > 0 (trên báo cáo còn sửa được) ───────────
  const dr4 = await api(siteToken, `/api/projects/${pid}/daily-reports`, {
    method: 'POST', body: JSON.stringify({ report_date: '2026-12-04' }),
  });
  const report4 = dr4.data.id;
  const other = await api(admin, '/api/projects', {
    method: 'POST', body: JSON.stringify({ code: `FIELD-X-${Date.now()}`, name_vi: 'Dự án khác' }),
  });
  const foreign = await api(admin, `/api/projects/${other.data.id}/construction/boq-items`, {
    method: 'POST', body: JSON.stringify({ code: 'FX-1', contract_qty: 1, unit_rate: 1 }),
  });
  const foreignWork = await api(siteToken, `/api/daily-reports/${report4}/work-items`, {
    method: 'POST', body: JSON.stringify({ boq_item_id: foreign.data.id, qty: 1 }),
  });
  check('BOQ dự án khác → 404', foreignWork.status === 404 && foreignWork.data.code === 'BOQ_NOT_FOUND', `${foreignWork.status} ${foreignWork.data.code}`);

  const zero = await api(siteToken, `/api/daily-reports/${report4}/work-items`, {
    method: 'POST', body: JSON.stringify({ boq_item_id: b1.data.id, qty: 0 }),
  });
  check('khối lượng 0 bị chặn', zero.status === 422, String(zero.status));

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n=== Field input: ${checks.length - failed.length}/${checks.length} PASS ===\n`);
  if (failed.length) {
    console.log('FAILED:', failed.map((f) => f.name));
    process.exit(1);
  }
} finally {
  await s.close();
}
