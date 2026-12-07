#!/usr/bin/env node
// Kiểm sẵn sàng production bằng **một lệnh**, chỉ đọc.
//
//   node scripts/check-production-readiness.mjs [--base-url=URL] [--json]
//
// Script này KHÔNG chứng minh hệ thống đã sẵn sàng. Nó chỉ đo vài tín hiệu đọc được
// (HTTP /api/ready, /api/health, quyền file secret, sự tồn tại của backup, TLS trong
// base-url, Docker trong PATH, khai báo cảnh báo) và nói thật ba trạng thái:
//
//   PASS    có bằng chứng đo được cho mục này
//   FAIL    đo được là hỏng (ví dụ /api/ready 503 vì còn migration pending)
//   BLOCKED thiếu môi trường/quyền để đo — không phải lỗi sản phẩm
//
// Mã thoát: 0 = không có FAIL và không có BLOCKED · 1 = có FAIL · 2 = chỉ có BLOCKED.
//
// Ràng buộc an toàn: không gọi migrate, không start/stop service, không restore,
// không ghi file. Chỉ GET HTTP và đọc file/thư mục. Giá trị secret không bao giờ
// được in ra, kể cả độ dài hay hash.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ── Tham số ────────────────────────────────────────────────────────────────────
function usage() {
  return `Dùng: node scripts/check-production-readiness.mjs [--base-url=URL] [--json]

  --base-url=URL   địa chỉ API (mặc định http://127.0.0.1:3000)
  --json           in một dòng JSON thay cho bảng người đọc

Chỉ đọc: không migrate, không start/stop service, không restore, không ghi file.
Mã thoát: 0 = mọi mục PASS · 1 = có FAIL · 2 = chỉ có BLOCKED.`;
}

const args = process.argv.slice(2);
let baseUrl = 'http://127.0.0.1:3000';
let asJson = false;
for (let i = 0; i < args.length; i += 1) {
  const a = args[i];
  if (a === '--json') asJson = true;
  else if (a === '--help' || a === '-h') { console.log(usage()); process.exit(0); }
  else if (a.startsWith('--base-url=')) baseUrl = a.slice('--base-url='.length);
  else if (a === '--base-url') {
    i += 1;
    if (i >= args.length) { console.error('--base-url cần một giá trị'); process.exit(64); }
    baseUrl = args[i];
  } else {
    console.error(`Tham số lạ: ${a}\n\n${usage()}`);
    process.exit(64);
  }
}
baseUrl = baseUrl.replace(/\/+$/, '');
try {
  const parsed = new URL(baseUrl);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('chỉ hỗ trợ http/https');
} catch (e) {
  console.error(`--base-url không hợp lệ (${baseUrl}): ${e.message}`);
  process.exit(64);
}

// ── Thu thập kết quả ──────────────────────────────────────────────────────────
const results = [];
const warnings = [];
function add(id, status, detail, measured) {
  results.push({ id, status, detail, ...(measured === undefined ? {} : { measured }) });
}

function rel(p) {
  return path.relative(ROOT, p) || '.';
}

function fmtDate(d) {
  // Lấy thành phần local: toISOString() ép UTC nên lệch ngày ở múi giờ dương.
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function getJson(url) {
  const res = await fetch(url, {
    method: 'GET',
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(5000),
  });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 200) }; }
  return { code: res.status, body };
}

function walkFiles(dir, visit, depth = 0) {
  if (depth > 8) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isSymbolicLink()) continue;
    if (ent.isDirectory()) walkFiles(full, visit, depth + 1);
    else if (ent.isFile()) visit(full);
  }
}

// Đọc các receipt restore đã lưu trong repo (chỉ đọc). Một receipt chỉ được coi là
// hợp lệ nếu nó khai `restore_verified: true` kèm `backup_file` và `finished_at`.
function findRestoreReceipts() {
  const receipts = [];
  const skip = new Set(['.git', 'node_modules']);
  const walk = (dir, depth = 0) => {
    if (depth > 10 || receipts.length >= 50) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) { if (!skip.has(ent.name)) walk(full, depth + 1); continue; }
      if (!ent.isFile()) continue;
      const ext = path.extname(ent.name).toLowerCase();
      if (ext !== '.json' && ext !== '.log') continue;
      let st;
      try { st = fs.statSync(full); } catch { continue; }
      if (st.size > 2 * 1024 * 1024) continue;
      let text;
      try { text = fs.readFileSync(full, 'utf8'); } catch { continue; }
      if (!text.includes('restore_verified')) continue;
      let obj = null;
      try { obj = JSON.parse(text); } catch {
        // .log có thể là JSON thuần hoặc có dòng log trước JSON.
        const a = text.indexOf('{');
        const b = text.lastIndexOf('}');
        if (a !== -1 && b > a) { try { obj = JSON.parse(text.slice(a, b + 1)); } catch { obj = null; } }
      }
      if (obj && obj.restore_verified === true) {
        receipts.push({ file: full, finished_at: obj.finished_at || null, backup_file: obj.backup_file || null });
      }
    }
  };
  walk(ROOT);
  return receipts;
}

// ── a + b: /api/ready và /api/health ──────────────────────────────────────────
let readyCode = null;
try {
  const { code, body } = await getJson(`${baseUrl}/api/ready`);
  readyCode = code;
  const mig = body?.migrations || {};
  const pending = Array.isArray(mig.pending) ? mig.pending : [];
  const drift = Array.isArray(mig.drift) ? mig.drift : [];
  const parts = [
    `HTTP ${code}`,
    `status=${body?.status ?? 'n/a'}`,
    `code=${body?.code ?? 'n/a'}`,
    `pending=${pending.length}`,
    `drift=${drift.length}`,
  ];
  if (mig.total !== undefined) parts.push(`total=${mig.total}`);
  if (pending.length) parts.push(`pending=[${pending.join(', ')}]`);
  if (drift.length) parts.push(`drift=[${drift.join(', ')}]`);
  const measured = parts.join(' · ');
  if (code === 200) {
    add('ready', 'PASS', measured, { http: code, status: body?.status, pending, drift, total: mig.total });
  } else if (code === 503 && (pending.length || drift.length)) {
    add('ready', 'FAIL', `${measured} — migration chưa áp dụng hoặc chệch ledger`, { http: code, status: body?.status, code: body?.code, pending, drift, total: mig.total });
  } else if (code === 503 && body?.db?.ok === false) {
    add('ready', 'BLOCKED', `${measured} — API sống nhưng không kết nối được DB (môi trường)`, { http: code, status: body?.status });
  } else {
    add('ready', 'FAIL', measured, { http: code, status: body?.status, code: body?.code });
  }
} catch (e) {
  add('ready', 'BLOCKED', `Không gọi được ${baseUrl}/api/ready: ${e?.message || e}`);
}

let healthCode = null;
try {
  const { code, body } = await getJson(`${baseUrl}/api/health`);
  healthCode = code;
  if (code === 200) add('health', 'PASS', `HTTP 200 · status=${body?.status ?? 'n/a'} · uptime_s=${body?.uptime_s ?? 'n/a'}`);
  else add('health', 'FAIL', `HTTP ${code} · status=${body?.status ?? 'n/a'}`);
} catch (e) {
  add('health', 'BLOCKED', `Không gọi được ${baseUrl}/api/health: ${e?.message || e}`);
}
if (healthCode === 200 && readyCode !== null && readyCode !== 200) {
  warnings.push(`service sống nhưng DB/migration chết: /api/health = 200 trong khi /api/ready = ${readyCode}`);
}

// ── c: quyền file secret + tên biến (KHÔNG in giá trị) ────────────────────────
{
  const envPath = path.join(ROOT, 'deploy/single-machine/pmo.env');
  const required = ['OPENROUTER_API_KEY', 'DATA_ENC_KEY', 'JWT_SECRET'];
  try {
    const st = fs.statSync(envPath);
    const mode = (st.mode & 0o777).toString(8).padStart(3, '0');
    const text = fs.readFileSync(envPath, 'utf8');
    const names = new Set();
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
      if (m) names.add(m[1]);
    }
    const missing = required.filter((n) => !names.has(n));
    const detail = `quyền file ${mode} (mong đợi 600) · ${missing.length ? `thiếu tên biến: ${missing.join(', ')}` : `có đủ tên biến: ${required.join(', ')}`}`;
    if (mode !== '600' || missing.length) add('secrets-env', 'FAIL', detail, { mode, missing });
    else add('secrets-env', 'PASS', detail, { mode, missing: [] });
  } catch (e) {
    if (e?.code === 'ENOENT') add('secrets-env', 'BLOCKED', 'Không có deploy/single-machine/pmo.env để kiểm');
    else add('secrets-env', 'BLOCKED', `Không đọc được deploy/single-machine/pmo.env: ${e?.code || e?.message}`);
  }
}

// ── d: backup (chỉ PASS khi có receipt restore hợp lệ) ───────────────────────
{
  const backupDir = process.env.BACKUP_DIR ? path.resolve(process.env.BACKUP_DIR) : path.join(ROOT, 'data/backups');
  // Định nghĩa đếm được in ra, không giấu: đuôi file + phạm vi quét.
  const definition = `*.dump (đệ quy, tối đa 8 tầng) trong ${rel(backupDir)}`;
  try {
    const dumps = [];
    walkFiles(backupDir, (f) => { if (f.endsWith('.dump')) dumps.push(f); });
    if (!dumps.length) {
      add('backup', 'BLOCKED', `định nghĩa: ${definition} = 0 file — không có bằng chứng backup`);
    } else {
      let newest = null;
      for (const f of dumps) {
        const t = fs.statSync(f).mtime;
        if (!newest || t > newest.t) newest = { f, t };
      }
      const receipts = findRestoreReceipts();
      // Receipt chỉ hợp lệ khi: restore_verified=true, có finished_at/backup_file,
      // file dump được restore còn tồn tại, và receipt không cũ hơn dump mới nhất.
      const valid = receipts.filter((r) => {
        if (!r.backup_file || !r.finished_at) return false;
        const t = Date.parse(r.finished_at);
        if (!Number.isFinite(t) || t < newest.t.getTime()) return false;
        try { return fs.statSync(r.backup_file).isFile(); } catch { return false; }
      });
      const newestReceipt = receipts
        .filter((r) => r.finished_at && Number.isFinite(Date.parse(r.finished_at)))
        .sort((a, b) => Date.parse(b.finished_at) - Date.parse(a.finished_at))[0];
      if (valid.length) {
        const r = valid.sort((a, b) => Date.parse(b.finished_at) - Date.parse(a.finished_at))[0];
        add('backup', 'PASS', `định nghĩa: ${definition} = ${dumps.length} file, mới nhất ${fmtDate(newest.t)}; receipt restore: ${rel(r.file)} (finished_at ${r.finished_at}, backup_file ${path.basename(r.backup_file)})`, { count: dumps.length, newest: fmtDate(newest.t), receipt: rel(r.file) });
      } else {
        const why = receipts.length
          ? `có ${receipts.length} receipt restore_verified nhưng không receipt nào mới hơn dump mới nhất và trỏ tới file còn tồn tại (receipt mới nhất: ${fmtDate(new Date(newestReceipt.finished_at))} tại ${rel(newestReceipt.file)})`
          : 'chưa có receipt restore';
        add('backup', 'BLOCKED', `định nghĩa: ${definition} = ${dumps.length} file, mới nhất ${fmtDate(newest.t)} — ${why}; không phải bằng chứng`, { count: dumps.length, newest: fmtDate(newest.t), receipts: receipts.length });
      }
    }
  } catch (e) {
    add('backup', 'BLOCKED', `Không đọc được ${rel(backupDir)}: ${e?.code || e?.message}`);
  }
}

// ── e: TLS trong base-url ─────────────────────────────────────────────────────
{
  const u = new URL(baseUrl);
  if (u.protocol === 'https:') add('tls', 'PASS', `base-url dùng https://${u.host}`);
  else add('tls', 'BLOCKED', `base-url là ${u.protocol}//${u.host} — chưa có bằng chứng TLS/reverse proxy`);
}

// ── f: Docker trong PATH ─────────────────────────────────────────────────────
{
  const found = (process.env.PATH || '').split(path.delimiter)
    .filter(Boolean)
    .map((d) => path.join(d, 'docker'))
    .find((p) => { try { fs.accessSync(p, fs.constants.X_OK); return true; } catch { return false; } });
  if (found) add('docker', 'PASS', `docker có trong PATH tại ${found} (chỉ là công cụ có sẵn, chưa build image)`);
  else add('docker', 'BLOCKED', 'Không có docker trong PATH — thiếu môi trường, không phải lỗi sản phẩm');
}

// ── g: khai báo cảnh báo (PagerDuty/Grafana/Alertmanager/Prometheus) ─────────
{
  const tokens = /(pagerduty|grafana|alertmanager|prometheus)/i;
  const skipDirs = new Set(['.git', 'node_modules', 'data', 'artifacts', 'uploads', 'dist', 'delivery', 'reference_sheets', 'coverage', '.cache', 'docs', 'tmp']);
  const scanExt = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.json', '.yml', '.yaml', '.toml', '.ini', '.conf', '.service', '.sh', '.env', '.example']);
  const hits = [];
  const self = fileURLToPath(import.meta.url);
  const envNames = Object.keys(process.env).filter((k) => /^(PAGERDUTY|GRAFANA|ALERTMANAGER|PROMETHEUS)_/i.test(k));

  const walk = (dir, depth = 0) => {
    if (depth > 8 || hits.length >= 20) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      if (hits.length >= 20) return;
      const full = path.join(dir, ent.name);
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) { if (!skipDirs.has(ent.name)) walk(full, depth + 1); continue; }
      if (!ent.isFile()) continue;
      if (full === self) continue; // đừng tự khớp chính mình (khai báo token nằm trong script này)
      const ext = path.extname(ent.name).toLowerCase();
      if (!scanExt.has(ext)) continue;
      let st;
      try { st = fs.statSync(full); } catch { continue; }
      if (st.size > 1024 * 1024) continue;
      let text;
      try { text = fs.readFileSync(full, 'utf8'); } catch { continue; }
      if (tokens.test(text)) hits.push(rel(full));
    }
  };
  walk(ROOT);

  // Có khai báo cũng KHÔNG chứng minh alert đã bắn và đã tới người nhận, nên mục này
  // không bao giờ PASS: chỉ BLOCKED với lý do cụ thể hơn khi thấy cấu hình.
  if (envNames.length) add('alerting', 'BLOCKED', `thấy biến môi trường cảnh báo: ${envNames.join(', ')} — chưa có receipt alert đã nhận`);
  else if (hits.length) add('alerting', 'BLOCKED', `thấy khai báo cảnh báo trong: ${hits.join(', ')} — chưa có receipt alert đã nhận`);
  else add('alerting', 'BLOCKED', 'Không thấy cấu hình PagerDuty/Grafana/Alertmanager/Prometheus — hiện chỉ ghi log');
}

// ── Tổng kết ─────────────────────────────────────────────────────────────────
const summary = { PASS: 0, FAIL: 0, BLOCKED: 0 };
for (const r of results) summary[r.status] += 1;
const exitCode = summary.FAIL > 0 ? 1 : summary.BLOCKED > 0 ? 2 : 0;

if (asJson) {
  console.log(JSON.stringify({
    tool: 'check-production-readiness',
    read_only: true,
    base_url: baseUrl,
    generated_at: new Date().toISOString(),
    checks: results,
    warnings,
    summary,
    exit_code: exitCode,
  }));
} else {
  const labels = {
    ready: '/api/ready',
    health: '/api/health',
    'secrets-env': 'secret pmo.env',
    backup: 'backup',
    tls: 'TLS',
    docker: 'Docker',
    alerting: 'cảnh báo',
  };
  console.log(`Sẵn sàng production (chỉ đọc) · base URL: ${baseUrl}`);
  console.log('');
  for (const r of results) {
    const name = (labels[r.id] || r.id).padEnd(16);
    console.log(`${r.status.padEnd(7)} ${name} ${r.detail}`);
  }
  for (const w of warnings) console.log(`\nCẢNH BÁO: ${w}`);
  console.log('');
  console.log(`Tổng: ${summary.PASS} PASS · ${summary.FAIL} FAIL · ${summary.BLOCKED} BLOCKED → exit ${exitCode}`);
  if (summary.FAIL) console.log('Có mục FAIL: đây là chặn thật, không phải thiếu môi trường.');
  if (summary.BLOCKED) console.log('Có mục BLOCKED: cần môi trường/quyền để đo thêm (xem docs/PRODUCTION_READINESS_VI.md).');
}

process.exitCode = exitCode;
