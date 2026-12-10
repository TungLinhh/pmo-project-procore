import assert from 'node:assert/strict';
import { scratch } from './support/scratch.mjs';
import { seedTestAccounts } from '../tools/fixture-data.mjs';
import { startApproval, clientQ } from '../../backend/src/lib/approvals.js';

// Pha 8 — engine phê duyệt dùng chung: submittal, MR, PO, NCR.
//
// Bài dựng dự án của chính nó trên DB scratch và xoá cùng database, nên không
// phụ thuộc dữ liệu demo. Chuỗi duyệt cấu hình theo phòng ban để chứng minh
// cách ly dự án: dự án A gắn phòng ban có chain 3 cấp, dự án B không có chain
// nên vẫn một cấp.
const s = await scratch({ prefix: 'appr', port: 3519 });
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
  return { status: res.status, data };
}
async function login(email) {
  const r = await api(null, '/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password: 'admin123' }),
  });
  assert.equal(r.status, 200, `login ${email}: ${JSON.stringify(r.data)}`);
  return r.data.token;
}

try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  await seedTestAccounts(s.db);
  const admin = await login('admin@hbg.com');
  const ceo = await login('ceo@hbg.com');
  const pm = await login('pm@hbg.com');
  const pmo = await login('pmo@hbg.com');
  const site = await login('site@hbg.com');
  const procurement = await login('procurement@hbg.com');
  const technical = await login('technical@hbg.com');

  // Gói Enterprise mở khoá cấu hình chain.
  await s.db.query("UPDATE tenants SET plan = 'enterprise'");

  // ── Dự án, phòng ban, thành viên ──────────────────────────────────────────
  const mkProject = async (suffix) => {
    const r = await api(admin, '/api/projects', {
      method: 'POST',
      body: JSON.stringify({ code: `APPR-${suffix}-${Date.now()}`, name_vi: `Dự án duyệt ${suffix}` }),
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data.id;
  };
  const pA = await mkProject('A');
  const pB = await mkProject('B');
  check('setup 2 dự án throwaway', !!pA && !!pB, `A=${pA} B=${pB}`);

  const users = (await s.db.query(
    "SELECT id, email FROM users WHERE email IN ('pm@hbg.com','pmo@hbg.com','site@hbg.com','procurement@hbg.com','ceo@hbg.com','technical@hbg.com')",
  )).rows;
  for (const pid of [pA, pB]) {
    for (const user of users) {
      const m = await api(admin, `/api/projects/${pid}/members`, {
        method: 'POST', body: JSON.stringify({ user_id: user.id }),
      });
      assert.ok([200, 201].includes(m.status), `member ${user.email} → ${pid}: ${m.status}`);
    }
  }

  const dept = await api(admin, '/api/master-data/departments', {
    method: 'POST', body: JSON.stringify({ code: `D-${Date.now()}`, name_vi: 'Ban kỹ thuật' }),
  });
  check('tạo phòng ban', dept.status === 201 && dept.data.id > 0, `${dept.status} id=${dept.data.id}`);
  const deptId = dept.data.id;
  const assigned = await api(admin, `/api/projects/${pA}`, {
    method: 'PATCH', body: JSON.stringify({ department_id: deptId }),
  });
  check('gắn phòng ban cho dự án A', assigned.status === 200 && assigned.data.department_id === deptId, `${assigned.status}`);

  // ── Chuỗi 3 cấp cho submittal (chỉ phòng ban của dự án A) ────────────────
  const levels3 = [
    { level: 1, role: 'PM', label: 'Trưởng bộ phận' },
    { level: 2, role: 'PMO', label: 'PMO' },
    { level: 3, role: 'CEO', label: 'Ban giám đốc' },
  ];
  const chain = await api(admin, '/api/approval-chains', {
    method: 'POST',
    body: JSON.stringify({ department_id: deptId, resource_type: 'submittal', levels: levels3 }),
  });
  check('cấu hình chain submittal 3 cấp theo phòng ban', chain.status === 200 && chain.data.levels?.length === 3, `${chain.status}`);

  // B16 (port từ bài legacy approval-chain): cấu hình chain không hợp lệ bị từ chối và
  // người không có quyền không ghi được. Đây là nhóm khẳng định duy nhất của bài
  // legacy không có bài v2 nào khác phủ.
  for (const [body, expected, label] of [
    [{ resource_type: 'submittal', levels: [{ level: 1, role: 'KING' }] }, 400, 'unknown role'],
    [{ resource_type: 'teleport', levels: [{ level: 1, role: 'PM' }] }, 400, 'unknown resource'],
    [{ department_id: 2147483647, resource_type: 'submittal', levels: [{ level: 1, role: 'PM' }] }, 404, 'unknown department'],
    [{ department_id: 'abc', resource_type: 'submittal', levels: [{ level: 1, role: 'PM' }] }, 400, 'garbage department'],
    [{ department_id: 0, resource_type: 'submittal', levels: [{ level: 1, role: 'PM' }] }, 400, 'zero department'],
    [{ resource_type: 'submittal', levels: [1, 2, 3, 4, 5, 6].map((level) => ({ level, role: 'PM' })) }, 400, 'six levels'],
  ]) {
    const badChain = await api(admin, '/api/approval-chains', { method: 'POST', body: JSON.stringify(body) });
    check(`${label} rejected with ${expected}`, badChain.status === expected, `${badChain.status}`);
  }
  const pmChain = await api(pm, '/api/approval-chains', {
    method: 'POST',
    body: JSON.stringify({ resource_type: 'submittal', levels: [{ level: 1, role: 'PM' }] }),
  });
  check('PM cannot write approval chains', pmChain.status === 403, `${pmChain.status}`);

  const newSubmittal = async (pid, token = pm) => {
    const created = await api(token, `/api/projects/${pid}/submittals`, {
      method: 'POST',
      body: JSON.stringify({ type: 'SHOP_DRAWING', code: `SUB-${Math.random().toString(36).slice(2, 8)}`, title_vi: 'Bản vẽ thử' }),
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const rev = await api(token, `/api/submittals/${created.data.id}/revisions`, {
      method: 'POST', body: JSON.stringify({}),
    });
    assert.equal(rev.status, 201, JSON.stringify(rev.data));
    return created.data.id;
  };
  const review = (token, id, level, result, comment) => api(token, `/api/submittals/${id}/reviews`, {
    method: 'POST', body: JSON.stringify({ level, result, comment }),
  });

  // ── Luồng 3 cấp ───────────────────────────────────────────────────────────
  const sub1 = await newSubmittal(pA);
  const d1 = await api(pm, `/api/submittals/${sub1}`);
  check('trình xong mở instance 3 cấp', d1.data?.status === 'SUBMITTED'
    && d1.data?.approval?.total_levels === 3 && d1.data?.approval?.current_level === 1,
  `status=${d1.data?.status} total=${d1.data?.approval?.total_levels}`);

  const r1 = await review(pm, sub1, 1, 'APPROVED');
  const d1b = await api(pm, `/api/submittals/${sub1}`);
  check('cấp 1/3 xong → REVIEWING, chờ cấp 2', r1.status === 201
    && d1b.data?.status === 'REVIEWING' && d1b.data?.approval?.current_level === 2,
  `status=${d1b.data?.status} next=${d1b.data?.approval?.current_level}`);

  const outOfOrder = await review(pmo, sub1, 3, 'APPROVED');
  check('duyệt nhảy cấp → 422', outOfOrder.status === 422
    && outOfOrder.data?.code === 'APPROVAL_LEVEL_OUT_OF_ORDER', `${outOfOrder.status} ${outOfOrder.data?.code}`);

  const r2 = await review(pmo, sub1, 2, 'APPROVED');
  const d1c = await api(pm, `/api/submittals/${sub1}`);
  check('cấp 2/3 xong → vẫn REVIEWING', r2.status === 201
    && d1c.data?.status === 'REVIEWING' && d1c.data?.approval?.current_level === 3, `status=${d1c.data?.status}`);

  const r3 = await review(ceo, sub1, 3, 'APPROVED');
  const d1d = await api(pm, `/api/submittals/${sub1}`);
  check('cấp 3/3 → APPROVED', r3.status === 201 && d1d.data?.status === 'APPROVED'
    && d1d.data?.approval?.status === 'APPROVED', `status=${d1d.data?.status}`);
  check('lịch sử duyệt đủ 3 bước', d1d.data?.approval?.steps?.length === 3
    && d1d.data.approval.steps.every((x) => x.decision === 'APPROVED'),
  `steps=${d1d.data?.approval?.steps?.length}`);

  // ── Bốn mắt ở bước cuối: dự án B không chain, cấp duy nhất ───────────────
  const subB = await newSubmittal(pB);
  const dB = await api(pm, `/api/submittals/${subB}`);
  check('dự án B (không chain) mở instance 1 cấp', dB.data?.approval?.total_levels === 1, `total=${dB.data?.approval?.total_levels}`);
  const bSelf = await review(pm, subB, 1, 'APPROVED');
  check('người tạo không tự duyệt bước cuối → 403', bSelf.status === 403
    && bSelf.data?.code === 'SELF_APPROVAL_FORBIDDEN', `${bSelf.status} ${bSelf.data?.code}`);
  const bApprove = await review(admin, subB, 1, 'APPROVED');
  const dB2 = await api(admin, `/api/submittals/${subB}`);
  check('admin duyệt thay (miễn bốn mắt)', bApprove.status === 201 && dB2.data?.status === 'APPROVED', `status=${dB2.data?.status}`);

  // ── Từ chối giữa đường ──────────────────────────────────────────────────
  const subReject = await newSubmittal(pA);
  await review(pm, subReject, 1, 'APPROVED');
  const rejected = await review(pmo, subReject, 2, 'REJECTED', 'Thiếu chữ ký TVGS');
  const dRej = await api(pm, `/api/submittals/${subReject}`);
  check('từ chối ở cấp 2 → REJECTED ngay', rejected.status === 201
    && dRej.data?.status === 'REJECTED' && dRej.data?.approval?.status === 'REJECTED', `status=${dRej.data?.status}`);
  const afterReject = await review(ceo, subReject, 3, 'APPROVED');
  check('chuỗi đã đóng, không duyệt tiếp được', afterReject.status === 422, `${afterReject.status}`);

  // Gói A (báo cáo lỗi 2026-12-07): trình lại KHÔNG đi qua /transition nữa —
  // route đó trả 422 APPROVAL_REQUIRED cho mọi đích quyết định duyệt, và
  // REJECTED→SUBMITTED đã bị bỏ khỏi map. Đường đúng là tạo bản sửa: bản sửa
  // mới = vòng duyệt mới, instance cũ đóng lại và lịch sử còn nguyên.
  const resubmitBlocked = await api(pm, `/api/submittals/${subReject}/transition`, {
    method: 'POST', body: JSON.stringify({ to_status: 'SUBMITTED' }),
  });
  const resubmit = await api(pm, `/api/submittals/${subReject}/revisions`, {
    method: 'POST', body: JSON.stringify({}),
  });
  const instCount = (await s.db.query(
    "SELECT count(*)::int AS n FROM approval_instances WHERE resource_type = 'submittal' AND resource_id = $1",
    [subReject],
  )).rows[0].n;
  const openCount = (await s.db.query(
    "SELECT count(*)::int AS n FROM approval_instances WHERE resource_type = 'submittal' AND resource_id = $1 AND status = 'PENDING'",
    [subReject],
  )).rows[0].n;
  check('trình lại qua transition bị chặn, qua bản sửa tạo vòng mới (giữ vòng cũ, một vòng mở)',
    resubmitBlocked.status === 422 && resubmit.status === 201 && instCount === 2 && openCount === 1,
    `blocked=${resubmitBlocked.status} revision=${resubmit.status} instances=${instCount} open=${openCount}`);

  // ── Vai trò sai ở một cấp ────────────────────────────────────────────────
  const subRole = await newSubmittal(pA);
  const wrongRole = await review(ceo, subRole, 1, 'APPROVED');
  check('sai vai trò cấp 1 (CEO ≠ PM) → 403', wrongRole.status === 403
    && wrongRole.data?.code === 'APPROVAL_ROLE_REQUIRED', `${wrongRole.status} ${wrongRole.data?.code}`);

  // ── Sửa cấu hình giữa chừng không đổi instance đang chạy ─────────────────
  const subMid = await newSubmittal(pA);
  await review(pm, subMid, 1, 'APPROVED');
  const shorten = await api(admin, '/api/approval-chains', {
    method: 'POST',
    body: JSON.stringify({ department_id: deptId, resource_type: 'submittal', levels: [{ level: 1, role: 'CEO', label: 'Một cấp' }] }),
  });
  check('đổi cấu hình còn 1 cấp', shorten.status === 200, `${shorten.status}`);
  const mid2 = await review(pmo, subMid, 2, 'APPROVED');
  const dMid = await api(pm, `/api/submittals/${subMid}`);
  check('instance đang chạy giữ snapshot 3 cấp', mid2.status === 201
    && dMid.data?.approval?.total_levels === 3 && dMid.data?.approval?.current_level === 3,
  `total=${dMid.data?.approval?.total_levels} next=${dMid.data?.approval?.current_level}`);
  const mid3 = await review(ceo, subMid, 3, 'APPROVED');
  check('hoàn tất theo cấu hình đã chốt', mid3.status === 201, `${mid3.status}`);

  // ── Cách ly dự án: B không gắn phòng ban → không dùng chain của A ─────────
  // (kiểm tra một cấp + bốn mắt ở khối trên)

  // ── MR dùng cùng engine: 2 cấp ───────────────────────────────────────────
  const mrChain = await api(admin, '/api/approval-chains', {
    method: 'POST',
    body: JSON.stringify({ resource_type: 'material_request', levels: [
      { level: 1, role: 'PM' }, { level: 2, role: 'PMO' },
    ] }),
  });
  check('cấu hình chain MR 2 cấp', mrChain.status === 200, `${mrChain.status}`);
  const mr = await api(site, `/api/projects/${pA}/procurement/material-requests`, {
    method: 'POST',
    body: JSON.stringify({ code: `MR-${Date.now()}`, lines: [{ material_code: 'THEP-D10', name_vi: 'Thép D10', unit: 'kg', qty: 10 }] }),
  });
  const mrSubmit = await api(site, `/api/material-requests/${mr.data.id}/submit`, { method: 'POST' });
  check('MR trình mở instance 2 cấp', mrSubmit.status === 200
    && mrSubmit.data?.approval?.total_levels === 2, `total=${mrSubmit.data?.approval?.total_levels}`);
  const mr1 = await api(pm, `/api/material-requests/${mr.data.id}/approve`, { method: 'POST' });
  check('MR cấp 1/2 → vẫn SUBMITTED', mr1.status === 200 && mr1.data?.status === 'SUBMITTED'
    && mr1.data?.approval?.current_level === 2, `status=${mr1.data?.status} next=${mr1.data?.approval?.current_level}`);
  const mr2 = await api(pmo, `/api/material-requests/${mr.data.id}/approve`, { method: 'POST' });
  check('MR cấp 2/2 → APPROVED', mr2.status === 200 && mr2.data?.status === 'APPROVED'
    && Number(mr2.data?.approved_by) > 0, `status=${mr2.data?.status}`);

  // ── PO dùng cùng engine: 2 cấp ───────────────────────────────────────────
  const poChain = await api(admin, '/api/approval-chains', {
    method: 'POST',
    body: JSON.stringify({ resource_type: 'purchase_order', levels: [
      { level: 1, role: 'PROCUREMENT' }, { level: 2, role: 'PM' },
    ] }),
  });
  check('cấu hình chain PO 2 cấp', poChain.status === 200, `${poChain.status}`);
  const tenant = (await s.db.query("SELECT tenant_id FROM users WHERE email = 'admin@hbg.com'")).rows[0].tenant_id;
  const vendor = (await s.db.query(
    "INSERT INTO vendors (tenant_id, code, name, status) VALUES ($1,$2,$3,'ACTIVE') RETURNING id",
    [tenant, `V-${Date.now()}`, 'NCC duyệt'],
  )).rows[0];
  const po = await api(procurement, `/api/projects/${pA}/procurement/purchase-orders`, {
    method: 'POST',
    body: JSON.stringify({
      code: `PO-${Date.now()}`, vendor_id: vendor.id,
      lines: [{ material_code: 'THEP-D10', name_vi: 'Thép D10', unit: 'kg', qty: 5, unit_price: 10 }],
    }),
  });
  check('tạo PO DRAFT', po.status === 201 && po.data?.status === 'DRAFT', `${po.status}`);
  const po1 = await api(procurement, `/api/purchase-orders/${po.data.id}/issue`, { method: 'POST' });
  check('PO cấp 1/2 → vẫn DRAFT', po1.status === 200 && po1.data?.status === 'DRAFT'
    && po1.data?.approval?.current_level === 2, `status=${po1.data?.status} next=${po1.data?.approval?.current_level}`);
  const po2 = await api(pm, `/api/purchase-orders/${po.data.id}/issue`, { method: 'POST' });
  check('PO cấp 2/2 → ISSUED', po2.status === 200 && po2.data?.status === 'ISSUED'
    && Number(po2.data?.issued_by) > 0, `status=${po2.data?.status}`);

  // ── NCR đóng qua cùng engine: 2 cấp ──────────────────────────────────────
  const ncrChain = await api(admin, '/api/approval-chains', {
    method: 'POST',
    body: JSON.stringify({ resource_type: 'ncr', levels: [
      { level: 1, role: 'PM' }, { level: 2, role: 'TECHNICAL' },
    ] }),
  });
  check('cấu hình chain NCR 2 cấp', ncrChain.status === 200, `${ncrChain.status}`);
  const ncr = await api(admin, `/api/projects/${pA}/quality/ncrs`, {
    method: 'POST',
    body: JSON.stringify({ code: `NCR-${Date.now()}`, title_vi: 'Mối hàn nứt', severity: 'MAJOR' }),
  });
  check('tạo NCR', ncr.status === 201, `${ncr.status}`);
  const ncrId = ncr.data.id;
  await api(admin, `/api/ncrs/${ncrId}/transition`, { method: 'POST', body: JSON.stringify({ to: 'ACTION' }) });
  await api(admin, `/api/ncrs/${ncrId}/transition`, { method: 'POST', body: JSON.stringify({ to: 'VERIFY' }) });
  const ncrAction = await api(admin, `/api/ncrs/${ncrId}/actions`, {
    method: 'POST', body: JSON.stringify({ action_vi: 'Hàn lại và kiểm tra UT', due_date: '2026-12-20' }),
  });
  await api(admin, `/api/ncr-actions/${ncrAction.data.id}`, {
    method: 'PATCH', body: JSON.stringify({ status: 'DONE' }),
  });
  const close1 = await api(pm, `/api/ncrs/${ncrId}/transition`, {
    method: 'POST', body: JSON.stringify({ to: 'CLOSED', root_cause: 'Que hàn ẩm' }),
  });
  check('NCR cấp 1/2 chưa đóng', close1.status === 200 && close1.data?.status === 'VERIFY'
    && close1.data?.approval?.current_level === 2, `status=${close1.data?.status} next=${close1.data?.approval?.current_level}`);
  const close2 = await api(technical, `/api/ncrs/${ncrId}/transition`, {
    method: 'POST', body: JSON.stringify({ to: 'CLOSED', root_cause: 'Que hàn ẩm' }),
  });
  check('NCR cấp 2/2 → CLOSED', close2.status === 200 && close2.data?.status === 'CLOSED', `${close2.status} ${JSON.stringify(close2.data).slice(0, 220)}`);

  // ── Đua startApproval: hai transaction cùng mở vòng cho một resource ─────
  // Bên thua trước đây nhận 23505 rồi SELECT trong transaction đã abort → 25P02.
  // Giữ transaction đầu mở cho tới khi transaction sau chờ khoá unique, để phép
  // thử không phụ thuộc thứ tự chạy.
  const raceUser = (await s.db.query("SELECT id, tenant_id FROM users WHERE email = 'admin@hbg.com'")).rows[0];
  const raceResourceId = 990000 + Math.floor(Math.random() * 1000);
  const raceArgs = {
    tenantId: raceUser.tenant_id, projectId: pA, resourceType: 'material_request',
    resourceId: raceResourceId, startedBy: raceUser.id,
  };
  const raceC1 = await s.db.connect();
  const raceC2 = await s.db.connect();
  let raceBlocked = false;
  let raceFirst = null;
  let raceSecond = null;
  let raceSecondError = null;
  try {
    await raceC1.query('BEGIN');
    raceFirst = await startApproval(clientQ(raceC1), raceArgs);
    await raceC2.query('BEGIN');
    const racePid2 = (await raceC2.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    const raceSecondPromise = startApproval(clientQ(raceC2), raceArgs);
    for (let i = 0; i < 300 && !raceBlocked; i++) {
      const w = (await s.db.query('SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1', [racePid2])).rows[0];
      raceBlocked = w?.wait_event_type === 'Lock';
      if (!raceBlocked) await new Promise((r) => setTimeout(r, 10));
    }
    await raceC1.query('COMMIT');
    try {
      raceSecond = await raceSecondPromise;
      await raceC2.query('COMMIT');
    } catch (e) {
      raceSecondError = e;
      await raceC2.query('ROLLBACK');
    }
  } finally {
    try { await raceC1.query('ROLLBACK'); } catch {}
    try { await raceC2.query('ROLLBACK'); } catch {}
    raceC1.release();
    raceC2.release();
  }
  check('đua startApproval: bên thứ hai chờ khoá unique', raceBlocked);
  check('đua startApproval: không bên nào ném 25P02/500', !raceSecondError,
    raceSecondError ? `${raceSecondError.code} ${raceSecondError.message}` : '');
  check('đua startApproval: cả hai trả cùng instance.id',
    !raceSecondError && raceFirst?.instance?.id === raceSecond?.instance?.id,
    `first=${raceFirst?.instance?.id} second=${raceSecond?.instance?.id}`);
  const racePending = (await s.db.query(
    `SELECT count(*)::int AS n FROM approval_instances
      WHERE tenant_id = $1 AND resource_type = 'material_request' AND resource_id = $2 AND status = 'PENDING'`,
    [raceUser.tenant_id, raceResourceId],
  )).rows[0].n;
  check('đua startApproval: đúng một instance PENDING', racePending === 1, `pending=${racePending}`);

  // ── Xoá chain đã dùng: instance giữ snapshot, chain_id về NULL ───────────
  const delChain = await api(admin, '/api/approval-chains', {
    method: 'POST',
    body: JSON.stringify({ resource_type: 'submittal', levels: [{ level: 1, role: 'PM' }, { level: 2, role: 'PMO' }] }),
  });
  check('cấu hình chain mặc định submittal 2 cấp', delChain.status === 200 && delChain.data?.id > 0, `${delChain.status}`);
  const subDel = await newSubmittal(pB);
  const dDel0 = await api(pm, `/api/submittals/${subDel}`);
  check('submittal dùng chain mặc định 2 cấp', dDel0.data?.approval?.total_levels === 2,
    `total=${dDel0.data?.approval?.total_levels}`);
  const delReview1 = await review(pm, subDel, 1, 'APPROVED');
  check('duyệt cấp 1 trước khi xoá chain', delReview1.status === 201, `${delReview1.status}`);
  const delChainRes = await api(admin, `/api/approval-chains/${delChain.data.id}`, { method: 'DELETE' });
  check('xoá chain đã dùng → 200, không 500', delChainRes.status === 200,
    `${delChainRes.status} ${JSON.stringify(delChainRes.data).slice(0, 160)}`);
  const delInst = (await s.db.query(
    `SELECT chain_id FROM approval_instances
      WHERE resource_type = 'submittal' AND resource_id = $1 ORDER BY id DESC LIMIT 1`,
    [subDel],
  )).rows[0];
  check('instance còn đó nhưng chain_id NULL', delInst && delInst.chain_id === null, `chain_id=${delInst?.chain_id}`);
  const delReview2 = await review(pmo, subDel, 2, 'APPROVED');
  const dDel2 = await api(pm, `/api/submittals/${subDel}`);
  check('vẫn duyệt tiếp cấp 2 bằng snapshot → APPROVED',
    delReview2.status === 201 && dDel2.data?.status === 'APPROVED',
    `${delReview2.status} status=${dDel2.data?.status}`);

  // ── Bất biến ở tầng DB ───────────────────────────────────────────────────
  const dupOpen = await s.db.query(
    `SELECT count(*)::int AS n FROM approval_instances
      WHERE resource_type = 'submittal' AND resource_id = $1 AND status = 'PENDING'`,
    [sub1],
  );
  check('mỗi bản ghi chỉ một instance đang mở', dupOpen.rows[0].n === 0, `pending=${dupOpen.rows[0].n}`);
  const crossTenant = await s.db.query(
    `SELECT count(*)::int AS n FROM approval_steps s
       JOIN approval_instances i ON i.id = s.instance_id
      WHERE s.tenant_id <> i.tenant_id`,
  );
  check('bước duyệt luôn cùng tenant với instance', crossTenant.rows[0].n === 0, `lệch=${crossTenant.rows[0].n}`);

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n=== Approval engine: ${checks.length - failed.length}/${checks.length} PASS ===`);
  if (failed.length) {
    console.log('FAILED:', failed.map((f) => `${f.name}${f.detail ? ` (${f.detail})` : ''}`));
    process.exitCode = 1;
  }
} finally {
  await s.close();
}
