import '../tools/require-test-target.mjs';
// Submittal v2 — duyệt 5 cấp (L1→L5).
//
// Bài legacy `shop-approval.mjs` từng chạy trên `shop_drawings` + bql_l1..l5.
// Pha 9 nghỉ hưu mô hình đó: bản vẽ shop là `submittals` v2 (type =
// SHOP_DRAWING), và mọi vòng duyệt đi qua approval engine chung
// (`approval_instances`/`approval_steps`) thay vì cột `bql_lN_response`.
// Bài này giữ nguyên mục tiêu cũ — chứng minh chuỗi 5 cấp chạy được — nhưng
// đo trên đường v2. Dự án/phòng ban/chain đều throwaway và được dọn khi thoát.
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

// ── Dựng dự án + phòng ban throwaway ────────────────────────────────────────
const pj = await api(T, '/api/projects', {
  method: 'POST',
  body: JSON.stringify({ code: `SUB5-${Date.now()}`, name_vi: 'Dự án duyệt 5 cấp' }),
});
const PID = pj.data?.id;
if (!PID) { console.error('project setup failed', pj.status, pj.data); process.exit(1); }
ok('setup throwaway project', pj.status === 201, `id=${PID}`);

const dept = await api(T, '/api/master-data/departments', {
  method: 'POST',
  body: JSON.stringify({ code: `D5-${Date.now()}`, name_vi: 'Phòng kỹ thuật 5 cấp' }),
});
const DID = dept.data?.id;
ok('setup department', dept.status === 201 && !!DID, `id=${DID}`);

const assigned = await api(T, `/api/projects/${PID}`, {
  method: 'PATCH', body: JSON.stringify({ department_id: DID }),
});
ok('gắn phòng ban cho dự án', assigned.status === 200 && assigned.data?.department_id === DID);

const cleanup = () => {
  try {
    psqlQuery(`DELETE FROM approval_steps WHERE instance_id IN (SELECT id FROM approval_instances WHERE resource_type = 'submittal' AND resource_id IN (SELECT id FROM submittals WHERE project_id = ${PID}))`);
    psqlQuery(`DELETE FROM approval_instances WHERE resource_type = 'submittal' AND resource_id IN (SELECT id FROM submittals WHERE project_id = ${PID})`);
    psqlQuery(`DELETE FROM submittal_reviews WHERE revision_id IN (SELECT id FROM submittal_revisions WHERE submittal_id IN (SELECT id FROM submittals WHERE project_id = ${PID}))`);
    psqlQuery(`DELETE FROM submittal_revisions WHERE submittal_id IN (SELECT id FROM submittals WHERE project_id = ${PID})`);
    psqlQuery(`DELETE FROM submittals WHERE project_id = ${PID}`);
    psqlQuery(`DELETE FROM approval_chains WHERE department_id = ${DID}`);
    psqlQuery(`DELETE FROM project_members WHERE project_id = ${PID}`);
    psqlQuery(`DELETE FROM audit_log WHERE resource_type = 'projects' AND resource_id = ${PID}`);
    psqlQuery(`DELETE FROM projects WHERE id = ${PID}`);
    psqlQuery(`DELETE FROM departments WHERE id = ${DID}`);
    console.log(`cleanup: project ${PID} + department ${DID} removed`);
  } catch (e) {
    console.error('cleanup failed:', e.message);
  }
};
process.on('exit', cleanup);

// ── Chain 5 cấp cho submittal ───────────────────────────────────────────────
// Role mỗi cấp phải có quyền duyệt shop thật (route validate từ chối role
// chết như TECHNICAL/PROCUREMENT cho submittal — audit M7); lặp role là hợp lệ.
const levels5 = [
  { level: 1, role: 'PM', label: 'Trưởng bộ phận' },
  { level: 2, role: 'PMO', label: 'PMO' },
  { level: 3, role: 'PM', label: 'PMO cấp 2' },
  { level: 4, role: 'PMO', label: 'Ban QLDA' },
  { level: 5, role: 'CEO', label: 'Ban giám đốc' },
];
const chain = await api(T, '/api/approval-chains', {
  method: 'POST',
  body: JSON.stringify({ department_id: DID, resource_type: 'submittal', levels: levels5 }),
});
ok('cấu hình chain submittal 5 cấp', chain.status === 200 && chain.data?.levels?.length === 5, `${chain.status}`);

// ── Tạo → thêm bản sửa → trình → duyệt 5 cấp ───────────────────────────────
const created = await api(T, `/api/projects/${PID}/submittals`, {
  method: 'POST',
  body: JSON.stringify({ type: 'SHOP_DRAWING', code: `SD5-${Date.now()}`, title_vi: 'Bản vẽ duyệt 5 cấp' }),
});
const SID = created.data?.id;
ok('tạo submittal v2', created.status === 201 && !!SID, `id=${SID}`);

const rev = await api(T, `/api/submittals/${SID}/revisions`, { method: 'POST', body: JSON.stringify({}) });
ok('thêm bản sửa (trình)', rev.status === 201, `${rev.status}`);

const detail0 = await api(T, `/api/submittals/${SID}`);
ok('mở vòng duyệt 5 cấp',
  detail0.data?.status === 'SUBMITTED'
  && detail0.data?.approval?.total_levels === 5
  && detail0.data?.approval?.current_level === 1,
  `status=${detail0.data?.status} total=${detail0.data?.approval?.total_levels} current=${detail0.data?.approval?.current_level}`);

for (let level = 1; level <= 5; level += 1) {
  const r = await api(T, `/api/submittals/${SID}/reviews`, {
    method: 'POST',
    body: JSON.stringify({ level, result: 'APPROVED', comment: `Cấp ${level} đồng ý` }),
  });
  const d = await api(T, `/api/submittals/${SID}`);
  const isFinal = level === 5;
  ok(`duyệt cấp ${level}/5`,
    r.status === 201
    && d.data?.approval?.status === (isFinal ? 'APPROVED' : 'PENDING')
    && (isFinal ? d.data?.status === 'APPROVED' : d.data?.status === 'REVIEWING'),
    `review=${r.status} status=${d.data?.status} approval=${d.data?.approval?.status}`);
  if (level === 1) {
    // Sau cấp 1 hồ sơ là REVIEWING, không còn SUBMITTED. Approval Center phải
    // dùng status_in, nếu chỉ lọc SUBMITTED thì món đang chờ cấp 2 biến mất.
    const pendingPage = await api(T, `/api/projects/${PID}/submittals?type=SHOP_DRAWING&status_in=SUBMITTED,REVIEWING`);
    const submittedOnly = await api(T, `/api/projects/${PID}/submittals?type=SHOP_DRAWING&status=SUBMITTED`);
    ok('hồ sơ chờ cấp 2 vẫn hiện khi lọc status_in',
      pendingPage.status === 200 && pendingPage.data?.length === 1,
      `rows=${pendingPage.data?.length}`);
    ok('lọc riêng SUBMITTED bỏ sót hồ sơ REVIEWING',
      submittedOnly.status === 200 && submittedOnly.data?.length === 0,
      `rows=${submittedOnly.data?.length}`);
  }
}

const final = await api(T, `/api/submittals/${SID}`);
ok('lịch sử duyệt đủ 5 bước',
  final.data?.approval?.steps?.length === 5
  && final.data.approval.steps.every((s) => s.decision === 'APPROVED'),
  `steps=${final.data?.approval?.steps?.length}`);

// ── Duyệt lặp lại bị chặn ──────────────────────────────────────────────────
const dup = await api(T, `/api/submittals/${SID}/reviews`, {
  method: 'POST', body: JSON.stringify({ level: 5, result: 'APPROVED' }),
});
ok('duyệt lại sau khi đóng bị chặn', dup.status === 409 || dup.status === 422, `${dup.status} ${dup.data?.code || ''}`);

// ── Mô hình legacy đã nghỉ hưu ─────────────────────────────────────────────
const legacy = await api(T, `/api/projects/${PID}/shop-drawings`);
ok('shop_drawings legacy trả 410', legacy.status === 410 && legacy.data?.code === 'GONE', `${legacy.status}`);
const legacyState = await api(T, `/api/shop-drawings/${SID}/approval-state`);
ok('approval-state legacy trả 410', legacyState.status === 410 && legacyState.data?.code === 'GONE', `${legacyState.status}`);

const failed = results.filter((r) => !r.ok);
console.log(`\n=== Results: ${results.length - failed.length}/${results.length} PASS ===`);
if (failed.length) {
  console.error('FAILED:', failed.map((r) => r.name).join(', '));
  process.exit(1);
}
