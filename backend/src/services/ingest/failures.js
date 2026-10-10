// Structured row-level ingest failures (schema-agnostic).
//
// PCR reality: the real report format hasn't arrived yet, so column mappings
// will churn. What must NOT churn is the failure contract: every dropped row
// comes back as { sheet, row, field, message, ref } (+ legacy `error` alias),
// so a future PCR mismatch shows up as an itemized list instead of a bare
// ok/error count ("PARTIAL" with no explanation).
//
//   - sheet: source sheet/tab name (or null)
//   - row: 1-based index within that sheet's row array (or null)
//   - field: offending column when inferable from the DB error, else null
//   - message: raw error text (always present)
//   - ref: human identifier from the row (code/name) when available
//   - keep: extra legacy keys (name/code/ordinal/…) so old readers keep working
//
// Counts ({ ok, errors }) are unchanged — callers (wizard commit, upload
// route) keep reading result.ok / result.errors exactly as before.
//
// Duplicate business keys inside ONE file are NOT errors: the row still lands
// (last-wins, so re-uploading a fixed file repairs the data), but the fact is
// recorded loudly instead of silently overwriting. Solo-owner decision
// 2026-10-11 (DATA_DECISIONS_REQUIRED mục 1, phương án B′): every parser that
// upserts by key must call trackDuplicate() with the same key components it
// upserts on. Surfaced as report.duplicate_rows (count) + report.warnings[]
// (same shape as failure entries, plus `kind: 'duplicate-key'`). Warnings never
// change the upload status — statusFromCounts only reads ok/errors.

export function trackDuplicate(report, key, { sheet = null, row = null, ref = null } = {}) {
  report._dupSeen = report._dupSeen || new Set();
  const k = String(key);
  if (report._dupSeen.has(k)) {
    report.duplicate_rows = (report.duplicate_rows || 0) + 1;
    report.warnings = report.warnings || [];
    report.warnings.push({
      kind: 'duplicate-key',
      sheet,
      row,
      field: null,
      message: `Dòng lặp khoá nghiệp vụ trong file (giữ dòng sau, đã ghi đè): ${k}`,
      ref,
    });
    return true;
  }
  report._dupSeen.add(k);
  return false;
}

export function fieldFromDbError(message) {
  const m = String(message || '');
  let hit = m.match(/null value in column "([^"]+)"/);
  if (hit) return hit[1];
  hit = m.match(/Key \(([^)]+)\)=\(/);
  if (hit) return hit[1];
  hit = m.match(/column "([^"]+)" (?:does not exist|of relation)/);
  if (hit) return hit[1];
  return null;
}

export function recordFailure(report, { sheet = null, row = null, field = null, message, ref = null, keep = {} } = {}) {
  report.errors = (report.errors || 0) + 1;
  const entry = {
    sheet,
    row,
    field: field ?? fieldFromDbError(message),
    message: String(message || 'unknown error'),
    ref,
    ...keep,
  };
  // backward-compat: older readers look for `error`
  entry.error = entry.message;
  report.items = report.items || [];
  report.items.push(entry);
  return entry;
}
