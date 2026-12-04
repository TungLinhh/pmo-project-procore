// Loaded by the scratch harness into Node descendants. Enforce the destination
// when I/O happens, including raw pg clients that bypass the shared helpers.
const net = require('node:net');
const pg = require('pg');
const cp = require('node:child_process');
const {syncBuiltinESMExports} = require('node:module');
const deny = message => { const e=Error(`Test I/O refused: ${message}`);e.code='FORBIDDEN_TEST_IO';throw e; };
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function(...args) {
  const first = args[0];
  const options = Array.isArray(first) ? first[0] : first;
  const port = typeof options==='object' ? options.port : options;
  const path = typeof options==='object' ? options.path : options;
  if (['3000','5432','5433'].includes(String(port)) || /\.s\.PGSQL\.543[23]$/.test(String(path))) deny('operational HTTP/Postgres port');
  return connect.apply(this,args);
};
const pgConnect = pg.Client.prototype.connect;
pg.Client.prototype.connect = function(...args) {
  const p=this.connectionParameters;
  const port=String(p.port), allowedPort=String(process.env.PGPORT || process.env.DB_PORT || '');
  if (!allowedPort || port!==allowedPort || ['5432','5433'].includes(port) || p.database==='pmo') deny('pg client differs from private cluster or targets operational database');
  if (!['127.0.0.1','localhost','::1'].includes(p.host) && p.host!==process.env.PGHOST_ADMIN) deny('pg client host differs from private cluster');
  return pgConnect.apply(this,args);
};
for(const key of ['spawn','spawnSync','exec','execSync','execFile','execFileSync']) {
  const original=cp[key];
  cp[key]=function(command,...args) {
    const text=[command,...(Array.isArray(args[0])?args[0]:[])].join(' ');
    if (/systemctl/.test(text) && /\b(start|stop|restart|reload|kill|enable|disable)\b/.test(text) && /pmo-(api|db|watchdog)/.test(text)) deny('subprocess would change operational service state');
    if (/(?:psql|pg_dump|pg_restore|curl)\b/.test(text) && /(?:localhost|127\.0\.0\.1):(?:3000|543[23])\b|(?:-p|--port[= ])\s*543[23]\b|(?:-d|--dbname[= ])\s*pmo\b/.test(text)) deny('subprocess targets operational endpoint');
    return original.call(this,command,...args);
  };
}
syncBuiltinESMExports();
