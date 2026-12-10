import '../tools/require-test-target.mjs';
// Biên vào của id nằm trong BODY và id lồng trên path, cộng đua mã NCR tự sinh.
//
//   node scripts/with-test-db.mjs --task T72 -- node tests/e2e/issue-sync-boundary.mjs
//
// Báo cáo vòng 3 (5.4 / 7.8): `issues.js` chỉ kiểm id trên path; body `'abc'`
// xuống SQL thành 500, body `0` lọt qua FK. `sync.js`, `decision-sets.js`,
// `data-readiness.js` nhận id lồng bằng `Number(...)` ⇒ NaN ⇒ 500. `qa.js` đua
// mã NCR tự sinh với NCR thủ công ⇒ 500 và nghiệm thu kẹt OPEN.
import pg from 'pg';
import { api, loginAs, auth, ok, summary, psql } from './lib.mjs';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';
import { autoNcrCode } from '../../backend/src/lib/quality.js';

const TAG = `ISB-${Date.now()}`;
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });

cleanupRowsOnExit([
  ['ncr_actions', `ncr_id IN (SELECT id FROM ncrs WHERE code LIKE '%${TAG}%')`],
  ['ncrs', `code LIKE '%${TAG}%'`],
  ['qa_inspections', `code LIKE '${TAG}%'`],
  ['issues', `title LIKE '${TAG}%'`],
  ['offline_sync_queue', `client_id LIKE '${TAG}%'`],
  ['audit_log', `note LIKE '%${TAG}%' OR context->>'client_id' LIKE '${TAG}%'`],
], { label: 'issue-sync-boundary' });

const token = await loginAs('admin@hbg.com');
if (!token) { console.log('FAIL — không đăng nhập được admin'); process.exit(1); }
const H = auth(token);
const pid = Number(psql('SELECT id FROM projects ORDER BY id LIMIT 1'));
const adminId = Number(psql("SELECT id FROM users WHERE email='admin@hbg.com' ORDER BY id LIMIT 1"));
const tenantId = Number(psql('SELECT tenant_id FROM users WHERE id = ' + adminId));
ok(Number.isInteger(pid) && pid > 0, `có dự án fixture (#${pid})`);

const json = (method, path, body, extraHeaders = {}) => api(path, {
  method, headers: { ...H, ...extraHeaders }, body: body === undefined ? undefined : JSON.stringify(body),
});
const issueCount = async () => Number(psql(`SELECT count(*) FROM issues WHERE title LIKE '${TAG}%'`));

// ── issues: body id không phải số / 0 / âm ⇒ 4xx + code, không tạo dòng ────
for (const [field, value] of [
  ['project_id', 'abc'], ['project_id', 0], ['project_id', -1],
  ['zone_id', 'abc'], ['zone_id', 0],
  ['source_id', 'abc'], ['source_id', 0], ['source_id', -1],
]) {
  const before = await issueCount();
  const r = await json('POST', '/api/issues', { project_id: pid, title: `${TAG} ${field}=${value}`, [field]: value });
  const after = await issueCount();
  ok(r.status >= 400 && r.status < 500 && !!r.data?.code && after === before,
    `${field}=${JSON.stringify(value)} → 4xx + code, không tạo issue (${r.status} ${JSON.stringify(r.data)} rows ${before}→${after})`);
}

// ── issues: audit cũ resource_id=0 KHÔNG bị gán sang issue mới ────────────
const oldAuditId = Number(psql(
  `INSERT INTO audit_log (tenant_id, user_id, user_name, action, resource_type, resource_id, context, note)
   VALUES (${tenantId}, ${adminId}, 'boundary', 'CREATE', 'issue', 0,
           '{"project_id":"${pid}"}', '${TAG} audit cũ resource_id=0')
   RETURNING id`));
ok(Number.isInteger(oldAuditId) && oldAuditId > 0, `tạo audit cũ resource_id=0 (#${oldAuditId})`);
const created = await json('POST', '/api/issues', { project_id: pid, title: `${TAG} issue mới` });
ok(created.status === 200 && created.data?.id > 0, `tạo issue hợp lệ (${created.status} #${created.data?.id})`);
const oldAudit = (await db.query('SELECT resource_id, tenant_id FROM audit_log WHERE id = $1', [oldAuditId])).rows[0];
ok(Number(oldAudit?.resource_id) === 0 && Number(oldAudit?.tenant_id) === tenantId,
  `audit cũ vẫn resource_id=0 và đúng tenant (got ${JSON.stringify(oldAudit)})`);
const newAudit = (await db.query(
  "SELECT resource_id FROM audit_log WHERE resource_type = 'issue' AND resource_id = $1", [created.data?.id],
)).rows;
ok(newAudit.length >= 1, `audit của issue mới trỏ đúng id (${created.data?.id}, thấy ${newAudit.length} dòng)`);

// ── sync: id lồng trong body ──────────────────────────────────────────────
const resolveBad = await json('POST', '/api/sync/resolve', { queue_id: 'abc', winner: 'SERVER' });
ok(resolveBad.status >= 400 && resolveBad.status < 500 && !!resolveBad.data?.code,
  `sync/resolve queue_id='abc' → 4xx + code (${resolveBad.status} ${JSON.stringify(resolveBad.data)})`);
const resolveZero = await json('POST', '/api/sync/resolve', { queue_id: 0, winner: 'SERVER' });
ok(resolveZero.status >= 400 && resolveZero.status < 500,
  `sync/resolve queue_id=0 → 4xx (${resolveZero.status} ${JSON.stringify(resolveZero.data)})`);
const enqueueBad = await json('POST', '/api/sync/enqueue', {
  client_id: `${TAG}-sync`, resource_type: 'construction_schedule_item', server_record_id: -1, resource_json: { progress_pct: 0.5 },
});
ok(enqueueBad.status >= 400 && enqueueBad.status < 500,
  `sync/enqueue server_record_id=-1 → 4xx (${enqueueBad.status} ${JSON.stringify(enqueueBad.data)})`);

// ── decision-sets: id lồng trên path + body rỗng có Idempotency-Key ───────
const dsPath = await json('GET', `/api/projects/${pid}/decision-sets/abc`);
ok(dsPath.status >= 400 && dsPath.status < 500,
  `decision-sets GET /abc → 4xx (${dsPath.status} ${JSON.stringify(dsPath.data)})`);
const dsEmpty = await json('POST', `/api/projects/${pid}/decision-sets`, undefined, { 'Idempotency-Key': `${TAG}-ds` });
ok(dsEmpty.status >= 400 && dsEmpty.status < 500,
  `decision-sets POST body rỗng + Idempotency-Key → 4xx (${dsEmpty.status} ${JSON.stringify(dsEmpty.data)})`);
const dsApprove = await json('POST', `/api/projects/${pid}/decision-sets/abc/approve`, {});
ok(dsApprove.status >= 400 && dsApprove.status < 500,
  `decision-sets approve /abc → 4xx (${dsApprove.status} ${JSON.stringify(dsApprove.data)})`);

// ── data-readiness: id lồng + body rỗng có Idempotency-Key ────────────────
const drRows = await json('GET', `/api/projects/${pid}/data-readiness/abc/rows`);
ok(drRows.status >= 400 && drRows.status < 500,
  `data-readiness GET /abc/rows → 4xx (${drRows.status} ${JSON.stringify(drRows.data)})`);
const drEmpty = await json('POST', `/api/projects/${pid}/data-readiness`, undefined, { 'Idempotency-Key': `${TAG}-dr` });
ok(drEmpty.status >= 400 && drEmpty.status < 500,
  `data-readiness POST body rỗng + Idempotency-Key → 4xx (${drEmpty.status} ${JSON.stringify(drEmpty.data)})`);
const drDecide = await json('POST', `/api/projects/${pid}/data-readiness/abc/approve`, {});
ok(drDecide.status >= 400 && drDecide.status < 500,
  `data-readiness approve /abc → 4xx (${drDecide.status} ${JSON.stringify(drDecide.data)})`);

// ── QA: đua mã NCR tự sinh với NCR thủ công ───────────────────────────────
const insCode = `${TAG}-INS`;
const ins = await json('POST', `/api/projects/${pid}/qa-inspections`, { code: insCode, title_vi: 'Nghiệm thu đua mã NCR' });
ok(ins.status === 201 && ins.data?.status === 'OPEN', `tạo nghiệm thu OPEN (${ins.status})`);
const insId = ins.data?.id;
const patchIns = (status) => json('PATCH', `/api/qa-inspections/${insId}`, { status });

const takenCodes = (await db.query('SELECT code FROM ncrs WHERE project_id = $1', [pid])).rows.map((r) => r.code);
const heldCode = autoNcrCode(insCode, takenCodes);

// Giữ unique (project_id, code) bằng một dòng CHƯA commit, rồi mới bắn PATCH:
// PATCH đọc mã đã có (không thấy dòng chưa commit) nên chọn đúng heldCode và
// chờ ở unique index. Commit để nó nhận 23505 thật, không phải kịch bản dựng tay.
const holder = await db.connect();
let patchResult;
try {
  await holder.query('BEGIN');
  await holder.query(
    `INSERT INTO ncrs (tenant_id, project_id, code, title_vi, created_by)
     VALUES ($1, $2, $3, $4, $5)`,
    [tenantId, pid, heldCode, `${TAG} giữ mã`, adminId],
  );
  const patchPromise = patchIns('FAILED');
  let blocked = false;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const waiting = Number((await db.query(
      `SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%INSERT INTO ncrs%'`,
    )).rows[0].n);
    if (waiting > 0) { blocked = true; break; }
    await new Promise((r) => setTimeout(r, 100));
  }
  ok(blocked, `PATCH thật sự chờ ở unique index mã NCR (giữ ${heldCode})`);
  await holder.query('COMMIT');
  patchResult = await patchPromise;
} finally {
  try { await holder.query('ROLLBACK'); } catch {}
  holder.release();
}

ok(patchResult.status === 200 || patchResult.status === 409,
  `đua không trả 5xx (${patchResult.status} ${JSON.stringify(patchResult.data?.error || patchResult.data?.auto_ncr)})`);
const insRow = (await db.query('SELECT status FROM qa_inspections WHERE id = $1', [insId])).rows[0];
const liveNcr = Number((await db.query(
  "SELECT count(*)::int n FROM ncrs WHERE inspection_id = $1 AND status <> 'VOID'", [insId],
)).rows[0].n);
if (patchResult.status === 200) {
  ok(insRow?.status === 'FAILED', `NCR được tạo ⇒ nghiệm thu KHÔNG còn OPEN (${insRow?.status})`);
  ok(patchResult.data?.auto_ncr?.created === true && patchResult.data?.auto_ncr?.code !== heldCode,
    `NCR tự sinh chọn mã kế tiếp sau 23505 (${patchResult.data?.auto_ncr?.code} ≠ ${heldCode})`);
  ok(liveNcr === 1, `đúng một NCR còn sống gắn nghiệm thu (${liveNcr})`);
} else {
  ok(!!patchResult.data?.code, `409 có code (${patchResult.data?.code})`);
  ok(insRow?.status === 'OPEN' && liveNcr === 0,
    `409 rollback trọn vẹn: nghiệm thu OPEN, không NCR nửa vời (${insRow?.status}, ncr=${liveNcr})`);
  const retry = await patchIns('FAILED');
  ok(retry.status === 200 && retry.data?.status === 'FAILED' && retry.data?.auto_ncr?.id,
    `không kẹt OPEN: PATCH lại thành công (${retry.status} ${JSON.stringify(retry.data?.auto_ncr)})`);
}
const passed = await patchIns('PASSED');
ok(passed.status === 200 && passed.data?.status === 'PASSED',
  `nghiệm thu vẫn chuyển tiếp được sau đua (${passed.status} ${passed.data?.status})`);

await db.end();
summary();
