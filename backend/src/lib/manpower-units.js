// Units are explicit; missing calendars and legacy semantics never become guessed zeroes.
export function reconcilePlan(row) {
  const quantity = row.planned_headcount == null ? NaN : Number(row.planned_headcount);
  if (!Number.isFinite(quantity) || quantity < 0 || !['labor','equipment'].includes(row.kind)) return { status:'unconvertible', reason:'Invalid quantity or kind' };
  if (quantity === 0) return { status:'unambiguous', reason:'Zero is invariant under supported unit conversions', days:0, average:0 };
  const validUnits = row.kind === 'labor' ? ['average_daily_workforce','worker_days'] : ['average_daily_equipment','equipment_days'];
  if (!row.planned_unit) return { status:'ambiguous', reason:'Legacy planned_headcount has no declared unit or working-day calendar' };
  if (!validUnits.includes(row.planned_unit)) return { status:'unconvertible', reason:'Unit does not match labor/equipment kind' };
  const days = Number(row.working_days);
  if (!(days > 0 && days <= 7)) return { status:'ambiguous', reason:'Working days not supplied' };
  const averageUnit = row.planned_unit.startsWith('average_daily_');
  return { status:'unambiguous', reason:'Explicit unit and working days', days:averageUnit ? quantity*days : quantity, average:averageUnit ? quantity : quantity/days, working_days:days };
}

export function reconcileActuals(rows) {
  const occurrences = new Map();
  const key = r => `${r.project_id}|${r.report_date}|${r.kind}|${r.role_name_vi || r.role_code || ''}`;
  for (const r of rows) occurrences.set(key(r),(occurrences.get(key(r)) || 0)+1);
  return rows.map(row => {
    const quantity = row.headcount == null ? NaN : Number(row.headcount);
    if (!row.report_date || !Number.isFinite(quantity) || quantity < 0 || !['labor','equipment'].includes(row.kind)) return { ...row, reconciliation:{status:'unconvertible',reason:'Missing report date or invalid quantity/kind'} };
    if (!row.role_name_vi && !row.role_code) return { ...row, reconciliation:{status:'ambiguous',reason:'Missing trade/equipment identifier'} };
    if (occurrences.get(key(row)) > 1) return { ...row, reconciliation:{status:'ambiguous',reason:'Multiple entries for same project/date/trade/kind; distinct crews not established'} };
    return { ...row, reconciliation:{status:'unambiguous',reason:'Daily report attendance; one observed day',days:quantity} };
  });
}

export function reconciliationReport(plans, actuals) {
  const records = [...plans.map(r=>({source_table:'manpower_plans',source_id:r.id,project_id:r.project_id,kind:r.kind,original_quantity:r.planned_headcount,...reconcilePlan(r)})),
    ...reconcileActuals(actuals).map(r=>({source_table:'daily_manpower',source_id:r.id,project_id:r.project_id,kind:r.kind,original_quantity:r.headcount,...r.reconciliation}))];
  const counts = {unambiguous:0,ambiguous:0,unconvertible:0};
  for (const r of records) counts[r.status]++;
  return { counts, total:records.length, records };
}
