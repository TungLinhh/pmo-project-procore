// T54 — Prove/delete two CSS only. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T54 -- node tests/e2e/remediation-T54.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync, cpSync, symlinkSync } from 'node:fs';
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
const GUARD_REL = 'scripts/check-dead-assets.mjs';
const guard = (args, cwd = ROOT, script = GUARD_REL) => {
  try {
    const out = execFileSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8', timeout: 120000 });
    return { status: 0, out };
  } catch (e) {
    return { status: e.status ?? 1, out: String(e.stdout ?? '') + String(e.stderr ?? '') };
  }
};

await check('synthetic consumer làm guard fail (import/HTML/doc)', async () => {
  const mkRepo = () => {
    const work = mkdtempSync(join(tmpdir(), 't54-guard-'));
    execSync('git init -q', { cwd: work });
    execSync('mkdir -p scripts', { cwd: work });
    writeFileSync(join(work, GUARD_REL), readFileSync(join(ROOT, GUARD_REL), 'utf8'));
    execSync('git add -A && git -c user.email=t@t -c user.name=t commit -qm init', { cwd: work });
    return work;
  };
  const work = mkRepo();
  const track = () => execSync('git add -A', { cwd: work });
  writeFileSync(join(work, 'src-evil.jsx'), ['import', "'../frontend/src/App.css';\n"].join(' '));
  track();
  let r = guard(['--json'], work);
  assert.notEqual(r.status, 0, 'import giả phải fail');
  assert.match(r.out, /CONSUMER|violations/, 'thiếu ledger');
  rmSync(join(work, 'src-evil.jsx'));
  writeFileSync(join(work, 'page.html'), '<link rel="stylesheet" href="App.css">\n');
  track();
  r = guard([], work);
  assert.notEqual(r.status, 0, 'HTML link giả phải fail');
  rmSync(join(work, 'page.html'));
  writeFileSync(join(work, 'DOC.md'), 'Giao diện dùng `frontend/src/App.css` stylesheet chính.\n');
  track();
  r = guard([], work);
  assert.notEqual(r.status, 0, 'doc feature giả phải fail');
  rmSync(work, { recursive: true, force: true });
});

await check('scan thật sạch + documented components còn', async () => {
  const r = guard(['--json']);
  assert.equal(r.status, 0, `guard phải xanh: ${r.out.slice(-500)}`);
  const j = JSON.parse(r.out);
  assert.equal(j.violations.length, 0, 'phải 0 consumer');
  assert.deepEqual(j.missingKeep, [], 'CursorTooltip phải còn');
  assert.ok(existsSync(join(ROOT, 'frontend/src/components/CursorTooltip.jsx')), 'CursorTooltip.jsx mất');
  // SubmittalHistory.jsx bị xoá có chủ đích ở Pha 9; legacy-retire.mjs canh việc đó.
  assert.ok(!existsSync(join(ROOT, 'frontend/src/components/SubmittalHistory.jsx')), 'SubmittalHistory.jsx đã nghỉ hưu, không được quay lại');
});

await check('xóa 2 CSS + build xanh + 0 import treo', async () => {
  for (const f of ['frontend/src/index.css', 'frontend/src/App.css']) {
    assert.ok(!existsSync(join(ROOT, f)), `${f} phải đã xóa (T54 xóa sau proof)`);
  }
  const out = mkdtempSync(join(tmpdir(), 't54-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
  const css = execSync('grep -rhoE "[A-Za-z0-9_.-]+\\.css" ' + join(out, 'index.html') + ' ' + join(out, 'assets') + ' 2>/dev/null || true', { encoding: 'utf8' });
  assert.ok(!css.includes('index.css') && !css.includes('App.css'), `bundle còn treo CSS chết: ${css.slice(0, 120)}`);
  rmSync(out, { recursive: true, force: true });
});

await check('10 workspaces computed styles không đổi (browser trước/sau)', async () => {
  const { chromium } = await import('playwright');
  const { spawn } = await import('node:child_process');
  const net = await import('node:net');
  const freePort = () => new Promise((resolve, reject) => {
    const tryOne = () => {
      const p = 35000 + Math.floor(Math.random() * 500);
      const s = net.default.connect({ host: '127.0.0.1', port: p }, () => { s.destroy(); tryOne(); });
      s.on('error', () => resolve(p));
      s.setTimeout(1500, () => { s.destroy(); resolve(p); });
    };
    setTimeout(() => reject(new Error('no port')), 15000);
    tryOne();
  });
  // Compare the current source with/without the removed CSS in an owned copy.
  // Stashing the shared worktree would discard concurrent edits during builds.
  const baseline = JSON.parse(readFileSync(join(ROOT, 'tests/fixtures/dead-css-baseline.json'), 'utf8'));
  const removedCss = new Map();
  assert.deepEqual(baseline.files.map(row => row.path).sort(), ['frontend/src/App.css', 'frontend/src/index.css']);
  for (const row of baseline.files) {
    const content = Buffer.from(row.content);
    assert.equal(createHash('sha256').update(content).digest('hex'), row.sha256);
    const gitBlob = createHash('sha1').update(Buffer.concat([Buffer.from(`blob ${content.length}\0`), content])).digest('hex');
    assert.equal(gitBlob, row.git_blob, 'Archived content must match the recorded Git blob');
    removedCss.set(row.path, content);
  }
  const beforeDir = mkdtempSync(join(tmpdir(), 't54-before-'));
  const sourceRoot = mkdtempSync(join(tmpdir(), 't54-source-'));
  const sourceFrontend = join(sourceRoot, 'frontend');
  cpSync(join(ROOT, 'frontend'), sourceFrontend, { recursive: true,
    filter: (path) => !/(?:^|\/)(?:node_modules|dist|\.env[^/]*)$/.test(path) });
  symlinkSync(join(ROOT, 'node_modules'), join(sourceRoot, 'node_modules'), 'dir');
  if (existsSync(join(ROOT, 'frontend/node_modules'))) symlinkSync(join(ROOT, 'frontend/node_modules'), join(sourceFrontend, 'node_modules'), 'dir');
  for (const [file, content] of removedCss) writeFileSync(join(sourceRoot, file), content);
  execFileSync('npm', ['run', 'build', '--', '--outDir', beforeDir, '--emptyOutDir=false'], { cwd: sourceFrontend, timeout: 300000, stdio: 'pipe' });
  assert.ok(existsSync(join(beforeDir, 'index.html')), 'thiếu build trước');
  for (const f of ['frontend/src/index.css', 'frontend/src/App.css']) {
    assert.ok(!existsSync(join(ROOT, f)), 'probe must leave the original worktree unchanged');
  }
  const afterDir = mkdtempSync(join(tmpdir(), 't54-after-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', afterDir, '--emptyOutDir=false'], { cwd: ROOT, encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  const serve = async (dir) => {
    const port = await freePort();
    const proc = spawn('npx', ['vite', 'preview', '--outDir', dir, '--port', String(port), '--strictPort'], { cwd: join(ROOT, 'frontend'), env: { ...process.env, VITE_API_PROXY_TARGET: BASE }, stdio: ['ignore', 'pipe', 'pipe'] });
    for (let i = 0; i < 60; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2000) });
        if (r.ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 1000));
    }
    return { port, proc };
  };
  const login = await (await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }) })).json();
  const routes = ['/hq', '/hq/attention', '/hq/progress', '/hq/shop', '/hq/materials', '/hq/payment', '/hq/assistant', '/hq/issues', '/hq/data', '/hq/settings/ai-models'];
  const capture = async (port) => {
    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript((j) => {
      localStorage.setItem('pmo_token', j.token);
      localStorage.setItem('pmo_user', JSON.stringify(j.user));
      localStorage.setItem('pmo_lang', 'vi');
    }, login);
    await context.addInitScript(() => { window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} }; });
    const page = await context.newPage();
    const me = await context.request.get(`http://127.0.0.1:${port}/api/me`, { headers: { Authorization: `Bearer ${login.token}` } });
    assert.equal(me.status(), 200, 'Preview must proxy to the authenticated scratch API');
    const out = {};
    for (const route of routes) {
      await page.goto(`http://127.0.0.1:${port}${route}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.locator('.shell').waitFor();
      await page.locator('h1').first().waitFor();
      await page.evaluate(() => document.fonts.ready);
      out[route] = await page.evaluate(() => {
        const cs = (sel, prop) => {
          const el = document.querySelector(sel);
          return el ? getComputedStyle(el)[prop] : 'n/a';
        };
        return { bodyBg: cs('body', 'backgroundColor'), shellCols: cs('.shell', 'gridTemplateColumns'), hFont: cs('.page-header h1, .page-header h2, h1', 'fontSize'), shellDisplay: cs('.shell', 'display') };
      });
    }
    await browser.close();
    return out;
  };
  const sA = await serve(beforeDir);
  const sB = await serve(afterDir);
  try {
    const [a, b] = [await capture(sA.port), await capture(sB.port)];
    for (const route of routes) {
      assert.deepEqual(b[route], a[route], `${route} styles đổi sau xóa`);
    }
    writeFileSync(join(ROOT, 'artifacts/remediation/dead-css-proof.json'), JSON.stringify({ status: 'PASS', baseline: baseline.files.map(({ content: _content, ...row }) => row), before: a, after: b, scope: '10 authenticated workspaces, four computed style properties each; not full pixel equivalence' }, null, 2));
    console.log('    (10 authenticated workspaces x 4 computed styles identical; archived Git blobs verified)');
  } finally {
    sA.proc.kill('SIGKILL');
    sB.proc.kill('SIGKILL');
    rmSync(beforeDir, { recursive: true, force: true });
    rmSync(afterDir, { recursive: true, force: true });
    rmSync(sourceRoot, { recursive: true, force: true });
  }
});

console.log('UNVERIFIED — pixel full-page review (ghi artifacts T61)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
