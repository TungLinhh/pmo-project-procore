import '../tools/require-test-target.mjs';
// Biên vào: đầu vào rác không được ra 500 (WP3 của BUG_FIX_PLAN_2026-12-09).
//
// Bảng `endpoint × giá trị rác`: mỗi dòng gọi thật với admin trên DB scratch do
// `with-test-db.mjs` dựng, rồi khẳng định ba điều:
//   1. status < 500,
//   2. content-type là JSON,
//   3. status >= 400 thì body có `error`.
// Status thật được in ở MỌI dòng để người đọc thấy phép đo, không chỉ PASS/FAIL.
//
//   node scripts/with-test-db.mjs --task T74 -- node tests/e2e/boundary-validation.mjs
//
// Bảng là dữ liệu: thêm endpoint mới thì thêm dòng. `:projectId` trong QUERY_CASES
// được thay bằng id dự án do fixture tạo (cần path hợp lệ để đo đúng query).
import { api, auth, ok, summary, psql, BASE } from './lib.mjs';

const login = await api('/api/auth/login', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
});
const token = login.data?.token;
if (!token) { console.log('FAIL — không đăng nhập được admin'); process.exit(1); }
const H = auth(token);
const projectId = Number(psql('SELECT id FROM projects ORDER BY id LIMIT 1'));
if (!Number.isInteger(projectId) || projectId <= 0) { console.log('FAIL — fixture không có dự án'); process.exit(1); }

// Chuỗi rác tối thiểu: chữ, thập phân, âm, 0, tràn số mũ, tràn int8, NaN,
// phần trăm-không-không, vượt int4, và NUL thật (encode thành %00).
const GARBAGE = ['abc', '1.5', '-1', '0', '1e309', '999999999999999999999', 'NaN', '%00', '2147483648', '\0'];

// { method, path, body?, fixed? } — quyền tối thiểu: admin (bảng chạy bằng admin).
// `fixed` giữ tham số không phải id ở giá trị hợp lệ để phép đo rơi đúng vào id.
const PATH_CASES = [
  { method: 'GET', path: '/api/projects/:id/kpi-targets' },
  { method: 'POST', path: '/api/projects/:id/kpi-targets', body: { kpi_code: 'BOUNDARY', name_vi: 'Boundary' } },
  { method: 'GET', path: '/api/projects/:id/kpi-targets/:kpi_code/history', fixed: { kpi_code: 'BOUNDARY' } },
  // Parent hợp lệ, chỉ tham số con rác: `version` là số (brief nêu đích danh).
  { method: 'GET', path: '/api/projects/:id/schedule-baselines/:version', fixed: { id: String(projectId) } },
  { method: 'GET', path: '/api/work-items/:id/links' },
  { method: 'POST', path: '/api/work-items/:id/productivity', body: {} },
  { method: 'PATCH', path: '/api/work-items/:id', body: { name_vi: 'Boundary' } },
  { method: 'POST', path: '/api/work-items/:id/links', body: { resource_type: 'boq_item', resource_id: 1 } },
  { method: 'GET', path: '/api/issues/:id' },
  { method: 'GET', path: '/api/invoices/:id/payment-requests' },
  { method: 'POST', path: '/api/invoices/:id/payment-requests', body: { request_no: 'BOUNDARY', amount: 1 } },
  { method: 'GET', path: '/api/contracts/:id/invoices' },
  { method: 'POST', path: '/api/contracts/:id/invoices', body: { invoice_no: 'BOUNDARY', amount: 1 } },
  { method: 'GET', path: '/api/payment-requests/:id' },
  { method: 'PUT', path: '/api/payment-requests/:id', body: { status: 'PENDING' } },
  { method: 'POST', path: '/api/payment-requests/:id/payments', body: {} },
  { method: 'POST', path: '/api/payment-requests/:id/retention/release', body: {} },
  { method: 'POST', path: '/api/notifications/:id/read' },
  { method: 'GET', path: '/api/daily-reports/:id/full' },
  { method: 'PATCH', path: '/api/daily-reports/:id', body: { notes: 'boundary' } },
  { method: 'POST', path: '/api/daily-reports/:id/submit' },
  { method: 'POST', path: '/api/daily-reports/:id/work-items', body: {} },
  { method: 'PATCH', path: '/api/daily-reports/:id/work-items/:itemId', body: {} },
  { method: 'DELETE', path: '/api/daily-reports/:id/work-items/:itemId' },
  { method: 'POST', path: '/api/daily-reports/:id/materials', body: {} },
  { method: 'PATCH', path: '/api/daily-reports/:id/materials/:itemId', body: {} },
  { method: 'DELETE', path: '/api/daily-reports/:id/materials/:itemId' },
  { method: 'POST', path: '/api/daily-reports/:id/manpower', body: {} },
  { method: 'PATCH', path: '/api/daily-reports/:id/manpower/:logId', body: {} },
  { method: 'DELETE', path: '/api/daily-reports/:id/manpower/:logId' },
  { method: 'POST', path: '/api/daily-reports/:id/safety', body: {} },
  { method: 'PATCH', path: '/api/daily-reports/:id/safety/:itemId', body: {} },
  { method: 'DELETE', path: '/api/daily-reports/:id/infos/:itemId' },
  { method: 'PATCH', path: '/api/daily-reports/:id/recommendations/:itemId', body: {} },
  { method: 'GET', path: '/api/daily-reports/:id/photos' },
  { method: 'GET', path: '/api/daily-reports/photos/:photoId/download' },
  { method: 'PATCH', path: '/api/master-data/departments/:id' },
  { method: 'PATCH', path: '/api/master-data/:resource/:id', fixed: { resource: 'vendors' } },
  { method: 'DELETE', path: '/api/master-data/:resource/:id', fixed: { resource: 'vendors' } },
  { method: 'POST', path: '/api/master-data/:resource/:id/restore', fixed: { resource: 'vendors' } },
  { method: 'DELETE', path: '/api/approval-chains/:id' },
  // Hai route dưới đụng tới tài khoản/phiên của chính admin khi id rác bị
  // parseInt cắt thành 1 trên code cũ (vd '1e309' → 1): để cuối bảng, nếu không
  // các dòng sau nhận 401 và phép đo mất giá trị.
  { method: 'PATCH', path: '/api/admin/users/:id' },
  { method: 'POST', path: '/api/admin/dsr/:id/resolve' },
  { method: 'POST', path: '/api/admin/users/:id/reset-password' },
];

// [method, path (đã có project hợp lệ), param] — đo query số.
const QUERY_CASES = [
  ['GET', '/api/issues', 'project_id'],
  ['GET', '/api/jobs/attention', 'project_id'],
  ['GET', `/api/projects/${projectId}/otd`, 'grace_days'],
  ['GET', `/api/projects/${projectId}/otd`, 'from'],
  ['GET', `/api/projects/${projectId}/otd`, 'to'],
  ['GET', `/api/projects/${projectId}/procurement/inventory-transactions`, 'warehouse_id'],
  ['GET', `/api/projects/${projectId}/procurement/stock`, 'warehouse_id'],
  ['GET', `/api/projects/${projectId}/procurement/purchase-orders`, 'vendor_id'],
  ['GET', `/api/projects/${projectId}/procurement/goods-receipts`, 'purchase_order_id'],
  ['GET', `/api/projects/${projectId}/submittals`, 'zone_id'],
  ['GET', `/api/projects/${projectId}/construction/activities`, 'zone_id'],
  ['GET', `/api/projects/${projectId}/construction/activities`, 'boq_item_id'],
  ['GET', `/api/projects/${projectId}/construction/progress-entries`, 'boq_item_id'],
  ['GET', '/api/ai/progress-proposals', 'project_id'],
  ['GET', '/api/projects', 'limit'],
  ['GET', '/api/projects', 'offset'],
];

function fill(tpl, value, fixed = {}) {
  return tpl.replace(/:([A-Za-z]+)/g, (_, name) => encodeURIComponent(
    Object.prototype.hasOwnProperty.call(fixed, name) ? fixed[name] : value,
  ));
}

async function hit(method, path, body) {
  try {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: { ...H },
      body: ['POST', 'PUT', 'PATCH'].includes(method) ? JSON.stringify(body ?? {}) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const ct = res.headers.get('content-type') || '';
    let json = null;
    const text = await res.text();
    try { json = JSON.parse(text); } catch { /* non-JSON body is itself a finding */ }
    return { status: res.status, ct, json };
  } catch (e) {
    return { status: -1, ct: '', json: null, transport: e.message };
  }
}

function check(method, label, value, r) {
  const problems = [];
  if (!(r.status >= 0 && r.status < 500)) problems.push(`status=${r.status}${r.transport ? ` (${r.transport})` : ''}`);
  if (!/json/i.test(r.ct)) problems.push('content-type không phải JSON');
  if (r.status >= 400 && typeof r.json?.error !== 'string') problems.push('body thiếu error');
  const shown = String(value).replace(/\0/g, '\\0');
  ok(problems.length === 0, `${String(r.status).padStart(3)} ${method.padEnd(6)} ${label} ← ${JSON.stringify(shown)}${problems.length ? `  [${problems.join('; ')}]` : ''}`);
}

const startedAt = Date.now();
console.log(`# boundary table: admin, project ${projectId}, ${PATH_CASES.length} path × ${GARBAGE.length} + ${QUERY_CASES.length} query × ${GARBAGE.length + 1}`);
for (const [method, path, param] of QUERY_CASES) {
  for (const value of [...GARBAGE, '']) {
    const sep = path.includes('?') ? '&' : '?';
    const r = await hit(method, `${path}${sep}${param}=${encodeURIComponent(value)}`);
    check(method, `${path} ? ${param}=`, value, r);
  }
}
for (const { method, path, body, fixed } of PATH_CASES) {
  for (const value of GARBAGE) {
    check(method, path, value, await hit(method, fill(path, value, fixed), body));
  }
}
console.log(`# elapsed: ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
summary();
