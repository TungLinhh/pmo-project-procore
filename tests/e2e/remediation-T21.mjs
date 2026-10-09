// T21 — dashboard queue ưu tiên. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T21 -- node tests/e2e/remediation-T21.mjs
// Sắp xếp client là assertion tĩnh (đỏ trên HEAD) + API total/oracle + build.
// Pixel/cột runtime: UNVERIFIED (cần --ui).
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
const dash = readFileSync(join(ROOT, 'frontend/src/components/ExecutiveDashboard.jsx'), 'utf8');
const css = readFileSync(join(ROOT, 'frontend/src/styles/global.css'), 'utf8');

check('queue là items severity→trễ→id, tối đa 5 dòng', () => {
  assert.ok(dash.includes('flatMap((group)'), 'phải gộp items các nhóm');
  assert.ok(/SEV_RANK\[a\.priority\][\s\S]{0,120}days_late[\s\S]{0,120}Number\(a\.id\)/.test(dash), 'thiếu sort severity→trễ→id');
  assert.ok(dash.includes('.slice(0, 5)'), 'tối đa 5 dòng');
  assert.ok(!/groups\.filter\(\(group\) => group\.count > 0\)\.sort\(\(a, b\) => b\.count/.test(dash), 'còn sort nhóm theo count');
});
check('dòng đủ cột + link lọc exact + view-all cùng project', () => {
  for (const c of ['dashboard-action-title', 'dashboard-action-type', 'dashboard-action-due', 'dashboard-action-late', 'demo.open_action']) {
    assert.ok(dash.includes(c), `thiếu cột ${c}`);
  }
  assert.ok(dash.includes('group=${item.group}'), 'type link phải lọc exact theo nhóm');
  assert.ok(dash.includes('/hq/attention?project=${projectId}'), 'view-all phải cùng project');
  assert.ok(dash.includes('formatApiDay(item.due_date)'), 'due phải format ngày, không ISO');
});
check('CSS số thẳng phải + mobile gọn', () => {
  assert.ok(/dashboard-action-(due|late)[\s\S]{0,200}tabular-nums/.test(css), 'thiếu tabular-nums');
  assert.ok(/dashboard-action-(due|late)[\s\S]{0,200}text-align:\s*right/.test(css), 'số phải thẳng phải');
});

const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const zone = (await owner.query('INSERT INTO zones (project_id, code, name_en) VALUES ($1,$2,$3) RETURNING id', [pid, `T21-${nonce.slice(0, 6)}`, 'T21 zone'])).rows[0].id;
const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const tag = `T21-${nonce.slice(0, 6).toUpperCase()}`;
await owner.query(
  `INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, plan_start_date, plan_end_date, progress_pct, status)
   SELECT $1,$2,'T21','I',1,0,gs,'${tag}-' || gs, $3, $4, 0, 'IN_PROGRESS' FROM generate_series(1,31) gs`,
  [pid, zone, day(-30), day(-20)],
);
await owner.query(`UPDATE construction_schedule_items SET plan_end_date = $2 WHERE project_id = $1 AND name_vi LIKE '${tag}-%' AND ordinal > 1`, [pid, day(-1)]);
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');

await check('31 total server, SQL oracle khớp, HIGH lên trước', async () => {
  const a = await (await fetch(`${BASE}/api/jobs/attention?project_id=${pid}`, { headers: { Authorization: `Bearer ${pm}` } })).json();
  const oracle = Number((await owner.query(
    `SELECT count(*)::int n FROM construction_schedule_items s WHERE s.project_id = $1 AND s.plan_end_date < CURRENT_DATE AND COALESCE(s.progress_pct, 0) < 1 AND COALESCE(s.status,'') != 'DONE'`, [pid])).rows[0].n);
  assert.equal(oracle, 31, `oracle phải 31, got ${oracle}`);
  assert.equal(a.total, 31, `attention total phải 31, got ${a.total}`);
  const sched = a.groups.find((g) => g.key === 'schedule');
  assert.ok(sched && sched.items.length === 5, 'dashboard lấy 5 items/nhóm');
  const first = sched.items[0];
  assert.ok((first.days_late ?? 0) >= 14, `item đầu phải HIGH trễ nhất, got ${first.days_late}`);
  assert.equal(first.priority, 'HIGH');
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't21-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — 4 thẻ trong 900px + cột thẳng pixel + full-page VI/EN (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
