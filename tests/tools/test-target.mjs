// Guard chặn test trước mọi I/O (T01, DB01).
//
// Mọi helper chạm DB/HTTP trong thư mục tests/ PHẢI resolve target qua đây
// trước khi gọi SQL/spawn/write. Mặc định pmo/5433/3000 bị từ chối dứt khoát:
// chỉ target tường minh mới được qua.
//
// Target hợp lệ duy nhất:
//   - database `pmo_test_<nonce>` trên loopback (hoặc có tên trong
//     TEST_TARGET_ALLOWLIST, cách nhau bằng dấu phẩy, dành cho CI), và
//   - mọi kênh owner/app/backup/DB_*/PG*/PG*_ADMIN trỏ cùng host/port/database, và
//   - BASE_URL tường minh, loopback, cổng khác 3000.
//
// Không đọc .env, không giá trị mặc định. Pure: không I/O, không spawn.
// psql chỉ được gọi qua execFile argv (buildPsqlArgv) — không bao giờ shell.
export class TestTargetError extends Error {
  constructor(code, message) {
    super(`Test target refused (${code}): ${message}`);
    this.name = 'TestTargetError';
    this.code = code;
  }
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '::ffff:127.0.0.1']);
const DB_NAME_RE = /^pmo_test_[a-z0-9]{1,64}$/;
const FORBIDDEN_HTTP_PORTS = new Set(['3000']);

const isSet = (v) => v !== undefined && v !== null && String(v) !== '';
const isLoopbackHost = (h) => LOOPBACK_HOSTS.has(h) || (typeof h === 'string' && h.startsWith('/'));

function parseDbUrl(raw, label) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new TestTargetError('MISSING_CONFIG', `${label} không phải URL hợp lệ`);
  }
  if (!/^postgres(ql)?:$/.test(u.protocol)) {
    throw new TestTargetError('MISMATCH', `${label} phải là postgres URL (got ${u.protocol})`);
  }
  return {
    host: u.hostname || '',
    port: u.port || '',
    user: decodeURIComponent(u.username || ''),
    password: decodeURIComponent(u.password || ''),
    database: decodeURIComponent(u.pathname.replace(/^\//, '')),
  };
}

function checkDbName(database) {
  if (!isSet(database)) {
    throw new TestTargetError('MISSING_CONFIG', 'thiếu database test: đặt PGDATABASE hoặc DATABASE_URL tường minh');
  }
  return database;
}

function checkAllowedDb(database, allowlist) {
  if (database === 'pmo') throw new TestTargetError('FORBIDDEN_DB', 'Operational database pmo cannot be allowlisted');
  if (DB_NAME_RE.test(database)) return;
  const allowed = String(allowlist || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (allowed.includes(database)) return;
  throw new TestTargetError(
    'FORBIDDEN_DB',
    `database "${database}" bị cấm trong test (chỉ pmo_test_<nonce> hoặc TEST_TARGET_ALLOWLIST)`,
  );
}

// Resolve + validate toàn bộ kênh từ env object (mặc định process.env).
// Ném TestTargetError trước mọi I/O khi thiếu/lệch/cấm. Trả object frozen.
export function resolveTestTarget(env = process.env) {
  const databaseUrl = isSet(env.DATABASE_URL) ? String(env.DATABASE_URL) : '';
  const pgHost = isSet(env.PGHOST) ? String(env.PGHOST) : '';
  const pgPort = isSet(env.PGPORT) ? String(env.PGPORT) : '';
  const pgUser = isSet(env.PGUSER) ? String(env.PGUSER) : '';
  const pgPassword = isSet(env.PGPASSWORD) ? String(env.PGPASSWORD) : '';
  const pgDatabase = isSet(env.PGDATABASE) ? String(env.PGDATABASE) : '';
  const baseUrl = isSet(env.BASE_URL) ? String(env.BASE_URL).replace(/\/$/, '') : '';

  if (!databaseUrl && !pgDatabase) {
    throw new TestTargetError('MISSING_CONFIG', 'thiếu target DB: đặt DATABASE_URL hoặc PGDATABASE tường minh (không mặc định pmo)');
  }
  if (!baseUrl) {
    throw new TestTargetError('MISSING_CONFIG', 'thiếu BASE_URL tường minh (không mặc định :3000)');
  }

  let fromUrl = null;
  if (databaseUrl) fromUrl = parseDbUrl(databaseUrl, 'DATABASE_URL');

  // Kênh owner sau merge: DATABASE_URL thắng từng phần PG* khi cả hai cùng đặt
  // thì PHẢI bằng nhau (extraEnv lén đổi target là lỗi, chi tiết ở T03).
  if (fromUrl) {
    if (pgHost && pgHost !== fromUrl.host) {
      throw new TestTargetError('MISMATCH', `PGHOST (${pgHost}) lệch DATABASE_URL (${fromUrl.host})`);
    }
    if (pgPort && pgPort !== fromUrl.port) {
      throw new TestTargetError('MISMATCH', `PGPORT (${pgPort}) lệch DATABASE_URL (${fromUrl.port})`);
    }
    if (pgUser && pgUser !== fromUrl.user) {
      throw new TestTargetError('MISMATCH', `PGUSER (${pgUser}) lệch DATABASE_URL (${fromUrl.user})`);
    }
    if (pgDatabase && pgDatabase !== fromUrl.database) {
      throw new TestTargetError('MISMATCH', `PGDATABASE (${pgDatabase}) lệch DATABASE_URL (${fromUrl.database})`);
    }
    if (fromUrl.password && pgPassword && pgPassword !== fromUrl.password) {
      throw new TestTargetError('MISMATCH', 'PGPASSWORD lệch password trong DATABASE_URL');
    }
  }

  const host = fromUrl?.host || pgHost;
  const port = fromUrl?.port || pgPort;
  const user = fromUrl?.user || pgUser;
  const password = pgPassword || fromUrl?.password || '';
  const database = checkDbName(fromUrl?.database || pgDatabase);

  if (!host || !port || !user) {
    throw new TestTargetError('MISSING_CONFIG', 'thiếu host/port/user tường minh (PGHOST/PGPORT/PGUSER hoặc DATABASE_URL đầy đủ)');
  }
  if (!isLoopbackHost(host)) {
    throw new TestTargetError('REMOTE_HOST', `host "${host}" không phải loopback — test chỉ chạy trên loopback/socket cục bộ`);
  }
  checkAllowedDb(database, env.TEST_TARGET_ALLOWLIST);
  if (['5432','5433'].includes(String(port))) throw new TestTargetError('FORBIDDEN_DB', 'Operational Postgres ports cannot be used by tests');

  // HTTP channel: loopback + cổng tường minh, cấm 3000.
  let http;
  try {
    http = new URL(baseUrl);
  } catch {
    throw new TestTargetError('MISSING_CONFIG', `BASE_URL không phải URL hợp lệ: ${baseUrl}`);
  }
  if (!isLoopbackHost(http.hostname)) {
    throw new TestTargetError('REMOTE_HOST', `BASE_URL host "${http.hostname}" không phải loopback`);
  }
  if (!http.port) {
    throw new TestTargetError('MISSING_CONFIG', `BASE_URL thiếu cổng tường minh: ${baseUrl}`);
  }
  if (FORBIDDEN_HTTP_PORTS.has(http.port)) {
    throw new TestTargetError('FORBIDDEN_HTTP', `BASE_URL cổng ${http.port} là cổng vận hành — test phải dùng cổng scratch riêng`);
  }

  // Kênh backup: BACKUP_DATABASE_URL nếu đặt phải cùng cluster/database.
  if (isSet(env.BACKUP_DATABASE_URL)) {
    const b = parseDbUrl(String(env.BACKUP_DATABASE_URL), 'BACKUP_DATABASE_URL');
    if (b.host !== host || b.port !== port || b.database !== database) {
      throw new TestTargetError(
        'MISMATCH',
        `BACKUP_DATABASE_URL (${b.host}:${b.port}/${b.database}) lệch target (${host}:${port}/${database})`,
      );
    }
  }

  // Kênh app: APP_DATABASE_URL nếu đặt phải cùng cluster/database (user khác là bình thường).
  if (isSet(env.APP_DATABASE_URL)) {
    const a = parseDbUrl(String(env.APP_DATABASE_URL), 'APP_DATABASE_URL');
    if (a.host !== host || a.port !== port || a.database !== database) {
      throw new TestTargetError(
        'MISMATCH',
        `APP_DATABASE_URL (${a.host}:${a.port}/${a.database}) lệch target (${host}:${port}/${database})`,
      );
    }
  }

  // Kênh DB_* (docker-compose style): nếu đặt phải khớp target.
  if (isSet(env.DB_HOST) && String(env.DB_HOST) !== host) {
    throw new TestTargetError('MISMATCH', `DB_HOST (${env.DB_HOST}) lệch target (${host})`);
  }
  if (isSet(env.DB_PORT) && String(env.DB_PORT) !== port) {
    throw new TestTargetError('MISMATCH', `DB_PORT (${env.DB_PORT}) lệch target (${port})`);
  }
  if (isSet(env.DB_NAME) && String(env.DB_NAME) !== database) {
    throw new TestTargetError('MISMATCH', `DB_NAME (${env.DB_NAME}) lệch target (${database})`);
  }

  // Kênh admin: cùng cluster (host/port khớp), user có thể khác (superuser).
  const adminHost = isSet(env.PGHOST_ADMIN) ? String(env.PGHOST_ADMIN) : host;
  const adminPort = isSet(env.PGPORT_ADMIN) ? String(env.PGPORT_ADMIN) : port;
  if (adminHost !== host || adminPort !== port) {
    throw new TestTargetError('MISMATCH', `kênh admin (${adminHost}:${adminPort}) lệch cluster target (${host}:${port})`);
  }

  const nonce = DB_NAME_RE.test(database) ? database.slice('pmo_test_'.length) : 'allowlisted';
  return Object.freeze({
    database,
    host,
    port: String(port),
    user,
    password,
    httpBase: baseUrl,
    httpPort: http.port,
    adminHost,
    adminPort: String(adminPort),
    backupDatabase: database,
    nonce,
  });
}

export function assertTestTarget(env = process.env) {
  return resolveTestTarget(env);
}

// Dựng argv execFile cho psql: sql đi nguyên vẹn trong MỘT phần tử argv,
// không qua shell nên $, backtick, quote, $(...) không bao giờ được diễn giải.
export function buildPsqlArgv(target, sql, { tuplesOnly = true, database, psqlBin } = {}) {  if (!target || !isSet(target.host) || !isSet(target.port) || !isSet(target.user) || !isSet(target.database)) {
    throw new TestTargetError('MISSING_CONFIG', 'buildPsqlArgv cần target đã resolve từ resolveTestTarget()');
  }
  if (!isSet(sql)) {
    throw new TestTargetError('MISSING_CONFIG', 'buildPsqlArgv cần SQL');
  }
  const argv = [
    '-h', String(target.host),
    '-p', String(target.port),
    '-U', String(target.user),
    '-d', String(database || target.database),
    '-v', 'ON_ERROR_STOP=1',
    ...(tuplesOnly ? ['-t', '-A'] : []),
    '-c', String(sql),
  ];
  return { bin: psqlBin || process.env.PSQL_BIN || 'psql', argv };
}

// Scratch naming (T02): every harness-owned database carries a random nonce so
// HTTP↔SQL attestation can prove ownership instead of trusting a port prefix.
import { randomBytes } from 'node:crypto';

export function createNonce(bytes = 6) {
  return randomBytes(bytes).toString('hex');
}

export function scratchDbName(nonce, kind = 'test') {
  if (!/^[a-z0-9]{8,64}$/.test(nonce)) {
    throw new TestTargetError('MISSING_CONFIG', 'scratchDbName cần nonce [a-z0-9]{8,64}');
  }
  return kind === 'guided' ? `pmo_guided_test_${nonce}` : `pmo_test_${nonce}`;
}

export function nonceOfMarker(code) {
  const m = /^TEST(?:2)?-NONCE-([a-z0-9]+)$/.exec(String(code || ''));
  return m ? m[1] : '';
}

// Dedicated demo/bootstrap entrypoints do not have a database until creation.
// Validate their planned destination before package install, spawn or SQL.
export function assertGuidedTarget(env = process.env) {
  const name = env.PMO_DEMO_NAME || 'pmo_guided_demo';
  const port = Number(env.PMO_DEMO_PORT || 3455);
  if (!/^pmo_guided_[a-z0-9_]+$/.test(name) || !Number.isInteger(port) || port < 1024 || port > 65535 || port === 3000) throw new TestTargetError('FORBIDDEN_DB', 'Dedicated pmo_guided_* database and separate HTTP port required');  if (env.TEST_NONCE) {
    const target = resolveTestTarget(env);
    if (String(env.PMO_DEMO_DB_PORT) !== target.port || env.PMO_DEMO_DB_HOST !== target.host) throw new TestTargetError('MISMATCH', 'Guided child must use its private parent cluster');
  }

}
export function assertDemoDatabase(raw) {
  const u = new URL(raw);
  if (!/^postgres(ql)?:$/.test(u.protocol) || !isLoopbackHost(u.hostname) || !u.port || !/^\/pmo_guided_[a-z0-9_]+$/.test(u.pathname)) throw new TestTargetError('FORBIDDEN_DB', 'An explicit dedicated demo database on loopback is required');
  if(process.env.TEST_NONCE){const target=resolveTestTarget(process.env);if(u.hostname!==target.host || u.port!==target.port || u.pathname.slice(1)!==target.database)throw new TestTargetError('MISMATCH','Demo SQL target differs from private harness');}
}
export function assertPrivateClusterPort(port, env = process.env) {
  if (env.TEST_NONCE) resolveTestTarget(env);
  if (!Number.isInteger(Number(port)) || Number(port) < 1024 || Number(port) > 65535 || ['5432','5433'].includes(String(port))) throw new TestTargetError('FORBIDDEN_DB', 'Bootstrap requires a private Postgres port');
}

// Watchdog does not open SQL connections. Managed systemd invocations retain
// the installed local-service default; ad hoc calls must select BASE_URL.
export function assertWatchdogTarget(env = process.env) {
  if(env.TEST_NONCE || env.NODE_ENV==='test')return resolveTestTarget(env);
  if(!env.BASE_URL && !env.INVOCATION_ID)throw new TestTargetError('MISSING_CONFIG','Watchdog requires explicit BASE_URL outside a managed systemd invocation');
  const u=new URL(env.BASE_URL || 'http://127.0.0.1:3000');
  if(!['http:','https:'].includes(u.protocol) || !isLoopbackHost(u.hostname) || !u.port)throw new TestTargetError('REMOTE_HOST','Watchdog requires an explicit loopback HTTP endpoint');
}
