#!/usr/bin/env node
import '../tests/tools/require-test-target.mjs';
import {selectTest,demoExclusion} from './lib/e2e-selection.mjs';
import { classifyGateResult, parseGateResult } from './lib/release-evidence.mjs';
// Chạy bộ e2e, kể cả những bài `release-gate.mjs` không gọi.
//
// Thành viên lấy từ `tests/e2e/manifest.mjs` (nguồn duy nhất), không quét thư mục:
// file mới chưa khai bị `scripts/check-e2e-manifest.mjs` bắt, không tự lọt vào bộ.
// Bộ này chỉ báo cáo trung thực, không chặn.
//
//   node scripts/run-all-e2e.mjs                      # nhóm sản phẩm (mặc định)
//   node scripts/run-all-e2e.mjs --group=acceptance   # audit chấp nhận (npm run audit:acceptance)
//   node scripts/run-all-e2e.mjs --group=everything   # sản phẩm + chấp nhận
//   node scripts/run-all-e2e.mjs --filter=step1       # lọc theo tên
//   node scripts/run-all-e2e.mjs --dry-run            # in kế hoạch, không chạy gì
//
// Tuần tự là bắt buộc: các bài dùng chung một database demo, chạy song song sẽ
// đụng dữ liệu của nhau và làm hỏng đúng những bài đang kiểm.
import { all, acceptance, runAlone, runLast, needsAI, skip as manifestSkip, ownHarness, longRunning } from '../tests/e2e/manifest.mjs';
import { readdirSync, readFileSync, writeFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { spawn, execSync, execFileSync } from 'node:child_process';
import { join, dirname, resolve as resolvePath } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';

// T04: khóa runner TRƯỚC mọi fixture/upload/spawn/envfile. Bộ chạy chỉ chạy dưới
// harness với target tường minh — DATABASE_URL→pmo hoặc BASE_URL→:3000 là từ
// chối ngay, chưa tạo fixture, chưa đọc .env, chưa spawn gì.
{
  const db = process.env.DATABASE_URL || process.env.PGDATABASE || '';
  const http = process.env.BASE_URL || '';
  if (/(^|\/)pmo([?/]|$)/.test(db) || /:3000(\/|$)/.test(http)) {
    console.error('run-all-e2e: refusing: env trỏ target vận hành (DATABASE_URL pmo / BASE_URL :3000). Chạy dưới harness: node scripts/with-test-db.mjs --task Tnn -- node scripts/run-all-e2e.mjs [...]');
    process.exit(2);
  }
  // DB runner dùng phải là scratch tường minh (không mặc định pmo, không remote).
  const dbName = process.env.DATABASE_URL
    ? (() => { try { return new URL(process.env.DATABASE_URL).pathname.replace(/^\//, ''); } catch { return ''; } })()
    : (process.env.PGDATABASE || '');
  const allowlist = String(process.env.TEST_TARGET_ALLOWLIST || '').split(',').map((s) => s.trim());
  if (!/^pmo_test_[a-z0-9]+$/.test(dbName) && !allowlist.includes(dbName)) {
    console.error(`run-all-e2e: refusing: DATABASE_URL/PGDATABASE thiếu hoặc không phải scratch (got "${dbName || 'trống'}"). Chạy dưới harness để có target coherent.`);
    process.exit(2);
  }
  if (process.env.DATABASE_URL) {
    let host = '';
    try { host = new URL(process.env.DATABASE_URL).hostname; } catch {}
    if (host && host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') {
      console.error(`run-all-e2e: refusing: DATABASE_URL host ${host} không phải loopback.`);
      process.exit(2);
    }
  }
}

const E2E = 'tests/e2e';
const ROOT = process.cwd();
process.env.E2E_RUN_ID = randomUUID();
// T04: uploads/backups/SP sample của bộ chạy đều vào thư mục tạm riêng theo
// run — không bao giờ là backend/uploads hay data/ trong repo.
process.env.UPLOADS_DIR ||= join(tmpdir(), 'pmo-e2e-uploads', process.env.E2E_RUN_ID);
process.env.BACKUP_DIR ||= join(tmpdir(), 'pmo-e2e-backups', process.env.E2E_RUN_ID);
mkdirSync(process.env.UPLOADS_DIR, { recursive: true });
mkdirSync(process.env.BACKUP_DIR, { recursive: true });
// Cổng server dùng chung: E2E_PORT tường minh (cấm 3000), nếu không tự chọn
// cổng trống — không bao giờ mặc định :3000.
const SHARED_PORT = await (async () => {
  if (process.env.E2E_PORT) {
    if (process.env.E2E_PORT === '3000') {
      console.error('run-all-e2e: refusing: E2E_PORT=3000 là cổng vận hành.');
      process.exit(2);
    }
    return Number(process.env.E2E_PORT);
  }
  const net = await import('node:net');
  for (let i = 0; i < 60; i++) {
    const p = 20000 + Math.floor(Math.random() * 12000);
    const free = await new Promise((resolveFree) => {
      const s = net.connect({ host: '127.0.0.1', port: p }, () => { s.destroy(); resolveFree(false); });
      s.on('error', () => resolveFree(true));
      s.setTimeout(1500, () => { s.destroy(); resolveFree(true); });
    });
    if (free) return p;
  }
  console.error('run-all-e2e: không chọn được cổng trống cho server dùng chung.');
  process.exit(1);
})();
const SHARED_BASE = `http://127.0.0.1:${SHARED_PORT}`;
let sharedPid = null;
// `runAlone` (bài đo phải chạy một mình), `runLast` (bài cố tình dính 429, chạy cuối
// với hạn mức mặc định), `needsAI`, `skip` và `ownHarness` nằm trong manifest.

// Lý do bỏ qua của từng file (manifest `skip`; hiện rỗng).
const SKIP_REASON = new Map(manifestSkip.map((entry) => [entry.file, entry.reason]));

// Cờ phải bật trên **server dùng chung** cho bài này (bài tự dựng IdP giả lập,
// không cần gì ngoài đời). Đo 2026-09-28: bỏ qua vì lý do 'cần IdP' là sai —
// bài tự làm IdP; chạy thật với cờ bật là ALL PASS.
const SHARED_SERVER_ENV = { ALLOW_SSO_INLINE_SECRET: '1' };

// Nhóm gọi AI thật (`needsAI`) chỉ chạy khi `RUN_AI=1`: chậm (>240s) và tốn phí.
// Cần `OPENROUTER_API_KEY` đặt tường minh trong môi trường chạy bộ (runner không đọc
// backend/.env). `ownHarness` (bài tự dựng dự án/harness riêng) nằm trong manifest.

const args = process.argv.slice(2);
// Nhóm chạy: `all` (sản phẩm, mặc định), `acceptance` (audit chấp nhận),
// `everything` (cả hai = hành vi cũ của bộ đầy đủ).
const groupArg = (args.find((a) => a.startsWith('--group=')) || '').slice('--group='.length) || 'all';
if (!['all', 'acceptance', 'everything'].includes(groupArg)) {
  console.error(`run-all-e2e: --group phải là all|acceptance|everything (got "${groupArg}")`);
  process.exit(2);
}
const GROUP = groupArg === 'acceptance' ? acceptance : groupArg === 'everything' ? [...all, ...acceptance] : all;
const exact = (args.find((a) => a.startsWith('--exact=')) || '').slice(8).split(',').map((name) => name.trim()).filter(Boolean);
// T67: --rerun-failed=<report.json> chỉ chạy lại bài FAIL trong report (full suite
// chạy đúng một lần; mỗi file exec_count=1 trong report chính).
const rerunFailedPath = (args.find((a) => a.startsWith('--rerun-failed=')) || '').slice('--rerun-failed='.length);
let rerunOnly = null;
if (rerunFailedPath) {
  const prev = JSON.parse(readFileSync(rerunFailedPath, 'utf8'));
  const rows = Array.isArray(prev) ? prev : prev.report || [];
  rerunOnly = new Set(rows.filter((r) => r.status === 'FAIL').map((r) => r.file));
  console.log(`  RERUN-ONLY ${rerunOnly.size} bài FAIL từ ${rerunFailedPath} (không chạy lại bài xanh)`);
}
const filter = exact.length ? '' : (args.find((a) => a.startsWith('--filter=')) || '').slice(9);
// T67: --exclude=PAT1,PAT2 (hoặc E2E_EXCLUDE) loại test harness-task khỏi suite DB
// chung. Lý do: remediation-T*.mjs/remediation-final-gate cần scratch RIÊNG
// theo T02 (target tường minh, nonce-tagged fixtures); chạy trong suite dùng
// chung một DB sẽ đụng fixture và vi phạm cô lập. Chúng đã xanh riêng lẻ dưới
// harness (biên nhận progress.log) và gate kiểm riêng. Không dùng để né bài đỏ.
const excludes = (args.find((a) => a.startsWith('--exclude=')) || '').slice(10).split(',').map((s) => s.trim()).filter(Boolean)
  .concat(String(process.env.E2E_EXCLUDE || '').split(',').map((s) => s.trim()).filter(Boolean));
const excludedByRule = (file) => excludes.some((pat) => file.includes(pat));
const selected = (file) => !excludedByRule(file) && selectTest(file, { exact, filter });
const perTestMs = Number((args.find((a) => a.startsWith('--timeout=')) || '').slice(10)) || 180000;
const onlyExternal = args.includes('--only-external');

// ── Sổ S&P mẫu cho `step1-05` / `step1-06` ──────────────────────────────────────
// Sinh **một lần** rồi tái dùng cho mọi bài. Không có sổ S&P của khách hàng trên máy này
// (đo 2026-09-28: cả 14 file `Vật tư *.xlsx` có bảng kê vật tư *và* cột thanh toán, nhưng
// **ô thanh toán rỗng** ⇒ `sp_ap.parse` ra `batches: 0`), nên bộ chạy tự sinh từ dữ liệu
// đang có. Quyết định của chủ dự án 2026-09-30 (phương án C).
//
// ⚠ Số trong sổ sinh ra là số **dự án demo**, dùng để kiểm logic ingest — TUYỆT ĐỐI
// không dùng cho đối soát giá trị. `npm run test:reconcile` không đọc file này.
//
// Nếu sinh hỏng (ví dụ DB sạch chưa có chuỗi hợp đồng → hóa đơn → PR) thì để `SP_FILE`
// trống ⇒ hai bài tự `SKIP` kèm lý do, đúng như trước. Lỗi sinh file không được làm hỏng
// cả bộ chạy.
const SP_ENV = (() => {
  if (process.env.SP_FILE) return { SP_FILE: process.env.SP_FILE };
  if (args.includes('--dry-run')) return {};
  const out = join(tmpdir(), 'pmo-e2e-sp', process.env.E2E_RUN_ID, 'sp-ap-from-demo.xlsx');
  try {
    mkdirSync(join(tmpdir(), 'pmo-e2e-sp', process.env.E2E_RUN_ID), { recursive: true });
    execFileSync('node', [join(ROOT, 'scripts/build-sp-ap-sample.mjs'), out], {
      cwd: ROOT, stdio: 'ignore', timeout: 120000, env: { ...process.env },
    });
    return { SP_FILE: out };
  } catch {
    return {};
  }
})();


function childEnvFor(file, envOverride = {}) {
  const src = readFileSync(join(E2E, file), 'utf8');
  const spawns = /\bspawn\s*\(/.test(src);
  // T67: bài spawn server riêng cần BASE_URL tường minh cho guard T04 (lib.mjs
  // resolveTestTarget throw khi thiếu). Bài nào đọc process.env.BASE_URL thì cho
  // dùng server dùng chung/harness (external-capable); bài chỉ dùng BASE cứng
  // của mình thì cho URL giả hợp lệ (loopback, khác 3000) — guard qua, runtime
  // không bao giờ chạm tới. Chỉ T04-strip trần mới làm 55 bài chết ở import.
  const usesEnvBase = /process\.env\.BASE_URL/.test(src);
  return {
    ...process.env, LOGIN_RATE_MAX: '1000', ...SHARED_SERVER_ENV,
    ...(!process.env.BASE_URL && !spawns ? { BASE_URL: SHARED_BASE } : {}),
    ...envOverride, ...SP_ENV,
    ...(spawns ? (usesEnvBase ? {} : { BASE_URL: 'http://127.0.0.1:9' }) : {}),
  };
}

function run(file, envOverride = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    // `LOGIN_RATE_MAX=1000` **bắt buộc** khi chạy cả bộ: giới hạn mặc định là
    // 10 đăng nhập/phút/IP, và 130+ bài đăng nhập liên tiếp sẽ dính 429 — biểu hiện là
    // hàng loạt khẳng định `got 401` trong `p2-jwt-auth`, `p1-real-numbers`,
    // `p2-jobs-masterdata`, `p1-project-close`… (đo 2026-09-28: 9 bài đỏ, tất cả vì
    // một nguyên nhân). Bài `auth-rate-limit.mjs` **tự kiểm hạn mức này** nên nó nằm
    // trong `runLast` và không bị ảnh hưởng.
    const testArgs = [join(E2E, file)];
    // The nested harness filters parent environment. Pass this evidence path
    // after its command separator so T67 verifies the selected report.
    if (file === 'remediation-T67.mjs' && process.env.E2E_REPORT) {
      testArgs.push(`--report=${resolvePath(process.env.E2E_REPORT)}`);
    }
    const childArgs = ownHarness.includes(file)
      ? ['scripts/with-test-db.mjs', '--task', `T${900 + ownHarness.indexOf(file)}`, '--ui', '--', process.execPath, ...testArgs]
      : testArgs;
    const child = spawn('node', childArgs, {
      env: childEnvFor(file, envOverride),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const logDir = process.env.E2E_LOG_DIR || '/tmp/pmo-e2e-details';
    mkdirSync(logDir, { recursive: true });
    const logPath = join(logDir, file + '.log');
    writeFileSync(logPath, '');
    const cap = b => appendFileSync(logPath, b);
    child.stdout.on('data', cap);
    child.stderr.on('data', cap);
    // Trần thời gian theo từng bài: bài wrapper tự chạy audit dài được cấp
    // ngân sách rộng hơn (`longRunning` trong manifest). Assertion của bài
    // không đổi, nên trần này không che được hồi quy.
    const budgetMs = longRunning.includes(file) ? Math.max(perTestMs, 900000) : perTestMs;
    const timer = setTimeout(() => child.kill('SIGKILL'), budgetMs);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (!['phase0-controls','phase1-metrics','phase1-live-routing','phase2-dashboard','phase2-history','phase2-upgrade','phase2-live-runner','phase2-payload','phase2-backup-grants','phase3-empty-departments','phase3-engine','phase3-recovery','phase3-source','phase3-drafts','phase3-explain','phase3-ui','phase4-schema','phase4-suspend','phase4-review','phase4-resume','phase4-resume-approval','phase4-overlap','phase4-explain','phase4-ui','phase4-kpi','phase5-mapping','phase5-mapping-approval','phase5-mapping-ui','phase5-quality','phase5-quality-upload','phase5-digest','phase5-dashboard','phase5-pillars','phase5-field','phase6-eval-only','phase6-cache','phase6-queue','phase6-scale','phase6-metric-profile','phase6-tenant','phase6-model-preference','phase6-operations','phase6-invalid-model-fallback'].includes(filter)) sweepStrayServers();
      resolve({ code, signal, out: readFileSync(logPath, 'utf8'), ms: Date.now() - started });
    });
  });
}

// Dừng mọi server backend mà bài kiểm vừa để lại.
//
// Vì sao cần: nhiều bài tự spawn `backend/src/index.js` với `stdio: 'ignore'`, nên khi
// cổng đã bị chiếm thì spawn **thất bại trong im lặng** và bài nói chuyện với server cũ
// của lần chạy trước — mang cấu hình khác. Đo 2026-09-28: `p2-jwt-auth` spawn server
// với `ACCESS_TTL_SEC=3` trên cổng 3107, mà cổng đó còn bị server cũ giữ ⇒ test nhận
// token TTL 24h và đỏ "expired access → 401" — trông như lỗi sản phẩm nhưng hoàn toàn
// là hạ tầng của bộ chạy. Giữ `:3000` vì đó là server dùng chung cho bài không tự spawn.
function sweepStrayServers() {
  if(process.env.BASE_URL)return; // The externally managed API is never a stray test server.
  // Only this run's descendants can be swept. Other chats and the normal app stay running.
  for (const pid of readdirSync('/proc').filter(p => /^\d+$/.test(p))) {
    if (Number(pid) === process.pid || Number(pid) === sharedPid) continue;
    try {
      const env = readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0');
      if (!env.includes(`E2E_RUN_ID=${process.env.E2E_RUN_ID}`)) continue;
      const args = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
      if (args.some(arg => /(?:^|\/)src\/index\.js$/.test(arg))) process.kill(Number(pid), 'SIGKILL');
    } catch { /* process exited between enumeration and read */ }
  }
}

// Khởi động **server dùng chung** (`:3000`) do chính bộ chạy quản lý.
//
// Vì sao phải tự khởi động: trước đây bộ chạy giả định người chạy đã bật sẵn server ở
// `:3000`. `LOGIN_RATE_MAX=1000` trong `run()` chỉ áp cho **tiến trình bài kiểm**, không
// áp cho server — nên bộ chạy vẫn trở thành nạn nhân của chính bẫy mà nó ghi cảnh báo.
// Đo 2026-09-28: server khởi động tay thiếu `LOGIN_RATE_MAX` ⇒ `auth-tenant.mjs` và
// `audit-scope.mjs` đỏ toàn `429`/`401` (`Quá nhiều lần thử, vui lòng đợi một phút`) trong
// khi sản phẩm không hỏng gì.
//
// `DATABASE_URL` bị **xoá khỏi** môi trường server: export nó ra làm `db/index.js` bỏ
// qua `backend/.env`, mất `APP_DB_USER`, pool chạy bằng owner ⇒ **mất RLS**. `backend/.env`
// đã có đủ `DATABASE_URL` lẫn `APP_DB_*`.
function startSharedServer() {
  const child = spawn('node', ['src/index.js'], {
    cwd: join(ROOT, 'backend'),
    env: (() => {
      const e = { ...process.env, PORT: String(SHARED_PORT), LOGIN_RATE_MAX: '1000', ...SHARED_SERVER_ENV };
      // Preserve explicit scratch database routing; APP_DB_* selects the request role.
      // T04: runner KHÔNG đọc provider key từ backend/.env — key (nếu cần cho RUN_AI)
      // phải đặt tường minh trong môi trường chạy bộ, nếu không bài tự báo BLOCKED.
      delete e.AI_MOCK;
      return e;
    })(),
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  child.stderr.on('data', data => process.stderr.write(data));
  child.on('exit', code => { if (code) console.error(`Shared E2E server exited (${code})`); });
  sharedPid = child.pid;
  process.on('exit', () => { try { child.kill('SIGKILL'); } catch { /* đã chết */ } });
  return child;
}

async function waitForServer(timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${SHARED_BASE}/api/health`);
      if (r.ok) return true;
    } catch { /* chưa lên */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

const report = [];
let pass = 0; let fail = 0; let skip = 0; let blocked = 0;

// --dry-run: in kế hoạch child env cho mọi bài rồi thoát, không fixture/spawn.
// Dùng để khóa coherence (T04) mà không chạy cả bộ.
if (args.includes('--dry-run')) {
  const pick = (env, keys) => Object.fromEntries(keys.filter((k) => env[k] !== undefined).map((k) => [k, env[k]]));
  const tests = GROUP.filter((f) => selected(f)).map((f) => {
    const env = childEnvFor(f);
    return { file: f, spawns: /\bspawn\s*\(/.test(readFileSync(join(E2E, f), 'utf8')), env: pick(env, ['BASE_URL', 'DATABASE_URL', 'PGHOST', 'PGPORT', 'PGUSER', 'PGDATABASE', 'APP_DATABASE_URL', 'BACKUP_DATABASE_URL', 'AI_MOCK', 'LOGIN_RATE_MAX', 'SP_FILE']) };
  });
  await new Promise((resolve, reject) => process.stdout.write(`DRYRUN ${JSON.stringify({ shared: { port: SHARED_PORT, base: SHARED_BASE, uploadsDir: process.env.UPLOADS_DIR }, tests })}\n`, error => error ? reject(error) : resolve()));
  process.exit(0);
}

// Dọt cổng dùng chung trước, rồi bật server. Dọt trước vì server cũ giữ cổng thì spawn
// mới **thất bại trong im lặng** (xem `sweepStrayServers`).
//
// T04: cổng đã bận là DỪNG (không reuse dịch vụ có sẵn — cấu hình của nó có thể
// khác target đã khóa). Kiểm tra trước khi spawn, không tin waitForServer sau.
//
// `BASE_URL` do người chạy đặt thì bộ chạy **không** tự bật server — khi đó người chạy
// tự chịu trách nhiệm cấu hình, và bộ chạy nhắc lại bẫy `LOGIN_RATE_MAX` cho rõ.
if (['phase0-controls','phase1-metrics','phase1-live-routing','phase2-dashboard','phase2-history','phase2-upgrade','phase2-live-runner','phase2-payload','phase2-backup-grants','phase3-empty-departments','phase3-engine','phase3-recovery','phase3-source','phase3-drafts','phase3-explain','phase3-ui','phase4-schema','phase4-suspend','phase4-review','phase4-resume','phase4-resume-approval','phase4-overlap','phase4-explain','phase4-ui','phase4-kpi','phase5-mapping','phase5-mapping-approval','phase5-mapping-ui','phase5-quality','phase5-quality-upload','phase5-digest','phase5-dashboard','phase5-pillars','phase5-field','phase6-eval-only','phase6-cache','phase6-queue','phase6-scale','phase6-metric-profile','phase6-tenant','phase6-model-preference','phase6-operations','phase6-invalid-model-fallback'].includes(filter)) {
  console.log('  Phase control suite isolates tests; shared/demo server is untouched.');
} else if (process.env.BASE_URL) {
  console.log('  ! BASE_URL được đặt — bộ chạy không tự bật server dùng chung.');
  console.log('    Server phải có LOGIN_RATE_MAX=1000, nếu không sẽ dính 429 và bài đỏ toàn 401.');
} else {
  // Never kill an unknown process to acquire a port, and never reuse one: a
  // server cũ giữ cổng thì spawn mới chết im lặng còn health-probe lại thấy
  // server cũ — bộ chạy sẽ nói chuyện với cấu hình khác. Cổng bận là dừng.
  let busy = false;
  try {
    const probe = await fetch(`${SHARED_BASE}/api/health`, { signal: AbortSignal.timeout(2000) });
    busy = probe.ok;
  } catch {}
  if (busy) {
    console.log(`  ✗ cổng dùng chung ${SHARED_PORT} đã bận — không reuse dịch vụ có sẵn. Dừng bộ chạy.`);
    process.exit(1);
  }
  startSharedServer();
  if (!(await waitForServer())) {
    console.log(`  ✗ server dùng chung ${SHARED_PORT} không lên trong 45s — dừng bộ chạy.`);
    process.exit(1);
  }
}

// Bước 1: các bài đo, chạy một mình, **trước** khi bộ còn lại làm tải hệ thống.
for (const file of GROUP.filter((f) => runAlone.includes(f) && selected(f))) {
  if (rerunOnly && !rerunOnly.has(file)) { skip += 1; report.push({ file, status: 'RERUN-SKIPPED', why: 'xanh ở lượt full', exec_count: 0 }); continue; }
  process.stdout.write(`  … ${file} (chạy một mình)`);
  const r = await run(file);
  const lines = r.out.split('\n').filter((l) => /^FAIL|Error|error:/.test(l)).slice(0, 3);
  const status = r.code === 0 ? 'PASS' : 'FAIL';
  if (status === 'PASS') pass += 1; else fail += 1;
  report.push({ file, status, code: r.code, ms: r.ms, lines, exec_count: 1 });
  console.log(`\r  ${status === 'PASS' ? '✓' : '✗'} ${file} (đơn)  ${Math.round(r.ms / 1000)}s   `);
  if (lines.length) for (const l of lines) console.log(`       ${l.slice(0, 140)}`);
}

// Bước 2: toàn bộ bài còn lại (trừ nhóm đo và nhóm chạy cuối).
for (const file of GROUP) {
  if (runAlone.includes(file) || runLast.includes(file)) continue;
  if (!selected(file)) continue;
  if (rerunOnly && !rerunOnly.has(file)) { skip += 1; report.push({ file, status: 'RERUN-SKIPPED', why: 'xanh ở lượt full — T67 chỉ chạy lại bài lỗi', exec_count: 0 }); continue; }
  const demoReason=demoExclusion(file,{demoOnly:process.env.DEMO_ONLY==='1'});
  if(demoReason){skip++;report.push({file,status:'SKIP',why:demoReason,exec_count:0});continue;}
  if (needsAI.includes(file) && !process.env.RUN_AI && !onlyExternal) {
    skip += 1;
    report.push({ file, status: 'SKIP', why: 'gọi AI thật — bật bằng RUN_AI=1', exec_count: 0 });
    continue;
  }
  if (SKIP_REASON.has(file) && !onlyExternal) {
    skip += 1;
    report.push({ file, status: 'SKIP', why: SKIP_REASON.get(file), exec_count: 0 });
    continue;
  }
  process.stdout.write(`  … ${file}`);
  const r = await run(file);
  const fails = (r.out.match(/^FAIL/gm) || []).length;
  const status = classifyGateResult(file, r.code, r.out)
    ?? (r.code === 0 ? (/^(?:SKIP|NOT_RUN)\b/m.test(r.out)&&!/^\s*PASS\b/m.test(r.out)?'SKIP':fails ? 'FAIL' : 'PASS') : 'FAIL');
  if (status === 'PASS') pass += 1; else if(status==='SKIP')skip++;else if(status==='BLOCKED')blocked++;else fail += 1;
  const lines = r.out.split('\n').filter((l) => /^FAIL|Error|error:|AssertionError/.test(l)).slice(0, 4);
  report.push({ file, status, code: r.code, signal: r.signal, ms: r.ms, fails, lines, exec_count: status==='SKIP'?0:1,...(status==='SKIP'?{why:r.out.split('\n').find(l=>/^(?:SKIP|NOT_RUN)\b/.test(l))}: {}),...(status==='BLOCKED'?{why:parseGateResult(r.out)?.reasons}: {}) });
  console.log(`\r  ${status === 'PASS' ? '✓' : status==='SKIP'?'–':'✗'} ${file.padEnd(34)} ${String(Math.round(r.ms / 1000)).padStart(4)}s${fails ? ` · ${fails} FAIL` : ''}${r.signal ? ` · ${r.signal}` : ''}   `);
  if (status === 'FAIL' && lines.length) for (const l of lines) console.log(`       ${l.slice(0, 150)}`);
}

// Bước 3: nhóm chạy cuối, với hạn mức đăng nhập mặc định.
for (const file of GROUP.filter((f) => (runLast.includes(f) && selected(f)) && (!rerunOnly || rerunOnly.has(f)))) {
  process.stdout.write(`  … ${file} (chạy cuối, hạn mức mặc định)`);
  const r = await run(file, { LOGIN_RATE_MAX: '' });
  const lines = r.out.split('\n').filter((l) => /^FAIL|Error|error:/.test(l)).slice(0, 3);
  const status = r.code === 0 ? 'PASS' : 'FAIL';
  if (status === 'PASS') pass += 1; else fail += 1;
  report.push({ file, status, code: r.code, ms: r.ms, lines, exec_count: 1 });
  console.log(`\r  ${status === 'PASS' ? '✓' : '✗'} ${file} (cuối)  ${Math.round(r.ms / 1000)}s   `);
  if (lines.length) for (const l of lines) console.log(`       ${l.slice(0, 140)}`);
}

const reportPath = process.env.E2E_REPORT || '/tmp/opencode/e2e-all.json';
mkdirSync(dirname(reportPath), { recursive: true });
writeFileSync(reportPath, JSON.stringify(report, null, 2));
console.log(`\n  TỔNG: ${pass} PASS · ${fail} FAIL · ${blocked} BLOCKED · ${skip} bỏ qua/helper`);
if (fail) {
  console.log('\n  BÀI ĐỎ:');
  for (const r of report.filter((x) => x.status === 'FAIL')) {
    console.log(`   ✗ ${r.file} (exit ${r.code}${r.signal ? `, ${r.signal}` : ''}, ${Math.round(r.ms / 1000)}s)`);
    for (const l of r.lines || []) console.log(`       ${l.slice(0, 150)}`);
  }
}
// Audit chấp nhận không chạy trong lượt sản phẩm: chạy riêng để thiếu artefact
// không làm đỏ bộ sản phẩm mà vẫn có chỗ đo.
if (groupArg === 'all') console.log(`\nacceptance: ${acceptance.length} bài không chạy ở đây — npm run audit:acceptance`);
process.exit(fail || blocked ? 1 : 0);
