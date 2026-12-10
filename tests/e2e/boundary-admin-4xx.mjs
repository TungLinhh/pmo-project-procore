import '../tools/require-test-target.mjs';
// Biên vào của nhóm route quản trị: đầu vào rác phải là 4xx kèm `code`, không 500.
//
// Nguồn lỗi: artifacts/bug-report-2026-12-09/BUG_REPORT_ROUND3_VI.md mục 5.1
// (bộ lọc audit, CSV mất giờ), 5.8 (holidays/directives/suspensions), 7.8
// (validate biên ở master-data) và 8 (hồi quy FK của `09ed84e`).
//
// Mỗi nhóm khẳng định ba điều:
//   1. status đúng loại 4xx và body có `code` ổn định;
//   2. bảng liên quan **không đổi** (đếm trước/sau);
//   3. với ngày nghỉ/CSV: audit ghi đúng ngày và đủ ngày+giờ.
//
//   node scripts/with-test-db.mjs --task T64 -- node tests/e2e/boundary-admin-4xx.mjs
import { api, loginAs, auth, J, ok, summary, psql, BASE } from './lib.mjs';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';

const T = await loginAs('admin@hbg.com');
ok(!!T, 'đăng nhập admin');
if (!T) summary();
const H = auth(T);
const stamp = Date.now().toString(36);
const HOL = '2031-03-05'; // ngày xa hôm nay: không đụng lịch nghỉ thật của fixture

const projectId = Number(psql("SELECT id FROM projects WHERE code = 'TEST-PROJECT' ORDER BY id LIMIT 1"));
ok(Number.isInteger(projectId) && projectId > 0, `có dự án fixture để đo (${projectId})`);
const tenantId = Number(psql('SELECT id FROM tenants ORDER BY id LIMIT 1'));

const count = (table, where = 'TRUE') => Number(psql(`SELECT count(*) FROM ${table} WHERE ${where}`));

// Khẳng định một ca rác: đúng 4xx (400/422 mặc định) + có `code`.
function expect4xx(label, r, allowed = [400, 422]) {
  const code = r.data?.code;
  ok(allowed.includes(r.status) && typeof code === 'string' && code.length > 0,
    `${label} → ${r.status} code=${code ?? '(thiếu)'} "${r.data?.error ?? ''}"`);
}

// Dọn theo mẫu an toàn khi exit (kể cả đỏ giữa chừng). Các mục cụ thể theo id
// được đăng ký thêm khi đã biết id.
cleanupRowsOnExit([
  ['audit_log', "note LIKE '%T64-BOUNDARY%'"],
  ['site_holidays', "name LIKE 'T64-BOUNDARY%'"],
  ['vendors', "code LIKE 'T64-BOUNDARY%'"],
], { label: 'boundary-admin-4xx' });

// ===== 1. Audit: bộ lọc =====================================================
// `resource_id`/`user_id` là cột integer, `from`/`to` là mốc thời gian: trước
// đây chuỗi rác đi thẳng vào SQL nên Postgres ném và route trả 500.
console.log('\n# audit: bộ lọc');
const auditRowsBefore = count('audit_log');
for (const [label, q] of [
  ['resource_id=abc', 'resource_id=abc'],
  ['user_id=abc', 'user_id=abc'],
  ['from=abc', 'from=abc'],
  ['to=abc', 'to=abc'],
  ['from=2026-13-01', 'from=2026-13-01'],
  ['from=2026-02-31T00:00:00Z', 'from=2026-02-31T00:00:00Z'],
]) {
  expect4xx(label, await api(`/api/audit?${q}`, { headers: H }));
}
expect4xx('from sau to', await api('/api/audit?from=2026-02-02&to=2026-01-01', { headers: H }));
ok(count('audit_log') === auditRowsBefore, 'bộ lọc rác không ghi dòng audit nào');
const validRange = await api('/api/audit?from=2026-01-01&to=2026-12-31&limit=5', { headers: H });
ok(validRange.status === 200, `khoảng ngày hợp lệ vẫn đọc được (${validRange.status})`);
const fullStamp = await api('/api/audit?from=2026-01-01T00:00:00Z&limit=5', { headers: H });
ok(fullStamp.status === 200, `timestamp ISO đầy đủ vẫn được nhận như hợp đồng cũ (${fullStamp.status})`);
const zeroId = await api('/api/audit?resource_id=0&limit=5', { headers: H });
ok(zeroId.status === 200, `resource_id=0 (dòng audit cũ) vẫn lọc được (${zeroId.status})`);

// ===== 2. Master-data: FK không phải số, PII object, ciphertext sai hình dạng
// Hồi quy của `09ed84e`: `team_id:'abc'` từng là 400 rồi quay lại 500 vì giá
// trị được đưa nguyên vào câu kiểm FK.
console.log('\n# master-data: FK/PII/ciphertext');
const workersBefore = count('workers');
expect4xx('workers.team_id=abc', await api('/api/master-data/workers', {
  method: 'POST', ...J(T, { full_name: `T64 W ${stamp}`, team_id: 'abc' }),
}));
expect4xx('workers.phone=object', await api('/api/master-data/workers', {
  method: 'POST', ...J(T, { full_name: `T64 W2 ${stamp}`, phone: { area: '09' } }),
}));
ok(count('workers') === workersBefore, 'workers không đổi sau input rác');

const teamsBefore = count('teams');
expect4xx('teams.lead_worker_id=abc', await api('/api/master-data/teams', {
  method: 'POST', ...J(T, { code: `T64-T-${stamp}`, name: 'T64 team', lead_worker_id: 'abc' }),
}));
ok(count('teams') === teamsBefore, 'teams không đổi sau input rác');

const deptsBefore = count('departments');
expect4xx('departments.parent_id=abc', await api('/api/master-data/departments', {
  method: 'POST', ...J(T, { code: `T64-D-${stamp}`, name_vi: 'T64 dept', parent_id: 'abc' }),
}));
expect4xx('departments.parent_id=0', await api('/api/master-data/departments', {
  method: 'POST', ...J(T, { code: `T64-D0-${stamp}`, name_vi: 'T64 dept 0', parent_id: 0 }),
}));
ok(count('departments') === deptsBefore, 'departments không đổi sau input rác');

const vendorsBefore = count('vendors');
expect4xx('vendors.contact=object (POST)', await api('/api/master-data/vendors', {
  method: 'POST', ...J(T, { code: `T64-BOUNDARY-A-${stamp}`, name: 'T64 vendor A', contact: { x: 1 } }),
}));
// `enc:v1` sai hình dạng: trước đây enc() ném mã không kèm status ⇒ 500.
expect4xx('vendors.contact=enc:v1 sai hình dạng (POST)', await api('/api/master-data/vendors', {
  method: 'POST', ...J(T, { code: `T64-BOUNDARY-B-${stamp}`, name: 'T64 vendor B', contact: 'enc:v1:bad' }),
}));
ok(count('vendors') === vendorsBefore, 'vendors không đổi sau PII/ciphertext rác');

const vendor = await api('/api/master-data/vendors', {
  method: 'POST', ...J(T, { code: `T64-BOUNDARY-${stamp}`, name: 'T64 vendor' }),
});
ok(vendor.status === 201 && vendor.data?.id, `tạo NCC hợp lệ để đo PATCH (${vendor.status})`);
const vendorId = vendor.data?.id;
if (vendorId) {
  expect4xx('vendors.contact=object (PATCH)', await api(`/api/master-data/vendors/${vendorId}`, {
    method: 'PATCH', ...J(T, { contact: { x: 1 } }),
  }));
  expect4xx('vendors.contact=enc:v1 sai hình dạng (PATCH)', await api(`/api/master-data/vendors/${vendorId}`, {
    method: 'PATCH', ...J(T, { contact: 'enc:v1:bad' }),
  }));
}
ok(count('vendors') === vendorsBefore + 1, 'PATCH rác không tạo/không xoá dòng nào');

// ===== 3. Holidays: id không phải số, ngày không tồn tại, audit xoá ========
console.log('\n# holidays');
const holidayName = `T64-BOUNDARY holiday ${stamp}`;
const holidaysBefore = count('site_holidays');
const holidayAuditBefore = count('audit_log', "resource_type = 'site_holiday'");
expect4xx('DELETE /holidays/abc', await api('/api/holidays/abc', { method: 'DELETE', headers: H }));
expect4xx('POST 2026-02-31', await api('/api/holidays', {
  method: 'POST', ...J(T, { holiday_date: '2026-02-31', name: holidayName }),
}));
ok(count('site_holidays') === holidaysBefore, 'ngày không tồn tại không ghi ngày nghỉ');
ok(count('audit_log', "resource_type = 'site_holiday'") === holidayAuditBefore, 'ngày không tồn tại không ghi audit');

const made = await api('/api/holidays', {
  method: 'POST', ...J(T, { holiday_date: HOL, name: holidayName }),
});
ok(made.status === 201 && made.data?.holiday_date === HOL,
  `tạo ngày nghỉ ${HOL} (${made.status} ${JSON.stringify(made.data?.holiday_date)})`);
const holidayId = made.data?.id;
const createAuditWhere = `resource_type = 'site_holiday' AND action = 'CREATE' AND after->>'holiday_date' = '${HOL}'`;
const createAudit = count('audit_log', createAuditWhere);
const dup = await api('/api/holidays', {
  method: 'POST', ...J(T, { holiday_date: HOL, name: holidayName }),
});
ok(dup.status === 409, `tạo trùng → 409 (${dup.status})`);
ok(count('audit_log', createAuditWhere) === createAudit, 'tạo trùng không ghi audit CREATE khi không tạo gì');

const del = await api(`/api/holidays/${holidayId}`, { method: 'DELETE', headers: H });
ok(del.status === 200, `xoá ngày nghỉ vừa tạo (${del.status})`);
ok(count('site_holidays', `id = ${holidayId}`) === 0, 'dòng ngày nghỉ đã xoá khỏi DB');
// Audit phải giữ ĐÚNG ngày đã xoá: trước đây before là Date JSON hoá theo UTC
// nên ở +07 thành hôm trước, còn note cắt 10 ký tự đầu của "Thu Dec 31 …" (mất năm).
const deleteAudit = psql(
  `SELECT before->>'holiday_date' || '|' || note FROM audit_log
    WHERE resource_type = 'site_holiday' AND action = 'DELETE' AND resource_id = ${holidayId}
    ORDER BY id DESC LIMIT 1`,
);
ok(deleteAudit === `${HOL}|Xóa ngày nghỉ ${HOL}`,
  `audit xoá ngày nghỉ đúng ngày + có năm (got ${JSON.stringify(deleteAudit)})`);

// ===== 4. Directives: id/body/người nhận rác ==============================
console.log('\n# directives');
const directivesBefore = count('directives');
expect4xx('GET project_id=abc', await api('/api/directives?project_id=abc', { headers: H }));
expect4xx('GET issue_id=abc', await api(`/api/directives?project_id=${projectId}&issue_id=abc`, { headers: H }));
expect4xx('POST project_id=abc', await api('/api/directives', {
  method: 'POST', ...J(T, { project_id: 'abc', body: 'T64-BOUNDARY directive' }),
}));
expect4xx('POST body=object', await api('/api/directives', {
  method: 'POST', ...J(T, { project_id: projectId, body: { text: 'x' } }),
}));
expect4xx('POST notify_to_user_ids=[abc]', await api('/api/directives', {
  method: 'POST', ...J(T, { project_id: projectId, body: 'T64-BOUNDARY directive', notify_to_user_ids: ['abc'] }),
}));
ok(count('directives') === directivesBefore, 'không tạo chỉ thị nào từ input rác');

// ===== 5. Suspensions: DATE không lệch một ngày (kể cả /approve) ==========
// `start_date` là DATE; pg trả Date ở nửa đêm local, JSON hoá bằng toISOString
// nên ở +07 lùi một ngày. Đo cả bốn cửa: POST, GET một dòng, list, approve.
console.log('\n# suspensions');
const suspensionsBefore = count('project_suspensions');
expect4xx('GET /suspensions/abc', await api(`/api/projects/${projectId}/suspensions/abc`, { headers: H }), [400]);
ok(count('project_suspensions') === suspensionsBefore, 'id lồng rác không tạo dòng nào');

const holdKey = `T64-BOUNDARY-${stamp}`;
const hold = await api(`/api/projects/${projectId}/suspensions`, {
  method: 'POST',
  headers: { ...H, 'Idempotency-Key': holdKey },
  body: JSON.stringify({ scope: 'project', scope_ids: [], reason: 'T64-BOUNDARY hold', start_date: HOL }),
});
ok(hold.status === 201, `tạo suspension (${hold.status} ${hold.data?.error ?? ''})`);
const holdId = hold.data?.id;
ok(hold.data?.start_date === HOL, `POST start_date = ${HOL} (got ${JSON.stringify(hold.data?.start_date)})`);

const one = await api(`/api/projects/${projectId}/suspensions/${holdId}`, { headers: H });
ok(one.data?.start_date === HOL, `GET một dòng = ${HOL} (got ${JSON.stringify(one.data?.start_date)})`);
const list = await api(`/api/projects/${projectId}/suspensions`, { headers: H });
ok((Array.isArray(list.data) ? list.data : []).find((r) => r.id === holdId)?.start_date === HOL,
  `GET list = ${HOL} (got ${JSON.stringify((Array.isArray(list.data) ? list.data : []).find((r) => r.id === holdId)?.start_date)})`);

const approved = await api(`/api/projects/${projectId}/suspensions/${holdId}/approve`, {
  method: 'POST', ...J(T, { reason: 'T64-BOUNDARY approve' }),
});
ok(approved.status === 200 && approved.data?.start_date === HOL,
  `approve start_date = ${HOL} (got ${approved.status}/${JSON.stringify(approved.data?.start_date)})`);

// Khẳng định trực tiếp, không phụ thuộc TZ của tiến trình: summary nhận Date
// nửa đêm local và phải trả lại đúng ngày lịch đó (kiểu string), không trả Date.
const { suspensionSummary } = await import('../../backend/src/lib/suspensions/service.js');
const summaryDay = suspensionSummary({ start_date: new Date(2031, 2, 5) }).start_date;
ok(summaryDay === HOL, `suspensionSummary đọc DATE theo thành phần local (got ${JSON.stringify(summaryDay)})`);

// Bản ghi suspension đã duyệt là bằng chứng bất biến (trigger chặn xoá member
// của hold không còn DRAFT) — DB scratch bị huỷ sau lượt chạy nên không dọn.


// ===== 6. Audit CSV: đủ ngày + giờ, round-trip, vẫn chống injection ========
console.log('\n# audit CSV');
const csvToken = `T64-BOUNDARY-CSV-${stamp}`;
const csvId = Number(psql(
  `INSERT INTO audit_log (tenant_id, action, resource_type, user_name, note)
   VALUES (${tenantId}, 'TEST', 't64_csv', 'tester', '=SUM(1+1) ${csvToken}') RETURNING id`,
));
ok(Number.isInteger(csvId) && csvId > 0, `tạo dòng audit CSV (${csvId})`);
const csvRes = await fetch(`${BASE}/api/audit/export?format=csv&search=${encodeURIComponent(csvToken)}`, { headers: H });
const csvText = await csvRes.text();
ok(csvRes.status === 200, `audit export CSV trả 200 (${csvRes.status})`);
const line = csvText.split('\n').find((l) => l.includes(csvToken)) || '';
// Cột: id,created_at,… và mọi ô đều được bọc nháy ⇒ tách theo `","` là đủ.
const createdAt = line.split('","')[1] || '';
ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(createdAt),
  `created_at có cả ngày và giờ, định dạng ISO UTC (got ${JSON.stringify(createdAt)})`);
ok(createdAt && new Date(createdAt).toISOString() === createdAt, 'created_at round-trip được bằng new Date()');
ok(line.includes(`"'=SUM(1+1)`), "ô bắt đầu '=' vẫn được prefix ' (chống CSV injection)");
const { csvCell } = await import('../../backend/src/lib/csv.js');
for (const v of ['=1+1', '+1', '-1', '@SUM(1)']) {
  ok(csvCell(v).startsWith("'"), `csvCell prefix ${JSON.stringify(v)} (got ${JSON.stringify(csvCell(v))})`);
}
psql(`DELETE FROM audit_log WHERE id = ${csvId}`);

// ===== 7. permission-middleware: tiền tố /api/me không mở quá rộng =======
// Không có route `/api/members` thật trong index.js (đã kiểm toàn bộ mount),
// và middleware gắn theo từng router nên gọi HTTP tới /api/members chỉ nhận
// 404 của catch-all mà không chạm middleware. Probe trung thực duy nhất là
// gọi thẳng middleware với req giả: /api/members phải rơi nhánh fail-closed
// 403 (trước sửa: startsWith('/api/me') miễn luôn), còn /api/me và
// /api/me/privacy vẫn được miễn.
console.log('\n# permission-middleware: /api/me prefix');
{
  const { permissionMiddleware } = await import('../../backend/src/lib/permission-middleware.js');
  const siteId = Number(psql("SELECT id FROM users WHERE email = 'site@hbg.com' ORDER BY id LIMIT 1"));
  ok(Number.isInteger(siteId) && siteId > 0, `có user site để đo middleware (${siteId})`);
  async function runMw(path) {
    let nextCalled = false; let status = null; let body = null;
    const req = { method: 'GET', baseUrl: '', path, session: { user_id: siteId }, user: null, body: null };
    const res = { status(c) { status = c; return this; }, json(b) { body = b; return this; } };
    await permissionMiddleware(req, res, () => { nextCalled = true; });
    return { nextCalled, status, body };
  }
  const members = await runMw('/api/members');
  ok(members.status === 403 && !members.nextCalled,
    `/api/members KHÔNG được miễn như /api/me (got status=${members.status} next=${members.nextCalled} err=${members.body?.error ?? ''})`);
  for (const p of ['/api/me', '/api/me/privacy']) {
    const r = await runMw(p);
    ok(r.nextCalled && r.status === null, `${p} vẫn được miễn quyền (${r.nextCalled ? 'next' : `status=${r.status}`})`);
  }
}

summary();
