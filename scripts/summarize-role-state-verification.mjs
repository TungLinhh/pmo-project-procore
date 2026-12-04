// Keep this continuation separate from the earlier 49-case audit.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const root = 'artifacts/role-states';
const read = path => JSON.parse(readFileSync(path, 'utf8'));
function merge(paths, key, property) {
  const rows = new Map();
  for (const source of paths) for (const row of property ? read(source)[property] : read(source)) {
    if (row.status !== 'HELPER') rows.set(row[key], { ...row, source });
  }
  return [...rows.values()];
}
const browser = merge(['final', 'soft-delete-after', 'final-admin'].map(p => `${root}/${p}/results.json`), 'id', 'results');
const regression = merge(['regressions', 'permission-regressions'].map(p => `${root}/${p}.json`), 'file');
const live = read(`${root}/live-decisions-recheck/results.json`);
const production = read(`${root}/production-recheck/receipt.json`);
const manifests = readdirSync('artifacts/remediation').filter(p => /^with-test-db-T(8[7-9]|9[0-8])-/.test(p)).map(p => {
  const source = `artifacts/remediation/${p}`, receipt = read(source);
  assert.equal(receipt.appSuperuser, false);
  assert.deepEqual(receipt.cleanup.operationalTouched, []);
  return { source, task: receipt.task, childStatus: receipt.childStatus, readyStatus: receipt.readyStatus, cleanup: receipt.cleanup };
});
const attempts = ['live-decisions', 'live-decisions-recheck'].map(p => ({ source: `${root}/${p}/results.json`, ...read(`${root}/${p}/results.json`) }));
const summary = {
  at: new Date().toISOString(),
  scope: 'Additional role/state scenarios. Latest results per ID across separate scratch runs; not exhaustive product acceptance.',
  browser: { passed: browser.filter(r => r.status === 'PASS').length, total: browser.length, results: browser },
  regressions: { passed: regression.filter(r => r.status === 'PASS').length, total: regression.length, results: regression },
  real_ai: { final: live, retained_runs: attempts.map(r => ({ source: r.source, status: r.status, provider_attempts: r.calls.length, completed_generations: r.calls.filter(c => c.status === 'ok').length })), note: 'Both runs used real free providers; the first UI run failed due to sidebar hover. Original output and errors remain retained.' },
  production_read_only: production, manifests,
};
writeFileSync(`${root}/summary.json`, JSON.stringify(summary, null, 2));
assert(browser.length && regression.length && manifests.length);
assert(browser.every(r => r.status === 'PASS')); assert(regression.every(r => r.status === 'PASS'));
assert.equal(live.status, 'PASS'); assert.equal(production.status, 'PASS');
console.log(JSON.stringify({ browser: `${summary.browser.passed}/${browser.length}`, regressions: `${summary.regressions.passed}/${regression.length}`, live: live.results.length, production: production.checks.length, manifests: manifests.length }));
