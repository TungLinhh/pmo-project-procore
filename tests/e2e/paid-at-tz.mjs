import '../tools/require-test-target.mjs';
// M1 (WP9): `payments.paid_at` là thời điểm (timestamptz), không phải đồng hồ
// treo. Bài này ghim TZ=Asia/Ho_Chi_Minh cho cả tiến trình test lẫn server:
//   TZ=Asia/Ho_Chi_Minh node scripts/with-test-db.mjs --task T4x -- node tests/e2e/paid-at-tz.mjs
//
// Một payment lúc 00:30 ngày 01/03 giờ VN là 2026-02-28T17:30Z. Đó là cùng một
// thời điểm; "ngày nghiệp vụ" là 01/03. Cột `timestamp` cũ giữ 2026-02-28 17:30
// (đồng hồ UTC) nên mọi cách đọc đều ra 28/02.
import { api, loginAs, auth, J, ok, summary } from './lib.mjs';
import { psqlQuery } from '../tools/env.mjs';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';
import { localDateStr } from '../../backend/src/lib/dates.js';

process.env.TZ = 'Asia/Ho_Chi_Minh';

const CODE = `PAIDAT-${Date.now()}`;
const projectScope = `project_id IN (SELECT id FROM projects WHERE code LIKE 'PAIDAT-%')`;
cleanupRowsOnExit([
  ['payments', projectScope],
  ['payment_requests', `invoice_id IN (SELECT i.id FROM invoices i JOIN contracts c ON c.id = i.contract_id JOIN projects p ON p.id = c.project_id WHERE p.code LIKE 'PAIDAT-%')`],
  ['invoices', `contract_id IN (SELECT id FROM contracts WHERE project_id IN (SELECT id FROM projects WHERE code LIKE 'PAIDAT-%'))`],
  ['contracts', projectScope],
  ['projects', `code LIKE 'PAIDAT-%'`],
], { label: 'paid-at-tz' });

const T = await loginAs('admin@hbg.com');
if (!T) { console.log('NO TOKEN'); process.exit(1); }
const proj = await api('/api/projects', { method: 'POST', ...J(T, { code: CODE, name_vi: 'Paid-at timezone' }) });
const PID = proj.data?.id;
if (!PID) { console.log(`FAIL — create project: ${JSON.stringify(proj.data).slice(0, 200)}`); process.exit(1); }

const col = psqlQuery("SELECT data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='payments' AND column_name='paid_at'");
ok(col === 'timestamp with time zone', `payments.paid_at là timestamptz (got ${col})`);

const contract = await api(`/api/projects/${PID}/contracts`, { method: 'POST', ...J(T, { contract_no: `HD-${CODE}`, total_value: 1000 }) });
const invoice = await api(`/api/contracts/${contract.data?.id}/invoices`, { method: 'POST', ...J(T, { invoice_no: `INV-${CODE}`, amount: 1000 }) });
const pr = await api(`/api/invoices/${invoice.data?.id}/payment-requests`, { method: 'POST', ...J(T, { request_no: `PR-${CODE}`, amount: 1000 }) });
await api(`/api/payment-requests/${pr.data?.id}`, { method: 'PUT', ...J(T, { status: 'APPROVED' }) });
const pay = await api(`/api/payment-requests/${pr.data?.id}/payments`, {
  method: 'POST',
  ...J(T, { paid_amount: 1000, paid_date: '2026-03-01T00:30:00+07:00' }),
});
ok(pay.status === 201, `payment tạo qua API (status=${pay.status}, paid_at=${pay.data?.paid_at})`);

const rows = await api(`/api/projects/${PID}/payments`, { headers: auth(T) });
const row = (Array.isArray(rows.data) ? rows.data : []).find((r) => Number(r.id) === Number(pay.data?.id));
ok(row && localDateStr(row.paid_at) === '2026-03-01',
  `API trả ngày nghiệp vụ 2026-03-01 (http=${rows.status}, paid_at=${row?.paid_at}, localDateStr=${row ? localDateStr(row.paid_at) : '-'})`);

// `paid_at::date` chỉ đúng khi session ở múi giờ nghiệp vụ: đó chính là điểm
// của timestamptz — giá trị là thời điểm, còn "ngày" do người đọc chọn múi giờ.
const sqlDate = psqlQuery(`SET TIME ZONE 'Asia/Ho_Chi_Minh'; SELECT paid_at::date::text FROM payments WHERE id = ${Number(pay.data?.id)};`)
  .trim().split('\n').pop();
ok(sqlDate === '2026-03-01', `paid_at::date (session VN) = 2026-03-01 (got ${sqlDate})`);

const curves = await api(`/api/projects/${PID}/s-curves`, { headers: auth(T) });
const labels = curves.data?.payment?.actual?.labels || [];
ok(labels[0] === '2026-03-01', `S-curve thực chi xếp vào tháng 3 (http=${curves.status}, labels=${JSON.stringify(labels)}, body=${JSON.stringify(curves.data).slice(0, 160)})`);

// Cùng hàm, gọi trực tiếp (không qua HTTP) để lỗi hiện nguyên văn nếu có.
const { collectSCurves } = await import('../../backend/src/lib/s-curves.js');
try {
  const direct = await collectSCurves(PID);
  ok((direct.payment?.actual?.labels || [])[0] === '2026-03-01',
    `collectSCurves trực tiếp: actual=${JSON.stringify(direct.payment?.actual)}`);
} catch (e) {
  ok(false, `collectSCurves ném: ${String(e.stack || e).slice(0, 400)}`);
}

summary();
