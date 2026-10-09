// T15 — đổi hạn toast là draft. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T15 -- node tests/e2e/remediation-T15.mjs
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
const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const src = readFileSync(`${ROOT}/frontend/src/components/CompressPanel.jsx`, 'utf8');

await check('toast không bao giờ nói đã đổi official', () => {
  assert.ok(!src.includes('Đã đổi deadline'), 'còn toast đã đổi deadline');
  assert.ok(src.includes('deadline_proposed'), 'thiếu toast đề xuất đổi hạn');
});
await check('i18n nói rõ official chưa đổi (VI/EN)', () => {
  const vi = readFileSync(`${ROOT}/frontend/src/i18n/vi.js`, 'utf8');
  const en = readFileSync(`${ROOT}/frontend/src/i18n/en.js`, 'utf8');
  assert.ok(/chưa đổi/i.test(vi), 'VI thiếu ngày chính thức chưa đổi');
  assert.ok(/unchanged until approval/i.test(en), 'EN thiếu unchanged until approval');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const zone = (await owner.query('INSERT INTO zones (project_id, code, name_en) VALUES ($1,$2,$3) RETURNING id', [pid, `T15-${nonce.slice(0, 6)}`, 'T15 zone'])).rows[0].id;
await owner.query(
  `INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, plan_start_date, plan_end_date, plan_duration_days, progress_pct, status)
   VALUES ($1,$2,'T15','I',1,0,1,'T15 A', $3, $4, 20, 0.2, 'IN_PROGRESS'), ($1,$2,'T15','I',1,0,2,'T15 B', $4, $5, 20, 0.1, 'IN_PROGRESS')`,
  [pid, zone, day(-30), day(30), day(50)],
);
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const admin = await login('admin@hbg.com');
const ceo = await login('ceo@hbg.com');
const sqlEnd = async () => (await owner.query('SELECT end_date::text d FROM projects WHERE id = $1', [pid])).rows[0].d;
const oldEnd = await sqlEnd();
const target = day(60);
let scenarioId = null;

await check('PATCH dates preapprove: official không đổi, target tách riêng', async () => {
  const r = await fetch(`${BASE}/api/projects/${pid}`, {
    method: 'PATCH', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ end_date: target }),
  });
  assert.equal(r.status, 200, `PATCH: got ${r.status}`);
  const body = await r.json();
  assert.equal(body.end_date, oldEnd, `official phải giữ ${oldEnd}, got ${body.end_date}`);
  assert.ok(body.replan && !body.replan.skipped && body.replan.scenario?.id, `phải có replan scenario, got ${JSON.stringify(body.replan).slice(0, 200)}`);
  assert.equal(await sqlEnd(), oldEnd, 'SQL official phải giữ');
  scenarioId = body.replan.scenario.id;
});
await check('CEO approve đổi đúng ngày + audit/history; stale 409 giữ', async () => {
  assert.ok(scenarioId, 'thiếu scenario từ PATCH');
  const audit0 = Number((await owner.query("SELECT count(*)::int n FROM audit_log WHERE resource_type = 'schedule_scenario' AND resource_id = $1", [scenarioId])).rows[0].n);
  const hist0 = Number((await owner.query('SELECT count(*)::int n FROM project_history_events WHERE project_id = $1', [pid])).rows[0].n);
  const r = await fetch(`${BASE}/api/schedule-scenarios/${scenarioId}/apply`, {
    method: 'POST', headers: { Authorization: `Bearer ${ceo}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'T15 ceo duyet deadline' }),
  });
  assert.equal(r.status, 200, `approve: got ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const sql = (await owner.query('SELECT end_date::text d FROM projects WHERE id = $1', [pid])).rows[0].d;
  assert.equal(sql, target, `official phải thành ${target}, got ${sql}`);
  const audit1 = Number((await owner.query("SELECT count(*)::int n FROM audit_log WHERE resource_type = 'schedule_scenario' AND resource_id = $1", [scenarioId])).rows[0].n);
  const hist1 = Number((await owner.query('SELECT count(*)::int n FROM project_history_events WHERE project_id = $1', [pid])).rows[0].n);
  assert.ok(audit1 > audit0, 'thiếu audit apply');
  assert.ok(hist1 > hist0, 'thiếu history apply');
  const again = await fetch(`${BASE}/api/schedule-scenarios/${scenarioId}/apply`, {
    method: 'POST', headers: { Authorization: `Bearer ${ceo}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'T15 double' }),
  });
  assert.equal(again.status, 409, `double-apply phải 409, got ${again.status}`);
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't15-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — toast pixel VI/EN (cần --ui serve build mới)');

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
