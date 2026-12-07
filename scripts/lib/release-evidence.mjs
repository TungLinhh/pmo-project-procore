// Gates inspect product checks, never their own previous verdict.
export const RELEASE_GATES = new Set(['remediation-T67.mjs', 'remediation-final-gate.mjs']);

export function assessSuiteEvidence(rows, expectedFiles = []) {
  const checks = rows.filter(row => !RELEASE_GATES.has(row.file));
  const executed = checks.filter(row => ['PASS', 'FAIL'].includes(row.status));
  const files = checks.map(row => row.file);
  return {
    missing: expectedFiles.filter(file => !RELEASE_GATES.has(file) && !files.includes(file)),
    duplicates: [...new Set(files.filter((file, index) => files.indexOf(file) !== index))],
    executed,
    failed: executed.filter(row => row.status === 'FAIL'),
    invalidExecutions: executed.filter(row => row.exec_count !== 1),
    unverified: checks.filter(row => !['PASS', 'FAIL', 'HELPER'].includes(row.status)),
  };
}

export function parseGateResult(output) {
  const marker = output.split('\n').find(line => line.startsWith('GATE_RESULT '));
  try { return JSON.parse(marker ? marker.slice(12) : output.trim()); }
  catch { return null; }
}

// A missing-evidence gate still exits nonzero. It can never become PASS by
// printing a marker, and a failed product check cannot use this exception.
export function classifyGateResult(file, code, output) {
  if (!RELEASE_GATES.has(file)) return null;
  const result = parseGateResult(output);
  if (code === 0 && result?.verdict === 'ACCEPTED' && result.status === 'PASS') return 'PASS';
  if (code === 1 && result?.verdict === 'NOT_ACCEPTED' && result.status === 'BLOCKED'
      && result.findings?.length > 0 && result.findings.every(finding => finding.kind === 'BLOCKED')) return 'BLOCKED';
  return 'FAIL';
}
