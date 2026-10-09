// T30 — QA/QC workspace. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T30 -- node tests/e2e/remediation-T30.mjs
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
const src = readFileSync(join(ROOT, 'frontend/src/hq/QaInspections.jsx'), 'utf8');
const vi = readFileSync(join(ROOT, 'frontend/src/i18n/vi.js'), 'utf8');
const en = readFileSync(join(ROOT, 'frontend/src/i18n/en.js'), 'utf8');

check('B3 filters/4KPI từ full + blank result + nhãn nghiệp vụ', () => {
  assert.ok(src.includes('qa-zone-filter') && src.includes('qa-status-filter') && src.includes('qa-date-filter') && src.includes('qa-search'), 'thiếu filter');
  assert.ok(src.includes('limit: 500'), 'KPI phải từ full fetch, không trang');
  assert.ok(src.includes('qa-kpis'), 'thiếu 4 KPI');
  assert.ok(!src.includes("status: 'PASSED'") || src.includes("row.status !== 'PASSED'"), 'result mặc định?');
  assert.ok(vi.includes("'qa.st_fail'") && en.includes("'qa.st_fail'"), 'thiếu nhãn VI/EN');
});
check('hành động theo quyền (backend 403 vẫn chặn crafted)', () => {
  assert.ok(src.includes('canWrite'), 'thiếu gate quyền');
  assert.ok(/canWrite && row\.status !== '(PASSED|FAILED|OPEN)'/.test(src), 'nút chuyển trạng thái phải gate');
  assert.ok(src.includes('qa-create-form') || /canWrite && <form/.test(src), 'form tạo phải gate');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const tag = `T30-${nonce.slice(0, 6).toUpperCase()}`;
const mk = (suffix, status) => owner.query(
  "INSERT INTO qa_inspections (tenant_id, project_id, code, title_vi, status) VALUES ($1,$2,$3,$4,$5) RETURNING id",
  [tenant1, pid, `${tag}-${suffix}`, `T30 ${suffix}`, status],
);
for (let k = 0; k < 2; k++) await mk(`F${k}`, 'FAILED');
for (let k = 0; k < 3; k++) await mk(`O${k}`, 'OPEN');
for (let k = 0; k < 4; k++) await mk(`P${k}`, 'PASSED');
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');
const pmo = await login('pmo@hbg.com');
const api = async (token, method, path, body) => {
  const r = await fetch(`${BASE}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, data: await r.json().catch(() => null) };
};

await check('2 failed / 3 pending / 4 complete totals đúng SQL mọi trang', async () => {
  const oracle = Object.fromEntries((await owner.query(
    'SELECT status, count(*)::int n FROM qa_inspections WHERE project_id = $1 GROUP BY status', [pid])).rows.map((r) => [r.status, r.n]));
  assert.deepEqual(oracle, { FAILED: 2, OPEN: 3, PASSED: 4 }, `oracle sai: ${JSON.stringify(oracle)}`);
  for (const [limit, offset] of [[3, 0], [3, 3], [3, 6]]) {
    const r = await api(pm, 'GET', `/api/projects/${pid}/qa-inspections?limit=${limit}&offset=${offset}`);
    assert.equal(r.status, 200);
    assert.equal(r.data.length, 3, `trang phải 3 dòng, got ${r.data.length}`);
  }
  const all = await api(pm, 'GET', `/api/projects/${pid}/qa-inspections?limit=100`);
  const counts = {};
  for (const row of all.data) counts[row.status] = (counts[row.status] || 0) + 1;
  assert.deepEqual(counts, { FAILED: 2, OPEN: 3, PASSED: 4 }, 'KPI phải đúng mọi trang');
});
await check('tạo có evidence persist đúng; invalid transition 422', async () => {
  const c = await api(pm, 'POST', `/api/projects/${pid}/qa-inspections`, { code: `${tag}-E1`, title_vi: 'T30 evidence', inspector: 'T Inspector', note: 'T30 bb', inspected_at: '2026-10-01' });
  assert.equal(c.status, 201, `create: got ${c.status}`);
  const row = (await owner.query('SELECT inspector, note, inspected_at::text d FROM qa_inspections WHERE id = $1', [c.data.id])).rows[0];
  assert.equal(row.inspector, 'T Inspector');
  assert.equal(row.note, 'T30 bb');
  assert.equal(row.d, '2026-10-01');
  const passed = (await owner.query("SELECT id FROM qa_inspections WHERE project_id = $1 AND status = 'PASSED' ORDER BY id LIMIT 1", [pid])).rows[0].id;
  const bad = await api(pm, 'PATCH', `/api/qa-inspections/${passed}`, { status: 'FAILED' });
  assert.equal(bad.status, 422, `PASSED→FAILED phải 422, got ${bad.status}`);
  assert.equal((await owner.query('SELECT status FROM qa_inspections WHERE id = $1', [passed])).rows[0].status, 'PASSED', '422 không được đổi row');
});
await check('vai trò cấm ghi 403 (nút đã ẩn ở UI)', async () => {
  const open = (await owner.query("SELECT id FROM qa_inspections WHERE project_id = $1 AND status = 'OPEN' ORDER BY id LIMIT 1", [pid])).rows[0].id;
  const r = await api(pmo, 'PATCH', `/api/qa-inspections/${open}`, { status: 'PASSED' });
  assert.equal(r.status, 403, `pmo ghi phải 403, got ${r.status}`);
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't30-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel QA VI/EN desktop/mobile (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
