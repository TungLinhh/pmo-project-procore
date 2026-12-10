// Scratch DB cho e2e (T03, DB01): immutable target, không mặc định {
// pmo/5433/3000 nào. Cluster đọc từ env tường minh (harness cấp); nonce DB
// riêng mỗi lần gọi; extraEnv độc (DB/HTTP keys) bị từ chối, không merge lén.
import pg from 'pg';
import net from 'node:net';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { TestTargetError, resolveTestTarget, createNonce, scratchDbName } from '../../tools/test-target.mjs';
import { seedTestProject, seedTestAccounts } from '../../tools/fixture-data.mjs';

const FORBIDDEN_PG_PORTS = new Set(['5432', '5433']);
const FORBIDDEN_HTTP_PORTS = new Set(['3000']);
// Dò cổng trống: tối đa 200 cổng kể từ cổng cơ sở của bài, và tối đa 12 lần
// spawn lại khi đua bind (EADDRINUSE giữa lúc giữ cổng và lúc server bind).
const HTTP_PORT_SCAN = 200;
const HTTP_BIND_ATTEMPTS = 12;
// Mọi key trỏ target: extraEnv chứa một trong số này là từ chối, không merge.
const TARGET_KEYS = new Set([
  'DATABASE_URL', 'APP_DATABASE_URL', 'BACKUP_DATABASE_URL',
  'PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE',
  'PGHOST_ADMIN', 'PGPORT_ADMIN', 'PGUSER_ADMIN', 'PGPASSWORD_ADMIN',
  'DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD',
  'BASE_URL', 'TEST_TARGET_ALLOWLIST', 'TEST_NONCE',
  // Cổng và thư mục runtime cũng thuộc target: đổi là trỏ đi chỗ khác.
  'PORT', 'UPLOADS_DIR', 'BACKUP_DIR',
]);

const safeBaseEnv = () => {
  const out = {};
  for (const k of ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TZ', 'TMPDIR', 'CI', 'PGBIN', 'PSQL_BIN', 'NO_COLOR', 'TERM', 'FRONTEND_DIST_DIR']) {
    if (process.env[k] !== undefined) out[k] = process.env[k];
  }
  return out;
};

// ---- cổng HTTP: cổng của bài chỉ là cổng CƠ SỞ ----
// Hai phiên chạy cùng một bài không được tranh một cổng. Giữ cổng bằng listener
// thật ngay từ scratch() (bind là phép thử nguyên tử, hai lời gọi song song trong
// cùng tiến trình cũng không thể chọn trùng), nhả đúng lúc spawn server.
const holdPort = (port) => new Promise((resolveHold) => {
  const srv = net.createServer();
  srv.unref();
  srv.once('error', () => resolveHold(null));
  srv.listen({ host: '127.0.0.1', port, exclusive: true }, () => resolveHold(srv));
});

async function reserveHttpPort(from) {
  const start = Number(from);
  const end = Math.min(start + HTTP_PORT_SCAN, 65536);
  for (let p = start; p < end; p++) {
    if (FORBIDDEN_HTTP_PORTS.has(String(p))) continue;
    const holder = await holdPort(p);
    if (holder) return { port: p, release: () => new Promise((r) => holder.close(r)) };
  }
  throw new TestTargetError('PORT_BUSY', `không có cổng HTTP trống trong khoảng ${start}..${end - 1}`);
}

// Bài ghim `base` cứng (66 file) vẫn phải nói chuyện với server của CHÍNH nó khi
// cổng bị dời. Ánh xạ ở lớp fetch của tiến trình test; cổng đã chọn thì đi thẳng.
// Nhiều scratch cùng một cổng gốc là mơ hồ → ánh xạ cuối thắng, và chỉ ảnh hưởng
// bài ghim cứng (bài dùng s.base không đi qua ánh xạ).
const httpPortAliases = new Map();
function aliasHttpPort(from, to) {
  from = String(from);
  to = String(to);
  if (from === to) return;
  httpPortAliases.set(from, to);
  if (globalThis.__scratchFetchAliased) return;
  globalThis.__scratchFetchAliased = true;
  const original = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : null;
    if (raw && httpPortAliases.size) {
      try {
        const u = new URL(raw);
        const mapped = httpPortAliases.get(u.port);
        if (mapped && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) {
          u.port = mapped;
          input = u.href;
        }
      } catch {}
    }
    return original(input, init);
  };
}

export async function scratch({ root = process.cwd(), fixture = false, demo = false, port, prefix = 't', init = true } = {}) {
  void prefix;
  // `demo` là tên cũ; giữ alias để bài chưa đổi kịp không âm thầm chạy trên DB rỗng.
  const withFixture = fixture || demo;
  if (port === undefined || !/^\d+$/.test(String(port)) || FORBIDDEN_HTTP_PORTS.has(String(port))) {
    throw new TestTargetError('MISSING_CONFIG', `scratch cần port HTTP tường minh (không 3000), got: ${port}`);
  }
  const requestedPort = String(port);
  const state = { port: '', reservation: null };
  const setPort = (p) => {
    const next = String(p);
    if (next === state.port) return;
    state.port = next;
    if (next !== requestedPort) {
      console.error(`[scratch] cổng cơ sở ${requestedPort} bận → dùng ${next}`);
      aliasHttpPort(requestedPort, next);
    }
  };
  const clusterHost = process.env.PGHOST;
  const clusterPort = process.env.PGPORT;
  const clusterUser = process.env.PGUSER;
  const clusterPassword = process.env.PGPASSWORD;
  if (!clusterHost || !clusterPort || !clusterUser) {
    throw new TestTargetError('MISSING_CONFIG', 'scratch cần PGHOST/PGPORT/PGUSER tường minh (không mặc định 127.0.0.1:5433/pmo_user) — chạy dưới harness with-test-db');
  }
  if (FORBIDDEN_PG_PORTS.has(String(clusterPort))) {
    throw new TestTargetError('FORBIDDEN_DB', `scratch từ chối cluster dev ${clusterPort} (chỉ cluster scratch riêng)`);
  }
  const nonce = createNonce();
  const name = scratchDbName(nonce, withFixture ? 'guided' : 'test');
  const ownerUrl = `postgresql://${encodeURIComponent(clusterUser)}:${encodeURIComponent(clusterPassword || '')}@${clusterHost}:${clusterPort}/${name}`;
  // App/backup URL: đổi database trên đúng cluster đang dùng (giữ credentials
  // sẵn có, không bịa secret mới). Kênh nào trỏ cluster khác là lệch → ném.
  const swapDb = (raw, label) => {
    const u = new URL(raw);
    if (u.hostname !== clusterHost || u.port !== String(clusterPort)) {
      throw new TestTargetError('MISMATCH', `${label} trỏ cluster khác (${u.hostname}:${u.port} ≠ ${clusterHost}:${clusterPort})`);
    }
    u.pathname = `/${name}`;
    return u.toString();
  };
  let appUrl;
  if (process.env.APP_DATABASE_URL) {
    appUrl = swapDb(process.env.APP_DATABASE_URL, 'APP_DATABASE_URL');
  } else if (process.env.APP_DB_USER) {
    appUrl = `postgresql://${encodeURIComponent(process.env.APP_DB_USER)}:${encodeURIComponent(process.env.APP_DB_PASSWORD || '')}@${clusterHost}:${clusterPort}/${name}`;
  } else {
    throw new TestTargetError('MISSING_CONFIG', 'scratch cần APP_DATABASE_URL hoặc APP_DB_USER tường minh (không mặc định app role)');
  }
  let backupUrl = '';
  if (process.env.BACKUP_DATABASE_URL) backupUrl = swapDb(process.env.BACKUP_DATABASE_URL, 'BACKUP_DATABASE_URL');
  const appPasswordThrough = (() => {
    try {
      return decodeURIComponent(new URL(appUrl).password || '');
    } catch {
      return '';
    }
  })();

  // Coherence toàn bộ kênh TRƯỚC mọi SQL/spawn (PGPORT_ADMIN lệch là ném ở đây).
  const assembled = {
    DATABASE_URL: ownerUrl,
    PGHOST: clusterHost,
    PGPORT: String(clusterPort),
    PGUSER: clusterUser,
    PGPASSWORD: clusterPassword || '',
    PGDATABASE: name,
    APP_DATABASE_URL: appUrl,
    ...(backupUrl ? { BACKUP_DATABASE_URL: backupUrl } : {}),
    ...(process.env.PGHOST_ADMIN ? { PGHOST_ADMIN: process.env.PGHOST_ADMIN } : {}),
    ...(process.env.PGPORT_ADMIN ? { PGPORT_ADMIN: process.env.PGPORT_ADMIN } : {}),
    ...(process.env.PGUSER_ADMIN ? { PGUSER_ADMIN: process.env.PGUSER_ADMIN } : {}),
    BASE_URL: `http://127.0.0.1:${requestedPort}`,
    TEST_TARGET_ALLOWLIST: name,
  };
  const target = resolveTestTarget(assembled);
  const adminUser = process.env.PGUSER_ADMIN || process.env.USER || process.env.LOGNAME || 'postgres';
  // Cổng của bài là cổng cơ sở: giữ cổng trống gần nhất, báo ra nếu lệch.
  state.reservation = await reserveHttpPort(requestedPort);
  setPort(state.reservation.port);

  const admin = new pg.Pool({ host: target.adminHost, port: Number(target.adminPort), user: adminUser, database: 'postgres' });
  const url = ownerUrl;
  const env = Object.freeze({
    ...safeBaseEnv(),
    NODE_ENV: 'test',
    AI_MOCK: '1',
    LOGIN_RATE_MAX: '1000',
    DATABASE_URL: ownerUrl,
    PGHOST: target.host,
    PGPORT: target.port,
    PGUSER: target.user,
    PGPASSWORD: target.password,
    PGDATABASE: name,
    APP_DATABASE_URL: appUrl,
    ...(backupUrl ? { BACKUP_DATABASE_URL: backupUrl } : {}),
    PGHOST_ADMIN: target.adminHost,
    PGPORT_ADMIN: target.adminPort,
    PGUSER_ADMIN: adminUser,
    BASE_URL: `http://127.0.0.1:${state.port}`,
    PORT: state.port,
    UPLOADS_DIR: `/tmp/${name}_uploads`,
    TEST_TARGET_ALLOWLIST: name,
    TEST_NONCE: nonce,
  });
  let server, logs = '';
  const db = new pg.Pool({ connectionString: url });
  const close = async () => {
    if (state.reservation) {
      const r = state.reservation;
      state.reservation = null;
      await r.release();
    }
    if (server && server.exitCode === null && server.signalCode === null) {
      server.kill('SIGTERM');
      await once(server, 'exit');
    }
    // pg Pool.end() can resolve before idle sockets finish their Terminate handshake.
    const sockets = [...db._clients].filter((c) => !c._ended).map((c) => once(c, 'end'));
    await db.end();
    await Promise.all(sockets);
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  };
  const run = (runArgs) => {
    const r = spawnSync(process.execPath, runArgs, { cwd: root, env: { ...env, PORT: state.port, BASE_URL: `http://127.0.0.1:${state.port}` }, encoding: 'utf8', timeout: 300000 });
    if (r.status !== 0) throw Error(String(r.stderr || r.stdout).slice(-2000));
    return r.stdout;
  };
  try {
    if (!/^[A-Za-z0-9_]{1,64}$/.test(clusterUser)) {
      throw new TestTargetError('MISMATCH', `PGUSER không hợp lệ cho OWNER: ${clusterUser}`);
    }
    await admin.query(`CREATE DATABASE "${name}" OWNER "${clusterUser}"`);
    if (init) {
      try {
        execFileSync(process.execPath, ['backend/src/db/init.js'], {
          cwd: root,
          env: { ...env, APP_DB_USER: 'pmo_app', APP_DB_PASSWORD: appPasswordThrough, OPENROUTER_API_KEY: '' },
          encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (e) {
        throw Error(`init.js thất bại: ${String(e.stderr || e.stdout || e.message).slice(-1500)}`);
      }
    }
    if (withFixture) {
      // Fixture tổng hợp sinh bằng code — không đọc file seed, không phụ thuộc
      // dữ liệu khách hàng. `db` là pool owner nên ghi được cả bảng RLS.
      await seedTestAccounts(db);
      await seedTestProject(db);
    }
    await db.query('GRANT USAGE ON SCHEMA public TO pmo_app');
    if (init) await db.query("UPDATE tenants SET plan='enterprise'");
    return {
      name, url, env, db, run, close,
      get base() { return `http://127.0.0.1:${state.port}`; },
      async start(extra = {}, serverRoot = root) {
        for (const k of Object.keys(extra)) {
          if (TARGET_KEYS.has(k)) {
            throw new TestTargetError('MISMATCH', `extraEnv chứa key trỏ target (${k}) — từ chối để giữ target bất biến`);
          }
        }
        if (server && server.exitCode === null && server.signalCode === null) {
          throw new TestTargetError('PORT_BUSY', `scratch ${name} đã có server trên cổng ${state.port}`);
        }
        const tried = [];
        for (let attempt = 0; attempt < HTTP_BIND_ATTEMPTS; attempt++) {
          if (!state.reservation) {
            state.reservation = await reserveHttpPort(Number(state.port) + 1);
            setPort(state.reservation.port);
          }
          // Nhả giữ chỗ ngay trước spawn: khe hở chỉ còn vài mili giây, và nếu
          // tiến trình khác chen vào thì vòng lặp dưới đổi cổng kế tiếp.
          const reservation = state.reservation;
          state.reservation = null;
          await reservation.release();
          const port = state.port;
          tried.push(port);
          logs = '';
          server = spawn(process.execPath, ['backend/src/index.js'], {
            cwd: serverRoot,
            env: { ...env, ...extra, PORT: port, BASE_URL: `http://127.0.0.1:${port}` },
            stdio: ['ignore', 'pipe', 'pipe'],
          });
          server.stdout.on('data', (d) => logs += d);
          server.stderr.on('data', (d) => logs += d);
          let lastReady = 'chưa gọi được /api/ready';
          let lostRace = false;
          for (let i = 0; i < 120; i++) {
            if (server.exitCode != null || server.signalCode != null) {
              // Đua bind: server chết vì EADDRINUSE ⇒ thử cổng kế, không đỏ.
              if (/EADDRINUSE/.test(logs)) { lostRace = true; break; }
              throw Error(`server chết sớm trên cổng ${port}: ${logs.slice(-1500)}`);
            }
            try {
              const r = await fetch(`http://127.0.0.1:${port}/api/ready`, { signal: AbortSignal.timeout(4000) });
              if (r.ok) return;
              try {
                lastReady = `HTTP ${r.status} ${(await r.text()).slice(0, 200)}`;
              } catch {
                lastReady = `HTTP ${r.status}`;
              }
            } catch (e) {
              lastReady = `fetch failed: ${e.message}`;
            }
            await new Promise((r) => setTimeout(r, 1000));
          }
          if (lostRace) { server = null; continue; }
          throw Error(`Not ready (cần /api/ready 200, không phải health): ${lastReady} :: ${logs.slice(-1000)}`);
        }
        throw new TestTargetError('PORT_BUSY', `không bind được cổng HTTP sau ${tried.length} lần thử: ${tried.join(', ')}`);
      },
      get logs() { return logs; },
    };
  } catch (e) {
    await close();
    throw e;
  }
}
