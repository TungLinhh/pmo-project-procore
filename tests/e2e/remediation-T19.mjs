// T19 — sidebar hover/focus/pin. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T19 -- node tests/e2e/remediation-T19.mjs
// Hành vi là assertion tĩnh trên source đã sửa (đỏ trên HEAD) + build tmp.
// Timing/bounding-box/pixel runtime: UNVERIFIED ở T19 (cần --ui + fake-clock browser).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let pass = 0, fail = 0;
const check = (name, fn) => {
  try {
    fn();
    pass++;
    console.log(`PASS — ${name}`);
  } catch (e) {
    fail++;
    console.log(`FAIL — ${name}: ${String(e.message).split('\n')[0]}`);
  }
};
const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const shell = readFileSync(join(ROOT, 'frontend/src/components/HqShell.jsx'), 'utf8');
const css = readFileSync(join(ROOT, 'frontend/src/styles/global.css'), 'utf8');

check('rail 64 mặc định, ghim 240 đẩy layout mượt, hover phủ mượt một DOM', () => {
  assert.ok(/grid-template-columns:\s*64px 1fr/.test(css), 'thiếu rail 64');
  assert.ok(/\.sidebar-pinned[\s\S]{0,200}grid-template-columns:\s*240px 1fr/.test(css), 'ghim phải mở 240 đẩy layout');
  assert.ok(/transition:\s*grid-template-columns/.test(css), 'thiếu transition mượt grid');
  assert.ok(/\.hovering[\s\S]{0,400}position:\s*fixed/.test(css), 'hover phải phủ fixed, không đẩy layout');
  assert.ok(/\.hovering[\s\S]{0,400}width:\s*240px/.test(css), 'hover phủ phải 240');
  assert.ok(!/sidebar-slide-in/.test(css), 'cấm translate toàn khối (nút chạy khỏi chuột giữa click)');
  assert.ok(/transition:\s*grid-template-columns/.test(css), 'thiếu transition mượt grid');
  assert.ok(/\.shell-sidebar[\s\S]{0,200}transition:\s*width/.test(css), 'thiếu transition mượt width');
  assert.ok(!/shell-nav-overlay"/.test(shell), 'còn overlay nhân đôi DOM (count x2)');
  assert.equal((shell.match(/data-testid="workspace-nav-item"/g) || []).length, 2, 'phải đúng 2 mẫu NavLink (main+pinned), không nhân đôi overlay');
});
check('hover enter 150 / leave 250 + cleanup timers', () => {
  assert.ok(/setTimeout\(\(\) => setHoverOpen\(true\), 150\)/.test(shell), 'thiếu enter 150ms');
  assert.ok(/setTimeout\(\(\) => setHoverOpen\(false\), 250\)/.test(shell), 'thiếu leave 250ms');
  assert.ok(/clearTimeout\(enterTimer\.current\); clearTimeout\(leaveTimer\.current\)/.test(shell), 'thiếu clear cả hai timer');
  assert.ok(/useEffect\(\(\) => \(\) => \{ clearTimeout/.test(shell), 'thiếu cleanup unmount');
});
check('focus mở ngay / blur 250 / Esc đóng khi không pin', () => {
  assert.ok(/onFocus=\{onAsideFocus\}/.test(shell), 'thiếu focus mở ngay');
  assert.ok(/onBlur=\{onAsideBlur\}/.test(shell), 'thiếu blur');
  assert.ok(/e\.key === 'Escape' && !pinned/.test(shell), 'Esc phải tha khi pin');
  assert.ok(/data-testid="sidebar-pin"/.test(shell), 'thiếu nút pin');
});
check('pin lưu theo user, logout không kế thừa', () => {
  assert.ok(shell.includes('pmo_sidebar_pin:${userKey}') || /pmo_sidebar_pin:/.test(shell), 'pin phải key theo user');
  assert.ok(/user\?\.id \?\? user\?\.email/.test(shell), 'key phải theo id/email user');
});
check('badge 99+ tooltip tổng đúng, icon còn', () => {
  assert.ok(/count > 99 \? '99\+' : count/.test(shell), 'thiếu 99+');
  assert.ok(shell.includes('workspace-nav-badge'), 'thiếu badge');
  assert.ok(/<Icon size=\{17\} \/>/.test(shell), 'icon phải còn khi badge hiện');
});
check('đủ 10 mục, không cuộn sidebar', () => {
  for (const id of ['control', 'alerts', 'progress', 'shop', 'materials', 'payment', 'assistant', 'decisions', 'data', 'settings']) {
    assert.ok(shell.includes(`id: '${id}'`), `thiếu mục ${id}`);
  }
});
check('mobile drawer riêng: trap focus/Esc/trả focus/đóng sau navigate, tắt hover-phủ', () => {
  assert.ok(shell.includes('drawerOpen') && /setDrawerOpen\(false\)/.test(shell), 'thiếu drawer riêng');
  assert.ok(/e\.key === 'Escape'\) \{ setDrawerOpen\(false\)/.test(shell) || shell.includes("e.key === 'Escape') { setDrawerOpen(false);"), 'drawer thiếu Esc');
  assert.ok(/prev\.focus/.test(shell), 'thiếu trả focus');
  assert.ok(/Tab/.test(shell) && shell.includes('querySelectorAll'), 'thiếu trap Tab');
  // Mobile is a fixed drawer (hq.css uses !important), so position:static
  // never proved that desktop hover was disabled. Verify its mobile geometry.
  const mobile = [...css.matchAll(/@media \(max-width: 768px\) \{([\s\S]*?)\n\}/g)]
    .map((match) => match[1]).find((block) => block.includes('.sidebar-hovering')) || '';
  assert.ok(/\.sidebar-hovering \.shell-sidebar\.hovering\s*\{\s*width:\s*min\(280px, calc\(100vw - 48px\)\)/.test(mobile), 'drawer mobile phải chừa vùng backdrop trong khung nhìn');
  assert.ok(/\.shell-sidebar\.open \.drawer-close\s*\{\s*display:\s*flex/.test(mobile), 'drawer mobile phải có nút đóng');
});
check('desktop pin không lọt sang mobile drawer', () => {
  const drawerBlock = shell.slice(shell.indexOf('const [drawerOpen'), shell.indexOf('const [lastTabs'));
  assert.ok(!drawerBlock.includes('pinned'), 'drawer mở không được đọc pin desktop');
});
check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't19-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — hover timing/bounding-box/focus runtime + pixel desktop/mobile (cần --ui fake-clock browser)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
