// T43 — Calendar/norm settings. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T43 -- node tests/e2e/remediation-T43.mjs
import assert from 'node:assert/strict';
import pg from 'pg';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let pass = 0, fail = 0;
const check = async (name, fn) => {
  try {
    await fn();
    pass++;
    console.log(`PASS — ${name}`);
  } catch (e) {
    fail++;
    console.log(`FAIL — ${name}: ${String(e.message).split('\n')[0]}`);
  }
};
const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const BASE = process.env.BASE_URL;
const hc = readFileSync(join(ROOT, 'frontend/src/governance/HealthConfig.jsx'), 'utf8');
const hol = readFileSync(join(ROOT, 'frontend/src/components/HolidaysPanel.jsx'), 'utf8');
const norms = readFileSync(join(ROOT, 'frontend/src/components/ManualNorms.jsx'), 'utf8');

check('validation/toast song ngữ tại chỗ; date-only không TZ', () => {
  assert.ok(hc.includes('getLang()'), 'HealthConfig thiếu song ngữ');
  assert.ok(!/toast\.(error|success)\(`[^`]*[à-ỹ]/g.test(hc.replace(/getLang\(\) === 'vi' \? `[^`]*` : `[^`]*`/g, '')), 'còn toast cứng tiếng Việt');
  assert.ok(hol.includes('getLang()'), 'HolidaysPanel thiếu song ngữ');
  assert.ok(hol.includes('.slice(0, 10)'), 'hiển thị phải date-only');
  assert.ok(norms.includes('formatApiNumber'), 'norm phải format locale');
  assert.ok(norms.includes("t('mp.unavailable')"), 'null phải nhãn lý do');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${process.env.TEST_NONCE}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const admin = await login('admin@hbg.com');
const pm = await login('pm@hbg.com');
const H = (t) => ({ Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' });

await check('holiday 2026-10-10 round-trip exact, không TZ shift', async () => {
  const c = await fetch(`${BASE}/api/holidays`, { method: 'POST', headers: H(admin), body: JSON.stringify({ holiday_date: '2026-10-10', name: 'T43 probe' }) });
  assert.equal(c.status, 201, `POST holiday: got ${c.status} ${(await c.text()).slice(0, 120)}`);
  const created = await c.json().catch(() => ({}));
  const list = await (await fetch(`${BASE}/api/holidays`, { headers: H(admin) })).json();
  const mine = list.find((h) => h.holiday_date === '2026-10-10' && h.name === 'T43 probe');
  assert.ok(mine, `GET phải trả exact 2026-10-10, got ${JSON.stringify(list.filter((h) => h.name === 'T43 probe')).slice(0, 120)}`);
  assert.ok(!JSON.stringify(created).includes('T00:00:00'), 'POST không được trả ISO datetime');
  await fetch(`${BASE}/api/holidays/${mine.id}`, { method: 'DELETE', headers: H(admin) });
});

await check('threshold sai từ chối 4xx + lý do, đúng persist + audit', async () => {
  const bad = await fetch(`${BASE}/api/projects/${pid}/health-thresholds`, {
    method: 'PUT', headers: H(admin),
    body: JSON.stringify({ scope: 'project', thresholds: [{ metric: 'overdue_items', yellow_at: 5, red_at: 3 }] }),
  });
  // Suite hiện hành chốt 400 cho ngưỡng sai (ghi questions) — miễn từ chối + lý do.
  assert.equal(bad.status, 400, `ngưỡng đảo phải 400, got ${bad.status}`);
  assert.ok((await bad.json()).error, 'thiếu lý do');
  const good = await fetch(`${BASE}/api/projects/${pid}/health-thresholds`, {
    method: 'PUT', headers: H(admin),
    body: JSON.stringify({ scope: 'project', thresholds: [{ metric: 'overdue_items', yellow_at: 3, red_at: 5 }] }),
  });
  assert.equal(good.status, 200, `PUT đúng: got ${good.status}`);
  const row = (await owner.query('SELECT yellow_at, red_at FROM health_thresholds WHERE project_id = $1 AND metric = $2', [pid, 'overdue_items'])).rows[0];
  assert.equal(Number(row.yellow_at), 3);
  assert.equal(Number(row.red_at), 5);
  const audit = Number((await owner.query("SELECT count(*)::int n FROM audit_log WHERE resource_type = 'health_threshold' AND resource_id = $1", [pid])).rows[0].n);
  assert.ok(audit >= 1, 'thiếu audit ngưỡng');
});

await check('norm 1.5 persist + version; tạo norm không sinh approval', async () => {
  const adminId = (await owner.query("SELECT id FROM users WHERE tenant_id = $1 AND email = 'admin@hbg.com'", [tenant1])).rows[0].id;
  const before = Number((await owner.query('SELECT count(*)::int n FROM planner_resource_inputs WHERE project_id = $1', [pid])).rows[0].n);
  const c = await fetch(`${BASE}/api/projects/${pid}/manual-norms`, {
    method: 'POST', headers: H(admin),
    body: JSON.stringify({ trade: 'T43', unit: 'm3', output_per_worker_day: 1.5, source_tag: 'USER_ENTERED', confidence: 'Low', owner_id: adminId }),
  });
  assert.equal(c.status, 201, `tạo norm: got ${c.status} ${(await c.text()).slice(0, 120)}`);
  const row = (await owner.query("SELECT output_per_worker_day, version FROM manual_productivity_norms WHERE project_id = $1 AND trade = 'T43' ORDER BY id DESC LIMIT 1", [pid])).rows[0];
  assert.equal(Number(row.output_per_worker_day), 1.5, 'phải persist 1.5');
  assert.ok(Number(row.version) >= 1, 'thiếu version explicit');
  const after = Number((await owner.query('SELECT count(*)::int n FROM planner_resource_inputs WHERE project_id = $1', [pid])).rows[0].n);
  assert.equal(after, before, 'tạo norm không được tự sinh approval/resource');
  const list = await (await fetch(`${BASE}/api/projects/${pid}/manual-norms`, { headers: H(admin) })).json();
  assert.ok((Array.isArray(list) ? list : []).some((r) => r.trade === 'T43' && Number(r.output_per_worker_day) === 1.5), 'list phải có norm 1.5');
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't43-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel settings VI/EN (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
