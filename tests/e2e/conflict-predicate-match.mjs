// conflict-predicate-match.mjs — ON CONFLICT phải lặp lại ĐÚNG predicate của
// unique index một phần daily_reports_project_date_uq (9999bx):
//   WHERE status IS DISTINCT FROM 'CLOSED'
//
// `status <> 'CLOSED'` trông tương đương (sau 9999ca status NOT NULL) nhưng
// Postgres suy index theo biểu thức, không theo logic ⇒ 42P10 "there is no
// unique or exclusion constraint matching the ON CONFLICT specification".
// Bài này chứng minh cả ba chiều trên scratch DB đã migrate thật:
//   (a) predicate đúng: chạy 2 lần cùng khoá ⇒ 1 dòng, không lỗi;
//   (b) predicate cũ: Postgres từ chối, mã thật 42P10;
//   (c) index một phần đúng nghĩa: dòng CLOSED không chiếm ngày.
import assert from 'node:assert/strict';
import { scratch } from './support/scratch.mjs';
import { freePort } from './lib.mjs';

const s = await scratch({ port: await freePort(), prefix: 'conflict_predicate' });
const INSERT = `INSERT INTO daily_reports (project_id, report_date, status, notes)
   VALUES ($1, $2, $3, $4)
   ON CONFLICT (project_id, report_date) WHERE status IS DISTINCT FROM 'CLOSED'
   DO NOTHING`;
const INSERT_OLD = `INSERT INTO daily_reports (project_id, report_date, status, notes)
   VALUES ($1, $2, $3, $4)
   ON CONFLICT (project_id, report_date) WHERE status <> 'CLOSED'
   DO NOTHING`;

try {
  const project = (await s.db.query(
    "INSERT INTO projects (tenant_id, code, name_vi) VALUES (1, $1, 'Synthetic conflict predicate') RETURNING id",
    [`CONFLICT-PRED-${Date.now()}`],
  )).rows[0];

  // (a) Predicate đúng: hai lần cùng khoá chỉ còn một dòng.
  const dateA = '2032-02-01';
  await s.db.query(INSERT, [project.id, dateA, 'DRAFT', 'first']);
  await s.db.query(INSERT, [project.id, dateA, 'DRAFT', 'second']);
  const rowsA = (await s.db.query(
    'SELECT status, notes FROM daily_reports WHERE project_id = $1 AND report_date = $2', [project.id, dateA],
  )).rows;
  assert.equal(rowsA.length, 1, `(a) hai lần ON CONFLICT cùng khoá phải còn 1 dòng, got ${rowsA.length}`);
  assert.equal(rowsA[0].notes, 'first', '(a) DO NOTHING không được ghi đè dòng đầu');
  console.log(`✅ (a) predicate đúng chạy 2 lần ⇒ ${rowsA.length} dòng, không lỗi`);

  // (b) Predicate cũ: Postgres từ chối bằng 42P10.
  let code = null;
  let message = '';
  try {
    await s.db.query(INSERT_OLD, [project.id, '2032-02-02', 'DRAFT', 'old predicate']);
  } catch (e) {
    code = e.code;
    message = e.message;
  }
  assert.equal(code, '42P10', `(b) predicate cũ phải bị Postgres từ chối bằng 42P10, got ${code || 'no error'}: ${message}`);
  console.log(`✅ (b) predicate cũ bị từ chối: ${code} ${message}`);

  // (c) Dòng CLOSED nằm ngoài index nên không chặn báo cáo mới cùng ngày.
  const dateC = '2032-02-03';
  await s.db.query(
    "INSERT INTO daily_reports (project_id, report_date, status, notes) VALUES ($1, $2, 'CLOSED', 'closed')",
    [project.id, dateC],
  );
  await s.db.query(INSERT, [project.id, dateC, 'DRAFT', 'new draft']);
  const rowsC = (await s.db.query(
    'SELECT status FROM daily_reports WHERE project_id = $1 AND report_date = $2 ORDER BY id', [project.id, dateC],
  )).rows;
  assert.equal(rowsC.length, 2, `(c) CLOSED không chiếm ngày: phải có 2 dòng, got ${rowsC.length}`);
  assert.deepEqual(rowsC.map((r) => r.status), ['CLOSED', 'DRAFT']);
  console.log(`✅ (c) CLOSED + DRAFT cùng ngày ⇒ ${rowsC.length} dòng (${rowsC.map((r) => r.status).join(', ')})`);

  console.log('\nconflict-predicate-match: PASS\n');
} finally {
  await s.close();
}
