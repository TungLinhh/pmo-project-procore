#!/usr/bin/env node
// Chặn hai kiểu tái phát của lỗi "một dòng bất kỳ đổi cả dự án sang v2":
//
//   1. `detected.*` ngoài `lib/control-v2.js` (nơi định nghĩa trường deprecated).
//      Reader phải đọc `sources.resolved.<domain>.source` của
//      `lib/source-of-truth.js`, không đọc cờ boolean thô.
//   2. Tên bảng nguồn ngoài `lib/source-of-truth.js` trong các reader điều khiển.
//      Chỉ adapter ở đó được tự chọn bảng; reader dùng hàm read* (hoặc mảnh SQL
//      do source-of-truth xuất).
//
// Allowlist là TƯỜNG MINH và in ra mỗi lần chạy — không có ngoại lệ ngầm.
//
//   node scripts/check-source-selection.mjs            # cây thật
//   node scripts/check-source-selection.mjs --root=tests/e2e/fixtures/source-selection-bad
//                                                      # fixture cố ý sai ⇒ exit 1
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = resolve(process.argv.find((a) => a.startsWith('--root='))?.slice(7) || '.');
const BACKEND = join(ROOT, 'backend/src');
if (!existsSync(BACKEND)) {
  console.error(`  ✗ không thấy ${BACKEND}`);
  process.exit(1);
}

function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return walk(p);
    return /\.js$/.test(p) ? [p] : [];
  });
}

const rel = (file) => relative(ROOT, file).split('\\').join('/');
// Bỏ dòng comment nguyên dòng: ví dụ `// ... detected.progress ...` không phải
// code đang chạy. Comment cuối dòng vẫn được giữ để tránh bỏ sót code thật.
const codeLines = (src) => src.split('\n').map((line, i) => ({ line, no: i + 1 }))
  .filter(({ line }) => {
    const t = line.trimStart();
    return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*'));
  });

// ── 1. detected.* ─────────────────────────────────────────────────────────
const DETECTED_ALLOW = new Map([
  ['backend/src/lib/control-v2.js', 'định nghĩa trường deprecated + aggregate'],
]);
const findings = [];
let detectedHits = 0;
for (const file of walk(BACKEND)) {
  const r = rel(file);
  if (DETECTED_ALLOW.has(r)) continue;
  for (const { line, no } of codeLines(readFileSync(file, 'utf8'))) {
    if (!/\bdetected\./.test(line)) continue;
    detectedHits += 1;
    findings.push({ rule: 'detected', file: r, line: no, snippet: line.trim().slice(0, 110) });
  }
}

// ── 2. Tên bảng nguồn ─────────────────────────────────────────────────────
// Chỉ các bảng đánh dấu NGUỒN của một miền (không phải bảng chi tiết như
// purchase_order_lines / goods_receipts / progress_entries).
const MARKER_TABLES = [
  'submittals', 'shop_drawings', 'material_submittals',
  'purchase_orders', 'materials', 'activities', 'construction_schedule_items',
];
// Reader điều khiển trong phạm vi kiểm.
const READER_FILES = [
  'backend/src/lib/control-v2.js',
  'backend/src/lib/health.js',
  'backend/src/lib/attention.js',
  'backend/src/lib/s-curves.js',
  'backend/src/lib/pillar-gates.js',
  'backend/src/lib/pillar-sim.js',
  'backend/src/lib/project-report.js',
  'backend/src/lib/project-report-html.js',
  'backend/src/lib/metrics/service.js',
  'backend/src/lib/ai/watcher.js',
  'backend/src/lib/ai/retrieval.js',
  'backend/src/routes/dashboard.js',
  'backend/src/routes/jobs.js',
  'backend/src/routes/otd.js',
  'backend/src/lib/work-items.js',
  'backend/src/lib/suspensions/service.js',
];
// Ngoại lệ đã đo: file nào còn gọi tên bảng nào, vì sao.
const TABLE_ALLOW = new Map([
  ['backend/src/lib/control-v2.js', ['activities:',
    'aggregate BOQ dùng duration của activities để cân trọng số; chưa rút vào adapter']],
  ['backend/src/lib/pillar-gates.js', ['construction_schedule_items:', 'shop_drawings:', 'material_submittals:', 'materials:',
    'work-item gate metrics đọc chi tiết theo work_item; chưa có adapter work_item']],
  ['backend/src/lib/pillar-sim.js', ['construction_schedule_items:',
    'mô phỏng/apply ghi vào lịch planner (construction_schedule_items), không phải nguồn hiển thị']],
  ['backend/src/lib/metrics/service.js', ['activities:', 'submittals:', 'purchase_orders:', 'shop_drawings:', 'materials:', 'material_submittals:', 'construction_schedule_items:',
    'nhánh scoped()/history/fingerprint sau khi đã chọn nguồn bằng source-of-truth']],
  ['backend/src/lib/ai/retrieval.js', ['submittals:', 'activities:', 'purchase_orders:', 'shop_drawings:', 'materials:', 'material_submittals:', 'construction_schedule_items:',
    'corpus legacy đọc trực tiếp sau khi điều kiện ẩn đã qua v2ExistsSql']],
  ['backend/src/routes/dashboard.js', ['submittals:',
    'rollup tenant-wide; phần health đã qua source-of-truth, các COUNT trực tiếp chưa chuyển trong lượt này']],
  ['backend/src/lib/work-items.js', ['shop_drawings:', 'materials:', 'material_submittals:', 'construction_schedule_items:',
    'chi tiết theo work_item; chưa có adapter work_item trong source-of-truth']],
  ['backend/src/lib/suspensions/service.js', ['construction_schedule_items:',
    'suspension áp lên lịch planner, không phải nguồn hiển thị']],
  ['backend/src/routes/jobs.js', ['submittals:',
    'ball-in-court là cột v2-only (9999cf): hàng legacy có due_at NULL nên job không đọc nguồn legacy là đúng thiết kế']],
]);
const allowedTables = (r) => new Set((TABLE_ALLOW.get(r) || [])
  .filter((entry) => entry.includes(':'))
  .flatMap((entry) => entry.split(':')[0].split(',').map((x) => x.trim()))
  .filter(Boolean));
let tableHits = 0;
for (const r of READER_FILES) {
  const file = join(ROOT, r);
  if (!existsSync(file)) continue;
  const allowed = allowedTables(r);
  for (const { line, no } of codeLines(readFileSync(file, 'utf8'))) {
    for (const table of MARKER_TABLES) {
      if (allowed.has(table)) continue;
      // Chỉ tính là "gọi tên bảng nguồn" khi nó nằm ở vị trí ĐỌC bảng: SQL
      // (FROM/JOIN/INTO/UPDATE) hoặc helper scoped('<table>'). Tên miền
      // (`material_submittals`), khoá JSON hay tên biến không tính.
      const readsTable = new RegExp(`(?:\\bFROM\\s+|\\bJOIN\\s+|\\bINTO\\s+|\\bUPDATE\\s+)${table}\\b`).test(line)
        || new RegExp(`scoped\\(['\"]${table}['\"]\\)`).test(line);
      if (!readsTable) continue;
      tableHits += 1;
      findings.push({ rule: 'table', file: r, line: no, snippet: `${table}: ${line.trim().slice(0, 90)}` });
    }
  }
}

// ── In ────────────────────────────────────────────────────────────────────
console.log('  Allowlist (tường minh):');
for (const [file, reason] of DETECTED_ALLOW) console.log(`    detected.*  ${file} — ${reason}`);
for (const [file, entries] of TABLE_ALLOW) console.log(`    bảng nguồn ${file} — ${entries.join(' · ')}`);
if (findings.length) {
  console.log(`\n  ✗ ${findings.length} vi phạm (detected=${detectedHits}, bảng=${tableHits}):`);
  for (const f of findings) console.log(`     [${f.rule}] ${f.file}:${f.line}  ${f.snippet}`);
  console.log('\n     Sửa: đọc sources.resolved.<domain>.source hoặc dùng adapter trong lib/source-of-truth.js.');
  process.exit(1);
}
console.log(`\n  ✓ ${detectedHits} detected.* ngoài allowlist; ${tableHits} tên bảng nguồn ngoài allowlist — sạch.`);
