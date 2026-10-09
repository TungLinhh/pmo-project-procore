// Scratch DB cho e2e (T03, DB01): immutable target, không mặc định {
// pmo/5433/3000 nào. Cluster đọc từ env tường minh (harness cấp); nonce DB
// riêng mỗi lần gọi; extraEnv độc (DB/HTTP keys) bị từ chối, không merge lén.
import pg from 'pg';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { TestTargetError, resolveTestTarget, createNonce, scratchDbName } from '../../tools/test-target.mjs';

const FORBIDDEN_PG_PORTS = new Set(['5432', '5433']);
const FORBIDDEN_HTTP_PORTS = new Set(['3000']);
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
  for (const k of ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TZ', 'TMPDIR', 'CI', 'PGBIN', 'PSQL_BIN', 'NO_COLOR', 'TERM']) {
    if (process.env[k] !== undefined) out[k] = process.env[k];
  }
  return out;
};

export async function scratch({ root = process.cwd(), demo = false, port, prefix = 't', init = true } = {}) {
  void prefix;
  if (port === undefined || !/^\d+$/.test(String(port)) || FORBIDDEN_HTTP_PORTS.has(String(port))) {
    throw new TestTargetError('MISSING_CONFIG', `scratch cần port HTTP tường minh (không 3000), got: ${port}`);
  }
  const httpPort = String(port);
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
  const name = scratchDbName(nonce);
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
    BASE_URL: `http://127.0.0.1:${httpPort}`,
    TEST_TARGET_ALLOWLIST: name,
  };
  const target = resolveTestTarget(assembled);
  const adminUser = process.env.PGUSER_ADMIN || process.env.USER || process.env.LOGNAME || 'postgres';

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
    BASE_URL: target.httpBase,
    PORT: httpPort,
    UPLOADS_DIR: `/tmp/${name}_uploads`,
    TEST_TARGET_ALLOWLIST: name,
    TEST_NONCE: nonce,
  });
  const base = target.httpBase;
  let server, logs = '';
  const db = new pg.Pool({ connectionString: url });
  const close = async () => {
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
    const r = spawnSync(process.execPath, runArgs, { cwd: root, env: { ...env }, encoding: 'utf8', timeout: 300000 });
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
    if (demo) {
      const seed = resolve(root, 'backend/src/db/seed/demo/demo-project.sql');
      execFileSync(process.env.PSQL_BIN || 'psql', ['-h', target.host, '-p', target.port, '-U', target.user, '-d', name, '-v', 'ON_ERROR_STOP=1', '-q', '-f', seed], { env: { ...env, PGPASSWORD: target.password }, stdio: ['ignore', 'ignore', 'pipe'] });
      execFileSync(process.execPath, ['backend/src/db/init.js'], {
        cwd: root,
        env: { ...env, APP_DB_USER: 'pmo_app', APP_DB_PASSWORD: appPasswordThrough, OPENROUTER_API_KEY: '' },
        encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'],
      });
    }
    await db.query('GRANT USAGE ON SCHEMA public TO pmo_app');
    if (init) await db.query("UPDATE tenants SET plan='enterprise'");
    return {
      name, url, env, db, run, close, base,
      async start(extra = {}, serverRoot = root) {
        for (const k of Object.keys(extra)) {
          if (TARGET_KEYS.has(k)) {
            throw new TestTargetError('MISMATCH', `extraEnv chứa key trỏ target (${k}) — từ chối để giữ target bất biến`);
          }
        }
        let occupied = false;
        try {
          await fetch(`http://127.0.0.1:${httpPort}/api/health`, { signal: AbortSignal.timeout(1500) });
          occupied = true;
        } catch {}
        if (occupied) throw new TestTargetError('PORT_BUSY', `Scratch port ${httpPort} is already occupied`);
        server = spawn(process.execPath, ['backend/src/index.js'], { cwd: serverRoot, env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
        server.stdout.on('data', (d) => logs += d);
        server.stderr.on('data', (d) => logs += d);
        let lastReady = 'chưa gọi được /api/ready';
        for (let i = 0; i < 120; i++) {
          if (server.exitCode != null) throw Error(`server chết sớm: ${logs.slice(-1500)}`);
          try {
            const r = await fetch(`http://127.0.0.1:${httpPort}/api/ready`, { signal: AbortSignal.timeout(4000) });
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
        throw Error(`Not ready (cần /api/ready 200, không phải health): ${lastReady} :: ${logs.slice(-1000)}`);
      },
      get logs() { return logs; },
    };
  } catch (e) {
    await close();
    throw e;
  }
}
