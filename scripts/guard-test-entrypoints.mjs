#!/usr/bin/env node
import '../tests/tools/require-test-target.mjs';
// Idempotent migration of the scanner's unguarded entrypoint ledger. This does
// not execute a scanned file. Operational exceptions have dedicated boundaries.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative } from 'node:path';
import { runOfflineAnalysis } from './lib/offline-process.mjs';
const result=runOfflineAnalysis('targets',[],{encoding:'utf8',maxBuffer:16*1024*1024});
const output=result.stdout;
const report=JSON.parse(output);
const operations=new Set(['scripts/lib/psql.mjs','scripts/db-watchdog.mjs']);
const dedicated=new Set(['scripts/verify-clean-install.mjs','scripts/check-frontend-lint.mjs','scripts/guard-test-entrypoints.mjs']);
// Thư viện fixture, không phải entrypoint: chúng được `with-test-db.mjs` import
// TRƯỚC khi harness đặt DATABASE_URL. Guard ở đây sẽ ném ngay lúc import và làm
// hỏng cả bộ test; biên giới target nằm ở harness gọi chúng.
const libraries=new Set(['tests/tools/fixture-data.mjs','tests/tools/guided-scenario.mjs']);
const changes=[];
for(const file of new Set(report.violations.map(v=>v.file))) {
  if(dedicated.has(file)||libraries.has(file))continue;
  const module=operations.has(file)?'scripts/lib/require-operation-target.mjs':'tests/tools/require-test-target.mjs';
  let path=relative(dirname(file),module).replaceAll('\\','/');if(!path.startsWith('.'))path='./'+path;
  const guard=`import '${path}';\n`;
  let src=readFileSync(file,'utf8');if(src.includes(guard))continue;
  const pos=src.startsWith('#!')?src.indexOf('\n')+1:0;
  src=src.slice(0,pos)+guard+src.slice(pos);
  if(process.argv.includes('--write'))writeFileSync(file,src);
  changes.push({file,guard:module});
}
console.log(JSON.stringify({mode:process.argv.includes('--write')?'write':'preview',changes},null,2));
