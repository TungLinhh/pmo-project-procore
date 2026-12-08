#!/usr/bin/env node
import '../tests/tools/require-test-target.mjs';
import {selectTest,demoExclusion} from './lib/e2e-selection.mjs';
import { classifyGateResult, parseGateResult } from './lib/release-evidence.mjs';
// Chạy TẤT CẢ bài e2e, kể cả những bài `release-gate.mjs` không gọi.
//
// Vì sao cần: repo có 142 bài `tests/e2e/*.mjs` nhưng gate chỉ gọi 55. 88 bài **chưa
// từng được chạy** trong đợt này, nên không thể nói "hệ thống ổn" khi phần lớn bài kiểm
// chưa từng chạy. Bộ này chỉ báo cáo trung thực, không chặn.
//
//   node scripts/run-all-e2e.mjs                 # chạy tuần tự
//   node scripts/run-all-e2e.mjs --filter=step1  # lọc theo tên
//   node scripts/run-all-e2e.mjs --skip-known-blocked
//
// Tuần tự là bắt buộc: các bài dùng chung một database demo, chạy song song sẽ
// đụng dữ liệu của nhau và làm hỏng đúng những bài đang kiểm.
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
const ALL = readdirSync(E2E).filter((f) => f.endsWith('.mjs'));

// Không phải bài kiểm.
const NOT_A_TEST = new Set(['lib.mjs', 'lib-cleanup.mjs']);

// Bài **đo** thì phải chạy một mình: chúng dùng server dùng chung `:3000` và khẳng
// định ngưỡng độ trễ. Chạy chung với 130 bài còn lại thì phép đo bị nhiễu và bài đỏ
// trông như lỗi hiệu năng sản phẩm. Đo 2026-09-28: `perf.mjs` đỏ khi chạy trong bộ,
// ALL PASS khi chạy một mình.
const RUN_ALONE = ['perf.mjs'];

// Chạy **cuối cùng**, và **không** nâng `LOGIN_RATE_MAX`: bài này cố tình dính 429
// để kiểm giới hạn. Chạy giữa bộ sẽ làm các bài sau nhận 429. Đưa nó vào
// `NEEDS_EXTERNAL` là né, không phải giải quyết.
const RUN_LAST = ['auth-rate-limit.mjs'];

// Cờ phải bật trên **server dùng chung** cho bài này (bài tự dựng IdP giả lập,
// không cần gì ngoài đời). Đo 2026-09-28: bỏ qua vì lý do 'cần IdP' là sai —
// bài tự làm IdP; chạy thật với cờ bật là ALL PASS.
const SHARED_SERVER_ENV = { ALLOW_SSO_INLINE_SECRET: '1' };

// Cần ngoài môi trường này — SKIP, không tính là lỗi sản phẩm.
//
// Mỗi lý do dưới đây đều **đã bị kiểm chứng**, không phải phỏng đoán. Đợt 17 phát
// hiện 10 lý do ở đây là sai và mỗi lý do sai đều giấu một bài chạy được:
//
//   - 4 bài `step1-01..04` ghi *"cần file nguồn BTE"* nhưng `step1-01`/`02` **tự dựng
//     workbook** (0 tham chiếu `BTE_DATA_DIR`) và `step1-03`/`04` chỉ cần dịch tên —
//     dữ liệu thật nằm ngay trong `reference_sheets/`. Nay cả 4 ALL PASS.
//   - 2 bài ERP ghi *"cần ERP thật"* nhưng cả hai tự spawn server và bắn vào **HTTP
//     stub localhost** ("No real network beyond localhost"). Chạy thật: ALL PASS.
//   - 2 bài AI ghi *"tốn phí"* — đúng, nhưng đã chạy và xanh (8/8 câu hỏi, kể cả câu
//     hỏi thiếu dữ liệu bị từ chối đúng). Nay là `RUN_AI` bật bằng `RUN_AI=1`.
//
// Bài học: một mục trong danh sách bỏ qua là **khẳng định** về môi trường. Sai một lần là
// một bài chưa từng chạy — và `AGENTS.md` đã ghi đúng lần trước: 87 bài chưa từng chạy là
// nơi giấu lỗi nặng nhất. Thêm mục mà chưa thử chạy thì đừng ghi lý do.
const NEEDS_EXTERNAL = {
  // Rỗng — và đó là kết quả của việc kiểm từng mục thay vì tin lời giải thích.
  //
  // Lịch sử: đợt 17 xoá 4 mục có lý do lỗi thời; đợt 18 xoá tiếp 6 mục
  // (2 ERP tự dựng HTTP stub, 2 AI chạy thật với nhà cung cấp, 4/6 bài `step1` chỉ thiếu
  // việc dịch tên file nguồn). Đợt 19 xoá nốt 4 bài "Docker" — cả bốn đều **không cần
  // Docker daemon**, và chính chúng đã ghi rõ ở dòng đầu:
  //   - `p0-08-docker-context`: "No docker daemon here" — kiểm COPY/lockfile tĩnh
  //   - `p2-01-docker-build`: "hermetic — no daemon, no /tmp" — kiểm cấu trúc tĩnh
  //   - `p4-docker`: "no docker daemon here — static + unit checks"
  //   - `p4-docker-verify`: cần **ứng dụng** ở :3000 + Postgres, không cần container
  // Cả bốn nay ALL PASS (verify: 27/27).
  //
  // Còn lại duy nhất là 2 bài `step1-05`/`step1-06` cần **sổ S&P của khách hàng** — file đó
  // không có trên máy này (đo: cả 14 file `Vật tư *.xlsx` có cột thanh toán nhưng ô rỗng).
  // Hai bài tự in đường dẫn cần đặt, nên không cần khai trong danh sách bỏ qua.
  //
  // **Bài học giữ lại:** mỗi mục trong danh sách này là một *khẳng định* về môi trường. Từ
  // 17 → 8 → 2, và 6 mục trong số đó hóa ra sai vì *ai đó tin lời giải thích* thay vì
  // chạy thử. Trước khi thêm một mục, hãy chạy thử bài đó một lần.
  //
  // Nhóm gọi AI thật vẫn nằm ở `RUN_AI` (bật bằng `RUN_AI=1`) — không phải vì thiếu gì, mà
  // vì chậm và tốn phí; cả hai đã chạy thật và xanh (8/8 câu hỏi, $0).
};

// Gọi nhà cung cấp AI **thật**: đúng và chậm (>240s) và tốn phí, nên không chạy mặc định.
// Chạy: `RUN_AI=1 node scripts/run-all-e2e.mjs`. Cần `OPENROUTER_API_KEY` đặt tường
// minh trong môi trường chạy bộ (runner không đọc backend/.env).
const RUN_AI = ['demo-real-ai.mjs', 'ai-srs-evaluation.mjs', 'ai-live-openrouter.mjs'];
// These composite browser suites own a full synthetic project and assume a
// fresh harness. Keep their fixtures out of the shared demo database.
const OWN_HARNESS = ['admin-role-workflows.mjs', 'admin-role-workflows-procurement.mjs', 'admin-role-workflows-rbac.mjs', 'admin-role-workflows-rbac-field.mjs', 'role-state-continuation.mjs',
  ...ALL.filter(file => /^remediation-T\d+\.mjs$/.test(file))];

const args = process.argv.slice(2);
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
    // trong `NEEDS_EXTERNAL` và không bị ảnh hưởng.
    const testArgs = [join(E2E, file)];
    // The nested harness filters parent environment. Pass this evidence path
    // after its command separator so T67 verifies the selected report.
    if (file === 'remediation-T67.mjs' && process.env.E2E_REPORT) {
      testArgs.push(`--report=${resolvePath(process.env.E2E_REPORT)}`);
    }
    const childArgs = OWN_HARNESS.includes(file)
      ? ['scripts/with-test-db.mjs', '--task', `T${900 + OWN_HARNESS.indexOf(file)}`, '--ui', '--', process.execPath, ...testArgs]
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
    const timer = setTimeout(() => child.kill('SIGKILL'), perTestMs);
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
  const tests = ALL.filter((f) => f.endsWith('.mjs') && !NOT_A_TEST.has(f) && selected(f)).map((f) => {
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
for (const file of ALL.filter((f) => RUN_ALONE.includes(f) && selected(f))) {
  if (NOT_A_TEST.has(file)) continue;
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
for (const file of ALL) {
  if (RUN_ALONE.includes(file) || RUN_LAST.includes(file)) continue;
  if (NOT_A_TEST.has(file)) { skip += 1; report.push({ file, status: 'HELPER', exec_count: 0 }); continue; }
  if (!selected(file)) continue;
  if (rerunOnly && !rerunOnly.has(file)) { skip += 1; report.push({ file, status: 'RERUN-SKIPPED', why: 'xanh ở lượt full — T67 chỉ chạy lại bài lỗi', exec_count: 0 }); continue; }
  const demoReason=demoExclusion(file,{demoOnly:process.env.DEMO_ONLY==='1'});
  if(demoReason){skip++;report.push({file,status:'SKIP',why:demoReason,exec_count:0});continue;}
  if (RUN_AI.includes(file) && !process.env.RUN_AI && !onlyExternal) {
    skip += 1;
    report.push({ file, status: 'SKIP', why: 'gọi AI thật — bật bằng RUN_AI=1', exec_count: 0 });
    continue;
  }
  if (NEEDS_EXTERNAL[file] && !onlyExternal) {
    skip += 1;
    report.push({ file, status: 'SKIP', why: NEEDS_EXTERNAL[file], exec_count: 0 });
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
for (const file of ALL.filter((f) => (RUN_LAST.includes(f) && selected(f)) && (!rerunOnly || rerunOnly.has(f)))) {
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
process.exit(fail || blocked ? 1 : 0);
