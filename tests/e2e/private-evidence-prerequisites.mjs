import '../tools/require-test-target.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scratch } from './support/scratch.mjs';
const empty = mkdtempSync(join(tmpdir(), 'pmo-missing-private-'));
const s = await scratch({ port: 3732, prefix: 'private_prerequisites' });
const run = (file, extra = {}) => spawnSync(process.execPath, [`tests/e2e/${file}`], {
  env: { ...s.env, ...extra }, encoding: 'utf8', timeout: 30000,
});
const skip = result => {
  assert.equal(result.status, 0, 'An observed missing dataset can skip');
  const line = result.stdout.split('\n').find(row => row.startsWith('SKIP_RESULT '));
  assert(line, 'Skip must carry explicit prerequisite evidence');
  const receipt = JSON.parse(line.slice(12));
  assert.equal(receipt.status, 'SKIP');
  assert.equal(receipt.historicalDataVerified, false);
  return receipt;
};
try {
  const walkthrough = skip(run('demo-walkthrough.mjs', { BTE_DATA_DIR: empty }));
  assert.equal(walkthrough.missing.length, 2);
  const golden = skip(run('p5-golden.mjs'));
  assert.equal(golden.observed_ar_contracts, 0);
  assert.equal(golden.required_ar_contracts, 6);
  const broken = run('p5-golden.mjs', { PSQL_BIN: '/bin/false' });
  assert.notEqual(broken.status, 0, 'A database command failure must fail, not skip');
  assert(!/^(?:NOT_RUN|SKIP_RESULT)/m.test(broken.stdout));
  console.log('PASS: missing workbook/corpus is explicit; database failures cannot masquerade as missing evidence');
} finally { await s.close(); rmSync(empty, { recursive: true, force: true }); }
