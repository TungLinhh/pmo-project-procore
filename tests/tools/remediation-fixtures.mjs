// Fixture scratch cho harness T02+ (DB01/DB02).
// Fail-closed: validate tên/cluster/port TRƯỚC mọi I/O — không bao giờ ghi vào
// dev (5432/5433) hay database thiếu nonce. Dùng pg driver trực tiếp, không shell.
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { TestTargetError } from './test-target.mjs';

const DEV_PORTS = new Set(['5432', '5433']);
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '::ffff:127.0.0.1']);

function parseOwnerUrl(ownerUrl) {
  let u;
  try {
    u = new URL(ownerUrl);
  } catch {
    throw new TestTargetError('MISSING_CONFIG', 'seedRemediationFixtures cần ownerUrl postgres hợp lệ');
  }
  return {
    host: u.hostname,
    port: u.port,
    user: decodeURIComponent(u.username),
    database: decodeURIComponent(u.pathname.replace(/^\//, '')),
  };
}

// Gieo fixture kiểm thử lên MỘT scratch DB đã migrate:
//   - project marker TEST-NONCE-<nonce> (tenant hbg) + membership pm/site,
//   - project trống TEST-EMPTY-<nonce>,
//   - tenant thứ hai t2-<nonce> + admin + project riêng (cô lập tenant).
// Trả về các mã để attestation HTTP↔SQL đối chiếu.
export async function seedRemediationFixtures({ ownerUrl, nonce }) {
  if (!/^[a-z0-9]{8,64}$/.test(String(nonce || ''))) {
    throw new TestTargetError('MISSING_CONFIG', 'seedRemediationFixtures cần nonce [a-z0-9]{8,64}');
  }
  const t = parseOwnerUrl(ownerUrl);
  if (!LOOPBACK.has(t.host)) {
    throw new TestTargetError('REMOTE_HOST', `fixture từ chối host ${t.host} (chỉ loopback)`);
  }
  if (DEV_PORTS.has(t.port)) {
    throw new TestTargetError('FORBIDDEN_DB', `fixture từ chối cổng dev ${t.port} (chỉ cluster scratch riêng)`);
  }
  const m = /^pmo_(guided_)?test_([a-z0-9]+)$/.exec(t.database);
  if (!m || m[2] !== nonce) {
    throw new TestTargetError('MISMATCH', `fixture database ${t.database} không khớp nonce ${nonce}`);
  }

  const pool = new pg.Pool({ connectionString: ownerUrl });
  try {
    const hbg = (await pool.query("SELECT id FROM tenants WHERE code = 'hbg'")).rows[0];
    if (!hbg) throw new TestTargetError('MISSING_CONFIG', 'thiếu tenant hbg — init.js chưa chạy trên scratch?');
    const tenant1 = hbg.id;

    const markerCode = `TEST-NONCE-${nonce}`;
    const emptyCode = `TEST-EMPTY-${nonce}`;
    await pool.query(
      'INSERT INTO projects (tenant_id, code, name_vi, name_en) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
      [tenant1, markerCode, `Kiểm thử ${nonce}`, `Scratch ${nonce}`],
    );
    await pool.query(
      'INSERT INTO projects (tenant_id, code, name_vi, name_en) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
      [tenant1, emptyCode, `Trống ${nonce}`, `Empty ${nonce}`],
    );
    const marker = (await pool.query('SELECT id FROM projects WHERE tenant_id = $1 AND code = $2', [tenant1, markerCode])).rows[0];
    // Bốn vai rõ: admin + ceo (role pmo, is_ceo) thấy mọi dự án; pm/site cần membership.
    for (const email of ['pm@hbg.com', 'site@hbg.com']) {
      const u = (await pool.query('SELECT id FROM users WHERE tenant_id = $1 AND email = $2', [tenant1, email])).rows[0];
      if (u) await pool.query('INSERT INTO project_members (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [marker.id, u.id]);
    }

    const tenant2Code = `t2-${nonce}`;
    await pool.query('INSERT INTO tenants (code, name) VALUES ($1, $2) ON CONFLICT DO NOTHING', [tenant2Code, `Scratch two ${nonce}`]);
    const tenant2 = (await pool.query('SELECT id FROM tenants WHERE code = $1', [tenant2Code])).rows[0].id;
    const admin2Email = `admin2-${nonce}@test.local`;
    const exists2 = (await pool.query('SELECT id FROM users WHERE tenant_id = $1 AND email = $2', [tenant2, admin2Email])).rows[0];
    if (!exists2) {
      const hash = await bcrypt.hash('admin123', 10);
      await pool.query(
        "INSERT INTO users (tenant_id, email, name, role, password_hash) VALUES ($1, $2, $3, 'admin', $4)",
        [tenant2, admin2Email, 'Scratch Admin Two', hash],
      );
    }
    const marker2Code = `TEST2-NONCE-${nonce}`;
    await pool.query(
      'INSERT INTO projects (tenant_id, code, name_vi, name_en) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
      [tenant2, marker2Code, `Tenant hai ${nonce}`, `Tenant two ${nonce}`],
    );

    return { markerCode, emptyCode, tenant1, tenant2, tenant2Code, marker2Code };
  } finally {
    await pool.end();
  }
}
