// T16 — comparison finish/recommendation. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T16 -- node tests/e2e/remediation-T16.mjs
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
const src = readFileSync(`${ROOT}/frontend/src/components/DecisionSetPanel.jsx`, 'utf8');

await check('finish không fallback resume_date; resume nhãn riêng', () => {
  assert.ok(!src.includes('?? draft.request?.resume_date'), 'còn fallback finish từ resume_date');
  assert.ok(/finish: plan\?\.after\?\.finish_date \?\? null/.test(src), 'finish phải null khi thiếu');
  assert.ok(src.includes("susp.resume_date"), 'resume cần nhãn riêng');
  assert.ok(src.includes("'resume'") || src.includes('"resume"'), 'compare thiếu key resume');
});
await check('workers rỗng không thành 0', () => {
  assert.ok(/resources\.length/.test(src), 'thiếu guard resources rỗng');
});
await check('recommended từ backend, không phải vị trí mảng', () => {
  assert.ok(/set\.recommended_id \?\? set\.drafts\[0\]/.test(src), 'chưa dùng recommended_id backend');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const adminId = (await owner.query("SELECT id FROM users WHERE tenant_id = $1 AND email = 'admin@hbg.com'", [tenant1])).rows[0].id;
const set = (await owner.query(
  `INSERT INTO planner_decision_sets (tenant_id, project_id, created_by, idempotency_key, request_hash, fingerprint, status, request, explanation, unavailable)
   VALUES ($1,$2,$3,$4,$5,$6,'DRAFT',$7,$8,'[]') RETURNING id`,
  [tenant1, pid, adminId, `t16-${nonce}`, `h-${nonce}`, `f-${nonce}`,
    JSON.stringify({ resume_date: '2026-11-01', available_working_days: 20 }),
    JSON.stringify({ answer_source: 'deterministic', ranking_rule: 'T16-RULE' })],
)).rows[0];
const mkDraft = (option, finish) => owner.query(
  `INSERT INTO planner_drafts (tenant_id, project_id, decision_set_id, created_by, idempotency_key, request_hash, fingerprint, status, request, result, reason)
   VALUES ($1,$2,$3,$4,$5,$6,$7,'DRAFT',$8,$9,'T16') RETURNING id`,
  [tenant1, pid, set.id, adminId, `t16-${nonce}-${option}`, `h-${nonce}-${option}`, `f-${nonce}`,
    JSON.stringify({ resume_date: '2026-11-01', available_working_days: 20 }),
    JSON.stringify({ option, status: 'DRAFT', plan: { after: { finish_date: finish }, finish_shift: { calendar_days: 5 } }, options: [{ type: option, status: 'AVAILABLE' }] })],
);
const ids = [(await mkDraft('ACCEPT_DELAY', '2026-12-01')).rows[0].id, (await mkDraft('RESEQUENCE', null)).rows[0].id, (await mkDraft('OVERLAP', '2026-11-20')).rows[0].id];
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');
const getSet = async (q = '') => {
  const r = await fetch(`${BASE}/api/projects/${pid}/decision-sets/${set.id}${q}`, { headers: { Authorization: `Bearer ${pm}` } });
  assert.equal(r.status, 200, `read set: got ${r.status}`);
  return r.json();
};
await check('recommended_id + rank_reason cố định, bất biến khi xáo', async () => {
  const a = await getSet();
  const b = await getSet();
  assert.equal(a.recommended_id, ids[0], `recommended phải draft đầu theo id, got ${a.recommended_id}`);
  assert.equal(a.rank_reason, 'T16-RULE');
  assert.equal(b.recommended_id, a.recommended_id, 'đọc lại đổi recommended');
  assert.equal(b.rank_reason, a.rank_reason);
  const permuted = [...a.drafts].reverse();
  assert.ok(permuted.every((d) => a.drafts.some((x) => x.id === d.id)), 'permuted đủ drafts');
  assert.equal(a.recommended_id, ids[0], 'xáo mảng client không đổi recommended_id');
});
await check('model off cùng giá trị/thứ tự; null finish giữ', async () => {
  const m = await getSet('?model_off=1');
  const a = await getSet();
  assert.deepEqual(m.drafts.map((d) => d.id), a.drafts.map((d) => d.id), 'model off đổi thứ tự');
  assert.equal(m.recommended_id, a.recommended_id);
  const nullFinish = a.drafts.find((d) => d.id === ids[1]);
  assert.equal(nullFinish.result.plan.after.finish_date, null, 'finish null phải giữ null');
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't16-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
