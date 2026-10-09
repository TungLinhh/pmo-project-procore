// T22 — dashboard tái dùng S-curve. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T22 -- node tests/e2e/remediation-T22.mjs
// Dùng chung component là assertion tĩnh (đỏ trên HEAD: SVG riêng) + API oracle
// độc lập + build. Bảng máy chủ phân trang: followup (cần route backend mới).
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
const cc = readFileSync(join(ROOT, 'frontend/src/hq/ControlCenter.jsx'), 'utf8');

check('dashboard tái dùng SCurveChart, không SVG riêng', () => {
  assert.ok(dash.includes("import { SCurveChart } from '../hq/ControlCenter.jsx'") || dash.includes('from "../hq/ControlCenter.jsx"'), 'chưa import component dùng chung');
  assert.ok(dash.includes('<SCurveChart'), 'chưa dùng component dùng chung');
  assert.ok(!/function Curve\(/.test(dash), 'còn SVG Curve riêng');
  assert.ok(!dash.includes('data-testid="dashboard-curve"'), 'còn curve riêng thứ hai');
});
check('đúng một curve + legend ngang + đơn vị', () => {
  const section = dash.slice(dash.indexOf('data-testid="dashboard-progress"'));
  assert.equal((section.match(/<SCurveChart/g) || []).length, 1, 'section progress phải đúng một curve dùng chung');
  assert.ok(cc.includes('export function SCurveChart'), 'component dùng chung phải export');
  assert.ok(cc.includes("cc.legend_planned_short") && cc.includes("cc.legend_actual"), 'legend phải ngang');
});
check('tuần null gãy đoạn + chấm lẻ, không 0 giả', () => {
  assert.ok(/v == null/.test(cc), 'thiếu tách null');
  assert.ok(cc.includes('<circle'), 'điểm lẻ phải chấm');
});
check('chi tiết gộp + lười, ô trống có lý do', () => {
  assert.ok(dash.includes('<details') && dash.includes('dashboard-curve-details'), 'chi tiết phải gộp');
  assert.ok(/open && <table/.test(dash), 'mở mới render (lười, không fetch)');
  assert.ok(dash.includes("t('g.no_data')"), 'ô trống phải lý do');
});

const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const zone = (await owner.query('INSERT INTO zones (project_id, code, name_en) VALUES ($1,$2,$3) RETURNING id', [pid, `T22-${nonce.slice(0, 6)}`, 'T22 zone'])).rows[0].id;
const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
// 3 tuần cách nhau: plan_end day(-20), day(-10), day(-3); actual bỏ trống (gap).
const ends = [day(-20), day(-10), day(-3)];
for (const [i, end] of ends.entries()) {
  await owner.query(
    `INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, plan_start_date, plan_end_date, progress_pct, status)
     VALUES ($1,$2,'T22','I',1,0,$3,$4,$5,$6,0.2,'IN_PROGRESS') ON CONFLICT DO NOTHING`,
    [pid, zone, i + 1, `T22-W${i}`, day(-30), end],
  );
}
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');

await check('3 tuần planned đúng oracle độc lập, actual gap', async () => {
  const r = await fetch(`${BASE}/api/projects/${pid}/s-curves`, { headers: { Authorization: `Bearer ${pm}` } });
  assert.equal(r.status, 200, `s-curves: got ${r.status}`);
  const body = await r.json();
  const planned = body.construction.planned;
  // Oracle độc lập: bucket 7 ngày từ sự kiện đầu, lũy kế đếm.
  const DAY = 86400000;
  const ev = ends.map((d) => new Date(`${d}T00:00:00Z`).getTime()).sort((a, b) => a - b);
  const start = ev[0];
  const span = Math.round((ev[ev.length - 1] - start) / DAY) + 1;
  const n = Math.ceil(span / 7);
  const expLabels = [], expValues = [];
  let acc = 0, k = 0;
  for (let b = 0; b < n; b++) {
    const edge = start + (b + 1) * 7 * DAY;
    while (k < ev.length && ev[k] < edge) { acc++; k++; }
    expLabels.push(new Date(start + b * 7 * DAY).toISOString().slice(0, 10));
    expValues.push(acc);
  }
  assert.deepEqual(planned.labels, expLabels, `labels sai: ${JSON.stringify(planned.labels)}`);
  assert.deepEqual(planned.values, expValues, `values sai: ${JSON.stringify(planned.values)}`);
  assert.deepEqual(body.construction.actual.labels, [], 'actual phải rỗng (gap)');
  assert.equal(body.unit?.construction, 'count', 'thiếu đơn vị count');
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't22-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('FOLLOWUP — bảng tuần phân trang máy chủ (cần route backend mới, ngoài T22)');
console.log('UNVERIFIED — pixel curve VI/EN (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
