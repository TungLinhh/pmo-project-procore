import '../tools/require-test-target.mjs';
// p4-docker-verify.mjs — Verify PMO Docker container end-to-end
// Tests: health, login, projects, shop, material, payment, OTD, audit, upload, notifications
// Run: node tests/e2e/p4-docker-verify.mjs
// Requires: backend running on localhost:3000, PG on 127.0.0.1:5433

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { legacyFixture } from './support/legacy-fixture.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { s, projectId } = await legacyFixture({ port: 3679 });
const BASE = s.base;
// Make the numeric OTD assertion independent of the day this test runs.
await s.db.query(`UPDATE construction_schedule_items
  SET plan_end_date=(date_trunc('month',CURRENT_DATE)-interval '1 month'+interval '14 days')::date,
      actual_end_date=(date_trunc('month',CURRENT_DATE)-interval '1 month'+interval '14 days')::date
  WHERE id=(SELECT min(id) FROM construction_schedule_items WHERE project_id=$1)`, [projectId]);
const PSQL = process.env.PSQL_BIN || process.env.PSQL || 'psql';
const PG = {
  host: s.env.PGHOST,
  port: Number(s.env.PGPORT),
  user: s.env.PGUSER,
  pass: s.env.PGPASSWORD,
  db: s.env.PGDATABASE,
};

let pass = 0, fail = 0;
function ok(label, cond) {
  if (cond) { pass++; console.log(`  ✓ ${label}`); }
  else { fail++; console.log(`  ✗ ${label}`); }
}

function curl(path, opts = {}) {
  const args = ['-s', '--max-time', '5', `${BASE}${path}`];
  if (opts.method) args.push('-X', opts.method);
  if (opts.body) {
    args.push('-H', 'Content-Type: application/json');
    args.push('-d', JSON.stringify(opts.body));
  }
  if (opts.headers) for (const [k, v] of Object.entries(opts.headers)) args.push('-H', `${k}: ${v}`);
  try {
    const out = execFileSync('curl', args, { encoding: 'utf8', timeout: 10000, maxBuffer: 10 * 1024 * 1024 });
    return JSON.parse(out);
  } catch (e) {
    return { __error: true, message: e.message, stderr: e.stderr?.toString() };
  }
}

function pg(query) {
  try {
    const out = execFileSync(PSQL, [
      '-h', PG.host, '-p', String(PG.port), '-U', PG.user, '-d', PG.db,
      '-tA', '-c', query,
    ], { encoding: 'utf8', timeout: 10000, env: { ...process.env, PGPASSWORD: PG.pass } });
    return out.trim();
  } catch (e) {
    return `__error: ${e.message}`;
  }
}

// ===== Test 1: Health =====
try {
console.log('\n=== 1. Health ===');
const health = curl('/api/health');
ok('health returns 200', health.status === 'ok');
ok('health has timestamp', !!health.timestamp);

// ===== Test 2: Login =====
console.log('\n=== 2. Login ===');
const login = curl('/api/auth/login', {
  method: 'POST',
  body: { email: 'admin@hbg.com', password: 'admin123' },
});
ok('login returns token', !!login.token);
ok('login returns user', !!login.user);
const token = login.token;

// ===== Test 3: Projects (include_closed=1 to see TEST-PROJECT which is CLOSED) =====
console.log('\n=== 3. Projects ===');
const projects = curl('/api/projects?include_closed=1', {
  headers: { Authorization: `Bearer ${token}` },
});
ok('projects returns array', Array.isArray(projects));
ok('projects has TEST-PROJECT', projects.some(p => p.code === 'TEST-PROJECT'));
const bte = projects.find(p => p.code === 'TEST-PROJECT');
ok('BTE project has id', !!bte?.id);

// ===== Test 4: Shop Drawings (submittals v2) =====
console.log('\n=== 4. Shop Drawings ===');
const createdSubmittal = curl(`/api/projects/${bte.id}/submittals`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}` },
  body: { code: `DOCKER-SUB-${process.pid}`, type: 'SHOP_DRAWING', title_vi: 'Docker verify submittal' },
});
ok('submittal created', Number.isSafeInteger(createdSubmittal.id));
const shops = curl(`/api/projects/${bte.id}/submittals`, {
  headers: { Authorization: `Bearer ${token}` },
});
ok('submittals returns array', Array.isArray(shops));
ok('submittals has data', shops.length > 0);

// ===== Test 5: Material Submittals (procurement v2) =====
console.log('\n=== 5. Material Submittals ===');
const mats = curl(`/api/projects/${bte.id}/procurement/material-requests`, {
  headers: { Authorization: `Bearer ${token}` },
});
ok('material requests returns array', Array.isArray(mats));

// ===== Test 6: Payment =====
console.log('\n=== 6. Payment ===');
const payReqs = curl(`/api/projects/${bte.id}/payment-requests`, {
  headers: { Authorization: `Bearer ${token}` },
});
ok('payment requests returns array', Array.isArray(payReqs));

// ===== Test 7: OTD =====
console.log('\n=== 7. OTD ===');
const otd = curl(`/api/projects/${bte.id}/otd`, {
  headers: { Authorization: `Bearer ${token}` },
});
ok('OTD returns otd_pct', typeof otd.otd_pct === 'number');
ok('OTD has by_zone', Array.isArray(otd.by_zone));
ok('OTD has trend', Array.isArray(otd.trend));

// ===== Test 8: Audit Log =====
console.log('\n=== 8. Audit Log ===');
const auditFixture = curl('/api/issues', {method:'POST',headers:{Authorization:`Bearer ${token}`},body:{project_id:bte.id,title:`DOCKER-AUDIT-${process.pid}`,body:'Synthetic audit verification'}});
ok('audited fixture created', Number.isSafeInteger(auditFixture.id));
const audit = curl('/api/audit', {
  headers: { Authorization: `Bearer ${token}` },
});
ok('audit returns array', Array.isArray(audit));
ok('audit includes the fixture transaction', audit.some(row=>row.resource_type==='issue' && Number(row.resource_id)===auditFixture.id));

// ===== Test 9: Notifications =====
console.log('\n=== 9. Notifications ===');
const notifs = curl('/api/notifications', {
  headers: { Authorization: `Bearer ${token}` },
});
ok('notifications returns array', Array.isArray(notifs));

// ===== Test 10: Dashboard =====
console.log('\n=== 10. Dashboard ===');
const dash = curl('/api/dashboard', {
  headers: { Authorization: `Bearer ${token}` },
});
ok('dashboard returns projects_active', typeof dash.projects_active === 'number' || typeof dash.projects_active === 'string');
ok('dashboard has issues_open', typeof dash.issues_open === 'number' || typeof dash.issues_open === 'string');

// ===== Test 11: DB Direct =====
console.log('\n=== 11. DB Direct ===');
const projCount = pg('SELECT COUNT(*) FROM projects');
ok('DB has projects', projCount !== '__error' && parseInt(projCount) > 0);
const userCount = pg("SELECT COUNT(*) FROM users WHERE email LIKE '%@hbg.com'");
ok('DB has seeded users', userCount !== '__error' && parseInt(userCount) >= 7);
const shopCount = pg('SELECT COUNT(*) FROM submittals');
ok('DB has submittals', shopCount !== '__error' && parseInt(shopCount) > 0);

// ===== Test 12: Frontend =====
console.log('\n=== 12. Frontend ===');
const frontendExists = existsSync(join(s.env.FRONTEND_DIST_DIR || join(ROOT, 'frontend', 'dist'), 'index.html'));
ok('frontend dist exists', frontendExists);

// ===== Test 13: lệnh HEALTHCHECK của Dockerfile chạy thật =====
//
// Vì sao: `p2-01-docker-build` chỉ đọc **chuỗi** `HEALTHCHECK … CMD node -e` trong
// Dockerfile. Một lệnh sai cú pháp, sai URL, hay gọi nhị phân không có trong image vẫn xanh.
// Ở đây server đang sống nên chạy **đúng lệnh đó** và kiểm cả hai chiều: cổng mở ⇒ exit 0,
// cổng đóng ⇒ exit khác 0. Lệnh `wget`/`curl` sẽ hỏng ở container (image không cài) — đó là
// lý do Dockerfile ghi "node is always present".
console.log('\n=== 13. Dockerfile HEALTHCHECK (thực thi thật) ===');
const dockerfile = readFileSync(join(ROOT, 'Dockerfile'), 'utf8');
const hc = dockerfile.match(/HEALTHCHECK[\s\S]*?CMD\s+(.+)/);
ok('Dockerfile có HEALTHCHECK với CMD', !!hc);
if (hc) {
  const cmd = hc[1].replace(/\\\s*$/, '').trim();
  // Không gọi được `wget`/`curl`: image `node:22-slim` cố ý không cài, nên lệnh đó sẽ hỏng
  // trong container dù chạy được trên máy dev.
  ok('HEALTHCHECK không dùng wget/curl (image không cài)', !/^\s*(wget|curl)\b/.test(cmd));
  let code = null;
  try { execFileSync('sh', ['-c', cmd], { env:{...process.env,PORT:new URL(BASE).port}, stdio: 'pipe', timeout: 15000 }); code = 0; }
  catch (e) { code = e.status ?? 1; }
  ok(`HEALTHCHECK trả 0 khi server khoẻ (exit ${code})`, code === 0);
  // Cổng đóng: cùng lệnh đó phải báo bệnh, nếu không thì healthcheck là vô nghĩa.
  let downCode = null;
  try { execFileSync('sh', ['-c', cmd], { env:{...process.env,PORT:'9'}, stdio: 'pipe', timeout: 15000 }); downCode = 0; }
  catch (e) { downCode = e.status ?? 1; }
  ok(`HEALTHCHECK báo bệnh khi server chết (exit ${downCode})`, downCode !== 0);
}

// ===== Summary =====
console.log('\n========================================');
console.log(`  Results: ${pass} passed, ${fail} failed`);
console.log('========================================');
} finally { await s.close(); }
process.exitCode = fail > 0 ? 1 : 0;
