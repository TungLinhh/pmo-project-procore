#!/usr/bin/env node
import '../tests/tools/require-test-target.mjs';
// Disposable release gate: API, authorization, transaction, Control Layer,
// AI progress, browser smoke, lint/build and schema audit.
// It never runs SSO (explicitly out of scope) and never prints secrets.
import { spawn } from 'node:child_process';
import { writeFileSync, unlinkSync, readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

import { release as releaseTests, releaseAiConditional } from '../tests/e2e/manifest.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

// --help / --dry-run: chứng minh gate đọc danh sách từ manifest mà không chạy
// (gate đầy đủ mất hàng giờ).
const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log(`release-gate: cổng phát hành trên scratch DB (${releaseTests.length} mục e2e + các bước lint/build/audit).
  --help      in trợ giúp này
  --dry-run   in danh sách bài e2e (tests/e2e/manifest.mjs) rồi thoát, không spawn gì
  RELEASE_RUN_AI=1 bật mục AI có điều kiện: ${releaseAiConditional.join(', ')}`);
  process.exit(0);
}
if (args.includes('--dry-run')) {
  console.log(JSON.stringify({ release: releaseTests.length, aiConditional: releaseAiConditional, tests: releaseTests }, null, 2));
  process.exit(0);
}

// Chặn chạy hai gate cùng lúc, bằng khoá PID chứ không bằng `pgrep -f`.
//
// `pgrep -f 'release-gate'` báo động giả: nó khớp **mọi** tiến trình có chuỗi đó
// trong dòng lệnh, kể cả chính `bash -c` đang gọi gate — nên bản thứ hai luôn bị
// chặn oan. Đã thử và thấy đúng như vậy. Khoá PID chỉ nhận diện tiến trình thật.
//
// Vì sao cần: cổng `port` là của riêng gate này, nên bản thứ hai đâm cổng bản thứ
// nhất rồi `SIGTERM` tiến trình của nó; suite đang chạy báo
// `ECONNREFUSED 127.0.0.1:<port>` — trông y hệt hồi quy mã nguồn nhưng không
// phải, và suite bị giết giữa chừng thì để lại dữ liệu rò trong DB demo.
//
// Đã xảy ra hai lần trong một buổi, cả hai do chạy nền song song.
const LOCK = '/tmp/opencode/release-gate.lock';
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
let held = false;
try {
  mkdirSync('/tmp/opencode', { recursive: true });
  let holder = null;
  try { holder = Number(readFileSync(LOCK, 'utf8').trim()); } catch { /* chưa có khoá */ }
  if (holder && holder !== process.pid && alive(holder)) {
    console.error(`DỪNG: release-gate khác đang chạy (pid ${holder}).`);
    console.error(`Cổng ${port} dùng chung — chạy song song sẽ giết server của nhau và để lại dữ liệu rò.`);
    console.error('Chờ bản kia xong, hoặc nếu chắc nó đã chết: rm ' + LOCK);
    process.exit(2);
  }
  writeFileSync(LOCK, String(process.pid));
  held = true;
} catch { /* không ghi được khoá thì vẫn chạy — tốt hơn là chặn oan */ }
// Nhả khoá khi tiến trình kết thúc.
// Phải bắt SIGTERM/SIGINT **tường minh**: `process.on('exit')` KHÔNG chạy khi bị
// tín hiệu tắt, nên chỉ dựa vào nó thì gate bị `timeout` hay Ctrl-C sẽ để lại khoá
// cũ. Đã kiểm: `timeout 90` làm khoá còn nguyên.
//
// Dù khoá cũ cũng không chặn vĩnh viễn — lần chạy sau thấy pid đã chết thên chiếm
// khoá. Nhưng để lại rác thì thông báo "đang chạy" hiện ra với một pid chết, gây
// hiểu nhầm là gate còn sống.
const release = () => { if (!held) return; held = false; try { unlinkSync(LOCK); } catch { /* đã bị xoá tay */ } };
process.on('exit', release);
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => { release(); process.exit(1); });
const port = Number(process.env.RELEASE_GATE_PORT || 3147);
const base = `http://127.0.0.1:${port}`;
const reportPath = process.env.RELEASE_GATE_REPORT || '/tmp/opencode/release-gate.json';
const db = process.env.DATABASE_URL || 'postgresql://pmo_user:pmo_dev_pwd@127.0.0.1:5433/pmo';
const serverEnv = {
  ...process.env,
  DATABASE_URL: db,
  PORT: String(port),
  LOGIN_RATE_MAX: '1000',
  AI_RATE_MAX: '1000',
  AI_MONTHLY_CAP_USD: '20',
  AI_MOCK: '0',
};
const started = new Date().toISOString();
const results = [];
let server;

const run = (label, command, args, env = {}, timeoutMs = 20 * 60 * 1000) => new Promise((resolve, reject) => {
  const t0 = Date.now();
  console.log(`\n=== ${label} ===`);
  const child = spawn(command, args, { cwd: root, env: { ...serverEnv, ...env }, stdio: 'inherit' });
  const timer = setTimeout(() => {
    child.kill('SIGTERM');
    reject(new Error(`${label} timeout after ${timeoutMs}ms`));
  }, timeoutMs);
  child.on('error', (error) => { clearTimeout(timer); reject(error); });
  child.on('exit', (code, signal) => {
    clearTimeout(timer);
    const ok = code === 0;
    results.push({ label, ok, code, signal, duration_ms: Date.now() - t0 });
    if (ok) resolve();
    else reject(new Error(`${label} exited ${code ?? signal}`));
  });
});

const e2e = (script, env = {}) => run(script, 'node', [`tests/e2e/${script}`], { BASE_URL: base, ...env });

const waitForServer = async (isDead) => {
  for (let i = 0; i < 60; i += 1) {
    // Server chết thì dừng ngay. Chờ đủ 15 giây rồi báo "không khoẻ" là che mất
    // nguyên nhân thật, vốn đã nằm trong stderr.
    if (isDead()) throw new Error('release gate server đã chết trong lúc khởi động');
    try { if ((await fetch(`${base}/api/health`)).ok) return; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('release gate server did not become healthy');
};

// Cổng đã bị chiếm thì dừng ngay, đừng thử chạy tiếp.
//
// Lý do: server cũ còn sống sẽ trả `/api/health` OK, nên `waitForServer` bên dưới
// tưởng server của mình đã lên và **âm thầm chạy toàn bộ gate trên code cũ**.
// Đã xảy ra: một tiến trình từ lần gate trước giữ cổng 3147, `spawn` báo
// EADDRINUSE nhưng `stdio: 'ignore'` nuốt mất, và gate báo FAIL vì lý do hoàn toàn
// khác với lý do thật. Tệ hơn nhiềa so với dừng: một lần gate chạy trên code cũ
// có thể báo PASS cho cả bộ kiểm.
const portInUse = (p) => new Promise((resolve) => {
  const socket = net.connect({ host: '127.0.0.1', port: p });
  const done = (used) => { socket.destroy(); resolve(used); };
  socket.setTimeout(1500);
  socket.once('connect', () => done(true));
  socket.once('timeout', () => done(false));
  socket.once('error', () => done(false));
});

if (await portInUse(port)) {
  // Báo rồi thoát. Không vào `try`/`finally` vì chưa có server nào để dọn, và
  // dừng ở đây là chính xác: chạy tiếp nghĩa là đo code cũ.
  console.error(
    `\nRELEASE GATE FAILED: cổng ${port} đã bị chiếm.\n`
    + `Một server cũ còn sống sẽ khiến gate chạy trên code cũ và báo kết quả sai.\n`
    + `Dừng tiến trình đó trước:  fuser -k ${port}/tcp   `
    + `(hoặc đổi RELEASE_GATE_PORT sang cổng khác).`,
  );
  results.push({ label: 'release-gate', ok: false, error: `port ${port} already in use` });
  writeFileSync(reportPath, JSON.stringify({ started, finished: new Date().toISOString(), base_url: base, sso: 'excluded by request', results, passed: false }, null, 2));
  process.exit(1);
}

let serverExited = null;
const serverLog = [];
try {
  // stderr giữ lại thay vì `ignore`: nếu server chết vì lý do gì đó, thấy được
  // ngay thay vì mất 15 giây chờ rồi báo chung chung "không khoẻ".
  server = spawn('node', ['backend/src/index.js'], {
    cwd: root, env: serverEnv, stdio: ['ignore', 'ignore', 'pipe'],
  });
  server.stderr.on('data', (chunk) => { serverLog.push(String(chunk)); });
  server.on('exit', (code, signal) => { serverExited = { code, signal }; });
  await waitForServer(() => serverExited);
  if (serverExited) {
    throw new Error(
      `server của gate đã chết ngay (code=${serverExited.code} signal=${serverExited.signal}). `
      + `stderr: ${serverLog.join('').slice(-600)}`,
    );
  }

  // Frontend phải build xong trước nhóm trình duyệt (browser.mjs nằm trong manifest).
  await run('frontend lint', 'npm', ['run', 'lint', '--workspace=frontend']);
  await run('frontend build', 'npm', ['run', 'build', '--workspace=frontend']);

  // Toàn bộ bài e2e của gate: thành viên và thứ tự lấy từ tests/e2e/manifest.mjs.
  // Mục AI có điều kiện chỉ chạy khi RELEASE_RUN_AI=1.
  for (const script of releaseTests) {
    if (releaseAiConditional.includes(script) && process.env.RELEASE_RUN_AI !== '1') continue;
    const env = releaseAiConditional.includes(script)
      ? { AI_EVAL_PROJECT_ID: process.env.AI_EVAL_PROJECT_ID || '1', AI_EVAL_OUTPUT: process.env.AI_EVAL_OUTPUT || '/tmp/opencode/ai-srs-evaluation.json' }
      : {};
    await e2e(script, env);
  }

  // Các bước không phải bài e2e (lint/build đã chạy trước nhóm e2e ở trên).
  // Storage hygiene is reported, never auto-fixed: uploads grow without bound
  // and the app never deleted them, so an unreferenced pile-up must be visible
  // in the gate rather than discovered when a volume fills up.
  await run('storage gc (dry run)', 'node', ['scripts/storage-gc.mjs']);

  // Hộp thoại: Escape, ngữ nghĩa dialog, focus vào/ra (chỉ mở rồi đóng, không ghi gì).
  await run('ui modal semantics', 'node', ['scripts/ui-verify-modal.mjs'], { BASE_URL: base });
  // Lỗi tải dữ liệu phải hiện ra cho người dùng, không thành màn trống im lặng.
  await run('ui load errors visible', 'node', ['scripts/ui-verify-load-error.mjs'], { BASE_URL: base });
  await run('schema audit', 'node', ['tests/tools/schema-audit.mjs']);
  // Máy bắt hai lỗi dễ quay lại: .then() thiếu .catch, và nhãn sổ tay lệch mã nguồn.
  await run('promise catch coverage', 'node', ['scripts/find-missing-catch.mjs']);
  await run('guide labels in sync', 'node', ['scripts/check-guide-labels.mjs']);
  await run('paged endpoints shape', 'node', ['scripts/check-paged-endpoints.mjs'], { BASE_URL: base });
  // 5xx phải đi qua errorBody(): không lộ lỗi Postgres, không nuốt e.status.
  await run('5xx bodies go through errorBody', 'node', ['scripts/check-5xx-bodies.mjs']);
  await run('ui master data edit', 'node', ['scripts/ui-verify-master-data.mjs'], { BASE_URL: base });
  await run('i18n ratchet + parity', 'node', ['scripts/check-i18n.mjs']);
  await run('table headers translated', 'node', ['scripts/check-table-headers.mjs']);
  // oxlint mặc định thoát 0 dù có cảnh báo — bài này biến quy tắc runtime thành lỗi thật.
  await run('frontend lint (runtime rules)', 'node', ['scripts/check-frontend-lint.mjs']);
  await run('i18n not shadowed by callback param', 'node', ['scripts/check-i18n-shadow.mjs']);
  await run('i18n labels not frozen at module scope', 'node', ['scripts/check-i18n-module-scope.mjs']);
  await run('no hardcoded English labels in JSX', 'node', ['scripts/check-hardcoded-labels.mjs']);
  await run('every t() key resolves, every th() key in th.js', 'node', ['scripts/check-i18n-keys.mjs']);
  await run('ui i18n completeness', 'node', ['scripts/ui-verify-i18n.mjs'], { BASE_URL: base });
  await run('nested confirm guard', 'node', ['scripts/check-nested-confirm.mjs']);

  // KHÔNG đặt `check-id-reuse.mjs` ở đây — đã thử và nó **tự đỏ chính mình**: bài kiểm của
  // gate tạo rồi xoá dữ liệu thử, nên mốc `audit_log` dịch lên trong lúc gate chạy, và
  // đến lượt bài canh gác thì nó báo nguy cơ do chính gate tạo ra. Đó là đặc tính của
  // bất biến này (mốc chỉ đúng tại lúc nó được đo), không phải lỗi. Nó thuộc
  // `deploy/single-machine/install.sh`, chạy **trước** khi dịch vụ lên.

} catch (error) {
  results.push({ label: 'release-gate', ok: false, error: error.message });
  console.error(`\nRELEASE GATE FAILED: ${error.message}`);
} finally {
  server?.kill('SIGTERM');
  const report = { started, finished: new Date().toISOString(), base_url: base, sso: 'excluded by request', results, passed: results.every((r) => r.ok) };
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(`\nRELEASE GATE REPORT: ${reportPath}`);
  if (!report.passed) process.exitCode = 1;
}
