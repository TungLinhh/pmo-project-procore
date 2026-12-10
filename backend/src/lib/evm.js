// EVM chuẩn (P0-5): PV/EV/AC, CPI/SPI, CV/SV, EAC/ETC. Hàm tính thuần —
// không đọc DB/clock; collector đọc DB và quy mọi mốc thời gian về ngày
// nghiệp vụ (Asia/Ho_Chi_Minh) trước khi gọi.
//
//   BAC = Σ contract_qty × unit_rate            (chỉ khi mọi BOQ có giá)
//   EV  = Σ min(verified_qty, contract_qty) × unit_rate
//   PV  = Σ BAC_i × ngày lịch đã trôi trong cửa sổ kế hoạch của BOQ đó
//         (cửa sổ = [min planned_start, max planned_end] của các activity
//         thuộc BOQ; BOQ thiếu cửa sổ -> PV null kèm lý do, không đoán)
//   AC  = Σ (paid_amount − retention_held + retention_released)
//         với paid_at (theo ngày nghiệp vụ) <= asOf — cơ sở tiền đã chi
//         (cash), KHÔNG phải chi phí phát sinh; response luôn gắn nhãn
//         ac_basis để không ai đọc CPI này thành CPI kế toán.
//
// Tiền cộng bằng số nguyên micro (lib/num.js): qty × rate qua BigInt ở
// hệ 1e12 rồi mới đổi về tiền — không cộng float.
import { parseDateOnly } from './dates.js';
import { toMicros } from './num.js';
import { getDb } from '../db/index.js';

export const EVM_FORMULA_VERSION = 'evm-v1';
const DAY_MS = 86400000;
const round2 = (v) => (v == null ? null : Math.round(v * 100) / 100);
const round6 = (v) => (v == null ? null : Math.round(v * 1e6) / 1e6);

function dayDiff(a, b) {
  const pa = parseDateOnly(a); const pb = parseDateOnly(b);
  if (!pa || !pb) return null;
  return Math.round((Date.UTC(pb.y, pb.mo - 1, pb.d) - Date.UTC(pa.y, pa.mo - 1, pa.d)) / DAY_MS);
}

// qty (×1e6) × rate (×1e6) = tiền ×1e12, cộng bằng BigInt.
function moneyProductMicros(qty, rate) {
  return BigInt(toMicros(qty)) * BigInt(toMicros(rate));
}
const micros12ToMoney = (sum12) => round2(Number(sum12) / 1e12);

/**
 * @param {{boq?:Array, activities?:Array, verifiedEntries?:Array, payments?:Array}} input
 *   verifiedEntries: {boq_item_id, qty, verified_on: 'YYYY-MM-DD'}
 *   payments: {paid_on: 'YYYY-MM-DD', paid_amount, retention_held, retention_released_amount}
 */
export function computeEvm({ boq = [], activities = [], verifiedEntries = [], payments = [] } = {}, asOf) {
  const asOfStr = typeof asOf === 'string' ? asOf.slice(0, 10) : null;
  const base = {
    as_of: asOfStr,
    formula_version: EVM_FORMULA_VERSION,
    weight_basis: 'VALUE',
    ac_basis: 'paid_amount_cash',
    pv_basis: 'activity_plan_linear_calendar',
    period_closed: false,
  };
  if (!parseDateOnly(asOfStr || '')) {
    return { ...base, bac: null, pv: null, ev: null, ac: null, cv: null, sv: null, cpi: null, spi: null, pct_complete: null, eac: null, etc: null, unavailable_reason: 'INVALID_AS_OF' };
  }
  const rows = Array.isArray(boq) ? boq : [];
  if (!rows.length) {
    return { ...base, bac: null, pv: null, ev: null, ac: null, cv: null, sv: null, cpi: null, spi: null, pct_complete: null, eac: null, etc: null, unavailable_reason: 'NO_BOQ_ITEMS' };
  }
  const usable = rows.filter((r) => Number(r.contract_qty) > 0 && Number(r.unit_rate) > 0);
  if (usable.length !== rows.length) {
    return { ...base, bac: null, pv: null, ev: null, ac: null, cv: null, sv: null, cpi: null, spi: null, pct_complete: null, eac: null, unavailable_reason: 'VALUE_BASIS_REQUIRED' };
  }

  let bac12 = 0n;
  const bacByBoq = new Map();
  for (const r of usable) {
    const prod = moneyProductMicros(r.contract_qty, r.unit_rate);
    bac12 += prod;
    bacByBoq.set(Number(r.id), prod);
  }
  const bac = micros12ToMoney(bac12);

  // EV: verified tới hết ngày asOf, cap theo contract_qty từng BOQ.
  const qtyByBoq = new Map();
  for (const e of verifiedEntries || []) {
    if (!e || !parseDateOnly(String(e.verified_on || '')) || String(e.verified_on).slice(0, 10) > asOfStr) continue;
    const id = Number(e.boq_item_id);
    qtyByBoq.set(id, (qtyByBoq.get(id) || 0) + Number(e.qty || 0));
  }
  let ev12 = 0n;
  for (const r of usable) {
    const verified = Math.min(qtyByBoq.get(Number(r.id)) || 0, Number(r.contract_qty));
    ev12 += moneyProductMicros(verified, r.unit_rate);
  }
  const ev = micros12ToMoney(ev12);

  // PV: phân bổ tuyến tính theo ngày lịch trong cửa sổ kế hoạch của BOQ.
  const windowByBoq = new Map();
  for (const a of activities || []) {
    if (!a?.boq_item_id || !parseDateOnly(String(a.planned_start || '')) || !parseDateOnly(String(a.planned_end || ''))) continue;
    const id = Number(a.boq_item_id);
    const cur = windowByBoq.get(id);
    const s = String(a.planned_start).slice(0, 10);
    const e = String(a.planned_end).slice(0, 10);
    windowByBoq.set(id, cur ? { start: s < cur.start ? s : cur.start, end: e > cur.end ? e : cur.end } : { start: s, end: e });
  }
  let pv = null;
  let pvReason = null;
  if (usable.some((r) => !windowByBoq.has(Number(r.id)))) {
    pvReason = 'PV_WINDOW_MISSING';
  } else {
    let pv12 = 0n;
    for (const r of usable) {
      const w = windowByBoq.get(Number(r.id));
      const total = dayDiff(w.start, w.end) + 1;
      const elapsed = Math.min(Math.max(dayDiff(w.start, asOfStr) + 1, 0), total);
      // BAC_i × elapsed/total ở hệ 1e12: chia sau khi nhân để khỏi mất số.
      pv12 += (bacByBoq.get(Number(r.id)) * BigInt(elapsed)) / BigInt(total);
    }
    pv = micros12ToMoney(pv12);
  }

  // AC tiền đã chi tới hết ngày asOf, cộng micro nguyên.
  let acMicros = 0;
  for (const p of payments || []) {
    if (!p || !parseDateOnly(String(p.paid_on || '')) || String(p.paid_on).slice(0, 10) > asOfStr) continue;
    acMicros += toMicros(p.paid_amount || 0) - toMicros(p.retention_held || 0) + toMicros(p.retention_released_amount || 0);
  }
  const ac = round2(acMicros / 1e6);

  const cv = ev != null && ac != null ? round2(ev - ac) : null;
  const sv = ev != null && pv != null ? round2(ev - pv) : null;
  const cpi = ac > 0 ? round6(ev / ac) : null;
  const spi = pv > 0 ? round6(ev / pv) : null;
  const pctComplete = bac > 0 ? round2((ev / bac) * 100) : null;
  const eac = cpi > 0 ? round2(ac + (bac - ev) / cpi) : null;
  const etc = eac != null ? round2(eac - ac) : null;

  const reasons = [];
  if (pvReason) reasons.push(pvReason);
  if (cpi == null) reasons.push('CPI_UNAVAILABLE_NO_AC');
  return {
    ...base, bac, pv, ev, ac, cv, sv, cpi, spi, pct_complete: pctComplete, eac, etc,
    unavailable_reason: reasons.length ? reasons.join(',') : null,
  };
}

// Collector: đọc DB cho một dự án. Mọi mốc thời gian quy về ngày nghiệp vụ
// bằng timezone Asia/Ho_Chi_Minh trong SQL — không tin TZ của session.
export async function collectEvm({ tenantId, projectId, asOf, db = getDb() }) {
  const asOfStr = typeof asOf === 'string' ? asOf.slice(0, 10) : null;
  const closed = await db.prepare(
    `SELECT pv, ev, ac, bac, cpi, spi, formula_version, closed_at, closed_by
       FROM project_period_closes WHERE tenant_id = ? AND project_id = ? AND period_end = ?::date`,
  ).getAsync(tenantId, projectId, asOfStr);
  if (closed) {
    const pv = closed.pv != null ? Number(closed.pv) : null;
    const ev = closed.ev != null ? Number(closed.ev) : null;
    const ac = closed.ac != null ? Number(closed.ac) : null;
    const bac = closed.bac != null ? Number(closed.bac) : null;
    return {
      project_id: projectId, as_of: asOfStr, formula_version: closed.formula_version,
      weight_basis: 'VALUE', ac_basis: 'paid_amount_cash', pv_basis: 'activity_plan_linear_calendar',
      period_closed: true, closed_at: closed.closed_at, closed_by: closed.closed_by,
      bac, pv, ev, ac,
      cv: ev != null && ac != null ? round2(ev - ac) : null,
      sv: ev != null && pv != null ? round2(ev - pv) : null,
      cpi: closed.cpi != null ? Number(closed.cpi) : null,
      spi: closed.spi != null ? Number(closed.spi) : null,
      pct_complete: bac > 0 ? round2((ev / bac) * 100) : null,
      eac: closed.cpi && Number(closed.cpi) > 0 ? round2(ac + (bac - ev) / Number(closed.cpi)) : null,
      unavailable_reason: null,
    };
  }
  const [boq, activities, verifiedEntries, payments] = await Promise.all([
    db.prepare('SELECT id, contract_qty, unit_rate FROM boq_items WHERE tenant_id = ? AND project_id = ? ORDER BY id')
      .allAsync(tenantId, projectId),
    db.prepare(`SELECT id, boq_item_id, to_char(planned_start, 'YYYY-MM-DD') AS planned_start, to_char(planned_end, 'YYYY-MM-DD') AS planned_end
                  FROM activities WHERE tenant_id = ? AND project_id = ?`).allAsync(tenantId, projectId),
    db.prepare(`SELECT boq_item_id, qty, (timezone('Asia/Ho_Chi_Minh', verified_at))::date::text AS verified_on
                  FROM progress_entries
                 WHERE tenant_id = ? AND project_id = ? AND status = 'VERIFIED' AND verified_at IS NOT NULL
                   AND (timezone('Asia/Ho_Chi_Minh', verified_at))::date <= ?::date`).allAsync(tenantId, projectId, asOfStr),
    db.prepare(`SELECT (timezone('Asia/Ho_Chi_Minh', pay.paid_at))::date::text AS paid_on,
                       pay.paid_amount, pay.retention_held, pay.retention_released_amount
                  FROM payments pay JOIN projects p ON p.id = pay.project_id
                 WHERE p.tenant_id = ? AND pay.project_id = ? AND pay.paid_at IS NOT NULL
                   AND (timezone('Asia/Ho_Chi_Minh', pay.paid_at))::date <= ?::date`).allAsync(tenantId, projectId, asOfStr),
  ]);
  return { project_id: projectId, ...computeEvm({ boq, activities, verifiedEntries, payments }, asOfStr) };
}

// Đóng kỳ do route làm (withAudit + req.user): tính snapshot hiện tại qua
// collectEvm rồi INSERT. Kỳ đã đóng thì collectEvm đã trả snapshot cũ nên
// route không ghi lại — số không đổi dù dữ liệu nguồn đổi sau đó.
