// Fixture CỐ Ý SAI cho scripts/check-source-selection.mjs: dùng cờ mức dự án.
export function pick(detected, db) {
  if (detected.progress) return db.prepare('SELECT * FROM construction_schedule_items');
  return [];
}
