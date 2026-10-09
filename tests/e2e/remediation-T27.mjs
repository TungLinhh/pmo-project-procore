// T27 — incidents/detail workspace. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T27 -- node tests/e2e/remediation-T27.mjs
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
const listSrc = readFileSync(join(ROOT, 'frontend/src/hq/Issues.jsx'), 'utf8');
const detailSrc = readFileSync(join(ROOT, 'frontend/src/hq/IssueDetail.jsx'), 'utf8');
const vi = readFileSync(join(ROOT, 'frontend/src/i18n/vi.js'), 'utf8');
const en = readFileSync(join(ROOT, 'frontend/src/i18n/en.js'), 'utf8');

check('B3 labels/create/filter/focus qua URL', () => {
  assert.ok(listSrc.includes('useSearchParams'), 'filter phải qua URL (back giữ)');
  assert.ok(listSrc.includes('focusId') && listSrc.includes('data-focus'), 'thiếu focus đúng dòng');
  assert.ok(listSrc.includes('scrollIntoView'), 'focus phải cuộn tới');
  assert.ok(listSrc.includes('issue-owner-filter') && listSrc.includes('issue-age-filter'), 'thiếu filter owner/age');
  assert.ok(!listSrc.includes("useState({ severity: '', status: ''"), 'filter không được reset khi back');
});
check('title dài ellipsis/tooltip, H1 wrap', () => {
  assert.ok(listSrc.includes('className="incident-title" title={issue.title}'), 'title list phải ellipsis + tooltip');
  assert.ok(/<h1 title=\{issue\.title\}[^>]*overflowWrap/.test(detailSrc), 'H1 detail phải wrap + tooltip');
});
check('detail: severity/status/owner nhãn nghiệp vụ, body/evidence/history', () => {
  assert.ok(detailSrc.includes('DETAIL_SEVERITY_KEY') && detailSrc.includes('DETAIL_STATUS_KEY'), 'thiếu nhãn nghiệp vụ');
  assert.ok(!detailSrc.includes('>{issue.severity}<') && !detailSrc.includes('>{issue.status}<'), 'còn mã thô');
  assert.ok(detailSrc.includes('iss.owner'), 'thiếu người xử lý');
  assert.ok(detailSrc.includes('directiveList') && detailSrc.includes('auditList'), 'thiếu evidence/history');
  assert.ok(!/method:\s*'PUT'|method:\s*'PATCH'/.test(detailSrc), 'không nút chuyển trạng thái giả (chưa có endpoint)');
});
check('invalid record DataState bản địa, không nút ghi/tải', () => {
  assert.ok(detailSrc.includes('id.err_not_found'), 'thiếu nhãn not-found bản địa');
  assert.ok(vi.includes("'id.err_not_found'") && en.includes("'id.err_not_found'"), 'thiếu i18n not-found');
  const branch = detailSrc.slice(detailSrc.indexOf('id.err_not_found') - 800, detailSrc.indexOf('id.err_not_found') + 400);
  assert.ok(branch.includes('DataState'), 'invalid phải DataState');
  assert.ok(!/onClick=\{[^}]*POST|Download|download/.test(branch), 'invalid không được có nút ghi/tải');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');
const pmId = (await owner.query("SELECT id FROM users WHERE tenant_id = $1 AND email = 'pm@hbg.com'", [tenant1])).rows[0].id;
const outsider = await login(`admin2-${nonce}@test.local`);

const title310 = `T27 ${nonce} ` + 'sự cố nghiêm trọng cần xử lý ngay '.repeat(14).slice(0, 300);
assert.ok(title310.length >= 310, `fixture title phải dài 310, got ${title310.length}`);
await check('create persist đúng SQL + audit + owner là người tạo', async () => {
  const r = await fetch(`${BASE}/api/projects/${pid}/issues`, {
    method: 'POST', headers: { Authorization: `Bearer ${pm}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ project_id: pid, title: title310, body: 'T27 body', category: 'QUALITY', severity: 'HIGH' }),
  });
  assert.equal(r.status, 200, `create: got ${r.status}`);
  const body = await r.json();
  const row = (await owner.query('SELECT title, body, severity, owner_user_id, status FROM issues WHERE id = $1', [body.id])).rows[0];
  assert.equal(row.title, title310, 'title phải persist đúng (kể cả 310 ký tự)');
  assert.equal(row.owner_user_id, pmId, 'owner phải là người tạo');
  assert.equal(row.status, 'OPEN');
  const audit = Number((await owner.query("SELECT count(*)::int n FROM audit_log WHERE resource_type = 'issue' AND resource_id = $1 AND action = 'CREATE'", [body.id])).rows[0].n);
  assert.ok(audit >= 1, 'thiếu audit CREATE');
  assert.equal(title310.length >= 310, true, `title phải dài 310, got ${title310.length}`);
});
await check('create thiếu title 400', async () => {
  const r = await fetch(`${BASE}/api/projects/${pid}/issues`, {
    method: 'POST', headers: { Authorization: `Bearer ${pm}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ project_id: pid }),
  });
  assert.equal(r.status, 400, `got ${r.status}`);
});
await check('endpoint chuyển trạng thái ma → từ chối, không ghi lén', async () => {
  const before = JSON.stringify((await owner.query('SELECT status FROM issues WHERE project_id = $1 ORDER BY id', [pid])).rows);
  for (const method of ['PUT', 'PATCH']) {
    const r = await fetch(`${BASE}/api/issues/1`, { method, headers: { Authorization: `Bearer ${pm}`, 'Content-Type': 'application/json' }, body: '{}' });
    // 403 fail-closed (không mapping) hoặc 404 đều đúng — miễn không ghi lén.
    assert.ok([403, 404].includes(r.status), `${method} phải từ chối, got ${r.status}`);
    assert.ok((r.headers.get('content-type') || '').includes('json'), 'phải JSON');
  }
  const after = JSON.stringify((await owner.query('SELECT status FROM issues WHERE project_id = $1 ORDER BY id', [pid])).rows);
  assert.equal(after, before, 'không được ghi lén');
});
await check('tenant khác 404 cả đọc lẫn tạo', async () => {
  const someId = (await owner.query('SELECT id FROM issues WHERE project_id = $1 ORDER BY id LIMIT 1', [pid])).rows[0].id;
  const g = await fetch(`${BASE}/api/issues/${someId}`, { headers: { Authorization: `Bearer ${outsider}` } });
  assert.equal(g.status, 404, `GET phải 404, got ${g.status}`);
  const c = await fetch(`${BASE}/api/projects/${pid}/issues`, {
    method: 'POST', headers: { Authorization: `Bearer ${outsider}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ project_id: pid, title: 'x' }),
  });
  assert.equal(c.status, 404, `POST phải 404, got ${c.status}`);
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't27-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('FOLLOWUP — endpoint gán/chuyển trạng thái issue + audit (ngoài file T27)');
console.log('UNVERIFIED — tràn 390px runtime + pixel VI/EN (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
