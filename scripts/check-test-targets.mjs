#!/usr/bin/env node
// T05: quét cửa ghi test còn sót (DB01/DB02).
//
// Chỉ ĐỌC file (không import, không exec) trong scripts/ + tests/, phát hiện
// SQL qua shell / spawn / target mặc định pmo/5433/:3000 ở file thiếu guard,
// in đúng file:line. File có guard thật (import test-target.mjs hoặc là lõi
// harness) được miễn trigger — comment khoe "guard" không miễn.
//
//   node scripts/check-test-targets.mjs [--scan-dir DIR] [--json]
// Exit 0 khi sạch, 1 khi còn violation.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const RULES = [
  // SHELL_EXEC chỉ tính exec/execSync độc lập (child_process), không tính
  // method call như REGEX.exec( (lookbehind phủ nhận dấu chấm).
  { id: 'SHELL_EXEC', re: /(?<![.\w$])execSync\s*\(|(?<![.\w$])exec\s*\(/ },
  { id: 'DIRECT_PSQL', re: /psql|PSQL_BIN/ },
  { id: 'DIRECT_PG', re: /new\s+pg\.Pool\s*\(/ },
  { id: 'SPAWN', re: /\bspawnSync\s*\(|\bspawn\s*\(/ },
  { id: 'DEFAULT_PMO', re: /(?:\b(?:database|PGDATABASE|DB_NAME)\b\s*(?::|=|\|\|)|['"](?:-d|--dbname)['"]\s*,)\s*['"]pmo['"]|(?:-d|--dbname(?:=|\s))\s*pmo\b|\/pmo(['"?/]|$)/ },
  { id: 'DEFAULT_3000', re: /localhost:3000|127\.0\.0\.1:3000|\[::1\]:3000/ },
  { id: 'DEFAULT_5433', re: /['"]543[23]['"]|[^0-9a-zA-Z_]543[23]\b/ },
];
const GUARD_IMPORT_RE = /from\s+['"][^'"]*test-target\.mjs['"]|require\(\s*['"][^'"]*test-target\.mjs['"]\s*\)/;
// Lõi harness và chính test guard: trigger trong đó đã được guard bao.
const CORE = new Set([
  'scripts/with-test-db.mjs',
  'scripts/check-test-targets.mjs',
  'tests/tools/test-target.mjs',
  'tests/tools/test-io-boundary.cjs', // Runtime boundary, exercised by db-io-boundary.mjs.
  'tests/tools/remediation-fixtures.mjs',
  'scripts/lib/offline-process.mjs',
]);
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'artifacts', 'data', 'uploads', 'reference_sheets', '.demo']);
// Script CHỈ ĐỌC được miễn trigger, kèm lý do in ra mỗi lần chạy. Không miễn
// test/helper: chúng phải import guard thật (bài học: comment khoe guard không miễn).
const READ_ONLY_SCRIPT_EXEMPT = new Map([
  ['scripts/check-production-readiness.mjs',
    'chỉ GET /api/health + /api/ready; không SQL, không spawn, không ghi; mặc định :3000 là mục tiêu đo đã ghi trong docs/PRODUCTION_READINESS_VI.md'],
]);
// Test guard chứa pattern xấu làm dữ liệu phủ định — allowlist theo tên rõ lý do.
const allowlistedTest = (rel) => /^tests\/e2e\/remediation-T\d+\.mjs$/.test(rel);

// Tách code khỏi comment (nhận biết quote/escape; template ${} tính gần đúng).
// Comment không bao giờ miễn trừ — chỉ import guard thật mới miễn.
function codeParts(source) {
  const lines = source.split('\n');
  const out = [];
  let block = false;
  for (const raw of lines) {
    let code = '';
    let quote = null;
    for (let i = 0; i < raw.length; i++) {
      const c = raw[i];
      const two = raw.slice(i, i + 2);
      if (block) {
        if (two === '*/') { block = false; i++; }
        continue;
      }
      if (quote) {
        code += c;
        if (c === '\\') { code += raw[i + 1] || ''; i++; } else if (c === quote) quote = null;
        continue;
      }
      if (two === '//') break;
      if (two === '/*') { block = true; i++; continue; }
      if (c === "'" || c === '"' || c === '`') quote = c;
      code += c;
    }
    out.push(code);
  }
  return out;
}

// Guard calls inside documentation strings are not executable validation.
function maskLiterals(code) {
  let quote=null, result='';
  for(let i=0;i<code.length;i++) {
    const c=code[i];
    if(quote) {
      result+=c==='\n'?'\n':' ';
      if(c==='\\'){i++;result+=' ';}else if(c===quote)quote=null;
    }else if(c==='"'||c==="'"||c==='`'){quote=c;result+=' ';}else result+=c;
  }
  return result;
}

function walk(dir, files = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      walk(join(dir, e.name), files);
    } else if (/\.(mjs|js|cjs)$/.test(e.name)) {
      files.push(join(dir, e.name));
    }
  }
  return files;
}

function scanFile(abs, root) {
  const rel = relative(root, abs).replace(/\\/g, '/');
  if (CORE.has(rel) || allowlistedTest(rel) || READ_ONLY_SCRIPT_EXEMPT.has(rel)) return [];
  const src = readFileSync(abs, 'utf8');
  const code = codeParts(src).join('\n');
  const sideEffectGuard = [...code.matchAll(/import\s+['"]([^'"]*(?:require-test-target|require-operation-target)\.mjs)['"]\s*;/g)].some(match => {
    const path = relative(root, resolve(abs, '..', match[1])).replaceAll('\\','/');
    return ['tests/tools/require-test-target.mjs','scripts/lib/require-operation-target.mjs'].includes(path);
  });
  const invokedGuard = GUARD_IMPORT_RE.test(code) && /\b(?:resolveTestTarget|assertTestTarget|assertGuidedTarget|assertDemoDatabase|assertPrivateClusterPort|assertWatchdogTarget)\s*\(/.test(maskLiterals(code));
  if (sideEffectGuard || invokedGuard) return [];
  const found = [];
  codeParts(src).forEach((code, idx) => {
    if (!code.trim()) return;
    for (const r of RULES) {
      if (r.re.test(code)) {
        found.push({ file: rel, line: idx + 1, rule: r.id, snippet: code.trim().replace(/\s+/g, ' ').slice(0, 140) });
      }
    }
  });
  return found;
}

const argv = process.argv.slice(2);
const dirFlag = argv.indexOf('--scan-dir');
const root = resolve(dirFlag >= 0 ? argv[dirFlag + 1] : process.cwd());
const asJson = argv.includes('--json');
if (!existsSync(root)) {
  console.error(`check-test-targets: không thấy thư mục ${root}`);
  process.exit(2);
}
const bases = dirFlag >= 0 ? [root] : ['scripts', 'tests'].map((d) => join(root, d)).filter((d) => existsSync(d));
const files = bases.flatMap((b) => walk(b));
const violations = files.flatMap((f) => scanFile(f, root));
const exempt = files
  .map((f) => relative(root, f).replace(/\\/g, '/'))
  .filter((rel) => READ_ONLY_SCRIPT_EXEMPT.has(rel));
const byRule = {};
for (const v of violations) byRule[v.rule] = (byRule[v.rule] || 0) + 1;

if (asJson) {
  await new Promise(resolve => process.stdout.write(JSON.stringify({ root, files: files.length, violations, exempt, summary: { files: files.length, violations: violations.length, byRule } }, null, 2)+'\n', resolve));
} else if (violations.length) {
  for (const rel of exempt) console.log(`MIỄN ${rel} — ${READ_ONLY_SCRIPT_EXEMPT.get(rel)}`);
  for (const v of violations) console.log(`${v.file}:${v.line} ${v.rule} ${v.snippet}`);
  console.log(`SUMMARY files=${files.length} violations=${violations.length} byRule=${JSON.stringify(byRule)}`);
} else {
  for (const rel of exempt) console.log(`MIỄN ${rel} — ${READ_ONLY_SCRIPT_EXEMPT.get(rel)}`);
  console.log(`OK files=${files.length} no violations`);
  console.log(`SUMMARY files=${files.length} violations=0 byRule={}`);
}
process.exit(violations.length ? 1 : 0);
