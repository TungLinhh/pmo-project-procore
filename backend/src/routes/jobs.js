// TVGS auto-escalation job
// Decision 2026-09-05: Khi TVGS quá 3 ngày (supervisor_deadline < CURRENT_DATE), tự escalate:
//   - Gửi notification cho PM của dự án
//   - Gửi notification cho CEO
//   - Mark escalated_at
//
// Mount: /api/jobs
//  - POST /escalate-tvgs        — chạy thủ công
//  - GET  /escalate-tvgs/status — xem trạng thái job lần cuối
//  - GET  /attention?project_id= — "Cần xử lý": gom quá hạn 4 trụ cột (top 5
//    mỗi nhóm + count). Mọi dòng đều deep-link được (quy tắc U5).
//
// Auto-run every 1 hour

import { Router } from 'express';
import { requireAuth, requireRole } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { getDb } from '../db/index.js';
import { errorBody } from '../lib/error-body.js';
import { readPage } from '../lib/pagination.js';
import { intQuery } from '../lib/params.js';
import { localDateStr, BUSINESS_TODAY_SQL, businessToday } from '../lib/dates.js';
import {
  classifySubmittal, markSubmittalEscalated, resolveSourcesForTenant,
  submittalDeadline, readMaterialSubmittals, readShopSubmittals,
} from '../lib/source-of-truth.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);
router.use(permissionMiddleware);

let _lastRun = null;
let _lastResult = null;

async function insertNotification(db, tenantId, userId, title, body, projectId, resourceType, resourceId, severity) {
  // Schema thật: notifications có project_id, resource_type, resource_id (KHÔNG có link, is_read)
  await db.prepare(
    `INSERT INTO notifications (tenant_id, user_id, project_id, channel, delivery_status, severity, title, body, resource_type, resource_id, created_at)
     VALUES ($1, $2, $3, 'in_app', 'pending', $4, $5, $6, $7, $8, now()) RETURNING id`
  ).runAsync(tenantId, userId, projectId || null, severity, title, body, resourceType, resourceId).then(async (info) => {
    // Realtime fan-out (Wave D3): TVGS path writes directly, not via notify().
    try {
      const { publish } = await import('../lib/events.js');
      publish(userId, { type: 'notification.created', id: info.lastInsertRowid, severity, title, resource_type: resourceType, resource_id: resourceId, project_id: projectId || null });
    } catch (err) {
      console.warn('[jobs:notify] realtime publish failed', { userId, resourceType, resourceId, error: err?.message });
    }
  });
}

// `scopeTenantId`:
//   • `null` (mặc định) — chạy **toàn hệ thống**. Đây là đường cron, không có ngữ
//     cảnh tenant, nên nó phải thấy mọi tenant.
//   • một số tenant — chạy cho riêng tenant đó. Dùng khi một admin bấm nút "Chạy
//     ngay": trước đây nút đó gọi hàm không tham số nên **admin tenant A bấm một
//     cái là tenant B nhận thông báo**, và phản hồi trả về cho admin A danh sách
//     `submittal_code`/`project_code` của tenant B. Vừa rò dữ liệu vừa ghi chéo.
// Hạn TVGS của v2 = ngày trình + số ngày này (v2 không có cột hạn riêng).
// Cùng mốc 3 ngày với hàng chờ "Cần xử lý" ở `lib/attention.js`.
const TVGS_REVIEW_DAYS = 3;

export async function runTvgsEscalation(scopeTenantId = null) {
  const db = getDb();
  const now = new Date();
  const escalated = [];
  const scannedBySource = { submittal: 0, material_submittal: 0 };

  // 1. Tìm submittals quá hạn TVGS, chưa escalate trong ngày.
  //
  // Một miền, một nguồn cho mỗi dự án (`lib/source-of-truth.js`): shop
  // submittals và material submittals được chọn nguồn RIÊNG. Trước đây chỉ cần
  // dự án có một submittal bất kỳ là cả hai miền rơi sang v2, nên MSB legacy bị
  // bỏ qua im lặng.
  //
  // `submittals` v2 không có cột `supervisor_deadline`: hạn tương đương là
  // ngày trình + TVGS_REVIEW_DAYS, đúng quy tắc `lib/attention.js` đang dùng.
  // `escalated_at` (migration 9999bw) chặn escalate lặp trong cùng ngày.
  const tenantIds = scopeTenantId == null
    ? (await db.prepare('SELECT DISTINCT tenant_id FROM projects ORDER BY tenant_id').allAsync()).map((r) => Number(r.tenant_id))
    : [Number(scopeTenantId)];
  const overdue = [];
  for (const tenantId of tenantIds) {
    const sourcesByProject = await resolveSourcesForTenant(tenantId, db);
    if (!sourcesByProject.size) continue;
    const projects = await db.prepare(
      `SELECT p.id AS project_id, p.code AS project_code, p.name_vi AS project_name,
              p.tenant_id AS project_tenant_id, p.pm_user_id, u.email AS pm_email, u.name AS pm_name
         FROM projects p
         LEFT JOIN users u ON u.id = p.pm_user_id AND u.tenant_id = p.tenant_id
        WHERE p.tenant_id = ? AND p.id = ANY(?) ORDER BY p.id`,
    ).allAsync(tenantId, [...sourcesByProject.keys()]);
    for (const project of projects) {
      const resolved = sourcesByProject.get(Number(project.project_id));
      const [shopRows, materialRows] = await Promise.all([
        readShopSubmittals(project.project_id, db, resolved),
        readMaterialSubmittals(project.project_id, db, resolved),
      ]);
      const consider = (row, kind) => {
        const classified = classifySubmittal(row, { reviewDays: TVGS_REVIEW_DAYS });
        if (!classified.isOverdue) return;
        // Cột riêng của TVGS (9999ck) + so ngày nghiệp vụ VN (trước đây dùng
        // toDateString theo TZ tiến trình và dùng chung cột với ball job).
        if (row.tvgs_escalated_at && businessToday(new Date(row.tvgs_escalated_at)) === businessToday()) return;
        const deadline = submittalDeadline(row, TVGS_REVIEW_DAYS);
        const daysLate = deadline == null ? 0
          : Math.max(0, Math.floor((Date.parse(`${businessToday()}T00:00:00Z`) - Date.parse(`${String(deadline).slice(0, 10)}T00:00:00Z`)) / 86400000));
        overdue.push({
          ...project, source: row.source === 'v2' ? 'submittal' : 'material_submittal',
          kind, id: row.id, submittal_code: row.code, days_late: daysLate,
        });
      };
      // Chỉ submittals v2 có hạn TVGS suy ra được; shop_drawings legacy không có
      // cột hạn (trước đây TVGS cũng không quét bảng đó — quét nhầm sẽ báo hàng loạt).
      for (const row of shopRows) if (row.source === 'v2') consider(row, 'shop');
      for (const row of materialRows) consider(row, 'material');
    }
  }
  overdue.sort((a, b) => (a.days_late === b.days_late
    ? `${a.source}:${a.id}`.localeCompare(`${b.source}:${b.id}`)
    : b.days_late - a.days_late));

  for (const sub of overdue) {
    const daysLate = Number(sub.days_late) || 0;
    const resourceType = sub.source;
    scannedBySource[sub.source] = (scannedBySource[sub.source] || 0) + 1;
    try {
      // 2. Gửi notification cho PM của dự án (nếu có)
      if (sub.pm_user_id) {
        await insertNotification(
          db,
          sub.project_tenant_id,
          sub.pm_user_id,
          `[ESCALATE] TVGS quá hạn ${daysLate} ngày`,
          `Submittal ${sub.submittal_code} (dự án ${sub.project_code}) chờ TVGS duyệt quá ${daysLate} ngày. Cần follow-up ngay.`,
          sub.project_id,
          resourceType,
          sub.id,
          'warning'
        );
      } else {
        // Fallback: notify admin
        // PHẢI khoá theo `tenant_id`. Cron chạy ngoài `runWithTenant` nên
        // `app.current_tenant` không được set ⇒ policy RLS mở hatch
        // `app_tenant_unset()` ⇒ câu không có `tenant_id` trả về user của **mọi
        // tenant**. Rồi `insertNotification` ghi `notifications(tenant_id = tenant
        // của dự án, user_id = user của tenant khác)` kèm mã dự án, mã submittal
        // và tên PM trong nội dung. Đã tích luỹ 25 dòng rò trong DB trước khi sửa.
        const admins = await db.prepare(
          `SELECT id FROM users WHERE tenant_id = ? AND (is_ceo = true OR role = 'admin') LIMIT 5`
        ).allAsync(sub.project_tenant_id);
        for (const admin of admins) {
          await insertNotification(
            db,
            sub.project_tenant_id,
            admin.id,
            `[ESCALATE] TVGS quá hạn ${daysLate} ngày — dự án chưa có PM`,
            `Submittal ${sub.submittal_code} (${sub.project_code}) — dự án chưa gán PM. Vui lòng gán PM.`,
            sub.project_id,
            resourceType,
            sub.id,
            'warning'
          );
        }
      }

      // 3. Gửi notification cho tất cả CEO
      // Cùng lý do: không khoá tenant thì mọi CEO mọi tenant đều nhận thông báo.
      const ceos = await db.prepare(
        `SELECT id FROM users WHERE tenant_id = ? AND is_ceo = true`
      ).allAsync(sub.project_tenant_id);
      for (const ceo of ceos) {
        await insertNotification(
          db,
          sub.project_tenant_id,
          ceo.id,
          `[CEO] Submittal quá hạn TVGS`,
          `${sub.submittal_code} (${sub.project_code}) quá ${daysLate} ngày TVGS. PM: ${sub.pm_name || '—'}`,
          sub.project_id,
          resourceType,
          sub.id,
          'critical'
        );
      }

      // 4. Mark escalated trên đúng bảng nguồn (source-of-truth quyết định bảng).
      await markSubmittalEscalated(sub, db);

      // 5. Webhook fan-out (Wave D4): overdue events for subscribed endpoints.
      try {
        const { emitWebhook } = await import('../lib/erp-webhook.js');
        await emitWebhook(sub.project_tenant_id, 'submittal.overdue', {
          submittal_id: sub.id, submittal_code: sub.submittal_code,
          project_id: sub.project_id, days_late: daysLate, source: resourceType,
        });
      } catch (err) {
        console.warn('[jobs:webhook] submittal.overdue emit failed', { submittalId: sub.id, projectId: sub.project_id, error: err?.message });
      }

      escalated.push({
        id: sub.id,
        submittal_code: sub.submittal_code,
        project_code: sub.project_code,
        project_tenant_id: sub.project_tenant_id,
        days_late: daysLate,
        source: resourceType,
        pm_notified: !!sub.pm_user_id,
        ceos_notified: ceos.length,
      });
    } catch (e) {
      console.error(`[escalate] failed for ${resourceType} ${sub.id}:`, e.message);
    }
  }

  _lastRun = now.toISOString();
  _lastResult = {
    escalated_count: escalated.length,
    scanned: overdue.length,
    scanned_by_source: scannedBySource,
    items: escalated,
  };
  return _lastResult;
}

let _ballLastRun = null;
let _ballLastResult = null;

// P0-4: leo thang theo ball-in-court đã ghi trên submittals (9999cf). Khác
// TVGS ở chỗ hạn được persist (`due_at`) và người nhận suy từ holder của
// stint hiện tại: người giữ cụ thể -> hàng chờ theo role -> PM dự án ->
// admin/CEO cùng tenant. Mọi SELECT đều khoá tenant_id tường minh (cron
// không có ngữ cảnh tenant — bài học rò chéo tenant của TVGS cũ).
export async function runBallEscalation(scopeTenantId = null) {
  const db = getDb();
  const now = new Date();
  const escalated = [];
  const tenantIds = scopeTenantId == null
    ? (await db.prepare('SELECT DISTINCT tenant_id FROM projects ORDER BY tenant_id').allAsync()).map((r) => Number(r.tenant_id))
    : [Number(scopeTenantId)];
  for (const tenantId of tenantIds) {
    const rows = await db.prepare(
      `SELECT s.id, s.code, s.project_id, p.code AS project_code, p.pm_user_id,
              s.current_holder_id, s.current_holder_role, s.due_at
         FROM submittals s JOIN projects p ON p.id = s.project_id
        WHERE s.tenant_id = ? AND s.due_at IS NOT NULL AND s.due_at < now()
          AND (s.escalated_at IS NULL
               OR (timezone('Asia/Ho_Chi_Minh', s.escalated_at))::date <> ${BUSINESS_TODAY_SQL})
        ORDER BY s.due_at`,
    ).allAsync(tenantId);
    for (const row of rows) {
      try {
        // Claim-first: chiếm mốc leo thang trước khi gửi — cron và nút chạy
        // tay (hoặc hai instance) không cùng gửi trùng một hồ sơ.
        const claimed = await db.prepare(
          `UPDATE submittals SET escalated_at = now()
           WHERE id = ? AND tenant_id = ? AND due_at IS NOT NULL AND due_at < now()
             AND (escalated_at IS NULL OR (timezone('Asia/Ho_Chi_Minh', escalated_at))::date <> ${BUSINESS_TODAY_SQL})`,
        ).runAsync(row.id, tenantId);
        if (!claimed.changes) continue;
        let recipientIds = [];
        if (row.current_holder_id) {
          recipientIds = [Number(row.current_holder_id)];
        } else if (row.current_holder_role) {
          // Chỉ thành viên/PM của chính dự án — không gửi mã hồ sơ cho cả
          // hàng chờ role của tenant không thuộc dự án (audit m8).
          const holders = await db.prepare(
            `SELECT u.id FROM users u
             WHERE u.tenant_id = ? AND u.role::text = lower(?)
               AND (EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = ? AND m.user_id = u.id)
                 OR u.id = (SELECT pm_user_id FROM projects WHERE id = ?))
             ORDER BY u.id LIMIT 20`,
          ).allAsync(tenantId, row.current_holder_role, row.project_id, row.project_id);
          recipientIds = holders.map((u) => Number(u.id));
        }
        if (!recipientIds.length && row.pm_user_id) recipientIds = [Number(row.pm_user_id)];
        if (!recipientIds.length) {
          const admins = await db.prepare(
            `SELECT id FROM users WHERE tenant_id = ? AND (is_ceo = true OR role = 'admin') ORDER BY id LIMIT 5`,
          ).allAsync(tenantId);
          recipientIds = admins.map((u) => Number(u.id));
        }
        const dueText = row.due_at ? new Date(row.due_at).toISOString() : '';
        for (const uid of [...new Set(recipientIds)]) {
          await insertNotification(
            db, tenantId, uid,
            `[Ball-in-court] ${row.code} chờ duyệt quá hạn`,
            `Submittal ${row.code} (dự án ${row.project_code}) đang ở hàng chờ ${row.current_holder_role || '—'}, hạn ${dueText}. Cần xử lý.`,
            row.project_id, 'submittal', row.id, 'warning',
          );
        }
        escalated.push({
          id: row.id, submittal_code: row.code, project_code: row.project_code,
          holder_role: row.current_holder_role, notified: recipientIds.length,
        });
      } catch (e) {
        console.error(`[ball-escalate] failed for submittal ${row.id}:`, e.message);
      }
    }
  }
  _ballLastRun = now.toISOString();
  _ballLastResult = { escalated_count: escalated.length, items: escalated };
  return _ballLastResult;
}

router.post('/ball-escalate', requireRole('admin', 'ceo'), async (req, res) => {
  if (_ballRunning) return res.status(409).json({ error: 'Ball escalation đang chạy' });
  _ballRunning = true;
  try {
    const result = await runBallEscalation(req.user.tenant_id);
    res.json({ ...result, scope: `tenant ${req.user.tenant_id}` });
  } finally { _ballRunning = false; }
});

// Nút "Chạy ngay" chỉ chạy cho **tenant của người bấm**. Cron (setInterval bên dưới)
// vẫn gọi không tham số nên vẫn toàn hệ thống — đó là việc của hệ thống, không phải
// của một admin đơn lẻ.
router.post('/escalate-tvgs', requireRole('admin', 'ceo'), async (req, res) => {
  if (_tvgsRunning) return res.status(409).json({ error: 'TVGS escalation đang chạy' });
  _tvgsRunning = true;
  try {
    const result = await runTvgsEscalation(req.user.tenant_id);
    res.json({ ...result, scope: `tenant ${req.user.tenant_id}` });
  } finally { _tvgsRunning = false; }
});

router.get('/escalate-tvgs/status', async (req, res) => {
  // `_lastResult` là kết quả của lần chạy cron gần nhất, có thể chứa mã của mọi
  // tenant — không trả cho một admin đơn lẻ. Chỉ trả phần thống kê.
  res.json({
    last_run: _lastRun,
    last_result: _lastResult
      ? { escalated_count: _lastResult.escalated_count, scope: 'global (cron)' }
      : null,
  });
});

// GET /api/jobs/attention/portfolio — đồng hồ nghĩa vụ toàn danh mục, bao gồm cả
// dự án đang chạy, tạm dừng (SUSPENDED) và đã đóng (CLOSED). Quyền đọc theo dự án
// của chính caller; che số tiền nếu caller không có quyền payment.read ở dự án đó.
router.get('/attention/portfolio', async (req, res) => {
  try {
    const db = getDb();
    const isAdminOrCeo = req.user.role === 'admin' || Boolean(req.user.is_ceo);
    const projects = isAdminOrCeo
      ? await db.prepare(
        `SELECT id, code, name_vi, name_en, status, lifecycle_state
           FROM projects
          WHERE tenant_id = ?
          ORDER BY id`,
      ).allAsync(req.user.tenant_id)
      : await db.prepare(
        `SELECT p.id, p.code, p.name_vi, p.name_en, p.status, p.lifecycle_state
           FROM projects p
          WHERE p.tenant_id = ?
            AND ((${req.user.role === 'pm' ? 'TRUE' : 'FALSE'} AND p.pm_user_id = ?)
              OR EXISTS (SELECT 1 FROM project_members m WHERE m.project_id = p.id AND m.user_id = ?))
          ORDER BY p.id`,
      ).allAsync(req.user.tenant_id, req.user.id, req.user.id);

    const { collectAttention } = await import('../lib/attention.js');
    const { canAccess } = await import('../lib/permissions.js');
    const role = req.user.is_ceo ? 'CEO' : req.user.role;
    const { limit, offset } = readPage(req.query, { defaultLimit: 50, maxLimit: 100 });
    const priorityRank = { HIGH: 0, MED: 1, LOW: 2 };

    const perProject = await Promise.all(projects.map(async (project) => {
      const canReadPayment = await canAccess(role, 'payment', 'read', project.id, req.user.id);
      const data = await collectAttention(project.id, 10, null, { canReadPayment });
      return { project, data };
    }));

    const allItems = [];
    let projectsWithObligations = 0;
    let closedWithObligations = 0;
    let suspendedWithObligations = 0;
    for (const { project, data } of perProject) {
      let hasItem = false;
      for (const group of data.groups || []) {
        for (const item of group.items || []) {
          hasItem = true;
          allItems.push({
            ...item,
            project_id: project.id,
            project_code: project.code,
            project_name: project.name_vi || project.name_en || project.code,
            project_status: project.status,
            lifecycle_state: project.lifecycle_state || 'ACTIVE',
            group_key: group.key,
            group_title: group.title,
          });
        }
      }
      if (hasItem) {
        projectsWithObligations += 1;
        if (project.status === 'CLOSED') closedWithObligations += 1;
        if (project.lifecycle_state === 'SUSPENDED') suspendedWithObligations += 1;
      }
    }

    allItems.sort((a, b) =>
      (priorityRank[a.priority] ?? 9) - (priorityRank[b.priority] ?? 9)
      || (Number(b.days_late) || 0) - (Number(a.days_late) || 0)
      || Number(a.project_id) - Number(b.project_id)
      || String(a.group_key).localeCompare(String(b.group_key))
      || String(a.id).localeCompare(String(b.id)));

    const items = allItems.slice(offset, offset + limit);
    res.json({
      total: allItems.length,
      projects_with_obligations: projectsWithObligations,
      closed_with_obligations: closedWithObligations,
      suspended_with_obligations: suspendedWithObligations,
      truncated: allItems.length > offset + items.length,
      items,
    });
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

// GET /api/jobs/attention?project_id= — gom việc quá hạn theo dự án.
// Mọi dòng đều có href deep-link (quy tắc U5). 404 khi không có quyền project.
router.get('/attention', async (req, res) => {
  const pid = intQuery(req.query.project_id, { name: 'project_id' });
  if (!pid) return res.status(400).json({ error: 'project_id required' });
  const { checkProjectAccess } = await import('../lib/project-access.js');
  if (!(await checkProjectAccess(req.user, pid))) return res.status(404).json({ error: 'Project not found' });
  const { collectAttention } = await import('../lib/attention.js');
  const { canAccess } = await import('../lib/permissions.js');
  const canReadPayment = await canAccess(req.user.is_ceo ? 'CEO' : req.user.role, 'payment', 'read', pid, req.user.id);
  const group = req.query.group ? String(req.query.group) : '';
  if (group && !['schedule', 'shop', 'material', 'payment', 'deadline'].includes(group)) {
    return res.status(400).json({ error: 'Unknown attention group' });
  }
  if (!group) {
    const out = await collectAttention(pid, 5, null, { canReadPayment });
    // Breakdown do collector tính trên toàn bộ tập đã lọc (exact:true) —
    // trước đây route đếm lại trên mẫu 100 dòng/nhóm nên KPI sai khi nhóm lớn.
    if (req.query.breakdown !== '1') delete out.breakdown;
    return res.json(out);
  }
  const { limit, offset } = readPage(req.query, { defaultLimit: 25, maxLimit: 100 });
  const priority = ['HIGH', 'MED', 'LOW'].includes(String(req.query.priority || '').toUpperCase())
    ? String(req.query.priority).toUpperCase() : '';
  const rawMinLateDays = Number.parseInt(req.query.min_late_days, 10);
  res.json(await collectAttention(pid, 5, {
    group, limit, offset,
    search: typeof req.query.search === 'string' ? req.query.search : '',
    priority,
    minLateDays: Number.isFinite(rawMinLateDays) ? rawMinLateDays : 0,
  }, { canReadPayment }));
});

// POST /api/jobs/overdue-digest — idempotent daily digest for admins/CEO.
router.post('/overdue-digest', requireRole('admin', 'ceo'), async (req, res) => {
  const { runOverdueDigest } = await import('../lib/attention-digest.js');
  const date = typeof req.body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date)
    ? req.body.date : localDateStr();
  res.json(await runOverdueDigest({
    tenantId: req.user.tenant_id,
    date,
    force: req.body?.force === true,
  }));
});

router.get('/overdue-digest/status', requireRole('admin', 'ceo'), async (req, res) => {
  const { attentionDigestStatus } = await import('../lib/attention-digest.js');
  // Chỉ tóm tắt của tenant người gọi: {at, digest_date, delivered_count} hoặc null.
  res.json({ last_run: attentionDigestStatus(req.user.tenant_id) });
});

// Retention: what the sweeper would prune, and run it on demand. Read-only by
// default so an admin can inspect the plan before anything is deleted.
//
// `POST /retention/run` cố ý chạy **toàn hệ thống** (nó dọn dữ liệu hết hạn của mọi
// tenant, giống hệt cron lúc 00:00) — đó là việc của người vận hành, và quyền đó đã
// được `requireRole('admin','ceo')` cho. Nhưng `GET /retention` chỉ nên **báo cáo
// tenant của người gọi**: trước đây câu đếm không có `tenant_id`, và trong request thì
// RLS có GUC nên nó đã giới hạn theo tenant — tức đúng, nhưng chỉ đúng **khi RLS còn
// đang bật**. Cùng kiểu với mục 11.15 (cron không có GUC ⇒ mở hatch). Ghi rõ điều kiện
// thay vì dựa vào nó trong im lặng.
router.get('/retention', requireRole('admin', 'ceo'), async (req, res) => {
  const { retentionPlan } = await import('../lib/retention.js');
  const db = getDb();
  // `counts[table]` giữ **là số** như trước. Bản đầu tôi đổi nó thành object
  // `{n, scope}` để ghi rõ phạm vi, và `tests/e2e/monitoring.mjs` đỏ ngay — đó là hợp
  // đồng `counts` đã có người dùng. Giờ phạm vi nằm ở bản đồ `scopes` riêng.
  const counts = {};
  const scopes = {};
  for (const target of retentionPlan()) {
    // Cờ `tenantScoped` do `lib/retention.js` khai báo: bảng không có `tenant_id`
    // (bảng phiên toàn cục) thì đếm toàn cục, và `scopes` nói rõ để người đọc không
    // tưởng đó là số của riêng mình.
    const counted = await db.prepare(
      `SELECT count(*)::int AS n FROM ${target.table}${target.tenantScoped ? ' WHERE tenant_id = ?' : ''}`,
    ).getAsync(...(target.tenantScoped ? [req.user.tenant_id] : []));
    counts[target.table] = counted?.n ?? 0;
    scopes[target.table] = target.tenantScoped ? 'tenant' : 'global';
  }
  res.json({
    plan: retentionPlan(),
    counts,
    scopes,
    note: 'Bảng `global` là bảng phiên toàn cục, không lọc theo tenant được; '
      + 'POST /api/jobs/retention/run thì dọn toàn hệ thống.',
  });
});

// Chạy tay. Cố ý **không** giới hạn theo tenant: đây là việc của người vận hành và
// nó dọn giống hệt cron lúc 00:00 (cron cũng gọi không tham số). Chỉ có `requireRole`
// bảo vệ — giống hệt các route vận hành khác như `/escalate-tvgs`.
// `runRetention()` tự lo phạm vi: nó liệt kê tenant ở chế độ hệ thống rồi đếm/xoá
// từng tenant dưới `runWithTenant` + `tenant_id` tường minh, nên request này của
// admin tenant A vẫn dọn được tenant B (RLS của request không thu hẹp lượt dọn).
//
// LƯU Ý: route này từng bị tôi xoá nhầm khi sửa `GET /retention` — bản thay thế chỉ
// giữ lại GET, và `tests/e2e/monitoring.mjs` đỏ với 404. Bài kiểm gate bắt được.
router.post('/retention/run', requireRole('admin', 'ceo'), async (req, res) => {
  const { runRetention } = await import('../lib/retention.js');
  const { withAudit } = await import('../lib/with-audit.js');
  // Ops M1: nút chạy tay chỉ dọn tenant của người gọi (cron 00:00 vẫn toàn
  // hệ thống qua runRetention() không tham số) và ghi audit lần chạy.
  const result = await runRetention(req.user.tenant_id);
  await withAudit(req, {
    action: 'RETENTION_RUN', resourceType: 'retention',
    context: { tenant_id: req.user.tenant_id, scope: 'tenant' },
    after: result, note: `Chạy retention tenant ${req.user.tenant_id} từ HTTP`,
  }, null);
  res.json(result);
});

// Lịch snapshot điều hành (Batch E): tới ngày/giờ VN đã hẹn thì chụp
// project_history snapshot và thông báo người đặt lịch. Cron không tham số
// quét toàn hệ thống; nút chạy tay chỉ tenant của người bấm.
export async function runReportSchedules(scopeTenantId = null) {
  const db = getDb();
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Ho_Chi_Minh', weekday: 'short', hour: '2-digit', hour12: false }).formatToParts(new Date());
  const DAYMAP = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  const isoDay = DAYMAP[parts.find((p) => p.type === 'weekday')?.value];
  const vnHour = Number(parts.find((p) => p.type === 'hour')?.value) % 24;
  const today = businessToday();
  const clauses = ['enabled', 'weekday = ?', 'hour <= ?', '(last_sent_date IS NULL OR last_sent_date < ?::date)'];
  const params = [isoDay, vnHour, today];
  if (scopeTenantId != null) { clauses.push('tenant_id = ?'); params.push(scopeTenantId); }
  const due = await db.prepare(`SELECT * FROM report_schedules WHERE ${clauses.join(' AND ')} ORDER BY id`).allAsync(...params);
  let sent = 0;
  const failures = [];
  for (const sch of due) {
    try {
      const { captureSnapshot } = await import('../lib/project-snapshots.js');
      const client = await db.getPool().connect();
      let snapId = null;
      try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.current_tenant', $1, true)", [String(sch.tenant_id)]);
        const snap = await captureSnapshot(client, { tenantId: sch.tenant_id, projectId: sch.project_id, reason: `REPORT_SCHEDULE:${sch.id}` });
        snapId = snap.id;
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw e;
      } finally { client.release(); }
      if (sch.created_by) {
        await insertNotification(db, sch.tenant_id, sch.created_by, 'Snapshot điều hành đã sẵn sàng',
          `Lịch snapshot dự án #${sch.project_id} vừa chụp (snapshot #${snapId}, ngày ${today}).`, sch.project_id, 'report_schedule', sch.id, 'info');
      }
      await db.prepare('UPDATE report_schedules SET last_sent_date = ?, updated_at = now() WHERE id = ?').runAsync(today, sch.id);
      sent += 1;
    } catch (e) {
      failures.push(`${sch.id}: ${e.message}`);
    }
  }
  return { due: due.length, sent, failures };
}

router.post('/report-schedules/run', requireRole('admin', 'ceo'), async (req, res) => {
  res.json(await runReportSchedules(req.user.tenant_id));
});

// AI SLA watcher (v0.7.0): overdue submittals → LLM drafts (human approves).
// Same hourly cadence as TVGS; drafts never auto-send.
// Nút "Chạy ngay" chỉ chạy **tenant của người bấm**; cron gọi không tham số nên
// vẫn quét toàn hệ thống.
router.post('/ai-sla-watch', requireRole('admin', 'ceo'), async (req, res) => {
  const { runAiSlaWatch } = await import('../lib/ai/watcher.js');
  res.json(await runAiSlaWatch({ scopeTenantId: req.user.tenant_id }));
});

router.get('/ai-sla-watch/status', requireRole('admin', 'ceo'), async (req, res) => {
  const { aiWatchStatus } = await import('../lib/ai/watcher.js');
  res.json(aiWatchStatus(req.user.tenant_id));
});

// ERP SFTP push, manual (Wave 3 C2): {profile_id, project_id} → ledger CSV upload.
// No auto-cron in v1 (accountants push on close schedule). Secrets from env.
// CEO không đẩy ERP (người vận hành là admin/accounting) — giữ requireRole
// khớp entry payment.write ở permission-middleware, tránh 403 oan như M3 cũ.
router.post('/erp-push', requireRole('admin', 'accounting'), async (req, res) => {
  const { profile_id, project_id } = req.body || {};
  if (!Number.isInteger(profile_id) || !Number.isInteger(project_id)) {
    return res.status(400).json({ error: 'profile_id + project_id (ints) required' });
  }
  const { getEntitlements, hasFeature } = await import('../lib/entitlements.js');
  const ent = await getEntitlements(req.user.tenant_id);
  if (!hasFeature(ent, 'erp-export')) {
    return res.status(403).json({ error: `Plan '${ent.plan}' lacks feature 'erp-export'` });
  }
  try {
    const { getDb } = await import('../db/index.js');
    const { checkProjectAccess } = await import('../lib/project-access.js');
    const db = getDb();
    // Project membership is checked here: this path has no /projects/:id
    // segment, so permissionMiddleware resolved projectId = null and canAccess
    // returned true for any role with `payment write` — an ACCOUNTING user
    // assigned to one project could upload any project's AP ledger.
    if (!(await checkProjectAccess(req.user, project_id))) {
      return res.status(404).json({ error: 'Project not found' });
    }
    const profile = await db.prepare('SELECT connector FROM erp_profiles WHERE id = ? AND tenant_id = ?').getAsync(profile_id, req.user.tenant_id);
    if (!profile) return res.status(404).json({ error: 'ERP profile not found' });
    if (profile.connector === 'fast') {
      const { pushFastPRs } = await import('../lib/erp-fast.js');
      return res.json(await pushFastPRs({ tenantId: req.user.tenant_id, profileId: profile_id, projectId: project_id }));
    }
    if (profile.connector === 'webhook') {
      return res.status(422).json({ error: 'webhook profiles push via events, not this endpoint (see /api/erp/webhooks/test)' });
    }
    const { pushLedger } = await import('../lib/erp-push.js');
    res.json(await pushLedger({ tenantId: req.user.tenant_id, profileId: profile_id, projectId: project_id }));
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

// Auto-run every hour.
// Overlap guards (P1): a slow run must never stack with the next tick —
// if the previous run is still in flight, skip + log instead of doubling
// notifications. Timers are intentionally NOT unref'd and never cleared:
// the backend is a long-lived server process and these crons are part of its
// steady-state duties (clearing them on shutdown is handled by process exit).
let _tvgsRunning = false;
let _ballRunning = false;
let _slaRunning = false;
let _backupRunning = false;
let _backupDay = null; // local YYYY-MM-DD đã chạy thành công
const localDateKey = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
let _digestRunning = false;
let _digestDay = null;
let _retentionRunning = false;
let _reportRunning = false;
let _retentionDay = null;
if (process.env.NODE_ENV !== 'test') {
  setInterval(() => {
    if (_tvgsRunning) { console.log('[cron] TVGS escalation skipped (previous run still in flight)'); return; }
    _tvgsRunning = true;
    runTvgsEscalation()
      .catch(e => console.error('[escalate-tvgs cron]', e.message))
      .finally(() => { _tvgsRunning = false; });
  }, 3600000);
  console.log('[cron] TVGS escalation scheduled every 1h');
  setInterval(() => {
    if (_ballRunning) { console.log('[cron] Ball escalation skipped (previous run still in flight)'); return; }
    _ballRunning = true;
    runBallEscalation()
      .catch(e => console.error('[ball-escalate cron]', e.message))
      .finally(() => { _ballRunning = false; });
  }, 3600000);
  console.log('[cron] Ball-in-court escalation scheduled every 1h');
  setInterval(async () => {
    if (_slaRunning) { console.log('[cron] AI SLA watcher skipped (previous run still in flight)'); return; }
    _slaRunning = true;
    try {
      const { runAiSlaWatch } = await import('../lib/ai/watcher.js');
      await runAiSlaWatch();
    } catch (e) { console.error('[ai-sla-watch cron]', e.message); }
    finally { _slaRunning = false; }
  }, 3600000);
  console.log('[cron] AI SLA watcher scheduled every 1h');
  // Daily backup (SRS NFR): mỗi giờ kiểm tra một lần, chạy khi sang giờ hẹn
  // (BACKUP_HOUR, mặc định 02:00) và hôm nay chưa chạy. Overlap guard chung.
  setInterval(async () => {
    try {
      const { runBackup, backupHour, lastRun } = await import('../lib/backup.js');
      const now = new Date();
      const today = localDateKey(now);
      if (now.getHours() !== backupHour() || _backupDay === today) return;
      if (_backupRunning) { console.log('[cron] backup skipped (previous run still in flight)'); return; }
      if (lastRun() && !lastRun().error && localDateKey(new Date(lastRun().at)) === today) { _backupDay = today; return; }
      _backupRunning = true;
      await runBackup();
      _backupDay = today;
      console.log('[cron] daily backup ok');
    } catch (e) { console.error('[backup cron]', e.message); }
    finally { _backupRunning = false; }
  }, 3600000);
  console.log('[cron] daily backup scheduled (hourly check)');
  setInterval(async () => {
    try {
      const { runOverdueDigest, digestHour } = await import('../lib/attention-digest.js');
      const now = new Date();
      const today = localDateKey(now);
      if (now.getHours() < digestHour() || _digestDay === today) return;
      if (_digestRunning) { console.log('[cron] overdue digest skipped (previous run still in flight)'); return; }
      _digestRunning = true;
      const tenants = await getDb().prepare('SELECT id FROM tenants').allAsync();
      const failed = [];
      for (const tenant of tenants) {
        try {
          await runOverdueDigest({ tenantId: tenant.id, date: today });
        } catch (e) {
          failed.push(`${tenant.id}: ${e.message}`);
          console.error(`[overdue-digest cron] tenant ${tenant.id} failed:`, e.message);
        }
      }
      // Mark the day done only when every tenant succeeded — otherwise the next
      // hourly tick retries instead of the digest being lost for 24h.
      if (failed.length) console.error(`[cron] overdue digest incomplete (${failed.length}/${tenants.length} tenants) — will retry`);
      else { _digestDay = today; console.log('[cron] overdue digest ok'); }
    } catch (e) { console.error('[overdue-digest cron]', e.message); }
    finally { _digestRunning = false; }
  }, 3600000);
  console.log('[cron] overdue digest scheduled (hourly check)');
  // Retention sweep, once a day just after midnight: expired sessions and
  // telemetry only, never business or audit data (lib/retention.js).
  setInterval(async () => {
    try {
      const { runRetention } = await import('../lib/retention.js');
      const now = new Date();
      const today = localDateKey(now);
      if (now.getHours() !== 0 || _retentionDay === today) return;
      if (_retentionRunning) { console.log('[cron] retention skipped (previous run still in flight)'); return; }
      _retentionRunning = true;
      const report = await runRetention();
      _retentionDay = today;
      const removed = report.results.reduce((sum, r) => sum + (r.deleted || 0), 0);
      console.log(`[cron] retention ok — ${removed} dòng dọn (${report.results.map((r) => `${r.table}:${r.deleted || 'giữ'}`).join(', ')})`);
    } catch (e) { console.error('[retention cron]', e.message); }
    finally { _retentionRunning = false; }
  }, 3600000);
  console.log('[cron] daily retention scheduled (hourly check)');
  setInterval(async () => {
    if (_reportRunning) { console.log('[cron] report schedules skipped (previous run still in flight)'); return; }
    _reportRunning = true;
    try {
      const r = await runReportSchedules();
      if (r.due) console.log(`[cron] report snapshots sent=${r.sent} due=${r.due}${r.failures.length ? ` failures=${r.failures.join('; ')}` : ''}`);
    } catch (e) { console.error('[report-schedules cron]', e.message); }
    finally { _reportRunning = false; }
  }, 3600000);
  console.log('[cron] report schedules scheduled (hourly check)');
}

export default router;
