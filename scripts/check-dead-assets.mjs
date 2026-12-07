#!/usr/bin/env node
// T54: guard chứng minh 2 CSS chết trước khi xóa (DEAD01).
//
// Quét TOÀN BỘ tracked files (trừ artifacts sinh tự động): import JS/JSX,
// link HTML, test, docs tính năng, npm scripts. Tìm thấy消费者 nào → exit 1
// (cấm xóa). Chỉ docs/REMEDIATION_PLAN.md (kế hoạch, không phải tính năng) được
// miễn. ZIP manifest cũ không tính là consumer.
//
//   node scripts/check-dead-assets.mjs [--json]
// Exit 0 khi sạch (được xóa), 1 khi còn consumer.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const TARGETS = ['frontend/src/index.css', 'frontend/src/App.css'];
// Giữ documented components (kế hoạch cấm xóa): guard phải PASS khi chúng còn,
// và FAIL nếu ai đó xóa nhầm — kiểm tra sự tồn tại, không phải không-dùng.
// 2026-12-07: SubmittalHistory.jsx đã bị xoá có chủ đích ở Pha 9 (legacy shop →
// submittals v2, xem tests/e2e/legacy-retire.mjs) nên bỏ khỏi danh sách giữ.
const KEEP = ['frontend/src/components/CursorTooltip.jsx'];

function trackedFiles() {
  const out = execFileSync('git', ['ls-files'], { encoding: 'utf8' });
  return out.split('\n').filter((f) => f && !f.startsWith('artifacts/'));
}

function scanFile(file) {
  let src;
  try {
    src = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const hits = [];
  for (const target of TARGETS) {
    const base = target.split('/').pop();
    // Import JS/JSX/MJS (mọi dạng quote, có hoặc không có ./).
    const importRe = new RegExp(`(?:import|from)\\s*['"][^'"]*${base.replace('.', '\\.')}['"]|require\\s*\\(\\s*['"][^'"]*${base.replace('.', '\\.')}['"]\\s*\\)`);
    // Link stylesheet HTML.
    const linkRe = new RegExp(`<link[^>]+${base.replace('.', '\\.')}`);
    if (/\.(jsx?|mjs|cjs|ts|tsx)$/.test(file) && importRe.test(src)) {
      hits.push({ file, target, kind: 'import' });
    } else if (/\.html$/.test(file) && linkRe.test(src)) {
      hits.push({ file, target, kind: 'html-link' });
    } else if (/\.(md|mdx)$/.test(file) && file !== 'docs/REMEDIATION_PLAN.md') {
      // Docs tính năng nhắc file như tài sản đang dùng (kế hoạch remediation miễn).
      const docRe = new RegExp(`\`?${target.replace(/\//g, '\\/')}\`?.*(dùng|dang dùng|sử dụng|stylesheet|import|link)|stylesheet[^\\n]*\`?${base.replace('.', '\\.')}`);
      if (docRe.test(src)) hits.push({ file, target, kind: 'doc-feature' });
    } else if (/package\.json$/.test(file) && src.includes(base)) {
      hits.push({ file, target, kind: 'npm-script' });
    }
  }
  return hits;
}

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const files = trackedFiles();
const violations = files.flatMap(scanFile);
// KEEP chỉ bắt buộc khi repo có cây frontend/src (repo synthetic kiểm guard
// không có cây đó nên miễn — synthetic test evil-file vẫn fail đúng violations).
const hasTree = files.some((f) => f.startsWith('frontend/src/components/'));
const missingKeep = hasTree ? KEEP.filter((f) => !files.includes(f)) : [];
const ok = violations.length === 0 && missingKeep.length === 0;

if (asJson) {
  console.log(JSON.stringify({ files: files.length, violations, missingKeep, ok }, null, 2));
} else if (!ok) {
  for (const v of violations) console.log(`CONSUMER ${v.kind} ${v.file} -> ${v.target}`);
  for (const f of missingKeep) console.log(`MISSING-KEEP ${f} (không được xóa documented component)`);
  console.log(`SUMMARY files=${files.length} violations=${violations.length} missingKeep=${missingKeep.length}`);
} else {
  console.log(`OK files=${files.length} no consumers for ${TARGETS.join(', ')}; documented components present`);
}
process.exit(ok ? 0 : 1);
