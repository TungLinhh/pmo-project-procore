// T28 — progress workspace. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T28 -- node tests/e2e/remediation-T28.mjs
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
const nonce = process.env.TEST_NONCE;
const pd = readFileSync(join(ROOT, 'frontend/src/hq/ProgressDetail.jsx'), 'utf8');
const po = readFileSync(join(ROOT, 'frontend/src/hq/ProjectOverview.jsx'), 'utf8');
const cp = readFileSync(join(ROOT, 'frontend/src/components/CompressPanel.jsx'), 'utf8');

check('healthOf canonical: date-only + DONE + HEALTH const, không raw', () => {
  assert.ok(/const OVERDUE = 'OVERDUE'/.test(pd), 'overdue must use its named local status');
  assert.ok(!/return 'OVERDUE'/.test(pd), 'còn literal OVERDUE thô');
  assert.ok(!/new Date\(item\.plan_end_date\)/.test(pd), 'còn so datetime');
  assert.ok(pd.includes("=== 'DONE'"), 'thiếu loại DONE');
  assert.ok(!/'BEHIND'/.test(pd.split('healthOf')[1].split('openDrill')[0]), 'còn literal BEHIND trong healthOf');
});
check('Overview overdue date-only cục bộ (không đụng utils dùng chung)', () => {
  assert.ok(po.includes('isOverdueDay'), 'thiếu mirror date-only');
  assert.ok(!/[^a-zA-Z]isOverdue\(s\)/.test(po), 'còn dùng isOverdue datetime');
});
check('dependency tên + relation help, focus đúng dòng', () => {
  assert.ok(cp.includes('dep-activity-ids'), 'thiếu datalist tên hạng mục');
  assert.ok(cp.includes('pred_name') && cp.includes('succ_name'), 'bảng link phải tên');
  assert.ok(pd.includes('Math.floor(focusIndex / pageSize) + 1') && pd.includes('useKeyedState(scope, null)'), 'focus phải suy ra trang và reset theo phạm vi');
});

const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const zone = (await owner.query('INSERT INTO zones (project_id, code, name_en) VALUES ($1,$2,$3) RETURNING id', [pid, `T28-${nonce.slice(0, 6)}`, 'T28 zone'])).rows[0].id;
const tag = `T28-${nonce.slice(0, 6).toUpperCase()}`;
// 7 quá hạn (1 scale-100) + 3 tương lai + 2 DONE + 95 thường (focus trang 3).
await owner.query(
  `INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, plan_start_date, plan_end_date, progress_pct, status)
   SELECT $1,$2,'T28','I',1,0,gs,'${tag}-' || gs, $3,
     CASE WHEN gs <= 7 THEN $4::date WHEN gs <= 10 THEN $5::date WHEN gs <= 12 THEN $4::date ELSE $5::date END,
     CASE WHEN gs = 7 THEN 85 WHEN gs <= 12 THEN 0 ELSE 0.1 END,
     CASE WHEN gs > 10 AND gs <= 12 THEN 'DONE' ELSE 'IN_PROGRESS' END
   FROM generate_series(1,107) gs`,
  [pid, zone, day(-30), day(-5), day(30)],
);
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');

await check('overdue = SQL predicate = attention (6 + 1 scale, DONE/tương lai ngoài)', async () => {
  const oracle = Number((await owner.query(
    `SELECT count(*)::int n FROM construction_schedule_items s WHERE s.project_id = $1 AND s.plan_end_date < CURRENT_DATE
     AND CASE WHEN s.progress_pct > 1 THEN s.progress_pct/100 ELSE COALESCE(s.progress_pct, 0) END < 1 AND COALESCE(s.status,'') != 'DONE'`, [pid])).rows[0].n);
  assert.equal(oracle, 7, `oracle phải 7, got ${oracle}`);
  const a = await (await fetch(`${BASE}/api/jobs/attention?project_id=${pid}&group=schedule&limit=100`, { headers: { Authorization: `Bearer ${pm}` } })).json();
  assert.equal(a.groups.find((g) => g.key === 'schedule').count, 7, 'attention phải 7');
});
await check('focus trang 3 mở đúng id (ordinal 103, pageSize 50)', async () => {
  const target = (await owner.query('SELECT id FROM construction_schedule_items WHERE project_id = $1 AND ordinal = 103', [pid])).rows[0];
  assert.ok(target, 'thiếu item ordinal 103');
  const list = await (await fetch(`${BASE}/api/projects/${pid}/construction-schedule?limit=500`, { headers: { Authorization: `Bearer ${pm}` } })).json();
  const rows = Array.isArray(list) ? list : list.rows || [];
  const index = rows.findIndex((r) => r.id === target.id);
  assert.ok(index >= 0, 'focus target phải có trong list');
  assert.equal(Math.floor(index / 50) + 1, 3, `target phải ở trang 3, got index ${index}`);
});
await check('dependency cycle bị từ chối 422 kèm cycle', async () => {
  const a = (await owner.query('SELECT id FROM construction_schedule_items WHERE project_id = $1 AND ordinal = 1', [pid])).rows[0].id;
  const b = (await owner.query('SELECT id FROM construction_schedule_items WHERE project_id = $1 AND ordinal = 2', [pid])).rows[0].id;
  const mk = (p, s) => fetch(`${BASE}/api/projects/${pid}/schedule-links`, {
    method: 'POST', headers: { Authorization: `Bearer ${pm}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ predecessor_id: p, successor_id: s, link_type: 'FS', lag_days: 0 }),
  });
  assert.equal((await mk(a, b)).status, 201, 'link A→B phải 201');
  const cyc = await mk(b, a);
  assert.equal(cyc.status, 422, `cycle phải 422, got ${cyc.status}`);
  assert.ok(JSON.stringify(await cyc.json()).includes('cycle'), 'thiếu thông tin cycle');
});
await check('issue source_id persist đúng', async () => {
  const item = (await owner.query('SELECT id FROM construction_schedule_items WHERE project_id = $1 AND ordinal = 3', [pid])).rows[0].id;
  const r = await fetch(`${BASE}/api/projects/${pid}/issues`, {
    method: 'POST', headers: { Authorization: `Bearer ${pm}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ project_id: pid, title: 'T28 issue', source_resource: 'schedule_item', source_id: item }),
  });
  assert.equal(r.status, 200, `create issue: got ${r.status}`);
  const row = (await owner.query('SELECT source_resource, source_id FROM issues WHERE id = $1', [(await r.json()).id])).rows[0];
  assert.equal(row.source_resource, 'schedule_item');
  assert.equal(Number(row.source_id), item, 'source_id phải đúng item focus');
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't28-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('NOTE — weighted 43.75: T28 không chạm backend (diff frontend-only), giữ nguyên theo cấu tạo');
console.log('UNVERIFIED — mở focus runtime + pixel VI/EN (cần --ui browser)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
