// daily-status-not-null.mjs — 9999ca: daily_reports.status NOT NULL, backfill và
// dedupe đúng quy trình void.
//
// Trước 9999ca, dòng `status NULL` chiếm ngày: POST cùng ngày trả lại chính nó,
// PATCH 409 và void 422 INVALID_TRANSITION. Bài này dựng lại đúng trạng thái bẩn
// trên scratch DB đã migrate (bỏ NOT NULL, bỏ index, chèn 3 dòng trùng ngày gồm
// một NULL + hai DRAFT, thêm một dòng NULL có dấu hiệu đã huỷ), xoá ledger của
// 9999ca rồi chạy lại `init.js` — đúng đường migration thật, không chép SQL.
//
// Cách dựng: init.js chạy trong `s.run` với env của scratch; nó đặt lại mật khẩu
// app role về mặc định dev, nên sau đó bài khôi phục mật khẩu từ
// APP_DATABASE_URL trước khi bật server.
import assert from 'node:assert/strict';
import { scratch } from './support/scratch.mjs';
import { freePort } from './lib.mjs';

const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok });
  console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? `: ${detail}` : ''}`);
};

const MIGRATION = '9999ca_daily_reports_status_not_null.sql';
const s = await scratch({ port: await freePort(), prefix: 'daily_status' });
const q = async (sql, params = []) => (await s.db.query(sql, params)).rows;
const one = async (sql, params = []) => (await q(sql, params))[0];
const appPwd = decodeURIComponent(new URL(s.env.APP_DATABASE_URL).password);
const restoreAppPassword = () => s.db.query(`ALTER ROLE pmo_app WITH LOGIN PASSWORD '${appPwd.replace(/'/g, "''")}'`);
const runInit = () => s.run(['backend/src/db/init.js']);
const migrationsLine = (out) => (String(out).match(/Migrations:.*/) || [''])[0];

async function api(token, path, opts = {}) {
  const res = await fetch(`${s.base}${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text.slice(0, 300); }
  return { status: res.status, data };
}

try {
  const tenant = await one('SELECT id FROM tenants ORDER BY id LIMIT 1');
  assert.ok(tenant, 'init phải tạo tenant');
  const project = await one(
    'INSERT INTO projects (tenant_id, code, name_vi) VALUES ($1, $2, $3) RETURNING id',
    [tenant.id, `DAILY-NN-${Date.now()}`, 'Dự án kiểm status NOT NULL'],
  );

  // Trạng thái trước 9999ca: cột NULL-được, index đã bị bỏ để chèn được trùng.
  await s.db.query('ALTER TABLE daily_reports ALTER COLUMN status DROP NOT NULL');
  await s.db.query('DROP INDEX IF EXISTS daily_reports_project_date_uq');
  const dateA = '2031-01-15';
  const dateB = '2031-01-16';
  await s.db.query(
    `INSERT INTO daily_reports (project_id, report_date, status)
     VALUES ($1, $2, NULL), ($1, $2, 'DRAFT'), ($1, $2, 'DRAFT')`,
    [project.id, dateA],
  );
  await s.db.query(
    `INSERT INTO daily_reports (project_id, report_date, status, voided_at, void_reason)
     VALUES ($1, $2, NULL, now() - interval '1 day', 'Đã huỷ trước khi backfill')`,
    [project.id, dateB],
  );
  const dirtyCount = await one('SELECT count(*)::int AS n FROM daily_reports WHERE project_id = $1', [project.id]);
  check('dựng được dữ liệu bẩn (3 trùng ngày + 1 NULL đã huỷ)', dirtyCount.n === 4, `rows=${dirtyCount.n}`);

  // Chạy lại đúng migration thật qua init.js.
  await s.db.query('DELETE FROM schema_migrations WHERE filename = $1', [MIGRATION]);
  const firstRun = runInit();
  check(`init áp lại ${MIGRATION}`, firstRun.includes(`Applied ${MIGRATION}`), migrationsLine(firstRun));

  const nullable = await one(
    `SELECT is_nullable FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'daily_reports' AND column_name = 'status'`,
  );
  check('daily_reports.status là NOT NULL', nullable?.is_nullable === 'NO', String(nullable?.is_nullable));
  const nulls = await one('SELECT count(*)::int AS n FROM daily_reports WHERE status IS NULL');
  check('không còn dòng status NULL', nulls.n === 0, `rows=${nulls.n}`);

  const rowsA = await q(
    'SELECT id, status, voided_at, void_reason FROM daily_reports WHERE project_id = $1 AND report_date = $2 ORDER BY id',
    [project.id, dateA],
  );
  const keptId = Math.max(...rowsA.map((r) => Number(r.id)));
  const liveA = rowsA.filter((r) => r.status !== 'CLOSED');
  const closedA = rowsA.filter((r) => r.status === 'CLOSED');
  check('không xoá dòng nào (3 dòng trùng ngày còn đủ)', rowsA.length === 3, `rows=${rowsA.length}`);
  check('giữ đúng một bản sống, là bản mới nhất', liveA.length === 1 && Number(liveA[0].id) === keptId,
    `live=${liveA.map((r) => r.id).join(',')} kept=${keptId}`);
  check('hai bản cũ CLOSED kèm voided_at + void_reason', closedA.length === 2
    && closedA.every((r) => r.voided_at && r.void_reason), closedA.map((r) => `${r.id}:${r.voided_at ? 'at' : 'no-at'}`).join(' '));

  const rowB = await one('SELECT status, voided_at, void_reason FROM daily_reports WHERE project_id = $1 AND report_date = $2', [project.id, dateB]);
  check('dòng NULL có dấu hiệu đóng → CLOSED, giữ nguyên lý do',
    rowB?.status === 'CLOSED' && rowB.voided_at && rowB.void_reason === 'Đã huỷ trước khi backfill',
    JSON.stringify(rowB));

  const idx = await one("SELECT indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'daily_reports_project_date_uq'");
  // Giữ dạng NULL-safe vì ON CONFLICT của ingest/upsert suy ra index bằng chính
  // biểu thức này (dạng `<>` cho 42P10). Sau NOT NULL hai dạng tương đương.
  check('index một phần WHERE status IS DISTINCT FROM CLOSED', /WHERE \(status IS DISTINCT FROM 'CLOSED'::workflow_status\)/.test(idx?.indexdef || ''),
    idx?.indexdef || 'missing');

  // Idempotent: chạy lại 0 applied và dữ liệu không đổi.
  const snap = async () => JSON.stringify(await q(
    'SELECT id, status, voided_at, void_reason FROM daily_reports WHERE project_id = $1 ORDER BY id', [project.id],
  ));
  const before = await snap();
  const secondRun = runInit();
  const after = await snap();
  check('chạy lại: 0 applied', /0 applied/.test(secondRun), migrationsLine(secondRun));
  check('chạy lại: dữ liệu không đổi', before === after, before === after ? 'identical' : 'CHANGED');

  // Idempotent ở mức SQL, không chỉ ledger: xoá ledger rồi chạy lại migration
  // trên dữ liệu đã sạch (UPDATE 0 dòng, không còn bản trùng, cột đã NOT NULL).
  await s.db.query('DELETE FROM schema_migrations WHERE filename = $1', [MIGRATION]);
  const thirdRun = runInit();
  const afterRerun = await snap();
  check('chạy lại SQL lần nữa (xoá ledger): 1 applied nhưng dữ liệu không đổi',
    thirdRun.includes(`Applied ${MIGRATION}`) && afterRerun === before,
    `${migrationsLine(thirdRun)} | ${afterRerun === before ? 'identical' : 'CHANGED'}`);

  // ── API sau migrate: POST / PATCH / void hoạt động trên bản sống ──────────
  await restoreAppPassword();
  await s.start();
  const login = await api(null, '/api/auth/login', {
    method: 'POST', body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  });
  assert.equal(login.status, 200, `login: ${JSON.stringify(login.data)}`);
  const token = login.data.token;

  const post = await api(token, `/api/projects/${project.id}/daily-reports`, {
    method: 'POST', body: JSON.stringify({ report_date: dateA }),
  });
  check('POST cùng ngày trả bản sống (không phải dòng CLOSED)',
    post.status === 200 && Number(post.data.id) === keptId && post.data.status !== 'CLOSED',
    `http=${post.status} id=${post.data?.id} status=${post.data?.status}`);

  const patch = await api(token, `/api/daily-reports/${keptId}`, {
    method: 'PATCH', body: JSON.stringify({ notes: 'sửa được sau migrate' }),
  });
  check('PATCH sửa được bản sống', patch.status === 200 && patch.data.notes === 'sửa được sau migrate',
    `http=${patch.status} notes=${patch.data?.notes}`);

  const voided = await api(token, `/api/daily-reports/${keptId}/void`, {
    method: 'POST', body: JSON.stringify({ reason: 'Huỷ sau migrate' }),
  });
  check('void thành công', voided.status === 200 && voided.data.status === 'CLOSED'
    && voided.data.voided_at && voided.data.void_reason === 'Huỷ sau migrate',
    `http=${voided.status} status=${voided.data?.status} reason=${voided.data?.void_reason}`);

  const reopened = await api(token, `/api/projects/${project.id}/daily-reports`, {
    method: 'POST', body: JSON.stringify({ report_date: dateA }),
  });
  check('sau void, POST mở được báo cáo mới cho cùng ngày',
    reopened.status === 200 && Number(reopened.data.id) !== keptId && reopened.data.status === 'DRAFT',
    `http=${reopened.status} id=${reopened.data?.id} status=${reopened.data?.status}`);

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n=== Daily status NOT NULL: ${checks.length - failed.length}/${checks.length} PASS ===\n`);
  if (failed.length) {
    console.log('FAILED:', failed.map((f) => f.name));
    process.exitCode = 1;
  }
} finally {
  await s.close();
}
