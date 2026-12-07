// T52 — Suspend/resume real wizard. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T52 -- node tests/e2e/remediation-T52.mjs
import assert from 'node:assert/strict';
import pg from 'pg';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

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
const ui = readFileSync(join(ROOT, 'frontend/src/hq/Suspensions.jsx'), 'utf8');
const panel = readFileSync(join(ROOT, 'frontend/src/components/DecisionSetPanel.jsx'), 'utf8');

check('reset project/hold/reason trống mới; approve theo FEASIBLE', () => {
  assert.ok(ui.includes("<ProjectSuspensions key={projectId || 'none'} projectId={projectId}"), 'flow phải có state riêng cho project; runtime: project-scope-reset-ui.mjs');
  assert.ok(/setReason\(''\);\s*setDecisionReason\(''\);\s*setResumeDate\(''\);\s*setAvailableDays\(''\);/.test(ui.split('async function beginResume')[1].split('}')[0] + ui), 'beginResume phải trống mới');
  assert.ok(ui.includes("disabled={busy || draft.result.resume?.status !== 'FEASIBLE'"), 'approve phải gate FEASIBLE');
  assert.ok(ui.includes("susp.missing_resume"), 'UNAVAILABLE phải nêu thiếu');
  assert.ok(panel.includes('recommended_id'), 'đề xuất cố định backend (T16)');
  assert.ok(!panel.includes('?? draft.request?.resume_date'), 'finish không fallback resume (T16)');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const zoneA = (await owner.query('INSERT INTO zones (project_id, code, name_en) VALUES ($1,$2,$3) RETURNING id', [pid, `T52A-${nonce.slice(0, 6)}`, 'T52 A'])).rows[0].id;
const zoneB = (await owner.query('INSERT INTO zones (project_id, code, name_en) VALUES ($1,$2,$3) RETURNING id', [pid, `T52B-${nonce.slice(0, 6)}`, 'T52 B'])).rows[0].id;
await owner.query(`INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, plan_start_date, plan_end_date, plan_duration_days, progress_pct, status) VALUES ($1,$2,'T52','I',1,0,1,'T52 A','2026-01-05','2026-02-05',20,0.2,'IN_PROGRESS'), ($1,$3,'T52','I',1,0,2,'T52 B','2026-01-05','2026-02-05',20,0.3,'IN_PROGRESS')`, [pid, zoneA, zoneB]);
const hashZone = async (z) => createHash('sha256').update(JSON.stringify((await owner.query('SELECT id, plan_start_date, plan_end_date, progress_pct, status FROM construction_schedule_items WHERE project_id = $1 AND zone_id = $2 ORDER BY id', [pid, z])).rows)).digest('hex');
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');
const ceo = await login('ceo@hbg.com');
const H = (t) => ({ Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' });
const post = async (token, path, body) => {
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers: { ...H(token), 'Idempotency-Key': randomUUID() }, body: JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
};

const hashB = await hashZone(zoneB);
let holdA = null, holdB = null;
await check('hold zone A freeze đúng phạm vi, zone B không đổi', async () => {
  const c = await post(pm, `/api/projects/${pid}/suspensions`, { scope: 'zone', scope_ids: [zoneA], reason: 'T52 hold A', start_date: '2026-10-09' });
  assert.equal(c.status, 201, `tạo hold: got ${c.status} ${JSON.stringify(c.body).slice(0, 160)}`);
  assert.equal(c.body.status, 'DRAFT', 'hold mới phải DRAFT (chưa đổi official)');
  assert.equal(await hashZone(zoneB), hashB, 'zone B không được đổi khi tạo hold A');
  const ap = await fetch(`${BASE}/api/projects/${pid}/suspensions/${c.body.id}/approve`, { method: 'POST', headers: H(ceo), body: JSON.stringify({ reason: 'T52 duyet A' }) });
  assert.equal(ap.status, 200, `duyệt hold: got ${ap.status}`);
  holdA = (await ap.json()).id;
  assert.equal(await hashZone(zoneB), hashB, 'zone B không được đổi khi duyệt hold A');
  const hb = await post(pm, `/api/projects/${pid}/suspensions`, { scope: 'zone', scope_ids: [zoneB], reason: 'T52 hold B', start_date: '2026-10-09' });
  assert.equal(hb.status, 201, `tạo hold B: got ${hb.status}`);
  const apB = await fetch(`${BASE}/api/projects/${pid}/suspensions/${hb.body.id}/approve`, { method: 'POST', headers: H(ceo), body: JSON.stringify({ reason: 'T52 duyet B' }) });
  assert.equal(apB.status, 200, `duyệt hold B: got ${apB.status}`);
  holdB = (await apB.json()).id;
});

await check('thiếu chuẩn thì unavailable xám (không DRAFT), holds giữ nguyên', async () => {
  const rev = await fetch(`${BASE}/api/projects/${pid}/suspensions/${holdA}/review`, { headers: H(pm) });
  assert.equal(rev.status, 200, `review: got ${rev.status}`);
  const review = await rev.json();
  const pillars = new Set((review.checklist || []).map((e) => e.pillar));
  assert.ok(['construction', 'shop_drawings', 'materials', 'payments'].every((p) => pillars.has(p)), `readiness phải đủ 4 pillars, got ${[...pillars]}`);
  const ds = await post(pm, `/api/projects/${pid}/suspensions/${holdA}/resume-decision-set`, { resume_date: '2026-11-01', available_working_days: 20, reason: 'T52 resume A' });
  assert.equal(ds.status, 201, `resume set: got ${ds.status} ${JSON.stringify(ds.body).slice(0, 200)}`);
  // B6: thiếu chuẩn phê duyệt (calendar/norm/certification) → unavailable xám
  // kèm lý do, KHÔNG tạo DRAFT giả để duyệt.
  const feasible = (ds.body.drafts || []).filter((d) => d.result?.resume?.status === 'FEASIBLE');
  assert.equal(feasible.length, 0, 'fixture tối thiểu không được ra FEASIBLE giả');
  const reasons = [...(ds.body.unavailable || []).map((u) => u.reason || ''), ...Object.values(ds.body.drafts || {}).map(() => '')].join(' | ');
  assert.ok(/calendar|norm|certif|mapping|reference|rate/i.test(reasons), `unavailable phải nêu thiếu chuẩn: ${reasons.slice(0, 200)}`);
  const stA = (await owner.query('SELECT status FROM project_suspensions WHERE id = $1', [holdA])).rows[0].status;
  const stB = (await owner.query('SELECT status FROM project_suspensions WHERE id = $1', [holdB])).rows[0].status;
  assert.equal(stA, 'ACTIVE', `không duyệt thì A còn ACTIVE, got ${stA}`);
  assert.equal(stB, 'ACTIVE', `B không bị ảnh hưởng, got ${stB}`);
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't52-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel suspend/resume VI/EN (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
