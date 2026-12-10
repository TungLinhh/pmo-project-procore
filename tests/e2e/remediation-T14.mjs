// T14 — approval queue thống nhất total. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T14 -- node tests/e2e/remediation-T14.mjs
// UI queue là assertion tĩnh trên source (đỏ trên HEAD cũ: union overdue +
// fallback legacy im lặng); API chứng minh predicate/total/header exact.
// Pha 9: shop drawing và material submittal là `submittals` v2 (type =
// SHOP_DRAWING | MATERIAL), queue duyệt đọc `/api/projects/:id/submittals`.
import assert from 'node:assert/strict';
import { assertLocalized } from './support/localized-source.mjs';
import vi from '../../frontend/src/i18n/vi.js';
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
const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const src = readFileSync(`${ROOT}/frontend/src/governance/Approval.jsx`, 'utf8');

await check('queue SUBMITTED không union overdue ngoài trang', () => {
  assert.ok(!/materials\.overdue|overdue\(pid\)/.test(src), 'còn union overdue vào queue duyệt');
  assert.ok(src.includes('shopPage.rows') && src.includes('subPage.rows'), 'queue phải render đúng trang server');
  assert.ok(src.includes('setCounts({ shop: shopPage.total, submittal: subPage.total'), 'đếm phải lấy total của chính trang đã query');
  assert.ok(src.includes('Math.ceil(counts[section.type] / PAGE)'), 'phân trang phải tính từ total server');
});
await check('heading/label theo đúng status đã query', () => {
  for (const key of ['ap.shop_review', 'ap.material_submittal', 'g.approve', 'g.reject']) assertLocalized(src, key);
  for (const q of ['type=SHOP_DRAWING&status_in=SUBMITTED,REVIEWING', 'type=MATERIAL&status_in=SUBMITTED,REVIEWING']) {
    assert.ok(src.includes(q), `queue phải query đúng trạng thái đang chờ (${q})`);
  }
  // Badge phải bám status của dòng: class nội suy, nội dung đi qua statusText
  // (đã dịch) thay vì in mã thô; statusText tra khoá theo chính status và
  // fallback về mã thô khi thiếu bản dịch. Không bám nhãn hiển thị cụ thể.
  assert.ok(/badge workflow-\$\{status\}/.test(src), 'badge class phải nội suy từ status của dòng');
  assert.ok(/\{statusText\(type, status\)\}/.test(src), 'badge phải hiện qua statusText(type, status)');
  const statusFn = src.slice(src.indexOf('const statusText'), src.indexOf('async function load'));
  assert.ok(statusFn, 'thiếu hàm statusText');
  assert.ok(/subm\.status\.\$\{status\}/.test(statusFn), 'statusText phải tra khoá subm.status.<status>');
  assert.ok(/t\(key\)/.test(statusFn), 'statusText phải dịch qua t(key)');
  assert.ok(/translated\s*===\s*key\s*\?\s*status\s*:\s*translated/.test(statusFn), 'statusText phải fallback về status thô khi thiếu bản dịch');
  assert.ok(!/\? 'REVIEW'/.test(src), 'fallback REVIEW khác query SUBMITTED');
  // Query chỉ lấy SUBMITTED/REVIEWING ⇒ mỗi status phải có bản dịch VI thật.
  for (const status of ['SUBMITTED', 'REVIEWING']) {
    const label = vi[`subm.status.${status}`];
    assert.equal(typeof label, 'string', `thiếu bản dịch VI subm.status.${status}`);
    assert.ok(label.trim(), `bản dịch VI rỗng cho subm.status.${status}`);
  }
});
await check('chain-state lỗi hiện lỗi, không fallback legacy im lặng', () => {
  const start = src.indexOf('async function currentLevel');
  assert.ok(start > 0, 'thiếu currentLevel đọc approval engine');
  const block = src.slice(start, src.indexOf('async function reviewSubmittal'));
  assert.ok(/detail\?\.approval\?\.current_level/.test(block), 'cấp đang chờ phải đọc từ approval engine');
  assert.ok(/throw new Error\(t\('ap\.err_no_instance'\)\)/.test(block), 'thiếu approval phải ném lỗi, không đoán cấp');
  assert.ok(!/\.catch\(\(\) => null\)/.test(src), 'còn nuốt lỗi chain-state');
  assert.ok(src.includes('{ error: e.message }') && src.includes('Lỗi: {detail.error}'), 'lỗi chain-state phải được hiện ra');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tag = `T14-${nonce.slice(0, 6).toUpperCase()}`;
let pid;
try {
  const project = (await owner.query('SELECT id, tenant_id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0];
  assert.ok(project?.id, 'thiếu marker project');
  pid = project.id;
  const creator = (await owner.query('SELECT id FROM users WHERE tenant_id = $1 ORDER BY id LIMIT 1', [project.tenant_id])).rows[0];
  assert.ok(creator?.id, 'thiếu user để làm created_by');
  for (let k = 0; k < 31; k++) {
    await owner.query(
      "INSERT INTO submittals (tenant_id, project_id, type, code, status, created_by) VALUES ($1,$2,'MATERIAL',$3,'SUBMITTED',$4)",
      [project.tenant_id, pid, `${tag}-S${k}`, creator.id],
    );
  }
  for (let k = 0; k < 7; k++) {
    await owner.query(
      "INSERT INTO submittals (tenant_id, project_id, type, code, status, created_by) VALUES ($1,$2,'MATERIAL',$3,'DRAFT',$4)",
      [project.tenant_id, pid, `${tag}-D${k}`, creator.id],
    );
  }
  const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
  })).json()).token;
  const pm = await login('pm@hbg.com');
  const page = async (limit, offset) => {
    const r = await fetch(`${BASE}/api/projects/${pid}/submittals?type=MATERIAL&status_in=SUBMITTED,REVIEWING&limit=${limit}&offset=${offset}`, { headers: { Authorization: `Bearer ${pm}` } });
    return { status: r.status, total: Number(r.headers.get('x-total-count')), rows: await r.json() };
  };
  await check('31 SUBMITTED total 31, trang 20/11, không DRAFT', async () => {
    const p0 = await page(20, 0);
    const p1 = await page(20, 20);
    assert.equal(p0.status, 200);
    assert.equal(p0.total, 31, `total phải 31, got ${p0.total}`);
    assert.equal(p0.rows.length, 20);
    assert.equal(p1.rows.length, 11, `trang 2 phải 11, got ${p1.rows.length}`);
    for (const row of [...p0.rows, ...p1.rows]) assert.ok(['SUBMITTED', 'REVIEWING'].includes(row.status), `lọt ${row.status} vào queue`);
  });
  await check('submittal id lạ 404 JSON (không crash)', async () => {
    const r = await fetch(`${BASE}/api/submittals/999999`, { headers: { Authorization: `Bearer ${pm}` } });
    assert.equal(r.status, 404, `got ${r.status}`);
    assert.ok((r.headers.get('content-type') || '').includes('json'), 'phải JSON');
  });
} finally {
  if (pid) {
    const deleted = await owner.query('DELETE FROM submittals WHERE project_id = $1 AND code LIKE $2 RETURNING id', [pid, `${tag}-%`]);
    const left = (await owner.query('SELECT count(*)::int n FROM submittals WHERE code LIKE $1', [`${tag}-%`])).rows[0].n;
    console.log(`cleanup: xoá ${deleted.rowCount} submittal, còn ${left}`);
  }
  await owner.end();
}

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't14-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
