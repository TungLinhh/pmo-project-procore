// T29 — manpower/resources workspace. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T29 -- node tests/e2e/remediation-T29.mjs
import assert from 'node:assert/strict';
import pg from 'pg';
import { createHash } from 'node:crypto';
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
const mp = readFileSync(join(ROOT, 'frontend/src/hq/Manpower.jsx'), 'utf8');
const resume = readFileSync(join(ROOT, 'frontend/src/components/ResumeResources.jsx'), 'utf8');
const norms = readFileSync(join(ROOT, 'frontend/src/components/ManualNorms.jsx'), 'utf8');

check('null hiển thị lý do không 0; Monday date; catalog link; 200-row', () => {
  assert.ok(mp.includes("mp.unavailable"), 'null phải mp.unavailable');
  assert.ok(mp.includes('mondayOf') && mp.includes('mondayLocal'), 'tuần phải chuẩn Monday local');
  assert.ok(mp.includes('/hq/settings/catalogs'), 'thiếu link catalog Settings');
  assert.ok(resume.includes("value==null?t('g.no_data')"), 'resume null phải no_data');
  assert.ok(norms.includes('version'), 'giữ approved norm version');
});
check('rejected norm không dùng (consumer chỉ APPROVED)', () => {
  const drafts = readFileSync(join(ROOT, 'backend/src/lib/schedule-planner/drafts.js'), 'utf8');
  const susp = readFileSync(join(ROOT, 'backend/src/lib/suspensions/draft.js'), 'utf8');
  assert.ok(/planner_resource_inputs r JOIN manual_productivity_norms n ON n\.id=r\.norm_id WHERE r\.project_id=\$1 AND r\.tenant_id=\$2 AND r\.status='APPROVED'/.test(susp), 'consumer phải lọc APPROVED');
  assert.ok(drafts.includes('APPROVED'), 'drafts phải biết APPROVED');
});

const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const monday = (() => {
  const d = new Date();
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dow);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();
const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const rep = (await owner.query('INSERT INTO daily_reports (project_id, report_date) VALUES ($1,$2) RETURNING id', [pid, day(-1)])).rows[0].id;
for (let k = 0; k < 28; k++) {
  await owner.query('INSERT INTO daily_manpower (daily_report_id, role_code, role_name_vi, headcount, kind) VALUES ($1,$2,$3,NULL,$4)', [rep, `R${k}`, `Vai ${k}`, k % 2 ? 'equipment' : 'labor']);
}
await owner.query("INSERT INTO daily_manpower (daily_report_id, role_code, role_name_vi, headcount, kind) VALUES ($1,'KNOWN','Tho',10,'labor'), ($1,'EQ','May',5,'equipment')", [rep]);
for (const [role, kind, qty] of [['Tho', 'labor', 12], ['Phu', 'labor', 8], ['Ho', 'labor', 6], ['Cau', 'equipment', 3], ['Xuc', 'equipment', 2]]) {
  await owner.query(
    'INSERT INTO manpower_plans (tenant_id, project_id, role_name_vi, week_start, planned_headcount, kind) VALUES ($1,$2,$3,$4,$5,$6)',
    [tenant1, pid, role, monday, qty, kind],
  );
}
const hashRows = async () => createHash('sha256').update(JSON.stringify((await owner.query(
  'SELECT id, role_code, headcount, kind FROM daily_manpower WHERE daily_report_id = $1 ORDER BY id', [rep])).rows)).digest('hex');
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');

await check('28 NULL hash không đổi sau reads; NULL không thành 0', async () => {
  const before = await hashRows();
  const list = await (await fetch(`${BASE}/api/projects/${pid}/manpower`, { headers: { Authorization: `Bearer ${pm}` } })).json();
  assert.ok(Array.isArray(list) && list.length === 30, `phải 30 dòng, got ${list?.length}`);
  const nulls = list.filter((r) => r.headcount == null);
  assert.equal(nulls.length, 28, `28 NULL phải giữ null, got ${nulls.length}`);
  await fetch(`${BASE}/api/projects/${pid}/manpower-plan`, { headers: { Authorization: `Bearer ${pm}` } });
  assert.equal(await hashRows(), before, 'read làm đổi dòng NULL');
});
await check('labor/equipment totals đúng SQL', async () => {
  const plan = await (await fetch(`${BASE}/api/projects/${pid}/manpower-plan`, { headers: { Authorization: `Bearer ${pm}` } })).json();
  const sum = (kind) => plan.filter((r) => r.kind === kind).reduce((n, r) => n + Number(r.planned_headcount), 0);
  const sql = async (kind) => Number((await owner.query('SELECT COALESCE(SUM(planned_headcount),0)::int n FROM manpower_plans WHERE project_id = $1 AND kind = $2', [pid, kind])).rows[0].n);
  assert.equal(sum('labor'), await sql('labor'), 'labor sai');
  assert.equal(sum('equipment'), await sql('equipment'), 'equipment sai');
  assert.equal(sum('labor'), 26, 'labor phải 26');
  assert.equal(sum('equipment'), 5, 'equipment phải 5');
});
await check('PUT plan quá 200 dòng 400; Monday chuẩn', async () => {
  const admin = await login('admin@hbg.com');
  const big = await fetch(`${BASE}/api/projects/${pid}/manpower-plan`, {
    method: 'PUT', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ rows: Array.from({ length: 201 }, (_, i) => ({ role_name_vi: `R${i}`, week_start: monday, planned_headcount: 1 })) }),
  });
  assert.equal(big.status, 400, `201 dòng phải 400, got ${big.status}`);
  const weeks = new Set((await owner.query('SELECT week_start::text w FROM manpower_plans WHERE project_id = $1', [pid])).rows.map((r) => r.w));
  assert.deepEqual([...weeks], [monday], 'week phải chuẩn Monday');
});
await check('REJECTED không tồn tại được; consumer chỉ APPROVED', async () => {
  const norm = (await owner.query(
    "INSERT INTO manual_productivity_norms (tenant_id, project_id, trade, unit, output_per_worker_day, source_tag, confidence, owner_id, version, created_by) VALUES ($1,$2,'T29TRADE','m3',1.5,'USER_ENTERED','Low',$3,1,$3) RETURNING id", [tenant1, pid, (await owner.query("SELECT id FROM users WHERE tenant_id = $1 AND email = 'admin@hbg.com'", [tenant1])).rows[0].id],
  )).rows[0].id;
  const zone29 = (await owner.query('INSERT INTO zones (project_id, code, name_en) VALUES ($1,$2,$3) RETURNING id', [pid, `T29-${nonce.slice(0, 6)}`, 'T29 zone'])).rows[0].id;
  const adminId29 = (await owner.query("SELECT id FROM users WHERE tenant_id = $1 AND email = 'admin@hbg.com'", [tenant1])).rows[0].id;
  const actItem = (await owner.query(
    `INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, plan_start_date, plan_end_date, progress_pct, status)
     VALUES ($1,$2,'T29','I',1,0,900,'T29 act','2026-01-05','2026-02-05',0.1,'IN_PROGRESS') RETURNING id`,
    [pid, zone29],
  )).rows[0].id;
  let rejectedErr = '';
  try {
    await owner.query(
      'INSERT INTO planner_resource_inputs (tenant_id, project_id, activity_id, norm_id, max_daily_workers, remobilization_days, ramp_up_days, ramp_up_factor, source_tag, source_note, created_by, status) VALUES ($1,$2,$3,$4,10,1,1,1,\'RECORDED\',\'T29\',$5,\'REJECTED\')', [tenant1, pid, actItem, norm, adminId29],
    );
  } catch (e) {
    rejectedErr = e.message;
  }
  assert.ok(/status_check/i.test(rejectedErr), `DB phải chặn status REJECTED, got: ${rejectedErr.slice(0, 120)}`);
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't29-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel resources VI/EN (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
