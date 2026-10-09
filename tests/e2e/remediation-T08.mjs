// T08 — UI capability đúng quyền. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T08 -- node tests/e2e/remediation-T08.mjs
// API: PM tạo DRAFT nhưng không apply; backend từ chối crafted request.
// UI: assertion tĩnh trên source (gate theo CEO-flag thật) + vite build ra tmp.
// Pixel screenshots: UNVERIFIED ở T08 (harness serve repo dist cũ; cần --ui).
import assert from 'node:assert/strict';
import pg from 'pg';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, mkdtempSync } from 'node:fs';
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
const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');

const login = async (email) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'admin123' }),
  });
  assert.equal(r.status, 200, `login ${email}: HTTP ${r.status}`);
  return (await r.json()).token;
};
const call = async (token, method, path, body) => {
  const r = await fetch(`${BASE}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await r.json(); } catch {}
  return { status: r.status, data };
};
const mkDraft = async (kind) => (await owner.query(
  "INSERT INTO ai_drafts (tenant_id, project_id, kind, title, body, payload, status) VALUES ($1,$2,$3,'T08 probe','T08 probe','{}','pending') RETURNING id",
  [tenant1, pid, kind],
)).rows[0].id;

const pm = await login('pm@hbg.com');
const site = await login('site@hbg.com');
const ceo = await login('ceo@hbg.com');
const pmo = await login('pmo@hbg.com');
const admin = await login('admin@hbg.com');

// PM tạo DRAFT (progress proposal) nhưng không apply được.
const created = await call(pm, 'POST', '/api/ai/progress-proposals', { project_id: pid, text: 'T08 site ghi nhận khối lượng', idempotency_key: `t08-${nonce}` });
await check('PM tạo progress DRAFT 201', () => {
  assert.equal(created.status, 201, `got ${created.status}: ${JSON.stringify(created.data).slice(0, 200)}`);
  assert.equal(created.data?.proposal?.status, 'pending');
});
const propId = created.data.proposal.id;
await check('PM apply DRAFT 403', async () => {
  const r = await call(pm, 'POST', `/api/ai/progress-proposals/${propId}/apply`, { reason: 'T08 pm tu duyet' });
  assert.equal(r.status, 403, `got ${r.status}`);
});
await check('site apply DRAFT 403', async () => {
  const r = await call(site, 'POST', `/api/ai/progress-proposals/${propId}/apply`, { reason: 'T08 site tu duyet' });
  assert.equal(r.status, 403, `got ${r.status}`);
});
await check('CEO apply qua authority (kẹt business-state 409 needs_input)', async () => {
  const r = await call(ceo, 'POST', `/api/ai/progress-proposals/${propId}/apply`, { reason: 'T08 ceo duyet' });
  assert.equal(r.status, 409, `got ${r.status}: ${JSON.stringify(r.data).slice(0, 200)}`);
  assert.match(JSON.stringify(r.data), /needs_input/, 'proposal thiếu target phải needs_input, không phải lỗi quyền');
});

// Drafts inbox: approve/dismiss đúng ma trận backend.
// pmo@hbg.com (role pmo, is_ceo=0) cần membership để phân biệt 403-quyền với 404-lạ.
const pmoId = (await owner.query("SELECT id FROM users WHERE tenant_id = $1 AND email = 'pmo@hbg.com'", [tenant1])).rows[0].id;
await owner.query('INSERT INTO project_members (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [pid, pmoId]);
const [d1, d2, d3, d4, d5, d6] = [await mkDraft('note'), await mkDraft('note'), await mkDraft('note'), await mkDraft('note'), await mkDraft('schedule_replan'), await mkDraft('note')];
await check('CEO approve draft 200', async () => {
  const r = await call(ceo, 'POST', `/api/ai/drafts/${d1}/approve`, { reason: 'T08 ceo' });
  assert.equal(r.status, 200, `got ${r.status}: ${JSON.stringify(r.data).slice(0, 160)}`);
});
await check('PM approve draft 403', async () => {
  const r = await call(pm, 'POST', `/api/ai/drafts/${d2}/approve`, { reason: 'T08 pm' });
  assert.equal(r.status, 403, `got ${r.status}`);
});
await check('site approve draft 403 (không nút duyệt)', async () => {
  const r = await call(site, 'POST', `/api/ai/drafts/${d3}/approve`, { reason: 'T08 site' });
  assert.equal(r.status, 403, `got ${r.status}`);
});
await check('pmo is_ceo=0 approve 403 (không CEO action)', async () => {
  const r = await call(pmo, 'POST', `/api/ai/drafts/${d6}/approve`, { reason: 'T08 pmo' });
  assert.equal(r.status, 403, `got ${r.status}`);
});
await check('PM dismiss draft thường 200', async () => {
  const r = await call(pm, 'POST', `/api/ai/drafts/${d4}/dismiss`, { reason: 'T08 hr' });
  assert.equal(r.status, 200, `got ${r.status}: ${JSON.stringify(r.data).slice(0, 160)}`);
});
await check('site dismiss schedule_replan 403', async () => {
  const r = await call(site, 'POST', `/api/ai/drafts/${d5}/dismiss`, { reason: 'T08 site' });
  assert.equal(r.status, 403, `got ${r.status}`);
});
await check('CEO dismiss schedule_replan 200', async () => {
  const r = await call(admin, 'POST', `/api/ai/drafts/${d5}/dismiss`, { reason: 'T08 admin' });
  assert.equal(r.status, 200, `got ${r.status}`);
});
await owner.end();

// UI: gate theo CEO-flag thật (assertion tĩnh trên source đã sửa).
const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const assistantSrc = readFileSync(join(ROOT, 'frontend/src/hq/Assistant.jsx'), 'utf8');
const shellSrc = readFileSync(join(ROOT, 'frontend/src/components/HqShell.jsx'), 'utf8');
const navSrc = readFileSync(join(ROOT, 'frontend/src/components/navigation-access.js'), 'utf8');
await check('không còn so chuỗi role ceo giả', () => {
  assert.ok(!/['"]ceo['"]/.test(assistantSrc), "còn check role 'ceo'");
  assert.ok(navSrc.includes('is_ceo'), 'thiếu CEO-flag thật');
});
await check('nút approve draft bị gate canApproveDraft', () => {
  assert.ok(/canApproveDraft\(viewer\)[\s\S]{0,400}assistant-draft-approve/.test(assistantSrc), 'approve chưa gate');
  assert.ok(/canDismissDraft\(viewer, d\.kind\)[\s\S]{0,400}assistant-draft-dismiss/.test(assistantSrc), 'dismiss chưa gate theo kind');
});
await check('HqShell suy CEO từ is_ceo', () => {
  assert.ok(/user\.is_ceo \? 'CEO'/.test(shellSrc), 'thiếu CEO derivation');
});
await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't08-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel screenshots T08 (harness serve repo dist cũ; cần --ui mới chụp UI đã sửa)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
