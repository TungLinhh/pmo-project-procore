import '../tools/require-test-target.mjs';
import { databaseEnv } from '../tools/database-env.mjs';
// Fresh-database verification: init.js on a genuinely empty DB.
// Covers: 9999-before-9998 ordering (directives FK → issues), setval keeping
// id 1 for the seeded tenant, bootstrap leaves no business rows,
// second init.js run idempotent.
// Run: PGHOST/PGPORT/PGUSER/PGPASSWORD env (defaults local dev) —
//   node tests/e2e/freshdb-init.mjs
import { waitForServerOrDump } from './lib.mjs';
import { execSync, spawn } from 'node:child_process';
import { userInfo } from 'node:os';

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); if (!cond) failures++; };
const PG = {
  host: process.env.PGHOST || '127.0.0.1',
  port: process.env.PGPORT || '5433',
  user: process.env.PGUSER || 'pmo_user',
  password: process.env.PGPASSWORD || 'pmo_dev_pwd',
};
const DBNAME = 'pmo_freshtest';
const FRESH_URL = `postgresql://${PG.user}:${PG.password}@${PG.host}:${PG.port}/${DBNAME}`;
const PSQL = `PGPASSWORD=${PG.password} psql -h ${PG.host} -p ${PG.port} -U ${PG.user}`;
const psqlDb = (db, sql) => execSync(`${PSQL} -d ${db} -t -A -c "${sql.replace(/"/g, '\\"')}"`, { encoding: 'utf8' }).trim();
// DB create/drop needs a superuser: local socket peer auth as the OS user.
// App traffic always uses pmo_user over TCP (same as CI/prod wiring).
const SUPERUSER = process.env.PGUSER_ADMIN || process.env.PG_SUPERUSER || process.env.USER || userInfo().username;
const SUPERHOST = process.env.PGHOST_ADMIN || process.env.PG_SUPERHOST || PG.host;
const SUPERPSQL = `${process.env.PSQL_BIN || 'psql'} -h ${SUPERHOST} -p ${PG.port} -U ${SUPERUSER}`;
const superpsql = (sql) => execSync(`${SUPERPSQL} -d postgres -c "${sql}"`, { encoding: 'utf8' });

// 0. genuinely empty database (superuser creates it, pmo_user owns it)
superpsql(`DROP DATABASE IF EXISTS ${DBNAME};`);
superpsql(`CREATE DATABASE ${DBNAME} OWNER ${PG.user};`);
ok(psqlDb(DBNAME, 'SELECT count(*) FROM information_schema.tables WHERE table_schema = \'public\';') === '0', 'fresh DB starts with zero tables');

// 1. first init.js run must exit 0 (9998 FK needs 9999 applied first)
try {
  execSync('node backend/src/db/init.js', { encoding: 'utf8', env: { ...databaseEnv(DBNAME) }, timeout: 120000 });
  ok(true, 'init.js run #1 exit 0 on empty DB');
} catch (e) {
  ok(false, `init.js run #1 exit 0: ${(e.stdout || '') + (e.stderr || '') + e.message}`.slice(0, 400));
}

// 2. seeded tenant is id 1 (setval must not skip it); only tenant + admin exist
if (!failures) {
  ok(psqlDb(DBNAME, "SELECT id FROM tenants WHERE code = 'hbg';") === '1', 'seeded tenant has id = 1');
  ok(psqlDb(DBNAME, "SELECT count(*) FROM users WHERE email = 'admin@hbg.com';") === '1', 'admin user seeded');
  ok(psqlDb(DBNAME, 'SELECT count(*) FROM projects;') === '0', 'bootstrap seeds no project');
  ok(psqlDb(DBNAME, 'SELECT count(*) FROM zones;') === '0', 'bootstrap seeds no zone');
  ok(psqlDb(DBNAME, 'SELECT count(*) FROM issues;') === '0', 'issues table exists (empty)');
  ok(psqlDb(DBNAME, 'SELECT count(*) FROM ai_provider_configs;') === '0', 'bootstrap seeds no AI route');
}

// Cấp quyền cho **app role** trên database sạt — grant gắn theo database, nên role có
// quyền trên DB dev chưa chắc có trên DB vừa tạo. Không cấp thì request pool trả
// `500 permission denied for table …` (đo 2026-09-28: `GET /api/dashboard` trả 500 trên
// DB sạch, trong khi gate chạy trên DB dev nên không thấy). Nhân vật chạy lệnh này là
// **admin** — đúng vai trò chạy lệnh cấp quyền ngoài đời.
{
  const appUser = process.env.APP_DB_USER || 'pmo_app';
  superpsql(`GRANT CONNECT ON DATABASE ${DBNAME} TO ${appUser};`);
  const grant = [
    `GRANT USAGE ON SCHEMA public TO ${appUser};`,
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${appUser};`,
    `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${appUser};`,
  ].join(' ');
  execSync(`psql -h ${PG.host} -p ${PG.port} -U ${PG.user} -d ${DBNAME} -c "${grant}"`, { encoding: 'utf8' });
  ok(true, `app role ${appUser} được cấp quyền trên ${DBNAME}`);
}

// 3. boot backend on the fresh DB, verify the empty product answers correctly
const srv = spawn('node', ['backend/src/index.js'], { env: { ...databaseEnv(DBNAME), PORT: '3220' }, stdio: ['ignore', 'pipe', 'pipe'] });
await waitForServerOrDump('http://localhost:3220', srv);
try {
  const BASE = 'http://localhost:3220';
  const login = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }) });
  ok(login.status === 200, `login works on fresh DB (got ${login.status})`);
  const { token } = await login.json();
  const H = { Authorization: `Bearer ${token}` };
  const projects = await fetch(BASE + '/api/projects', { headers: H }).then(r => r.json());
  ok(Array.isArray(projects) && projects.length === 0, `GET /api/projects is empty on a clean install (got ${projects.length})`);
  const dash = await fetch(BASE + '/api/dashboard', { headers: H }).then(r => r.json());
  ok(dash && Number(dash.projects_active) === 0, `GET /api/dashboard shows 0 active projects (got ${dash?.projects_active})`);

  // 4. sequences still healthy: new insert gets next id without collisions
  const created = await fetch(BASE + '/api/projects', { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: `FRESH-${Date.now()}` }) }).then(r => r.json());
  ok(created.id >= 1, `post-init insert gets a fresh id (got ${created.id})`);
  await fetch(BASE + `/api/projects/${created.id}/zones`, { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: 'Z1' }) });
} finally {
  srv.kill('SIGTERM');
  await new Promise(r => setTimeout(r, 1000));
}

// 5. second init.js run: idempotent, tenant still 1, sequences not reset
try {
  execSync('node backend/src/db/init.js', { encoding: 'utf8', env: { ...databaseEnv(DBNAME) }, timeout: 120000 });
  ok(true, 'init.js run #2 exit 0 (idempotent)');
} catch (e) {
  ok(false, `init.js run #2 exit 0: ${e.message}`.slice(0, 200));
}
ok(psqlDb(DBNAME, "SELECT id FROM tenants WHERE code = 'hbg';") === '1', 'tenant still id = 1 after re-init');

// cleanup: drop the scratch database (dev DB untouched)
superpsql(`DROP DATABASE IF EXISTS ${DBNAME};`);
ok(true, 'scratch database dropped');

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
