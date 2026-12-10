// Payment chain routes (4 step):
//   1. contracts (POST /api/projects/:id/contracts)
//   2. invoices (POST /api/contracts/:id/invoices)
//   3. payment_requests (POST /api/invoices/:id/payment-requests) + PUT to APPROVE
//   4. payments (POST /api/payment-requests/:id/payments) — only when pr.status = APPROVED

import { Router } from 'express';
import { requireAuth, requireRole } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { requireProjectAccess, requireResourceProject } from '../lib/project-access.js';
import { getDb } from '../db/index.js';
import { readPage, withTotal } from '../lib/pagination.js';
import { withAudit } from '../lib/with-audit.js';
import { checkTransition, checkLifecycle } from '../lib/transitions.js';
import { requireFeature } from '../lib/entitlements.js';
import { errorBody } from '../lib/error-body.js';
import { intParam } from '../lib/params.js';
import { dateOnly, parseDateOnly, BUSINESS_TODAY_SQL, businessToday } from '../lib/dates.js';

// Tiền ở biên: lượng hoá về xu (2dp) TRƯỚC mọi kiểm >0/trần và chặn tràn
// NUMERIC(18,2) — giá trị đem so chính là giá trị sẽ lưu (0.004 -> 0 -> 400,
// thay vì qua kiểm >0 rồi lưu 0.00 làm trần hợp đồng bị bỏ qua).
function moneyQ(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || Math.abs(n) > 9e15) return null;
  return Math.round(n * 100) / 100;
}
import { toMicros, fromMicros } from '../lib/num.js';
import { computeContractDueDate } from '../lib/payment-due.js';

// Ngày ở biên thanh toán. Có hai loại cột khác nhau:
//  - cột `date` (signed_date, invoice_date, request_date, due_date,
//    retention_due_date): chỉ nhận ngày lịch `YYYY-MM-DD` và ngày đó phải
//    TỒN TẠI — `new Date('2026-02-31')` tự nhảy sang 03/03 mà route cũ vẫn 201;
//  - cột `timestamptz` (paid_date, released_at): nhận ISO instant, nhưng phần
//    ngày vẫn phải kiểm trước khi tin constructor.
// Trả `undefined` khi không truyền, `null` khi rác, còn lại là giá trị đã chuẩn hoá.
function dayParam(value) {
  if (value == null || value === '') return undefined;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : dateOnly(value);
  const s = String(value).trim();
  if (s.length > 64) return null;
  const head = s.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}/.test(s) || !parseDateOnly(head)) return null;
  return head;
}

function instantParam(value) {
  if (value == null || value === '') return undefined;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const s = String(value).trim();
  if (s.length > 64) return null;
  const head = /^(\d{4}-\d{2}-\d{2})/.exec(s)?.[1];
  if (head && !parseDateOnly(head)) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

const tooLong = (value, max) => value != null && String(value).length > max;
const badDate = (res, field) => res.status(400).json({ error: `${field} is invalid`, code: 'INVALID_DATE' });

const router = Router({ mergeParams: true });
router.use(requireAuth);
// Resolve resource ownership before the matrix so an inaccessible project is 404,
// not a role-dependent 403.
router.use('/projects/:id', requireProjectAccess());
router.use('/contracts/:id', requireResourceProject({ table: 'contracts' }));
router.use('/invoices/:id', requireResourceProject({ table: 'invoices', via: { table: 'contracts', from: 'contract_id' } }));
router.use('/payment-requests/:id', requireResourceProject({ table: 'payment_requests', via: [{ table: 'invoices', from: 'invoice_id' }, { table: 'contracts', from: 'contract_id' }] }));
// Mọi :id trên đường dẫn phải là số nguyên dương kiểu int4 trước khi xuống SQL.
// `router.param` chạy trước handler của mọi route trong file này (kể cả route
// thêm sau), nên một chỗ là đủ thay vì lặp ở 16 handler.
router.param('id', (req, res, next, value) => {
  try {
    req.params.id = String(intParam(value, { name: 'id' }));
    next();
  } catch (e) {
    next(e);
  }
});
router.use(permissionMiddleware);

// Step 1: Create contract
router.post('/projects/:id/contracts', async (req, res) => {
  const db = getDb();
  const { contract_no, contract_name, vendor_id, signed_date, total_value, end_date } = req.body || {};
  const totalValue = moneyQ(total_value);
  if (!contract_no) return res.status(400).json({ error: 'contract_no required' });
  if (tooLong(contract_no, 100)) return res.status(400).json({ error: 'contract_no must be ≤100 characters', code: 'INVALID_LENGTH' });
  if (!Number.isFinite(totalValue) || totalValue <= 0) return res.status(400).json({ error: 'total_value must be > 0' });
  const signedDate = dayParam(signed_date);
  if (signedDate === null) return badDate(res, 'signed_date');
  const endDate = dayParam(end_date);
  if (endDate === null) return badDate(res, 'end_date');
  if (signedDate && endDate && endDate < signedDate) return res.status(422).json({ error: 'end_date phải sau signed_date' });
  if (vendor_id != null) {
    const vendor = await db.prepare('SELECT id FROM vendors WHERE id = ? AND tenant_id = ?').getAsync(vendor_id, req.user.tenant_id);
    if (!vendor) return res.status(404).json({ error: 'Vendor not found' });
  }
  try {
    const r = await withAudit(req, {
      action: 'CREATE', resourceType: 'contract',
      context: { project_id: Number(req.params.id) },
      after: { contract_no, contract_name, vendor_id, signed_date: signedDate ?? null, total_value },
      note: `Tạo hợp đồng ${contract_no}`,
    }, async (client) => {
      // Chế độ luật suy từ ngày ký (9999cc): ký trước 01/7/2026 -> pre.
      const legalRegime = signedDate && signedDate < '2026-07-01' ? 'pre_2026_07' : 'post_2026_07';
      const ins = await client.query(
        `INSERT INTO contracts (project_id, vendor_id, contract_no, contract_name, signed_date, total_value, legal_regime, end_date) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
        [req.params.id, vendor_id || null, contract_no, contract_name || null, signedDate ?? null, totalValue, legalRegime, endDate ?? null]
      );
      return ins.rows[0];
    });
    res.json(r);
  } catch (e) {
    if (String(e.code) === '23505') return res.status(409).json({ error: 'contract_no already exists for this project' });
    res.status(e.status || 500).json(errorBody(e));
  }
});

// Contracts of one project for the Payment workspace.
router.get('/projects/:id/contracts', async (req, res) => {
  const db = getDb();
  const { limit, offset } = readPage(req.query, { defaultLimit: 500, maxLimit: 1000 });
  res.json(await db.prepare(
    'SELECT * FROM contracts WHERE project_id = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?'
  ).allAsync(req.params.id, limit, offset));
});

// Step 2: Create invoice in contract
router.post('/contracts/:id/invoices', async (req, res) => {
  const db = getDb();
  const { invoice_no, invoice_date, amount, vat_amount, status } = req.body || {};
  if (!invoice_no) return res.status(400).json({ error: 'invoice_no required' });
  if (tooLong(invoice_no, 100)) return res.status(400).json({ error: 'invoice_no must be ≤100 characters', code: 'INVALID_LENGTH' });
  const invoiceDate = dayParam(invoice_date);
  if (invoiceDate === null) return badDate(res, 'invoice_date');
  // `!amount` used to accept amount = -500 (truthy), which then became the
  // ceiling for every payment request on that invoice and made it unpayable.
  const invoiceAmount = moneyQ(amount);
  const vat = moneyQ(vat_amount || 0);
  if (invoiceAmount == null || invoiceAmount <= 0) return res.status(400).json({ error: 'amount must be > 0' });
  if (vat == null || vat < 0) return res.status(400).json({ error: 'vat_amount must be >= 0' });
  // amount là số chưa VAT: VAT không thể vượt chính số tiền hàng.
  if (toMicros(vat) > toMicros(invoiceAmount)) return res.status(422).json({ error: 'vat_amount cannot exceed amount' });
  try {
    const r = await withAudit(req, {
      action: 'CREATE', resourceType: 'invoice',
      context: { contract_id: Number(req.params.id) },
      after: { invoice_no, invoice_date: invoiceDate ?? null, amount: invoiceAmount, vat_amount: vat, status },
      note: `Tạo hóa đơn ${invoice_no} (${invoiceAmount}đ)`,
    }, async (client) => {
      // Lock the contract so the cumulative cap below cannot be raced, and so
      // invoicing can never silently exceed the signed contract value.
      const contract = await client.query(
        `SELECT id, total_value FROM contracts WHERE id = $1 FOR UPDATE`,
        [req.params.id]
      );
      if (!contract.rows[0]) throw Object.assign(new Error('Contract not found'), { status: 404 });
      const totalValue = Number(contract.rows[0].total_value || 0);
      const invoiced = await client.query(
        `SELECT COALESCE(SUM(amount), 0) AS s FROM invoices WHERE contract_id = $1`,
        [req.params.id]
      );
      if (totalValue > 0 && toMicros(invoiced.rows[0].s) + toMicros(invoiceAmount) > toMicros(totalValue)) {
        throw Object.assign(new Error('Tổng hóa đơn vượt quá giá trị hợp đồng'), { status: 422 });
      }
      const ins = await client.query(
        `INSERT INTO invoices (contract_id, invoice_no, invoice_date, amount, vat_amount, status) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [req.params.id, invoice_no, invoiceDate ?? null, invoiceAmount, vat, status || 'DRAFT']
      );
      return ins.rows[0];
    });
    res.json(r);
  } catch (e) {
    if (String(e.code) === '23505') return res.status(409).json({ error: 'invoice_no already exists for this contract' });
    res.status(e.status || 500).json(errorBody(e));
  }
});

// Step 3: Create payment request on invoice
router.post('/invoices/:id/payment-requests', async (req, res) => {
  const db = getDb();
  const { request_no, request_date, amount, retention_amount, retention_due_date, due_date, notes, kind: kindRaw } = req.body || {};
  // kind (9999cl): mặc định PROGRESS cho caller cũ không gửi. RETENTION_RELEASE
  // không tạo qua đây được — release đi qua POST /payment-requests/:id/retention/release
  // sau khi PAID; tạo PR tay loại này sẽ đếm trùng bảo lưu đã giữ.
  const kind = kindRaw == null || String(kindRaw).trim() === '' ? 'PROGRESS' : String(kindRaw).trim().toUpperCase();
  if (!['PROGRESS', 'ADVANCE', 'RETENTION_RELEASE'].includes(kind)) {
    return res.status(422).json({ error: `kind không hợp lệ: ${kindRaw}`, code: 'INVALID_KIND' });
  }
  if (kind === 'RETENTION_RELEASE') {
    return res.status(422).json({
      error: 'Không tạo payment request loại RETENTION_RELEASE tại đây; giải phóng bảo lưu qua POST /api/payment-requests/:id/retention/release sau khi PAID',
      code: 'RETENTION_RELEASE_VIA_ENDPOINT',
    });
  }
  if (!request_no || !amount) return res.status(400).json({ error: 'request_no and amount required' });
  if (tooLong(request_no, 100)) return res.status(400).json({ error: 'request_no must be ≤100 characters', code: 'INVALID_LENGTH' });
  const requestDate = dayParam(request_date);
  const retentionDueDate = dayParam(retention_due_date);
  const dueDate = dayParam(due_date);
  if (requestDate === null) return badDate(res, 'request_date');
  if (retentionDueDate === null) return badDate(res, 'retention_due_date');
  if (dueDate === null) return badDate(res, 'due_date');
  const requestAmount = moneyQ(amount);
  const retention = moneyQ(retention_amount || 0);
  if (requestAmount == null || requestAmount <= 0) return res.status(400).json({ error: 'amount must be > 0' });
  if (retention == null || retention < 0) return res.status(400).json({ error: 'retention_amount must be >= 0' });
  const invoice = await db.prepare(
    `SELECT i.amount, i.invoice_date, i.contract_id, c.legal_regime
     FROM invoices i JOIN contracts c ON c.id = i.contract_id WHERE i.id = ?`,
  ).getAsync(req.params.id);
  if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
  if (toMicros(requestAmount) + toMicros(retention) > toMicros(invoice.amount)) {
    return res.status(422).json({ error: 'amount + retention_amount cannot exceed invoice amount' });
  }
  // P0-2: hợp đồng hậu-01/7/2026 có đồng hồ 14 ngày làm việc từ mốc neo
  // (request_date, thiếu thì invoice_date); hạn client gửi bị ghi đè. Chế độ
  // pre giữ hạn nhập tay như cũ. due_basis_date chụp mốc neo để giải thích
  // hạn sau này (lib/payment-due.js).
  const legalRegime = invoice.legal_regime === 'pre_2026_07' ? 'pre_2026_07' : 'post_2026_07';
  let effectiveDueDate = dueDate ?? null;
  let dueBasisDate = null;
  if (legalRegime === 'post_2026_07') {
    // Thiếu cả hai ngày neo: neo = hôm nay nghiệp vụ — chế độ post không bao
    // giờ giữ hạn client gửi (lách đồng hồ bằng cách bỏ trống ngày).
    const anchor = requestDate ?? dateOnly(invoice.invoice_date) ?? businessToday();
    effectiveDueDate = await computeContractDueDate(db, { anchorDate: anchor, tenantId: req.user.tenant_id });
    dueBasisDate = anchor;
  }
  try {
    const r = await withAudit(req, {
      action: 'CREATE', resourceType: 'payment_request',
      context: { invoice_id: Number(req.params.id) },
      after: { request_no, request_date: requestDate ?? null, amount: requestAmount, retention_amount: retention, retention_due_date: retentionDueDate ?? null, due_date: effectiveDueDate, due_basis_date: dueBasisDate, legal_regime: legalRegime, kind },
      note: `Tạo yêu cầu thanh toán ${request_no}`,
    }, async (client) => {
      // Serialize request creation per invoice. Individual requests may be
      // partial, but their active net + retention total cannot exceed the
      // invoice value. The lock prevents two concurrent requests from both
      // passing the same cumulative check.
      // ADVANCE: khoá contract TRƯỚC invoice (thứ tự contract->invoice). Đường
      // chi chỉ khoá invoice, tạo hoá đơn chỉ khoá contract — không vòng khoá.
      // Trần tạm ứng (9999cl) tính trên toàn hợp đồng qua mọi hoá đơn, bằng
      // micros, ngay dưới khoá contract nên hai đợt tạm ứng song song không
      // cùng lọt qua.
      let lockedContract = null;
      if (kind === 'ADVANCE') {
        const contractLock = await client.query(
          'SELECT id, total_value, legal_regime FROM contracts WHERE id = $1 FOR UPDATE',
          [invoice.contract_id],
        );
        if (!contractLock.rows[0]) throw Object.assign(new Error('Contract not found'), { status: 404 });
        lockedContract = contractLock.rows[0];
      }
      const lockedInvoice = await client.query(
        'SELECT amount FROM invoices WHERE id = $1 FOR UPDATE',
        [req.params.id],
      );
      if (!lockedInvoice.rows[0]) throw Object.assign(new Error('Invoice not found'), { status: 404 });
      const activeTotal = await client.query(
        `SELECT COALESCE(SUM(amount + COALESCE(retention_amount, 0)), 0) AS total
         FROM payment_requests
         WHERE invoice_id = $1 AND status IN ('PENDING', 'SUBMITTED', 'APPROVED', 'PAID')`,
        [req.params.id],
      );
      const invoiceAmount = Number(lockedInvoice.rows[0].amount);
      if (toMicros(activeTotal.rows[0].total) + toMicros(requestAmount) + toMicros(retention) > toMicros(invoiceAmount)) {
        throw Object.assign(new Error('active payment requests exceed invoice amount'), { status: 422 });
      }
      if (kind === 'ADVANCE' && lockedContract) {
        // total_value null/0: không có mốc tính trần — bỏ qua trần (ghi chú
        // 9999cl), trần hoá đơn ở trên vẫn áp.
        const totalValue = Number(lockedContract.total_value || 0);
        if (totalValue > 0) {
          const capPct = lockedContract.legal_regime === 'pre_2026_07' ? 50 : 30;
          const advanceTotal = await client.query(
            `SELECT COALESCE(SUM(pr.amount + COALESCE(pr.retention_amount, 0)), 0) AS total
             FROM payment_requests pr JOIN invoices i ON i.id = pr.invoice_id
             WHERE i.contract_id = $1 AND pr.kind = 'ADVANCE' AND pr.status IN ('PENDING', 'SUBMITTED', 'APPROVED', 'PAID')`,
            [invoice.contract_id],
          );
          const existingMicros = toMicros(advanceTotal.rows[0]?.total || 0);
          const thisMicros = toMicros(requestAmount) + toMicros(retention);
          // So chéo ×100 thay vì chia trần cho 100: không làm tròn trần.
          if ((existingMicros + thisMicros) * 100 > capPct * toMicros(totalValue)) {
            const capAmount = fromMicros(Math.round((toMicros(totalValue) * capPct) / 100));
            throw Object.assign(
              new Error(`Tổng tạm ứng vượt trần ${capPct}% giá trị hợp đồng (trần ${capAmount}đ; đã có ${fromMicros(existingMicros)}đ, đợt này ${fromMicros(thisMicros)}đ)`),
              { status: 422, code: 'ADVANCE_CAP_EXCEEDED' },
            );
          }
        }
      }
      const ins = await client.query(
        `INSERT INTO payment_requests (invoice_id, request_no, request_date, amount, retention_amount, retention_due_date, due_date, due_basis_date, kind, status, retention_status, notes, created_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'PENDING', $10, $11, now(), $12) RETURNING *`,
        [req.params.id, request_no, requestDate ?? null, requestAmount, retention, retentionDueDate ?? null, effectiveDueDate ?? null, dueBasisDate, kind,
          retention > 0 ? 'PENDING' : 'NOT_APPLICABLE', notes || null, req.user.id]
      );
      return ins.rows[0];
    });
    res.json(r);
  } catch (e) {
    // preq_invoice_no_idx = UNIQUE(invoice_id, request_no): the client retried a
    // request number that already exists on this invoice. That is a conflict the
    // caller can fix, not a server fault (it used to surface as a raw 500).
    if (String(e.code) === '23505' && (!e.constraint || e.constraint === 'preq_invoice_no_idx')) {
      return res.status(409).json({
        error: `request_no '${request_no}' đã tồn tại cho hóa đơn này`,
        code: 'DUPLICATE_REQUEST_NO',
      });
    }
    res.status(e.status || 500).json(errorBody(e));
  }
});

router.get('/invoices/:id/payment-requests', async (req, res) => {
  const db = getDb();
  res.json(await db.prepare('SELECT * FROM payment_requests WHERE invoice_id = ? ORDER BY due_date ASC').allAsync(req.params.id));
});

// Invoices of one contract (legacy per-contract loader).
router.get('/contracts/:id/invoices', async (req, res) => {
  const db = getDb();
  res.json(await db.prepare('SELECT * FROM invoices WHERE contract_id = ? ORDER BY invoice_date ASC').allAsync(req.params.id));
});

// All invoices of a project in ONE query (Payment tab bulk load — replaces N+1 fan-out).
router.get('/projects/:id/invoices', async (req, res) => {
  const db = getDb();
  const { limit, offset } = readPage(req.query, { defaultLimit: 500, maxLimit: 1000 });
  const params = [req.params.id, limit, offset];
  res.json(await db.prepare(
    `SELECT i.*, c.contract_no FROM invoices i
     JOIN contracts c ON c.id = i.contract_id
     WHERE c.project_id = $1 ORDER BY i.invoice_date ASC, i.id ASC LIMIT $2 OFFSET $3`
  ).allAsync(...params));
});

// Project-scoped payment-request queue (joins the contract→invoice chain)
router.get('/projects/:id/payment-requests', async (req, res) => {
  const db = getDb();
  const { status } = req.query;
  const where = ['c.project_id = $1'];
  const params = [req.params.id];
  let i = 2;
  if (status) { where.push(`pr.status = $${i++}`); params.push(status); }
  const { limit, offset } = readPage(req.query, { maxLimit: 500 });
  const clause = where.join(' AND ');
  params.push(limit, offset);
  const rows = await db.prepare(
    `SELECT pr.*, i.contract_id, i.invoice_no, c.contract_no FROM payment_requests pr
     JOIN invoices i ON i.id = pr.invoice_id
     JOIN contracts c ON c.id = i.contract_id
     WHERE ${clause} ORDER BY pr.due_date ASC LIMIT $${i++} OFFSET $${i}`
  ).allAsync(...params);
  // Bản đếm phải có **cùng** các JOIN: điều kiện lọc dùng bí danh `c` ( của
  // `contracts`), nên đếm mà thiếu JOIN thì Postgres báo "missing FROM-clause" và
  // cả route trả 500. Sai này làm hỏng cả màn `Thanh toán`, không chỉ số đếm.
  const [{ total }] = await db.prepare(
    `SELECT count(*)::int AS total FROM payment_requests pr
     JOIN invoices i ON i.id = pr.invoice_id
     JOIN contracts c ON c.id = i.contract_id
     WHERE ${clause}`
  ).allAsync(...params.slice(0, -2));
  withTotal(res, total);
  res.json(rows);
});

// T13: summary toàn dự án cho KPI — cùng scope JOIN/bộ lọc/tenant/member với
// queue (không bao giờ page.length). Amount NULL đếm riêng + reason, không 0;
// SUM 0 chỉ khi có dòng xác nhận. REJECTED ngoài pending/overdue.
router.get('/projects/:id/payment-requests/summary', async (req, res) => {
  try {
    const db = getDb();
    const { status } = req.query;
    const where = ['c.project_id = $1'];
    const params = [req.params.id];
    if (status) { where.push('pr.status = $2'); params.push(status); }
    const clause = where.join(' AND ');
    const rows = await db.prepare(
      `SELECT pr.status,
        count(*)::int AS count,
        count(*) FILTER (WHERE pr.amount IS NULL)::int AS unknown_count,
        count(*) FILTER (WHERE pr.amount IS NOT NULL)::int AS known_count,
        COALESCE(SUM(pr.amount) FILTER (WHERE pr.amount IS NOT NULL), 0)::float AS known_sum
       FROM payment_requests pr
       JOIN invoices i ON i.id = pr.invoice_id
       JOIN contracts c ON c.id = i.contract_id
       WHERE ${clause} GROUP BY pr.status`
    ).allAsync(...params);
    const byStatus = Object.fromEntries(rows.map((r) => [r.status, r]));
    const bucket = (statuses, label) => {
      const parts = statuses.map((s) => byStatus[s]).filter(Boolean);
      const count = parts.reduce((n, p) => n + p.count, 0);
      const unknown = parts.reduce((n, p) => n + p.unknown_count, 0);
      const known = parts.reduce((n, p) => n + p.known_count, 0);
      const sum = parts.reduce((n, p) => n + Number(p.known_sum), 0);
      return {
        statuses, count,
        amount: known > 0 ? sum : null,
        unknown_amount: unknown,
        known_count: known,
        reason: count === 0
          ? `No ${label} requests in scope`
          : unknown > 0
            ? `${unknown} request(s) with unknown amount excluded from sum; sum covers ${known} known`
            : `Sum over ${known} known amount(s)`,
      };
    };
    const overdueStatuses = status && !['PENDING', 'SUBMITTED', 'APPROVED'].includes(status) ? [] : null;
    const overdueWhere = overdueStatuses === null
      ? [...where, "pr.status IN ('PENDING','SUBMITTED','APPROVED')", 'pr.due_date IS NOT NULL', `pr.due_date < ${BUSINESS_TODAY_SQL}`]
      : [...where, 'FALSE'];
    const overdue = await db.prepare(
      `SELECT count(*)::int AS count,
        count(*) FILTER (WHERE pr.amount IS NULL)::int AS unknown_count,
        count(*) FILTER (WHERE pr.amount IS NOT NULL)::int AS known_count,
        COALESCE(SUM(pr.amount) FILTER (WHERE pr.amount IS NOT NULL), 0)::float AS known_sum
       FROM payment_requests pr
       JOIN invoices i ON i.id = pr.invoice_id
       JOIN contracts c ON c.id = i.contract_id
       WHERE ${overdueWhere.join(' AND ')}`
    ).allAsync(...params);
    const od = overdue[0] || { count: 0, unknown_count: 0, known_count: 0, known_sum: 0 };
    res.json({
      project_id: Number(req.params.id),
      filters: { status: status || null },
      buckets: {
        requested: bucket(['PENDING', 'SUBMITTED'], 'requested'),
        approved: bucket(['APPROVED'], 'approved'),
        paid: bucket(['PAID'], 'paid'),
        rejected: bucket(['REJECTED'], 'rejected'),
        overdue: {
          statuses: ['PENDING', 'SUBMITTED', 'APPROVED'],
          count: od.count,
          amount: od.known_count > 0 ? Number(od.known_sum) : null,
          unknown_amount: od.unknown_count,
          known_count: od.known_count,
          reason: od.count === 0
            ? 'No overdue requests in scope'
            : od.unknown_count > 0
              ? `${od.unknown_count} overdue request(s) with unknown amount excluded from sum`
              : `Sum over ${od.known_count} known amount(s); due_date passed, not PAID/REJECTED`,
        },
      },
    });
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

// Payments of one project. Kept separate from payment_requests so the Payment
// screen can show cumulative paid and retention amounts without N+1 requests.
router.get('/projects/:id/payments', async (req, res) => {
  const db = getDb();
  const { limit, offset } = readPage(req.query, { defaultLimit: 1000, maxLimit: 2000 });
  res.json(await db.prepare(
    'SELECT * FROM payments WHERE project_id = ? ORDER BY id DESC LIMIT ? OFFSET ?'
  ).allAsync(req.params.id, limit, offset));
});

// ---- AR (phải thu từ CĐT): Mid=read, Enterprise=full. Small gets 403. ----
router.get('/projects/:id/ar-contracts', requireFeature('ar-read'), async (req, res) => {
  const db = getDb();
  res.json(await db.prepare(
    'SELECT * FROM ar_contracts WHERE project_id = ? ORDER BY ordinal NULLS LAST, id'
  ).allAsync(req.params.id));
});

router.get('/projects/:id/ar-lines', requireFeature('ar-read'), async (req, res) => {
  const db = getDb();
  const { sheet } = req.query;
  const where = ['project_id = $1'];
  const params = [req.params.id];
  if (sheet) { where.push('source_sheet = $2'); params.push(sheet); }
  res.json(await db.prepare(
    `SELECT * FROM ar_lines WHERE ${where.join(' AND ')} ORDER BY ordinal NULLS LAST, id LIMIT 2000`
  ).allAsync(...params));
});

// Update PR (APPROVE / REJECT)
router.get('/payment-requests/:id', async (req, res) => {
  const db = getDb();
  const r = await db.prepare('SELECT * FROM payment_requests WHERE id = ?').getAsync(req.params.id);
  if (!r) return res.status(404).json({ error: 'Not found' });
  res.json(r);
});

router.put('/payment-requests/:id', requireRole('admin', 'accounting', 'pm', 'pmo'), async (req, res) => {
  const db = getDb();
  const { status, notes } = req.body || {};
  if (!['PENDING', 'SUBMITTED', 'APPROVED', 'REJECTED'].includes(status)) {
    if (status === 'PAID') return res.status(422).json({ error: 'Dùng POST /payment-requests/:id/payments để ghi PAID' });
    return res.status(400).json({ error: 'invalid status' });
  }
  const old = await db.prepare('SELECT * FROM payment_requests WHERE id = ?').getAsync(req.params.id);
  if (!old) return res.status(404).json({ error: 'Not found' });
  // Bốn mắt chuỗi tiền: người tạo PR không tự duyệt được (admin/CEO miễn trừ).
  if (status === 'APPROVED' && old.created_by != null && Number(old.created_by) === Number(req.user.id)
    && req.user.role !== 'admin' && !req.user.is_ceo) {
    return res.status(403).json({ error: 'Người tạo yêu cầu thanh toán không thể tự duyệt', code: 'SELF_APPROVAL_FORBIDDEN' });
  }
  const t = checkTransition('payment_request', old.status, status);
  if (!t.ok) return res.status(422).json({ error: t.error });
  try {
    await withAudit(req, {
      action: status === 'APPROVED' ? 'APPROVE' : status === 'REJECTED' ? 'REJECT' : 'STATUS_CHANGE',
      resourceType: 'payment_request', resourceId: Number(req.params.id),
      context: { invoice_id: old.invoice_id },
      before: old,
      after: { ...old, status, notes },
      fieldChanges: [{ field: 'status', from: old.status, to: status }],
      note: `${old.status} → ${status}: ${notes || ''}`,
    }, async (client) => {
      if (old.status === 'REJECTED' && (status === 'PENDING' || status === 'SUBMITTED')) {
        // Tái kích hoạt PR ADVANCE cũng phải qua trần tạm ứng toàn hợp đồng
        // (verify HIGH: nếu không, reject -> tạo đợt mới đầy trần -> reactivate
        // sẽ vượt trần xuyên hoá đơn). Khoá contract trước invoice như đường tạo.
        if (old.kind === 'ADVANCE') {
          const invRef = (await client.query('SELECT contract_id FROM invoices WHERE id = $1', [old.invoice_id])).rows[0];
          if (invRef) {
            const contract = (await client.query(
              'SELECT total_value, legal_regime FROM contracts WHERE id = $1 FOR UPDATE', [invRef.contract_id],
            )).rows[0];
            const totalValue = Number(contract?.total_value || 0);
            if (contract && totalValue > 0) {
              const capPct = contract.legal_regime === 'pre_2026_07' ? 50 : 30;
              const advanceTotal = await client.query(
                `SELECT COALESCE(SUM(pr.amount + COALESCE(pr.retention_amount, 0)), 0) AS total
                 FROM payment_requests pr JOIN invoices i ON i.id = pr.invoice_id
                 WHERE i.contract_id = $1 AND pr.kind = 'ADVANCE' AND pr.id <> $2
                   AND pr.status IN ('PENDING', 'SUBMITTED', 'APPROVED', 'PAID')`,
                [invRef.contract_id, old.id],
              );
              const existingMicros = toMicros(advanceTotal.rows[0]?.total || 0);
              const thisMicros = toMicros(old.amount || 0) + toMicros(old.retention_amount || 0);
              if ((existingMicros + thisMicros) * 100 > capPct * toMicros(totalValue)) {
                throw Object.assign(new Error('active advance requests exceed contract advance cap'), { status: 422, code: 'ADVANCE_CAP_EXCEEDED' });
              }
            }
          }
        }
        const invoice = await client.query('SELECT amount FROM invoices WHERE id = $1 FOR UPDATE', [old.invoice_id]);
        const active = await client.query(
          `SELECT COALESCE(SUM(amount + COALESCE(retention_amount, 0)), 0) AS total
           FROM payment_requests
           WHERE invoice_id = $1 AND id <> $2 AND status IN ('PENDING', 'SUBMITTED', 'APPROVED', 'PAID')`,
          [old.invoice_id, old.id],
        );
        const totalMicros = toMicros(active.rows[0]?.total || 0) + toMicros(old.amount || 0) + toMicros(old.retention_amount || 0);
        if (totalMicros > toMicros(invoice.rows[0]?.amount || 0)) {
          throw Object.assign(new Error('active payment requests exceed invoice amount'), { status: 422 });
        }
      }
      const changed = await client.query(
        `UPDATE payment_requests SET status = $1::workflow_status, approved_by = CASE WHEN $1::workflow_status = 'APPROVED' THEN $2::int ELSE approved_by END, approved_date = CASE WHEN $1::workflow_status = 'APPROVED' THEN now() ELSE approved_date END, notes = COALESCE($3, notes) WHERE id = $4 AND status = $5::workflow_status`,
        [status, req.user.id, notes, req.params.id, old.status]
      );
      if (changed.rowCount !== 1) {
        throw Object.assign(new Error('Payment request đã được cập nhật bởi phiên khác'), { status: 409 });
      }
      return { ok: true };
    });
    if (status === 'APPROVED' || status === 'REJECTED') {
      // The business transaction is already committed. Notification and ERP
      // delivery are best-effort and must not turn a successful approval into
      // an HTTP 500 response.
      try {
        const { emitDecision } = await import('../lib/events.js');
        const proj = await db.prepare(
          `SELECT c.project_id FROM payment_requests pr JOIN invoices i ON i.id = pr.invoice_id JOIN contracts c ON c.id = i.contract_id WHERE pr.id = ?`
        ).getAsync(req.params.id);
        await emitDecision(db, req.user.tenant_id, { kind: 'payment_request', id: Number(req.params.id), label: old.request_no, decision: status, projectId: proj?.project_id ?? null });
        const { emitWebhook } = await import('../lib/erp-webhook.js');
        await emitWebhook(req.user.tenant_id, `payment_request.${status.toLowerCase()}`, {
          payment_request_id: Number(req.params.id), request_no: old.request_no, project_id: proj?.project_id ?? null,
        });
      } catch (e) {
        console.warn(`[payment] post-commit notification failed for ${req.params.id}: ${e.message}`);
      }
    }
    res.json({ ok: true, id: req.params.id, status });
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

// Step 4: Create payment (thanh toán thật) — chỉ khi PR APPROVED
router.post('/payment-requests/:id/payments', requireRole('admin', 'accounting'), async (req, res) => {
  const db = getDb();
  const pr = await db.prepare(`
    SELECT pr.*, i.contract_id, i.invoice_no, i.vat_amount AS invoice_vat_amount,
           c.project_id, c.vendor_id, c.contract_no
    FROM payment_requests pr
    JOIN invoices i ON i.id = pr.invoice_id
    JOIN contracts c ON c.id = i.contract_id
    WHERE pr.id = ?
  `).getAsync(req.params.id);
  if (!pr) return res.status(404).json({ error: 'Not found' });
  // Idempotency-Key (tùy chọn, ≤64 ký tự): replay cùng key trả về payment cũ
  // NGAY CẢ khi PR đã PAID — check này phải đứng trước check APPROVED, nếu
  // không retry sau khi chi thành công sẽ dính 422 thay vì nhận lại dòng cũ.
  const rawIdemKey = String(req.headers['idempotency-key'] || '').trim();
  if (rawIdemKey.length > 64) return res.status(400).json({ error: 'Idempotency-Key must be ≤64 characters' });
  const idemKey = rawIdemKey || null;
  if (idemKey) {
    const prev = await db.prepare('SELECT * FROM payments WHERE idempotency_key = ? AND project_id = ?').getAsync(idemKey, pr.project_id);
    if (prev) {
      if (Number(prev.payment_request_id) === Number(pr.id)) return res.json(prev);
      return res.status(409).json({ error: 'Idempotency-Key đã dùng cho payment request khác', code: 'IDEMPOTENCY_KEY_REUSED' });
    }
  }
  if (pr.status === 'PAID') {
    return res.status(409).json({ error: 'Payment request đã được chi bởi một phiên khác' });
  }
  if (pr.status !== 'APPROVED') {
    return res.status(422).json({ error: `Payment request phải APPROVED mới chi được. Hiện tại: ${pr.status}` });
  }
  const { paid_date, retention_held, vat_paid, paid_method, notes } = req.body || {};
  const paidAmount = moneyQ(req.body?.paid_amount);
  const retentionHeld = Object.prototype.hasOwnProperty.call(req.body || {}, 'retention_held')
    ? moneyQ(retention_held || 0)
    : Number(pr.retention_amount || 0);
  const retentionDueDateInput = Object.prototype.hasOwnProperty.call(req.body || {}, 'retention_due_date')
    ? (req.body.retention_due_date || null)
    : (pr.retention_due_date || null);
  const retentionDueDate = dayParam(retentionDueDateInput);
  if (retentionDueDate === null) return badDate(res, 'retention_due_date');
  const vatPaid = moneyQ(vat_paid || 0);
  const requestAmount = Number(pr.amount || 0);
  if (paidAmount == null || paidAmount <= 0 || toMicros(paidAmount) > toMicros(requestAmount)) {
    return res.status(400).json({ error: `paid_amount must be in (0, ${requestAmount}]` });
  }
  if (Math.abs(paidAmount - requestAmount) > 0.005) {
    return res.status(422).json({
      error: 'paid_amount must equal the approved request amount; create a separate request for each installment',
    });
  }
  const declaredRetention = Number(pr.retention_amount || 0);
  if (retentionHeld == null || toMicros(retentionHeld) < 0 || toMicros(retentionHeld) > toMicros(declaredRetention)) {
    return res.status(400).json({ error: 'retention_held must be within the request retention amount' });
  }
  if (toMicros(declaredRetention) > 0 && toMicros(retentionHeld) !== toMicros(declaredRetention)) {
    return res.status(400).json({ error: 'retention_held must equal the request retention amount' });
  }
  if (vatPaid == null || vatPaid < 0) return res.status(400).json({ error: 'vat_paid must be >= 0' });
  if (tooLong(paid_method, 50)) return res.status(400).json({ error: 'paid_method must be ≤50 characters', code: 'INVALID_LENGTH' });
  const paidDate = instantParam(paid_date);
  if (paidDate === null) return badDate(res, 'paid_date');
  const paidAt = (paidDate || new Date()).toISOString();
  try {
    const r = await withAudit(req, {
      action: 'CREATE', resourceType: 'payment',
      context: { project_id: pr.project_id, contract_id: pr.contract_id, invoice_id: pr.invoice_id, payment_request_id: Number(req.params.id) },
      after: { paid_amount: paidAmount, paid_date: paidAt, paid_method },
      note: `Thanh toán ${paidAmount}đ (request ${pr.request_no})`,
    }, async (client) => {
      // Claim APPROVED→PAID before inserting the ledger row. A concurrent loser
      // blocks on this row, then rolls back without attempting another insert.
      const upd = await client.query(
        `UPDATE payment_requests SET status = 'PAID' WHERE id = $1 AND status = 'APPROVED'`,
        [pr.id]
      );
      if (upd.rowCount !== 1) {
        // Same Idempotency-Key sent twice: the loser blocks on the row lock at
        // UPDATE, the winner commits, and only then rowCount becomes 0. Re-read
        // the key INSIDE this transaction (READ COMMITTED sees the commit) and
        // replay the existing payment instead of reporting a conflict.
        if (idemKey) {
          const prev = await client.query('SELECT * FROM payments WHERE idempotency_key = $1 AND project_id = $2', [idemKey, pr.project_id]);
          if (prev.rows[0]) {
            if (Number(prev.rows[0].payment_request_id) === Number(pr.id)) {
              // withAudit always writes an audit row after the callback returns.
              // Escape with a tagged error so a replay leaves no second audit
              // row; the (empty) transaction rolls back and the outer catch
              // answers 200 with the payment that already exists.
              throw Object.assign(new Error('idempotent replay'), { replayPayment: prev.rows[0] });
            }
            throw Object.assign(new Error('Idempotency-Key đã dùng cho payment request khác'), { status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });
          }
        }
        throw Object.assign(new Error('Payment request đã được chi bởi phiên khác (concurrent pay)'), { status: 409 });
      }
      // Trần VAT tích lũy theo hóa đơn (khoá invoice): vat_paid của mọi đợt
      // không vượt vat_amount của hóa đơn; cột vat_amount ghi đúng số VAT của
      // đợt này (vatPaid) thay vì toàn bộ VAT hóa đơn lặp lại mỗi payment.
      const invLock = await client.query('SELECT vat_amount FROM invoices WHERE id = $1 FOR UPDATE', [pr.invoice_id]);
      const vatSoFar = await client.query(
        `SELECT COALESCE(SUM(pay.vat_paid), 0) AS s FROM payments pay
          JOIN payment_requests pr2 ON pr2.id = pay.payment_request_id
         WHERE pr2.invoice_id = $1`, [pr.invoice_id],
      );
      if (toMicros(vatSoFar.rows[0]?.s || 0) + toMicros(vatPaid) > toMicros(invLock.rows[0]?.vat_amount || 0)) {
        throw Object.assign(new Error('vat_paid tích lũy vượt VAT của hóa đơn'), { status: 422 });
      }
      const ins = await client.query(
        `INSERT INTO payments (project_id, payment_request_id, vendor_id, contract_no, invoice_no, amount, paid_amount, retention_amount, retention_held, vat_amount, vat_paid, due_date, paid_at, paid_method, status, notes, idempotency_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'PAID', $15, $16) RETURNING *`,
        [pr.project_id, pr.id, pr.vendor_id, pr.contract_no, pr.invoice_no, pr.amount, paidAmount, pr.retention_amount, retentionHeld, vatPaid, vatPaid, pr.due_date || null, paidAt, paid_method || null, notes, idemKey]
      );
      await client.query(
        `UPDATE payment_requests
         SET retention_status = $1, retention_due_date = $2
         WHERE id = $3`,
        [retentionHeld > 0 ? 'PENDING' : 'NOT_APPLICABLE', retentionDueDate, pr.id]
      );
      return ins.rows[0];
    });
    res.status(201).json(r);
  } catch (e) {
    if (e.replayPayment) return res.json(e.replayPayment);
    // 23505 = thua race ở UNIQUE DB (payment_request_id hoặc idempotency_key):
    // replay cùng key → trả payment cũ 200; còn lại 409 để client không retry mù.
    if (String(e.code) === '23505') {
      if (idemKey) {
        const prev = await db.prepare('SELECT * FROM payments WHERE idempotency_key = ? AND project_id = ?').getAsync(idemKey, pr.project_id);
        if (prev && Number(prev.payment_request_id) === Number(pr.id)) return res.json(prev);
        if (prev) return res.status(409).json({ error: 'Idempotency-Key đã dùng cho payment request khác', code: 'IDEMPOTENCY_KEY_REUSED' });
      }
      return res.status(409).json({ error: 'Payment đã tồn tại cho request này (duplicate)' });
    }
    res.status(e.status || 500).json(errorBody(e));
  }
});

// Release all or part of the retention held by the payment ledger row.
router.post('/payment-requests/:id/retention/release', requireRole('admin', 'accounting'), async (req, res) => {
  const db = getDb();
  const before = await db.prepare('SELECT * FROM payment_requests WHERE id = ?').getAsync(req.params.id);
  if (!before) return res.status(404).json({ error: 'Not found' });
  if (before.status !== 'PAID') return res.status(422).json({ error: 'Chỉ release retention sau khi payment đã PAID' });
  if (before.retention_status === 'NOT_APPLICABLE') return res.status(422).json({ error: 'Payment request không giữ retention' });
  if (before.retention_status === 'RELEASED') return res.status(409).json({ error: 'Retention đã được release' });
  const amount = moneyQ(req.body?.released_amount);
  if (amount == null || amount <= 0) return res.status(400).json({ error: 'released_amount must be > 0' });
  const releasedAt = instantParam(req.body?.released_at);
  if (releasedAt === null) return badDate(res, 'released_at');
  const releasedInstant = (releasedAt || new Date()).toISOString();
  try {
    const row = await withAudit(req, {
      action: 'RELEASE_RETENTION', resourceType: 'payment_request', resourceId: Number(before.id),
      context: { retention_amount: amount },
      before: { retention_status: before.retention_status, released: before.retention_released_amount },
      after: { released: fromMicros(toMicros(before.retention_released_amount) + toMicros(amount)), at: releasedInstant },
      note: `Release retention ${amount} cho ${before.request_no}`,
    }, async (client) => {
      const locked = await client.query('SELECT * FROM payment_requests WHERE id = $1 FOR UPDATE', [before.id]);
      const pr = locked.rows[0];
      if (!pr || pr.retention_status === 'RELEASED') throw Object.assign(new Error('Retention đã được release'), { status: 409 });
      const pay = await client.query(
        `SELECT * FROM payments WHERE payment_request_id = $1 ORDER BY id DESC LIMIT 1 FOR UPDATE`,
        [before.id]
      );
      const payment = pay.rows[0];
      if (!payment) throw Object.assign(new Error('Chưa có payment ledger để release retention'), { status: 422 });
      const heldMicros = toMicros(payment.retention_held);
      const releasedMicros = toMicros(pr.retention_released_amount);
      const amountMicros = toMicros(amount);
      const remainingMicros = heldMicros - releasedMicros;
      if (amountMicros > remainingMicros) throw Object.assign(new Error(`released_amount vượt số retention còn giữ (${fromMicros(remainingMicros)})`), { status: 422 });
      const nextReleasedMicros = releasedMicros + amountMicros;
      const nextReleased = fromMicros(nextReleasedMicros);
      const fullyReleased = nextReleasedMicros >= heldMicros;
      const lifecycle = checkLifecycle('retention', pr.retention_status || 'PENDING', fullyReleased ? 'RELEASED' : 'PENDING');
      if (!lifecycle.ok) throw Object.assign(new Error(lifecycle.error), { status: 409 });
      await client.query(
        `UPDATE payments
         SET retention_released_amount = $1, retention_released_at = $2
         WHERE id = $3`,
        [nextReleased, releasedInstant, payment.id]
      );
      const updated = await client.query(
        `UPDATE payment_requests
         SET retention_status = $1::varchar, retention_released_amount = $2,
             retention_released_at = CASE WHEN $1::varchar = 'RELEASED' THEN $3::timestamptz ELSE retention_released_at END,
             retention_released_by = CASE WHEN $1::varchar = 'RELEASED' THEN $4::int ELSE retention_released_by END
         WHERE id = $5 RETURNING *`,
        [fullyReleased ? 'RELEASED' : 'PENDING', nextReleased, releasedInstant, req.user.id, pr.id]
      );
      return updated.rows[0];
    });
    res.json(row);
  } catch (e) { res.status(e.status || 500).json(errorBody(e)); }
});

export default router;
