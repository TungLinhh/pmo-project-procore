// Tiến độ thi công: chỉ khối lượng đã VERIFIED mới được tính.
//
// Hàm thuần — không đọc DB, không đọc clock. Nhờ vậy cùng một tập dữ liệu luôn
// ra cùng một con số và bài kiểm gọi trực tiếp được các trường hợp biên:
//
//   weight_i  = contract_qty_i × unit_rate_i        (VALUE)
//   weight_i  = planned duration_i                   (DURATION)
//   earned_i  = min(verified_qty_i / contract_qty_i, 1)
//   progress  = Σ(weight_i × earned_i) / Σ(weight_i) × 100
//
// Không trộn hai loại trọng số trong cùng một rollup. Thiếu cả đơn giá lẫn thời
// lượng thì trả `progress_pct = null` kèm lý do, không chia đều và không lấy 0.

export const WEIGHT_BASES = ['VALUE', 'DURATION'];

const num = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const round2 = (value) => Math.round(value * 100) / 100;

/**
 * @param {Array<{id:number, code:string, contract_qty:number|null,
 *   unit_rate:number|null, duration_days:number|null, verified_qty:number|null}>} items
 */
export function computeProgress(items = []) {
  const rows = Array.isArray(items) ? items : [];
  const missing = [];
  const overruns = [];

  const usable = [];
  for (const item of rows) {
    const contractQty = num(item.contract_qty);
    if (contractQty === null || contractQty <= 0) {
      missing.push({ id: item.id, code: item.code, reason: 'CONTRACT_QTY' });
      continue;
    }
    usable.push({
      id: item.id,
      code: item.code,
      contractQty,
      unitRate: num(item.unit_rate),
      durationDays: num(item.duration_days),
      verifiedQty: Math.max(num(item.verified_qty) ?? 0, 0),
    });
  }

  const totals = {
    boq_items: rows.length,
    counted: 0,
    weight: 0,
    earned_weight: 0,
    verified_qty: 0,
  };

  if (usable.length === 0) {
    return {
      progress_pct: null,
      weight_basis: null,
      unavailable_reason: rows.length ? 'NO_USABLE_BOQ_ITEMS' : 'NO_BOQ_ITEMS',
      totals,
      missing,
      overruns,
    };
  }

  const allValue = usable.every((item) => item.unitRate !== null && item.unitRate > 0);
  const allDuration = usable.every((item) => item.durationDays !== null && item.durationDays > 0);
  let basis = null;
  if (allValue) basis = 'VALUE';
  else if (allDuration) basis = 'DURATION';

  if (!basis) {
    for (const item of usable) {
      const hasValue = item.unitRate !== null && item.unitRate > 0;
      const hasDuration = item.durationDays !== null && item.durationDays > 0;
      missing.push({
        id: item.id,
        code: item.code,
        reason: !hasValue && !hasDuration ? 'NO_WEIGHT' : 'MIXED_WEIGHT',
      });
    }
    return {
      progress_pct: null,
      weight_basis: null,
      unavailable_reason: 'MIXED_OR_MISSING_WEIGHTS',
      totals,
      missing,
      overruns,
    };
  }

  for (const item of usable) {
    const weight = basis === 'VALUE' ? item.contractQty * item.unitRate : item.durationDays;
    const ratio = item.verifiedQty / item.contractQty;
    if (ratio > 1) overruns.push({ id: item.id, code: item.code, earned_pct: round2(ratio * 100) });
    totals.weight += weight;
    totals.earned_weight += weight * Math.min(ratio, 1);
    totals.verified_qty += item.verifiedQty;
    totals.counted += 1;
  }

  return {
    progress_pct: totals.weight > 0 ? round2((totals.earned_weight / totals.weight) * 100) : null,
    weight_basis: basis,
    unavailable_reason: totals.weight > 0 ? null : 'ZERO_WEIGHT',
    totals: {
      ...totals,
      weight: round2(totals.weight),
      earned_weight: round2(totals.earned_weight),
      verified_qty: round2(totals.verified_qty),
    },
    missing,
    overruns,
  };
}
