import '../tools/require-test-target.mjs';
// Cấp tài khoản cộng tác viên ngoài qua API: POST /api/admin/users +
// PATCH /api/admin/users/:id (trước đây is_external/expires_at của 9999cd chỉ
// INSERT tay vào DB được). Phủ: tạo user hạn 30d + gán dự án, cổng
// PASSWORD_CHANGE_REQUIRED ở lần đăng nhập đầu, chỉ thấy dự án được mời,
// role đặc quyền bị từ chối 422, email trùng 409, hạn quá khứ 422, mật khẩu
// ngắn 4xx, non-admin 403, admin đặt hạn quá khứ -> token cũ 401 ngay,
// user không tồn tại 404, audit không chứa mật khẩu.
import { api, ok, summary, loginAs, auth } from './lib.mjs';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';
import { getOwnerDb, closeDb } from '../../backend/src/db/index.js';

const db = getOwnerDb();
const stamp = Date.now();
const tenant = await db.prepare('SELECT id FROM tenants ORDER BY id LIMIT 1').getAsync();
const codeA = `EXTPROV-A-${stamp}`;
const codeB = `EXTPROV-B-${stamp}`;
const EMAIL_EXT = `extprov-${stamp}-main@test.local`;
const EMAIL_INT = `extprov-${stamp}-internal@test.local`;
const emailFor = (tag) => `extprov-${stamp}-${tag}@test.local`;

// Dọn theo mẫu, đăng ký TRƯỚC khi tạo bất cứ thứ gì — bài chết giữa chừng vẫn
// sạch. Thứ tự: bảng con (tra qua users bằng email) trước, users rồi projects.
cleanupRowsOnExit([
  ['auth_refresh_tokens', `user_id IN (SELECT id FROM users WHERE email LIKE 'extprov-${stamp}-%@test.local')`],
  ['project_members', `user_id IN (SELECT id FROM users WHERE email LIKE 'extprov-${stamp}-%@test.local')`],
  ['audit_log', `user_id IN (SELECT id FROM users WHERE email LIKE 'extprov-${stamp}-%@test.local') OR note LIKE '%extprov-${stamp}-%@test.local%'`],
  ['users', `email LIKE 'extprov-${stamp}-%@test.local'`],
  ['projects', `code LIKE 'EXTPROV-%-${stamp}'`],
]);

async function makeProject(code) {
  const row = await db.prepare(
    `INSERT INTO projects (tenant_id, code, name_vi) VALUES (?, ?, 'External provisioning test') RETURNING id`,
  ).getAsync(tenant.id, code);
  return Number(row.id);
}
const projA = await makeProject(codeA);
const projB = await makeProject(codeB);
const missingProjectId = Number((await db.prepare('SELECT COALESCE(MAX(id), 0) + 100000 AS id FROM projects').getAsync()).id);
const missingUserId = Number((await db.prepare('SELECT COALESCE(MAX(id), 0) + 100000 AS id FROM users').getAsync()).id);

const H = (token) => auth(token);
const post = (path, token, body) => api(path, { method: 'POST', headers: H(token), body: JSON.stringify(body) });
const patch = (path, token, body) => api(path, { method: 'PATCH', headers: H(token), body: JSON.stringify(body) });
const loginRaw = (email, password) => api('/api/auth/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password }),
});

const adminToken = await loginAs('admin@hbg.com');
ok(!!adminToken, 'admin@hbg.com đăng nhập được trên scratch');

// 1. Admin cấp tài khoản cộng tác viên ngoài có hạn + gán dự án A.
const expires30 = new Date(Date.now() + 30 * 86400000).toISOString();
const created = await post('/api/admin/users', adminToken, {
  email: EMAIL_EXT, name: 'External Prov', role: 'site', password: 'ExtProv123!',
  is_external: true, expires_at: expires30, project_ids: [projA],
});
ok(created.status === 201, `tạo external user -> 201 (got ${created.status} ${JSON.stringify(created.data)?.slice(0, 200)})`);
ok(created.data && !('password_hash' in created.data), 'response tạo user không chứa password_hash');
ok(created.data?.is_external === true && created.data?.role === 'site'
  && Number(created.data?.tenant_id) === Number(tenant.id)
  && Math.abs(new Date(created.data?.expires_at).getTime() - new Date(expires30).getTime()) < 1000,
  `shape đúng: is_external/role/tenant/expires_at (got ${JSON.stringify(created.data)?.slice(0, 200)})`);
ok(Array.isArray(created.data?.project_ids) && created.data.project_ids.includes(projA),
  'response ghi project_ids đã gán');
const extId = created.data?.id;

// 2. Đăng nhập lần đầu: bị cổng đổi mật khẩu (token vẫn cấp để gọi /api/me/password).
const first = await loginRaw(EMAIL_EXT, 'ExtProv123!');
ok(first.status === 403 && first.data?.error === 'PASSWORD_CHANGE_REQUIRED' && !!first.data?.token,
  `login lần đầu -> 403 PASSWORD_CHANGE_REQUIRED kèm token (got ${first.status} ${first.data?.error})`);
const gated = await api('/api/projects', { headers: H(first.data?.token) });
ok(gated.status === 403 && gated.data?.error === 'PASSWORD_CHANGE_REQUIRED',
  `khi chưa đổi mật khẩu, endpoint khác -> 403 PASSWORD_CHANGE_REQUIRED (got ${gated.status})`);
const changed = await post('/api/me/password', first.data?.token, {
  old_password: 'ExtProv123!', new_password: 'ExtProv456!',
});
ok(changed.status === 200 && !!changed.data?.token, `đổi mật khẩu lần đầu -> 200 (got ${changed.status})`);
const stale = await api('/api/projects', { headers: H(first.data?.token) });
ok(stale.status === 401, `token trước đổi mật khẩu chết sau token_version bump (got ${stale.status})`);
const relogin = await loginRaw(EMAIL_EXT, 'ExtProv456!');
ok(relogin.status === 200 && !!relogin.data?.token, `login bằng mật khẩu mới -> 200 (got ${relogin.status})`);
const extToken = relogin.data?.token;
const list = await api('/api/projects', { headers: H(extToken) });
const codes = (Array.isArray(list.data) ? list.data : list.data?.projects || []).map((p) => p.code);
ok(list.status === 200 && codes.includes(codeA) && !codes.includes(codeB),
  `external chỉ thấy dự án được mời (A=${codes.includes(codeA)} B=${codes.includes(codeB)})`);

// 3. GET /api/admin/users thấy user mới, is_external=true, không lộ hash.
const users = await api('/api/admin/users', { headers: H(adminToken) });
const row = (Array.isArray(users.data) ? users.data : []).find((u) => u.email === EMAIL_EXT);
ok(users.status === 200 && row && row.is_external === true && !('password_hash' in row),
  'GET /api/admin/users có dòng external, không lộ password_hash');

// 4. Từ chối cấp quyền/hạn/mật khẩu sai chuẩn.
const base = { name: 'Neg', role: 'site', password: 'NegPass123!' };
const badAdmin = await post('/api/admin/users', adminToken, { ...base, email: emailFor('badadmin'), role: 'admin' });
ok(badAdmin.status === 422, `role admin qua đường cộng tác viên -> 422 (got ${badAdmin.status})`);
const badPm = await post('/api/admin/users', adminToken, { ...base, email: emailFor('badpm'), role: 'pm' });
ok(badPm.status === 422, `role pm -> 422 (got ${badPm.status})`);
const badEditor = await post('/api/admin/users', adminToken, { ...base, email: emailFor('badeditor'), role: 'editor' });
ok(badEditor.status === 422, `role editor (ngoài tập least-privilege đã chốt) -> 422 (got ${badEditor.status})`);
const dup = await post('/api/admin/users', adminToken, { ...base, email: EMAIL_EXT });
ok(dup.status === 409, `email trùng trong tenant -> 409 (got ${dup.status})`);
const past = await post('/api/admin/users', adminToken, {
  ...base, email: emailFor('past'), expires_at: new Date(Date.now() - 86400000).toISOString(),
});
ok(past.status === 422, `expires_at quá khứ khi tạo -> 422 (got ${past.status})`);
const garbage = await post('/api/admin/users', adminToken, { ...base, email: emailFor('garbage'), expires_at: 'not-a-date' });
ok(garbage.status === 422, `expires_at không parse được -> 422 (got ${garbage.status})`);
const shortPw = await post('/api/admin/users', adminToken, { ...base, email: emailFor('shortpw'), password: 'short1' });
ok(shortPw.status === 422, `mật khẩu ngắn (<10 như /api/me/password) -> 422 (got ${shortPw.status})`);
const noPw = await post('/api/admin/users', adminToken, { email: emailFor('nopw'), name: 'Neg', role: 'site' });
ok(noPw.status === 400, `thiếu password -> 400 (got ${noPw.status})`);
const badEmail = await post('/api/admin/users', adminToken, { ...base, email: 'not-an-email' });
ok(badEmail.status === 400, `email sai định dạng -> 400 (got ${badEmail.status})`);
const badProj = await post('/api/admin/users', adminToken, {
  ...base, email: emailFor('badproj'), project_ids: [missingProjectId],
});
ok(badProj.status === 404, `project_ids ngoài tenant/không tồn tại -> 404 (got ${badProj.status})`);
const badProjCount = Number((await db.prepare('SELECT COUNT(*) AS c FROM users WHERE email = ?').getAsync(emailFor('badproj'))).c);
ok(badProjCount === 0, 'tạo thất bại vì project_ids thì user không được giữ lại (rollback cả tx)');

// 5. Non-admin (user nội bộ role site tự đổi mật khẩu xong) không gọi được API cấp user.
const internal = await post('/api/admin/users', adminToken, {
  email: EMAIL_INT, name: 'Internal Site', role: 'site', password: 'Internal123!', is_external: false,
});
ok(internal.status === 201 && internal.data?.is_external === false,
  `tạo user nội bộ site (is_external=false tường minh) -> 201 (got ${internal.status})`);
const intLogin = await loginRaw(EMAIL_INT, 'Internal123!');
const intChanged = await post('/api/me/password', intLogin.data?.token, {
  old_password: 'Internal123!', new_password: 'Internal456!',
});
ok(intChanged.status === 200 && !!intChanged.data?.token, 'internal user tự đổi mật khẩu lần đầu');
const forbidden = await post('/api/admin/users', intChanged.data?.token, {
  email: emailFor('byinternal'), name: 'X', role: 'site', password: 'Whatever123!',
});
ok(forbidden.status === 403, `non-admin POST /api/admin/users -> 403 (got ${forbidden.status})`);
const forbiddenPatch = await patch(`/api/admin/users/${extId}`, intChanged.data?.token, { expires_at: expires30 });
ok(forbiddenPatch.status === 403, `non-admin PATCH /api/admin/users/:id -> 403 (got ${forbiddenPatch.status})`);

// 6. PATCH: đổi tên/hạn, từ chối role đặc quyền, id không tồn tại 404, dept lạ 404, rỗng = no-op 200.
const renamed = await patch(`/api/admin/users/${extId}`, adminToken, { name: 'External Renamed', expires_at: expires30 });
ok(renamed.status === 200 && renamed.data?.name === 'External Renamed',
  `PATCH name+expires_at -> 200 (got ${renamed.status} name=${renamed.data?.name})`);
const badRolePatch = await patch(`/api/admin/users/${extId}`, adminToken, { role: 'admin' });
ok(badRolePatch.status === 422, `PATCH role admin -> 422 (got ${badRolePatch.status})`);
const notFound = await patch(`/api/admin/users/${missingUserId}`, adminToken, { expires_at: expires30 });
ok(notFound.status === 404, `PATCH user không tồn tại -> 404 (got ${notFound.status})`);
const badDept = await patch(`/api/admin/users/${extId}`, adminToken, { department_id: missingUserId });
ok(badDept.status === 404, `PATCH department_id không tồn tại trong tenant -> 404 giữ hành vi cũ (got ${badDept.status})`);
const noop = await patch(`/api/admin/users/${extId}`, adminToken, {});
ok(noop.status === 200, `PATCH rỗng -> 200 no-op như trước (got ${noop.status})`);

// 7. Audit có dòng CREATE cho user mới và không chứa mật khẩu/hash.
const audit = await db.prepare(
  `SELECT action, context::text AS ctx, note FROM audit_log WHERE resource_type = 'user' AND resource_id = ?`,
).allAsync(extId);
ok(audit.some((a) => a.action === 'CREATE'), `audit có dòng CREATE cho user mới (thấy ${audit.map((a) => a.action).join(',')})`);
ok(audit.every((a) => !(a.ctx || '').includes('ExtProv123') && !(a.note || '').includes('ExtProv123')
  && !(a.ctx || '').includes('password_hash')),
  'audit không chứa mật khẩu hay password_hash');

// 8. Admin đặt hết hạn: token đã cấp chết ngay ở request kế (hành vi 9999cd qua đường API).
const kill = await patch(`/api/admin/users/${extId}`, adminToken, {
  expires_at: new Date(Date.now() - 60000).toISOString(),
});
ok(kill.status === 200, `PATCH expires_at quá khứ (vô hiệu hoá ngay) -> 200 (got ${kill.status})`);
const afterKill = await api('/api/projects', { headers: H(extToken) });
ok(afterKill.status === 401, `token cũ sau khi hết hạn -> 401 (got ${afterKill.status})`);
const loginAfterKill = await loginRaw(EMAIL_EXT, 'ExtProv456!');
ok(loginAfterKill.status === 403 && loginAfterKill.data?.error === 'ACCOUNT_EXPIRED' && !loginAfterKill.data?.token,
  `login sau hết hạn -> 403 ACCOUNT_EXPIRED, không cấp token (got ${loginAfterKill.status} ${loginAfterKill.data?.error})`);

// 9. Chặn tự khoá: admin tự PATCH role/hạn của chính mình -> 422 (verify H1).
const adminId = Number((await db.prepare("SELECT id FROM users WHERE email = 'admin@hbg.com'").getAsync())?.id);
const selfPatch = await patch(`/api/admin/users/${adminId}`, adminToken, { role: 'site' });
ok(selfPatch.status === 422, `admin tu ha role cua minh -> 422 (got ${selfPatch.status})`);
const selfExpire = await patch(`/api/admin/users/${adminId}`, adminToken, { expires_at: new Date(Date.now() - 60000).toISOString() });
ok(selfExpire.status === 422, `admin tu dat han qua khu cho minh -> 422 (got ${selfExpire.status})`);

await closeDb();
summary();
