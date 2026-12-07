// T20 — tabs sâu và breadcrumb. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T20 -- node tests/e2e/remediation-T20.mjs
// URL hợp đồng là assertion tĩnh trên source đã sửa (đỏ trên HEAD) + API
// unauthorized + build tmp. Back/forward/focus runtime: UNVERIFIED (cần --ui).
import assert from 'node:assert/strict';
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
const app = readFileSync(join(ROOT, 'frontend/src/App.jsx'), 'utf8');
const shell = readFileSync(join(ROOT, 'frontend/src/components/HqShell.jsx'), 'utf8');
const tabs = readFileSync(join(ROOT, 'frontend/src/components/WorkspaceTabs.jsx'), 'utf8');

await check('old aliases giữ project/query, không redirect API', () => {
  assert.ok(/pathname: '\/field\/material', search: location\.search/.test(app), 'wbs phải giữ query');
  assert.ok(app.includes('location.search') , 'alias phải giữ search');
  assert.ok(!/to=\{?['"]\/api\//.test(app) && !app.includes('Navigate to="/api'), 'cấm redirect API');
  assert.ok(!app.includes("to=\"/field/material\" replace") || app.includes('FieldWbs'), 'wbs cũ mất query');
});
await check('explicit URL thắng last-tab; project giữ trên tab', () => {
  assert.ok(/availableTabs\.some\(\(tab\) => tab\.to === remembered\) \? remembered : availableTabs\[0\]/.test(shell), 'thiếu remembered-then-first');
  assert.ok(shell.includes('`${tab.to}?project=${projectId}`'), 'tab phải giữ project');
  assert.ok(shell.includes('rememberTab(activeWorkspace.id, tab.originalTo)'), 'nhớ tab theo user');
});
await check('một breadcrumb workspace›tab, không lặp H1', () => {
  assert.ok(shell.includes('data-testid="workspace-breadcrumb"'), 'thiếu breadcrumb');
  const crumb = shell.slice(shell.indexOf('workspace-breadcrumb'), shell.indexOf('workspace-breadcrumb') + 1200);
  assert.ok(!/<h1/.test(crumb), 'breadcrumb không được chứa H1');
  assert.ok(crumb.includes('activeTab'), 'breadcrumb phải tới tab đang mở');
});
await check('tabs giữ query qua NavLink', () => {
  assert.ok(tabs.includes('to={tab.to}'), 'tab link phải giữ nguyên to (kèm query)');
  assert.ok(tabs.includes('data-testid="workspace-tabs"'), 'thiếu testid tabs');
});
await check('settings URL lạ vai trò bị chặn ở UI + API', () => {
  const settings = readFileSync(join(ROOT, 'frontend/src/governance/Settings.jsx'), 'utf8');
  assert.ok(settings.includes('!allowed'), 'settings phải gate URL trực tiếp');
  assert.ok(settings.includes('DataState'), 'gate phải render DataState');
});

const BASE = process.env.BASE_URL;
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
await check('site gõ URL admin bị backend 403', async () => {
  const site = await login('site@hbg.com');
  const r = await fetch(`${BASE}/api/admin/users`, { headers: { Authorization: `Bearer ${site}` } });
  assert.equal(r.status, 403, `got ${r.status}`);
});
// B16 (từ bài legacy approval-chain): danh sách user của admin không được lộ password_hash.
// Đây là bất biến bảo mật không bài v2 nào khác phủ; kiểm MỌI phần tử, không chỉ
// phần tử đầu, và đòi mảng không rỗng để khẳng định không xanh vì danh sách trống.
await check('admin user list không lộ password_hash (B16)', async () => {
  const admin = await login('admin@hbg.com');
  const r = await fetch(`${BASE}/api/admin/users`, { headers: { Authorization: `Bearer ${admin}` } });
  assert.equal(r.status, 200, `got ${r.status}`);
  const users = await r.json();
  assert.ok(Array.isArray(users) && users.length > 0, `danh sách user rỗng: ${JSON.stringify(users).slice(0, 80)}`);
  for (const u of users) assert.ok(!('password_hash' in u), `user ${u.id} lộ password_hash`);
});
await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't20-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});
console.log('UNVERIFIED — back/forward focus + reload-tab pixel (cần --ui browser)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
