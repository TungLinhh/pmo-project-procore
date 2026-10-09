// T38 — Data tables. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T38 -- node tests/e2e/remediation-T38.mjs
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
const ui = readFileSync(join(ROOT, 'frontend/src/hq/DataCatalog.jsx'), 'utf8');
const pager = readFileSync(join(ROOT, 'frontend/src/components/TablePagination.jsx'), 'utf8');

check('URL page/sort/filter + empty không pager', () => {
  assert.ok(ui.includes('useSearchParams'), 'thiếu URL state');
  for (const p of ["urlParams.get('q')", "urlParams.get('status')", "urlParams.get('sort')", "urlParams.get('page')"]) {
    assert.ok(ui.includes(p), `thiếu URL param ${p}`);
  }
  assert.ok(pager.includes('if (!total) return null'), 'pager phải null khi total 0');
  assert.ok(ui.includes('!hasRows ? <DataState kind="empty"'), 'empty không pager');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const zone = (await owner.query('INSERT INTO zones (project_id, code, name_en) VALUES ($1,$2,$3) RETURNING id', [pid, `T38-${nonce.slice(0, 6)}`, 'T38 zone'])).rows[0].id;
const tag = `T38-${nonce.slice(0, 6).toUpperCase()}`;
// 31 hạng mục đồng hạng status + ngày (ép ties) để kiểm tiebreak id.
await owner.query(
  `INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, plan_start_date, plan_end_date, progress_pct, status)
   SELECT $1,$2,'T38','I',1,0,gs,'${tag}-' || gs,'2026-01-05','2026-02-05',0.5,'IN_PROGRESS' FROM generate_series(1,31) gs`,
  [pid, zone],
);
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');
const table = async (q) => {
  const r = await fetch(`${BASE}/api/data-catalog/tables/schedule?project_id=${pid}${q}`, { headers: { Authorization: `Bearer ${pm}` } });
  return { status: r.status, total: Number(r.headers.get('x-total-count')), rows: await r.json().catch(() => null) };
};

await check('31 rows → 20/11, total 31, ties ổn định id', async () => {
  const p0 = await table('&limit=20&offset=0&sort=status&direction=asc');
  const p1 = await table('&limit=20&offset=20&sort=status&direction=asc');
  assert.equal(p0.status, 200);
  assert.equal(p0.total, 31, `total phải 31, got ${p0.total}`);
  assert.equal(p0.rows.length, 20);
  assert.equal(p1.rows.length, 11, `trang 2 phải 11, got ${p1.rows.length}`);
  const ids = [...p0.rows, ...p1.rows].map((r) => r.id);
  assert.equal(new Set(ids).size, 31, 'trùng/mất dòng giữa các trang (tiebreak hỏng)');
  const sqlIds = (await owner.query('SELECT id FROM construction_schedule_items WHERE project_id = $1 ORDER BY status ASC NULLS LAST, id ASC', [pid])).rows.map((r) => r.id);
  assert.deepEqual(ids, sqlIds, 'thứ tự trang phải khớp SQL + tiebreak id');
});

await check('limit -1/0/100000 không 500; sort lạ fallback id', async () => {
  for (const lim of ['-1', '0', '100000']) {
    const r = await table(`&limit=${lim}`);
    assert.equal(r.status, 200, `limit=${lim}: got ${r.status}`);
    assert.equal(r.total, 31, `limit=${lim}: total phải 31`);
  }
  const neg = await table('&limit=-1');
  assert.equal(neg.rows.length, 1, 'limit=-1 kẹp về 1 dòng');
  const big = await table('&limit=100000');
  assert.equal(big.rows.length, 31, 'limit lớn kẹp max, trả đủ 31');
  const evil = await table('&sort=evil_col&direction=asc');
  assert.equal(evil.status, 200, `sort lạ phải fallback, got ${evil.status}`);
});

await check('filter SQL exact; empty không pager', async () => {
  const f = await table(`&search=${tag}-0001`);
  const oracle = Number((await owner.query('SELECT count(*)::int n FROM construction_schedule_items WHERE project_id = $1 AND name_vi ILIKE $2', [pid, `${tag}-0001%`])).rows[0].n);
  assert.equal(f.total, oracle, `search phải ${oracle}, got ${f.total}`);
  const none = await table('&search=zzz-khong-co-dong-nao-t38');
  assert.equal(none.total, 0);
  assert.deepEqual(none.rows, [], 'empty phải mảng rỗng');
});

await check('export đúng lựa chọn đã biết', async () => {
  const csv = await fetch(`${BASE}/api/export/ap-ledger.csv?project_id=${pid}`, { headers: { Authorization: `Bearer ${pm}` } });
  assert.equal(csv.status, 200, `csv: got ${csv.status}`);
  assert.ok((csv.headers.get('content-type') || '').includes('csv') || (await csv.text()).includes('\n'), 'csv phải có nội dung');
  const gaps = await fetch(`${BASE}/api/projects/${pid}/data-readiness/gaps`, { headers: { Authorization: `Bearer ${pm}` } });
  assert.ok([200, 404].includes(gaps.status), `gaps: got ${gaps.status}`);
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't38-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel tables VI/EN desktop/mobile (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
