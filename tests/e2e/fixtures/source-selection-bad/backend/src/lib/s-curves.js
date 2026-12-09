// Fixture CỐ Ý SAI: reader tự gọi tên bảng nguồn thay vì adapter.
export function badSql(db, projectId) {
  return db.prepare('SELECT * FROM submittals WHERE project_id = ?').allAsync(projectId);
}
