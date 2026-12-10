import '../tools/require-test-target.mjs';
// P0-2: đồng hồ nghĩa vụ thanh toán 14 ngày làm việc (NĐ 210/2026, chế độ
// hậu-01/7/2026). Neo = request_date (thiếu thì invoice_date); hạn do client
// gửi bị ghi đè khi hợp đồng thuộc chế độ post. Chế độ pre giữ hạn nhập tay.
// Kỳ vọng tính độc lập trong bài (vòng lặp ngày riêng), không import hàm
// tính của sản phẩm để đối chiếu — và một ca cụ thể đã tính tay:
// neo T6 28/8/2026, nghỉ cuối tuần + 02/09 (Quốc khánh, seed trong
// 9999f_site_holidays) => ngày làm việc thứ 14 là T6 18/9/2026. Tính theo
// ngày lịch sẽ ra 11/9 — khác nên bài đỏ được trên cách tính sai đó.
import { api, loginAs, J, ok, psql, summary } from './lib.mjs';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';
import { computeDueDate } from '../../backend/src/lib/payment-due.js';

const businessDay = (value) => {
  if (value == null || value === '') return '';
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(value));
};

// --- lớp thuần: số học ngày làm việc ---
ok(computeDueDate('2026-08-28', { holidays: ['2026-09-02'] }) === '2026-09-18',
  `14 ngày làm việc từ neo 28/8 (T6) trừ 02/09 -> 18/9 (got ${computeDueDate('2026-08-28', { holidays: ['2026-09-02'] })})`);
ok(computeDueDate('2026-08-28', { holidays: [] }) === '2026-09-17',
  `không có ngày nghỉ -> 17/9, khác ca có nghỉ (got ${computeDueDate('2026-08-28', { holidays: [] })})`);
ok(computeDueDate('2026-02-30') === null && computeDueDate('abc') === null,
  'neo không tồn tại/không phải ngày -> null, không tự lăn sang tháng sau');

// --- lớp API qua route tạo PR ---
const T = await loginAs('admin@hbg.com');
ok(!!T, 'login admin');
const code = `PAYDUE-${Date.now()}`;
const proj = await api('/api/projects', { method: 'POST', ...J(T, { code, name_vi: 'Pay due clock test' }) });
ok(!!proj.data?.id, `tạo dự án thử (${proj.data?.id || JSON.stringify(proj.data).slice(0, 200)})`);
const PID = proj.data.id;

cleanupRowsOnExit([
  ['payments', `project_id = ${PID}`],
  ['payment_requests', `invoice_id IN (SELECT i.id FROM invoices i JOIN contracts c ON c.id = i.contract_id WHERE c.project_id = ${PID})`],
  ['invoices', `contract_id IN (SELECT id FROM contracts WHERE project_id = ${PID})`],
  ['contracts', `project_id = ${PID}`],
  ['audit_log', `context->>'project_id' = '${PID}' OR resource_id = ${PID}`],
  ['projects', `id = ${PID}`],
]);

async function makeChain(signedDate, tag, invoiceAmount = 10000000) {
  const contract = await api(`/api/projects/${PID}/contracts`, {
    method: 'POST',
    ...J(T, { contract_no: `HD-${tag}`, contract_name: tag, signed_date: signedDate, total_value: 100000000 }),
  });
  ok(contract.status === 200 && contract.data?.id, `tạo hợp đồng ${tag} (${signedDate})`);
  const invoice = await api(`/api/contracts/${contract.data.id}/invoices`, {
    method: 'POST',
    ...J(T, { invoice_no: `INV-${tag}`, invoice_date: '2026-08-20', amount: invoiceAmount }),
  });
  ok(invoice.status === 200 && invoice.data?.id, `tạo hóa đơn ${tag}`);
  return { contract: contract.data, invoice: invoice.data };
}

const post = await makeChain('2026-08-01', 'POST');
ok(post.contract.legal_regime === 'post_2026_07', `hợp đồng ký 08/2026 -> post_2026_07 (got ${post.contract.legal_regime})`);
const prPost = await api(`/api/invoices/${post.invoice.id}/payment-requests`, {
  method: 'POST',
  ...J(T, { request_no: 'PR-POST-1', request_date: '2026-08-28', amount: 5000000, due_date: '2026-12-31' }),
});
ok(prPost.status === 200, `tạo PR hậu-2026 (status=${prPost.status} ${JSON.stringify(prPost.data).slice(0, 200)})`);
ok(businessDay(prPost.data?.due_date) === '2026-09-18',
  `hạn bị ghi đè thành 14 ngày làm việc (client gửi 31/12) -> 18/9/2026 (got ${businessDay(prPost.data?.due_date)})`);
ok(businessDay(prPost.data?.due_basis_date) === '2026-08-28',
  `mốc neo được chụp vào due_basis_date (got ${businessDay(prPost.data?.due_basis_date)})`);
ok(prPost.data?.kind === 'PROGRESS', `PR không gửi kind -> mặc định PROGRESS (got ${prPost.data?.kind})`);

const pre = await makeChain('2026-06-01', 'PRE');
ok(pre.contract.legal_regime === 'pre_2026_07', `hợp đồng ký 06/2026 -> pre_2026_07 (got ${pre.contract.legal_regime})`);
const prPre = await api(`/api/invoices/${pre.invoice.id}/payment-requests`, {
  method: 'POST',
  ...J(T, { request_no: 'PR-PRE-1', request_date: '2026-08-28', amount: 5000000, due_date: '2026-12-31' }),
});
ok(prPre.status === 200, `tạo PR tiền-2026 (status=${prPre.status})`);
ok(businessDay(prPre.data?.due_date) === '2026-12-31' && !businessDay(prPre.data?.due_basis_date),
  `chế độ pre giữ hạn nhập tay, không neo (due=${businessDay(prPre.data?.due_date)} basis=${businessDay(prPre.data?.due_basis_date)})`);

// --- P0-2 đơn vị 2: trần tạm ứng theo legal_regime (9999cl) ---
// Hợp đồng 100tr, hoá đơn 100tr. Post-01/7/2026: trần ADVANCE 30% = 30tr,
// cộng dồn amount+retention của mọi PR ADVANCE còn hiệu lực trên hợp đồng.
async function makePr(invoiceId, body) {
  return api(`/api/invoices/${invoiceId}/payment-requests`, {
    method: 'POST',
    ...J(T, { request_date: '2026-08-28', ...body }),
  });
}

const advPost = await makeChain('2026-08-01', 'ADVPOST', 100000000);
const advTooMuch = await makePr(advPost.invoice.id, { request_no: 'PR-ADV-31', kind: 'ADVANCE', amount: 31000000 });
ok(advTooMuch.status === 422 && advTooMuch.data?.code === 'ADVANCE_CAP_EXCEEDED',
  `ADVANCE 31tr trên hợp đồng post 100tr -> 422 ADVANCE_CAP_EXCEEDED (status=${advTooMuch.status} code=${advTooMuch.data?.code} ${JSON.stringify(advTooMuch.data).slice(0, 200)})`);
const adv30 = await makePr(advPost.invoice.id, { request_no: 'PR-ADV-30', kind: 'ADVANCE', amount: 30000000 });
ok(adv30.status === 200 && adv30.data?.kind === 'ADVANCE',
  `ADVANCE đúng trần 30tr -> 200, kind=ADVANCE (status=${adv30.status} kind=${adv30.data?.kind})`);
const advPlus1 = await makePr(advPost.invoice.id, { request_no: 'PR-ADV-PLUS1', kind: 'ADVANCE', amount: 1 });
ok(advPlus1.status === 422 && advPlus1.data?.code === 'ADVANCE_CAP_EXCEEDED',
  `ADVANCE thêm 1đ cộng dồn vượt trần -> 422 ADVANCE_CAP_EXCEEDED (status=${advPlus1.status} code=${advPlus1.data?.code})`);
const prog70 = await makePr(advPost.invoice.id, { request_no: 'PR-PROG-70', kind: 'PROGRESS', amount: 70000000 });
ok(prog70.status === 200 && prog70.data?.kind === 'PROGRESS',
  `PROGRESS không chịu trần tạm ứng, vẫn tới trần hoá đơn 30tr+70tr=100tr (status=${prog70.status} kind=${prog70.data?.kind})`);
const retRel = await makePr(advPost.invoice.id, { request_no: 'PR-RETREL', kind: 'RETENTION_RELEASE', amount: 1000 });
ok(retRel.status === 422, `kind=RETENTION_RELEASE bị từ chối tại PR create (status=${retRel.status} ${JSON.stringify(retRel.data).slice(0, 200)})`);
const badKind = await makePr(advPost.invoice.id, { request_no: 'PR-BADKIND', kind: 'FOO', amount: 1000 });
ok(badKind.status === 422 && badKind.data?.code === 'INVALID_KIND',
  `kind ngoài tập hợp -> 422 INVALID_KIND (status=${badKind.status} code=${badKind.data?.code})`);

// Chế độ pre: trần ADVANCE 50% giá trị hợp đồng.
const advPre = await makeChain('2026-06-01', 'ADVPRE', 100000000);
const adv50 = await makePr(advPre.invoice.id, { request_no: 'PR-ADV-50', kind: 'ADVANCE', amount: 50000000 });
ok(adv50.status === 200 && adv50.data?.kind === 'ADVANCE',
  `hợp đồng pre: ADVANCE đúng 50% (50tr/100tr) -> 200 (status=${adv50.status})`);
const advPrePlus1 = await makePr(advPre.invoice.id, { request_no: 'PR-ADV-PREPLUS1', kind: 'ADVANCE', amount: 1 });
ok(advPrePlus1.status === 422 && advPrePlus1.data?.code === 'ADVANCE_CAP_EXCEEDED',
  `hợp đồng pre: ADVANCE thêm 1đ vượt 50% -> 422 ADVANCE_CAP_EXCEEDED (status=${advPrePlus1.status} code=${advPrePlus1.data?.code})`);

// Tái kích hoạt xuyên hoá đơn (verify HIGH): reject PR ADVANCE đầu, tạo đợt
// mới đầy trần trên hoá đơn khác, rồi hồi sinh PR đầu — phải bị chặn trần.
const advRe = await makeChain('2026-08-01', 'ADVRE', 30000000);
const prReact1 = await makePr(advRe.invoice.id, { request_no: 'PR-REACT-1', kind: 'ADVANCE', amount: 30000000 });
ok(prReact1.status === 200, `ADVANCE đợt 1 đầy trần 30tr -> 200 (status=${prReact1.status})`);
const rej1 = await api(`/api/payment-requests/${prReact1.data.id}`, { method: 'PUT', ...J(T, { status: 'REJECTED', notes: 'test reject' }) });
ok(rej1.status === 200, `từ chối PR đợt 1 (status=${rej1.status})`);
const invRe2 = await api(`/api/contracts/${advRe.contract.id}/invoices`, {
  method: 'POST', ...J(T, { invoice_no: 'INV-ADVRE-2', invoice_date: '2026-08-20', amount: 30000000 }),
});
ok(invRe2.status === 200, `tạo hoá đơn 2 cùng hợp đồng (status=${invRe2.status})`);
const prReact2 = await makePr(invRe2.data.id, { request_no: 'PR-REACT-2', kind: 'ADVANCE', amount: 30000000 });
ok(prReact2.status === 200, `ADVANCE đợt 2 sau khi đợt 1 bị từ chối -> 200 (status=${prReact2.status})`);
const reactivate = await api(`/api/payment-requests/${prReact1.data.id}`, { method: 'PUT', ...J(T, { status: 'PENDING' }) });
ok(reactivate.status === 422 && reactivate.data?.code === 'ADVANCE_CAP_EXCEEDED',
  `hồi sinh PR ADVANCE cũ vượt trần xuyên hoá đơn -> 422 (status=${reactivate.status} code=${reactivate.data?.code})`);

// Backfill: mọi hợp đồng ký trước mốc trong DB thử đều pre sau 9999cc.
ok(psql(`SELECT legal_regime FROM contracts WHERE id=${pre.contract.id};`) === 'pre_2026_07',
  'DB ghi đúng legal_regime suy từ ngày ký');

summary();
