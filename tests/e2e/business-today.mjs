import '../tools/require-test-target.mjs';
// M3 (WP9): "hôm nay" của nghiệp vụ là ngày ở Asia/Ho_Chi_Minh, không phải
// CURRENT_DATE của Postgres (máy chủ UTC: 00:00–07:00 giờ VN vẫn là hôm qua).
//
// Ba lớp khẳng định:
//   1. biên 17:00Z của ngày nghiệp vụ (businessDate đã có, giữ làm chốt);
//   2. biểu thức SQL dùng chung bất biến với session timezone, còn CURRENT_DATE thì không;
//   3. hai chỗ đọc thật nhận `today` tiêm vào: phân loại submittal quá hạn và
//      dòng mua hàng quá hạn. Code cũ bỏ qua tham số và dùng CURRENT_DATE thật,
//      nên khẳng định "đúng hạn khi today = hạn" đỏ.
import { api, loginAs, J, ok, summary } from './lib.mjs';
import { psqlQuery } from '../tools/env.mjs';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';
import { businessDate } from '../../backend/src/lib/metrics/calculate.js';
import { classifySubmittal, readProcurementLines } from '../../backend/src/lib/source-of-truth.js';

process.env.TZ = 'Asia/Ho_Chi_Minh';

// 1. Biên ngày nghiệp vụ: 16:59:59Z còn 07/10, 17:00:00Z đã sang 08/10.
ok(businessDate('2026-10-07T16:59:59Z') === '2026-10-07' && businessDate('2026-10-07T17:00:00Z') === '2026-10-08',
  `biên 17:00Z: ${businessDate('2026-10-07T16:59:59Z')} → ${businessDate('2026-10-07T17:00:00Z')}`);

// 2. Biểu thức SQL dùng chung. Chọn session TZ sao cho CURRENT_DATE chắc chắn
//    khác ngày VN bất kể bài chạy lúc nào, rồi chứng minh biểu thức nghiệp vụ
//    vẫn đúng trong cùng session đó.
const dates = await import('../../backend/src/lib/dates.js');
const BUSINESS_TODAY_SQL = dates.BUSINESS_TODAY_SQL;
ok(typeof BUSINESS_TODAY_SQL === 'string', 'dates.js công bố BUSINESS_TODAY_SQL');
if (typeof BUSINESS_TODAY_SQL === 'string') {
  const vnToday = businessDate();
  const vnHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
  // UTC-12 lệch 19h: CURRENT_DATE = ngày VN - 1 khi giờ VN < 19.
  // UTC+14 lệch 7h:  CURRENT_DATE = ngày VN + 1 khi giờ VN >= 17.
  const forced = vnHour < 17 ? 'Etc/GMT+12' : 'Etc/GMT-14';
  const line = psqlQuery(`SET TIME ZONE '${forced}'; SELECT CURRENT_DATE::text || '|' || (${BUSINESS_TODAY_SQL})::text;`).trim().split('\n').pop();
  const [dbToday, exprToday] = line.split('|');
  ok(dbToday !== vnToday, `session TZ=${forced}: CURRENT_DATE (${dbToday}) lệch ngày nghiệp vụ VN (${vnToday})`);
  ok(exprToday === vnToday, `biểu thức nghiệp vụ vẫn = ${vnToday} trong session TZ=${forced} (got ${exprToday})`);
}

// 3a. Phân loại submittal theo `today` tiêm vào (mặc định là ngày nghiệp vụ).
const srow = { status: 'SUBMITTED', submitted_at: '2026-03-01', due_date: '2026-03-05' };
const onDue = classifySubmittal(srow, { today: '2026-03-05' });
const late = classifySubmittal(srow, { today: '2026-03-06' });
ok(onDue.isOverdue === false, `submittal hạn 05/03, today=05/03: chưa quá hạn (got ${onDue.isOverdue})`);
ok(late.isOverdue === true, `submittal hạn 05/03, today=06/03: quá hạn (got ${late.isOverdue})`);

// 3b. Dòng mua hàng quá hạn theo `today` tiêm vào (SQL thật).
const CODE = `BIZTODAY-${Date.now()}`;
cleanupRowsOnExit([
  ['goods_receipt_lines', `goods_receipt_id IN (SELECT id FROM goods_receipts WHERE project_id IN (SELECT id FROM projects WHERE code LIKE 'BIZTODAY-%'))`],
  ['goods_receipts', `project_id IN (SELECT id FROM projects WHERE code LIKE 'BIZTODAY-%')`],
  ['purchase_order_lines', `purchase_order_id IN (SELECT id FROM purchase_orders WHERE project_id IN (SELECT id FROM projects WHERE code LIKE 'BIZTODAY-%'))`],
  ['purchase_orders', `project_id IN (SELECT id FROM projects WHERE code LIKE 'BIZTODAY-%')`],
  ['vendors', `code LIKE 'BIZTODAY-%'`],
  ['projects', `code LIKE 'BIZTODAY-%'`],
], { label: 'business-today' });
const T = await loginAs('admin@hbg.com');
const proj = await api('/api/projects', { method: 'POST', ...J(T, { code: CODE, name_vi: 'Business today' }) });
const PID = proj.data?.id;
if (!PID) { console.log(`FAIL — create project: ${JSON.stringify(proj.data).slice(0, 200)}`); process.exit(1); }
const tenantId = Number(psqlQuery(`SELECT tenant_id FROM projects WHERE id = ${PID}`));
const adminId = Number(psqlQuery("SELECT id FROM users WHERE email = 'admin@hbg.com'"));
const vendorId = Number(psqlQuery(`INSERT INTO vendors (tenant_id, code, name) VALUES (${tenantId}, 'BIZTODAY-V', 'NCC') RETURNING id`).split('\n')[0]);
const poId = Number(psqlQuery(`INSERT INTO purchase_orders (tenant_id, project_id, vendor_id, code, order_date, expected_date, status, created_by) VALUES (${tenantId}, ${PID}, ${vendorId}, 'BIZTODAY-PO', '2026-02-20', '2026-03-01', 'ISSUED', ${adminId}) RETURNING id`).split('\n')[0]);
psqlQuery(`INSERT INTO purchase_order_lines (tenant_id, purchase_order_id, material_code, name_vi, qty, unit_price) VALUES (${tenantId}, ${poId}, 'BT-M', 'Vật tư', 10, 1)`);
const linesOnDue = await readProcurementLines(PID, undefined, null, { today: '2026-03-01' });
const linesLate = await readProcurementLines(PID, undefined, null, { today: '2026-03-02' });
ok(linesOnDue[0]?.is_overdue === false, `PO expected 01/03, today=01/03: chưa quá hạn (got ${linesOnDue[0]?.is_overdue})`);
ok(linesLate[0]?.is_overdue === true, `PO expected 01/03, today=02/03: quá hạn (got ${linesLate[0]?.is_overdue})`);

summary();
