// Pha 8 — engine phê duyệt dùng chung.
//
// Một lần trình duyệt = một `approval_instances` + N `approval_steps`.
// Cấu hình cấp duyệt đọc từ `approval_chains` (0001) đúng một lần, lúc trình:
// instance giữ snapshot nên sửa cấu hình sau đó không làm đổi việc đang chạy.
//
// Toàn bộ hàm nhận `q(sql, params) => rows` để chạy được cả trong transaction
// (`clientQ`) lẫn ngoài (`dbQ`). Không tự mở transaction, không tự gọi `getDb()`
// bên trong transaction — bài học pool cạn ở `sync-pool.mjs`.
import { getDb } from '../db/index.js';
import { FULL_ACCESS_ROLES } from './permissions.js';
import { getUserRole } from './validation.js';

/** Loại bản ghi dùng được engine. `approval_chains.resource_type` phải khớp. */
export const APPROVAL_RESOURCES = [
  'submittal', 'material_request', 'purchase_order', 'ncr', 'hse_incident',
];
export const DECISIONS = ['APPROVED', 'APPROVED_WITH_COMMENTS', 'REJECTED'];

const toPg = (sql) => {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
};

/** Adapter cho client `pg` thô (trong transaction). SQL dùng dấu `?`. */
export const clientQ = (client) => async (sql, params = []) => (await client.query(toPg(sql), params)).rows;

/** Adapter cho DbWrapper (đọc ngoài transaction). SQL dùng dấu `?`. */
export const dbQ = (db = getDb()) => async (sql, params = []) => db.prepare(sql).allAsync(...params);

const fail = (status, code, message) => Object.assign(new Error(message), { status, code });

export const isAdminOrCeo = (user) => user?.role === 'admin' || Number(user?.is_ceo) === 1;

/** Người dùng có đúng vai trò mà một cấp yêu cầu không. Admin luôn đúng. */
export function satisfiesRole(user, requiredRole) {
  if (!requiredRole) return true;
  const role = getUserRole(user);
  if (FULL_ACCESS_ROLES.includes(role)) return true;
  return role === String(requiredRole).toUpperCase();
}

/** Dòng phòng ban đi lên: [self, parent, ...], có chặn chu trình. */
export async function departmentLine(q, tenantId, departmentId) {
  const line = [];
  const seen = new Set();
  let cur = departmentId;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    line.push(cur);
    const rows = await q('SELECT parent_id FROM departments WHERE id = ? AND tenant_id = ?', [cur, tenantId]);
    cur = rows[0]?.parent_id ?? null;
  }
  return line;
}

/**
 * Cấu hình hiệu lực cho (dự án, loại bản ghi): phòng ban gần nhất đi lên, rồi
 * mặc định tenant. Trả `{ chainId, levels }`; `levels = null` nghĩa là chưa cấu
 * hình và nơi gọi tự quyết định số cấp mặc định.
 */
export async function resolveConfig(q, tenantId, projectId, resourceType) {
  if (!APPROVAL_RESOURCES.includes(resourceType)) return { chainId: null, levels: null };
  let departmentId = null;
  if (projectId) {
    const rows = await q('SELECT department_id FROM projects WHERE id = ?', [projectId]);
    departmentId = rows[0]?.department_id ?? null;
  }
  if (departmentId) {
    for (const id of await departmentLine(q, tenantId, departmentId)) {
      const rows = await q(
        'SELECT id, levels FROM approval_chains WHERE tenant_id = ? AND department_id = ? AND resource_type = ?',
        [tenantId, id, resourceType],
      );
      if (rows[0]) return { chainId: rows[0].id, levels: rows[0].levels };
    }
  }
  const def = await q(
    'SELECT id, levels FROM approval_chains WHERE tenant_id = ? AND department_id IS NULL AND resource_type = ?',
    [tenantId, resourceType],
  );
  return def[0] ? { chainId: def[0].id, levels: def[0].levels } : { chainId: null, levels: null };
}

/**
 * Chuẩn hoá cấu hình thành snapshot cố định.
 * Không có cấu hình ⇒ `fallbackCount` cấp không gắn vai trò (ai có quyền duyệt
 * cũng được), giữ nguyên hành vi một-bước cũ.
 */
export function buildSnapshot(levels, fallbackCount = 1) {
  if (Array.isArray(levels) && levels.length) {
    return levels.slice(0, 5).map((lv, i) => ({
      level: i + 1,
      role: lv?.role ? String(lv.role).toUpperCase() : null,
      label: lv?.label ?? null,
    }));
  }
  const n = Math.max(1, Math.min(5, Number(fallbackCount) || 1));
  return Array.from({ length: n }, (_, i) => ({ level: i + 1, role: null, label: null }));
}

/** Instance PENDING đang mở của một bản ghi (nếu có). */
export async function openApproval(q, tenantId, resourceType, resourceId) {
  const rows = await q(
    `SELECT * FROM approval_instances
      WHERE tenant_id = ? AND resource_type = ? AND resource_id = ? AND status = 'PENDING'
      ORDER BY id DESC LIMIT 1`,
    [tenantId, resourceType, resourceId],
  );
  return rows[0] ?? null;
}

/** Lịch sử duyệt của một bản ghi, mới nhất trước, kèm các bước. */
export async function approvalHistory(q, tenantId, resourceType, resourceId) {
  const instances = await q(
    `SELECT * FROM approval_instances
      WHERE tenant_id = ? AND resource_type = ? AND resource_id = ?
      ORDER BY id DESC`,
    [tenantId, resourceType, resourceId],
  );
  if (!instances.length) return [];
  const steps = await q(
    `SELECT * FROM approval_steps WHERE instance_id = ANY(?) ORDER BY instance_id, level`,
    [instances.map((i) => i.id)],
  );
  return instances.map((inst) => ({
    ...inst,
    steps: steps.filter((s) => Number(s.instance_id) === Number(inst.id)),
  }));
}

/** Bản gọn để nhúng vào response chi tiết: instance mới nhất + bước của nó. */
export async function approvalSummary(q, tenantId, resourceType, resourceId) {
  const history = await approvalHistory(q, tenantId, resourceType, resourceId);
  if (!history.length) return null;
  const latest = history[0];
  return {
    id: latest.id,
    status: latest.status,
    current_level: latest.current_level,
    total_levels: latest.total_levels,
    with_comments: latest.with_comments,
    levels: latest.levels,
    steps: latest.steps.map((s) => ({
      level: s.level,
      decision: s.decision,
      decided_by: s.decided_by,
      decided_at: s.decided_at,
      comment: s.comment,
    })),
    started_at: latest.started_at,
    closed_at: latest.closed_at,
    close_reason: latest.close_reason,
  };
}

/**
 * Mở instance cho một bản ghi. Idempotent trong lúc còn PENDING: gọi lại trả
 * instance đang mở, không tạo thêm. `createdBy` là người tạo bản ghi (dùng cho
 * luật bốn mắt ở bước cuối), khác `startedBy` là người bấm trình.
 */
export async function startApproval(q, {
  tenantId, projectId = null, resourceType, resourceId,
  createdBy = null, startedBy = null, fallbackCount = 1,
}) {
  const existing = await openApproval(q, tenantId, resourceType, resourceId);
  if (existing) return { instance: existing, created: false };
  const config = await resolveConfig(q, tenantId, projectId, resourceType);
  const levels = buildSnapshot(config.levels, fallbackCount);
  // Hai request trình cùng lúc: unique partial index chọn một. ON CONFLICT
  // (khớp đúng predicate của approval_instances_open_uq) không làm abort
  // transaction, nên bên thua đọc lại được instance đang mở thay vì nhận 25P02.
  const rows = await q(
    `INSERT INTO approval_instances
       (tenant_id, project_id, resource_type, resource_id, chain_id, status,
        current_level, total_levels, levels, created_by, started_by)
     VALUES (?, ?, ?, ?, ?, 'PENDING', 1, ?, ?::jsonb, ?, ?)
     ON CONFLICT (tenant_id, resource_type, resource_id) WHERE status = 'PENDING' DO NOTHING
     RETURNING *`,
    [tenantId, projectId, resourceType, resourceId, config.chainId,
      levels.length, JSON.stringify(levels), createdBy, startedBy],
  );
  if (rows[0]) return { instance: rows[0], created: true };
  const again = await openApproval(q, tenantId, resourceType, resourceId);
  if (again) return { instance: again, created: false };
  // Vòng mở vừa đóng giữa hai câu lệnh: không còn gì để trả, báo cho nơi gọi tải lại.
  throw fail(409, 'APPROVAL_RACE', 'Lần duyệt vừa đổi trạng thái, tải lại rồi thử tiếp');
}

/**
 * Ghi quyết định của một cấp. Từ chối ở bất kỳ cấp nào đóng instance ngay.
 * Trả `{ instance, step, status }` với `status` là trạng thái sau quyết định.
 */
export async function recordDecision(q, instance, {
  level, decision, userId, user, comment = null, enforceFourEyes = true,
}) {
  if (!DECISIONS.includes(decision)) {
    throw fail(422, 'INVALID_DECISION', `decision must be one of: ${DECISIONS.join(', ')}`);
  }
  if (instance.status !== 'PENDING') {
    throw fail(409, 'APPROVAL_CLOSED', 'Lần trình duyệt này đã đóng, không ghi thêm bước');
  }
  const lv = Number(level);
  if (!Number.isInteger(lv) || lv < 1) throw fail(422, 'INVALID_LEVEL', 'level must be an integer >= 1');
  if (lv !== Number(instance.current_level)) {
    throw fail(422, 'APPROVAL_LEVEL_OUT_OF_ORDER',
      `Cấp đang chờ là ${instance.current_level}, không phải ${lv}`);
  }
  const snapshot = Array.isArray(instance.levels) ? instance.levels : [];
  const levelDef = snapshot.find((l) => Number(l.level) === lv);
  if (!levelDef) throw fail(422, 'APPROVAL_LEVEL_UNKNOWN', `Cấp ${lv} không có trong cấu hình đã chốt`);
  if (!satisfiesRole(user, levelDef.role)) {
    throw fail(403, 'APPROVAL_ROLE_REQUIRED',
      `Cấp ${lv} yêu cầu vai trò ${levelDef.role}`);
  }
  const isFinal = lv >= Number(instance.total_levels);
  // Hai cấp liên tiếp cùng một người (kể khi cùng role) không được tự thông
  // suốt chuỗi — kiểm trong engine để mọi tài nguyên đều áp.
  if (lv > 1 && !isAdminOrCeo(user)) {
    const prev = await q(
      'SELECT decided_by FROM approval_steps WHERE instance_id = ? AND level = ?',
      [instance.id, lv - 1],
    );
    if (prev[0] && Number(prev[0].decided_by) === Number(userId)) {
      throw fail(403, 'APPROVAL_SAME_USER_CONSECUTIVE', 'Không thể quyết định liên tiếp hai cấp; cần người khác quyết cấp này.');
    }
  }
  if (enforceFourEyes && isFinal && instance.created_by != null
      && Number(instance.created_by) === Number(userId) && !isAdminOrCeo(user)) {
    throw fail(403, 'SELF_APPROVAL_FORBIDDEN', 'Người tạo không tự duyệt bước cuối. Cần người khác duyệt.');
  }
  let step;
  try {
    const rows = await q(
      `INSERT INTO approval_steps
         (tenant_id, instance_id, level, required_role, decision, decided_by, comment)
       VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      [instance.tenant_id, instance.id, lv, levelDef.role, decision, userId, comment],
    );
    step = rows[0];
  } catch (e) {
    if (String(e.code) === '23505') {
      throw fail(409, 'APPROVAL_LEVEL_DECIDED', `Cấp ${lv} đã được quyết định`);
    }
    throw e;
  }
  const rejected = decision === 'REJECTED';
  const approved = !rejected && isFinal;
  const nextStatus = rejected ? 'REJECTED' : approved ? 'APPROVED' : 'PENDING';
  const updated = (await q(
    `UPDATE approval_instances
        SET status = ?, current_level = ?, with_comments = ?,
            closed_by = ?, closed_at = ?, close_reason = ?
      WHERE id = ?
      RETURNING *`,
    [
      nextStatus,
      approved || rejected ? lv : lv + 1,
      decision === 'APPROVED_WITH_COMMENTS' || instance.with_comments,
      approved || rejected ? userId : null,
      approved || rejected ? new Date().toISOString() : null,
      rejected ? (comment || 'Bị từ chối') : null,
      instance.id,
    ],
  ))[0];
  return { instance: updated, step, status: nextStatus };
}

/** Huỷ một lần trình đang mở (rút hồ sơ, huỷ bản ghi…). */
export async function cancelApproval(q, instance, { userId, reason = null }) {
  if (instance.status !== 'PENDING') return instance;
  const rows = await q(
    `UPDATE approval_instances
        SET status = 'CANCELLED', closed_by = ?, closed_at = now(), close_reason = ?
      WHERE id = ? AND status = 'PENDING'
      RETURNING *`,
    [userId, reason, instance.id],
  );
  return rows[0] ?? instance;
}

/** Nhãn trạng thái engine → trạng thái nghiệp vụ của từng loại bản ghi. */
export function submittalStatusFor(instance) {
  if (instance.status === 'REJECTED') return 'REJECTED';
  if (instance.status === 'APPROVED') {
    return instance.with_comments ? 'APPROVED_WITH_COMMENTS' : 'APPROVED';
  }
  return 'REVIEWING';
}
