import '../tools/require-test-target.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { api, loginAs, auth, ok, summary } from './lib.mjs';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';

// BACKLOG B1: nghiệm thu FAILED tự sinh đúng một NCR OPEN, cùng transaction,
// idempotent, và mất mã FAILED_INSPECTION_NO_NCR ở summary.
// Chạy dưới harness: node scripts/with-test-db.mjs --task T94 -- node tests/e2e/quality-auto-ncr.mjs
const tag = `QANCR-${Date.now()}`;
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });

const apiAs = async (token, path, opts = {}) => {
  const r = await api(path, {
    ...opts,
    headers: { ...auth(token), ...(opts.headers || {}) },
  });
  return r;
};
const patch = (token, id, body) => apiAs(token, `/api/qa-inspections/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
const ncrCount = async (inspectionId) => Number((await db.query(
  'SELECT count(*)::int AS n FROM ncrs WHERE inspection_id = $1', [inspectionId],
)).rows[0].n);

// Dọn cả khi bài chết giữa chừng (process.exit không chạy finally). Thứ tự con
// trước cha: ncr_actions → ncrs → checklist → nghiệm thu → thành viên → dự án.
const projectIds = `(SELECT id FROM projects WHERE code LIKE '${tag}%')`;
const cleanupRules = [
  ['ncr_actions', `ncr_id IN (SELECT id FROM ncrs WHERE project_id IN ${projectIds})`],
  ['ncrs', `project_id IN ${projectIds}`],
  ['qa_inspection_items', `inspection_id IN (SELECT id FROM qa_inspections WHERE project_id IN ${projectIds})`],
  ['qa_inspections', `project_id IN ${projectIds}`],
  ['project_members', `project_id IN ${projectIds}`],
  ['projects', `code LIKE '${tag}%'`],
];
cleanupRowsOnExit(cleanupRules, { label: 'quality-auto-ncr' });

try {
  const admin = await loginAs('admin@hbg.com');
  const site = await loginAs('site@hbg.com');
  const siteUser = (await db.query("SELECT id FROM users WHERE email='site@hbg.com'")).rows[0];

  const project = await apiAs(admin, '/api/projects', {
    method: 'POST', body: JSON.stringify({ code: `${tag}-MAIN`, name_vi: 'Dự án tự sinh NCR' }),
  });
  assert.equal(project.status, 201, JSON.stringify(project.data));
  const pid = project.data.id;
  const member = await apiAs(admin, `/api/projects/${pid}/members`, {
    method: 'POST', body: JSON.stringify({ user_id: siteUser.id }),
  });
  assert.ok([200, 201].includes(member.status), `add site member: ${member.status}`);

  const other = await apiAs(admin, '/api/projects', {
    method: 'POST', body: JSON.stringify({ code: `${tag}-OTHER`, name_vi: 'Dự án không chia sẻ' }),
  });
  assert.equal(other.status, 201, JSON.stringify(other.data));
  const otherPid = other.data.id;

  // ── OPEN → FAILED sinh NCR ─────────────────────────────────────────────
  const insCode = `INS-${tag}`;
  const inspection = await apiAs(site, `/api/projects/${pid}/qa-inspections`, {
    method: 'POST', body: JSON.stringify({ code: insCode, title_vi: 'Nghiệm thu cốt thép tầng hầm' }),
  });
  ok(inspection.status === 201 && inspection.data.status === 'OPEN', `tạo nghiệm thu OPEN (${inspection.status})`);
  const inspectionId = inspection.data.id;

  const failed = await patch(site, inspectionId, { status: 'FAILED' });
  ok(failed.status === 200 && failed.data.status === 'FAILED', `OPEN → FAILED trả 200 (${failed.status})`);
  ok(failed.data.auto_ncr?.created === true, `auto_ncr.created === true (${JSON.stringify(failed.data.auto_ncr)})`);
  ok(String(failed.data.auto_ncr?.code || '').startsWith(`NCR-${insCode}-`),
    `mã NCR theo mẫu NCR-<mã nghiệm thu>-<số> (${failed.data.auto_ncr?.code})`);
  const autoNcrId = failed.data.auto_ncr?.id;

  const ncr = await apiAs(site, `/api/ncrs/${autoNcrId}`);
  ok(ncr.status === 200 && ncr.data.status === 'OPEN', `NCR sinh ra ở trạng thái OPEN (${ncr.status} ${ncr.data.status})`);
  ok(ncr.data.inspection_id === inspectionId, `NCR gắn đúng inspection_id (${ncr.data.inspection_id})`);
  ok(String(ncr.data.title_vi || '').includes(insCode), `tiêu đề NCR chứa mã nghiệm thu (${ncr.data.title_vi})`);

  const audit = Number((await db.query(
    "SELECT count(*)::int AS n FROM audit_log WHERE resource_type = 'ncr' AND resource_id = $1", [autoNcrId],
  )).rows[0].n);
  ok(audit >= 1, `NCR tự sinh có audit_log cùng transaction (audit_rows=${audit})`);

  // ── Idempotent ─────────────────────────────────────────────────────────
  const again = await patch(site, inspectionId, { status: 'FAILED' });
  ok(again.status === 422, `FAILED → FAILED vẫn 422, luật chuyển trạng thái cũ không đổi (${again.status})`);

  await patch(site, inspectionId, { status: 'OPEN' });
  const failedAgain = await patch(site, inspectionId, { status: 'FAILED' });
  ok(failedAgain.status === 200 && failedAgain.data.auto_ncr?.created === false,
    `mở lại rồi FAILED lần nữa: created === false (${JSON.stringify(failedAgain.data.auto_ncr)})`);
  ok((await ncrCount(inspectionId)) === 1, `mở lại rồi FAILED lần nữa: vẫn đúng 1 NCR (${await ncrCount(inspectionId)})`);

  // ── Summary không còn FAILED_INSPECTION_NO_NCR ────────────────────────
  const summaryRes = await apiAs(site, `/api/projects/${pid}/quality/summary`);
  const dqCodes = (summaryRes.data.data_quality || []).map((row) => row.code);
  ok(summaryRes.status === 200, `summary 200 (${summaryRes.status})`);
  ok(!dqCodes.includes('FAILED_INSPECTION_NO_NCR'), `summary không còn FAILED_INSPECTION_NO_NCR (${JSON.stringify(dqCodes)})`);

  // ── NCR CLOSED rồi FAILED lại: không tạo mới ──────────────────────────
  await db.query("UPDATE ncrs SET status = 'CLOSED', closed_at = now() WHERE id = $1", [autoNcrId]);
  await patch(site, inspectionId, { status: 'OPEN' });
  const afterClosed = await patch(site, inspectionId, { status: 'FAILED' });
  ok(afterClosed.status === 200 && afterClosed.data.auto_ncr?.created === false,
    `NCR CLOSED rồi FAILED lại: created === false (${JSON.stringify(afterClosed.data.auto_ncr)})`);
  ok(afterClosed.data.auto_ncr?.id === autoNcrId, `NCR CLOSED rồi FAILED lại: id không đổi (${afterClosed.data.auto_ncr?.id})`);
  ok((await ncrCount(inspectionId)) === 1, `NCR CLOSED rồi FAILED lại: vẫn đúng 1 NCR (${await ncrCount(inspectionId)})`);

  // ── PASSED không sinh NCR ─────────────────────────────────────────────
  const passedIns = await apiAs(site, `/api/projects/${pid}/qa-inspections`, {
    method: 'POST', body: JSON.stringify({ code: `INS-P-${tag}`, title_vi: 'Nghiệm thu đạt' }),
  });
  const passed = await patch(site, passedIns.data.id, { status: 'PASSED' });
  ok(passed.status === 200 && passed.data.auto_ncr === undefined, `PASSED không có auto_ncr (${JSON.stringify(passed.data.auto_ncr)})`);
  ok((await ncrCount(passedIns.data.id)) === 0, `PASSED không tạo NCR (${await ncrCount(passedIns.data.id)})`);

  // ── Không có quyền dự án → 404, không tạo NCR ─────────────────────────
  const foreignIns = await apiAs(admin, `/api/projects/${otherPid}/qa-inspections`, {
    method: 'POST', body: JSON.stringify({ code: `INS-X-${tag}`, title_vi: 'Nghiệm thu dự án khác' }),
  });
  const forbidden = await patch(site, foreignIns.data.id, { status: 'FAILED' });
  ok(forbidden.status === 404, `site sửa nghiệm thu dự án khác → 404 (${forbidden.status} ${JSON.stringify(forbidden.data)})`);
  ok((await ncrCount(foreignIns.data.id)) === 0, `không tạo NCR khi bị từ chối (${await ncrCount(foreignIns.data.id)})`);

  // ── Insert NCR lỗi ⇒ đổi trạng thái nghiệm thu rollback ────────────────
  const rollbackIns = await apiAs(site, `/api/projects/${pid}/qa-inspections`, {
    method: 'POST', body: JSON.stringify({ code: `INS-RB-${tag}`, title_vi: 'Nghiệm thu kiểm rollback' }),
  });
  const rbId = rollbackIns.data.id;
  const fnName = `boom_ncr_${Date.now()}`;
  await db.query(`CREATE FUNCTION ${fnName}() RETURNS trigger AS $$
    BEGIN IF NEW.inspection_id = ${Number(rbId)} THEN RAISE EXCEPTION 'boom auto ncr'; END IF; RETURN NEW; END;
  $$ LANGUAGE plpgsql`);
  await db.query(`CREATE TRIGGER ${fnName} BEFORE INSERT ON ncrs FOR EACH ROW EXECUTE FUNCTION ${fnName}()`);
  try {
    const boom = await patch(site, rbId, { status: 'FAILED' });
    ok(boom.status >= 500, `insert NCR lỗi → PATCH trả 5xx (${boom.status})`);
    const afterBoom = (await db.query('SELECT status FROM qa_inspections WHERE id = $1', [rbId])).rows[0];
    ok(afterBoom.status === 'OPEN', `insert NCR lỗi → trạng thái nghiệm thu rollback về OPEN (${afterBoom.status})`);
    ok((await ncrCount(rbId)) === 0, `insert NCR lỗi → không còn NCR (${await ncrCount(rbId)})`);
  } finally {
    await db.query(`DROP TRIGGER IF EXISTS ${fnName} ON ncrs`);
    await db.query(`DROP FUNCTION IF EXISTS ${fnName}()`);
  }

  // ── VOID NCR ⇒ cảnh báo nghiệm thu FAILED thiếu NCR quay lại ───────────
  // NCR đã huỷ không "che" được nghiệm thu hỏng: NOT EXISTS phải lọc VOID.
  const voidIns = await apiAs(site, `/api/projects/${pid}/qa-inspections`, {
    method: 'POST', body: JSON.stringify({ code: `INS-VOID-${tag}`, title_vi: 'Nghiệm thu hỏng rồi huỷ NCR' }),
  });
  const voidFailed = await patch(site, voidIns.data.id, { status: 'FAILED' });
  const voidNcrId = voidFailed.data.auto_ncr?.id;
  ok(!!voidNcrId, `nghiệm thu hỏng tự sinh NCR để huỷ (${JSON.stringify(voidFailed.data.auto_ncr)})`);
  const groupHasInspection = (res, inspectionId) => (res.data?.actions?.groups || [])
    .find((g) => g.key === 'failed_inspection_no_ncr')
    ?.items?.some((i) => i.id === inspectionId) ?? false;
  const beforeVoid = await apiAs(admin, `/api/projects/${pid}/data-quality?limit=50`);
  ok(beforeVoid.status === 200 && !groupHasInspection(beforeVoid, voidIns.data.id),
    `NCR còn sống: chưa cảnh báo nghiệm thu thiếu NCR (${beforeVoid.status})`);
  const voided = await apiAs(site, `/api/ncrs/${voidNcrId}/transition`, {
    method: 'POST', body: JSON.stringify({ to: 'VOID', reason: 'Lập trùng' }),
  });
  ok(voided.status === 200 && voided.data.status === 'VOID', `huỷ NCR (${voided.status} ${voided.data?.status})`);
  const afterVoid = await apiAs(admin, `/api/projects/${pid}/data-quality?limit=50`);
  ok(groupHasInspection(afterVoid, voidIns.data.id),
    `NCR đã huỷ: cảnh báo nghiệm thu thiếu NCR quay lại (nhóm=${JSON.stringify((afterVoid.data?.actions?.groups || []).map((g) => g.key))})`);
  const summaryAfterVoid = await apiAs(admin, `/api/projects/${pid}/quality/summary`);
  ok((summaryAfterVoid.data?.data_quality || []).some((row) => row.code === 'FAILED_INSPECTION_NO_NCR'),
    `summary báo lại FAILED_INSPECTION_NO_NCR (${JSON.stringify(summaryAfterVoid.data?.data_quality)})`);

  // ── Migration chặn nhân đôi: báo rõ, không tự xoá ────────────────────
  // Chạy đúng file migration thật sau khi gỡ index và tạo bản ghi trùng.
  await db.query('DROP INDEX IF EXISTS ncrs_inspection_auto_uq');
  await db.query(
    `INSERT INTO ncrs (tenant_id, project_id, inspection_id, code, title_vi, created_by)
     SELECT tenant_id, project_id, inspection_id, code || '-DUP', title_vi, created_by
       FROM ncrs WHERE id = $1`, [autoNcrId],
  );
  let migrationError = null;
  try {
    await db.query(readFileSync('backend/drizzle/9999bs_ncr_from_inspection.sql', 'utf8'));
  } catch (e) { migrationError = e; }
  ok(!!migrationError && /ncrs_inspection_auto_uq/.test(migrationError.message)
    && migrationError.message.includes(String(inspectionId)),
  `migration báo rõ inspection trùng thay vì tự xoá (${migrationError?.message})`);
  ok((await ncrCount(inspectionId)) === 2, `migration lỗi không tự xoá NCR (còn ${await ncrCount(inspectionId)})`);

  // Đếm TOÀN CỤC sau khi dọn: chạy lại đúng câu SQL cleanupRowsOnExit đã đăng ký
  // để chứng minh nó dọn sạch (bản ở exit chạy lại lần nữa, idempotent).
  await db.query(cleanupRules.map(([table, where]) => `DELETE FROM ${table} WHERE ${where};`).join(' '));
  const left = Number((await db.query(
    `SELECT (SELECT count(*) FROM ncrs WHERE project_id IN ${projectIds})
          + (SELECT count(*) FROM qa_inspections WHERE project_id IN ${projectIds})
          + (SELECT count(*) FROM projects WHERE code LIKE '${tag}%') AS n`,
  )).rows[0].n);
  ok(left === 0, `sau khi dọn: 0 NCR, 0 nghiệm thu, 0 dự án còn lại (còn ${left})`);
} finally {
  await db.end();
}

summary();
