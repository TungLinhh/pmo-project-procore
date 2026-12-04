// T46 — Notifications/audit settings. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T46 -- node tests/e2e/remediation-T46.mjs
import assert from 'node:assert/strict';
import { assertLocalized } from './support/localized-source.mjs';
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
const center = readFileSync(join(ROOT, 'frontend/src/hq/NotificationCenter.jsx'), 'utf8');
const bell = readFileSync(join(ROOT, 'frontend/src/components/BellDropdown.jsx'), 'utf8');
const auditUi = readFileSync(join(ROOT, 'frontend/src/governance/AuditLog.jsx'), 'utf8');

check('entity-safe + bell labels + quick view duy nhất', () => {
  assert.ok(!center.includes('dangerouslySetInnerHTML') && !bell.includes('dangerouslySetInnerHTML'), 'cấm HTML thô');
  assert.ok(center.includes('notificationPreview(') && bell.includes('notificationPreview('), 'phải qua preview entity-safe');
  assert.ok(!bell.includes('`Tất cả (') && !bell.includes('`Chưa đọc ('), 'còn nhãn cứng');
  assert.ok(bell.includes("t('g.all')") && bell.includes("t('g.unread')"), 'thiếu nhãn bản địa');
  assert.ok(bell.includes('/hq/settings/notifications'), 'thiếu quick view trang chính');
});

check('audit KPI server + export/empty bản địa, không ISO', () => {
  assert.ok(auditUi.includes('{total ??'), 'KPI phải server total');
  assert.ok(!auditUi.includes('<div className="value">{rows.length}</div>'), 'còn KPI page.length');
  assertLocalized(auditUi, 'aud.export_csv');
  assert.ok(!auditUi.includes('>BEFORE<') && !auditUi.includes('>AFTER<') && !auditUi.includes('>Field changes:<'), 'còn EN cứng');
  assert.ok(auditUi.includes('formatApiDate(r.created_at)'), 'giờ phải localize');
  const vi = readFileSync(join(ROOT, 'frontend/src/i18n/vi.js'), 'utf8');
  const emptyHint = vi.match(/'aud\.empty_hint2': '([^']*)'/);
  assert.ok(emptyHint && emptyHint[1].length > 0, 'thiếu empty hint VI');
  // Empty không CTA giả ("thử transition" bấm được) — chỉ text hướng dẫn.
  const emptyBlock = auditUi.slice(auditUi.indexOf('aud.empty_hint2') - 200, auditUi.indexOf('aud.empty_hint2') + 200);
  assert.ok(!emptyBlock.includes('<button'), 'empty không được có nút giả');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const admin = await login('admin@hbg.com');
const pm = await login('pm@hbg.com');
const H = (t) => ({ Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' });
const pmId = (await owner.query("SELECT id FROM users WHERE tenant_id = $1 AND email = 'pm@hbg.com'", [tenant1])).rows[0].id;

await check('mark read SQL + bell unread -1 đúng một lần', async () => {
  const tag = `T46-${nonce.slice(0, 6).toUpperCase()}`;
  const c = await fetch(`${BASE}/api/notifications`, {
    method: 'POST', headers: H(admin),
    body: JSON.stringify({ title: `${tag} <b>HTML</b>`, body: `${tag} <script>alert(1)</script>`, user_ids: [pmId], severity: 'info' }),
  });
  assert.equal(c.status, 200, `tao thong bao: got ${c.status} ${(await c.text()).slice(0, 120)}`);
  const list0 = await (await fetch(`${BASE}/api/notifications?unread_only=1`, { headers: H(pm) })).json();
  const mine = list0.find((n) => String(n.title).includes(tag));
  assert.ok(mine, 'thieu thong bao moi');
  assert.ok(String(mine.body).includes('<script>'), 'server giữ nguyên text (client escape khi render)');
  const u0 = list0.filter((n) => !n.read_at).length;
  const m1 = await fetch(`${BASE}/api/notifications/${mine.id}/read`, { method: 'POST', headers: H(pm) });
  assert.equal(m1.status, 200, `mark read: got ${m1.status}`);
  const sql = (await owner.query('SELECT read_at FROM notifications WHERE id = $1', [mine.id])).rows[0];
  assert.ok(sql.read_at, 'SQL read_at chưa set');
  const list1 = await (await fetch(`${BASE}/api/notifications?unread_only=1`, { headers: H(pm) })).json();
  assert.equal(list1.filter((n) => !n.read_at).length, u0 - 1, 'unread phải -1 đúng một lần');
  await fetch(`${BASE}/api/notifications/${mine.id}/read`, { method: 'POST', headers: H(pm) });
  const list2 = await (await fetch(`${BASE}/api/notifications?unread_only=1`, { headers: H(pm) })).json();
  assert.equal(list2.filter((n) => !n.read_at).length, u0 - 1, 'mark lần 2 phải idempotent');
});

await check('audit 31 rows 20/11 + export CSV/JSON đúng filter', async () => {
  const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0].id;
  await owner.query(`INSERT INTO audit_log (tenant_id, user_id, action, resource_type, resource_id, context) SELECT $1, $2, 'T46_PROBE', 't46probe', gs, $3 FROM generate_series(1,31) gs`, [tenant1, pmId, JSON.stringify({ project_id: pid })]);
  const p0 = await fetch(`${BASE}/api/audit?resource_type=t46probe&limit=20&offset=0`, { headers: H(pm) });
  const p1 = await fetch(`${BASE}/api/audit?resource_type=t46probe&limit=20&offset=20`, { headers: H(pm) });
  assert.equal(p0.status, 200, `audit p0: got ${p0.status}`);
  assert.equal(Number(p0.headers.get('x-total-count')), 31, `total phải 31`);
  assert.equal((await p0.json()).length, 20);
  assert.equal((await p1.json()).length, 11, 'trang 2 phải 11');
  const csv = await fetch(`${BASE}/api/audit/export?format=csv&resource_type=t46probe`, { headers: H(pm) });
  assert.equal(csv.status, 200, `export csv: got ${csv.status}`);
  const text = await csv.text();
  assert.ok(text.includes('t46probe'), 'csv phải đúng filter');
  assert.equal(text.split('\n').filter((l) => l.includes('t46probe')).length, 31, 'csv phải đủ 31 dòng filter');
  const js = await fetch(`${BASE}/api/audit/export?format=json&resource_type=t46probe`, { headers: H(pm) });
  assert.equal(js.status, 200, `export json: got ${js.status}`);
  const arr = await js.json();
  assert.equal((Array.isArray(arr) ? arr : arr.rows || []).length, 31, 'json phải đủ 31');
  const noauth = await fetch(`${BASE}/api/audit?resource_type=t46probe&limit=5`);
  assert.equal(noauth.status, 401, `thiếu auth phải 401, got ${noauth.status}`);
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't46-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel notifications/audit VI/EN (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
