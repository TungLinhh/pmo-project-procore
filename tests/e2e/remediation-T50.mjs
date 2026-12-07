// T50 — Assistant drafts/progress tabs. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T50 -- node tests/e2e/remediation-T50.mjs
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
const ui = readFileSync(join(ROOT, 'frontend/src/hq/Assistant.jsx'), 'utf8');

check('đổi project xóa stale; drafts lọc/tab sâu; nút theo quyền', () => {
  assert.ok(ui.includes("<AssistantWorkspace key={projectId || 'all'} projectId={projectId}"), 'workspace mới phải tách state theo project; runtime: project-scope-reset-ui.mjs');
  assert.ok(ui.includes('data-testid="drafts-project-filter"'), 'thiếu filter drafts');
  assert.ok(ui.includes('ai.filter_all_projects') && ui.includes('ai.filter_current_project'), 'thiếu nhãn all/current');
  assert.ok(ui.includes('canApplyProgress &&') && ui.includes('assistant-draft-gate-note'), 'nút apply theo quyền');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
const pid2 = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-EMPTY-${nonce}`])).rows[0]?.id;
assert.ok(pid && pid2, 'thiếu marker projects');
const zone = (await owner.query('INSERT INTO zones (project_id, code, name_en) VALUES ($1,$2,$3) RETURNING id', [pid, `T50-${nonce.slice(0, 6)}`, 'T50 zone'])).rows[0].id;
const wi = (await owner.query(`INSERT INTO work_items (project_id, zone_id, code, name_vi, item_type, unit, planned_qty, progress_pct) VALUES ($1,$2,$3,'T50 w','TASK','m3',10,0.2) RETURNING id`, [pid, zone, `T50W-${nonce.slice(0, 6).toUpperCase()}`])).rows[0].id;
await owner.query(`INSERT INTO construction_schedule_items (project_id, zone_id, work_item_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, plan_start_date, plan_end_date, progress_pct, status) VALUES ($1,$2,$3,'T50','I',1,0,1,'T50 act','2026-01-05','2026-02-05',0.2,'IN_PROGRESS')`, [pid, zone, wi]);
const hashOfficial = async () => createHash('sha256').update(JSON.stringify([
  (await owner.query('SELECT id, progress_pct FROM work_items WHERE project_id = $1 ORDER BY id', [pid])).rows,
  (await owner.query('SELECT id, progress_pct, status FROM construction_schedule_items WHERE project_id = $1 ORDER BY id', [pid])).rows,
])).digest('hex');
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');
const ceo = await login('ceo@hbg.com');
const H = (t) => ({ Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' });

await check('PM tạo DRAFT, dữ liệu chính thức không đổi', async () => {
  const before = await hashOfficial();
  const c = await fetch(`${BASE}/api/ai/progress-proposals`, {
    method: 'POST', headers: H(pm),
    body: JSON.stringify({ project_id: pid, work_item_id: wi, progress_pct: 80, text: `T50 cap nhat len 80%`, idempotency_key: `t50-${nonce}` }),
  });
  const cText = await c.text();
  assert.equal(c.status, 201, `create: got ${c.status} ${cText.slice(0, 160)}`);
  const body = JSON.parse(cText || '{}');
  const propId = body.proposal?.id;
  assert.ok(propId, 'thiếu proposal id');
  assert.equal(await hashOfficial(), before, 'tạo DRAFT không được đổi dữ liệu chính thức');
  globalThis.__t50prop = propId;
});

await check('CEO apply đổi đúng; concurrent đổi → rollback 409', async () => {
  const id = globalThis.__t50prop;
  const a = await fetch(`${BASE}/api/ai/progress-proposals/${id}/apply`, { method: 'POST', headers: H(ceo), body: JSON.stringify({ reason: 'T50 ceo' }) });
  assert.equal(a.status, 200, `apply: got ${a.status} ${(await a.text()).slice(0, 160)}`);
  assert.equal(Number((await owner.query('SELECT progress_pct FROM work_items WHERE id = $1', [wi])).rows[0].progress_pct), 0.8, 'apply phải ghi 0.8 (80%)');
  await owner.query('UPDATE work_items SET progress_pct = 0.9 WHERE id = $1', [wi]);
  const rb = await fetch(`${BASE}/api/ai/progress-proposals/${id}/rollback`, { method: 'POST', headers: H(ceo), body: JSON.stringify({ reason: 'T50 stale' }) });
  assert.equal(rb.status, 409, `rollback stale phải 409, got ${rb.status}`);
  assert.equal(Number((await owner.query('SELECT progress_pct FROM work_items WHERE id = $1', [wi])).rows[0].progress_pct), 0.9, '409 không được ghi đè');
});

await check('drafts filter project + tab sâu + site 403 apply', async () => {
  const all = await (await fetch(`${BASE}/api/ai/drafts?status=pending`, { headers: H(pm) })).json();
  assert.ok(Array.isArray(all), 'drafts phải mảng');
  const mine = await (await fetch(`${BASE}/api/ai/drafts?status=pending&project_id=${pid}`, { headers: H(pm) })).json();
  assert.ok(mine.every((d) => d.project_id === pid), 'filter lọt project khác');
  const other = await (await fetch(`${BASE}/api/ai/drafts?status=pending&project_id=${pid2}`, { headers: H(pm) })).json();
  assert.ok(!other.some((d) => d.project_id === pid), 'filter sai project');
  const bad = await fetch(`${BASE}/api/ai/drafts?status=pending&project_id=abc`, { headers: H(pm) });
  assert.equal(bad.status, 400, `project_id xấu phải 400, got ${bad.status}`);
  const site = await login('site@hbg.com');
  const d = (await owner.query("INSERT INTO ai_drafts (tenant_id, project_id, kind, title, body, payload, status) VALUES ($1,$2,'note','T50','T50','{}','pending') RETURNING id", [tenant1, pid])).rows[0].id;
  const ap = await fetch(`${BASE}/api/ai/drafts/${d}/approve`, { method: 'POST', headers: H(site), body: JSON.stringify({ reason: 'x' }) });
  assert.equal(ap.status, 403, `site approve phải 403, got ${ap.status}`);
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't50-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel drafts/progress VI/EN (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
