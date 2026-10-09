// T24 — dashboard events/diagnostics. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T24 -- node tests/e2e/remediation-T24.mjs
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
const vi = readFileSync(join(ROOT, 'frontend/src/i18n/vi.js'), 'utf8');
const en = readFileSync(join(ROOT, 'frontend/src/i18n/en.js'), 'utf8');

check('5 gần đây + xem lịch sử, không bảng full mặc định', () => {
  assert.ok(dash.includes('timeline?limit=5'), 'recent phải limit 5');
  assert.ok(dash.includes('data-testid="recent-decisions"'), 'thiếu khối recent');
  assert.ok(dash.includes('data-testid="view-history"'), 'thiếu Xem lịch sử');
  assert.ok(dash.includes('exec.view_history'), 'thiếu nhãn view history');
  assert.ok(vi.includes('"exec.view_history": "Xem lịch sử"') && en.includes('"exec.view_history": "View history"'), 'thiếu i18n view history');
});
check('holds chỉ khi active, tên phạm vi rõ', () => {
  assert.ok(!dash.includes('exec.no_holds'), 'không hiện chữ khi trống (chỉ khi active)');
  assert.ok(dash.includes('susp.${row.scope}'), 'giữ tên phạm vi');
  assert.ok(dash.includes('/hq/suspensions?project=${projectId}'), 'giữ đường dẫn lịch sử holds');
});
check('mặc định không ISO/nhãn kỹ thuật', () => {
  const block = dash.slice(dash.indexOf('RecentDecisions'));
  assert.ok(!/row\.created_at\}/.test(block), 'không render ISO thô');
  assert.ok(block.includes('translatedStatus'), 'trạng thái phải dịch');
  assert.ok(block.includes('formatApiDate'), 'giờ phải localize');
});
check('ledger/export vẫn ở DataReadiness', () => {
  const dr = readFileSync(join(ROOT, 'frontend/src/hq/DataReadiness.jsx'), 'utf8');
  assert.ok(dr.includes('quality-export'), 'mất export DataReadiness');
  assert.ok(dr.includes('ProjectHistory'), 'mất lịch sử DataReadiness');
});

const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const adminId = (await owner.query("SELECT id FROM users WHERE tenant_id = $1 AND email = 'admin@hbg.com'", [tenant1])).rows[0].id;
const zone = (await owner.query('INSERT INTO zones (project_id, code, name_en) VALUES ($1,$2,$3) RETURNING id', [pid, `T24-${nonce.slice(0, 6)}`, 'T24 zone'])).rows[0].id;
for (let k = 0; k < 12; k++) {
  await owner.query(
    `INSERT INTO planner_drafts (tenant_id, project_id, created_by, idempotency_key, request_hash, fingerprint, status, request, result, reason)
     VALUES ($1,$2,$3,$4,$5,$6,'DRAFT',$7,$8,'T24')`,
    [tenant1, pid, adminId, `t24-${nonce}-${k}`, `h-${nonce}-${k}`, `f-${nonce}`,
      JSON.stringify({}), JSON.stringify({ option: 'ACCEPT_DELAY', status: 'DRAFT', plan: { status: 'FEASIBLE' }, options: [{ type: 'ACCEPT_DELAY', status: 'AVAILABLE' }] })],
  );
}
await owner.query(
  `INSERT INTO project_suspensions (tenant_id, project_id, scope, scope_ids, reason, start_date, created_by, status, fingerprint, idempotency_key, request_hash)
   VALUES ($1,$2,'zone',$3,'T24 hold',CURRENT_DATE,$4,'ACTIVE',$5,$6,$7)`,
  [tenant1, pid, JSON.stringify([zone]), adminId, `f-${nonce}`, `t24h-${nonce}`, `h-${nonce}`],
);
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');

await check('13 events (12 drafts + 1 hold) → mới nhất 5, thứ tự ổn định', async () => {
  const r = await fetch(`${BASE}/api/projects/${pid}/executive/timeline?limit=5`, { headers: { Authorization: `Bearer ${pm}` } });
  assert.equal(r.status, 200, `timeline: got ${r.status}`);
  const body = await r.json();
  assert.equal(body.total, 13, `total phải 13, got ${body.total}`);
  assert.equal(body.rows.length, 5, `mới nhất 5, got ${body.rows.length}`);
  const key = body.rows.map((x) => `${x.kind}-${x.id}`);
  const again = await (await fetch(`${BASE}/api/projects/${pid}/executive/timeline?limit=5`, { headers: { Authorization: `Bearer ${pm}` } })).json();
  assert.deepEqual(again.rows.map((x) => `${x.kind}-${x.id}`), key, 'đọc lại phải giống (thứ tự ổn định)');
});
await check('hold đúng zone active đã chọn, có tên', async () => {
  const body = await (await fetch(`${BASE}/api/projects/${pid}/executive/holds`, { headers: { Authorization: `Bearer ${pm}` } })).json();
  assert.equal(body.total, 1, `phải 1 hold active, got ${body.total}`);
  assert.equal(body.rows[0].scope, 'zone');
  assert.ok(JSON.stringify(body.rows[0].scope_ids).includes(String(zone)), `phải nêu zone ${zone}`);
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't24-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel events/holds VI/EN (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
