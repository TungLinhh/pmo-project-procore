// T09 — UI nhập PO/nghiệm thu thật. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T09 -- node tests/e2e/remediation-T09.mjs
// UI modal là assertion tĩnh trên source đã sửa (đỏ trên HEAD: tự sinh PO- + PASS
// mặc định) + API chứng minh backend round-trip đúng input tay + build tmp.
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
const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const src = readFileSync(join(ROOT, 'frontend/src/hq/Materials.jsx'), 'utf8');

await check('không tự sinh PO / PASS mặc định', () => {
  assert.ok(!src.includes('PO-${'), 'còn tự sinh PO-${material_code}');
  assert.ok(!src.includes("acceptance_result: 'PASS'"), 'còn PASS mặc định');
});
await check('modal mở trước POST PO_ISSUED/ACCEPTED, blank + validation + cancel', () => {
  assert.ok(/next\.to === 'PO_ISSUED' \|\| next\.to === 'ACCEPTED'[\s\S]{0,300}setAdvanceTarget/.test(src), 'chưa mở modal trước POST');
  assert.ok(/po_number: '',[\s\S]{0,120}acceptance_result: ''/.test(src), 'form chưa blank');
  assert.ok(src.includes('mat.err_po_required') && src.includes('mat.err_result_required') && src.includes('mat.err_evidence_required'), 'thiếu validation');
  assert.ok(/mat-advance-cancel[\s\S]{0,200}setAdvanceTarget\(null\)/.test(src), 'cancel phải đóng không POST');
  assert.ok(/!advForm\.po_number\.trim\(\)[\s\S]{0,80}return/.test(src), 'thiếu PO chặn POST');
  assert.ok(/!advForm\.acceptance_result[\s\S]{0,80}return/.test(src), 'thiếu result chặn POST');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const code = `T09-SYN-${nonce.slice(0, 6).toUpperCase()}`;
await owner.query(
  "INSERT INTO materials (project_id, material_code, name_vi, procurement_status) VALUES ($1,$2,'T09 vat tu','MSB_APPROVED') ON CONFLICT DO NOTHING",
  [pid, code],
);
const mat = (await owner.query('SELECT id, procurement_status FROM materials WHERE project_id = $1 AND material_code = $2', [pid, code])).rows[0];

const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');
const transit = async (to, body) => {
  const cur = (await owner.query('SELECT procurement_status FROM materials WHERE id = $1', [mat.id])).rows[0].procurement_status;
  const r = await fetch(`${BASE}/api/materials/${mat.id}/lifecycle`, {
    method: 'POST', headers: { Authorization: `Bearer ${pm}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ to_status: to, expected_status: cur, ...body }),
  });
  const data = await r.json().catch(() => null);
  return { status: r.status, data };
};

await check('PO tay PO-SYN-001 persist đúng input', async () => {
  const r = await transit('PO_ISSUED', { po_number: 'PO-SYN-001' });
  assert.equal(r.status, 200, `got ${r.status}: ${JSON.stringify(r.data).slice(0, 160)}`);
  const row = (await owner.query('SELECT po_number FROM materials WHERE id = $1', [mat.id])).rows[0];
  assert.equal(row.po_number, 'PO-SYN-001', `không đúng input: ${row.po_number}`);
  assert.ok(!String(row.po_number).includes(code), 'PO không được suy từ material_code');
});
await check('FAIL tay + evidence persist đúng input', async () => {
  for (const to of ['IN_TRANSIT', 'DELIVERED']) {
    const r = await transit(to, {});
    assert.equal(r.status, 200, `${to}: got ${r.status}`);
  }
  const r = await transit('ACCEPTED', { acceptance_result: 'FAIL', note: 'T09 bien ban NT-01' });
  assert.equal(r.status, 200, `got ${r.status}: ${JSON.stringify(r.data).slice(0, 160)}`);
  const row = (await owner.query('SELECT acceptance_result, lifecycle_note FROM materials WHERE id = $1', [mat.id])).rows[0];
  assert.equal(row.acceptance_result, 'FAIL', `không đúng input: ${row.acceptance_result}`);
  assert.equal(row.lifecycle_note, 'T09 bien ban NT-01', `evidence sai: ${row.lifecycle_note}`);
});
await owner.end();

await check('nhãn VI/EN đầy đủ', () => {
  const vi = readFileSync(join(ROOT, 'frontend/src/i18n/vi.js'), 'utf8');
  const en = readFileSync(join(ROOT, 'frontend/src/i18n/en.js'), 'utf8');
  for (const k of ['mat.adv_po_title', 'mat.adv_accept_title', 'mat.adv_po_number', 'mat.adv_po_ph', 'mat.adv_delivery_date', 'mat.adv_result', 'mat.adv_result_ph', 'mat.adv_pass', 'mat.adv_fail', 'mat.adv_evidence', 'mat.adv_evidence_ph', 'mat.adv_confirm', 'mat.err_po_required', 'mat.err_result_required', 'mat.err_evidence_required']) {
    assert.ok(vi.includes(`'${k}': '`) && !vi.includes(`'${k}': ''`), `VI thiếu ${k}`);
    assert.ok(en.includes(`'${k}': '`) && !en.includes(`'${k}': ''`), `EN thiếu ${k}`);
  }
});
await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't09-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — click-modal pixel VI/EN (cần --ui serve build mới)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
