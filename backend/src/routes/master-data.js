// Master data — generic CRUD cho vendors, subcontractors, suppliers, workers, teams, cost_codes
// Cú pháp: GET /api/master-data/:resource trả về list, POST để tạo mới

import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { getDb } from '../db/index.js';
import { withAudit } from '../lib/with-audit.js';
import { enc, dec } from '../lib/crypto.js';
import { errorBody } from '../lib/error-body.js';
import { readPage, withTotal } from '../lib/pagination.js';
import { intParam } from '../lib/params.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);
router.use(permissionMiddleware);

const TABLES = {
  vendors: 'vendors',
  subcontractors: 'subcontractors',
  suppliers: 'suppliers',
  workers: 'workers',
  teams: 'teams',
  cost_codes: 'cost_codes',
  resources: 'resources',
  business_processes: 'business_processes',
  'business-processes': 'business_processes',
  departments: 'departments',
};

// Explicit create columns per table. System-owned identity and timestamps are
// never accepted from a request body; this prevents sequence drift and tenant
// spoofing without relying on a permissive column-name regex.
const CREATABLE_COLUMNS = {
  vendors: ['code', 'name', 'tax_id', 'contact', 'category', 'status', 'legacy_code'],
  subcontractors: ['name', 'capability_summary', 'status', 'is_internal_team', 'source_sheet'],
  suppliers: ['name', 'system', 'category', 'contact', 'status', 'source_sheet', 'past_projects', 'location', 'price_rating', 'quality_rating', 'warranty_rating'],
  workers: ['code', 'full_name', 'team_id', 'phone', 'role', 'status', 'legacy_code'],
  teams: ['code', 'name', 'lead_worker_id', 'status', 'legacy_code'],
  cost_codes: ['code', 'name', 'category', 'unit', 'unit_price', 'status'],
  resources: ['code', 'name', 'type', 'status'],
  business_processes: ['code', 'name_vi', 'name_en'],
  departments: ['code', 'name_vi', 'parent_id'],
};

router.get('/:resource', async (req, res) => {
  const table = TABLES[req.params.resource];
  if (!table) return res.status(404).json({ error: `Unknown resource: ${req.params.resource}` });
  const db = getDb();
  // Trước đây là `LIMIT 500` cứng: dòng 501 biến mất mà client không có cách
  // nào biết. Giữ trần 500 (màn cũ không đổi hành vi) nhưng nhận `offset` và
  // trả tổng số dòng ở `X-Total-Count` để phân trang được thật.
  const { limit, offset } = readPage(req.query, { defaultLimit: 500, maxLimit: 500 });
  // departments is tenant-scoped (chains resolve per tenant).
  if (table === 'departments') {
    const total = await db.prepare('SELECT count(*)::int AS n FROM departments WHERE tenant_id = ?').getAsync(req.user.tenant_id);
    const rows = await db.prepare('SELECT * FROM departments WHERE tenant_id = ? ORDER BY id LIMIT ? OFFSET ?')
      .allAsync(req.user.tenant_id, limit, offset);
    return withTotal(res, total.n).json(rows);
  }
  // vendors.contact / workers.phone ma hoa cot (task 10) — giai ma khi tra ve.
  const total = await db.prepare(`SELECT count(*)::int AS n FROM ${table}`).getAsync();
  const rows = await db.prepare(`SELECT * FROM ${table} ORDER BY id LIMIT ? OFFSET ?`).allAsync(limit, offset);
  withTotal(res, total.n).json(rows.map((r) => decodePii(table, r)));
});

// Một bản ghi theo id — màn sửa dùng endpoint này thay vì tải trang đầu rồi
// `find(id)`: bản ghi thứ 501 trở đi không nằm trong trang đầu nên form báo
// "không tìm thấy" dù bản ghi có thật. Khóa theo tenant như PATCH/DELETE:
// id của tenant khác trả 404, không lộ bản ghi.
router.get('/:resource/:id', async (req, res) => {
  const table = TABLES[req.params.resource];
  if (!table) return res.status(404).json({ error: `Unknown resource: ${req.params.resource}` });
  const db = getDb();
  let id;
  try {
    id = intParam(req.params.id, { name: 'id' });
  } catch (e) {
    return res.status(e.status || 400).json(errorBody(e));
  }
  const row = await db.prepare(`SELECT * FROM ${table} WHERE id = ? AND tenant_id = ?`)
    .getAsync(id, req.user.tenant_id);
  if (!row) return res.status(404).json({ error: 'Not found', code: 'NOT_FOUND' });
  res.json(decodePii(table, row));
});

// Cot PII ma hoa theo bang (khớp ENCRYPTED_COLUMNS trong lib/crypto.js cho các
// bảng master-data). Ghi thì mã hoá; trước khi commit phải chứng minh đọc lại được.
const PII_COLUMNS = {
  vendors: ['contact'],
  workers: ['phone'],
};

// Lỗi do người gửi ở biên: 400 kèm `code` để errorBody() trả mã ổn định cho
// client thay vì một 500 chung chung.
function badInput(message, code = 'INVALID_PARAM') {
  return Object.assign(new Error(message), { status: 400, code });
}

function encodePii(table, data) {
  const out = { ...data };
  for (const col of PII_COLUMNS[table] || []) {
    const v = out[col];
    if (v == null || v === '') continue;
    // Cột PII là text. Trước đây object bị enc(String(v)) biến thành
    // "[object Object]" rồi lưu vĩnh viễn; từ chối ở biên thay vì ghi rác.
    if (typeof v !== 'string') throw badInput(`${col} phải là chuỗi`);
    try {
      out[col] = enc(v);
    } catch (e) {
      // enc() ném INVALID_CIPHERTEXT **không kèm status**; các cửa khác của
      // route (assertPiiReadable) trả 400. Giữ nhất quán thay vì rơi về 500.
      throw Object.assign(e, { status: e.status || 400 });
    }
  }
  return out;
}

function decodePii(table, row) {
  const out = { ...row };
  for (const col of PII_COLUMNS[table] || []) {
    if (out[col]) out[col] = dec(out[col]);
  }
  return out;
}

// Bất biến: KHÔNG BAO GIỜ commit `enc:v1:` mà `dec()` không mở được. `enc()` chỉ
// kiểm hình dạng base64, nên ciphertext bị cắt/hỏng hay mã hoá bằng khoá khác vẫn
// lọt qua và làm GET danh mục 500 vĩnh viễn. Gọi BÊN TRONG transaction, trước
// INSERT/UPDATE: lỗi thì rollback, dòng không được ghi.
function assertPiiReadable(table, data) {
  for (const col of PII_COLUMNS[table] || []) {
    const v = data[col];
    if (v == null || v === '') continue;
    try {
      dec(v);
    } catch {
      const err = new Error(`Giá trị ${col} không hợp lệ: enc:v1 không giải mã được`);
      err.code = 'INVALID_CIPHERTEXT';
      err.status = 400;
      throw err;
    }
  }
}

// ===== Lỗi do người gửi, không phải lỗi máy chủ =====
//
// Trước đây mọi lỗi trong `catch` đều thành 500. Nhưng lỗi phổ biến nhất ở màn
// này là người dùng gõ sai — gửi `status: 'PENDING'` trong khi cột là enum
// `master_status` chỉ có ACTIVE/INACTIVE/CLOSED/MERGED. Postgres ném `22P02`, ta
// trả 500, và người dùng thấy "Lỗi máy chủ" mà không có cách nào biết giá trị nào
// hợp lệ. Đây là lỗi có sẵn ở route tạo mới, không phải ở phần sửa.
//
// Sửa: ánh xạ mã lỗi Postgres sang HTTP đúng ngữ nghĩa, và **kèm luôn danh sách
// giá trị hợp lệ** để giao diện hiện được ngay.

let statusValuesCache = null;
async function statusValues() {
  if (statusValuesCache) return statusValuesCache;
  try {
    const rows = await getDb().prepare(
      `SELECT enumlabel FROM pg_enum
       JOIN pg_type ON pg_type.oid = pg_enum.enumtypid
       WHERE typname = 'master_status' ORDER BY enumsortorder`,
    ).allAsync();
    statusValuesCache = rows.map((r) => r.enumlabel);
  } catch {
    // Enum có thể không tồn tại ở bản cũ — để null thay vì ném, để lỗi gốc hiện ra.
    statusValuesCache = null;
  }
  return statusValuesCache;
}

// Các mã lỗi Postgres sinh ra từ dữ liệu người gửi sai, không phải hỏng hệ thống.
const INPUT_ERRORS = {
  '22P02': [400, 'Giá trị không hợp lệ'],
  '22007': [400, 'Giá trị ngoài phạm vi cho phép'],
  '22003': [400, 'Giá trị ngoài phạm vi cho phép'],
  '23502': [400, 'Thiếu giá trị bắt buộc'],
  '23505': [409, 'Giá trị đã tồn tại'],
  '23514': [400, 'Giá trị không được phép'],
  '23503': [409, 'Dữ liệu đang được tham chiếu ở nơi khác'],
};

async function fail(res, e) {
  const mapped = INPUT_ERRORS[e.code];
  if (!mapped) {
    res.status(e.status || 500).json(errorBody(e));
    return;
  }
  const [status, message] = mapped;
  // `master_status` là enum và người gửi không thể đoán được giá trị hợp lệ, nên
  // trả kèm danh sách thay vì chỉ nói "sai". `detail` giữ nguyên chữ của Postgres
  // để khi tra còn thấy ràng buộc nào bắt.
  if (e.code === '22P02' && /master_status/.test(e.message || '')) {
    res.status(status).json({
      error: 'Giá trị trạng thái không hợp lệ.',
      allowed_status: await statusValues(),
      detail: e.message,
    });
    return;
  }
  res.status(status).json({ error: message, detail: e.message });
}

router.post('/:resource', async (req, res) => {
  const table = TABLES[req.params.resource];
  if (!table) return res.status(404).json({ error: `Unknown resource` });
  const db = getDb();
  const body = req.body || {};
  const raw = { ...body, tenant_id: req.user.tenant_id };
  const data = encodePii(table, raw);
  const cols = Object.keys(data);
  if (!cols.length) return res.status(400).json({ error: 'Empty body' });
  // Resource-specific validation: required human columns per table.
  // (The old regex-only filter accepted any valid-looking column and 500'd
  // on unknown ones with no hint about what a resource actually needs.)
  const REQUIRED = {
    vendors: ['name'], subcontractors: ['name'], suppliers: ['name'],
    workers: ['full_name'], teams: ['name'], cost_codes: ['code'],
    resources: ['name'], business_processes: ['code', 'name_vi'], departments: ['code', 'name_vi'],
  };
  const required = REQUIRED[table] || ['name'];
  const missing = required.filter(c => data[c] == null || String(data[c]).trim() === '');
  if (missing.length) return res.status(400).json({ error: `${table} requires: ${missing.join(', ')}` });
  const allowed = CREATABLE_COLUMNS[table] || [];
  // Cột lạ không được bỏ im lặng: màn MasterDataEdit gửi `name`/`description`
  // cho business-processes, trước đây nhận 201 với `name_vi: null` và người
  // dùng tưởng đã lưu tên. Nói thẳng cột nào không dùng được.
  // Cột do hệ thống sở hữu (danh tính/khoá ngoại tenant) bị **bỏ qua**, không
  // 400: client đọc nguyên dòng rồi gửi lại (POST/PATCH màn Dữ liệu chủ) không
  // bị chặn, và việc bỏ qua chính là bất biến an ninh "không nhận id/tenant từ
  // body". Cột *lạ* thật (gõ sai tên) vẫn 400 để không mất dữ liệu im lặng.
  const SYSTEM_OWNED = ['id', 'tenant_id', 'created_at', 'updated_at'];
  const unknown = Object.keys(body).filter((c) => !allowed.includes(c) && !SYSTEM_OWNED.includes(c));
  if (unknown.length) {
    return res.status(400).json({ error: `Cột không hỗ trợ cho ${table}: ${unknown.join(', ')}`, allowed });
  }
  const safe = ['tenant_id', ...allowed.filter((c) => cols.includes(c))];
  if (!safe.length) return res.status(400).json({ error: 'No creatable columns supplied' });
  // Nested departments (Wave D2): parent must live in this tenant.
  // No cycle check needed on CREATE — a brand-new row has no children, so it
  // cannot close a loop by construction. PATCH validates acyclicity.
  if (table === 'departments' && data.parent_id != null) {
    // parent_id là FK integer: chuỗi rác từng tới thẳng Postgres và ra 500.
    let parentId;
    try { parentId = intParam(data.parent_id, { name: 'parent_id' }); }
    catch (e) { return res.status(400).json({ error: e.message, code: 'INVALID_PARAM' }); }
    const parent = await db.prepare('SELECT id FROM departments WHERE id = ? AND tenant_id = ?').getAsync(parentId, req.user.tenant_id);
    if (!parent) return res.status(404).json({ error: 'Parent department not found in this tenant', code: 'NOT_FOUND' });
  }
  // Cùng kiểu kiểm với departments.parent_id: khoá ngoại phải trỏ tới dòng CÙNG
  // tenant. FK đơn cột của Postgres không biết tenant_id, nên nếu không kiểm ở
  // đây thì workers.team_id nhận đội của tenant khác (201) và teams.lead_worker_id
  // nhận công nhân tenant khác.
  const TENANT_FK_CHECKS = {
    workers: [{ col: 'team_id', table: 'teams', label: 'Team' }],
    teams: [{ col: 'lead_worker_id', table: 'workers', label: 'Lead worker' }],
  };
  for (const fk of TENANT_FK_CHECKS[table] || []) {
    if (data[fk.col] == null) continue;
    // Cùng lý do với departments.parent_id: FK không phải số ⇒ 400, không 500.
    let refId;
    try { refId = intParam(data[fk.col], { name: fk.col }); }
    catch (e) { return res.status(400).json({ error: e.message, code: 'INVALID_PARAM' }); }
    const ref = await db.prepare(`SELECT id FROM ${fk.table} WHERE id = ? AND tenant_id = ?`)
      .getAsync(refId, req.user.tenant_id);
    if (!ref) return res.status(404).json({ error: `${fk.label} not found in this tenant`, code: 'NOT_FOUND' });
  }
  const placeholders = safe.map((_, i) => `$${i + 1}`).join(', ');
  try {
    const r = await withAudit(req, {
      action: 'CREATE', resourceType: table,
      context: {},
      after: data,
      note: `Tạo ${table}`,
    }, async (client) => {
      // Trong transaction: ciphertext hỏng phải ném TRƯỚC khi ghi để rollback.
      assertPiiReadable(table, data);
      const ins = await client.query(
        `INSERT INTO ${table} (${safe.join(', ')}) VALUES (${placeholders}) RETURNING *`,
        // pg doesn't serialize objects — stringify JSON columns (e.g. levels) explicitly.
        safe.map(c => (data[c] !== null && typeof data[c] === 'object' ? JSON.stringify(data[c]) : data[c]))
      );
      return ins.rows[0];
    });
    // Trả PII đã giải mã như GET/PATCH/DELETE: khách hàng không bao giờ thấy `enc:v1:`.
    res.status(201).json(decodePii(table, r));
  } catch (e) {
    await fail(res, e);
  }
});

// PATCH /api/master-data/departments/:id — rename / reparent (Wave D2).
// parent_id validated same-tenant + acyclic; null detaches to root.
router.patch('/departments/:id', async (req, res) => {
  const db = getDb();
  const id = intParam(req.params.id, { name: 'id' });
  const old = await db.prepare('SELECT * FROM departments WHERE id = ? AND tenant_id = ?').getAsync(id, req.user.tenant_id);
  if (!old) return res.status(404).json({ error: 'Not found' });
  const { code, name_vi, parent_id = undefined } = req.body || {};
  if (parent_id !== undefined) {
    const { validateDeptParent } = await import('../lib/approval.js');
    const v = await validateDeptParent(db, req.user.tenant_id, id, parent_id);
    if (!v.ok) return res.status(422).json({ error: v.error });
  }
  const patch = {};
  if (code !== undefined) patch.code = String(code);
  if (name_vi !== undefined) patch.name_vi = String(name_vi);
  if (parent_id !== undefined) patch.parent_id = parent_id;
  if (!Object.keys(patch).length) return res.status(400).json({ error: 'Nothing to update' });
  try {
    const result = await withAudit(req, {
      action: 'UPDATE', resourceType: 'departments', resourceId: id,
      before: { code: old.code, name_vi: old.name_vi, parent_id: old.parent_id },
      after: { ...old, ...patch },
      fieldChanges: Object.keys(patch).map((k) => ({ field: k, from: old[k], to: patch[k] })),
      note: `Sửa bộ phận ${old.code}`,
    }, async (client) => {
      const cols = Object.keys(patch);
      const r = await client.query(
        `UPDATE departments SET ${cols.map((c, i) => `${c} = $${i + 1}`).join(', ')} WHERE id = $${cols.length + 1} RETURNING *`,
        [...cols.map((c) => patch[c]), id]
      );
      return r.rows[0];
    });
    res.json(result);
  } catch (e) {
    await fail(res, e);
  }
});


// ===== Sửa danh mục =====
//
// `UPDATABLE_COLUMNS` = `CREATABLE_COLUMNS` trừ `code` và các khoá ngoại. Quyết
// định 2026-09-27: sửa theo allowlist sẵn có của backend, không mở rộng.
//
// Vì sao bỏ `code`: mã là khoá nghiệp vụ, ví dụ `TỔ-TC-01` được ghi vào
// `approval_chains` và báo cáo. Sửa nó âm thầm làm dữ liệu lịch sử không còn khớp
// với danh mục hiện tại. Ai cần đổi mã thì tạo mã mới.
//
// Vì sao bỏ khoá ngoại: `teams.lead_worker_id`, `workers.team_id`,
// `departments.parent_id` đều đã qua kiểm tra tham chiếu và chống vòng lặp ở các
// route chuyên biệt. Ghi từ form chung sẽ bỏ qua những kiểm tra đó.
const UNIQUE_KEY_COLUMNS = new Set(['code']);
const RELATION_COLUMNS = new Set(['lead_worker_id', 'team_id', 'parent_id']);

function updatableColumns(resource) {
  return (CREATABLE_COLUMNS[resource] || []).filter((c) => !UNIQUE_KEY_COLUMNS.has(c) && !RELATION_COLUMNS.has(c));
}

// Những bảng không có cột `status` thì không xoá mềm được — trả lỗi nói rõ thay vì
// im lặng bỏ qua yêu cầu và trả 200 (người dùng tưởng đã xoá xong).
function supportsSoftDelete(table) {
  return (CREATABLE_COLUMNS[table] || []).includes('status');
}

router.patch('/:resource/:id', async (req, res) => {
  const resource = req.params.resource;
  const table = TABLES[resource];
  if (!table) return res.status(404).json({ error: `Unknown resource: ${resource}` });
  const db = getDb();
  const id = intParam(req.params.id, { name: 'id' });

  const before = await db.prepare(`SELECT * FROM ${table} WHERE id = ? AND tenant_id = ?`)
    .getAsync(id, req.user.tenant_id);
  if (!before) return res.status(404).json({ error: 'Not found' });

  const allowed = updatableColumns(resource);
  const raw = req.body || {};
  const rejected = Object.keys(raw).filter((k) => !allowed.includes(k));
  if (rejected.length) {
    return res.status(400).json({
      error: `Cột không được sửa: ${rejected.join(', ')}`,
      allowed,
    });
  }
  const patch = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v === null) patch[k] = null;
    else if (typeof v === 'string') patch[k] = v;
    else if (typeof v === 'number' || typeof v === 'boolean') patch[k] = v;
    else return res.status(400).json({ error: `Kiểu dữ liệu không hợp lệ cho ${k}`, code: 'INVALID_PARAM' });
  }
  if (!Object.keys(patch).length) return res.status(400).json({ error: 'Nothing to update' });

  const encoded = encodePii(table, patch);
  const cols = Object.keys(encoded);

  // Nội suy tên cột an toàn: `cols` chỉ gồm cột đã đi qua `allowed` — allowlist là
  // hằng số viết tay trong file này, không phải dữ liệu người gửi.
  //
  // Placeholder phải là `$N`, KHÔNG phải `?`: `client` ở đây là client `pg` thô do
  // `withAudit` đưa vào, và việc đổi `?` → `$N` nằm trong `db.prepare()` — chỉ dùng
  // được ngoài transaction. Bản đầu dùng `?` ở đây nên Postgres nhận `?` làm toán
  // tử và báo `syntax error at or near "AND"`.
  const sets = cols.map((c, i) => `${c} = $${i + 1}`).join(', ');
  const whereId = `$${cols.length + 1}`;
  const whereTenant = `$${cols.length + 2}`;

  let result;
  try {
    result = await withAudit(req, {
      action: 'UPDATE', resourceType: table, resourceId: id,
      context: {},
      before: Object.fromEntries(cols.map((c) => [c, before[c] ?? null])),
      after: encoded,
      note: `Sửa ${table}#${id}`,
    }, async (client) => {
      // Trong transaction: ciphertext hỏng phải ném TRƯỚC khi ghi để rollback.
      assertPiiReadable(table, encoded);
      const r = await client.query(
        `UPDATE ${table} SET ${sets} WHERE id = ${whereId} AND tenant_id = ${whereTenant} RETURNING *`,
        [...cols.map((c) => encoded[c]), id, req.user.tenant_id],
      );
      if (!r.rows[0]) throw new Error('Not found');
      return r.rows[0];
    });
  } catch (e) {
    return await fail(res, e);
  }
  res.json(decodePii(table, result));
});

// ===== Ẩn danh mục (xoá mềm) =====
//
// Quyết định 2026-09-27: xoá mềm, đặt `status = 'INACTIVE'`. Bản ghi còn nguyên nên
// hợp đồng / báo cáo ngày / vật tư đã tham chiếu vẫn tra cứu được — xoá cứng ở đây
// sẽ hỏng dữ liệu lịch sử theo kiểu không nhận ra ngay.
router.delete('/:resource/:id', async (req, res) => {
  const resource = req.params.resource;
  const table = TABLES[resource];
  if (!table) return res.status(404).json({ error: `Unknown resource: ${resource}` });
  if (!supportsSoftDelete(table)) {
    return res.status(409).json({
      error: `Danh mục "${resource}" không có cột trạng thái nên không ẩn được.`,
      hint: 'Bảng này không hỗ trợ xoá mềm — cần quyết định khác cho nó.',
    });
  }
  const db = getDb();
  const id = intParam(req.params.id, { name: 'id' });

  const before = await db.prepare(`SELECT * FROM ${table} WHERE id = ? AND tenant_id = ?`)
    .getAsync(id, req.user.tenant_id);
  if (!before) return res.status(404).json({ error: 'Not found' });
  if (before.status === 'INACTIVE') {
    return res.status(200).json({ ...decodePii(table, before), already_inactive: true });
  }

  let result;
  try {
    result = await withAudit(req, {
      action: 'DEACTIVATE', resourceType: table, resourceId: id,
      context: {},
      before: { status: before.status ?? null },
      after: { status: 'INACTIVE' },
      note: `Ẩn ${table}#${id} (xoá mềm)`,
    }, async (client) => {
      const r = await client.query(
        `UPDATE ${table} SET status = 'INACTIVE' WHERE id = $1 AND tenant_id = $2 RETURNING *`,
        [id, req.user.tenant_id],
      );
      if (!r.rows[0]) throw new Error('Not found');
      return r.rows[0];
    });
  } catch (e) {
    return await fail(res, e);
  }
  res.json(decodePii(table, result));
});

// ===== Kích hoạt lại =====
// Ẩn nhầm thì bấm được để lấy về; không có bước này thì "xoá" là một chiều và mất
// luôn bản ghi dù nó vẫn nằm trong DB.
router.post('/:resource/:id/restore', async (req, res) => {
  const resource = req.params.resource;
  const table = TABLES[resource];
  if (!table) return res.status(404).json({ error: `Unknown resource: ${resource}` });
  if (!supportsSoftDelete(table)) {
    return res.status(409).json({ error: `Danh mục "${resource}" không có cột trạng thái.` });
  }
  const db = getDb();
  const id = intParam(req.params.id, { name: 'id' });
  const before = await db.prepare(`SELECT * FROM ${table} WHERE id = ? AND tenant_id = ?`)
    .getAsync(id, req.user.tenant_id);
  if (!before) return res.status(404).json({ error: 'Not found' });
  try {
    const r = await withAudit(req, {
      action: 'REACTIVATE', resourceType: table, resourceId: id,
      context: {},
      before: { status: before.status ?? null },
      after: { status: 'ACTIVE' },
      note: `Kích hoạt lại ${table}#${id}`,
    }, async (client) => {
      const out = await client.query(
        `UPDATE ${table} SET status = 'ACTIVE' WHERE id = $1 AND tenant_id = $2 RETURNING *`,
        [id, req.user.tenant_id],
      );
      if (!out.rows[0]) throw new Error('Not found');
      return out.rows[0];
    });
    res.json(decodePii(table, r));
  } catch (e) {
    await fail(res, e);
  }
});

export default router;
