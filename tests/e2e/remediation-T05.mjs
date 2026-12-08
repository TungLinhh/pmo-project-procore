// T05 — quét cửa ghi test còn sót. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T05 -- node tests/e2e/remediation-T05.mjs
// Scanner chỉ ĐỌC file (không import/exec), chưa bao giờ thực thi deploy script.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let pass = 0, fail = 0;
const check = (name, fn) => {
  try {
    fn();
    pass++;
    console.log(`PASS — ${name}`);
  } catch (e) {
    fail++;
    console.log(`FAIL — ${name}: ${String(e.message).split('\n')[0]}`);
  }
};
const SCANNER = ['scripts/check-test-targets.mjs'];
const scan = (dir, extra = []) => {
  const a = dir ? [...SCANNER, '--scan-dir', dir, ...extra] : [...SCANNER, ...extra];
  try {
    const out = execFileSync(process.execPath, a, { encoding: 'utf8', timeout: 120000 });
    return { status: 0, out };
  } catch (e) {
    return { status: e.status ?? 1, out: String(e.stdout ?? '') + String(e.stderr ?? '') };
  }
};
const work = join(tmpdir(), `t05-scan-${process.pid}`);
// Dọn cả khi bài dừng giữa chừng: `process.exit` bỏ qua mã sau nó, còn 'exit' thì không.
process.on('exit', () => rmSync(work, { recursive: true, force: true }));
rmSync(work, { recursive: true, force: true });
mkdirSync(join(work, 'bad'), { recursive: true });
mkdirSync(join(work, 'good'), { recursive: true });

// Bad: shell psql, default pmo/3000, comment "guard" nhưng không import guard.
writeFileSync(join(work, 'bad', 'bad-psql.mjs'), `import { execSync } from 'node:child_process';\nexport const q = (sql) => execSync(\`psql -h \${'127.0.0.1'} -d pmo -c "\${sql}"\`);\n`);
writeFileSync(join(work, 'bad', 'bad-defaults.mjs'), `export const DB = process.env.PGDATABASE || 'pmo';\nexport const BASE = process.env.BASE_URL || 'http://localhost:3000';\n`);
writeFileSync(join(work, 'bad', 'sneaky-comment.mjs'), `// guarded by scratch — trust me\nimport { execSync } from 'node:child_process';\nexport const q = () => execSync('psql -d pmo -c "SELECT 1"');\n`);
// An unused import or a lookalike side-effect module must not suppress findings.
writeFileSync(join(work, 'bad', 'unused-guard.mjs'), `import { resolveTestTarget } from '../../tests/tools/test-target.mjs';\nexport const q = () => fetch('http://localhost:3000/api/write');\n`);
writeFileSync(join(work, 'bad', 'fake-side-effect.mjs'), `import './require-test-target.mjs';\nexport const q = () => fetch('http://localhost:3000/api/write');\n`);
writeFileSync(join(work, 'bad', 'quoted-guard-call.mjs'), `import { resolveTestTarget } from '../../tests/tools/test-target.mjs';\nconst documentation = 'resolveTestTarget(process.env)';\nexport const q = () => fetch('http://localhost:3000/api/write');\n`);
// Good: execFile argv + guard thật.
writeFileSync(join(work, 'good', 'good-psql.mjs'), `import { execFileSync } from 'node:child_process';\nimport { resolveTestTarget, buildPsqlArgv } from '../../tests/tools/test-target.mjs';\nexport const q = (sql) => { const t = resolveTestTarget(process.env); const c = buildPsqlArgv(t, sql); return execFileSync(c.bin, c.argv, { encoding: 'utf8' }); };\n`);
writeFileSync(join(work, 'good', 'domain-role.mjs'), `export const personas = [['ceo@example.test', 'CEO', 'pmo', true]];\n`);
// Canary: thực thi là ghi proof — scanner chỉ được đọc, không được chạy.
const proof = join(work, 'canary-proof.txt');
writeFileSync(join(work, 'bad', 'canary-deploy.mjs'), `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(proof)}, 'executed');\nimport { spawn } from 'node:child_process';\nspawn('node', ['deploy/production/install.sh']);\n`);

check('synthetic bad targets fail with exact file:line', () => {
  const r = scan(join(work, 'bad'));
  assert.notEqual(r.status, 0, 'bad phải fail');
  for (const f of ['bad-psql.mjs', 'bad-defaults.mjs', 'sneaky-comment.mjs', 'unused-guard.mjs', 'fake-side-effect.mjs', 'quoted-guard-call.mjs', 'canary-deploy.mjs']) {
    assert.match(r.out, new RegExp(`${f}:\\d+ [A-Z0-9_-]+ `), `thiếu dòng ledger cho ${f}: ${r.out.slice(-800)}`);
  }
});

check('comment claiming guard is not an exemption', () => {
  const r = scan(join(work, 'bad'));
  assert.match(r.out, /sneaky-comment\.mjs:\d+/, 'comment "guarded" không miễn trừ');
});

check('synthetic good targets pass', () => {
  const r = scan(join(work, 'good'));
  assert.equal(r.status, 0, `good phải xanh: ${r.out.slice(-800)}`);
});

check('scanner never executes deploy scripts', () => {
  scan(join(work, 'bad'));
  assert.ok(!existsSync(proof), 'canary không được thực thi');
});

check('repo scan emits triageable ledger', () => {
  const r = scan(null);
  for (const line of r.out.split('\n').filter((l) => l.includes('.mjs:') || l.includes('.js:'))) {
    if (/^(OK|SUMMARY|SCANNED) /.test(line)) continue;
    assert.match(line, /^\S+:\d+ [A-Z0-9_-]+ /, `dòng ledger sai định dạng: ${line.slice(0, 120)}`);
  }
  assert.match(r.out, /SUMMARY .*files=\d+ violations=\d+/, 'thiếu SUMMARY');
  console.log(`    (repo scan exit=${r.status}; residual dồn cho followup, không chặn T05)`);
});

rmSync(work, { recursive: true, force: true });
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
