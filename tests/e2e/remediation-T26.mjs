// T26 — attention workspace. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T26 -- node tests/e2e/remediation-T26.mjs
import assert from 'node:assert/strict';
import vi from '../../frontend/src/i18n/vi.js';
import en from '../../frontend/src/i18n/en.js';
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
const src = readFileSync(join(ROOT, 'frontend/src/hq/Attention.jsx'), 'utf8');

check('B3 filters/4KPI/cột rõ/URL state', () => {
  for (const k of ['total', 'critical', 'late7', 'unassigned']) {
    assert.ok(src.includes(`key: '${k}'`), `thiếu KPI ${k}`);
  }
  assert.ok(src.includes('data-testid={`attention-kpi-${k.key}`}'), 'thiếu testid KPI');
  assert.ok(src.includes('breakdown: 1'), 'KPI phải từ breakdown server');
  for (const q of ['group', 'offset', 'search', 'priority', 'min_late_days']) {
    assert.ok(src.includes(q), `URL thiếu ${q}`);
  }
  assert.ok(src.includes('iss.owner'), 'thiếu cột owner');
  assert.ok(src.includes('DataState kind="loading"'), 'loading không 0');
  assert.ok(src.includes('DataState kind="error"'), 'error phải mã yêu cầu + retry');
  assert.ok(src.includes('kind="empty"'), 'empty phải có');
});
check('owner chưa gán hiển thị nhãn rõ — không 0/trống, empty không pager', () => {
  // Không bám dấu "—" hay nhãn cứng: ô owner chưa gán phải render
  // t('att.owner_unset') và nhãn đó phải có thật, khác rỗng, không phải
  // placeholder ở cả VI lẫn EN.
  assert.ok(/<td(?:\s[^>]*)?>\{t\('att\.owner_unset'\)\}<\/td>/.test(src), 'owner chưa gán phải render t(att.owner_unset)');
  for (const [locale, dict] of [['vi', vi], ['en', en]]) {
    const label = dict['att.owner_unset'];
    assert.equal(typeof label, 'string', `thiếu nhãn ${locale} att.owner_unset`);
    assert.ok(label.trim(), `nhãn ${locale} att.owner_unset rỗng`);
    assert.ok(!/^[0—\-\s]+$/.test(label), `nhãn ${locale} att.owner_unset chỉ là placeholder: ${JSON.stringify(label)}`);
  }
  const emptyBlock = src.slice(src.indexOf('kind="empty"') - 200, src.indexOf('kind="empty"') + 200);
  assert.ok(!emptyBlock.includes('TablePagination'), 'empty không pager');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const zone = (await owner.query('INSERT INTO zones (project_id, code, name_en) VALUES ($1,$2,$3) RETURNING id', [pid, `T26-${nonce.slice(0, 6)}`, 'T26 zone'])).rows[0].id;
const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const tag = `T26-${nonce.slice(0, 6).toUpperCase()}`;
await owner.query(
  `INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, plan_start_date, plan_end_date, progress_pct, status)
   SELECT $1,$2,'T26','I',1,0,gs,'${tag}-' || gs, $3, CASE WHEN gs <= 4 THEN $4::date ELSE $5::date END, 0, 'IN_PROGRESS' FROM generate_series(1,31) gs`,
  [pid, zone, day(-30), day(-20), day(-1)],
);
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');
const getAtt = async (q) => {
  const r = await fetch(`${BASE}/api/jobs/attention?project_id=${pid}${q}`, { headers: { Authorization: `Bearer ${pm}` } });
  return { status: r.status, body: await r.json() };
};

await check('31 rows → 20/11, total 31', async () => {
  const p0 = await getAtt('&group=schedule&limit=20&offset=0');
  const p1 = await getAtt('&group=schedule&limit=20&offset=20');
  assert.equal(p0.status, 200);
  assert.equal(p0.body.page.total, 31, `total phải 31, got ${p0.body.page.total}`);
  assert.equal(p0.body.groups.find((g) => g.key === 'schedule').items.length, 20);
  assert.equal(p1.body.groups.find((g) => g.key === 'schedule').items.length, 11);
});
await check('HIGH filter 4 khớp SQL oracle', async () => {
  const r = await getAtt('&group=schedule&priority=HIGH&limit=100');
  const sched = r.body.groups.find((g) => g.key === 'schedule');
  assert.equal(sched.items.length, 4, `HIGH phải 4, got ${sched.items.length}`);
  const oracle = Number((await owner.query(
    `SELECT count(*)::int n FROM construction_schedule_items s WHERE s.project_id = $1 AND s.plan_end_date < CURRENT_DATE
     AND CASE WHEN s.progress_pct > 1 THEN s.progress_pct/100 ELSE COALESCE(s.progress_pct, 0) END < 1 AND COALESCE(s.status,'') != 'DONE'
     AND (CURRENT_DATE - s.plan_end_date) >= 14`, [pid])).rows[0].n);
  assert.equal(oracle, 4, `oracle phải 4, got ${oracle}`);
});
await check('breakdown severity exact cho KPI', async () => {
  const r = await getAtt('&breakdown=1');
  const sched = r.body.breakdown.schedule;
  assert.ok(sched, 'thiếu breakdown schedule');
  assert.equal(sched.severity.HIGH, 4, `HIGH phải 4, got ${sched.severity.HIGH}`);
  assert.equal(sched.unassigned, 31, 'owner null hết → unassigned 31');
  assert.equal(sched.late7, 4, 'late7 phải 4');
  assert.equal(sched.exact, true, 'phải exact ở 31 dòng');
  assert.equal(sched.total, 31);
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't26-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('FOLLOWUP — status transitions owner/status persist+audit (cần endpoint ghi + audit, ngoài T26)');
console.log('UNVERIFIED — pixel workspace VI/EN (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
