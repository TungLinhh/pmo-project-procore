// T53 — Planner central approval. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T53 -- node tests/e2e/remediation-T53.mjs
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
const panel = readFileSync(join(ROOT, 'frontend/src/components/DecisionSetPanel.jsx'), 'utf8');
const queue = readFileSync(join(ROOT, 'frontend/src/governance/PlannerApprovalQueue.jsx'), 'utf8');

check('một radio + lý do backend + totals đặt tên', () => {
  assert.ok(panel.includes('type="radio"') && panel.includes('decision-set-${set.id}'), 'thiếu radio một-lựa-chọn');
  assert.ok(panel.includes('recommendation-reason') && panel.includes('set.rank_reason'), 'thiếu lý do backend');
  assert.ok(queue.includes('approval-queue-totals') && queue.includes('alternatives_pending'), 'thiếu totals sets/drafts');
  assert.ok(queue.includes('selectedId={draft?.id}'), 'radio phải phản ánh lựa chọn');
  assert.ok(queue.includes("disabled={busy || draft.status !== 'DRAFT' || !reason.trim()"), 'thiếu self-reason bắt buộc');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const adminId = (await owner.query("SELECT id FROM users WHERE tenant_id = $1 AND email = 'admin@hbg.com'", [tenant1])).rows[0].id;
const zone = (await owner.query('INSERT INTO zones (project_id, code, name_en) VALUES ($1,$2,$3) RETURNING id', [pid, `T53-${nonce.slice(0, 6)}`, 'T53 zone'])).rows[0].id;
const itemId = (await owner.query(`INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, plan_start_date, plan_end_date, plan_duration_days, progress_pct, status) VALUES ($1,$2,'T53','I',1,0,1,'T53 act','2026-01-05','2026-02-05',20,0.2,'IN_PROGRESS') RETURNING id`, [pid, zone])).rows[0].id;
// Lịch đã duyệt (approved calendar) — approve yêu cầu provenance USER_ENTERED.
await owner.query(`INSERT INTO project_metric_policies (project_id, tenant_id, working_weekdays, calendar_source, owner_id) VALUES ($1,$2,'{1,2,3,4,5}','T53 probe',$3)`, [pid, tenant1, adminId]);
const hashOfficial = async () => createHash('sha256').update(JSON.stringify([
  (await owner.query('SELECT id, plan_start_date, plan_end_date, plan_duration_days FROM construction_schedule_items WHERE project_id = $1 ORDER BY id', [pid])).rows,
  (await owner.query('SELECT end_date::text e FROM projects WHERE id = $1', [pid])).rows,
])).digest('hex');
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');
const ceo = await login('ceo@hbg.com');
const H = (t) => ({ Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' });

const mkSet = async () => {
  const r = await fetch(`${BASE}/api/projects/${pid}/decision-sets`, {
    method: 'POST', headers: { ...H(pm), 'Idempotency-Key': randomUUID() },
    body: JSON.stringify({ reason: 'T53 probe', request: { delay_event: { activity_id: itemId, duration_working_days: 5, reason: 'T53 delay' } }, model_off: true }),
  });
  assert.equal(r.status, 201, `create set: got ${r.status}`);
  return r.json();
};
const set1 = await mkSet();
const realDraft = set1.drafts[0].id;
const pmId = (await owner.query("SELECT id FROM users WHERE tenant_id = $1 AND email = 'pm@hbg.com'", [tenant1])).rows[0].id;
for (const opt of ['OVERLAP', 'RESEQUENCE']) {
  await owner.query(`INSERT INTO planner_drafts (tenant_id, project_id, decision_set_id, created_by, idempotency_key, request_hash, fingerprint, status, request, result, reason) VALUES ($1,$2,$3,$4,$5,$6,$7,'DRAFT',$8,$9,'T53 sibling')`,
    [tenant1, pid, set1.id, pmId, `t53-${nonce}-${opt}`, `h-${nonce}-${opt}`, set1.drafts[0].fingerprint || `f-${nonce}`, JSON.stringify({}), JSON.stringify({ option: opt, status: 'DRAFT' })]);
}

await check('duyệt 1/3 → 1 APPROVED + 2 SUPERSEDED + official/audit/history', async () => {
  const before = await hashOfficial();
  const audit0 = Number((await owner.query("SELECT count(*)::int n FROM audit_log WHERE resource_type IN ('planner_draft','planner_decision_set') AND tenant_id = $1", [tenant1])).rows[0].n);
  const hist0 = Number((await owner.query('SELECT count(*)::int n FROM project_history_events WHERE project_id = $1', [pid])).rows[0].n);
  const r = await fetch(`${BASE}/api/projects/${pid}/decision-sets/${set1.id}/approve`, { method: 'POST', headers: H(ceo), body: JSON.stringify({ draft_id: realDraft, reason: 'T53 ceo chon 1' }) });
  assert.equal(r.status, 200, `approve: got ${r.status} ${(await r.text()).slice(0, 160)}`);
  const after = await r.json().catch(() => ({}));
  void after;
  const states = Object.fromEntries((await owner.query('SELECT id, status FROM planner_drafts WHERE decision_set_id = $1', [set1.id])).rows.map((x) => [x.id, x.status]));
  assert.equal(states[realDraft], 'APPROVED', `chosen phải APPROVED: ${JSON.stringify(states)}`);
  assert.ok(Object.entries(states).filter(([id]) => Number(id) !== realDraft).every(([, s]) => s === 'SUPERSEDED'), `siblings phải SUPERSEDED: ${JSON.stringify(states)}`);
  assert.notEqual(await hashOfficial(), before, 'phải có đúng một cập nhật official');
  const audit1 = Number((await owner.query("SELECT count(*)::int n FROM audit_log WHERE resource_type IN ('planner_draft','planner_decision_set') AND tenant_id = $1", [tenant1])).rows[0].n);
  assert.ok(audit1 > audit0, 'thiếu audit APPLY/SUPERSEDE');
  const hist1 = Number((await owner.query('SELECT count(*)::int n FROM project_history_events WHERE project_id = $1', [pid])).rows[0].n);
  assert.ok(hist1 > hist0, 'thiếu history sau duyệt');
});

await check('double 409 + stale 409 + idempotent key + tenant2 404', async () => {
  const twice = await fetch(`${BASE}/api/projects/${pid}/decision-sets/${set1.id}/approve`, { method: 'POST', headers: H(ceo), body: JSON.stringify({ draft_id: realDraft, reason: 'T53 double' }) });
  assert.equal(twice.status, 409, `double phải 409, got ${twice.status}`);
  const key = randomUUID();
  const mk = (k) => fetch(`${BASE}/api/projects/${pid}/decision-sets`, {
    method: 'POST', headers: { ...H(pm), 'Idempotency-Key': k },
    body: JSON.stringify({ reason: 'T53 idem', request: { delay_event: { activity_id: itemId, duration_working_days: 5, reason: 'T53' } }, model_off: true }),
  });
  const s2a = await (await mk(key)).json();
  const s2b = await (await mk(key)).json();
  assert.equal(s2a.id, s2b.id, 'cùng key phải cùng set (idempotent)');
  await owner.query(`INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, plan_start_date, plan_end_date, plan_duration_days, progress_pct, status) VALUES ($1,$2,'T53','I',1,0,9,'T53 stale','2026-03-01','2026-04-01',20,0,'IN_PROGRESS')`, [pid, zone]);
  const stale = await fetch(`${BASE}/api/projects/${pid}/decision-sets/${s2a.id}/approve`, { method: 'POST', headers: H(ceo), body: JSON.stringify({ draft_id: s2a.drafts[0].id, reason: 'T53 stale' }) });
  assert.equal(stale.status, 409, `stale phải 409, got ${stale.status}`);
  const outsider = await login(`admin2-${nonce}@test.local`);
  const x = await fetch(`${BASE}/api/projects/${pid}/decision-sets/${s2a.id}/approve`, { method: 'POST', headers: { Authorization: `Bearer ${outsider}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ draft_id: s2a.drafts[0].id, reason: 'x' }) });
  assert.equal(x.status, 404, `tenant2 phải 404, got ${x.status}`);
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't53-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel queue VI/EN (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
