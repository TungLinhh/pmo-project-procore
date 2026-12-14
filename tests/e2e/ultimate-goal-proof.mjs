import '../tools/require-test-target.mjs';
// Vòng chạy chứng minh Mục tiêu tối thượng (Ultimate Goal end-to-end proof):
// nạp bất kỳ (XLSX + CSV + ZIP) → xử lý truy vết (upload_id + lineage) →
// trực quan điều hành (portfolio, zones, s-curves, attention/portfolio,
// report-schedules, role isolation) → AI/engine đề xuất có bằng chứng (CTL-02)
// → duyệt 4 mắt → áp dụng → hoàn tác → dừng/đóng dự án mà đồng hồ nghĩa vụ vẫn
// chạy → truy ngược chứng từ gốc khớp SHA-256 từng byte.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { api, loginAs, auth, ok, summary, psql } from './lib.mjs';
import { apiBase, psqlQuery } from '../tools/env.mjs';
import { cleanupProjectsOnExit, cleanupRowsOnExit } from './lib-cleanup.mjs';
import { scratch } from './support/scratch.mjs';
import { seedResumeProject } from './fixtures/phase4-project.mjs';

const BASE = apiBase();
const stamp = Date.now();
const CODE = `UGP-${stamp}`;
const require = createRequire(new URL('../../backend/package.json', import.meta.url));
const XLSX = require('xlsx');

cleanupProjectsOnExit([`${CODE}%`], { label: 'ultimate-goal-proof' });
cleanupRowsOnExit([
  ['file_uploads', `original_filename LIKE 'ugp-${stamp}%'`],
  ['audit_log', `note LIKE '%${CODE}%' OR context::text LIKE '%${CODE}%'`],
  ['projects', `code LIKE '${CODE}%'`],
]);

const adminT = await loginAs('admin@hbg.com');
const pmT = await loginAs('pm@hbg.com');
const ceoT = await loginAs('ceo@hbg.com');
const siteT = await loginAs('site@hbg.com');
ok(Boolean(adminT && pmT && ceoT && siteT), 'đăng nhập 4 vai trò (admin/pm/ceo/site)');

const postJson = (token, path, body = {}, extraHeaders = {}) =>
  api(path, { method: 'POST', headers: { ...auth(token), ...extraHeaders }, body: JSON.stringify(body) });

const todayStr = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
const relDay = (offset) => {
  const d = new Date(`${todayStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

let PID = null;
try {
  const proj = await postJson(adminT, '/api/projects', {
    code: CODE,
    name_vi: `Dự án chứng minh ${CODE}`,
    start_date: relDay(-60),
    end_date: relDay(90),
  });
  PID = proj.data?.id;
  ok(proj.status === 201 && PID > 0, `tạo dự án ${CODE} (id=${PID})`);

  const pmUserId = Number(psqlQuery("SELECT id FROM users WHERE email = 'pm@hbg.com' LIMIT 1"));
  const ceoUserId = Number(psqlQuery("SELECT id FROM users WHERE email = 'ceo@hbg.com' LIMIT 1"));
  await postJson(adminT, `/api/projects/${PID}/members`, { user_id: pmUserId });
  const zoneRes = await postJson(adminT, `/api/projects/${PID}/zones`, { code: 'Z-UGP', name_vi: 'Khu vực A' });
  const ZID = zoneRes.data?.id || Number(psqlQuery(`SELECT id FROM zones WHERE project_id = ${PID} AND code = 'Z-UGP' LIMIT 1`));
  const poly = JSON.stringify([{ x: 5, y: 5 }, { x: 45, y: 5 }, { x: 45, y: 45 }, { x: 5, y: 45 }]);
  psqlQuery(`UPDATE zones SET polygon = '${poly}'::jsonb WHERE id = ${ZID}`);
  ok(ZID > 0, `tạo zone có polygon (zoneId=${ZID})`);

  // ── 1. Nạp bất kỳ: XLSX + CSV + ZIP ─────────────────────────────────────────
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['TỔNG TIẾN ĐỘ THI CÔNG'],
    [null, null, null, 'Stt/No', 'Công việc thi công/Work', '% Hoàn thành', 'Tình trạng', 'Ngày bắt đầu', null, 'Ngày kết thúc', null, 'Số ngày'],
    [null, null, null, null, null, null, null, 'KH', 'TT', 'KH', 'TT'],
    [null, null, null, 1, 'Cọc khoan nhồi UGP', 0.4, 'IN_PROGRESS', new Date(2026, 10, 1), new Date(2026, 10, 1), new Date(2027, 1, 20), null, 111],
    [null, null, null, 2, 'Đài móng UGP', 0.1, 'IN_PROGRESS', new Date(2027, 1, 21), null, new Date(2027, 3, 15), null, 53],
  ]), 'UGP-SCHED');
  const xlsxBuf = Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  const xlsxSha256 = createHash('sha256').update(xlsxBuf).digest('hex');

  const fdXlsx = new FormData();
  fdXlsx.append('file', new Blob([xlsxBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `ugp-${stamp}-sched.xlsx`);
  const upXlsx = await fetch(`${BASE}/api/upload`, { method: 'POST', headers: { Authorization: `Bearer ${adminT}` }, body: fdXlsx }).then((r) => r.json());
  ok(upXlsx.upload_id > 0, `stage XLSX (upload_id=${upXlsx.upload_id})`);

  const cfgXlsx = await postJson(adminT, `/api/upload/${upXlsx.upload_id}/configure`, {
    project_id: PID,
    zone_id: ZID,
    doc_type: 'construction_schedule',
  });
  ok(cfgXlsx.status === 200 && cfgXlsx.data?.total_rows === 2, `configure XLSX 2 dòng (got ${cfgXlsx.data?.total_rows})`);
  await postJson(adminT, `/api/upload/${upXlsx.upload_id}/preview`, {});
  const cmtXlsx = await postJson(adminT, `/api/upload/${upXlsx.upload_id}/commit`, {});
  ok(cmtXlsx.status === 200 && cmtXlsx.data?.status === 'SUCCESS' && cmtXlsx.data?.ok === 2, `commit XLSX SUCCESS (ok=${cmtXlsx.data?.ok})`);

  // CSV tùy ý vào generic_sheets.
  const csvText = 'Mã,Nội dung,Đơn vị\nUGP-1,Kiểm tra cao độ,m\nUGP-2,Nghiệm thu cốt thép,tấn\n';
  const fdCsv = new FormData();
  fdCsv.append('file', new Blob([csvText], { type: 'text/csv' }), `ugp-${stamp}-generic.csv`);
  const upCsv = await fetch(`${BASE}/api/upload`, { method: 'POST', headers: { Authorization: `Bearer ${adminT}` }, body: fdCsv }).then((r) => r.json());
  const cfgCsv = await postJson(adminT, `/api/upload/${upCsv.upload_id}/configure`, { project_id: PID, doc_type: 'work_management' });
  await postJson(adminT, `/api/upload/${upCsv.upload_id}/preview`, {});
  const cmtCsv = await postJson(adminT, `/api/upload/${upCsv.upload_id}/commit`, {});
  ok(cfgCsv.status === 200 && cmtCsv.status === 200 && cmtCsv.data?.ok === 2, `nạp CSV generic SUCCESS (ok=${cmtCsv.data?.ok})`);

  // ZIP batch intake (1 xlsx hợp lệ + 1 txt bỏ qua có lý do).
  const zipB64 = execFileSync('python3', ['-c', `
import zipfile, sys, base64
from io import BytesIO
xlsx_bytes = sys.stdin.buffer.read()
out = BytesIO()
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('SHOP/ugp-batch.xlsx', xlsx_bytes)
    z.writestr('README.txt', b'note')
sys.stdout.write(base64.b64encode(out.getvalue()).decode())
`], { input: xlsxBuf, encoding: 'utf8' });
  const zipBuf = Buffer.from(zipB64, 'base64');
  const fdZip = new FormData();
  fdZip.append('file', new Blob([zipBuf], { type: 'application/zip' }), `ugp-${stamp}-batch.zip`);
  const batchRes = await fetch(`${BASE}/api/upload/batch`, { method: 'POST', headers: { Authorization: `Bearer ${adminT}` }, body: fdZip });
  const batchJson = await batchRes.json();
  ok(batchRes.status === 202 && batchJson.staged === 1 && batchJson.skipped === 1,
    `ZIP batch staged=${batchJson.staged} skipped=${batchJson.skipped} (HTTP ${batchRes.status})`);

  // ── 2. Xử lý truy vết (upload_id + lineage) ─────────────────────────────────
  const schedList = await api(`/api/projects/${PID}/construction-schedule`, { headers: auth(adminT) });
  const schedRows = Array.isArray(schedList.data) ? schedList.data : schedList.data?.rows || [];
  ok(schedRows.length === 2 && schedRows.every((r) => r.upload_id === upXlsx.upload_id),
    `mọi dòng tiến độ mang upload_id=${upXlsx.upload_id}`);

  const csvRows = await api(`/api/uploads/${upCsv.upload_id}/rows`, { headers: auth(adminT) });
  ok(csvRows.status === 200 && (Array.isArray(csvRows.data) ? csvRows.data : csvRows.data?.rows || []).length === 2,
    'đọc lại từng dòng CSV từ /api/uploads/:id/rows');

  const lineageUp = await api(`/api/lineage/by-upload/${upXlsx.upload_id}`, { headers: auth(adminT) });
  ok(lineageUp.status === 200 && (lineageUp.data?.nodes || []).some((n) => n.kind === 'file')
    && (lineageUp.data?.nodes || []).some((n) => n.table === 'construction_schedule_items'),
  'lineage by-upload có node file + construction_schedule_items');

  // Tạo submittal v2 (miền shop, không trộn nguồn tiến độ) để kiểm chứng /api/lineage/by-entity.
  const subRes = await postJson(adminT, `/api/projects/${PID}/submittals`, {
    zone_id: ZID, type: 'SHOP_DRAWING', code: `SUB-${stamp}`, title_vi: 'Bản vẽ shop UGP',
  });
  ok(subRes.status === 201 && subRes.data?.id > 0, `tạo submittal v2 (id=${subRes.data?.id})`);
  const lineageEnt = await api(`/api/lineage/by-entity?type=submittal&id=${subRes.data?.id}`, { headers: auth(adminT) });
  ok(lineageEnt.status === 200 && (lineageEnt.data?.nodes || []).length >= 1, 'lineage by-entity hoạt động với submittal v2');

  // ── 3. Trực quan điều hành & phân quyền ─────────────────────────────────────
  const portfolio = await api('/api/dashboard/portfolio-kpi?fresh=1', { headers: auth(ceoT) });
  ok(portfolio.status === 200 && Array.isArray(portfolio.data) && portfolio.data.some((p) => p.project?.id === PID),
    'dashboard/portfolio-kpi trả dự án UGP cho CEO');

  const zonesApi = await api(`/api/projects/${PID}/zones`, { headers: auth(ceoT) });
  ok(zonesApi.status === 200 && Array.isArray(zonesApi.data) && Array.isArray(zonesApi.data[0]?.polygon),
    'zones API trả polygon cho ZoneMap');

  const scurveApi = await api(`/api/projects/${PID}/s-curves`, { headers: auth(ceoT) });
  ok(scurveApi.status === 200 && scurveApi.data?.construction, 's-curves API trả dữ liệu');

  const siteDenied = await api(`/api/projects/${PID}/s-curves`, { headers: auth(siteT) });
  ok(siteDenied.status === 404, `site ngoài dự án bị 404 (got ${siteDenied.status})`);
  const siteAttPort = await api('/api/jobs/attention/portfolio', { headers: auth(siteT) });
  ok(siteAttPort.status === 200 && !(siteAttPort.data?.items || []).some((i) => i.project_id === PID),
    'attention/portfolio không rò dự án UGP cho user không có quyền');

  const rsCreate = await postJson(ceoT, `/api/projects/${PID}/report-schedules`, { weekday: 1, hour: 8 });
  const rsGet = await api(`/api/projects/${PID}/report-schedules`, { headers: auth(ceoT) });
  const rsDel = await api(`/api/projects/${PID}/report-schedules`, { method: 'DELETE', headers: auth(ceoT) });
  ok(rsCreate.status === 201 && rsGet.data?.weekday === 1 && rsDel.status === 200,
    `report-schedules tạo(201)/đọc/tắt thành công (create=${rsCreate.status})`);

  // ── 4. AI/Engine đề xuất tăng tốc có bằng chứng (CTL-02) ─────────────────────
  const item1Id = schedRows[0].id;
  const item2Id = schedRows[1].id;
  const linkRes = await postJson(adminT, `/api/projects/${PID}/schedule-links`, {
    predecessor_id: item1Id, successor_id: item2Id, link_type: 'FS', lag_days: 0,
  });
  ok(linkRes.status === 201, `liên kết phụ thuộc schedule_links (status=${linkRes.status})`);

  const dr = await postJson(adminT, `/api/projects/${PID}/daily-reports`, { report_date: todayStr });
  if (dr.data?.id) await postJson(adminT, `/api/daily-reports/${dr.data.id}/manpower`, { role_name_vi: 'Thợ MEP', headcount: 10 });

  const pmSim = await postJson(pmT, `/api/projects/${PID}/pillar-scenarios/simulate`, {
    type: 'CTL-02',
    params: { cut_days: 7, cost_per_head_day: 500000, priority_item_ids: [item1Id] },
  });
  const simRes = pmSim.data?.result || {};
  ok(pmSim.status === 201 && pmSim.data?.status === 'DRAFT'
    && (simRes.after?.cpm?.critical_item_ids || []).length > 0
    && Array.isArray(simRes.notes_vi) && simRes.notes_vi.length > 0,
  `PM simulate CTL-02 DRAFT có bằng chứng CPM (id=${pmSim.data?.id}, critical=${JSON.stringify(simRes.after?.cpm?.critical_item_ids)})`);

  // ── 5. Duyệt 4 mắt → Áp dụng → Hoàn tác ────────────────────────────────────
  const pmSelfApply = await postJson(pmT, `/api/pillar-scenarios/${pmSim.data.id}/apply`, { reason: 'Tự duyệt thử' });
  ok(pmSelfApply.status === 403, `PM không thể tự apply đề xuất (got ${pmSelfApply.status})`);

  await api(`/api/schedule-links/${linkRes.data.id}`, { method: 'DELETE', headers: auth(adminT) });
  await postJson(adminT, `/api/projects/${PID}/schedule-links`, {
    predecessor_id: item1Id, successor_id: item2Id, link_type: 'FS', lag_days: 1,
  });
  const staleApply = await postJson(ceoT, `/api/pillar-scenarios/${pmSim.data.id}/apply`, { reason: 'Áp dụng khi nền đã đổi' });
  ok(staleApply.status === 409, `nền dịch chuyển bị chặn 409 STALE trước khi apply (got ${staleApply.status})`);

  const pmSim2 = await postJson(pmT, `/api/projects/${PID}/pillar-scenarios/simulate`, {
    type: 'CTL-02',
    params: { cut_days: 7, cost_per_head_day: 500000, priority_item_ids: [item1Id] },
  });
  const beforeEnd = psqlQuery(`SELECT plan_end_date::text FROM construction_schedule_items WHERE id = ${item1Id}`);
  const ceoApply = await postJson(ceoT, `/api/pillar-scenarios/${pmSim2.data.id}/apply`, { reason: `CEO duyệt phương án tăng tốc ${CODE}` });
  const afterEnd = psqlQuery(`SELECT plan_end_date::text FROM construction_schedule_items WHERE id = ${item1Id}`);
  ok(ceoApply.status === 200 && afterEnd < beforeEnd, `CEO apply thành công, rút ngắn ${beforeEnd} → ${afterEnd}`);

  const auditApply = JSON.parse(psqlQuery(
    `SELECT row_to_json(a) FROM audit_log a WHERE resource_type = 'pillar_scenario' AND resource_id = ${pmSim2.data.id} AND action = 'APPLY' ORDER BY id DESC LIMIT 1`,
  ) || '{}');
  ok(auditApply.context?.author === pmUserId && auditApply.context?.approver === ceoUserId && auditApply.context?.self_approved === false,
    `audit APPLY ghi đúng 4 mắt (author=${auditApply.context?.author}, approver=${auditApply.context?.approver}, self_approved=${auditApply.context?.self_approved})`);

  const ceoRollback = await postJson(ceoT, `/api/pillar-scenarios/${pmSim2.data.id}/rollback`, { reason: `Hoàn tác thử nghiệm ${CODE}` });
  const restoredEnd = psqlQuery(`SELECT plan_end_date::text FROM construction_schedule_items WHERE id = ${item1Id}`);
  ok(ceoRollback.status === 200 && restoredEnd === beforeEnd, `CEO rollback khôi phục nguyên bản (${restoredEnd})`);

  // ── 6a. Nghĩa vụ treo + đóng dự án qua chốt + vẫn hiện trên portfolio ──────
  // Lưu ý P0-2: hợp đồng post_2026_07 tự tính due_date = request_date + 14 ngày làm việc,
  // nên đặt request_date = -45 ngày để due_date chắc chắn nhỏ hơn BUSINESS_TODAY_SQL.
  const ct = await postJson(adminT, `/api/projects/${PID}/contracts`, { contract_no: `HD-${CODE}`, signed_date: relDay(-60), total_value: 50000000 });
  const inv = await postJson(adminT, `/api/contracts/${ct.data.id}/invoices`, { invoice_no: `INV-${CODE}`, invoice_date: relDay(-50), amount: 20000000 });
  const pr = await postJson(adminT, `/api/invoices/${inv.data.id}/payment-requests`, {
    request_no: `PR-${CODE}`, request_date: relDay(-45), amount: 5000000, due_date: relDay(-10),
  });
  ok(pr.status === 200, `tạo PR quá hạn cho đồng hồ nghĩa vụ (id=${pr.data?.id}, due=${pr.data?.due_date})`);

  const closeBlocked = await postJson(ceoT, `/api/projects/${PID}/close`, { reason: 'Thử đóng khi còn PR' });
  ok(closeBlocked.status === 409 && closeBlocked.data?.code === 'OPEN_OBLIGATIONS',
    `đóng dự án còn nghĩa vụ treo bị chặn 409 OPEN_OBLIGATIONS (got ${closeBlocked.status}/${closeBlocked.data?.code})`);

  const closeForced = await postJson(ceoT, `/api/projects/${PID}/close`, { force: true, reason: `Đóng có lý do ghi vết ${CODE}` });
  ok(closeForced.status === 200 && closeForced.data?.status === 'CLOSED',
    `force-close có lý do → 200 CLOSED (got ${closeForced.status})`);

  const attClosed = await api('/api/jobs/attention/portfolio', { headers: auth(ceoT) });
  const closedItem = (attClosed.data?.items || []).find((i) => i.project_id === PID && i.group_key === 'payment');
  ok(Boolean(closedItem) && closedItem.project_status === 'CLOSED' && attClosed.data?.closed_with_obligations >= 1,
    'khi ĐÃ ĐÓNG, nghĩa vụ còn treo vẫn hiện ở attention/portfolio');

  const reopened = await postJson(ceoT, `/api/projects/${PID}/revoke-close`, {});
  ok(reopened.status === 200 && reopened.data?.status === 'ACTIVE', 'mở lại dự án về trạng thái ACTIVE');

  // ── 7. Truy ngược chứng từ gốc ──────────────────────────────────────────────
  const dlRes = await fetch(`${BASE}/api/uploads/${upXlsx.upload_id}/download`, { headers: { Authorization: `Bearer ${ceoT}` } });
  const dlBuf = Buffer.from(await dlRes.arrayBuffer());
  const dlSha = createHash('sha256').update(dlBuf).digest('hex');
  ok(dlRes.status === 200 && dlSha === xlsxSha256, `tải chứng từ gốc khớp SHA-256 từng byte (${dlSha.slice(0, 12)}…)`);

  ok(psql(`SELECT count(*) FROM projects WHERE id = ${PID}`) === '1', 'dự án vẫn tồn tại đến cuối kịch bản trước khi dọn');
} finally {
  if (PID) {
    // Dọn tường minh các bảng con trước khi cleanupProjectsOnExit xoá projects.
    psqlQuery(`
      DELETE FROM payment_requests WHERE invoice_id IN (SELECT i.id FROM invoices i JOIN contracts c ON c.id = i.contract_id WHERE c.project_id = ${PID});
      DELETE FROM invoices WHERE contract_id IN (SELECT id FROM contracts WHERE project_id = ${PID});
      DELETE FROM contracts WHERE project_id = ${PID};
      DELETE FROM submittals WHERE project_id = ${PID};
      DELETE FROM generic_sheets WHERE project_id = ${PID};
      DELETE FROM report_schedules WHERE project_id = ${PID};
    `);
  }
}

// ── 6b. Dừng thi công → Đồng hồ nghĩa vụ vẫn chạy → Quay lại đúng baseline ──
// Chạy trên scratch DB riêng vì suspension_members/project_history_snapshots là
// bảng chứng cứ bất biến (trigger cấm xoá trên DB dùng chung).
const s = await scratch({ port: 3411, prefix: 'ugp_susp' });
try {
  const { project: suspPid } = await seedResumeProject(s.db);
  await s.start();
  const sBase = 'http://127.0.0.1:3411';
  const sLogin = async (email) => fetch(`${sBase}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'admin123' }),
  }).then((r) => r.json()).then((j) => j.token);
  const sAdminT = await sLogin('admin@hbg.com');
  const sCall = async (token, path, body, key = `ugp-${stamp}`) => {
    const r = await fetch(`${sBase}/api/projects/${suspPid}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(body ? { 'Idempotency-Key': key } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, data: await r.json().catch(() => null) };
  };
  const ctS = await sCall(sAdminT, '/contracts', { contract_no: `HD-SUSP-${stamp}`, signed_date: relDay(-60), total_value: 50000000 });
  const invS = await fetch(`${sBase}/api/contracts/${ctS.data.id}/invoices`, {
    method: 'POST', headers: { Authorization: `Bearer ${sAdminT}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ invoice_no: `INV-SUSP-${stamp}`, invoice_date: relDay(-50), amount: 20000000 }),
  }).then((r) => r.json());
  const prS = await fetch(`${sBase}/api/invoices/${invS.id}/payment-requests`, {
    method: 'POST', headers: { Authorization: `Bearer ${sAdminT}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ request_no: `PR-SUSP-${stamp}`, request_date: relDay(-45), amount: 5000000, due_date: relDay(-10) }),
  });
  ok(prS.status === 200, `tạo PR quá hạn trên dự án tạm dừng (status=${prS.status})`);

  const hold = await sCall(sAdminT, '/suspensions', { scope: 'project', scope_ids: [], reason: `Tạm dừng ${CODE}`, start_date: '2020-02-02' }, `hold-${stamp}`);
  const holdAppr = await sCall(sAdminT, `/suspensions/${hold.data.id}/approve`, { reason: 'Admin duyệt tạm dừng trên scratch' });
  ok(hold.status === 201 && holdAppr.status === 200 && holdAppr.data?.status === 'ACTIVE' && holdAppr.data?.snapshot_id > 0,
    `tạm dừng đóng băng kèm snapshot (snapshot_id=${holdAppr.data?.snapshot_id})`);

  const attSusp = await fetch(`${sBase}/api/jobs/attention/portfolio`, { headers: { Authorization: `Bearer ${sAdminT}` } }).then((r) => r.json());
  const foundSusp = (attSusp.items || []).find((i) => i.project_id === suspPid && i.group_key === 'payment');
  ok(Boolean(foundSusp) && foundSusp.lifecycle_state === 'SUSPENDED' && attSusp.suspended_with_obligations >= 1,
    'khi TẠM DỪNG, đồng hồ nghĩa vụ vẫn hiện PR quá hạn ở attention/portfolio');

  const resumeDraft = await sCall(sAdminT, `/suspensions/${hold.data.id}/resume-plan`, { resume_date: '2030-01-07', available_working_days: 20 }, `resume-${stamp}`);
  const resumeAppr = await sCall(sAdminT, `/planner-drafts/${resumeDraft.data.id}/approve`, { reason: 'Admin duyệt quay lại thi công' });
  const holdAfter = await sCall(sAdminT, `/suspensions/${hold.data.id}`);
  ok(resumeDraft.status === 201 && resumeAppr.status === 200 && resumeAppr.data?.status === 'APPROVED' && holdAfter.data?.status === 'RELEASED',
    `quay lại thi công đúng điểm dừng và giải phóng hold (status=${holdAfter.data?.status})`);
} finally {
  await s.close();
}

summary();
