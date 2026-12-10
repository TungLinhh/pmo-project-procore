// Admin user management: list users, assign department, and provision
// external collaborator accounts (POST /users + PATCH /users/:id —
// is_external/expires_at enforced in lib/auth.js isAccountExpired).
// Password *policy* stays in me.js (≥10 chars); this router only applies it
// at provisioning. Role changes here are least-privilege (see EXTERNAL_ROLES).
// Whole router: admin/ceo read, admin write, tenant-scoped, never exposes
// password_hash.
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { requireAuth, requireRole } from '../lib/auth.js';
import { getDb } from '../db/index.js';
import { withAudit } from '../lib/with-audit.js';
import { errorBody } from '../lib/error-body.js';
import { intParam } from '../lib/params.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);
// P1 = b (chốt 2026-12-07): CEO chỉ xem + directive, không sửa tài khoản/SSO/DSR.
// `PATCH /users/:id` đổi phòng ban nên tính là ghi. Ngoại lệ duy nhất là
// `POST /backups/run` — P2 = a giữ backup thủ công cho CEO vì đây là vận hành,
// không sửa dữ liệu nghiệp vụ. Middleware quyền vẫn fail-closed cho các POST/PUT/
// DELETE khác; đặt gate ở đây để route không còn là mã chết.
const allowAdminOrCeoRead = (req, res, next) => {
  const isCeoAllowed = req.method === 'GET'
    || (req.method === 'POST' && req.path === '/backups/run');
  return isCeoAllowed ? requireRole('admin', 'ceo')(req, res, next) : requireRole('admin')(req, res, next);
};
router.use(allowAdminOrCeoRead);

// Least privilege for API-provisioned accounts: only field/reading roles may
// be granted here. admin/pm/pmo/accounting/data_admin/editor are refused
// (422) — elevating anyone to those stays a direct-DB operation, and is_ceo
// has no write path here at all. 'viewer'/'editor' exist in the users.role
// enum but are absent from PERMISSION_MATRIX, so granting viewer confers no
// matrix access beyond project-list visibility.
const EXTERNAL_ALLOWED_ROLES = new Set(['site', 'technical', 'procurement', 'viewer']);
// Mirrors POST /api/me/password minimum (routes/me.js).
const MIN_PASSWORD_LENGTH = 10;

const isoOrNull = (v) => (v == null ? null : new Date(v).toISOString());

// Public user row for admin responses — never password_hash/mfa_secret.
const publicAdminUser = (u) => ({
  id: u.id, email: u.email, name: u.name, role: u.role, is_ceo: !!u.is_ceo,
  tenant_id: u.tenant_id, department_id: u.department_id ?? null,
  is_external: !!u.is_external, expires_at: isoOrNull(u.expires_at),
});

router.get('/users', async (req, res) => {
  const db = getDb();
  res.json(await db.prepare(
    `SELECT u.id, u.email, u.name, u.role, u.is_ceo, u.department_id, u.is_external, u.expires_at, d.code AS department_code
     FROM users u LEFT JOIN departments d ON d.id = u.department_id
     WHERE u.tenant_id = ? ORDER BY u.id`
  ).allAsync(req.user.tenant_id));
});

// POST /api/admin/users — cấp tài khoản cộng tác viên ngoài (đường API thay
// cho INSERT tay vào DB). Admin-only qua router guard (CEO write = false).
// Body: {email*, name?, role?='site' (chỉ EXTERNAL_ALLOWED_ROLES),
//        password* (≥10 như /api/me/password), is_external?=true,
//        expires_at? (ISO, phải ở tương lai), project_ids?=[int]}
// Tạo với must_change_password=true: đăng nhập lần đầu bị cổng PASSWORD_CHANGE_REQUIRED
// chặn tới khi tự đổi mật khẩu. Email trùng trong tenant -> 409 (index
// users_tenant_email_idx là lưới cuối; race qua được pre-check vẫn 409).
router.post('/users', async (req, res) => {
  const db = getDb();
  const body = req.body || {};
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!email || email.length > 254 || /[\u0000-\u001F\u007F]/.test(email) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ error: 'email hợp lệ là bắt buộc' });
  }
  if (body.name !== undefined && (typeof body.name !== 'string' || body.name.trim().length > 200)) {
    return res.status(400).json({ error: 'name phải là chuỗi ≤200 ký tự' });
  }
  const name = (typeof body.name === 'string' && body.name.trim()) || email.split('@')[0].slice(0, 200);
  const role = body.role === undefined ? 'site' : body.role;
  if (typeof role !== 'string' || !EXTERNAL_ALLOWED_ROLES.has(role)) {
    return res.status(422).json({ error: `role không cấp được qua đường cộng tác viên: ${String(role).slice(0, 50)}` });
  }
  if (typeof body.password !== 'string' || !body.password) {
    return res.status(400).json({ error: 'password là bắt buộc' });
  }
  if (body.password.length < MIN_PASSWORD_LENGTH) {
    return res.status(422).json({ error: `Mật khẩu tối thiểu ${MIN_PASSWORD_LENGTH} ký tự` });
  }
  let isExternal = true;
  if (body.is_external !== undefined) {
    if (typeof body.is_external !== 'boolean') {
      return res.status(400).json({ error: 'is_external phải là boolean' });
    }
    isExternal = body.is_external;
  }
  let expiresAt = null;
  if (body.expires_at !== undefined && body.expires_at !== null) {
    if (typeof body.expires_at !== 'string') {
      return res.status(422).json({ error: 'expires_at phải là chuỗi ISO' });
    }
    const t = Date.parse(body.expires_at);
    if (!Number.isFinite(t)) {
      return res.status(422).json({ error: 'expires_at không parse được' });
    }
    if (t <= Date.now()) {
      return res.status(422).json({ error: 'expires_at phải ở tương lai' });
    }
    expiresAt = new Date(t);
  }
  let projectIds = [];
  if (body.project_ids !== undefined) {
    if (!Array.isArray(body.project_ids)) {
      return res.status(400).json({ error: 'project_ids phải là mảng số nguyên' });
    }
    for (const raw of body.project_ids) {
      const n = typeof raw === 'number' ? raw
        : (typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : NaN);
      if (!Number.isSafeInteger(n) || n <= 0) {
        return res.status(400).json({ error: 'project_ids phải là các số nguyên dương' });
      }
      if (!projectIds.includes(n)) projectIds.push(n);
    }
  }
  const dup = await db.prepare('SELECT id FROM users WHERE tenant_id = ? AND email = ?').getAsync(req.user.tenant_id, email);
  if (dup) return res.status(409).json({ error: 'Email đã tồn tại trong tenant' });
  const hash = await bcrypt.hash(body.password, 10);
  try {
    const created = await withAudit(req, {
      action: 'CREATE', resourceType: 'user',
      after: {
        email, name, role, is_external: isExternal,
        expires_at: isoOrNull(expiresAt), project_ids: projectIds,
      },
      note: `Cấp tài khoản ${email} (${role}${isExternal ? ', cộng tác viên ngoài' : ''})`,
    }, async (client) => {
      for (const pid of projectIds) {
        const p = await client.query('SELECT id FROM projects WHERE id = $1 AND tenant_id = $2', [pid, req.user.tenant_id]);
        if (!p.rows[0]) throw Object.assign(new Error('Project not found'), { status: 404 });
      }
      const ins = await client.query(
        `INSERT INTO users (tenant_id, email, name, role, password_hash, must_change_password, is_external, expires_at)
         VALUES ($1, $2, $3, $4, $5, true, $6, $7)
         RETURNING id, email, name, role, tenant_id, is_external, expires_at`,
        [req.user.tenant_id, email, name, role, hash, isExternal, isoOrNull(expiresAt)],
      );
      const user = ins.rows[0];
      for (const pid of projectIds) {
        await client.query(
          'INSERT INTO project_members (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
          [pid, user.id],
        );
      }
      return { ...user, is_external: !!user.is_external, expires_at: isoOrNull(user.expires_at), project_ids: projectIds };
    });
    res.status(201).json(created);
  } catch (e) {
    // Race với pre-check: unique index bắt được thì vẫn là 409, không phải 500.
    if (e.code === '23505') {
      return res.status(409).json(errorBody(Object.assign(new Error('Email đã tồn tại trong tenant'), { status: 409 })));
    }
    res.status(e.status || 500).json(errorBody(e));
  }
});

// PATCH /api/admin/users/:id — sửa department (hành vi cũ giữ nguyên: chỉ
// chạm cột body có khoá), name, role (cùng tập least-privilege như POST),
// is_external, expires_at. expires_at=null xoá hạn; đặt ở quá khứ là cách
// admin vô hiệu hoá tài khoản ngay (token cũ chết ở request kế qua
// isAccountExpired). User ngoài tenant -> 404. Audit before/after không secret.
router.patch('/users/:id', async (req, res) => {
  const db = getDb();
  const id = intParam(req.params.id, { name: 'id' });
  const body = req.body || {};
  // Chỉ chạm cột nào body có khoá đó. Trước đây `{ department_id = null }`
  // biến một PATCH rỗng thành "xoá phòng ban", và `department_id: 'abc'`
  // xuống thẳng Postgres rồi nổ 500.
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  let department_id;
  if (has('department_id')) {
    if (body.department_id === null) department_id = null;
    else {
      const n = typeof body.department_id === 'number'
        ? body.department_id
        : (typeof body.department_id === 'string' && /^\d+$/.test(body.department_id) ? Number(body.department_id) : NaN);
      if (!Number.isSafeInteger(n) || n <= 0) {
        return res.status(400).json({ error: 'department_id must be a positive integer or null' });
      }
      department_id = n;
    }
  }
  let name;
  if (has('name')) {
    if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 200) {
      return res.status(400).json({ error: 'name phải là chuỗi 1..200 ký tự' });
    }
    name = body.name.trim();
  }
  let role;
  if (has('role')) {
    if (typeof body.role !== 'string' || !EXTERNAL_ALLOWED_ROLES.has(body.role)) {
      return res.status(422).json({ error: `role không cấp được qua đường cộng tác viên: ${String(body.role).slice(0, 50)}` });
    }
    role = body.role;
  }
  let isExternal;
  if (has('is_external')) {
    if (typeof body.is_external !== 'boolean') {
      return res.status(400).json({ error: 'is_external phải là boolean' });
    }
    isExternal = body.is_external;
  }
  let expiresAt;
  if (has('expires_at')) {
    if (body.expires_at === null) expiresAt = null;
    else {
      if (typeof body.expires_at !== 'string') {
        return res.status(422).json({ error: 'expires_at phải là chuỗi ISO hoặc null' });
      }
      const t = Date.parse(body.expires_at);
      if (!Number.isFinite(t)) {
        return res.status(422).json({ error: 'expires_at không parse được' });
      }
      expiresAt = new Date(t);
    }
  }
  const target = await db.prepare('SELECT * FROM users WHERE id = ? AND tenant_id = ?').getAsync(id, req.user.tenant_id);
  if (!target) return res.status(404).json({ error: 'Not found' });
  // Chặn tự khoá: admin không tự hạ role/đặt hạn chính mình (verify H1).
  if (Number(id) === Number(req.user.id) && (has('role') || has('expires_at'))) {
    return res.status(422).json({ error: 'Không thể tự đổi role hoặc đặt hạn cho chính tài khoản đang đăng nhập' });
  }
  // Đổi role trên user CEO không có tác dụng (is_ceo giữ quyền CEO) — từ chối
  // rõ ràng thay vì ghi audit "role=site" mà quyền còn nguyên (verify H2).
  if (target.is_ceo && has('role')) {
    return res.status(422).json({ error: 'Tài khoản CEO: không đổi role qua đường này; quyền CEO nằm ở cờ is_ceo riêng' });
  }
  // Không hạ quyền/hết hạn admin cuối cùng — đếm lại TRONG transaction dưới
  // khoá FOR UPDATE (verify race): hai admin hạ nhau song song cùng qua nếu
  // đếm ngoài tx. "Dùng được" theo định nghĩa DSR: có mật khẩu hoặc SSO.
  const losesAdmin = target.role === 'admin' && (has('role') || (has('expires_at') && expiresAt != null && expiresAt.getTime() <= Date.now()));
  const touched = has('department_id') || has('name') || has('role') || has('is_external') || has('expires_at');
  if (!touched) {
    // Không có gì để ghi: trả đúng hình dạng an toàn của PATCH, không audit rỗng.
    return res.json(publicAdminUser(target));
  }
  if (department_id) {
    const dept = await db.prepare('SELECT id FROM departments WHERE id = ? AND tenant_id = ?').getAsync(department_id, req.user.tenant_id);
    if (!dept) return res.status(404).json({ error: 'Department not found' });
  }
  const sets = [];
  const params = [];
  const before = {};
  const after = {};
  const fieldChanges = [];
  const push = (col, value, from, to) => {
    params.push(value);
    sets.push(`${col} = $${params.length}`);
    before[col] = from;
    after[col] = to;
    fieldChanges.push({ field: col, from, to });
  };
  if (has('department_id')) push('department_id', department_id, target.department_id, department_id);
  if (has('name')) push('name', name, target.name, name);
  if (has('role')) push('role', role, target.role, role);
  if (has('is_external')) push('is_external', isExternal, !!target.is_external, isExternal);
  if (has('expires_at')) push('expires_at', isoOrNull(expiresAt), isoOrNull(target.expires_at), isoOrNull(expiresAt));
  params.push(id, req.user.tenant_id);
  try {
    const result = await withAudit(req, {
      action: 'UPDATE', resourceType: 'user', resourceId: id,
      before,
      after,
      fieldChanges,
      note: `Cập nhật tài khoản ${target.email} (${Object.keys(after).join(', ')})`,
    }, async (client) => {
      if (losesAdmin) {
        const admins = await client.query(
          `SELECT id, (password_hash IS NOT NULL OR sso_subject IS NOT NULL) AS usable, expires_at
             FROM users WHERE tenant_id = $1 AND role = 'admin' FOR UPDATE`,
          [req.user.tenant_id],
        );
        const usableOthers = admins.rows.filter((r) => r.usable && Number(r.id) !== Number(id)
          && (r.expires_at == null || new Date(r.expires_at).getTime() > Date.now()));
        if (!usableOthers.length) {
          throw Object.assign(new Error('Không thể hạ quyền hoặc hết hạn admin cuối cùng của tenant'), { status: 422 });
        }
      }
      const r = await client.query(
        `UPDATE users SET ${sets.join(', ')} WHERE id = $${params.length - 1} AND tenant_id = $${params.length}
         RETURNING id, email, name, role, is_ceo, tenant_id, department_id, is_external, expires_at`,
        params
      );
      const row = r.rows[0];
      return { ...row, is_external: !!row.is_external, expires_at: isoOrNull(row.expires_at) };
    });
    res.json(result);
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

// POST /api/admin/users/:id/reset-password — temp password, returned ONCE (Wave 2 A2).
// Sets must_change_password (login gates until changed), bumps token_version
// (all sessions die), revokes refresh rows, audit-logged. Tenant-scoped 404.
router.post('/users/:id/reset-password', async (req, res) => {
  const db = getDb();
  const id = intParam(req.params.id, { name: 'id' });
  const target = await db.prepare('SELECT * FROM users WHERE id = ? AND tenant_id = ?').getAsync(id, req.user.tenant_id);
  if (!target) return res.status(404).json({ error: 'Not found' });
  const temp = randomBytes(9).toString('base64url');
  try {
    await withAudit(req, {
      action: 'PASSWORD_RESET', resourceType: 'user', resourceId: id,
      before: { must_change_password: !!target.must_change_password },
      after: { must_change_password: true },
      fieldChanges: [{ field: 'must_change_password', from: !!target.must_change_password, to: true }],
      note: `Reset mật khẩu ${target.email} (mật khẩu tạm, đổi ở lần đăng nhập sau)`,
    }, async (client) => {
      const hash = await bcrypt.hash(temp, 10);
      await client.query(
        `UPDATE users SET password_hash = $1, must_change_password = true, token_version = token_version + 1 WHERE id = $2`,
        [hash, id]
      );
      await client.query(`UPDATE auth_refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [id]);
      return { ok: true };
    });
    res.json({ ok: true, temp_password: temp });
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

// ---- Daily backups (SRS NFR) — admin/ceo qua router guard ----
// GET /api/admin/backups — trạng thái scheduler + danh sách bản sao.
router.get('/backups', async (req, res) => {
  const { listBackups, backupDir, keepCount, backupHour, nextRunAt, lastRun } = await import('../lib/backup.js');
  res.json({
    dir: backupDir(), keep: keepCount(), hour: backupHour(),
    next_run: nextRunAt(), last_run: lastRun(), backups: listBackups(),
  });
});

// POST /api/admin/backups/run — chạy sao lưu ngay (audit). 409 nếu đang chạy.
let _manualRunning = false;
router.post('/backups/run', async (req, res) => {
  if (_manualRunning) return res.status(409).json({ error: 'Backup đang chạy — thử lại sau' });
  const { runBackup } = await import('../lib/backup.js');
  _manualRunning = true;
  try {
    const out = await runBackup();
    const db = getDb();
    await db.prepare(
      `INSERT INTO audit_log (tenant_id, user_id, user_name, action, resource_type, context, actor_role, note)
       VALUES (?, ?, ?, 'BACKUP_RUN', 'backup', ?, ?, ?)`
    ).runAsync(req.user.tenant_id, req.user.id, req.user.name,
      JSON.stringify({ file: out.file, size: out.size }), req.user.role, `Sao lưu thủ công ${out.file}`).catch(() => {});
    res.status(201).json(out);
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  } finally {
    _manualRunning = false;
  }
});

// GET /api/admin/production-readiness — release checklist, no secrets returned.
router.get('/production-readiness', async (req, res) => {
  const { getProductionReadiness } = await import('../lib/production-readiness.js');
  res.json(await getProductionReadiness(req.user.tenant_id));
});

// ---- SSO IdP config per tenant (SRS 6: SSO truoc production) ----
// Secret KHONG luu DB: body.client_secret chi nhan khi ALLOW_SSO_INLINE_SECRET=1
// (test hatch, giu trong memory, mat khi restart) — production doc tu env.
router.get('/sso', async (req, res) => {
  const db = getDb();
  const cfg = await db.prepare('SELECT tenant_id, issuer, client_id, secret_env, enabled, auto_provision, default_role, updated_at FROM sso_configs WHERE tenant_id = ?').getAsync(req.user.tenant_id);
  res.json({ config: cfg || null, secret_env_default: 'SSO_CLIENT_SECRET' });
});

router.put('/sso', async (req, res) => {
  const db = getDb();
  const { issuer, client_id, secret_env, enabled, auto_provision, default_role, client_secret } = req.body || {};
  if (!issuer || !client_id) return res.status(400).json({ error: 'issuer + client_id required' });
  if (!/^https?:\/\//.test(String(issuer))) return res.status(400).json({ error: 'issuer phai la http(s) URL' });
  if (default_role && !['pm', 'pmo', 'site', 'procurement', 'accounting', 'technical'].includes(default_role)) {
    return res.status(400).json({ error: 'default_role khong hop le' });
  }
  if (client_secret != null) {
    const { allowInlineSecret, setMemorySecret } = await import('../lib/sso.js');
    if (!allowInlineSecret()) return res.status(403).json({ error: 'client_secret inline chi dung khi ALLOW_SSO_INLINE_SECRET=1 (production dung env)' });
    setMemorySecret(req.user.tenant_id, client_secret);
  }
  try {
    const result = await withAudit(req, {
      action: 'UPDATE', resourceType: 'sso_config', resourceId: req.user.tenant_id,
      after: { issuer, client_id, enabled: enabled !== false },
      fieldChanges: [{ field: 'issuer', from: null, to: issuer }],
      note: `Cau hinh SSO ${issuer}`,
    }, async (client) => {
      const r = await client.query(
        `INSERT INTO sso_configs (tenant_id, issuer, client_id, secret_env, enabled, auto_provision, default_role, updated_by, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
         ON CONFLICT (tenant_id) DO UPDATE SET issuer = EXCLUDED.issuer, client_id = EXCLUDED.client_id,
           secret_env = EXCLUDED.secret_env, enabled = EXCLUDED.enabled, auto_provision = EXCLUDED.auto_provision,
           default_role = EXCLUDED.default_role, updated_by = EXCLUDED.updated_by, updated_at = now()
         RETURNING tenant_id, issuer, client_id, secret_env, enabled, auto_provision, default_role, updated_at`,
        [req.user.tenant_id, String(issuer).replace(/\/+$/, ''), client_id, secret_env || 'SSO_CLIENT_SECRET',
         enabled !== false, auto_provision === true, default_role || 'site', req.user.id]
      );
      return r.rows[0];
    });
    res.json(result);
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

router.delete('/sso', async (req, res) => {
  const db = getDb();
  try {
    await withAudit(req, {
      action: 'DELETE', resourceType: 'sso_config', resourceId: req.user.tenant_id,
      note: 'Xoa cau hinh SSO (dang nhap mat khau van giu)',
    }, async (client) => {
      await client.query('DELETE FROM sso_configs WHERE tenant_id = $1', [req.user.tenant_id]);
      return { ok: true };
    });
    res.json({ ok: true });
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

// POST /api/admin/sso/test {issuer?} — kiem tra discovery IdP (khong can secret).
router.post('/sso/test', async (req, res) => {
  const db = getDb();
  const { discover } = await import('../lib/sso.js');
  const cfg = await db.prepare('SELECT issuer FROM sso_configs WHERE tenant_id = ?').getAsync(req.user.tenant_id);
  const issuer = (req.body || {}).issuer || cfg?.issuer;
  if (!issuer) return res.status(400).json({ error: 'issuer required' });
  try {
    const doc = await discover(String(issuer));
    res.json({ ok: true, issuer: doc.issuer, authorization_endpoint: doc.authorization_endpoint, token_endpoint: doc.token_endpoint, userinfo_endpoint: doc.userinfo_endpoint });
  } catch (e) {
    // Không trả `e.message`: `discover()` quay ra IdP và lỗi kèm URL, mã HTTP, body
    // IdP trả về. `errorBody()` ở production sẽ gộp còn "Internal error" — thông tin
    // dạng đó vô dụng với người đang cấu hình SSO, nên ở đây giữ **thông điệp do ta
    // viết** (nói đúng bước hỏng) và đẩy chi tiết vào log.
    console.error('[admin] SSO discovery that bai', e.message);
    res.status(502).json({ ok: false, error: 'Khong phat hien dich vu OIDC tu issuer nay' });
  }
});

// ---- PDPL DSR queue (admin/ceo duyet yeu cau truy xuat/hieu chinh/xoa) ----
router.get('/dsr', async (req, res) => {
  const db = getDb();
  const { status } = req.query || {};
  const rows = status
    ? await db.prepare(
        `SELECT r.*, u.email FROM pdpl_requests r JOIN users u ON u.id = r.user_id
         WHERE r.tenant_id = ? AND r.status = ? ORDER BY r.id DESC LIMIT 200`
      ).allAsync(req.user.tenant_id, String(status))
    : await db.prepare(
        `SELECT r.*, u.email FROM pdpl_requests r JOIN users u ON u.id = r.user_id
         WHERE r.tenant_id = ? ORDER BY r.id DESC LIMIT 200`
      ).allAsync(req.user.tenant_id);
  const pending = await db.prepare(`SELECT COUNT(*) AS c FROM pdpl_requests WHERE tenant_id = ? AND status = 'PENDING'`).getAsync(req.user.tenant_id);
  res.json({ pending: Number(pending?.c || 0), requests: rows });
});

// POST /api/admin/dsr/:id/resolve {decision: DONE|REJECTED, note?, apply?}
// ERASE+DONE = an danh hoa (giu row cho FK audit), kill sessions.
// RECTIFY+DONE + apply.name = doi ten. ACCESS+DONE = xac nhan da cap export.
router.post('/dsr/:id/resolve', async (req, res) => {
  const db = getDb();
  const id = intParam(req.params.id, { name: 'id' });
  const { decision, note, apply } = req.body || {};
  if (!['DONE', 'REJECTED'].includes(decision)) return res.status(400).json({ error: 'decision DONE|REJECTED' });
  const r = await db.prepare('SELECT * FROM pdpl_requests WHERE id = ? AND tenant_id = ?').getAsync(id, req.user.tenant_id);
  if (!r) return res.status(404).json({ error: 'Not found' });
  if (r.status !== 'PENDING') return res.status(409).json({ error: `Yeu cau da ${r.status}` });
  const target = await db.prepare('SELECT * FROM users WHERE id = ? AND tenant_id = ?').getAsync(r.user_id, req.user.tenant_id);
  if (!target) return res.status(404).json({ error: 'User not found' });
  try {
    const out = await withAudit(req, {
      action: decision === 'DONE' ? 'DSR_RESOLVE' : 'DSR_REJECT', resourceType: 'pdpl_request', resourceId: id,
      before: { status: 'PENDING', type: r.type }, after: { status: decision },
      fieldChanges: [{ field: 'status', from: 'PENDING', to: decision }],
      note: `Duyet DSR ${r.type} #${id}: ${decision}${note ? ` — ${note}` : ''}`,
    }, async (client) => {
      if (decision === 'DONE' && r.type === 'ERASE') {
        // Khoá các dòng admin của tenant rồi mới đếm: hai request ERASE song
        // song cùng thấy "2 admin" và cùng xoá một người sẽ để lại 0 admin.
        // `FOR UPDATE` làm request sau chờ và đọc lại giá trị đã commit.
        //
        // "Dùng được" = còn đăng nhập được: có mật khẩu hoặc có danh tính SSO.
        // ERASE để nguyên `role='admin'` nhưng xoá cả hai, nên đếm theo role
        // thôi là đếm cả admin đã bị ẩn danh (bug: 2 lần ERASE còn 0 admin).
        const admins = await client.query(
          `SELECT id, (password_hash IS NOT NULL OR sso_subject IS NOT NULL) AS usable
             FROM users WHERE tenant_id = $1 AND role = 'admin' FOR UPDATE`,
          [req.user.tenant_id]
        );
        const usable = admins.rows.filter((row) => row.usable);
        if (admins.rows.find((row) => row.id === target.id)?.usable && usable.length <= 1) {
          throw Object.assign(new Error('Khong the xoa admin cuoi cung cua tenant'), { status: 422 });
        }
        await client.query(
          `UPDATE users SET name = 'Da an danh', email = $1, password_hash = NULL, must_change_password = false,
            zalo_user_id = NULL, mfa_secret = NULL, mfa_enabled = false, sso_subject = NULL, sso_issuer = NULL,
            notify_email = false, notify_zalo = false, token_version = token_version + 1 WHERE id = $2`,
          [`deleted-${target.id}@invalid.local`, target.id]
        );
        await client.query(`UPDATE auth_refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [target.id]);
      }
      if (decision === 'DONE' && r.type === 'RECTIFY' && apply?.name) {
        // Object/array/number mà ép String() thành "[object Object]" rồi ghi
        // làm tên người dùng là sai dữ liệu có thể tin được. Từ chối ở biên.
        if (typeof apply.name !== 'string') throw Object.assign(new Error('apply.name phai la chuoi'), { status: 422 });
        const nm = apply.name.trim();
        if (!nm || nm.length > 200) throw Object.assign(new Error('apply.name 1..200 ky tu'), { status: 422 });
        await client.query('UPDATE users SET name = $1 WHERE id = $2', [nm, target.id]);
      }
      // `AND status = 'PENDING'` trong chính câu UPDATE. Hai admin bấm giải quyết
      // cùng một yêu cầu PDPL sẽ cùng qua kiểm tra ngoài transaction; nếu không khoá
      // ở đây thì cả hai đều chạy phần ẩn danh và ghi hai dòng audit `DSR_RESOLVE` với
      // `note` khác nhau ⇒ lý do vì sao một người bị ẩn danh là bản ghi commit sau cùng,
      // và một cặp `DONE` + `REJECTED` để lại hàng ở `REJECTED` trong khi audit ghi cả
      // hai kết quả.
      const upd = await client.query(
        `UPDATE pdpl_requests SET status = $1, resolved_by = $2, resolved_at = now(), resolve_note = $3
         WHERE id = $4 AND status = 'PENDING'
         RETURNING id, type, status, resolved_at`,
        [decision, req.user.id, note ? String(note).slice(0, 2000) : null, id]
      );
      if (!upd.rows[0]) {
        throw Object.assign(new Error('Yêu cầu đã được xử lý bởi người khác'), { status: 409 });
      }
      return upd.rows[0];
    });
    res.json(out);
  } catch (e) {
    // Giữ mã do route/transaction tự đặt: 409 khi người khác đã xử lý xong,
    // 422 khi chặn admin cuối cùng hoặc apply.name sai. Đoán lại bằng regex
    // nuốt mất 409 và biến một cuộc đua bình thường thành 500.
    res.status(e.status || 500).json(errorBody(e));
  }
});

// GET /api/admin/security-status — buc tranh tin cay: ma hoa + TLS + SSO + PDPL.
router.get('/security-status', async (req, res) => {
  const db = getDb();
  const { encStatus } = await import('../lib/crypto.js');
  const sso = await db.prepare('SELECT enabled, issuer FROM sso_configs WHERE tenant_id = ?').getAsync(req.user.tenant_id).catch(() => null);
  const dsr = await db.prepare(`SELECT COUNT(*) AS c FROM pdpl_requests WHERE tenant_id = ? AND status = 'PENDING'`).getAsync(req.user.tenant_id).catch(() => ({ c: 0 }));
  const consents = await db.prepare(
    `SELECT purpose, COUNT(*) FILTER (WHERE granted) AS granted, COUNT(*) AS total
     FROM pdpl_consents WHERE tenant_id = ? GROUP BY purpose`
  ).allAsync(req.user.tenant_id).catch(() => []);
  const proto = req.headers['x-forwarded-proto'] || (req.secure ? 'https' : 'http');
  res.json({
    encryption: encStatus(),
    tls: { proto, hsts_active: proto === 'https', note: 'TLS ket thuc o reverse proxy (xem DOCKER.md); HSTS chi bat khi proto=https' },
    sso: { enabled: !!sso?.enabled, issuer: sso?.issuer || null },
    pdpl: { policy_version: '2026-09-v1', pending_dsr: Number(dsr?.c || 0), consents },
  });
});

export default router;
