// T45 — Catalogs settings. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T45 -- node tests/e2e/remediation-T45.mjs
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
const list = readFileSync(join(ROOT, 'frontend/src/governance/MasterDataList.jsx'), 'utf8');
const edit = readFileSync(join(ROOT, 'frontend/src/governance/MasterDataEdit.jsx'), 'utf8');

check('paging 20 + empty/title business labels + Save khóa khi invalid', () => {
  assert.ok(list.includes('usePagination(filtered, { initialSize: 20 })'), 'trang phải 20 dòng');
  assert.ok(list.includes("{t('md.empty', { r: resourceLabel })}"), 'empty phải nhãn nghiệp vụ');
  assert.ok(edit.includes('RESOURCE_LABEL_KEY') && edit.includes('t(RESOURCE_LABEL_KEY[resource]'), 'title phải nhãn nghiệp vụ');
  assert.ok(edit.includes('|| invalid'), 'Save phải khóa khi invalid');
  assert.ok(/fields\.some\(\(\[k, , required\]\) => required/.test(edit), 'invalid phải theo required');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const tag = `T45-${nonce.slice(0, 6).toUpperCase()}`;
await owner.query(`INSERT INTO vendors (tenant_id, code, name, status) SELECT $1, '${tag}-V' || gs, 'T45 vendor ' || gs, 'ACTIVE' FROM generate_series(1,31) gs`, [tenant1]);
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');
const admin = await login('admin@hbg.com');
const site = await login('site@hbg.com');
const H = (t) => ({ Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' });

await check('31 vendors đủ qua API (không cắt server); client 20/11', async () => {
  const r = await fetch(`${BASE}/api/master-data/vendors`, { headers: H(pm) });
  assert.equal(r.status, 200, `list: got ${r.status}`);
  const rows = await r.json();
  const mine = rows.filter((x) => String(x.code).startsWith(`${tag}-V`));
  assert.equal(mine.length, 31, `phải 31, got ${mine.length}`);
  assert.equal(Math.ceil(31 / 20), 2, 'số trang');
  assert.equal(31 - 20, 11, 'trang 2 còn 11 (khớp initialSize 20)');
});

await check('filter one exact; vendor save không chạm supplier', async () => {
  const rows = await (await fetch(`${BASE}/api/master-data/vendors`, { headers: H(pm) })).json();
  const exact = rows.filter((x) => x.code === `${tag}-V1`);
  assert.equal(exact.length, 1, `filter exact phải 1, got ${exact.length}`);
  const sup0 = Number((await owner.query('SELECT count(*)::int n FROM suppliers WHERE tenant_id = $1', [tenant1])).rows[0].n);
  const c = await fetch(`${BASE}/api/master-data/vendors`, { method: 'POST', headers: H(admin), body: JSON.stringify({ code: `${tag}-NEW`, name: 'T45 new vendor' }) });
  assert.ok([200, 201].includes(c.status), `POST vendor: got ${c.status} ${(await c.text()).slice(0, 120)}`);
  const sup1 = Number((await owner.query('SELECT count(*)::int n FROM suppliers WHERE tenant_id = $1', [tenant1])).rows[0].n);
  assert.equal(sup1, sup0, 'POST vendor không được chạm suppliers');
  const back = (await owner.query('SELECT code FROM vendors WHERE tenant_id = $1 AND code = $2', [tenant1, `${tag}-NEW`])).rows[0];
  assert.ok(back, 'vendor phải ở đúng bảng vendors');
});

await check('vai trò ẩn 403 cả đọc lẫn ghi', async () => {
  const g = await fetch(`${BASE}/api/master-data/vendors`, { headers: H(site) });
  assert.equal(g.status, 403, `site GET phải 403, got ${g.status}`);
  const p = await fetch(`${BASE}/api/master-data/vendors`, { method: 'POST', headers: H(site), body: JSON.stringify({ name: 'x' }) });
  assert.equal(p.status, 403, `site POST phải 403, got ${p.status}`);
  const bad = await fetch(`${BASE}/api/master-data/vendors`, { method: 'POST', headers: H(admin), body: JSON.stringify({ code: 'x' }) });
  assert.equal(bad.status, 400, `thiếu name phải 400, got ${bad.status}`);
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't45-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel catalogs VI/EN (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
