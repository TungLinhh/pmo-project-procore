// Rebuild the audit index from retained receipts; later reruns replace only
// matching cases, while every result keeps its original evidence path.
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const root = 'artifacts/role-workflows';
const read = path => JSON.parse(readFileSync(path, 'utf8'));
function merge(paths, key, field) {
  const rows = new Map();
  for (const source of paths) {
    const document = read(source);
    for (const result of field ? document[field] : document) {
      if (result.status === 'HELPER') continue;
      rows.set(result[key], { ...result, source });
    }
  }
  return [...rows.values()];
}
const offline = merge(['offline-suite.json', 'offline-recheck.json', 'offline-recheck-2.json'].map(p => `${root}/${p}`), 'file');
const browser = merge(['final-browser', 'related-controls', 'mobile-modals', 'dashboard-final', 'remaining-modals-before', 'remaining-modals-final'].map(p => `${root}/${p}/results.json`), 'id', 'results');
const questions = merge(['role-live.json', 'role-live-output-budget.json', 'role-live-browser.json'].map(p => `artifacts/phase1/${p}`), 'id', 'results');
const planner = read(`${root}/planner-live.json`);
const components = read(`${root}/live-components.json`);
const production = read(`${root}/production/receipt.json`);
const summary = {
  generated_at: new Date().toISOString(),
  scope: 'Selected workflows across eight seeded roles; latest result per case, accumulated across separate runs. Not exhaustive release acceptance.',
  offline: { passed: offline.filter(r => r.status === 'PASS').length, total: offline.length, results: offline },
  browser: { passed: browser.filter(r => r.status === 'PASS').length, total: browser.length, results: browser },
  real_ai: { questions, planner, components, note: 'Synthetic input; real free providers. Original failures and fallback telemetry remain in source receipts.' },
  operational_read_only: production,
};
writeFileSync(`${root}/summary.json`, `${JSON.stringify(summary, null, 2)}\n`);
for (const group of [offline, browser, questions, components.results, production.checks]) {
  assert(group.length > 0);
  assert(group.every(r => r.status === 'PASS'), 'Latest receipt contains a non-PASS result');
}
assert.equal(planner.status, 'PASS');
assert(questions.every(r => r.answer_source === 'model' && r.numeric_correct && r.citation_valid));
console.log(JSON.stringify({ offline: `${summary.offline.passed}/${offline.length}`, browser: `${summary.browser.passed}/${browser.length}`, realQuestions: questions.length, realComponents: components.results.length, planner: planner.status, readOnlyChecks: production.checks.length }));
