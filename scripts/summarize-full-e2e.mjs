import { readFileSync, writeFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
const root = 'artifacts/full-e2e-2026-10-26';
const read = p => JSON.parse(readFileSync(p, 'utf8'));
const inventory = read(`${root}/inventory.json`);
for(const file of readdirSync('tests/e2e').filter(f=>f.endsWith('.mjs')))if(!inventory.some(r=>r.file===file))inventory.push({file,group:'FULL_RUNNER'});
const output = process.argv.find(a=>a.startsWith('--output='))?.slice(9) || root;
mkdirSync(output,{recursive:true});
const updatesFile=process.argv.find(a=>a.startsWith('--updates-file='))?.slice(15);
const updates=updatesFile?read(updatesFile):process.argv.find(a=>a.startsWith('--updates='))?.slice(10).split(',').filter(Boolean) || [];
const latest = new Map(), history = new Map();
const sources = ['full-initial.json', 'isolated/report.json', 'real-ai/report.json', 'attention-recheck.json', 'full-recheck.json', 'demo-final.json', 'isolated-recheck/report.json', 'real-ai-recheck/report.json', 'final-focused.json', 'final-isolated/report.json', 'last-functional.json', 'cleanup-regression/report.json', 'ui-audit-final.json', 'ui-audit-complete.json', 'ui-audit-verified.json', 'package-recheck/report.json', 'ci-final.json', 'ui-final.json', 'ui-accepted.json', 'package-confirm/report.json', 'gate-report.json'];
for (const source of [...sources.map(relative=>`${root}/${relative}`),...updates]) {
  if (!existsSync(source)) continue;
  for (const raw of read(source)) {
    if (raw.status === 'RERUN-SKIPPED') continue;
    const row = { ...raw, source };
    if (row.file === 'p5-golden.mjs' && row.status === 'PASS') {
      const log = `${root}/full-initial-logs/${row.file}.log`;
      if (existsSync(log) && /^NOT_RUN\b/m.test(readFileSync(log, 'utf8'))) Object.assign(row, { status: 'SKIP', why: 'Private six-contract AR corpus is absent; original runner incorrectly counted NOT_RUN as PASS.' });
    }
    if(row.file==='p5-golden.mjs' && row.status==='SKIP' && !row.why)row.why='Private golden AR corpus is absent: six contracts required; NOT_RUN is not PASS.';
    if (!history.has(row.file)) history.set(row.file, []);
    history.get(row.file).push(row); latest.set(row.file, row);
  }
}
const results = inventory.map(item => ({ ...item, ...(latest.get(item.file) || { status: item.group === 'HELPER' ? 'HELPER' : 'PENDING', exec_count: 0 }), history: history.get(item.file) || [] }));
const counts = results.reduce((s, r) => (s[r.status] = (s[r.status] || 0) + 1, s), {});
const summary = { generated_at: new Date().toISOString(), verdict: 'NOT_READY', inventory_files: inventory.length, runnable_files: inventory.filter(r => r.group !== 'HELPER').length, counts, results,
  evidence_boundary: 'Latest result per file across retained runs. SKIP/PENDING/FAIL are not acceptance. AI component success does not replace the role-based SRS evaluation or visual review.',
  audit: existsSync(`${root}/npm-audit-after.json`) ? read(`${root}/npm-audit-after.json`).metadata?.vulnerabilities : null };
writeFileSync(`${output}/inventory.json`, JSON.stringify(inventory, null, 2));
writeFileSync(`${output}/summary.json`, JSON.stringify(summary, null, 2));
writeFileSync(`${output}/latest-results.json`, JSON.stringify(results.filter(r => r.group !== 'READINESS_GATE' && r.file !== 'remediation-T67.mjs').map(({ history, ...r }) => r), null, 2));
console.log(JSON.stringify({ verdict: summary.verdict, inventory: summary.inventory_files, runnable: summary.runnable_files, counts }));
for (const row of results.filter(r => !['PASS', 'HELPER'].includes(r.status))) console.log(`${row.status} ${row.file}: ${row.why || row.lines?.join(' ').slice(0, 150) || row.log || row.source || 'no receipt'}`);
if (process.argv.includes('--strict') && results.some(r => r.status === 'PENDING')) process.exitCode = 1;
