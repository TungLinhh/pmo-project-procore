// Lưới an toàn cho quyền hiện tại của 20 route nhạy cảm (nhóm E).
//
// Bài này KHÔNG đổi hành vi quyền. Nó gọi từng route bằng 9 danh tính (8 vai trò
// + một user không thuộc dự án) rồi so mã HTTP + `code` với bảng kỳ vọng đã ĐO
// từ hệ thống thật (`fixtures/permission-baseline.json`). Khi chủ dự án chọn
// hướng A/B/C và ai đó nới quyền, cặp (route × vai trò) tương ứng sẽ đỏ.
//
// Chế độ đo lại (ghi đè bảng kỳ vọng):
//   PERMISSION_BASELINE_MEASURE=1 node tests/e2e/permission-matrix-baseline.mjs
// Chạy dưới harness (DB scratch riêng):
//   node scripts/with-test-db.mjs --task T7 -- node tests/e2e/permission-matrix-baseline.mjs
//
// Payload được chọn để phần lớn route dừng ở 4xx hợp lệ (thiếu/sai body) thay vì
// ghi dữ liệu thật. Route không có nhánh 4xx sớm (backfill, jobs, backup) được
// gọi thật trên DB scratch; mọi thứ nằm trong DB scratch sẽ bị drop.
import '../tools/require-test-target.mjs';
import { readFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import pg from 'pg';
import { scratch } from './support/scratch.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const FIXTURE = join(HERE, 'fixtures', 'permission-baseline.json');
const PORT = 3587;
const MEASURE = process.env.PERMISSION_BASELINE_MEASURE === '1';

const ROLES = ['admin', 'ceo', 'pm', 'pmo', 'site', 'technical', 'procurement', 'accounting', 'outsider'];
const EMAIL = {
  admin: 'admin@hbg.com',
  ceo: 'ceo@hbg.com',
  pm: 'pm@hbg.com',
  pmo: 'pmo@hbg.com',
  site: 'site@hbg.com',
  technical: 'technical@hbg.com',
  procurement: 'procurement@hbg.com',
  accounting: 'accounting@hbg.com',
  outsider: 'outsider@hbg.com',
};

let s;
let cleaned = false;
let createdDumps = [];

// Dọn ở `exit` để bắt cả trường hợp bài chết giữa chừng: drop DB scratch và xoá
// file backup nếu `finally` chưa kịp chạy.
process.on('exit', () => {
  if (cleaned || !s) return;
  try {
    // stdio 'ignore' có chủ ý: đây là lệnh dọn, lỗi được catch và in ngay dưới.
    execFileSync(process.env.PSQL_BIN || 'psql', ['-d', 'postgres', '-c', `DROP DATABASE IF EXISTS "${s.name}" WITH (FORCE)`], {
      env: { ...process.env, PGDATABASE: 'postgres' }, stdio: 'ignore',
    });
    console.error(`[cleanup] đã drop ${s.name} lúc exit`);
  } catch (e) {
    console.error(`[cleanup] FAIL drop ${s.name}: ${e.message}`);
  }
  for (const f of createdDumps) {
    try { rmSync(f, { force: true }); } catch (e) { console.error(`[cleanup] FAIL xoá ${f}: ${e.message}`); }
  }
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(token, method, path, body) {
  const res = await fetch(`${s.base}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, code: data?.code ?? null };
}

async function login(email) {
  const r = await api(null, 'POST', '/api/auth/login', { email, password: 'admin123' });
  if (r.status !== 200) throw new Error(`login ${email} → ${r.status}`);
  const res = await fetch(`${s.base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'admin123' }),
  });
  return (await res.json()).token;
}

const dumpSnapshot = () => {
  const dir = join(ROOT, 'data', 'backups');
  try { return new Set(readdirSync(dir)); } catch { return new Set(); }
};

// ── 20 route nhạy cảm, đúng danh sách trong docs/PERMISSION_MATRIX_GAP_VI.md §4 ──
// `setup(ctx, role)` trả về dữ liệu cho path/body; chạy TRƯỚC lời gọi cho mọi role
// để mỗi cặp là một lần đo độc lập (không phụ thuộc role gọi trước).
const ROUTES = [
  { id: 'ai-config', source: 'ai.js:81', method: 'PUT', path: '/api/ai/config', body: {} },
  { id: 'ai-test', source: 'ai.js:150', method: 'POST', path: '/api/ai/test', body: { purpose: 'bogus' } },
  { id: 'ai-credential-put', source: 'ai.js:51', method: 'PUT', path: '/api/ai/credential', body: {} },
  { id: 'ai-credential-delete', source: 'ai.js:61', method: 'DELETE', path: '/api/ai/credential', body: {} },
  { id: 'ai-backfill', source: 'ai-assistant.js:298', method: 'POST', path: '/api/ai/backfill', body: {} },
  { id: 'erp-profiles-create', source: 'erp.js:30', method: 'POST', path: '/api/erp/profiles', body: { connector: 'bogus' } },
  {
    id: 'erp-webhooks-test', source: 'erp.js:71', method: 'POST', path: '/api/erp/webhooks/test',
    body: (ctx) => ({ profile_id: ctx.ids.sftpProfileId }), // profile không phải webhook → 422
  },
  {
    id: 'erp-profiles-delete', source: 'erp.js:85', method: 'DELETE',
    setup: async (ctx, role) => ({ id: await createProfile(ctx, `DEL-${role}-${ctx.seq++}`, 'sftp') }),
    path: (_ctx, setup) => `/api/erp/profiles/${setup.id}`,
    body: {},
  },
  { id: 'admin-sso-put', source: 'admin.js:134', method: 'PUT', path: '/api/admin/sso', body: {} },
  { id: 'admin-sso-test', source: 'admin.js:189', method: 'POST', path: '/api/admin/sso/test', body: {} },
  { id: 'admin-sso-delete', source: 'admin.js:172', method: 'DELETE', path: '/api/admin/sso', body: {} },
  {
    id: 'admin-users-patch', source: 'admin.js:24', method: 'PATCH',
    path: (ctx) => `/api/admin/users/${ctx.ids.victimId}`, body: { department_id: null },
  },
  {
    id: 'admin-users-reset', source: 'admin.js:58', method: 'POST',
    path: (ctx) => `/api/admin/users/${ctx.ids.victimId}/reset-password`, body: {},
  },
  { id: 'admin-backups-run', source: 'admin.js:99', method: 'POST', path: '/api/admin/backups/run', body: {} },
  {
    id: 'admin-dsr-resolve', source: 'admin.js:228', method: 'POST',
    setup: async (ctx) => {
      const r = await s.db.query(
        "INSERT INTO pdpl_requests (tenant_id, user_id, type, detail) VALUES ($1,$2,'ACCESS','baseline') RETURNING id",
        [ctx.ids.tenantId, ctx.ids.victimId],
      );
      return { id: r.rows[0].id };
    },
    path: (_ctx, setup) => `/api/admin/dsr/${setup.id}/resolve`,
    body: { decision: 'REJECTED' },
  },
  { id: 'jobs-escalate-tvgs', source: 'jobs.js:164', method: 'POST', path: '/api/jobs/escalate-tvgs', body: {} },
  { id: 'jobs-overdue-digest', source: 'jobs.js:231', method: 'POST', path: '/api/jobs/overdue-digest', body: {} },
  { id: 'jobs-retention-run', source: 'jobs.js:290', method: 'POST', path: '/api/jobs/retention/run', body: {} },
  { id: 'jobs-ai-sla-watch', source: 'jobs.js:297', method: 'POST', path: '/api/jobs/ai-sla-watch', body: {} },
  {
    id: 'jobs-erp-push', source: 'jobs.js:309', method: 'POST', path: '/api/jobs/erp-push',
    // admin là thành viên dự án → 422 (profile webhook); accounting không phải
    // thành viên → 404. Đây là cặp chứng minh quy tắc "sai dự án → 404".
    body: (ctx) => ({ profile_id: ctx.ids.webhookProfileId, project_id: ctx.ids.projectId }),
  },
];

async function createProfile(ctx, name, connector) {
  const body = connector === 'webhook'
    ? { name, connector, config: { url: 'http://127.0.0.1:9/hook' }, secret_env: 'WEBHOOK_BASELINE_SECRET' }
    : { name, connector, sftp_host: '127.0.0.1', sftp_user: 'baseline', remote_path: '/tmp', secret_env: 'SFTP_BASELINE_SECRET' };
  const r = await api(ctx.tokens.admin, 'POST', '/api/erp/profiles', body);
  if (r.status !== 201) throw new Error(`tạo ERP profile ${name}: ${r.status}`);
  const list = await fetch(`${s.base}/api/erp/profiles`, { headers: { Authorization: `Bearer ${ctx.tokens.admin}` } });
  const rows = await list.json();
  const row = rows.find((p) => p.name === name);
  if (!row) throw new Error(`không thấy ERP profile ${name}`);
  return row.id;
}

async function runAll(ctx) {
  const out = {};
  for (const route of ROUTES) {
    out[route.id] = {};
    for (const role of ROLES) {
      const setup = route.setup ? await route.setup(ctx, role) : null;
      const path = typeof route.path === 'function' ? route.path(ctx, setup) : route.path;
      const body = typeof route.body === 'function' ? route.body(ctx, setup) : route.body;
      const r = await api(ctx.tokens[role], route.method, path, body);
      out[route.id][role] = [r.status, r.code];
    }
  }
  return out;
}

function compare(measured, expected) {
  let fail = 0;
  let pass = 0;
  for (const route of ROUTES) {
    for (const role of ROLES) {
      const got = measured[route.id]?.[role];
      const want = expected[route.id]?.[role];
      const ok = Array.isArray(got) && Array.isArray(want) && got[0] === want[0] && got[1] === want[1];
      const label = `${route.method} ${route.path} as ${role}`;
      if (ok) {
        pass++;
        console.log(`PASS — ${label}: ${got[0]}${got[1] ? ` ${got[1]}` : ''}`);
      } else {
        fail++;
        const show = (v) => (Array.isArray(v) ? `${v[0]}${v[1] ? ` ${v[1]}` : ''}` : String(v));
        console.log(`FAIL — ${label}: got ${show(got)}, want ${show(want)}`);
      }
    }
  }
  console.log(`\n${pass} PASS / ${fail} FAIL (${pass + fail} cặp route × vai trò)`);
  return fail;
}

s = await scratch({ fixture: true, port: PORT });
const dumpsBefore = dumpSnapshot();
try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });

  const tenant = (await s.db.query('SELECT id FROM tenants ORDER BY id LIMIT 1')).rows[0];
  const siteUser = (await s.db.query("SELECT id, password_hash FROM users WHERE email='site@hbg.com'")).rows[0];
  // User ngoài dự án: không có project_members. Vai trò `site` để nó bị 403 ở
  // mọi route quản trị, giống site; khác biệt duy nhất là không thuộc dự án nào.
  await s.db.query(
    `INSERT INTO users (tenant_id, email, name, role, is_ceo, password_hash) VALUES ($1,$2,'Outsider (test)','site',false,$3)
     ON CONFLICT DO NOTHING`,
    [tenant.id, EMAIL.outsider, siteUser.password_hash],
  );
  const victim = (await s.db.query(
    `INSERT INTO users (tenant_id, email, name, role, is_ceo, password_hash) VALUES ($1,$2,'Victim (test)','site',false,$3)
     ON CONFLICT DO NOTHING RETURNING id`,
    [tenant.id, 'victim@hbg.com', siteUser.password_hash],
  )).rows[0] || (await s.db.query("SELECT id FROM users WHERE email='victim@hbg.com'")).rows[0];
  const project = (await s.db.query("SELECT id FROM projects WHERE code='TEST-PROJECT'")).rows[0];

  const tokens = {};
  for (const role of ROLES) tokens[role] = await login(EMAIL[role]);

  const ctx = {
    tokens,
    seq: 0,
    ids: { tenantId: tenant.id, victimId: victim.id, projectId: project.id, sftpProfileId: null, webhookProfileId: null },
  };
  ctx.ids.sftpProfileId = await createProfile(ctx, 'BASELINE-SFTP', 'sftp');
  ctx.ids.webhookProfileId = await createProfile(ctx, 'BASELINE-HOOK', 'webhook');

  const measured = await runAll(ctx);

  if (MEASURE) {
    // Chờ vài nhịp để file backup (nếu route chạy nhanh) kịp ghi xong trước khi in.
    await sleep(300);
    console.log('__BASELINE_JSON__');
    console.log(JSON.stringify(measured, null, 2));
    console.log('__END_BASELINE_JSON__');
  } else {
    const expected = JSON.parse(readFileSync(FIXTURE, 'utf8'));
    const fail = compare(measured, expected);
    if (fail) process.exitCode = 1;
  }
} finally {
  // File backup do route `admin/backups/run` ghi ra `data/backups` nằm NGOÀI DB
  // scratch nên phải dọn tay; DB scratch do `s.close()` drop.
  const dumpsAfter = dumpSnapshot();
  createdDumps = [...dumpsAfter].filter((f) => !dumpsBefore.has(f)).map((f) => join(ROOT, 'data', 'backups', f));
  for (const f of createdDumps) rmSync(f, { force: true });
  const uploads = s.env.UPLOADS_DIR;
  await s.close();
  rmSync(uploads, { recursive: true, force: true });
  cleaned = true;

  // Đếm toàn cục sau dọn: DB scratch còn tồn tại? thư mục uploads còn?
  const admin = new pg.Client({
    host: process.env.PGHOST_ADMIN || process.env.PGHOST,
    port: Number(process.env.PGPORT_ADMIN || process.env.PGPORT),
    user: process.env.PGUSER_ADMIN || process.env.PGUSER,
    database: 'postgres',
  });
  await admin.connect();
  const leftDb = Number((await admin.query('SELECT count(*)::int AS n FROM pg_database WHERE datname = $1', [s.name])).rows[0].n);
  await admin.end();
  const leftUploads = existsSync(uploads) ? 1 : 0;
  const leftDumps = createdDumps.filter((f) => existsSync(f)).length;
  const residue = leftDb + leftUploads + leftDumps;
  console.log(`${residue === 0 ? 'PASS' : 'FAIL'} — residue sau dọn: databases=${leftDb} uploads=${leftUploads} backup_files=${leftDumps}`);
  if (residue) process.exitCode = 1;
}
