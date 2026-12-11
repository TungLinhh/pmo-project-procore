// Source of truth theo MIỀN dữ liệu, không theo dự án.
//
// Vì sao: `control-v2.js` từng chọn nguồn cho cả dự án bằng một dòng bất kỳ
// (cờ mức dự án). Một PO CANCELLED làm miền mua hàng thành "v2" và ẩn toàn bộ
// `materials` legacy; một BOQ item (không có activity) làm miền tiến độ thành
// "v2" và S-curve planned = 0 dù còn lịch legacy. Cùng một khoá
// `sources.material` lại mang hai miền khác nhau ở hai màn.
//
// Nguyên tắc ở đây:
//   1. Mỗi miền của mỗi dự án có ĐÚNG MỘT nguồn. `v2` chỉ khi có DÒNG ĐẠI DIỆN:
//      đúng tập type ánh xạ từ bảng legacy tương ứng (shop_submittals →
//      SHOP_DRAWING, material_submittals → MATERIAL) và chưa chết/chưa là nháp
//      (submittal DRAFT/VOID, PO DRAFT/CANCELLED). Một RFI, một MSB hay một PO
//      CANCELLED không được ẩn bảng legacy thật. Tiến độ cần ≥ 1 activity (BOQ
//      đơn thuần không chứng minh có gì để vẽ S-curve/quá hạn).
//   2. Không reader nào tự chọn tập `status`: `classifySubmittal()` là nơi duy
//      nhất định nghĩa pha (draft / awaiting_review / approved / rejected / void).
//   3. Không cộng gộp hai nguồn trong cùng một số. Dòng bị nguồn đã chọn che
//      được trả trong `hidden_legacy` (phía legacy) / `hidden_v2` (phía v2)
//      của Resolution, và `control-v2` đưa vào data_quality.
//   4. Đây là nơi DUY NHẤT được gọi tên bảng nguồn của 4 miền chính. Reader
//      dùng adapter bên dưới (hoặc mảnh SQL xuất từ đây) thay vì tự viết tên bảng.
//
// Hàm chỉ đọc. Mọi truy vấn lọc `project_id`; RLS là lớp thứ hai.

import { getDb } from '../db/index.js';
import { normalizeProgress, progressFractionSql } from './progress-presentation.js';
import { computeProgress } from './progress.js';
import { businessToday, BUSINESS_TODAY_SQL } from './dates.js';

/** @typedef {'shop_submittals'|'material_submittals'|'procurement'|'progress'|'payment'} Domain */
/** @typedef {{domain:Domain, source:'v2'|'legacy'|'none', v2_count:number, legacy_count:number, hidden_legacy:number, hidden_v2:number, reason:string}} Resolution */

export const DOMAINS = Object.freeze([
  'shop_submittals',
  'material_submittals',
  'procurement',
  'progress',
  'payment',
]);

const int = (value) => Number(value) || 0;
const one = async (db, sql, ...params) => (await db.prepare(sql).getAsync(...params)) || {};

// ── Tập type ĐẠI DIỆN của từng miền submittal ───────────────────────────────
// Mỗi bảng legacy chỉ sinh ra đúng một số type v2 khi chuyển dữ liệu
// (`scripts/migrate-legacy-v2.mjs`): shop_drawings → SHOP_DRAWING,
// material_submittals → MATERIAL. Một RFI/SAMPLE/MOCKUP/AS_BUILT là submittal v2
// thật nhưng KHÔNG phải dòng đại diện cho miền shop: nó không được phép che
// shop_drawings legacy. Đây là danh sách DUY NHẤT; SQL bên dưới lấy từ đây.
export const SUBMITTAL_TYPES_BY_DOMAIN = Object.freeze({
  shop_submittals: Object.freeze(['SHOP_DRAWING']),
  material_submittals: Object.freeze(['MATERIAL']),
});
const typeList = (domain) => SUBMITTAL_TYPES_BY_DOMAIN[domain].map((t) => `'${t.replace(/'/g, "''")}'`).join(', ');
// Trạng thái "chưa đại diện": DRAFT là bản nháp chưa trình; VOID/CANCELLED là
// dòng đã chết. Chúng không chứng minh miền đã có dữ liệu v2 thật. `alias` là
// tiền tố bảng khi câu SQL có JOIN (tránh nhập nhằng với projects.status).
const repSql = (alias, statuses) => `${alias}status NOT IN (${statuses})`;
const submittalRep = (alias = '') => repSql(alias, "'DRAFT','VOID'");
const poRep = (alias = '') => repSql(alias, "'DRAFT','CANCELLED'");
const activityRep = (alias = '') => repSql(alias, "'DRAFT','CANCELLED','VOID'");

// ── Phân loại submittal ─────────────────────────────────────────────────────
// Tập trạng thái DUY NHẤT cho cả submittals v2 (text) lẫn material_submittals
// legacy (enum workflow_status). Reader không tự viết lại các tập này.
const APPROVED = new Set(['APPROVED', 'APPROVED_WITH_COMMENTS', 'IFC', 'AS_BUILT', 'CLOSED']);
const AWAITING_REVIEW = new Set(['SUBMITTED', 'REVIEWING', 'REVIEW', 'PENDING', 'OVERDUE']);
const REJECTED = new Set(['REJECTED']);
const VOID = new Set(['VOID']);
// DRAFT, INTERNAL_REVIEW và mọi giá trị lạ rơi vào 'draft' (chưa trình).

const toDateOnly = (value) => {
  if (value == null || value === '') return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const pad = (n) => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  const s = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
};
const addDays = (value, days) => {
  const d = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  d.setDate(d.getDate() + days);
  return d;
};

// Hạn của một submittal:
//   • có `due_date` (legacy: SLA/TVGS deadline, shop: planned submit) → dùng nó;
//   • không có → mốc trình (submitted_at, không thì created_at) + reviewDays.
// `reviewDays` là chính sách hạn của màn gọi (14 ngày cho dashboard/control-v2,
// 3 ngày cho "Cần xử lý"/TVGS) — TẬP TRẠNG THÁI thì không đổi theo màn.
export function submittalDeadline(row, reviewDays) {
  const explicit = toDateOnly(row?.due_date);
  if (explicit) return explicit;
  const anchor = row?.submitted_at ?? row?.created_at;
  const shifted = anchor == null ? null : addDays(anchor, reviewDays);
  return shifted ? toDateOnly(shifted) : null;
}

/**
 * Phân loại một submittal (v2 hoặc legacy) thành pha. Đây là nguồn duy nhất
 * cho `isPending`/`isApproved`/`isVoid`/`isOverdue`.
 *
 * `isPending` = đang chờ duyệt (SUBMITTED/REVIEWING, legacy REVIEW/PENDING).
 * DRAFT và REJECTED không phải "đang chờ duyệt"; VOID và APPROVED không bao
 * giờ pending. `isOverdue` chỉ xét dòng pending và hạn đã qua.
 */
export function classifySubmittal(row, { reviewDays = 14, today = businessToday() } = {}) {
  const status = String(row?.status ?? '').toUpperCase();
  const phase = VOID.has(status) ? 'void'
    : APPROVED.has(status) ? 'approved'
      : REJECTED.has(status) ? 'rejected'
        : AWAITING_REVIEW.has(status) ? 'awaiting_review'
          : 'draft';
  const isPending = phase === 'awaiting_review';
  const deadline = isPending ? submittalDeadline(row, reviewDays) : null;
  return {
    phase,
    isPending,
    isApproved: phase === 'approved',
    isVoid: phase === 'void',
    isOverdue: isPending && deadline != null && deadline < today,
  };
}

// ── Resolution ─────────────────────────────────────────────────────────────
// Nguồn do số dòng ĐẠI DIỆN quyết định (không phải "miền có ít nhất một dòng"):
//   · có dòng đại diện v2            → v2
//   · không, nhưng có dòng legacy    → legacy (dòng v2 không đại diện KHÔNG che)
//   · không, nhưng có dòng v2 khác   → v2 (không có gì để che; đọc thứ đang có)
//   · không có gì                   → none
// `v2_count`/`legacy_count` giữ nghĩa cũ (số dòng mỗi phía, đã lọc dòng chết cơ
// bản); `v2_representative` là phần thực sự dùng để quyết định. hidden_legacy là
// số dòng của phía THUA không được đọc: legacy bị ẩn khi chọn v2, và cả dòng v2
// không đại diện khi chọn legacy (để người đọc thấy nó tồn tại).
function makeResolution(domain, v2Count, legacyCount, v2Representative = v2Count, fallbackReason = 'no_rows') {
  const v2 = int(v2Count);
  const legacy = int(legacyCount);
  const representative = int(v2Representative);
  const source = representative > 0 ? 'v2' : legacy > 0 ? 'legacy' : v2 > 0 ? 'v2' : 'none';
  const reason = source === 'v2'
    ? (representative > 0
      ? (legacy > 0 ? 'v2_has_rows_legacy_hidden' : 'v2_has_rows')
      : 'v2_has_only_non_representative_rows')
    : source === 'legacy'
      ? 'v2_has_no_representative_rows_legacy_used'
      : fallbackReason;
  return Object.freeze({
    domain, source, v2_count: v2, v2_representative: representative,
    legacy_count: legacy,
    // Chỉ khác 0 khi có dòng bị nguồn đã chọn che: số đó KHÔNG được cộng vào kết
    // quả, nhưng cũng không được ẩn im lặng. Hai trường tách bạch theo phía bị
    // ẩn (vòng 5 §5.11: trước đây hidden_legacy mang cả hai nghĩa).
    hidden_legacy: source === 'v2' ? legacy : 0,
    hidden_v2: source === 'legacy' ? v2 : 0,
    reason,
  });
}

// Đếm theo project. Bộ lọc "dòng đại diện" nằm ở đây, không ở reader.
const PROJECT_COUNTS = {
  shop_submittals: {
    v2: `SELECT COUNT(*)::int AS c,
                COUNT(*) FILTER (WHERE type IN (${typeList('shop_submittals')}) AND ${submittalRep()})::int AS rep
           FROM submittals
          WHERE project_id = ? AND status <> 'VOID' AND type <> 'MATERIAL'`,
    legacy: 'SELECT COUNT(*)::int AS c FROM shop_drawings WHERE project_id = ?',
  },
  material_submittals: {
    v2: `SELECT COUNT(*)::int AS c,
                COUNT(*) FILTER (WHERE ${submittalRep()})::int AS rep
           FROM submittals
          WHERE project_id = ? AND status <> 'VOID' AND type = 'MATERIAL'`,
    legacy: 'SELECT COUNT(*)::int AS c FROM material_submittals WHERE project_id = ?',
  },
  procurement: {
    v2: `SELECT COUNT(*)::int AS c,
                COUNT(*) FILTER (WHERE ${poRep()})::int AS rep
           FROM purchase_orders
          WHERE project_id = ? AND status <> 'CANCELLED'`,
    legacy: 'SELECT COUNT(*)::int AS c FROM materials WHERE project_id = ?',
  },
  progress: {
    // BOQ đơn thuần không chứng minh có gì để vẽ S-curve/quá hạn.
    v2: `SELECT COUNT(*)::int AS c,
                COUNT(*) FILTER (WHERE ${activityRep()})::int AS rep
           FROM activities WHERE project_id = ?`,
    legacy: 'SELECT COUNT(*)::int AS c FROM construction_schedule_items WHERE project_id = ?',
  },
};

async function resolveDomain(projectId, domain, db) {
  if (domain === 'payment') {
    const pay = await one(db,
      `SELECT COUNT(*)::int AS c FROM payment_requests pr
         JOIN invoices i ON i.id = pr.invoice_id
         JOIN contracts c ON c.id = i.contract_id
        WHERE c.project_id = ?`, Number(projectId));
    // Chưa có nguồn thanh toán v2: một nguồn duy nhất là legacy (kể cả 0 dòng).
    return Object.freeze({
      domain, source: 'legacy', v2_count: 0, legacy_count: int(pay.c),
      hidden_legacy: 0, hidden_v2: 0, reason: 'no_v2_payment_source',
    });
  }
  const def = PROJECT_COUNTS[domain];
  const [v2, legacy] = await Promise.all([
    one(db, def.v2, Number(projectId)),
    one(db, def.legacy, Number(projectId)),
  ]);
  return makeResolution(domain, v2.c, legacy.c, v2.rep);
}

/**
 * Nguồn của từng miền cho một dự án. Đúng một nguồn mỗi miền; xem Resolution.
 * @returns {Promise<Readonly<Record<Domain, Resolution>>>}
 */
export async function resolveSources(projectId, db = getDb()) {
  const entries = await Promise.all(DOMAINS.map((domain) => resolveDomain(projectId, domain, db)));
  return Object.freeze(Object.fromEntries(entries.map((r) => [r.domain, r])));
}

// Đếm theo tenant cho reader chạy ngoài ngữ cảnh một dự án (cron, AI index).
// JOIN projects giữ đúng tenant ngay cả khi cron chạy không có GUC RLS.
// Cùng bộ lọc đại diện với PROJECT_COUNTS: `c` là tổng phía v2, `rep` là phần
// dùng để quyết định nguồn.
const TENANT_COUNTS = {
  shop_submittals: {
    v2: `SELECT t.project_id, COUNT(*)::int AS c,
                COUNT(*) FILTER (WHERE t.type IN (${typeList('shop_submittals')}) AND ${submittalRep('t.')})::int AS rep
           FROM submittals t
           JOIN projects p ON p.id = t.project_id
          WHERE p.tenant_id = ? AND t.status <> 'VOID' AND t.type <> 'MATERIAL' GROUP BY t.project_id`,
    legacy: `SELECT t.project_id, COUNT(*)::int AS c FROM shop_drawings t
             JOIN projects p ON p.id = t.project_id WHERE p.tenant_id = ? GROUP BY t.project_id`,
  },
  material_submittals: {
    v2: `SELECT t.project_id, COUNT(*)::int AS c,
                COUNT(*) FILTER (WHERE ${submittalRep('t.')})::int AS rep
           FROM submittals t
           JOIN projects p ON p.id = t.project_id
          WHERE p.tenant_id = ? AND t.status <> 'VOID' AND t.type = 'MATERIAL' GROUP BY t.project_id`,
    legacy: `SELECT t.project_id, COUNT(*)::int AS c FROM material_submittals t
             JOIN projects p ON p.id = t.project_id WHERE p.tenant_id = ? GROUP BY t.project_id`,
  },
  procurement: {
    v2: `SELECT t.project_id, COUNT(*)::int AS c,
                COUNT(*) FILTER (WHERE ${poRep('t.')})::int AS rep
           FROM purchase_orders t
           JOIN projects p ON p.id = t.project_id
          WHERE p.tenant_id = ? AND t.status <> 'CANCELLED' GROUP BY t.project_id`,
    legacy: `SELECT t.project_id, COUNT(*)::int AS c FROM materials t
             JOIN projects p ON p.id = t.project_id WHERE p.tenant_id = ? GROUP BY t.project_id`,
  },
  progress: {
    v2: `SELECT t.project_id, COUNT(*)::int AS c,
                COUNT(*) FILTER (WHERE ${activityRep('t.')})::int AS rep
           FROM activities t
           JOIN projects p ON p.id = t.project_id WHERE p.tenant_id = ? GROUP BY t.project_id`,
    legacy: `SELECT t.project_id, COUNT(*)::int AS c FROM construction_schedule_items t
             JOIN projects p ON p.id = t.project_id WHERE p.tenant_id = ? GROUP BY t.project_id`,
  },
};

/**
 * Như `resolveSources` nhưng cho mọi dự án của một tenant trong một lượt.
 * @returns {Promise<Map<number, Readonly<Record<Domain, Resolution>>>>}
 */
export async function resolveSourcesForTenant(tenantId, db = getDb()) {
  const counts = {};
  for (const domain of DOMAINS) {
    if (domain === 'payment') continue;
    const [v2Rows, legacyRows] = await Promise.all([
      db.prepare(TENANT_COUNTS[domain].v2).allAsync(tenantId),
      db.prepare(TENANT_COUNTS[domain].legacy).allAsync(tenantId),
    ]);
    counts[domain] = {
      v2: new Map(v2Rows.map((r) => [Number(r.project_id), { c: int(r.c), rep: int(r.rep) }])),
      legacy: new Map(legacyRows.map((r) => [Number(r.project_id), int(r.c)])),
    };
  }
  const projects = new Set();
  for (const domain of Object.keys(counts)) {
    for (const id of counts[domain].v2.keys()) projects.add(id);
    for (const id of counts[domain].legacy.keys()) projects.add(id);
  }
  const out = new Map();
  for (const projectId of projects) {
    const record = {};
    for (const domain of DOMAINS) {
      if (domain === 'payment') {
        record[domain] = Object.freeze({
          domain, source: 'legacy', v2_count: 0, legacy_count: 0,
          hidden_legacy: 0, hidden_v2: 0, reason: 'no_v2_payment_source',
        });
      } else {
        const v2 = counts[domain].v2.get(projectId) || { c: 0, rep: 0 };
        record[domain] = makeResolution(
          domain,
          v2.c,
          counts[domain].legacy.get(projectId) || 0,
          v2.rep,
        );
      }
    }
    out.set(projectId, Object.freeze(record));
  }
  return out;
}

// Nhãn cũ mà UI đang đọc (giữ nguyên hợp đồng JSON). `none` vẫn trả 'legacy'
// để màn cũ không phải xử lý giá trị mới; khoá tường minh mới nói đúng 'none'.
const V2_LABEL = {
  shop_submittals: 'submittals_v2',
  material_submittals: 'submittals_v2',
  procurement: 'procurement_v2',
  progress: 'progress_v2',
};
export function aliasLabel(domain, resolution) {
  return resolution?.source === 'v2' ? (V2_LABEL[domain] || 'legacy') : 'legacy';
}

// Bản rút gọn để nhét vào `sources` trả về client (không kèm domain lặp).
export function sourceDetail(resolution) {
  return {
    source: resolution.source,
    v2_count: resolution.v2_count,
    legacy_count: resolution.legacy_count,
    hidden_legacy: resolution.hidden_legacy,
    hidden_v2: resolution.hidden_v2 ?? 0,
    reason: resolution.reason,
  };
}

// Mảnh SQL "dự án <projectExpr> đã có dòng v2 ĐẠI DIỆN ở miền này" cho reader
// chạy trên nhiều dự án cùng lúc (AI corpus). Tên bảng vẫn chỉ nằm ở đây. Dùng
// cùng bộ lọc với PROJECT_COUNTS: một RFI hay một submittal DRAFT không được ẩn
// bảng legacy tương ứng khỏi corpus.
export function v2ExistsSql(domain, projectExpr) {
  const p = String(projectExpr);
  switch (domain) {
    case 'shop_submittals':
      return `EXISTS (SELECT 1 FROM submittals _s WHERE _s.project_id = ${p} AND _s.type IN (${typeList('shop_submittals')}) AND _s.${submittalRep()})`;
    case 'material_submittals':
      return `EXISTS (SELECT 1 FROM submittals _s WHERE _s.project_id = ${p} AND _s.type = 'MATERIAL' AND _s.${submittalRep()})`;
    case 'procurement':
      return `EXISTS (SELECT 1 FROM purchase_orders _po WHERE _po.project_id = ${p} AND _po.${poRep()})`;
    case 'progress':
      return `EXISTS (SELECT 1 FROM activities _a WHERE _a.project_id = ${p} AND _a.${activityRep()})`;
    default:
      return 'false';
  }
}

// ── Adapter đọc dữ liệu ─────────────────────────────────────────────────────
// Mọi adapter trả mảng dòng đã chuẩn hoá, mỗi dòng mang `source` để reader không
// phải đoán. `sources` (tuỳ chọn) là kết quả resolve đã đo trước — truyền vào
// khi reader đã có nó để khỏi đếm lại.

async function sourceOf(projectId, domain, db, sources) {
  return sources?.[domain] ?? resolveDomain(projectId, domain, db);
}

const SHOP_V2_SQL = `SELECT s.id, s.code, s.title_vi AS title, s.title_en, s.type, s.status,
       s.submitted_at, s.approved_at, s.created_at, s.escalated_at, s.tvgs_escalated_at, s.current_holder_id, s.current_holder_role, s.zone_id, s.work_item_id, z.code AS zone
  FROM submittals s LEFT JOIN zones z ON z.id = s.zone_id
 WHERE s.project_id = ? AND s.status <> 'VOID' AND s.type IN (${typeList('shop_submittals')})
 ORDER BY s.id`;
const SHOP_LEGACY_SQL = `SELECT sd.id, sd.drawing_code AS code, sd.name_vi AS title, sd.status,
       sd.planned_submit_date, sd.actual_submit_date AS submitted_at,
       sd.approval_date AS approved_at, sd.created_at, sd.zone_id, sd.work_item_id, z.code AS zone,
       sd.progress_pct
  FROM shop_drawings sd LEFT JOIN zones z ON z.id = sd.zone_id
 WHERE sd.project_id = ? ORDER BY sd.id`;

export async function readShopSubmittals(projectId, db = getDb(), sources = null) {
  const resolution = await sourceOf(projectId, 'shop_submittals', db, sources);
  if (resolution.source === 'v2') {
    return (await db.prepare(SHOP_V2_SQL).allAsync(Number(projectId))).map((r) => ({
      ...r, source: 'v2',
      planned_date: r.submitted_at ?? null, actual_date: r.approved_at ?? null, due_date: null,
    }));
  }
  if (resolution.source === 'legacy') {
    return (await db.prepare(SHOP_LEGACY_SQL).allAsync(Number(projectId))).map((r) => ({
      ...r, source: 'legacy',
      planned_date: r.planned_submit_date ?? null,
      actual_date: r.submitted_at ?? null,
      due_date: r.planned_submit_date ?? null,
    }));
  }
  return [];
}

const MATERIAL_V2_SQL = `SELECT s.id, s.code, s.title_vi AS title, s.title_en, s.type, s.status,
       s.submitted_at, s.approved_at, s.created_at, s.escalated_at, s.tvgs_escalated_at, s.current_holder_id, s.current_holder_role, s.zone_id, s.work_item_id, z.code AS zone
  FROM submittals s LEFT JOIN zones z ON z.id = s.zone_id
 WHERE s.project_id = ? AND s.status <> 'VOID' AND s.type = 'MATERIAL'
 ORDER BY s.id`;
const MATERIAL_LEGACY_SQL = `SELECT ms.id, ms.submittal_code AS code, ms.status, ms.work_item_id,
       ms.sla_deadline, ms.supervisor_deadline, ms.submitted_date AS submitted_at,
       ms.approved_date AS approved_at, ms.created_at, ms.escalated_at, ms.escalated_at AS tvgs_escalated_at, ms.material_id,
       m.material_code, m.name_vi AS title
  FROM material_submittals ms LEFT JOIN materials m ON m.id = ms.material_id
 WHERE ms.project_id = ? ORDER BY ms.id`;

export async function readMaterialSubmittals(projectId, db = getDb(), sources = null) {
  const resolution = await sourceOf(projectId, 'material_submittals', db, sources);
  if (resolution.source === 'v2') {
    return (await db.prepare(MATERIAL_V2_SQL).allAsync(Number(projectId))).map((r) => ({
      ...r, source: 'v2',
      planned_date: r.submitted_at ?? null, actual_date: r.approved_at ?? null, due_date: null,
    }));
  }
  if (resolution.source === 'legacy') {
    return (await db.prepare(MATERIAL_LEGACY_SQL).allAsync(Number(projectId))).map((r) => ({
      ...r, source: 'legacy',
      planned_date: r.submitted_at ?? null,
      actual_date: r.approved_at ?? null,
      due_date: r.supervisor_deadline ?? r.sla_deadline ?? null,
    }));
  }
  return [];
}

// Submittal v2 đã gắn với MỘT hạng mục công việc. Cùng tập type + trạng thái đại
// diện như resolveSources() để màn chi tiết hạng mục không kể câu chuyện khác
// với số liệu điều khiển: RFI/SAMPLE/DRAFT/VOID không đại diện cho miền shop/vật
// tư, nên không được che legacy của miền đó.
const WORK_ITEM_V2_SQL = `SELECT s.id, s.code, s.title_vi, s.type, s.status
  FROM submittals s
 WHERE s.work_item_id = ? AND s.${submittalRep()}
 ORDER BY s.id`;

export async function readWorkItemSubmittals(projectId, workItemId, db = getDb(), sources = null) {
  const resolved = sources ?? await resolveSources(projectId, db);
  const domainByType = new Map();
  for (const domain of ['shop_submittals', 'material_submittals']) {
    if (resolved?.[domain]?.source !== 'v2') continue;
    for (const type of SUBMITTAL_TYPES_BY_DOMAIN[domain]) domainByType.set(type, domain);
  }
  if (domainByType.size === 0) return [];
  return (await db.prepare(WORK_ITEM_V2_SQL).allAsync(Number(workItemId)))
    .filter((row) => domainByType.has(row.type))
    .map((row) => ({ ...row, source: 'v2', domain: domainByType.get(row.type) }));
}

const PROCUREMENT_V2_SQL = `WITH lines AS (
    SELECT pol.id, po.id AS purchase_order_id, pol.material_code, pol.name_vi, pol.qty, pol.unit_price,
           po.order_date, po.expected_date, po.status AS po_status,
           COALESCE(SUM(grl.qty_received) FILTER (WHERE gr.status = 'POSTED'), 0) AS received,
           MAX(gr.received_date) FILTER (WHERE gr.status = 'POSTED') AS last_received
      FROM purchase_order_lines pol
      JOIN purchase_orders po ON po.id = pol.purchase_order_id
      LEFT JOIN goods_receipt_lines grl ON grl.purchase_order_line_id = pol.id
      LEFT JOIN goods_receipts gr ON gr.id = grl.goods_receipt_id
     WHERE po.project_id = ? AND po.status <> 'CANCELLED'
     GROUP BY pol.id, po.id, pol.material_code, pol.name_vi, pol.qty, pol.unit_price,
              po.order_date, po.expected_date, po.status)
  SELECT *, (po_status IN ('ISSUED','PARTIALLY_RECEIVED')
             AND expected_date IS NOT NULL AND expected_date < ?::date
             AND received < qty) AS is_overdue
    FROM lines ORDER BY id`;
// Cùng định nghĩa "chậm" mà health legacy dùng: chưa giao/nhận và quá 30 ngày
// so với ngày dự kiến (hoặc ngày tạo).
const PROCUREMENT_LEGACY_SQL = `SELECT id, material_code, name_vi, procurement_status, work_item_id,
       progress_pct, request_date_1, expected_delivery_at, delivered_at, created_at,
       (procurement_status NOT IN ('DELIVERED','ACCEPTED')
        AND COALESCE(expected_delivery_at, created_at::date) < ${BUSINESS_TODAY_SQL} - INTERVAL '30 days') AS is_overdue
  FROM materials WHERE project_id = ? ORDER BY id`;

export async function readProcurementLines(projectId, db = getDb(), sources = null, { today = businessToday() } = {}) {
  const resolution = await sourceOf(projectId, 'procurement', db, sources);
  if (resolution.source === 'v2') {
    return (await db.prepare(PROCUREMENT_V2_SQL).allAsync(Number(projectId), today)).map((r) => {
      const qty = Number(r.qty) || 0;
      const received = Number(r.received) || 0;
      return {
        ...r, source: 'v2', code: r.material_code, name: r.name_vi,
        // Chuỗi PO/GRN không có cột gắn work_item (chỉ gắn BOQ qua MR line):
        // reader theo hạng mục không được bịa cách gắn — xem pillar-gates.
        work_item_id: null,
        received, qty,
        progress_pct: qty > 0 ? Math.min(1, received / qty) : 0,
        delivered: qty > 0 && received >= qty,
        is_overdue: Boolean(r.is_overdue),
        planned_date: r.order_date ?? null,
        actual_date: r.last_received ?? null,
        weight: qty * (Number(r.unit_price) || 0),
        weight_actual: received * (Number(r.unit_price) || 0),
      };
    });
  }
  if (resolution.source === 'legacy') {
    return (await db.prepare(PROCUREMENT_LEGACY_SQL).allAsync(Number(projectId))).map((r) => {
      const delivered = ['DELIVERED', 'ACCEPTED'].includes(String(r.procurement_status || '').toUpperCase());
      const progress = normalizeProgress(r.progress_pct);
      return {
        ...r, source: 'legacy', code: r.material_code, name: r.name_vi,
        qty: 1, received: delivered ? 1 : 0,
        progress_pct: progress ?? (delivered ? 1 : 0),
        delivered,
        is_overdue: Boolean(r.is_overdue),
        planned_date: r.request_date_1 ?? r.expected_delivery_at ?? null,
        actual_date: r.delivered_at ?? null,
        weight: 1,
        weight_actual: delivered ? 1 : 0,
      };
    });
  }
  return [];
}

const PROGRESS_V2_SQL = `SELECT a.id, a.code, a.name_vi AS name, a.status, a.boq_item_id,
       a.planned_start, a.planned_end, a.planned_end AS planned_date,
       a.zone_id, z.code AS zone, a.duration_days,
       b.contract_qty, b.unit_rate,
       COALESCE(pe.verified_qty, 0) AS verified_qty,
       pe.last_verified_at AS actual_date,
       CASE WHEN b.contract_qty > 0 AND b.unit_rate > 0 THEN b.contract_qty * b.unit_rate
            ELSE a.duration_days END AS weight,
       (a.status = 'DONE') AS is_done,
       (a.status <> 'DONE' AND a.planned_end IS NOT NULL AND a.planned_end < ${BUSINESS_TODAY_SQL}
        AND NOT (COALESCE(b.contract_qty, 0) > 0 AND COALESCE(pe.verified_qty, 0) >= b.contract_qty)) AS is_overdue
  FROM activities a
  LEFT JOIN zones z ON z.id = a.zone_id
  LEFT JOIN boq_items b ON b.id = a.boq_item_id
  LEFT JOIN LATERAL (
    SELECT SUM(p.qty) AS verified_qty, MAX(p.verified_at) AS last_verified_at
      FROM progress_entries p WHERE p.activity_id = a.id AND p.status = 'VERIFIED'
  ) pe ON true
 WHERE a.project_id = ? ORDER BY a.id`;
const PROGRESS_LEGACY_SQL = `SELECT csi.id, csi.name_vi AS name, csi.status, csi.progress_pct, csi.work_item_id,
       csi.plan_start_date AS planned_start, csi.plan_end_date AS planned_end,
       csi.plan_end_date AS planned_date, csi.actual_end_date AS actual_date,
       csi.zone_id, z.code AS zone, 1 AS weight,
       (${progressFractionSql('csi.progress_pct')} >= 1 OR csi.status = 'DONE') AS is_done,
       (csi.plan_end_date < ${BUSINESS_TODAY_SQL} AND ${progressFractionSql('csi.progress_pct')} < 1
        AND COALESCE(csi.status, '') <> 'DONE') AS is_overdue
  FROM construction_schedule_items csi LEFT JOIN zones z ON z.id = csi.zone_id
 WHERE csi.project_id = ? ORDER BY csi.id`;

export async function readProgressActivities(projectId, db = getDb(), sources = null) {
  const resolution = await sourceOf(projectId, 'progress', db, sources);
  if (resolution.source === 'v2') {
    return (await db.prepare(PROGRESS_V2_SQL).allAsync(Number(projectId))).map((r) => {
      const contractQty = Number(r.contract_qty) || 0;
      const verifiedQty = Number(r.verified_qty) || 0;
      const earned = contractQty > 0 ? Math.min(1, verifiedQty / contractQty) : 0;
      return {
        ...r, source: 'v2',
        // activities chỉ gắn boq_item_id (BOQ không có work_item_id): không có
        // cách gắn hạng mục công việc thật — reader theo hạng mục phải khai báo.
        work_item_id: null,
        progress_pct: r.is_done ? 1 : (contractQty > 0 ? earned : null),
        is_done: Boolean(r.is_done), is_overdue: Boolean(r.is_overdue) && earned < 1,
        earned_fraction: earned,
        earned_weight: (Number(r.weight) || 0) * earned,
      };
    });
  }
  if (resolution.source === 'legacy') {
    return (await db.prepare(PROGRESS_LEGACY_SQL).allAsync(Number(projectId))).map((r) => ({
      ...r, source: 'legacy',
      is_done: Boolean(r.is_done), is_overdue: Boolean(r.is_overdue),
      earned_fraction: r.is_done ? 1 : 0,
      earned_weight: r.is_done ? 1 : 0,
    }));
  }
  return [];
}

// Đánh dấu đã escalate trên đúng bảng nguồn. Đây là chỗ duy nhất ngoài adapter
// được ghi vào bảng nguồn, và nó nằm trong source-of-truth để reader không phải
// tự chọn bảng.
export async function markSubmittalEscalated(row, db = getDb()) {
  // `row.source` ở đây là resource_type của hàng đợi TVGS: material_submittal
  // nghĩa là dòng legacy; submittal là bảng v2.
  if (row?.source === 'material_submittal') {
    await db.prepare('UPDATE material_submittals SET escalated_at = now() WHERE id = ?').runAsync(row.id);
    return;
  }
  // TVGS có cột riêng (9999ck) — escalated_at thuộc ball-in-court, hai job
  // dùng chung một cột khiến chúng triệt tiêu/trùng thông báo của nhau.
  await db.prepare('UPDATE submittals SET tvgs_escalated_at = now() WHERE id = ?').runAsync(row.id);
}

// Nguồn lịch cho OTD, cùng shape (id, project_id, zone_id, plan_end_date,
// actual_end_date) ở cả hai nhánh. Reader không tự chọn bảng.
export function progressOtdSourceSql(resolution) {
  return resolution?.source === 'v2'
    ? `(SELECT a.id, a.project_id, a.zone_id, a.planned_end AS plan_end_date,
              CASE WHEN a.status = 'DONE' THEN (
                SELECT MAX(pe.entry_date) FROM progress_entries pe
                 WHERE pe.activity_id = a.id AND pe.status = 'VERIFIED'
              ) END AS actual_end_date
         FROM activities a)`
    : `(SELECT csi.id, csi.project_id, csi.zone_id, csi.plan_end_date, csi.actual_end_date
         FROM construction_schedule_items csi)`;
}

// ── Adapter cho S-curve ─────────────────────────────────────────────────────
// S-curve cần chuỗi sự kiện (ngày, trọng số) chứ không phải một con số tổng.
// Thuật toán cũ (một weight cho mỗi BOQ, phân bổ theo từng lần VERIFIED, mỗi
// phiếu nhận hàng một điểm) được giữ nguyên, chỉ dời SQL vào đây.

/** Mua hàng: KH = dòng PO (ngày đặt, qty×đơn giá); TT = dòng GRN đã POSTED. */
export async function readProcurementCurve(projectId, db = getDb(), sources = null) {
  const resolution = await sourceOf(projectId, 'procurement', db, sources);
  const pid = Number(projectId);
  if (resolution.source === 'v2') {
    const [planned, actual] = await Promise.all([
      db.prepare(
        `SELECT po.order_date AS date, pol.qty * pol.unit_price AS w
           FROM purchase_order_lines pol
           JOIN purchase_orders po ON po.id = pol.purchase_order_id
          WHERE po.project_id = ? AND po.status <> 'CANCELLED'`,
      ).allAsync(pid),
      db.prepare(
        `SELECT gr.received_date AS date, grl.qty_received * pol.unit_price AS w
           FROM goods_receipt_lines grl
           JOIN goods_receipts gr ON gr.id = grl.goods_receipt_id
           JOIN purchase_order_lines pol ON pol.id = grl.purchase_order_line_id
           JOIN purchase_orders po ON po.id = pol.purchase_order_id
          WHERE po.project_id = ? AND po.status <> 'CANCELLED' AND gr.status = 'POSTED'`,
      ).allAsync(pid),
    ]);
    return { source: 'v2', planned, actual };
  }
  if (resolution.source === 'legacy') {
    const rows = await db.prepare(
      `SELECT COALESCE(request_date_1, expected_delivery_at) AS planned_date, delivered_at
         FROM materials WHERE project_id = ? ORDER BY id`,
    ).allAsync(pid);
    return {
      source: 'legacy',
      planned: rows.filter((r) => r.planned_date).map((r) => ({ date: r.planned_date, w: 1 })),
      actual: rows.filter((r) => r.delivered_at).map((r) => ({ date: r.delivered_at, w: 1 })),
    };
  }
  return { source: 'none', planned: [], actual: [] };
}

/** Tiến độ: KH = ngày kết thúc kế hoạch theo BOQ; TT = khối lượng VERIFIED. */
export async function readProgressCurve(projectId, db = getDb(), sources = null) {
  const resolution = await sourceOf(projectId, 'progress', db, sources);
  const pid = Number(projectId);
  if (resolution.source === 'v2') {
    const [boqRows, entries] = await Promise.all([
      db.prepare(
        `SELECT b.id, b.contract_qty, b.unit_rate,
                MAX(a.planned_end) AS planned_date, CASE WHEN COUNT(a.id) = 0 OR COUNT(a.duration_days) = COUNT(a.id) THEN SUM(a.duration_days) END AS duration_days
           FROM boq_items b
           LEFT JOIN activities a ON a.boq_item_id = b.id
          WHERE b.project_id = ?
          GROUP BY b.id`,
      ).allAsync(pid),
      db.prepare(
        `SELECT boq_item_id, verified_at::date AS actual_date, SUM(qty) AS qty
           FROM progress_entries
          WHERE project_id = ? AND status = 'VERIFIED' AND verified_at IS NOT NULL
          GROUP BY boq_item_id, verified_at::date
          ORDER BY verified_at::date, boq_item_id`,
      ).allAsync(pid),
    ]);
    const verifiedByBoq = new Map();
    for (const e of entries) verifiedByBoq.set(e.boq_item_id, (verifiedByBoq.get(e.boq_item_id) || 0) + (Number(e.qty) || 0));
    // Cùng quy tắc trọng số với progress-summary (VALUE nếu mọi dòng có đơn giá,
    // ngược lại DURATION) — computeProgress là nguồn duy nhất của quy tắc đó.
    const basis = computeProgress(boqRows.map((b) => ({
      id: b.id, code: b.id, contract_qty: b.contract_qty, unit_rate: b.unit_rate,
      duration_days: b.duration_days, verified_qty: verifiedByBoq.get(b.id) || 0,
    }))).weight_basis;
    const weights = new Map(boqRows
      .filter((b) => Number(b.contract_qty) > 0 && basis)
      .map((b) => [b.id, {
        qty: Number(b.contract_qty),
        weight: basis === 'VALUE' ? Number(b.contract_qty) * Number(b.unit_rate) : Number(b.duration_days),
      }]));
    const earned = new Map();
    const actual = entries.flatMap((entry) => {
      const item = weights.get(entry.boq_item_id);
      if (!item) return [];
      const previous = earned.get(entry.boq_item_id) || 0;
      const next = Math.min(previous + (Number(entry.qty) || 0), item.qty);
      earned.set(entry.boq_item_id, next);
      return [{ date: entry.actual_date, w: item.weight * (next - previous) / item.qty }];
    }).filter((e) => e.w > 0);
    const planned = boqRows
      .filter((b) => weights.has(b.id))
      .map((b) => ({ date: b.planned_date, w: weights.get(b.id).weight }));
    return { source: 'v2', basis, planned, actual };
  }
  if (resolution.source === 'legacy') {
    const rows = await db.prepare(
      'SELECT plan_end_date, actual_end_date FROM construction_schedule_items WHERE project_id = ?',
    ).allAsync(pid);
    return {
      source: 'legacy', basis: null,
      planned: rows.filter((r) => r.plan_end_date).map((r) => ({ date: r.plan_end_date, w: 1 })),
      actual: rows.filter((r) => r.actual_end_date).map((r) => ({ date: r.actual_end_date, w: 1 })),
    };
  }
  return { source: 'none', basis: null, planned: [], actual: [] };
}
