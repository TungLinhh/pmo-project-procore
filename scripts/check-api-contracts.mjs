#!/usr/bin/env node
// T60: registry tĩnh mọi API wrapper trong frontend/src/api/index.js.
// Trích method + path template từng wrapper, chuẩn hoá `${...}` → :p, báo mục
// không phân tích được (unparsed). Đối chiếu sống (route tồn tại, 404-JSON,
// 403/404 theo role) nằm ở tests/e2e/remediation-route-actions.mjs.
//   node scripts/check-api-contracts.mjs [--json]
// Exit 0 khi 100% wrappers phân tích được, 1 khi còn mục mù.
import { readFileSync } from 'node:fs';

const SRC = 'frontend/src/api/index.js';
const src = readFileSync(SRC, 'utf8');

// Bắt: name: (args) => request(`/path`, { method: 'POST', ... }) / requestPage /
// authorizedFetch — path là string thường, template không nội suy, hoặc template
// có nội suy; method mặc định GET.
const entries = [];
const lines = src.split('\n');
let currentGroup = null;
for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  const group = /^\s*export const (\w+) = \{/.exec(line);
  if (group) currentGroup = group[1];
  const m = /^\s*([A-Za-z_$][\w$]*)\s*:\s*(?:async\s*)?\(([^)]*)\)\s*=>\s*(request|requestPage|authorizedFetch)\(/.exec(line);
  if (!m || !currentGroup) continue;
  const [, name, , caller] = m;
  // Nối các dòng tiếp theo tới khi đủ ngoặc của lời gọi.
  let chunk = line;
  let depth = (chunk.match(/\(/g) || []).length - (chunk.match(/\)/g) || []).length;
  let j = i;
  while (depth > 0 && j + 1 < lines.length) {
    j++;
    chunk += '\n' + lines[j];
    depth += (lines[j].match(/\(/g) || []).length - (lines[j].match(/\)/g) || []).length;
  }
  const call = chunk.slice(chunk.indexOf(caller + '(') + caller.length + 1);
  const pathM = /^\s*(['"`])((?:(?!\1)[^\\]|\\.)*)\1/.exec(call);
  const methodM = /method\s*:\s*['"](GET|POST|PUT|PATCH|DELETE)['"]/.exec(chunk);
  entries.push({
    id: `${currentGroup}.${name}`,
    line: i + 1,
    method: methodM ? methodM[1] : 'GET',
    rawPath: pathM ? pathM[2] : null,
    caller,
    parsed: Boolean(pathM),
  });
}

const normalize = (raw) => raw
  .replace(/\$\{[^}]+\}/g, ':p')
  .replace(/\?.*$/, '');

const registry = entries.map((e) => ({
  ...e,
  path: e.rawPath ? normalize(e.rawPath) : null,
  dynamic: e.rawPath ? (e.rawPath.match(/\$\{[^}]+\}/g) || []).length : 0,
}));
const unparsed = registry.filter((e) => !e.parsed);
const dynamicCount = registry.filter((e) => e.dynamic > 0).length;
const ok = unparsed.length === 0;
const asJson = process.argv.includes('--json');

if (asJson) {
  console.log(JSON.stringify({ total: registry.length, dynamic: dynamicCount, unparsed, ok }, null, 2));
} else if (!ok) {
  for (const u of unparsed) console.log(`UNPARSED ${u.id} (dòng ${u.line})`);
  console.log(`SUMMARY total=${registry.length} dynamic=${dynamicCount} unparsed=${unparsed.length}`);
} else {
  console.log(`OK total=${registry.length} dynamic=${dynamicCount} unparsed=0`);
  const groups = {};
  for (const e of registry) groups[e.id.split('.')[0]] = (groups[e.id.split('.')[0]] || 0) + 1;
  console.log(`GROUPS ${Object.entries(groups).map(([g, n]) => `${g}=${n}`).join(' ')}`);
}
process.exit(ok ? 0 : 1);
