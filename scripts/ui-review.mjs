#!/usr/bin/env node
// ui-review.mjs — "cần câu" đánh giá UI/UX bằng ảnh thật.
//
// Công cụ dev/demo, KHÔNG phải bài kiểm: nó dựng dữ liệu thật qua API, mở từng
// màn bằng Playwright ở 2 khổ (desktop/mobile) × 2 ngôn ngữ (vi/en), chụp full
// page, và ghi tín hiệu lỗi (console error, request ≥400, chữ EN lọt vào VI,
// ngày ISO thô, tràn ngang, ảnh hỏng, empty-state chung chung) vào index.json.
//
// Chạy dưới harness scratch (không bao giờ dùng DB/cổng vận hành):
//   node scripts/with-test-db.mjs --task T90 --ui -- \
//     node scripts/ui-review.mjs --out=artifacts/ui-review --langs=vi,en --views=desktop,mobile
//
// Lọc màn khi cần:  --screens=hq-dashboard,hq-submittals,login
// Chỉ seed dữ liệu:  --seed-only
// Bỏ seed (dùng dữ liệu có sẵn): --no-seed
//
// Môi trường bắt buộc: BASE_URL (harness đặt). DATABASE_URL không dùng ở đây:
// mọi dữ liệu nghiệp vụ đi qua API, không chèn SQL tay.
import { chromium } from 'playwright';
import XLSX from 'xlsx';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

// ── CLI ──────────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
function opt(name) {
  const eq = args.find((a) => a.startsWith(`${name}=`));
  if (eq) return eq.slice(name.length + 1);
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}
const has = (name) => args.includes(name);
const OUT = resolve(opt('--out') || 'artifacts/ui-review');
const LANGS = String(opt('--langs') || 'vi,en').split(',').map((s) => s.trim()).filter(Boolean);
const VIEWS = String(opt('--views') || 'desktop,mobile').split(',').map((s) => s.trim()).filter(Boolean);
const SCREEN_FILTER = new Set(String(opt('--screens') || '').split(',').map((s) => s.trim()).filter(Boolean));
// `pinned` = sidebar mở rộng đẩy layout (mặc định khi chụp: nhãn menu hiện đủ,
// nội dung không bị lớp phủ che). `rail` = trạng thái thu gọn mặc định của
// người dùng. `hover` giữ nguyên hành vi cũ (bung phủ 240px) để soi chính nó.
const SIDEBAR = String(opt('--sidebar') || 'pinned');
const SEED_ONLY = has('--seed-only');
const NO_SEED = has('--no-seed');
const BASE = String(process.env.BASE_URL || opt('--base') || '').replace(/\/+$/, '');
const ADMIN_EMAIL = process.env.UI_REVIEW_EMAIL || 'admin@hbg.com';
const ADMIN_PASSWORD = process.env.UI_REVIEW_PASSWORD || 'admin123';

const log = (...a) => console.error('[ui-review]', ...a);

if (!BASE) {
  console.error('ui-review: thiếu BASE_URL (hoặc --base). Chạy dưới scripts/with-test-db.mjs --ui.');
  process.exit(2);
}
// Bài học vận hành: cổng 3000 là dịch vụ thật trên máy dev. Công cụ này chỉ
// được chạy trên server scratch do harness dựng.
if (/:3000(\/|$)/.test(BASE)) {
  console.error(`ui-review: từ chối BASE_URL ${BASE} (cổng 3000 là môi trường vận hành). Dùng harness with-test-db --ui.`);
  process.exit(2);
}
for (const lang of LANGS) {
  if (!['vi', 'en'].includes(lang)) {
    console.error(`ui-review: --langs chỉ nhận vi,en (got ${lang})`);
    process.exit(2);
  }
}
for (const view of VIEWS) {
  if (!['desktop', 'mobile'].includes(view)) {
    console.error(`ui-review: --views chỉ nhận desktop,mobile (got ${view})`);
    process.exit(2);
  }
}
if (!['rail', 'pinned', 'hover'].includes(SIDEBAR)) {
  console.error(`ui-review: --sidebar chỉ nhận rail,pinned,hover (got ${SIDEBAR})`);
  process.exit(2);
}

// ── HTTP helpers ────────────────────────────────────────────────────────────
class ApiError extends Error {
  constructor(status, path, body) {
    const detail = typeof body === 'string' ? body.slice(0, 400) : JSON.stringify(body).slice(0, 400);
    super(`${status} ${path} — ${detail}`);
    this.status = status;
    this.path = path;
    this.body = body;
    this.code = body && typeof body === 'object' ? body.code : undefined;
  }
}

async function api(path, { method = 'GET', body, token, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  let payload;
  if (body !== undefined) {
    h['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${BASE}/api${path}`, { method, headers: h, body: payload });
  const text = await res.text();
  let data = text;
  try { data = text ? JSON.parse(text) : null; } catch { /* giữ text thô */ }
  if (!res.ok) throw new ApiError(res.status, path, data);
  return data;
}

async function postForm(path, form, token) {
  const res = await fetch(`${BASE}/api${path}`, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });
  const text = await res.text();
  let data = text;
  try { data = text ? JSON.parse(text) : null; } catch { /* giữ text thô */ }
  if (!res.ok) throw new ApiError(res.status, path, data);
  return data;
}

// ── Fixture sinh bằng code (ảnh PNG, workbook XLSX) ─────────────────────────
let CRC_TABLE = null;
function crc32(buf) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function makePng(width, height, paint) {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter none
    for (let x = 0; x < width; x++) {
      const [r, g, b] = paint(x, y);
      const at = y * stride + 1 + x * 3;
      raw[at] = r; raw[at + 1] = g; raw[at + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 2;  // truecolour
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// Ảnh công trường giả: nền trời chuyển sắc, dải đất, vài khối "công trình".
const progressPhoto = makePng(320, 200, (x, y) => {
  if (y > 150) {
    const t = (y - 150) / 50;
    return [110 + t * 40, 95 + t * 30, 60 + t * 20].map(Math.round);
  }
  const sky = y / 150;
  const base = [120 + sky * 80, 175 + sky * 50, 225 - sky * 30].map(Math.round);
  const building = (x > 40 && x < 110 && y > 70) || (x > 140 && x < 230 && y > 40) || (x > 255 && x < 300 && y > 95);
  if (building) return [188, 178, 160];
  if (x > 60 && x < 95 && y > 30 && y < 75) return [245, 166, 35]; // cần cẩu
  return base;
});

function fileIndexWorkbook() {
  const rows = [
    ['Mã hồ sơ', 'Tên hồ sơ', 'Trạng thái', 'Ngày cập nhật', 'Ghi chú'],
    ['FI-001', 'Bản vẽ kết cấu tầng 3', 'Đã duyệt', '2026-12-01', 'Phát hành thi công'],
    ['FI-002', 'Chứng chỉ thép D16', 'Chờ duyệt', '2026-12-02', 'Nhà cung cấp Sao Mai'],
    ['FI-003', 'Biện pháp thi công tầng 3', 'Đã duyệt', '2026-11-28', 'Bản 02'],
    ['FI-004', 'Biên bản nghiệm thu móng', 'Lưu trữ', '2026-11-15', 'Đã ký'],
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'FileIndex');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

// File thứ hai chỉ stage (không commit) để hàng đợi /hq/uploads có việc thật.
function stagedWorkbook() {
  const rows = [
    ['STT', 'Hạng mục', 'Khối lượng', 'Đơn vị'],
    ['1', 'Đào đất móng khu C', '320', 'm3'],
    ['2', 'Đổ bê tông lót', '45', 'm3'],
    ['3', 'Lắp cốt thép móng', '1200', 'kg'],
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'KhoiLuong');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

const isoDate = (offsetDays = 0) => {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// ── Seed qua API ────────────────────────────────────────────────────────────
const seeded = {
  project_id: null,
  project_code: 'UX-DEMO',
  project_name: 'Trung tâm thương mại Sao Mai',
  zone_ids: [],
  ids: {},
  counts: {},
  steps: [],
  failures: [],
};

async function step(label, fn) {
  try {
    const value = await fn();
    seeded.steps.push(label);
    log(`seed ok: ${label}`);
    return value;
  } catch (e) {
    seeded.failures.push({ step: label, status: e.status ?? null, code: e.code ?? null, error: e.message });
    log(`seed FAIL: ${label} → ${e.message}`);
    return null;
  }
}

async function seedAll(session) {
  const { token, user } = session;
  const call = (path, opts = {}) => api(path, { token, ...opts });
  const create = (path, body) => call(path, { method: 'POST', body });

  // 1. Dự án + 3 zone
  const project = await step('project UX-DEMO', () => create('/projects', {
    code: seeded.project_code,
    name_vi: seeded.project_name,
    name_en: 'Sao Mai Shopping Center',
    package: 'MEP',
    rev_prefix: 'UX',
  }));
  if (!project) return;
  const pid = seeded.project_id = project.id;
  seeded.ids.project = pid;

  for (const [code, name] of [['Z-A', 'Khu A — Khối thương mại'], ['Z-B', 'Khu B — Khối văn phòng'], ['Z-C', 'Khu C — Bãi đỗ & hạ tầng']]) {
    const zone = await step(`zone ${code}`, () => create(`/projects/${pid}/zones`, { code, name_vi: name, name_en: name }));
    if (zone) seeded.zone_ids.push(zone.id);
  }
  const [zoneA, zoneB, zoneC] = seeded.zone_ids;

  // 2. Nhà cung cấp (master data)
  const vendor = await step('vendor UX-VND-01', () => create('/master-data/vendors', {
    code: 'UX-VND-01', name: 'Công ty Vật liệu Sao Mai', tax_id: '0312345678',
    contact: '0901 234 567', category: 'Vật liệu', status: 'ACTIVE',
  }));
  const vendor2 = await step('vendor UX-VND-02', () => create('/master-data/vendors', {
    code: 'UX-VND-02', name: 'Nhà thầu cơ điện Đông Dương', tax_id: '0398765432',
    contact: '0908 765 432', category: 'Thi công', status: 'ACTIVE',
  }));
  seeded.ids.vendor = vendor?.id ?? null;
  seeded.ids.vendor2 = vendor2?.id ?? null;

  // 3. BOQ + hoạt động + khối lượng (DRAFT/SUBMITTED/VERIFIED)
  const boqDefs = [
    ['UX-BOQ-01', 'Bê tông móng khu A', 'm3', 500, 1500000, zoneA],
    ['UX-BOQ-02', 'Thép kết cấu tầng 3', 'kg', 20000, 18000, zoneB],
    ['UX-BOQ-03', 'Cáp điện trung thế', 'm', 1200, 250000, zoneC],
  ];
  const boqs = [];
  for (const [code, desc, unit, qty, rate, zoneId] of boqDefs) {
    const row = await step(`boq ${code}`, () => create(`/projects/${pid}/construction/boq-items`, {
      code, description_vi: desc, unit, contract_qty: qty, unit_rate: rate, zone_id: zoneId,
    }));
    if (row) boqs.push(row);
  }
  if (!boqs.length) return;
  const boq1 = boqs[0];

  const activities = [];
  for (const [i, boq] of boqs.entries()) {
    const act = await step(`activity UX-ACT-0${i + 1}`, () => create(`/projects/${pid}/construction/activities`, {
      code: `UX-ACT-0${i + 1}`,
      name_vi: ['Thi công móng khu A', 'Lắp dựng thép tầng 3', 'Kéo cáp điện khu C'][i],
      boq_item_id: boq.id,
      zone_id: [zoneA, zoneB, zoneC][i],
      planned_start: isoDate(-30),
      planned_end: isoDate(20),
      status: i === 0 ? 'IN_PROGRESS' : 'PLANNED',
    }));
    if (act) activities.push(act);
  }

  const entries = [];
  const mkEntry = (boqId, actId, qty, date) => step(`progress entry ${qty}`, () => create(`/projects/${pid}/construction/progress-entries`, {
    boq_item_id: boqId, activity_id: actId, entry_date: date, qty, note: 'Khối lượng hiện trường',
  }));
  const e1 = await mkEntry(boq1.id, activities[0]?.id, 40, isoDate(-3));
  if (e1) entries.push(e1);
  const e2 = await mkEntry(boq1.id, activities[0]?.id, 55, isoDate(-2));
  if (e2) {
    entries.push(e2);
    await step('progress submit', () => call(`/progress-entries/${e2.id}/submit`, { method: 'POST' }));
  }
  const e3 = await mkEntry(boq1.id, activities[0]?.id, 60, isoDate(-1));
  if (e3) {
    entries.push(e3);
    await step('progress submit+verify', async () => {
      await call(`/progress-entries/${e3.id}/submit`, { method: 'POST' });
      return call(`/progress-entries/${e3.id}/verify`, { method: 'POST' });
    });
  }
  seeded.ids.progress_entries = entries.map((e) => e.id);

  // 4. Submittals v2: đủ 6 trạng thái
  const subDefs = [
    ['UX-SUB-01', 'Bản vẽ shop kết cấu tầng 3', 'SHOP_DRAWING', 'DRAFT'],
    ['UX-SUB-02', 'Biện pháp thi công cọc khoan nhồi', 'METHOD_STATEMENT', 'SUBMITTED'],
    ['UX-SUB-03', 'Chứng chỉ thép D16', 'MATERIAL', 'REVIEWING'],
    ['UX-SUB-04', 'Bản vẽ MEP tầng hầm', 'SHOP_DRAWING', 'APPROVED'],
    ['UX-SUB-05', 'Mẫu gạch lát sảnh', 'SAMPLE', 'REJECTED'],
    ['UX-SUB-06', 'Bản vẽ hoàn công móng', 'AS_BUILT', 'IFC'],
  ];
  const subs = [];
  for (const [code, title, type, target] of subDefs) {
    const s = await step(`submittal ${code}`, () => create(`/projects/${pid}/submittals`, {
      code, title_vi: title, title_en: title, type, zone_id: zoneA,
    }));
    if (!s) continue;
    subs.push(s);
    if (target === 'DRAFT') continue;
    await step(`submittal ${code} revision`, () => create(`/submittals/${s.id}/revisions`, { files: [], note: 'Bản phát hành lần 1' }));
    if (target === 'SUBMITTED') continue;
    if (target === 'REVIEWING') {
      await step(`submittal ${code} → REVIEWING`, () => call(`/submittals/${s.id}/transition`, {
        method: 'POST', body: { to_status: 'REVIEWING' },
      }));
      continue;
    }
    const result = target === 'REJECTED' ? 'REJECTED' : 'APPROVED';
    await step(`submittal ${code} review ${result}`, () => create(`/submittals/${s.id}/reviews`, {
      level: 1, result, comment: result === 'APPROVED' ? 'Đồng ý phát hành' : 'Thiếu chứng chỉ vật liệu, làm lại',
    }));
    if (target === 'IFC') {
      await step(`submittal ${code} → IFC`, () => call(`/submittals/${s.id}/transition`, {
        method: 'POST', body: { to_status: 'IFC' },
      }));
    }
  }
  seeded.ids.submittals = subs.map((s) => s.id);
  if (subs[1]) {
    await step('submittal transmittal', () => create(`/submittals/${subs[1].id}/transmittals`, {
      direction: 'OUT', counterparty: 'Ban QLDA Sao Mai', note: 'Gửi duyệt bản vẽ',
    }));
  }

  // 5. Procurement: kho, MR → PO → GRN (POSTED) → tồn kho, + PO quá hạn
  const warehouse = await step('warehouse UX-WH1', () => create(`/projects/${pid}/procurement/warehouses`, {
    code: 'UX-WH1', name_vi: 'Kho công trường Sao Mai', type: 'SITE',
  }));
  const whId = warehouse?.id ?? null;

  const mr = await step('MR UX-MR-01', () => create(`/projects/${pid}/procurement/material-requests`, {
    code: 'UX-MR-01', need_date: isoDate(10), priority: 'URGENT', zone_id: zoneA,
    lines: [{ material_code: 'THEP-D16', name_vi: 'Thép D16', unit: 'kg', qty: 1000, boq_item_id: boq1.id }],
  }));
  let po = null;
  if (mr) {
    await step('MR submit', () => call(`/material-requests/${mr.id}/submit`, { method: 'POST' }));
    await step('MR approve', () => call(`/material-requests/${mr.id}/approve`, { method: 'POST' }));
    po = await step('PO UX-PO-01', () => create(`/projects/${pid}/procurement/purchase-orders`, {
      code: 'UX-PO-01', vendor_id: vendor?.id, material_request_id: mr.id,
      order_date: isoDate(-20), expected_date: isoDate(5),
      lines: [{ material_code: 'THEP-D16', name_vi: 'Thép D16', unit: 'kg', qty: 1000, unit_price: 18000, material_request_line_id: mr.lines?.[0]?.id }],
    }));
  }
  if (po) {
    await step('PO issue', () => call(`/purchase-orders/${po.id}/issue`, { method: 'POST' }));
    const poDetail = await step('PO detail', () => call(`/purchase-orders/${po.id}`));
    const poLineId = poDetail?.lines?.[0]?.id;
    const grn = await step('GRN UX-GRN-01', () => create(`/purchase-orders/${po.id}/goods-receipts`, {
      code: 'UX-GRN-01', warehouse_id: whId, received_date: isoDate(-2),
      lines: [{ purchase_order_line_id: poLineId, qty_received: 600, qty_rejected: 0, note: 'Nhập kho đợt 1' }],
    }));
    if (grn) await step('GRN post', () => call(`/goods-receipts/${grn.id}/post`, { method: 'POST' }));
  }
  // PO thứ hai: đã phát hành, quá hạn giao (cho nhóm "Cần xử lý" và attention).
  const overduePo = await step('PO quá hạn UX-PO-02', () => create(`/projects/${pid}/procurement/purchase-orders`, {
    code: 'UX-PO-02', vendor_id: vendor2?.id,
    order_date: isoDate(-30), expected_date: isoDate(-5),
    lines: [{ material_code: 'CAP-DIEN', name_vi: 'Cáp điện 24kV', unit: 'm', qty: 300, unit_price: 250000 }],
  }));
  if (overduePo) await step('PO quá hạn issue', () => call(`/purchase-orders/${overduePo.id}/issue`, { method: 'POST' }));
  if (whId) {
    await step('inventory issue', () => create(`/projects/${pid}/procurement/inventory-transactions`, {
      warehouse_id: whId, material_code: 'THEP-D16', name_vi: 'Thép D16', unit: 'kg',
      txn_type: 'ISSUE', qty: 120, note: 'Xuất thi công tầng 3',
    }));
  }
  seeded.ids.warehouse = whId;
  seeded.ids.purchase_orders = [po?.id, overduePo?.id].filter(Boolean);

  // 6. QA/QC: nghiệm thu có item FAILED, NCR mở, sự cố AT/VS mức HIGH
  const inspection = await step('QA inspection UX-QA-01', () => create(`/projects/${pid}/qa-inspections`, {
    code: 'UX-QA-01', title_vi: 'Nghiệm thu kết cấu tầng 3 khu A', zone_id: zoneA,
    inspected_at: isoDate(-2), inspector: 'KS. Nguyễn Văn An', note: 'Kiểm tra cốt thép và lớp bê tông bảo vệ',
  }));
  if (inspection) {
    await step('QA checklist items', () => create(`/projects/${pid}/quality/qa-inspections/${inspection.id}/items`, {
      items: [
        { requirement_vi: 'Cốt thép đúng bản vẽ thiết kế', result: 'PASS' },
        { requirement_vi: 'Lớp bê tông bảo vệ ≥ 25mm', result: 'FAIL', note: 'Thiếu con kê, đo được 18mm' },
        { requirement_vi: 'Ván khuôn sạch, chống thấm kín', result: 'PASS' },
      ],
    }));
    await step('QA inspection → FAILED', () => call(`/qa-inspections/${inspection.id}`, {
      method: 'PATCH', body: { status: 'FAILED' },
    }));
  }
  const ncr = await step('NCR UX-NCR-02', () => create(`/projects/${pid}/quality/ncrs`, {
    code: 'UX-NCR-02', title_vi: 'Mối hàn ống PCCC không đạt kiểm định',
    description: 'Siêu âm mối hàn cho 3 vị trí bị rỗ khí, cần hàn lại.',
    severity: 'MAJOR', zone_id: zoneB, due_date: isoDate(7), raised_on: isoDate(-4),
  }));
  if (ncr) {
    await step('NCR action', () => create(`/ncrs/${ncr.id}/actions`, {
      action_vi: 'Hàn lại 3 mối và kiểm định lại bằng siêu âm', responsible: 'Nhà thầu PCCC', due_date: isoDate(5),
    }));
    await step('NCR → ACTION', () => call(`/ncrs/${ncr.id}/transition`, { method: 'POST', body: { to: 'ACTION' } }));
  }
  const hse = await step('HSE UX-HSE-01', () => create(`/projects/${pid}/quality/hse-incidents`, {
    code: 'UX-HSE-01', title_vi: 'Rơi thanh giàn giáo khu A tầng 3',
    incident_type: 'NEAR_MISS', severity: 'HIGH',
    occurred_at: new Date(Date.now() - 2 * 86400000).toISOString(),
    location: 'Khu A — giàn giáo tầng 3',
    description: 'Thanh giàn giáo tuột móc, rơi xuống sàn tầng 2, không ai bị thương.',
    immediate_action: 'Phong toả khu vực, kiểm tra toàn bộ móc treo.', lost_days: 0,
  }));
  if (hse) {
    await step('HSE action', () => create(`/hse-incidents/${hse.id}/actions`, {
      action_vi: 'Kiểm tra và thay móc treo giàn giáo khu A', responsible: 'Đội an toàn', due_date: isoDate(3),
    }));
  }

  // 7. Báo cáo ngày: khối lượng + vật tư + nhân lực + ảnh PNG
  const report = await step('daily report', () => create(`/projects/${pid}/daily-reports`, {
    report_date: isoDate(0), weather_am: 'Nắng', weather_pm: 'Mưa nhẹ',
    notes: 'Thi công tầng 3 khu A, 12 công nhân, vật tư thép về kho.',
  }));
  if (report) {
    await step('daily work item', () => create(`/daily-reports/${report.id}/work-items`, {
      boq_item_id: boq1.id, activity_id: activities[0]?.id, qty: 15, name_vi: 'Bê tông móng khu A đợt 2',
    }));
    await step('daily material', () => create(`/daily-reports/${report.id}/materials`, {
      material_code: 'THEP-D16', name_vi: 'Thép D16', unit: 'kg', quantity: 250, notes: 'Nhập từ GRN đợt 1',
    }));
    await step('daily manpower', () => create(`/daily-reports/${report.id}/manpower`, {
      role_code: 'THO', role_name_vi: 'Thợ chính', headcount: 12, notes: 'Ca sáng',
    }));
    await step('daily photo', () => {
      const fd = new FormData();
      fd.append('photos', new Blob([progressPhoto], { type: 'image/png' }), 'tien-do-tang-3.png');
      return postForm(`/daily-reports/${report.id}/photos`, fd, token);
    });
    await step('daily report submit', () => call(`/daily-reports/${report.id}/submit`, { method: 'POST' }));
    await step('daily report approve', () => call(`/daily-reports/${report.id}/approve`, { method: 'POST' }));
  }
  seeded.ids.daily_report = report?.id ?? null;

  // 8. Issue + directive + notification
  const issue = await step('issue chất lượng', () => create(`/projects/${pid}/issues`, {
    title: 'Nứt chân tường khu B sau khi đổ bê tông',
    body: 'Vết nứt rộng ~2mm dọc chân tường trục B3, nghi do co ngót.',
    category: 'QUALITY', severity: 'HIGH', zone_id: zoneB,
  }));
  await step('issue an toàn', () => create(`/projects/${pid}/issues`, {
    title: 'Thiếu lan can an toàn tầng 4 khu A',
    body: 'Khu vực thang bộ tầng 4 chưa lắp lan can tạm.',
    category: 'SAFETY', severity: 'CRITICAL', zone_id: zoneA,
  }));
  await step('directive', () => create('/directives', {
    project_id: pid, body: 'Kiểm tra và gia cố lan can tầng 4 trước 17h hôm nay. Báo cáo lại PMO.',
    issue_id: issue?.id ?? null, notify_to_user_ids: [user.id],
  }));
  await step('notification', () => create('/notifications', {
    user_ids: [user.id], title: 'Chỉ thị mới: an toàn tầng 4',
    body: 'PMO yêu cầu gia cố lan can trước 17h.', project_id: pid, link: '/hq/issues', severity: 'warning',
  }));

  // 9. Thanh toán: hợp đồng → hoá đơn → đề nghị thanh toán (quá hạn, APPROVED)
  const contract = await step('contract UX-HD-01', () => create(`/projects/${pid}/contracts`, {
    contract_no: 'UX-HD-01', contract_name: 'Hợp đồng thi công cơ điện Sao Mai',
    vendor_id: vendor2?.id, signed_date: isoDate(-60), total_value: 2000000000,
  }));
  const invoice = contract ? await step('invoice UX-INV-01', () => create(`/contracts/${contract.id}/invoices`, {
    invoice_no: 'UX-INV-01', invoice_date: isoDate(-20), amount: 500000000, vat_amount: 50000000, status: 'APPROVED',
  })) : null;
  const pr = invoice ? await step('payment request UX-PR-01', () => create(`/invoices/${invoice.id}/payment-requests`, {
    request_no: 'UX-PR-01', request_date: isoDate(-10), amount: 400000000,
    due_date: isoDate(-3), notes: 'Thanh toán đợt 1 theo hợp đồng',
  })) : null;
  if (pr) {
    await step('payment request approve', () => call(`/payment-requests/${pr.id}`, {
      method: 'PUT', body: { status: 'APPROVED', notes: 'PMO duyệt đợt 1' },
    }));
  }

  // 10. Upload đã commit (staged → configure → commit)
  try {
    const fd = new FormData();
    fd.append('file', new Blob([fileIndexWorkbook()], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }), 'file-index-ux.xlsx');
    const staged = await step('upload stage', () => postForm('/upload', fd, token));
    if (staged?.upload_id) {
      await step('upload configure', () => call(`/upload/${staged.upload_id}/configure`, {
        method: 'POST', body: { project_id: pid, doc_type: 'file_index' },
      }));
      await step('upload commit', () => call(`/upload/${staged.upload_id}/commit`, { method: 'POST', body: {} }));
      seeded.ids.upload = staged.upload_id;
    }
    const fd2 = new FormData();
    fd2.append('file', new Blob([stagedWorkbook()], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }), 'khoi-luong-khu-c.xlsx');
    await step('upload stage 2 (chờ phân loại)', () => postForm('/upload', fd2, token));
  } catch (e) {
    seeded.failures.push({ step: 'upload', status: e.status ?? null, error: e.message });
  }

  // Đếm thật sau seed (không đoán): dùng chính API danh sách.
  const list = (path) => call(path).catch(() => []);
  const submittals = await list(`/projects/${pid}/submittals?limit=100`);
  const progressEntries = await list(`/projects/${pid}/construction/progress-entries?limit=100`);
  const purchaseOrders = await list(`/projects/${pid}/procurement/purchase-orders?limit=100`);
  const goodsReceipts = await list(`/projects/${pid}/procurement/goods-receipts?limit=100`);
  const ncrs = await list(`/projects/${pid}/quality/ncrs?limit=100`);
  const incidents = await list(`/projects/${pid}/quality/hse-incidents?limit=100`);
  const stock = await list(`/projects/${pid}/procurement/stock`);
  const dailyReports = await list(`/projects/${pid}/daily-reports?limit=100`);
  seeded.counts = {
    zones: (await list(`/projects/${pid}/zones`)).length,
    submittals: submittals.length,
    submittal_statuses: submittals.map((s) => s.status).sort(),
    material_requests: (await list(`/projects/${pid}/procurement/material-requests?limit=100`)).length,
    purchase_orders: purchaseOrders.length,
    purchase_order_statuses: purchaseOrders.map((p) => p.status).sort(),
    goods_receipts: goodsReceipts.length,
    goods_receipt_statuses: goodsReceipts.map((g) => g.status).sort(),
    progress_entries: progressEntries.length,
    progress_entry_statuses: progressEntries.map((p) => p.status).sort(),
    ncrs: ncrs.length,
    ncr_statuses: ncrs.map((n) => n.status).sort(),
    hse_incidents: incidents.length,
    hse_severities: incidents.map((h) => h.severity).sort(),
    daily_reports: dailyReports.length,
    daily_report_counts: dailyReports.map((r) => ({
      id: r.id, status: r.status,
      work_items_count: r.work_items_count, materials_count: r.materials_count, manpower_count: r.manpower_count,
    })),
    stock_lines: stock.length,
    stock_qty: stock.reduce((sum, row) => sum + Number(row.qty || 0), 0),
    uploads: (await list('/uploads')).length,
  };
}

// ── Khai báo màn ────────────────────────────────────────────────────────────
// Danh sách phải phủ **mọi route** khai trong `frontend/src/App.jsx` (bên dưới
// hai shell). Màn tự chuyển hướng có chủ đích thì khai `expectPath` để công cụ
// không báo nhầm; màn không tồn tại thì khai `expectNotFound`.
const SCREENS = [
  { screen: 'hq-dashboard', path: '/hq' },
  { screen: 'hq-projects', path: '/hq/projects', expectPath: '/hq/data/tables/projects' },
  { screen: 'hq-progress', path: '/hq/progress' },
  { screen: 'hq-project-overview', path: '/hq/projects/{project}' },
  { screen: 'hq-construction', path: '/hq/construction' },
  { screen: 'hq-submittals', path: '/hq/submittals' },
  { screen: 'hq-procurement', path: '/hq/procurement' },
  { screen: 'hq-quality', path: '/hq/quality' },
  { screen: 'hq-qa', path: '/hq/qa' },
  { screen: 'hq-payment', path: '/hq/payment' },
  { screen: 'hq-issues', path: '/hq/issues' },
  { screen: 'hq-attention', path: '/hq/attention' },
  { screen: 'hq-manpower', path: '/hq/manpower' },
  { screen: 'hq-uploads', path: '/hq/uploads' },
  { screen: 'hq-assistant', path: '/hq/assistant' },
  { screen: 'hq-approval', path: '/hq/approval' },
  { screen: 'hq-settings', path: '/hq/settings', expectPath: '/hq/settings/ai-models' },
  { screen: 'hq-data', path: '/hq/data' },
  { screen: 'hq-data-readiness', path: '/hq/data-readiness' },
  { screen: 'hq-suspensions', path: '/hq/suspensions' },
  { screen: 'hq-plan-change', path: '/hq/plan-change' },
  { screen: 'hq-bim', path: '/hq/bim' },
  { screen: 'hq-otd', path: '/hq/otd' },
  { screen: 'hq-daily-report', path: '/hq/daily-report' },
  // Đường dẫn không tồn tại: người đã đăng nhập phải thấy trang "không tìm
  // thấy" trong shell, KHÔNG bị ném về /login (tưởng bị đăng xuất).
  { screen: 'hq-not-found', path: '/hq/khong-ton-tai', expectNotFound: true },
  { screen: 'field-home', path: '/field/home' },
  { screen: 'field-daily-report', path: '/field/daily-report' },
  { screen: 'field-issue', path: '/field/issue' },
  { screen: 'login', path: '/login', anonymous: true },
];

// ── Chụp ảnh + thu tín hiệu ─────────────────────────────────────────────────
const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
};

// Chữ EN lọt vào chế độ VI: tháng tiếng Anh + nhãn UI phổ biến. Cố ý KHÔNG bắt
// mã nghiệp vụ (BOQ, NCR, SUBMITTED…) vì chúng là mã, không phải bản dịch thiếu.
const EN_MONTHS = /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/;
const EN_UI_WORDS = /\b(Loading|Search|Cancel|Save|Submit|Approve|Reject|Pending|Overdue|No data|Nothing here|Something went wrong|Sign in|Sign out|Log in|Log out|Filter|Export|Delete|Edit|Create|Back|Next|Previous)\b/;
const RAW_ISO_DATETIME = /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;

async function collectSignals(page) {
  return page.evaluate(() => {
    const text = document.body?.innerText || '';
    const lines = [...new Set(text.split('\n').map((s) => s.trim()).filter(Boolean))];
    const brokenImages = [...document.images]
      .filter((img) => img.complete && img.naturalWidth === 0 && img.src)
      .map((img) => img.src);
    const emptyStates = [...new Set([...document.querySelectorAll('.empty, .empty-state, [data-testid*="empty"]')]
      .map((el) => (el.innerText || '').trim())
      .filter(Boolean))];
    // Tiêu đề trang là thứ đầu tiên người dùng đọc. Sidebar rail bung phủ khi
    // hover đã từng che nó; đo bằng elementFromPoint để không đoán từ ảnh.
    const h1 = document.querySelector('.shell-content h1, main h1, h1');
    let titleCovered = false;
    let titleRect = null;
    if (h1) {
      const r = h1.getBoundingClientRect();
      titleRect = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) };
      const x = r.left < 0 ? 2 : Math.min(r.right - 2, r.left + 2);
      const el = document.elementFromPoint(x, r.top + r.height / 2);
      titleCovered = r.left < 0 || (!!el && el !== h1 && !h1.contains(el));
    }
    return {
      lines,
      brokenImages,
      emptyStates,
      titleCovered,
      titleRect,
      hasNotFound: !!document.querySelector('[data-testid="not-found"]'),
      overflow: {
        documentScrollWidth: document.documentElement.scrollWidth,
        documentClientWidth: document.documentElement.clientWidth,
        bodyScrollWidth: document.body?.scrollWidth ?? null,
      },
    };
  });
}

async function capture(browser, spec, { lang, view, session }) {
  const started = Date.now();
  const viewport = VIEWPORTS[view];
  const specPath = spec.path.replace('{project}', String(seeded.project_id ?? ''));
  const requested = specPath + (session && !spec.anonymous && seeded.project_id && !specPath.includes('{project}')
    ? `${specPath.includes('?') ? '&' : '?'}project=${seeded.project_id}` : '');
  const file = `${spec.screen}-${lang}-${view}.png`;
  const entry = {
    screen: spec.screen, path: requested, lang, view, file,
    ms: 0, httpStatus: null, finalPath: null, title: null,
    consoleErrors: [], apiFailures: [], horizontalOverflow: false, findings: [],
  };
  let context = null;
  try {
    context = await browser.newContext({
      viewport,
      deviceScaleFactor: 1,
      locale: lang === 'vi' ? 'vi-VN' : 'en-US',
      timezoneId: 'Asia/Ho_Chi_Minh',
    });
    await context.addInitScript(({ lang, token, user, sidebar }) => {
      localStorage.setItem('pmo_lang', lang);
      if (token) localStorage.setItem('pmo_token', token);
      if (user) localStorage.setItem('pmo_user', JSON.stringify(user));
      // Ghim sidebar = bố cục tĩnh, nhãn menu hiện đủ và KHÔNG phủ lên nội dung.
      if (sidebar === 'pinned' && user) {
        localStorage.setItem(`pmo_sidebar_pin:${user.id ?? user.email ?? 'guest'}`, '1');
      }
    }, {
      lang,
      sidebar: SIDEBAR,
      token: spec.anonymous ? null : session?.token,
      user: spec.anonymous ? null : session?.user,
    });
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() !== 'error') return;
      const text = msg.text().slice(0, 400);
      if (!entry.consoleErrors.includes(text)) entry.consoleErrors.push(text);
    });
    page.on('pageerror', (err) => {
      const text = `pageerror: ${String(err?.stack || err).slice(0, 400)}`;
      if (!entry.consoleErrors.includes(text)) entry.consoleErrors.push(text);
    });
    page.on('response', (res) => {
      if (res.status() < 400) return;
      const url = res.url();
      if (/favicon\.ico/.test(url)) return;
      const item = { status: res.status(), method: res.request().method(), url: url.replace(BASE, '') };
      if (!entry.apiFailures.some((x) => x.status === item.status && x.url === item.url)) entry.apiFailures.push(item);
    });
    page.on('requestfailed', (req) => {
      if (req.url().startsWith('data:')) return;
      const item = { status: 0, method: req.method(), url: req.url().replace(BASE, ''), error: req.failure()?.errorText || 'failed' };
      if (!entry.apiFailures.some((x) => x.url === item.url && x.error === item.error)) entry.apiFailures.push(item);
    });

    const response = await page.goto(`${BASE}${requested}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    entry.httpStatus = response?.status() ?? null;
    try {
      await page.waitForLoadState('networkidle', { timeout: 20000 });
    } catch {
      entry.findings.push('networkidle: quá 20s vẫn còn request (polling/SSE) — ảnh có thể chưa ổn định');
    }
    await page.waitForSelector('main, [data-testid], form', { timeout: 6000 }).catch(() => {});
    // Chuột mặc định nằm ở (0,0) — đúng chỗ sidebar rail bung phủ. Ảnh chụp khi
    // đó là ảnh của trạng thái hover: sidebar 240px đè lên tiêu đề trang. Đưa
    // chuột ra khỏi sidebar rồi mới đo/chụp, nếu không mọi kết luận về bố cục
    // đều sai một cách hệ thống (đã mắc: 84 ảnh đầu tiên đều bị đè tiêu đề).
    await page.mouse.move(viewport.width - 8, Math.min(viewport.height - 8, 300));
    await page.waitForTimeout(350);

    entry.finalPath = await page.evaluate(() => `${location.pathname}${location.search}`);
    entry.title = await page.title();
    // Tiêu đề tab là ngữ cảnh người dùng thấy ở mọi màn; tiếng Việt trong chế
    // độ EN nghĩa là chuỗi đó chưa đi qua i18n.
    if (lang === 'en' && /[ăâđêôơưáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ]/i.test(entry.title || '')) {
      entry.findings.push(`tiêu đề trang không đổi ngôn ngữ ở chế độ EN: "${entry.title}"`);
    }
    const requestedPath = requested.split('?')[0];
    const finalPath = entry.finalPath.split('?')[0];
    if (spec.expectPath) {
      entry.expectedRedirect = spec.expectPath;
      if (finalPath !== spec.expectPath) {
        entry.findings.push(`chuyển hướng sai: ${requestedPath} → ${entry.finalPath} (mong đợi ${spec.expectPath})`);
      }
    } else if (spec.expectNotFound) {
      // Đường dẫn lạ phải ở nguyên URL và hiện trang 404 trong shell.
      if (finalPath !== requestedPath) {
        entry.findings.push(`đường dẫn lạ bị chuyển hướng thay vì hiện 404: ${requestedPath} → ${entry.finalPath}`);
      }
    } else if (finalPath !== requestedPath) {
      entry.findings.push(`redirect: ${requestedPath} → ${entry.finalPath}`);
    }

    const signals = await collectSignals(page);
    if (spec.expectNotFound && !signals.hasNotFound) {
      entry.findings.push('không thấy khối data-testid="not-found" cho đường dẫn không tồn tại');
    }
    entry.emptyStates = [...new Set(signals.emptyStates.map((text) => text.replace(/\s+/g, ' ').slice(0, 160)))].slice(0, 10);
    entry.textLength = signals.lines.join(' ').length;
    entry.titleRect = signals.titleRect;
    if (signals.titleCovered) entry.findings.push('tiêu đề trang bị phần tử khác che (sidebar/lớp phủ)');
    entry.horizontalOverflow = signals.overflow.documentScrollWidth > signals.overflow.documentClientWidth + 1;
    if (entry.horizontalOverflow) {
      entry.findings.push(`tràn ngang: scrollWidth ${signals.overflow.documentScrollWidth} > clientWidth ${signals.overflow.documentClientWidth}`);
    }
    for (const src of signals.brokenImages) entry.findings.push(`ảnh hỏng: ${src.slice(0, 160)}`);
    for (const text of signals.emptyStates) {
      const oneLine = text.replace(/\s+/g, ' ').slice(0, 120);
      // Empty-state nêu rõ thứ đang thiếu / việc cần làm thì không phải lỗi.
      // Chỉ báo khi câu chung chung ("Không có file", "No data") và không có
      // manh mối nào về lý do hay bước tiếp theo.
      const generic = /^(không có|chưa có|no |nothing|empty|không tìm thấy)/i.test(oneLine);
      const explains = /(vì|do |bởi|trước|sau|cần|hãy|khi|nào|ở |tại |chọn|tạo |thêm |chờ|đang|dự án|hạng mục|file|bản vẽ|thanh toán|nghiệm thu|hồ sơ|shop|payment|review)/i.test(oneLine);
      if (oneLine.length < 45 && generic && !explains) entry.findings.push(`empty-state không lý do: "${oneLine}"`);
    }
    for (const line of signals.lines) {
      if (lang === 'vi' && (EN_MONTHS.test(line) || EN_UI_WORDS.test(line))) {
        entry.findings.push(`chữ EN trong chế độ VI: "${line.slice(0, 140)}"`);
      }
      if (RAW_ISO_DATETIME.test(line)) entry.findings.push(`ngày ISO thô: "${line.slice(0, 140)}"`);
    }
    const errorLine = signals.lines.find((line) => /(Cannot read|Unexpected Application Error|Something went wrong|Failed to fetch|Application error)/i.test(line));
    if (errorLine) entry.findings.push(`trang lỗi: "${errorLine.slice(0, 140)}"`);
    const textLength = signals.lines.join(' ').length;
    if (textLength < 20) entry.findings.push(`trang gần như trống (chỉ ${textLength} ký tự chữ)`);
    entry.findings = [...new Set(entry.findings)].slice(0, 30);

    await page.screenshot({ path: join(OUT, file), fullPage: true });
    entry.screenshotBytes = statSync(join(OUT, file)).size;
    if (entry.screenshotBytes < 5000) entry.findings.push(`ảnh rất nhỏ (${entry.screenshotBytes} bytes) — nghi trang trắng`);
  } catch (e) {
    entry.findings.push(`chụp thất bại: ${String(e.message).slice(0, 300)}`);
  } finally {
    if (context) await context.close().catch(() => {});
  }
  entry.ms = Date.now() - started;
  return entry;
}

// ── main ───────────────────────────────────────────────────────────────────
async function main() {
  mkdirSync(OUT, { recursive: true });

  const login = await api('/auth/login', { method: 'POST', body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  if (!login?.token) throw new Error('login admin không trả token');
  const session = { token: login.token, user: login.user };
  log(`login ${ADMIN_EMAIL} (vai ${login.user?.role})`);

  if (!NO_SEED) {
    await seedAll(session);
    log(`seed xong: ${seeded.steps.length} bước ok, ${seeded.failures.length} bước lỗi`);
    if (SEED_ONLY) {
      writeFileSync(join(OUT, 'index.json'), JSON.stringify({ tool: 'ui-review', generatedAt: new Date().toISOString(), base: BASE, seeded, shots: [] }, null, 2));
      console.log(JSON.stringify({ out: OUT, seeded, shots: 0 }, null, 2));
      return;
    }
  }

  const screens = SCREENS.filter((s) => !SCREEN_FILTER.size || SCREEN_FILTER.has(s.screen));
  if (!screens.length) throw new Error(`--screens không khớp màn nào: ${[...SCREEN_FILTER].join(',')}`);

  const shots = [];
  const browser = await chromium.launch(); // MỘT browser cho cả lượt (RAM hạn chế)
  try {
    for (const spec of screens) {
      for (const lang of LANGS) {
        for (const view of VIEWS) {
          const entry = await capture(browser, spec, { lang, view, session });
          shots.push(entry);
          log(`${entry.screen} ${lang}/${view}: ${entry.ms}ms, console=${entry.consoleErrors.length}, api=${entry.apiFailures.length}, overflow=${entry.horizontalOverflow}, findings=${entry.findings.length}`);
        }
      }
    }
  } finally {
    await browser.close();
  }

  const index = {
    tool: 'ui-review',
    generatedAt: new Date().toISOString(),
    base: BASE,
    langs: LANGS,
    views: VIEWS,
    seeded,
    summary: {
      shots: shots.length,
      screens: screens.length,
      withConsoleErrors: shots.filter((s) => s.consoleErrors.length).length,
      withApiFailures: shots.filter((s) => s.apiFailures.length).length,
      withHorizontalOverflow: shots.filter((s) => s.horizontalOverflow).length,
      withFindings: shots.filter((s) => s.findings.length).length,
    },
    shots,
  };
  writeFileSync(join(OUT, 'index.json'), JSON.stringify(index, null, 2));
  console.log(JSON.stringify({ out: OUT, summary: index.summary, seedFailures: seeded.failures.length }, null, 2));
}

main().catch((e) => {
  console.error(`ui-review: FAIL ${e.stack || e.message}`);
  process.exitCode = 1;
});
