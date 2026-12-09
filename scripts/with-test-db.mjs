#!/usr/bin/env node
// Harness scratch cho remediation T02+ (DB02): sở hữu toàn bộ cluster/server/
// seed/uploads/build trong thư mục tạm riêng, attestation HTTP↔SQL bằng nonce,
// môi trường đã lọc (không .env, không provider key), dọn chỉ tài nguyên mình
// sở hữu. Không fallback pmo/5433/3000/.env.
//
//   node scripts/with-test-db.mjs --task Tnn -- node tests/e2e/remediation-Tnn.mjs
//   node scripts/with-test-db.mjs --task Tnn --build-only
//   + [--ui] build frontend ra tmpdist và serve (DB pmo_guided_test_<nonce>)
//   + [--http-port N] [--pg-port N] ép cổng (cổng bận phải fail, không attach)
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, existsSync, accessSync, constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, dirname } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const { resolveTestTarget, createNonce, scratchDbName, nonceOfMarker } = await import('../tests/tools/test-target.mjs');
const { seedRemediationFixtures } = await import('../tests/tools/remediation-fixtures.mjs');
const { seedTestProject } = await import('../tests/tools/fixture-data.mjs');
const pg = (await import('pg')).default;

// ---- args ----
const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const has = (name) => args.includes(name);
const task = opt('--task') || '';
const buildOnly = has('--build-only');
const ui = has('--ui');
if (!/^(T|UR)\d+$/.test(task)) {
  console.error('with-test-db: cần --task Tnn (hoặc URn cho lượt UI review)');
  process.exit(2);
}
const sep = args.indexOf('--');
const command = sep >= 0 ? args.slice(sep + 1) : [];
if (buildOnly && command.length) {
  console.error('with-test-db: --build-only không kèm lệnh test');
  process.exit(2);
}
if (!buildOnly && !command.length) {
  console.error('with-test-db: thiếu lệnh test sau -- (hoặc dùng --build-only)');
  process.exit(2);
}

// ---- từ chối cấu hình vận hành từ env cha, trước mọi I/O ----
const incomingDb = process.env.DATABASE_URL || process.env.PGDATABASE || '';
const incomingHttp = process.env.BASE_URL || '';
if (/(^|\/)pmo([?/]|$)/.test(incomingDb) || /:3000(\/|$)/.test(incomingHttp)) {
  console.error('with-test-db: refusing: parent env points at operational target (pmo/:3000)');
  process.exit(2);
}
const reqHttpPort = opt('--http-port');
const reqPgPort = opt('--pg-port');
for (const [label, v, forbidden] of [['--http-port', reqHttpPort, new Set(['3000'])], ['--pg-port', reqPgPort, new Set(['5432', '5433'])]]) {
  if (v !== undefined && (!/^\d+$/.test(v) || Number(v) < 1024 || Number(v) > 65535 || forbidden.has(v))) {
    console.error(`with-test-db: refusing: ${label} ${v} không hợp lệ/bị cấm`);
    process.exit(2);
  }
}

// ---- helpers ----
const log = (...a) => console.error('[with-test-db]', ...a);
function findBin(name) {
  if (process.env.PGBIN) return join(process.env.PGBIN, name);
  for (const dir of String(process.env.PATH || '').split(':')) {
    try {
      const p = join(dir, name);
      accessSync(p, constants.X_OK);
      return p;
    } catch {}
  }
  for (const p of [...(process.env.HOMEBREW_PREFIX ? [join(process.env.HOMEBREW_PREFIX, 'bin')] : []), '/usr/lib/postgresql/16/bin', '/usr/bin']) {
    try {
      const c = join(p, name);
      accessSync(c, constants.X_OK);
      return c;
    } catch {}
  }
  throw new Error(`không tìm thấy ${name} (PATH/PGBIN; đã thử linuxbrew + /usr/lib/postgresql/16/bin + /usr/bin)`);
}
const isFree = (port) => new Promise((resolveFree) => {
  const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); resolveFree(false); });
  s.on('error', () => resolveFree(true));
  s.setTimeout(1500, () => { s.destroy(); resolveFree(true); });
});
async function pickPort(exclude) {
  for (let i = 0; i < 60; i++) {
    // Stay below Linux's default ephemeral range (32768+) so outbound test
    // connections cannot claim the probed port before PostgreSQL/HTTP binds it.
    const p = 20000 + Math.floor(Math.random() * 12000);
    if (exclude.has(String(p))) continue;
    if (await isFree(p)) return String(p);
  }
  throw new Error('không chọn được cổng trống sau 60 lần thử');
}
const sh = (bin, argv, opts = {}) => {
  try {
    return execFileSync(bin, argv, { encoding: 'utf8', ...opts });
  } catch (e) {
    const tail = String(e.stderr || e.stdout || e.message).slice(-1500);
    throw new Error(`${bin} ${argv.slice(0, 4).join(' ')}… thất bại: ${tail}`);
  }
};

// ---- cache build frontend ----
// Trước đây mỗi lần `--ui` build lại toàn bộ frontend, và một lượt đầy đủ gọi
// `--ui` hàng chục lần. Build chỉ phụ thuộc nguồn + cấu hình + lockfile, nên băm
// đúng tập đó rồi tái dùng dist đã build. Không bao giờ đọc/ghi `frontend/dist`
// của máy dev (gitignored, có thể là bản khác hoàn toàn).
const DIST_CACHE = join(tmpdir(), 'pmo-e2e-dist');
function frontendSourceHash() {
  const h = createHash('sha256');
  const add = (p) => {
    let buf;
    try { buf = readFileSync(p); } catch { return; } // file biến mất giữa lúc quét (repo đang được sửa) — lần sau hash đổi
    h.update(relative(ROOT, p));
    h.update('\0');
    h.update(buf);
    h.update('\0');
  };
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (ent.isFile()) add(p);
    }
  };
  walk(join(ROOT, 'frontend', 'src'));
  const publicDir = join(ROOT, 'frontend', 'public');
  if (existsSync(publicDir)) walk(publicDir);
  add(join(ROOT, 'frontend', 'index.html'));
  for (const name of readdirSync(join(ROOT, 'frontend')).filter((f) => /^vite\.config\./.test(f)).sort()) add(join(ROOT, 'frontend', name));
  for (const rel of ['package.json', 'package-lock.json', 'frontend/package.json', 'frontend/package-lock.json']) {
    const p = join(ROOT, rel);
    if (existsSync(p)) add(p);
  }
  return h.digest('hex').slice(0, 16);
}

// ---- setup ----
const nonce = createNonce();
const dbName = scratchDbName(nonce, ui ? 'guided' : 'test');
const baseTmp = (() => {
  try {
    accessSync('/tmp/opencode', constants.W_OK);
    return '/tmp/opencode';
  } catch {
    return tmpdir();
  }
})();
const runRoot = mkdtempSync(join(baseTmp, `pmo-${task}-${nonce}-`));
const pgdata = join(runRoot, 'pgdata');
const sockets = join(runRoot, 'sockets');
const uploads = join(runRoot, 'uploads');
const backups = join(runRoot, 'backups');
let dist = join(runRoot, 'dist');
const pgLog = join(runRoot, 'pg.log');
const serverLog = join(runRoot, 'server.log');
for (const d of [sockets, uploads, backups, dist]) mkdirSync(d, { recursive: true });
mkdirSync(join(ROOT, 'artifacts', 'remediation'), { recursive: true });

const osUser = process.env.USER || process.env.LOGNAME || 'postgres';
const ownerPwd = randomBytes(16).toString('hex');
const appPwd = randomBytes(16).toString('hex');
const backupPwd = randomBytes(16).toString('hex');
const pgPort = reqPgPort || (await pickPort(new Set(['3000', '5432', '5433'])));
const httpPort = reqHttpPort || (await pickPort(new Set(['3000', '5432', '5433', pgPort])));
const base = `http://127.0.0.1:${httpPort}`;
const ownerUrl = `postgresql://pmo_user:${ownerPwd}@127.0.0.1:${pgPort}/${dbName}`;
const appUrl = `postgresql://pmo_app:${appPwd}@127.0.0.1:${pgPort}/${dbName}`;
const backupUrl = `postgresql://pmo_backup:${backupPwd}@127.0.0.1:${pgPort}/${dbName}`;

let serverProc = null;
let commandProc = null;
const stopOwnedCommand = () => {
  if (commandProc?.pid) { try { process.kill(-commandProc.pid, 'SIGKILL'); } catch {} }
};
let cleaned = false;
const pgCtl = findBin('pg_ctl');
const pgIsReady = findBin('pg_isready');

function syncCleanup() {
  if (cleaned) return;
  cleaned = true;
  stopOwnedCommand();
  try {
    if (serverProc && serverProc.exitCode === null) serverProc.kill('SIGKILL');
  } catch {}
  try {
    execFileSync(pgCtl, ['-D', pgdata, 'stop', '-m', 'immediate'], { timeout: 30000, stdio: 'ignore' });
  } catch {}
  try {
    rmSync(runRoot, { recursive: true, force: true });
  } catch {}
}
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    syncCleanup();
    process.exit(sig === 'SIGINT' ? 130 : 143);
  });
}

const fail = (msg) => {
  console.error(`with-test-db: FAIL ${msg}`);
  throw new Error(msg);
};

let manifest = null;
try {
  // Cluster riêng.
  log(`initdb ${dbName} @127.0.0.1:${pgPort} (${runRoot})`);
  sh(findBin('initdb'), ['-D', pgdata, '-U', osUser, '--auth=trust', '-E', 'UTF8'], { timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'] });
  sh(pgCtl, ['-D', pgdata, '-l', pgLog, '-o', `-p ${pgPort} -k ${sockets} -c listen_addresses=127.0.0.1`, 'start'], { timeout: 60000 });
  let up = false;
  for (let i = 0; i < 60; i++) {
    const r = spawnSync(pgIsReady, ['-h', '127.0.0.1', '-p', pgPort], { timeout: 5000 });
    if (r.status === 0) { up = true; break; }
    await new Promise((r2) => setTimeout(r2, 1000));
  }
  if (!up) fail('postgres scratch không lên (xem pg.log trong runRoot)');

  // The owning bootstrap has just created and probed this private cluster.
  // A nested harness inherits the parent's Node I/O boundary; bind that boundary
  // to this process's new owned cluster before opening its bootstrap client.
  process.env.PGPORT = String(pgPort);
  // Roles + database (superuser cluster tạm, trust).
  const admin = new pg.Pool({ connectionString: `postgresql://${osUser}@127.0.0.1:${pgPort}/postgres` });
  try {
    await admin.query(`CREATE ROLE pmo_user SUPERUSER LOGIN PASSWORD '${ownerPwd}'`);
    await admin.query(`CREATE ROLE pmo_backup BYPASSRLS LOGIN PASSWORD '${backupPwd}'`);
    await admin.query(`CREATE DATABASE "${dbName}" OWNER pmo_user`);
  } finally {
    await admin.end();
  }

  // Môi trường đã lọc: allowlist tường minh, không .env, không provider key.
  const keepRe = /^(PATH|HOME|USER|LOGNAME|LANG|LC_ALL|TZ|TMPDIR|NODE_ENV|CI|PGBIN|PSQL_BIN|NO_COLOR|TERM)$/;
  const filtered = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (keepRe.test(k)) filtered[k] = v;
  }
  const scrubbed = Object.keys(process.env).filter((k) => /KEY|SECRET|TOKEN|PASSWORD/.test(k) && !(k in filtered)).length;
  const harnessEnv = {
    NODE_OPTIONS: `--require=${join(ROOT,'tests/tools/test-io-boundary.cjs')}`,
    ...filtered,
    NODE_ENV: 'test',
    AI_MOCK: '1',
    DATABASE_URL: ownerUrl,
    PGHOST: '127.0.0.1',
    PGPORT: pgPort,
    PGUSER: 'pmo_user',
    PGPASSWORD: ownerPwd,
    PGDATABASE: dbName,
    APP_DATABASE_URL: appUrl,
    BACKUP_DATABASE_URL: backupUrl,
    PGHOST_ADMIN: '127.0.0.1',
    PGPORT_ADMIN: pgPort,
    PGUSER_ADMIN: osUser,
    BASE_URL: base,
    TEST_TARGET_ALLOWLIST: dbName,
    TEST_NONCE: nonce,
    PSQL_BIN: findBin('psql'),
    PG_RESTORE_BIN: findBin('pg_restore'),
  };
  // Chứng minh coherence mọi kênh TRƯỚC khi boot (guard T01).
  const target = resolveTestTarget(harnessEnv);

  // Migrate + seed danh mục (owner).
  log('init.js migrate+seed');
  sh(process.execPath, ['backend/src/db/init.js'], {
    cwd: ROOT,
    env: { ...harnessEnv, APP_DB_USER: 'pmo_app', APP_DB_PASSWORD: appPwd, LOGIN_RATE_MAX: '1000' },
    timeout: 300000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  // Fixture remediation (marker nonce + tenant hai + project trống) + dự án
  // tổng hợp cho các bài cần dashboard/gantt/history. Không nạp file seed demo.
  const fix = await seedRemediationFixtures({ ownerUrl, nonce });
  const markerCode = fix.markerCode;
  {
    const fx = new pg.Pool({ connectionString: ownerUrl });
    try { await seedTestProject(fx); } finally { await fx.end(); }
  }

  // Build frontend ra tmpdist (chỉ --build-only/--ui; API test không cần).
  // Tái dùng dist đã build cho cùng hash nguồn thay vì build lại mỗi lần gọi.
  let distOk = null;
  if (buildOnly || ui) {
    const hash = frontendSourceHash();
    const cached = join(DIST_CACHE, hash);
    if (existsSync(join(cached, 'index.html'))) {
      log(`vite build: tái dùng ${cached} (hash ${hash})`);
      dist = cached;
    } else {
      log('vite build → tmpdist');
      mkdirSync(DIST_CACHE, { recursive: true });
      // Dọn staging mồ côi của lượt bị kill trước đó (chỉ mục cũ hơn một ngày).
      for (const entry of readdirSync(DIST_CACHE)) {
        if (!entry.startsWith('.tmp-')) continue;
        const p = join(DIST_CACHE, entry);
        try { if (Date.now() - statSync(p).mtimeMs > 24 * 3600_000) rmSync(p, { recursive: true, force: true }); } catch {}
      }
      const staging = join(DIST_CACHE, `.tmp-${hash}-${nonce}`);
      try {
        sh('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', staging, '--emptyOutDir=false'], {
          cwd: ROOT, env: { ...filtered, PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test' }, timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'],
        });
        if (!existsSync(join(staging, 'index.html'))) fail('vite build xong nhưng thiếu dist/index.html');
        try {
          renameSync(staging, cached);
        } catch {
          // Một lượt song song đã công bố cùng hash trước: dùng bản của nó.
          if (!existsSync(join(cached, 'index.html'))) throw new Error('không công bố được dist cache');
        }
      } finally {
        if (existsSync(staging)) rmSync(staging, { recursive: true, force: true });
      }
      dist = cached;
    }
    if (!existsSync(join(dist, 'index.html'))) fail('dist/index.html thiếu sau build/tái dùng');
    distOk = true;
    harnessEnv.FRONTEND_DIST_DIR = dist;
  }

  // Không attach server cũ: cổng HTTP đã bận là fail ngay.
  try {
    const probe = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(2000) });
    if (probe.ok) fail(`cổng HTTP ${httpPort} đã bận (server cũ vẫn trả /api/health) — từ chối attach`);
  } catch (e) {
    if (e.message.startsWith('cổng HTTP')) throw e;
  }

  // Server scratch.
  const serverEnv = {
    ...harnessEnv,
    PORT: httpPort,
    APP_DB_USER: 'pmo_app',
    APP_DB_PASSWORD: appPwd,
    LOGIN_RATE_MAX: '1000',
    UPLOADS_DIR: uploads,
    BACKUP_DIR: backups,
    DATA_ENC_KEY: randomBytes(32).toString('hex'),
    PGBIN: findBin('pg_dump'),
    ALLOW_SSO_INLINE_SECRET: '1',

  };
  delete serverEnv.TEST_NONCE;
  log(`server ${base} db=${dbName}`);
  serverProc = spawn(process.execPath, ['backend/src/index.js'], {
    cwd: ROOT, env: serverEnv, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverTail = '';
  serverProc.stdout.on('data', (d) => { serverTail += d; writeFileSync(serverLog, serverTail.slice(-200000)); });
  serverProc.stderr.on('data', (d) => { serverTail += d; writeFileSync(serverLog, serverTail.slice(-200000)); });

  // Chờ readiness THẬT (/api/ready), không phải liveness.
  let readyStatus = 0, healthStatus = 0;
  const deadline = Date.now() + 150000;
  for (;;) {
    if (serverProc.exitCode !== null) fail(`server chết sớm: ${serverTail.slice(-1500)}`);
    try {
      const r = await fetch(`${base}/api/ready`, { signal: AbortSignal.timeout(5000) });
      readyStatus = r.status;
      if (r.ok) break;
    } catch {}
    if (Date.now() > deadline) fail(`/api/ready không 200 trong 150s: ${serverTail.slice(-1500)}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  try {
    healthStatus = (await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(5000) })).status;
  } catch {}

  // Attestation HTTP↔SQL: cùng nonce, cùng database.
  const ownerPool = new pg.Pool({ connectionString: ownerUrl });
  let sqlCode = '', sqlDb = '';
  try {
    sqlCode = (await ownerPool.query('SELECT code FROM projects WHERE code = $1', [markerCode])).rows[0]?.code || '';
    sqlDb = (await ownerPool.query('SELECT current_database() AS d')).rows[0]?.d || '';
  } finally {
    await ownerPool.end();
  }
  const loginRes = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
    signal: AbortSignal.timeout(15000),
  });
  if (!loginRes.ok) fail(`login admin scratch thất bại: HTTP ${loginRes.status}`);
  const token = (await loginRes.json())?.token;
  const projRes = await fetch(`${base}/api/projects`, {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000),
  });
  const projects = await projRes.json();
  const httpCode = (Array.isArray(projects) ? projects : []).find((p) => p.code === markerCode)?.code || '';
  const sqlNonce = nonceOfMarker(sqlCode);
  const httpNonce = nonceOfMarker(httpCode);
  if (!sqlNonce || sqlNonce !== nonce || httpNonce !== nonce || sqlDb !== dbName) {
    fail(`attestation vỡ: sql=${sqlCode}/${sqlDb} http=${httpCode} nonce=${nonce}`);
  }

  // app role không superuser (ghi nhận từ cluster thật).
  const chkPool = new pg.Pool({ connectionString: `postgresql://${osUser}@127.0.0.1:${pgPort}/postgres` });
  let appSuper = null;
  try {
    appSuper = (await chkPool.query("SELECT rolsuper FROM pg_roles WHERE rolname = 'pmo_app'")).rows[0]?.rolsuper;
  } finally {
    await chkPool.end();
  }

  // Lệnh task (stdio kế thừa để xem trực tiếp).
  let childStatus = 0;
  if (!buildOnly) {
    const child = commandProc = spawn(command[0], command.slice(1), { detached: true, cwd: ROOT, env: { ...harnessEnv, PORT: httpPort }, stdio: 'inherit' });
    childStatus = await new Promise((resolveChild) => child.on('exit', (code, sig) => resolveChild(sig ? 128 : (code ?? 1))));
  }

  manifest = {
    task, nonce, dbName, pgPort, httpPort,
    sqlNonce, httpNonce, sqlDb, markerCode,
    appSuperuser: appSuper === true,
    channels: {
      owner: { host: '127.0.0.1', port: pgPort, database: dbName, user: 'pmo_user' },
      app: { host: '127.0.0.1', port: pgPort, database: dbName, user: 'pmo_app' },
      backup: { host: '127.0.0.1', port: pgPort, database: dbName, user: 'pmo_backup' },
      admin: { host: target.adminHost, port: target.adminPort },
    },
    waitedEndpoint: '/api/ready',
    readyStatus, healthStatus,
    build: buildOnly || ui ? { distOk } : { distOk: null },
    childStatus,
    scrubbedSecrets: scrubbed,
    cleanup: { removed: [runRoot], operationalTouched: [] },
  };
  const manifestPath = join(ROOT, 'artifacts', 'remediation', `with-test-db-${task}-${nonce}.json`);
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  console.log(`MANIFEST ${manifestPath}`);
  if (childStatus !== 0) process.exitCode = childStatus;
} catch (e) {
  console.error(`with-test-db: ${e.message}`);
  process.exitCode = 1;
} finally {
  stopOwnedCommand();
  try {
    if (serverProc && serverProc.exitCode === null) {
      serverProc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 3000));
      if (serverProc.exitCode === null) serverProc.kill('SIGKILL');
    }
  } catch {}
  try {
    execFileSync(pgCtl, ['-D', pgdata, 'stop', '-m', 'fast'], { timeout: 60000, stdio: 'ignore' });
  } catch {}
  try {
    rmSync(runRoot, { recursive: true, force: true });
  } catch {}
  // Fail trước attestation: không manifest (đúng assertion T02), chỉ còn log stderr.
}
