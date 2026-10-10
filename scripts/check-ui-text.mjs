#!/usr/bin/env node
// T61: quét tĩnh key i18n — mọi t('k')/th() dùng trong code phải có ở CẢ vi.js lẫn en.js.
// Không quét giá trị dịch (thuộc review ảnh), chỉ quét phủ key (tránh key ma → key thô).
//   node scripts/check-ui-text.mjs [--json]
// Exit 0 khi đủ, 1 khi thiếu key.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = [];
const walk = (dir) => {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) { if (!['node_modules', 'dist'].includes(f)) walk(p); }
    else if (/\.jsx?$/.test(f)) files.push(p);
  }
};
walk('frontend/src');

const used = new Set();
// t('key') / t("key") — bỏ qua key động (biến, template có ${}).
for (const f of files) {
  const raw = readFileSync(f, 'utf8');
  // Bỏ comment (tránh t('...') trong chú thích) — giữ string.
  const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  for (const m of src.matchAll(/(?<![\w$])t\(\s*(['"])((?:(?!\1)[^\\$]|\\.)*)\1\s*[,)]/g)) {
    if (!m[2].includes('${')) used.add(m[2]);
  }
}
const vi = readFileSync('frontend/src/i18n/vi.js', 'utf8');
const en = readFileSync('frontend/src/i18n/en.js', 'utf8');
const has = (src, k) => src.includes(`'${k}'`) || src.includes(`"${k}"`);
const missingVi = [...used].filter((k) => !has(vi, k)).sort();
const missingEn = [...used].filter((k) => !has(en, k)).sort();
const ok = missingVi.length === 0 && missingEn.length === 0;

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ keys: used.size, missingVi, missingEn, ok }, null, 2));
} else if (!ok) {
  for (const k of missingVi) console.log(`MISSING-VI ${k}`);
  for (const k of missingEn) console.log(`MISSING-EN ${k}`);
  console.log(`SUMMARY keys=${used.size} missingVi=${missingVi.length} missingEn=${missingEn.length}`);
} else {
  console.log(`OK keys=${used.size} files=${files.length} vi+en đủ`);
}
process.exit(ok ? 0 : 1);
