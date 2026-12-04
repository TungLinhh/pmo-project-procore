// Fixed local analysis commands only. No caller-supplied binary or shell text.
import { spawnSync } from 'node:child_process';
export function runOfflineAnalysis(kind, args = [], options = {}) {
  const commands = {
    lint: ['npx', ['--no-install','oxlint','--format=json','src']],
    targets: [process.execPath, ['scripts/check-test-targets.mjs','--json']],
  };
  const command = commands[kind];
  if (!command || args.length) throw Error('Unknown offline analysis command');
  return spawnSync(command[0],command[1],{...options,shell:false});
}
