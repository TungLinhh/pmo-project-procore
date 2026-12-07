import assert from 'node:assert/strict';
import { assessSuiteEvidence, classifyGateResult } from '../../scripts/lib/release-evidence.mjs';
const gates = ['remediation-T67.mjs', 'remediation-final-gate.mjs'].map(file => ({ file, status: 'FAIL', exec_count: 1 }));
const passed = { file: 'api.mjs', status: 'PASS', exec_count: 1 };
const missing = { file: 'private.mjs', status: 'SKIP', exec_count: 0 };
let result = assessSuiteEvidence([...gates, passed, missing]);
assert.deepEqual(result.failed, [], 'A gate cannot depend on its own historical verdict');
assert.deepEqual(result.unverified, [missing], 'Missing private evidence still blocks acceptance');
assert.equal(result.executed.length, 1);
result = assessSuiteEvidence([...gates, { ...passed, status: 'FAIL' }]);
assert.equal(result.failed.length, 1, 'A real product failure is never excluded');
assert.equal(assessSuiteEvidence(gates).executed.length, 0, 'Gates alone are not product evidence');
assert.equal(assessSuiteEvidence([{ ...passed, exec_count: 0 }]).invalidExecutions.length, 1);
assert.equal(assessSuiteEvidence([{ ...passed, status: 'RERUN-SKIPPED' }]).unverified.length, 1);
const blocked = { verdict: 'NOT_ACCEPTED', status: 'BLOCKED', findings: [{ kind: 'BLOCKED', message: 'Private corpus missing' }] };
for (const file of gates.map(row => row.file)) {
  assert.equal(classifyGateResult(file, 1, JSON.stringify(blocked)), 'BLOCKED');
  assert.equal(classifyGateResult(file, 0, JSON.stringify(blocked)), 'FAIL', 'Blocked evidence must retain a nonzero exit');
  assert.equal(classifyGateResult(file, 1, JSON.stringify({ ...blocked, findings: [{ kind: 'FAIL' }] })), 'FAIL');
  assert.equal(classifyGateResult(file, 1, 'not JSON'), 'FAIL');
  assert.equal(classifyGateResult(file, 0, JSON.stringify({ status: 'PASS', verdict: 'ACCEPTED' })), 'PASS');
}
assert.equal(classifyGateResult('api.mjs', 1, `GATE_RESULT ${JSON.stringify(blocked)}`), null, 'Ordinary suites cannot masquerade as blocked gates');

assert.deepEqual(assessSuiteEvidence([passed], ['api.mjs', 'schema.mjs']).missing, ['schema.mjs'], 'Omitted test rows are missing evidence');
assert.deepEqual(assessSuiteEvidence([passed, passed]).duplicates, ['api.mjs'], 'Duplicate rows cannot disguise coverage');
assert.deepEqual(assessSuiteEvidence([passed], ['api.mjs', ...gates.map(row => row.file)]).missing, [], 'Meta gates are excluded from required product rows');

console.log('PASS: non-circular gates, complete unique coverage, strict missing-evidence handling and failure classification');
