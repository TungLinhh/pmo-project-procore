// T14 — approval queue thống nhất total. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T14 -- node tests/e2e/remediation-T14.mjs
// UI queue là assertion tĩnh trên source đã sửa (đỏ trên HEAD: union overdue +
// fallback legacy im lặng); API chứng minh predicate/total/header exact.
import assert from 'node:assert/strict';
import { assertLocalized } from './support/localized-source.mjs';
import pg from 'pg';
import { readFileSync, existsSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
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
const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const src = readFileSync(`${ROOT}/frontend/src/governance/Approval.jsx`, 'utf8');

await check('queue SUBMITTED không union overdue ngoài trang', () => {
  assert.ok(!src.includes('materials.overdue(pid)'), 'còn union overdue vào queue duyệt');
  assert.ok(/subAll\?\.rows/.test(src), 'queue phải render đúng trang SUBMITTED');
});
await check('heading/label theo đúng status đã query', () => {
  for (const key of ['ap.shop_review', 'ap.material_submittal', 'g.approve', 'g.reject']) assertLocalized(src, key);
  assert.ok(src.includes('status=SUBMITTED'), 'heading actions must use the submitted queue');
  assert.ok(!/\? 'REVIEW'/.test(src), 'fallback REVIEW khác query SUBMITTED');
});
await check('chain-state lỗi hiện lỗi, không fallback legacy im lặng', () => {
  const i = src.indexOf('approvalState(id)');
  assert.ok(i > 0, 'thiếu approvalState');
  const block = src.slice(i, i + 900);
  assert.ok(/catch|thất bại|err_approve/.test(block), 'lỗi chain-state phải hiện');
  assert.ok(!/\.catch\(\(\) => null\)/.test(block), 'còn nuốt lỗi chain-state');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const tag = `T14-${nonce.slice(0, 6).toUpperCase()}`;
for (let k = 0; k < 31; k++) {
  await owner.query(
    "INSERT INTO material_submittals (project_id, submittal_code, status, submitted_date, sla_deadline) VALUES ($1,$2,'SUBMITTED',$3,$4)",
    [pid, `${tag}-S${k}`, day(-1), day(6)],
  );
}
for (let k = 0; k < 7; k++) {
  await owner.query(
    "INSERT INTO material_submittals (project_id, submittal_code, status, submitted_date, sla_deadline) VALUES ($1,$2,'DRAFT',$3,$4)",
    [pid, `${tag}-D${k}`, day(-10), day(-3)],
  );
}
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');
const page = async (limit, offset) => {
  const r = await fetch(`${BASE}/api/material-submittals?project_id=${pid}&status=SUBMITTED&limit=${limit}&offset=${offset}`, { headers: { Authorization: `Bearer ${pm}` } });
  return { status: r.status, total: Number(r.headers.get('x-total-count')), rows: await r.json() };
};
await check('31 SUBMITTED total 31, trang 20/11, không DRAFT', async () => {
  const p0 = await page(20, 0);
  const p1 = await page(20, 20);
  assert.equal(p0.status, 200);
  assert.equal(p0.total, 31, `total phải 31, got ${p0.total}`);
  assert.equal(p0.rows.length, 20);
  assert.equal(p1.rows.length, 11, `trang 2 phải 11, got ${p1.rows.length}`);
  for (const row of [...p0.rows, ...p1.rows]) assert.equal(row.status, 'SUBMITTED', `lọt ${row.status} vào queue`);
});
await check('approval-state id lạ 404 JSON (không crash)', async () => {
  const r = await fetch(`${BASE}/api/shop-drawings/999999/approval-state`, { headers: { Authorization: `Bearer ${pm}` } });
  assert.ok([403, 404].includes(r.status), `got ${r.status}`);
  assert.ok((r.headers.get('content-type') || '').includes('json'), 'phải JSON');
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't14-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
