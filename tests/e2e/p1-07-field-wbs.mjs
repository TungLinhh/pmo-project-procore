import '../tools/require-test-target.mjs';
// P1-07: /field/wbs là URL cũ → phải chuyển sang /field/material và GIỮ query.
//
// Bài cũ đọc chuỗi nguồn: `FieldStubs.jsx` phải chứa `projects.list()`. Như vậy nó
// đo màn WBS stub đã chết, không đo hành vi người dùng thấy: `App.jsx` đã redirect
// `/field/wbs` → `/field/material`. Hệ quả là bài vẫn xanh khi stub chết, và đỏ
// khi xoá đúng code chết. Bản này mở trình duyệt thật, đi vào URL cũ và khẳng
// định đích + query.
//
// Run: node scripts/with-test-db.mjs --task T83 -- node tests/e2e/p1-07-field-wbs.mjs
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { freePort, waitForServerOrDump } from './lib.mjs';

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); if (!cond) failures++; };

const DB = process.env.DATABASE_URL;
if (!DB) {
  console.error('DATABASE_URL required — chạy qua scripts/with-test-db.mjs');
  process.exit(2);
}

// Build ra thư mục tạm để không ghi vào frontend/dist của máy dev.
const dist = mkdtempSync(join(tmpdir(), 'p1-07-dist-'));
let srv;
let browser;
try {
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', dist, '--emptyOutDir'], { stdio: 'pipe', timeout: 300000 });

  const PORT = await freePort();
  const BASE = `http://127.0.0.1:${PORT}`;
  srv = spawn('node', ['backend/src/index.js'], {
    env: { ...process.env, DATABASE_URL: DB, PORT: String(PORT), FRONTEND_DIST_DIR: dist },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await waitForServerOrDump(BASE, srv);

  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  });
  const { token, user } = await login.json();
  const H = { Authorization: `Bearer ${token}` };
  const list = await fetch(BASE + '/api/projects', { headers: H }).then(r => r.json());
  ok(Array.isArray(list) && list.length > 0, `API smoke: projects list non-empty (got ${list.length})`);
  const projectId = list[0].id;
  const hier = await fetch(`${BASE}/api/projects/${projectId}/area-hierarchy`, { headers: H });
  ok(hier.status === 200, `API smoke: area-hierarchy still serves the planner → 200 (got ${hier.status})`);

  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(({ token, user }) => {
    localStorage.setItem('pmo_token', token);
    localStorage.setItem('pmo_user', JSON.stringify(user));
  }, { token, user });
  const page = await context.newPage();
  await page.goto(`${BASE}/field/wbs?project=${projectId}`);
  await page.waitForURL((url) => url.pathname === '/field/material', { timeout: 15000 });
  const landed = new URL(page.url());
  ok(landed.pathname === '/field/material', `/field/wbs redirects to /field/material (got ${landed.pathname})`);
  ok(landed.searchParams.get('project') === String(projectId), `redirect keeps ?project= (got "${landed.search}")`);
  // Đích thật sự render, không chỉ URL đổi.
  await page.locator('.field-card h2').first().waitFor({ timeout: 15000 });
  ok(true, 'material workspace renders after the redirect');
} finally {
  await browser?.close();
  if (srv) {
    srv.kill('SIGTERM');
    await new Promise(r => setTimeout(r, 1000));
  }
  rmSync(dist, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
