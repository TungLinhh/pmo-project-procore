// Run harness-specific suites one at a time, each with its own cluster/server.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, openSync, closeSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { resolveTestTarget } from '../tests/tools/test-target.mjs';
if (process.env.DATABASE_URL || process.env.BASE_URL) resolveTestTarget(process.env);
const opt = name => process.argv.find(a => a.startsWith(`${name}=`))?.slice(name.length + 1);
const output = opt('--output') || 'artifacts/full-e2e-2026-10-26/isolated';
const filter = opt('--filter') || 'remediation-T';
const prior = opt('--rerun-failed');
const exact = opt('--files')?.split(',');
const failed = prior ? new Set(JSON.parse(readFileSync(prior)).filter(r => r.status === 'FAIL').map(r => r.file)) : null;
const files = readdirSync('tests/e2e').filter(f => f.endsWith('.mjs') && (exact ? exact.includes(f) : f.includes(filter)) && (!failed || failed.has(f))).sort();
mkdirSync(output, { recursive: true });
const report = [];
for (const [index, file] of files.entries()) {
  const log = `${output}/${file}.log`, fd = openSync(log, 'w'), start = Date.now();
  const task = `T${200 + index}`;
  const liveOutput = file === 'live-role-decisions.mjs' ? [`--output=${output}/live-role-decisions`] : file === 'live-workflow-components.mjs' ? [`--output=${output}/live-workflow-components.json`] : [];
  const legacyLive = ['ai-live-openrouter.mjs', 'demo-real-ai.mjs', 'ai-srs-evaluation.mjs'].includes(file);
  const testArgs = legacyLive ? ['scripts/run-live-e2e-file.mjs', `--file=${file}`, `--output=${output}`] : [`tests/e2e/${file}`, ...liveOutput];
  const child = spawn(process.execPath, ['scripts/with-test-db.mjs', '--task', task, '--ui', '--', process.execPath, ...testArgs], { stdio: ['ignore', fd, fd] });
  const timer = setTimeout(() => child.kill('SIGTERM'), 480000);
  const result = await new Promise(resolve => child.once('close', (code, signal) => resolve({ code, signal })));
  clearTimeout(timer); closeSync(fd);
  report.push({ file, ...result, status: result.code === 0 ? 'PASS' : 'FAIL', ms: Date.now() - start, exec_count: 1, log, task });
  writeFileSync(`${output}/report.json`, JSON.stringify(report, null, 2));
  console.log(`${report.at(-1).status} ${file} ${Math.round(report.at(-1).ms / 1000)}s`);
}
if (!report.length || report.some(r => r.status !== 'PASS')) process.exitCode = 1;
