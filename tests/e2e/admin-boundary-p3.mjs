import '../tools/require-test-target.mjs';
// P3: biên & quản trị (mục 5.8 + 3.4 của BUG_REPORT_FULL_VI).
//
// Sáu lỗi HTTP/DB ở đây (admin cuối, PATCH {} xoá department, department_id sai
// kiểu, POST master-data trả ciphertext/bỏ cột, danh mục cắt 500, resume thiếu
// weekdays) chạy trên DB scratch do `with-test-db.mjs` dựng; lỗi thứ bảy
// (production-readiness tin APP_DATABASE_URL) là hàm thuần, nằm ở
// `production-readiness.mjs`.
//
//   node scripts/with-test-db.mjs --task T19 -- node tests/e2e/admin-boundary-p3.mjs
//
// Không dùng `artifacts/`: bài này khẳng định ngay trên stdout để lần chạy đỏ
// để lại dòng FAIL thật trong log.
import pg from 'pg';
import { api, auth, J, ok, summary, BASE } from './lib.mjs';
import { seedResumeProject } from './fixtures/phase4-project.mjs';

const stamp = Date.now().toString(36);
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const login = await api('/api/auth/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
});
const T = login.data?.token;
const adminId = login.data?.user?.id;
if (!T) { console.log('FAIL — không đăng nhập được admin'); process.exit(1); }
const H = auth(T);
const tenantId = Number((await db.query('SELECT tenant_id FROM users WHERE id = $1', [adminId])).rows[0].tenant_id);
let createdAt = [];
let resumeProject = null;

try {
  // ===== 5.8/1: guard "admin cuối" đếm admin dùng được thật =================
  // Chạy CUỐI CÙNG vì bản chưa sửa xoá luôn admin đang đăng nhập.

  // ===== 5.8/5 + 3.4: PATCH admin user ======================================
  const dept = await api('/api/master-data/departments', { method: 'POST', ...J(T, { code: `P3-DEPT-${stamp}`, name_vi: 'P3 dept' }) });
  createdAt.push(['departments', dept.data?.id]);
  const deptId = dept.data?.id;
  ok(dept.status === 201 && deptId, `dựng phòng ban thử (${dept.status})`);
  const setDept = await api(`/api/admin/users/${adminId}`, { method: 'PATCH', ...J(T, { department_id: deptId }) });
  ok(setDept.status === 200 && setDept.data?.department_id === deptId, `gán phòng ban (${setDept.status})`);
  const emptyPatch = await api(`/api/admin/users/${adminId}`, { method: 'PATCH', ...J(T, {}) });
  const afterEmpty = (await db.query('SELECT department_id FROM users WHERE id = $1', [adminId])).rows[0].department_id;
  ok(afterEmpty === deptId, `PATCH {} không xoá phòng ban (HTTP ${emptyPatch.status}, department_id=${afterEmpty})`);
  const badDept = await api(`/api/admin/users/${adminId}`, { method: 'PATCH', ...J(T, { department_id: 'abc' }) });
  ok(badDept.status === 400, `department_id sai kiểu → 400, không 500 (got ${badDept.status})`);

  // ===== 5.8/2: POST master-data không trả ciphertext =======================
  const pii = await api('/api/master-data/vendors', { method: 'POST', ...J(T, { code: `P3-PII-${stamp}`, name: 'P3 PII vendor', contact: '0912345678' }) });
  createdAt.push(['vendors', pii.data?.id]);
  ok(pii.status === 201 && pii.data?.contact === '0912345678',
    `POST trả contact đã giải mã (got ${JSON.stringify(pii.data?.contact)})`);
  const stored = (await db.query('SELECT contact FROM vendors WHERE id = $1', [pii.data?.id])).rows[0]?.contact;
  ok(String(stored).startsWith('enc:v1:'), 'contact vẫn mã hoá ở DB (chỉ giải mã ở biên API)');

  // ===== 5.8/3: POST master-data không im lặng bỏ cột =======================
  // `{code,name,description}` là đúng payload màn MasterDataEdit gửi cho
  // business-processes, nhưng bảng chỉ có name_vi/name_en: hai cột kia bị bỏ
  // và dòng được tạo với name_vi NULL. Phải nói ra, không 201 im lặng.
  const bpCode = `P3-BP-${stamp}`;
  const bp = await api('/api/master-data/business-processes', { method: 'POST', ...J(T, { code: bpCode, name: 'Quy trình P3', description: 'mô tả' }) });
  ok(bp.status === 400 && /name/.test(bp.data?.error || ''),
    `cột không tồn tại → 400 nêu tên trường (got ${bp.status} ${JSON.stringify(bp.data)})`);
  const bpRows = (await db.query('SELECT count(*)::int n FROM business_processes WHERE code = $1', [bpCode])).rows[0].n;
  ok(bpRows === 0, 'không tạo dòng thiếu name_vi sau khi bị từ chối');

  // ===== 5.8/4: danh mục phân trang + X-Total-Count =========================
  await db.query(
    `INSERT INTO vendors (tenant_id, code, name)
     SELECT $1, 'P3-PAGE-' || g, 'P3 page ' || g FROM generate_series(1, 510) g`,
    [tenantId],
  );
  const dbTotal = Number((await db.query('SELECT count(*) FROM vendors')).rows[0].count);
  const page1 = await fetch(`${BASE}/api/master-data/vendors`, { headers: H });
  const page1Rows = await page1.json();
  const totalHeader = page1.headers.get('x-total-count');
  ok(Number(totalHeader) === dbTotal, `X-Total-Count = tổng thật (header ${totalHeader}, DB ${dbTotal})`);
  ok(page1Rows.length === 500, `trang mặc định không quá 500 dòng (${page1Rows.length})`);
  const page2 = await fetch(`${BASE}/api/master-data/vendors?offset=500`, { headers: H });
  const page2Rows = await page2.json();
  ok(page2Rows.length === dbTotal - 500, `offset=500 thấy phần còn lại (${page2Rows.length}/${dbTotal - 500})`);
  const deptPage = await fetch(`${BASE}/api/master-data/departments`, { headers: H });
  ok(deptPage.headers.get('x-total-count') != null, 'departments cũng có X-Total-Count');

  // ===== 5.8/6: resume khi policy thiếu working_weekdays ====================
  const fixture = await seedResumeProject(db, `-P3${stamp}`);
  resumeProject = fixture.project;
  await db.query('UPDATE project_metric_policies SET working_weekdays = NULL WHERE project_id = $1', [resumeProject]);
  const hold = await api(`/api/projects/${resumeProject}/suspensions`, {
    method: 'POST', headers: { ...H, 'Idempotency-Key': `p3-hold-${stamp}` },
    body: JSON.stringify({ scope: 'project', scope_ids: [], reason: 'P3 synthetic hold', start_date: '2020-02-02' }),
  });
  ok(hold.status === 201, `tạo suspension (${hold.status})`);
  const approved = await api(`/api/projects/${resumeProject}/suspensions/${hold.data?.id}/approve`, {
    method: 'POST', headers: { ...H, 'Idempotency-Key': `p3-appr-${stamp}` }, body: JSON.stringify({ reason: 'P3' }),
  });
  ok(approved.status === 200, `duyệt suspension (${approved.status})`);
  const resume = await api(`/api/projects/${resumeProject}/suspensions/${hold.data?.id}/resume-plan`, {
    method: 'POST', headers: { ...H, 'Idempotency-Key': `p3-resume-${stamp}` },
    body: JSON.stringify({ resume_date: '2030-01-07', available_working_days: 20 }),
  });
  ok(resume.status === 201,
    `resume thiếu weekdays không 500 (got ${resume.status} ${JSON.stringify(resume.data).slice(0, 180)})`);

  // ===== 3.4: DSR đã xử lý phải 409, không bị catch đoán 500 ==============
  // catch cũ chỉ giữ 422 nếu message khớp regex, còn lại 500 — nên mã 409 do
  // chính route ném ra (hai admin cùng giải quyết một yêu cầu) bị nuốt.
  const dsrUser = Number((await db.query(
    `INSERT INTO users (tenant_id, email, name, role, password_hash)
     SELECT tenant_id, $1, 'P3 dsr user', 'site', password_hash FROM users WHERE id = $2 RETURNING id`,
    [`p3-dsr-${stamp}@hbg.com`, adminId],
  )).rows[0].id);
  createdAt.push(['users', dsrUser]);
  const dsrId = Number((await db.query(
    `INSERT INTO pdpl_requests (tenant_id, user_id, type, status, detail) VALUES ($1, $2, 'ACCESS', 'PENDING', 'P3 409 probe') RETURNING id`,
    [tenantId, dsrUser],
  )).rows[0].id);
  const once = await api(`/api/admin/dsr/${dsrId}/resolve`, { method: 'POST', ...J(T, { decision: 'REJECTED' }) });
  const twice = await api(`/api/admin/dsr/${dsrId}/resolve`, { method: 'POST', ...J(T, { decision: 'REJECTED' }) });
  ok(once.status === 200 && twice.status === 409,
    `DSR đã xử lý trả 409, không 500 (lần 1 ${once.status}, lần 2 ${twice.status})`);

  // ===== 5.8/1: guard "admin cuối" (cuối cùng, có thể xoá admin hiện tại) =====
  await db.query(
    `INSERT INTO users (tenant_id, email, name, role, password_hash)
     SELECT tenant_id, $1, 'P3 admin 2', 'admin', password_hash FROM users WHERE id = $2`,
    [`p3-admin2-${stamp}@hbg.com`, adminId],
  );
  const admin2 = Number((await db.query('SELECT id FROM users WHERE email = $1', [`p3-admin2-${stamp}@hbg.com`])).rows[0].id);
  const newDsr = async (uid) => Number((await db.query(
    `INSERT INTO pdpl_requests (tenant_id, user_id, type, status, detail) VALUES ($1, $2, 'ERASE', 'PENDING', 'P3 probe') RETURNING id`,
    [tenantId, uid],
  )).rows[0].id);
  const erase1 = await api(`/api/admin/dsr/${await newDsr(admin2)}/resolve`, { method: 'POST', ...J(T, { decision: 'DONE' }) });
  ok(erase1.status === 200, `ERASE admin phụ thành công (${erase1.status})`);
  const erase2 = await api(`/api/admin/dsr/${await newDsr(adminId)}/resolve`, { method: 'POST', ...J(T, { decision: 'DONE' }) });
  const usable = Number((await db.query(
    `SELECT count(*) FROM users WHERE tenant_id = $1 AND role = 'admin' AND password_hash IS NOT NULL`, [tenantId],
  )).rows[0].count);
  ok(erase2.status === 422 && usable >= 1,
    `ERASE admin dùng được cuối cùng bị chặn (HTTP ${erase2.status}, còn ${usable} admin đăng nhập được)`);
} finally {
  // Dọn dữ liệu danh mục mình tạo; phần dự án nằm trên DB scratch của harness
  // (with-test-db drop cả database) nhưng xoá tường minh cho chạy lại được.
  // Gỡ tham chiếu users.department_id TRƯỚC khi xoá phòng ban (FK).
  const deptIds = createdAt.filter(([table]) => table === 'departments').map(([, id]) => id).filter(Boolean);
  if (deptIds.length) {
    await db.query('UPDATE users SET department_id = NULL WHERE department_id = ANY($1::int[])', [deptIds])
      .catch((e) => console.error(`cleanup users.department_id: ${e.message}`));
  }
  const userIds = createdAt.filter(([table]) => table === 'users').map(([, id]) => id).filter(Boolean);
  if (userIds.length) {
    await db.query('DELETE FROM pdpl_requests WHERE user_id = ANY($1::int[])', [userIds])
      .catch((e) => console.error(`cleanup pdpl_requests: ${e.message}`));
  }
  for (const [table, id] of createdAt) {
    if (id) await db.query(`DELETE FROM ${table} WHERE id = $1`, [id]).catch((e) => console.error(`cleanup ${table}: ${e.message}`));
  }
  await db.query(`DELETE FROM vendors WHERE code LIKE 'P3-PAGE-%' OR code LIKE 'P3-PII-%'`).catch(() => {});
  await db.query(`DELETE FROM departments WHERE code LIKE 'P3-DEPT-%'`).catch(() => {});
  // Dự án resume + suspension nằm trên DB scratch do with-test-db sở hữu và
  // drop sau khi chạy. Không xoá tay: trigger member_guard chặn xoá thành viên
  // của suspension đã duyệt, và planner_drafts bị project_suspensions tham
  // chiếu. Dọn phần danh mục ở trên là đủ cho dữ liệu dùng chung.
  await db.end();
}
summary();
