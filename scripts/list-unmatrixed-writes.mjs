// Liệt kê route ghi (POST/PATCH/PUT/DELETE) chỉ chốt bằng `requireRole` — tức bỏ qua
// `lib/permissions.js` hoàn toàn. Đây là cùng lớp lỗi đã tìm ra ở
// `/api/schedule-scenarios/*` (đợt 16 mục 7: ánh xạ nhầm module nên CEO luôn 403).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const DIR = 'backend/src/routes';
const rows = [];

for (const name of readdirSync(DIR).filter((f) => f.endsWith('.js'))) {
  const src = readFileSync(join(DIR, name), 'utf8');
  const lines = src.split('\n');
  // Gate cap file: moi doan router.use(...) ap cho moi route ben duoi. Cat theo
  // segment (router.use|get|post|...) thay vi theo dau dong, vi nhieu file viet
  // minified nhieu lenh tren mot dong. Ban cu bo qua lop nay nen dem thua.
  // Quyet dinh solo 2026-10-11 (muc 16).
  const segments = src.split(/(?=router\.(use|get|post|put|patch|delete)\()/g).filter((s) => s);
  const useSegs = [];
  for (let k = 1; k < segments.length - 1; k += 2) {
    if (segments[k] === 'use') useSegs.push(segments[k + 1]);
  }
  const fileUses = useSegs.join('\n');
  const fileRoles = (fileUses.match(/requireRole\(([^)]*)\)/) || [])[1] || '';
  const fileMatrix = /permissionMiddleware|requirePermission|canAccess/.test(fileUses);
  const fileScope = /requireProjectAccess|checkProjectAccess/.test(fileUses);
  const fileAuth = /requireAuth/.test(fileUses);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^router\.(post|patch|put|delete)\(\s*['"`]([^'"`]+)['"`]/);
    if (!m) continue;
    // Gom toàn bộ chuỗi trung gian của router chain cho tới `});` kết thúc.
    let block = lines[i];
    let j = i;
    while (!/\}\s*\)\s*;?\s*$/.test(block.trim()) && j + 1 < lines.length && j - i < 30) {
      j++;
      block += '\n' + lines[j];
    }
    const usesMatrix = /requirePermission|canAccess|checkProjectAccess/.test(block);
    const roles = (block.match(/requireRole\(([^)]*)\)/) || [])[1] || '';
    if (usesMatrix) continue;
    const line = src.slice(0, lines.slice(0, i).join('\n').length).split('\n').length;
    // Phan loai trung thuc: ma tran that su o block > matrix qua router.use >
    // role-gate (block hoac router.use) > khong co gate nao.
    const gate = roles.trim() || fileRoles.trim()
      ? `role:[${(roles.trim() || fileRoles.trim())}]${roles.trim() ? '' : ' (router.use)'}${fileMatrix ? '+matrix(router.use)' : ''}${fileScope ? '+scope(router.use)' : ''}`
      : (fileMatrix || fileScope || fileAuth ? `(khong role)${fileMatrix ? '+matrix(router.use)' : ''}${fileScope ? '+scope(router.use)' : ''}${fileAuth ? '+auth(router.use)' : ''}` : '(khong co gate)');
    const naked = !roles.trim() && !fileRoles.trim() && !fileMatrix && !fileScope && !fileAuth;
    rows.push({ file: name, line, verb: m[1].toUpperCase(), path: m[2], roles: roles.trim() || '(không có)', gate, naked });
  }
}

const byRole = new Map();
for (const r of rows) {
  for (const role of r.roles.match(/'([^']+)'/g)?.map((s) => s.slice(1, -1)) ?? ['—']) {
    byRole.set(role, (byRole.get(role) || 0) + 1);
  }
}
console.log(`  ${rows.length} route ghi khong dung ma tran trong block (giua nguyen dinh nghia cu de so sanh).`);
console.log('  Theo role được mở:', [...byRole].map(([k, v]) => `${k}=${v}`).join('  '));
const naked = rows.filter((r) => r.naked);
console.log(`  Khong co gate nao (block + router.use): ${naked.length}.`);
console.log('\n  Danh sách (file:dòng  VERB path  →  gate):');
for (const r of rows) console.log(`    ${r.file}:${r.line}  ${r.verb.padEnd(6)} ${r.path.padEnd(46)} ${r.gate}`);
if (naked.length) {
  console.log('\n  Can ra them (that su khong gate):');
  for (const r of naked) console.log(`    ${r.file}:${r.line}  ${r.verb.padEnd(6)} ${r.path}`);
}
