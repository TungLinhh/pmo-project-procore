#!/usr/bin/env node
// Tài liệu nói sai trạng thái — bắt đúng những câu đã phải sửa tay trong đợt này.
//
// Vì sao cần: cùng một loại câu sai quay lại nhiều lần sau mỗi lần sửa tay:
// "15 mục chưa ký", "16 mục quyết định", "141 bài kiểm", "dữ liệu mẫu sẵn sàng sau khi
// cài". Mỗi lần sửa là một lần nữa nó sẽ trôi. Script này để lần sau nó tự đỏ.
//
// Ba quy tắc, mỗi quy tắc có ngữ cảnh miễn trừ riêng (xem RULES):
//   1. SIGNED_COUNT  — "N mục chưa ký / chờ ký / quyết định" với N ∈ {9,13,15,16}.
//      Trạng thái hiện hành: 17 mục đã chốt solo 2026-10-11, bảng chữ ký PMO/CEO trống.
//   2. SEED_DEMO     — khẳng định bản cài mới có dữ liệu mẫu. Hiện tại: 0 dự án, 0 zone.
//   3. TEST_COUNT    — số bài kiểm cứng ("141 bài", "146 bài") không kèm ngày đo.
//
// Ngữ cảnh miễn trừ, theo thứ tự:
//   a) CÙNG ĐOẠN (khối dòng liền nhau) chứa dấu hiệu hợp lệ của quy tắc đó.
//   b) KHỐI GHI CHÚ NGAY TRÊN là blockquote / "Ghi chú" / "Lịch sử".
//   c) CẢ FILE tự khai là bản ghi lịch sử ở đầu file (HISTORY_RX, 25 dòng đầu):
//      "TÀI LIỆU LỊCH SỬ", "bản ghi tại thời điểm", "Nội dung lịch sử",
//      "Cập nhật <ngày> … lịch sử/bản ghi". Khi đó mọi con số trong file là số đo
//      lịch sử, không phải trạng thái hiện hành.
//   d) ALLOWED bên dưới: miễn trừ tường minh từng file/quy tắc kèm lý do, và script
//      in ra mục nào đã dùng. Không có miễn trừ im lặng.
//
// Chỉ quét file `.md` do git theo dõi (`git ls-files '*.md'`) nên không chạm
// node_modules; `artifacts/` và `delivery/` bị bỏ qua vì là kho lịch sử.
//
//   node scripts/check-docs-status.mjs
//   node scripts/check-docs-status.mjs --json
//   node scripts/check-docs-status.mjs --path=/tmp/x.md     # kiểm một file ngoài repo
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve, relative } from 'node:path';

const args = process.argv.slice(2);
const JSON_OUT = args.includes('--json');
const PATHS = args.filter((a) => a.startsWith('--path=')).map((a) => a.slice('--path='.length));

// Thư mục lịch sử: không quét. Chỉ áp cho danh sách từ git; `--path` do người dùng
// chỉ định thì luôn quét.
const SKIP_PREFIXES = ['artifacts/', 'delivery/'];

// Dấu hiệu file tự khai là bản ghi lịch sử, tìm trong 25 dòng đầu. Cố ý hẹp: một
// câu "lịch sử" nằm sâu trong thân bài không miễn trừ cả file.
const HISTORY_RX = /TÀI LIỆU LỊCH SỬ|bản ghi tại thời điểm|Nội dung lịch sử|Cập nhật \d{4}-\d{2}-\d{2}[^\n]{0,100}(?:lịch sử|bản ghi)/i;
const HISTORY_LINES = 25;

// Miễn trừ tường minh. `match` (tuỳ chọn) giới hạn vào dòng chứa chuỗi đó, để một
// miễn trừ không che luôn câu sai mới thêm sau này.
const ALLOWED = [
  {
    file: 'AGENTS.md',
    rule: 'TEST_COUNT',
    reason: '141 bài nằm trong bài học lịch sử đã đo ở đợt trước, không phải trạng thái hiện hành',
  },
  {
    file: 'docs/CODEBASE_BUG_AUDIT.md',
    rule: 'TEST_COUNT',
    reason: 'sổ lỗi ghi theo từng đợt; mỗi con số là số đo của đợt đó, không phải số hiện tại',
  },
  {
    file: 'docs/REDESIGN_CORE.md',
    rule: 'SEED_DEMO',
    match: 'Seed demo trong `backend/src/db/init.js`',
    reason: 'mục trong danh sách "Việc xoá ngay trong pha 0" — thứ đã xoá, không phải khẳng định còn dữ liệu mẫu',
  },
];

// Dấu hiệu hợp lệ trong ngữ cảnh. So khớp sau khi lower-case, nên viết thường.
const VALID_SIGNED = ['đã chốt solo', 'acceptance_status_vi', 'bản ghi', 'lịch sử', 'cập nhật 2026-12-07'];
// Phủ định / đã xoá. Ba mục đầu là yêu cầu của đề bài; phần còn lại là cách diễn đạt
// tương đương đã gặp thật trong tài liệu ("không seed demo", "seed demo bị xoá").

const VALID_SEED = [
  'không còn', 'đã xoá', 'đã bỏ',
  'không khôi phục', 'không seed', 'không có seed', 'không dùng seed', 'chưa có seed', 'bị xoá',
];

const RULES = [
  {
    id: 'SIGNED_COUNT',
    // "15 mục chưa ký", "16 mục quyết định", "9 mục chờ ký"… Số đứng ngay trước "mục".
    rx: /\b(?:9|13|15|16)\s+mục\s+(?:chưa ký|chờ ký|quyết định)/gi,
    describe: 'số mục quyết định/chờ ký đã cũ (hiện hành: 17 mục đã chốt solo 2026-10-11)',
    valid: VALID_SIGNED,
  },
  {
    id: 'SEED_DEMO',
    rx: /dữ liệu mẫu sẵn sàng|seed demo|demo dataset|npm run demo:/gi,
    describe: 'khẳng định bản cài mới có dữ liệu mẫu (hiện hành: 0 dự án, 0 zone)',
    valid: VALID_SEED,
  },
  {
    id: 'TEST_COUNT',
    rx: /\b1\d\d bài/gi,
    describe: 'số bài kiểm cứng không kèm ngày đo',
    // Miễn trừ khi cùng đoạn có "tại thời điểm", hoặc có "đo" kèm một ngày cụ thể.
    valid: [],
    extra: (ctx) => /\btại thời điểm\b/i.test(ctx)
      || (/đo/i.test(ctx) && /\b\d{1,2}\/\d{1,2}\/\d{4}\b|\b\d{4}-\d{2}-\d{2}\b/.test(ctx)),
  },
];

function listMarkdown() {
  if (PATHS.length) {
    const out = [];
    for (const p of PATHS) {
      const abs = resolve(p);
      if (statSync(abs).isDirectory()) {
        for (const n of readdirSync(abs)) {
          const q = join(abs, n);
          if (statSync(q).isDirectory()) out.push(...listMarkdownDir(q));
          else if (q.endsWith('.md')) out.push(q);
        }
      } else out.push(abs);
    }
    return out;
  }
  return execFileSync('git', ['ls-files', '*.md'], { encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
    .filter((f) => !SKIP_PREFIXES.some((p) => f.startsWith(p)));
}

function listMarkdownDir(dir) {
  const out = [];
  for (const n of readdirSync(dir)) {
    const q = join(dir, n);
    if (statSync(q).isDirectory()) out.push(...listMarkdownDir(q));
    else if (q.endsWith('.md')) out.push(q);
  }
  return out;
}

// Khối đoạn: dòng liền nhau không trống. Trả về chỉ số dòng bắt đầu khối cho mỗi dòng.
function blockStarts(lines) {
  const starts = new Array(lines.length).fill(-1);
  let cur = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].trim() === '') { cur = -1; starts[i] = -1; } else { if (cur === -1) cur = i; starts[i] = cur; }
  }
  return starts;
}

function blockText(lines, starts, i) {
  const s = starts[i];
  if (s === -1) return '';
  const out = [];
  for (let j = s; j < lines.length && lines[j].trim() !== ''; j += 1) out.push(lines[j]);
  return out.join('\n');
}

// Ngữ cảnh của một dòng: đoạn chứa nó + tiêu đề gần nhất phía trên + blockquote/ghi chú
// ngay trên. Không lấy cả file: một câu "lịch sử" ở xa không được miễn trừ câu này.
function context(lines, starts, i) {
  const parts = [blockText(lines, starts, i)];
  for (let j = i - 1; j >= 0; j -= 1) {
    if (/^#{1,6}\s/.test(lines[j])) { parts.push(lines[j]); break; }
  }
  // Khối ngay trên, nếu là ghi chú (blockquote hoặc mở đầu bằng Ghi chú/Note/Lịch sử),
  // hoặc là câu mở đầu danh sách kết thúc bằng ':' ("Đo trên nhánh … (2026-12-01):").
  // Dòng ':' + danh sách là một đoạn về mặt ý nghĩa, dù markdown có dòng trống giữa.
  let j = starts[i] - 1;
  while (j >= 0 && lines[j].trim() === '') j -= 1;
  if (j >= 0) {
    const s = starts[j];
    if (s !== -1) {
      const prev = blockText(lines, starts, j);
      if (/^\s*>/.test(prev) || /^\s*(?:\*\*)?(?:ghi chú|note|lịch sử)/i.test(prev)) parts.push(prev);
      else if (/:\s*$/.test(prev.trimEnd())) parts.push(prev);
    }
  }
  return parts.join('\n').toLowerCase();
}

// Cắt ngắn nhưng giữ chỗ sai: cửa sổ đặt quanh vị trí khớp, không cắt từ đầu dòng.
function snippet(line, index, max = 160) {
  const t = line.trim();
  if (t.length <= max) return t;
  const pos = Math.max(0, Math.min(index - (line.length - line.trimStart().length), t.length - 1));
  let start = Math.max(0, pos - Math.floor(max / 3));
  let end = Math.min(t.length, start + max);
  start = Math.max(0, end - max);
  return `${start > 0 ? '…' : ''}${t.slice(start, end).trim()}${end < t.length ? '…' : ''}`;
}

// Đường dẫn tương đối từ gốc repo để ALLOWED và đầu ra ổn định (--path cho ra đường
// dẫn tuyệt đối; so khớp ALLOWED phải theo cùng một dạng).
const rel = (f) => (f.startsWith(process.cwd()) ? relative(process.cwd(), f) : f);

const files = listMarkdown();
const violations = [];
const historySkipped = [];
const usedExemptions = [];

for (const file of files) {
  const src = readFileSync(file, 'utf8');
  const lines = src.split('\n');
  const starts = blockStarts(lines);
  const head = lines.slice(0, HISTORY_LINES).join('\n');
  if (HISTORY_RX.test(head)) { historySkipped.push(file); continue; }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim()) continue;
    for (const rule of RULES) {
      rule.rx.lastIndex = 0;
      const matches = [...line.matchAll(rule.rx)];
      if (!matches.length) continue;
      const ctx = context(lines, starts, i);
      if (rule.valid.some((v) => ctx.includes(v))) continue;
      if (rule.extra?.(ctx)) continue;

      const allow = ALLOWED.find((a) => a.file === rel(file) && a.rule === rule.id
        && (!a.match || line.includes(a.match)));
      if (allow) {
        usedExemptions.push({ file, rule: rule.id, line: i + 1, reason: allow.reason });
        continue;
      }
      violations.push({
        file,
        line: i + 1,
        rule: rule.id,
        text: snippet(line, matches[0].index),
      });
    }
  }
}

if (JSON_OUT) {
  console.log(JSON.stringify({
    ok: violations.length === 0,
    scanned: files.length,
    historySkipped: historySkipped.map(rel),
    exemptions: usedExemptions.map((e) => ({ ...e, file: rel(e.file) })),
    violations: violations.map((v) => ({ ...v, file: rel(v.file) })),
  }, null, 2));
  process.exit(violations.length ? 1 : 0);
}

for (const v of violations) {
  console.log(`FAIL — ${rel(v.file)}:${v.line}: [${v.rule}] ${v.text}`);
}
if (violations.length) {
  const byRule = {};
  for (const v of violations) byRule[v.rule] = (byRule[v.rule] || 0) + 1;
  console.log(`\n${violations.length} vi phạm ở ${new Set(violations.map((v) => v.file)).size} file`
    + ` (${Object.entries(byRule).map(([k, n]) => `${k}=${n}`).join(', ')}), đã quét ${files.length} file.`);
  for (const rule of RULES) console.log(`  ${rule.id}: ${rule.describe}`);
  console.log('  Sửa tài liệu theo trạng thái hiện hành, hoặc thêm ghi chú lịch sử / mục ALLOWED kèm lý do.');
  process.exit(1);
}

console.log(`PASS — ${files.length} file đã quét`);
if (historySkipped.length) {
  console.log(`  bản ghi lịch sử (bỏ qua cả file): ${historySkipped.map(rel).join(', ')}`);
}
if (usedExemptions.length) {
  console.log('  miễn trừ đã khai báo và đã dùng:');
  // Gom theo file+quy tắc: 11 dòng cùng lý do in thành một dòng kèm danh sách số dòng.
  const groups = new Map();
  for (const e of usedExemptions) {
    const key = `${rel(e.file)}\u0000${e.rule}\u0000${e.reason}`;
    if (!groups.has(key)) groups.set(key, { file: rel(e.file), rule: e.rule, reason: e.reason, lines: [] });
    groups.get(key).lines.push(e.line);
  }
  for (const g of groups.values()) console.log(`    ${g.file}  ${g.rule}  dòng ${g.lines.join(', ')}  — ${g.reason}`);
}
