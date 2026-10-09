// T44 — Approval rules/users settings. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T44 -- node tests/e2e/remediation-T44.mjs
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
const chain = readFileSync(join(ROOT, 'frontend/src/governance/ChainConfig.jsx'), 'utf8');
const vi = readFileSync(join(ROOT, 'frontend/src/i18n/vi.js'), 'utf8');
const en = readFileSync(join(ROOT, 'frontend/src/i18n/en.js'), 'utf8');

check('business names + B5 labels, technical chỉ trong details', () => {
  assert.ok(chain.includes('resourceLabel(c.resource_type)'), 'resource phải business name');
  assert.ok(chain.includes("t('cc.level_title')") || chain.includes('cc.level_title'), 'thiếu Cấp duyệt');
  assert.ok(!chain.includes('<i>default</i>'), 'còn default thô');
  assert.ok(!chain.includes("'+ Level'") && !chain.includes('>+ Level<'), 'còn nút Level cứng');
  assert.ok(!chain.includes('`L${l.level}:${l.role}`'), 'còn L1:PM thô');
  assert.ok(vi.includes("'cc.empty_chains': 'Chưa cấu hình tuyến nhiều cấp; đang dùng một cấp'"), 'VI sai nhãn B5');
  assert.ok(en.includes("'cc.empty_chains': 'No multi-level chain configured; single-level approval applies'"), 'EN sai nhãn B5');
  assert.ok(vi.includes("'cc.lbl_default_tenant': 'Toàn tổ chức'") && en.includes("'cc.lbl_default_tenant': 'Organization-wide'"), 'thiếu Toàn tổ chức');
  assert.ok(vi.includes("'cc.res.shop_drawing'") && en.includes("'cc.res.shop_drawing'"), 'thiếu resource names');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const admin = await login('admin@hbg.com');
const site = await login('site@hbg.com');
const H = (t) => ({ Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' });

await check('chain 2 nấc persist đúng actors; CEO reachable', async () => {
  const c = await fetch(`${BASE}/api/approval-chains`, {
    method: 'POST', headers: H(admin),
    body: JSON.stringify({ department_id: null, resource_type: 'shop_drawing', levels: [{ level: 1, role: 'PM' }, { level: 2, role: 'CEO' }] }),
  });
  assert.ok([200, 201].includes(c.status), `tạo chain: got ${c.status} ${(await c.text()).slice(0, 120)}`);
  const list = await (await fetch(`${BASE}/api/approval-chains?resource_type=shop_drawing`, { headers: H(admin) })).json();
  const mine = list.find((x) => (x.levels || []).length === 2);
  assert.ok(mine, 'thiếu chain 2 nấc');
  assert.deepEqual(mine.levels.map((l) => `${l.level}:${l.role}`), ['1:PM', '2:CEO']);
  // CEO flag (pmo+is_ceo) thỏa nấc CEO — không đổi nghĩa CEO.
  const ceo = await login('ceo@hbg.com');
  const me = await (await fetch(`${BASE}/api/auth/me`, { headers: H(ceo) })).json();
  assert.ok(me.user?.is_ceo && me.user?.role === 'pmo', 'CEO phải là pmo+is_ceo');
});

await check('site không sửa chain/users; cycle 422; reassign audit', async () => {
  const s1 = await fetch(`${BASE}/api/approval-chains`, { method: 'POST', headers: H(site), body: JSON.stringify({ resource_type: 'shop_drawing', levels: [{ level: 1, role: 'PM' }] }) });
  assert.equal(s1.status, 403, `site tạo chain phải 403, got ${s1.status}`);
  const pmId = (await owner.query("SELECT id FROM users WHERE tenant_id = $1 AND email = 'pm@hbg.com'", [tenant1])).rows[0].id;
  const s2 = await fetch(`${BASE}/api/admin/users/${pmId}`, { method: 'PATCH', headers: H(site), body: JSON.stringify({ department_id: null }) });
  assert.equal(s2.status, 403, `site gán dept phải 403, got ${s2.status}`);
  const mk = async (code, parent) => (await (await fetch(`${BASE}/api/master-data/departments`, { method: 'POST', headers: H(admin), body: JSON.stringify({ code, name_vi: code, ...(parent ? { parent_id: parent } : {}) }) })).json());
  const a = await mk(`T44A-${nonce.slice(0, 6).toUpperCase()}`);
  const b = await mk(`T44B-${nonce.slice(0, 6).toUpperCase()}`, a.id);
  const cyc = await fetch(`${BASE}/api/master-data/departments/${a.id}`, { method: 'PATCH', headers: H(admin), body: JSON.stringify({ parent_id: b.id }) });
  assert.equal(cyc.status, 422, `cycle phải 422, got ${cyc.status}`);
  const mv = await fetch(`${BASE}/api/admin/users/${pmId}`, { method: 'PATCH', headers: H(admin), body: JSON.stringify({ department_id: b.id }) });
  assert.equal(mv.status, 200, `reassign: got ${mv.status}`);
  const reassign = (await owner.query('SELECT department_id FROM users WHERE id = $1', [pmId])).rows[0];
  assert.equal(reassign.department_id, b.id, 'reassign phải persist');
  const trail = (await owner.query("SELECT \"before\", \"after\" FROM audit_log WHERE resource_type = 'user' AND resource_id = $1 ORDER BY id DESC LIMIT 1", [pmId])).rows[0];
  assert.ok(trail, 'thiếu audit reassign');
  assert.ok(JSON.stringify(trail.after).includes(String(b.id)), 'audit phải ghi dept mới');
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't44-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel settings VI/EN (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
