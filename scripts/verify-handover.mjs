#!/usr/bin/env node
// Extract the source ZIP, install dependencies, and verify the real build on an
// owned scratch cluster. A failed run replaces any earlier verification receipt.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { resolveTestTarget } from '../tests/tools/test-target.mjs';

resolveTestTarget(process.env);
const root = new URL('..', import.meta.url).pathname;
const delivery = join(root, 'delivery/PMO_HANDOVER_2026-10-09');
const zip = join(delivery, 'PMO_PROJECT.zip');
if (!existsSync(zip)) throw Error('Missing PMO_PROJECT.zip; run scripts/package-handover.py first');
const zipSha = createHash('sha256').update(readFileSync(zip)).digest('hex');
const work = mkdtempSync(join(tmpdir(), 'pmo-handover-verify-'));
const keep = process.argv.includes('--keep');
const receiptPath = join(delivery, 'PACKAGE_VERIFICATION.json');
const logPath = join(delivery, 'VERIFY_LOG.txt');
const receipt = { status: 'VERIFYING', zip, zip_sha256: zipSha, verified_at: new Date().toISOString() };
writeFileSync(receiptPath, JSON.stringify(receipt, null, 2));
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(PATH|HOME|USER|LOGNAME|LANG|LC_ALL|TZ|TMPDIR|PGBIN|PSQL_BIN|NO_COLOR|TERM|PLAYWRIGHT_BROWSERS_PATH)$/.test(key)));
let child;
let transcript = '';
function run(bin, argv, cwd, timeout = 1200000) {
  return new Promise((resolveRun, reject) => {
    const proc = child = spawn(bin, argv, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const capture = data => { output += data; transcript += data; writeFileSync(logPath, transcript); };
    proc.stdout.on('data', capture); proc.stderr.on('data', capture);
    const timer = setTimeout(() => { try { process.kill(-proc.pid, 'SIGTERM'); } catch {} }, timeout);
    proc.once('error', error => { clearTimeout(timer); reject(error); });
    proc.once('close', (code, signal) => {
      clearTimeout(timer); child = null;
      if (code === 0) resolveRun(output);
      else reject(Error(bin + ' ' + argv.join(' ') + ' failed (' + (signal || code) + '); full output: ' + logPath));
    });
  });
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  try { if (child?.pid) process.kill(-child.pid, 'SIGTERM'); } catch {}
  process.exitCode = 1;
});

try {
  const extract = [
    'import hashlib,json,pathlib,sys,zipfile',
    'archive,destination=sys.argv[1:]',
    'root=pathlib.Path(destination).resolve()',
    'with zipfile.ZipFile(archive) as z:',
    ' for name in z.namelist():',
    '  target=(root/name).resolve()',
    "  if not target.is_relative_to(root):raise RuntimeError('Unsafe ZIP path: '+name)",
    " manifest=json.loads(z.read('pmo_project_procore/DELIVERY_MANIFEST.json'))",
    " for row in manifest['files']:",
    "  if hashlib.sha256(z.read('pmo_project_procore/'+row['path'])).hexdigest()!=row['sha256']:raise RuntimeError('Manifest mismatch: '+row['path'])",
    ' z.extractall(root)',
    "print('ZIP manifest contents verified')",
  ].join('\n');
  await run('python3', ['-c', extract, zip, work], root);
  const dir = join(work, 'pmo_project_procore');
  await run('npm', ['ci', '--no-audit', '--no-fund'], dir);
  console.log('npm ci ok');
  const smoke = join(dir, '.handover-smoke.mjs');
  writeFileSync(smoke, [
    "import assert from 'node:assert/strict';",
    "import { execFileSync } from 'node:child_process';",
    "const ready = await fetch(process.env.BASE_URL + '/api/ready');",
    'assert.equal(ready.status, 200);',
    "console.log('/api/ready 200');",
    "for (const suite of ['freshdb-init.mjs','api.mjs','browser.mjs']) {",
    "execFileSync(process.execPath, ['tests/e2e/' + suite], { stdio: 'inherit', env: { ...process.env, SCREENSHOT_PATH: " + JSON.stringify(join(work, 'browser.png')) + " }, timeout: 300000 });",
    "console.log('HANDOVER_SUITE ' + suite + ' PASS');",
    '}',
  ].join('\n'));
  const output = await run(process.execPath, ['scripts/with-test-db.mjs', '--task', 'T966', '--ui', '--', process.execPath, smoke], dir);
  for (const suite of ['freshdb-init.mjs', 'api.mjs', 'browser.mjs']) {
    if (!output.includes('HANDOVER_SUITE ' + suite + ' PASS')) throw Error('Missing executed suite receipt: ' + suite);
  }
  const marker = [...output.matchAll(/^MANIFEST (.+)$/gm)].at(-1)?.[1].trim();
  if (!marker || !resolve(marker).startsWith(resolve(dir) + '/')) throw Error('Missing extracted-package harness receipt');
  const harness = JSON.parse(readFileSync(marker, 'utf8'));
  if (harness.readyStatus !== 200 || harness.childStatus !== 0 || harness.appSuperuser || !harness.build.distOk
      || harness.sqlNonce !== harness.httpNonce) throw Error('Harness readiness/build/isolation verification failed');
  Object.assign(receipt, {
    status: 'PASS', verified_at: new Date().toISOString(), ready_endpoint: 'http://127.0.0.1:' + harness.httpPort + '/api/ready',
    database: harness.dbName, app_superuser: false, frontend_build: 'PASS',
    suites: ['freshdb-init.mjs', 'api.mjs', 'browser.mjs'],
    clean_install: 'No projects, zones or AI routes seeded by init.js; verified by freshdb-init.mjs',
    extracted: keep ? dir : '(temporary extraction cleaned)', log: logPath,
  });
  console.log('/api/ready 200; clean install + API + browser PASS');
} catch (error) {
  Object.assign(receipt, { status: 'FAIL', verified_at: new Date().toISOString(), error: error.message, log: logPath });
  process.exitCode = 1;
} finally {
  writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
  if (!keep) rmSync(work, { recursive: true, force: true });
}
console.log(JSON.stringify(receipt, null, 2));
