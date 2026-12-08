// AI SLA watcher (v0.7.0 §3): overdue submittals → LLM-drafted nudges.
// Human-in-the-loop: drafts land in ai_drafts (pending); NOTHING sends until a
// user approves in the assistant panel. Dedupe: one pending draft per
// submittal per 24h. Monthly cap enforced inside callChat.
import { getDb } from '../../db/index.js';
import { callChat } from './providers.js';
import { getEntitlements, hasFeature } from '../entitlements.js';

// Trạng thái theo tenant. Trước đây `_lastRun/_lastResult` là biến cấp module
// dùng chung: tenant 2 chạy watcher xong thì admin tenant 1 đọc GET status lại
// thấy `tenant_id: 2`, mã submittal và số ngày quá hạn của tenant 2. Khoá theo
// tenant để mỗi người chỉ đọc được lần chạy của chính mình.
const _statusByTenant = new Map();
export function aiWatchStatus(tenantId) {
  const entry = _statusByTenant.get(Number(tenantId));
  return { last_run: entry?.last_run ?? null, last_result: entry?.last_result ?? null };
}

const DRAFT_SYSTEM = `Bạn viết tin nhắn nhắc việc cho quản lý dự án xây dựng.
- Tiếng Việt, súc tích (≤4 câu), nêu rõ: mã submittal, dự án, quá hạn mấy ngày, hành động cần làm.
- Không bịa tên người, số liệu ngoài NGỮ CẢNH. Chỉ trả về nội dung tin nhắn.`;

// `scopeTenantId`:
//   • `null` (mặc định) — chạy **toàn hệ thống**. Đây là đường cron, không có ngữ
//     cảnh tenant, nên nó phải thấy mọi tenant.
//   • một số tenant — chỉ chạy tenant đó. Nút "Chạy ngay" của admin truyền tenant
//     của người bấm; trước đây nó gọi không tham số nên chạy cả hệ thống và phản
//     hồi trả về mã submittal của tenant khác.
export async function runAiSlaWatch({ maxDrafts = 20, scopeTenantId = null } = {}) {
  const db = getDb();
  const scoped = scopeTenantId == null ? null : Number(scopeTenantId);
  const tenants = scoped == null
    ? await db.prepare(
      `SELECT DISTINCT tenant_id FROM ai_provider_configs WHERE purpose = 'chat' AND enabled`
    ).allAsync()
    : [{ tenant_id: scoped }];
  const drafted = [];
  const draftedByTenant = new Map();
  for (const { tenant_id } of tenants) {
    const entitlements = await getEntitlements(tenant_id);
    if (!hasFeature(entitlements, 'ai-assistant')) continue;
    // Hạn mức phải **mỗi tenant**, không phải toàn cục.
    //
    // Trước đây `drafted` khai báo ngoài vòng lặp tenant và điều kiện dừng là
    // `drafted.length >= maxDrafts` ⇒ tenant đứng đầu danh sách tiêu hết ngân sách
    // (`LIMIT maxDrafts` trong SQL là *mỗi tenant*), rồi mọi tenant sau đều `break`
    // ngay ở dòng đầu vòng lặp con và **không bao giờ** nhận draft nào. Thứ tự
    // `SELECT DISTINCT tenant_id` không bảo đảm gì, nên tenant nào bị bỏ là ngẫu nhiên
    // theo lần chạy. Nay đếm riêng từng tenant.
    let draftedForTenant = 0;
    const tenantItems = [];
    const overdue = await db.prepare(
      `SELECT ms.id, ms.submittal_code, ms.sla_deadline, ms.supervisor_deadline,
              GREATEST(
                CURRENT_DATE - LEAST(
                  COALESCE(ms.sla_deadline, ms.supervisor_deadline),
                  COALESCE(ms.supervisor_deadline, ms.sla_deadline)
                ), 0
              ) AS days_late,
              p.id AS project_id, p.code AS project_code, p.pm_user_id
       FROM material_submittals ms JOIN projects p ON p.id = ms.project_id
       WHERE p.tenant_id = ? AND ms.status = 'SUBMITTED'
         AND (ms.sla_deadline < CURRENT_DATE OR ms.supervisor_deadline < CURRENT_DATE)
         AND NOT EXISTS (
           SELECT 1 FROM ai_drafts d
           WHERE d.kind = 'sla_nudge'
             AND d.payload->>'submittal_id' = ms.id::text
             AND d.created_at > now() - interval '24 hours')
       ORDER BY LEAST(ms.sla_deadline, ms.supervisor_deadline) ASC
       LIMIT ?`
    ).allAsync(tenant_id, maxDrafts);
    for (const sub of overdue) {
      if (draftedForTenant >= maxDrafts) break;
      const daysLate = Math.max(Number(sub.days_late) || 0, 0);
      try {
        const r = await callChat(tenant_id, {
          system: DRAFT_SYSTEM,
          user: `Submittal ${sub.submittal_code} (dự án ${sub.project_code}) quá hạn ${daysLate} ngày. Viết tin nhắn nhắc TVGS/PM xử lý.`,
          maxTokens: 200,
        });
        let notifyUser = sub.pm_user_id;
        if (!notifyUser) {
          const admin = await db.prepare(
            `SELECT id FROM users WHERE tenant_id = ? AND (role = 'admin' OR is_ceo) ORDER BY id LIMIT 1`
          ).getAsync(tenant_id);
          notifyUser = admin?.id || null;
        }
        await db.prepare(
          `INSERT INTO ai_drafts (tenant_id, project_id, kind, title, body, payload)
           VALUES (?, ?, 'sla_nudge', ?, ?, ?)`
        ).runAsync(tenant_id, sub.project_id, `[AI] Nhắc submittal ${sub.submittal_code} quá hạn`,
          r.text, JSON.stringify({
            submittal_id: sub.id, notify_user_id: notifyUser,
            resource_type: 'material_submittal', resource_id: sub.id,
            severity: 'warning', provider: r.provider, model: r.model,
          }));
        // Webhook fan-out (Wave D4): draft created (human still approves).
        try {
          const { emitWebhook } = await import('../erp-webhook.js');
          await emitWebhook(tenant_id, 'ai_draft.created', {
            kind: 'sla_nudge', submittal_id: sub.id, project_id: sub.project_id,
          });
        } catch {}
        draftedForTenant += 1;
        const item = {
          tenant_id: Number(tenant_id),
          submittal_id: sub.id, submittal_code: sub.submittal_code, days_late: daysLate,
        };
        drafted.push(item);
        tenantItems.push(item);
      } catch (e) {
        console.error(`[ai-watch] submittal ${sub.id}:`, e.message);
      }
    }
    draftedByTenant.set(Number(tenant_id), tenantItems);
  }
  const at = new Date().toISOString();
  for (const [tid, items] of draftedByTenant) {
    _statusByTenant.set(tid, { last_run: at, last_result: { drafted_count: items.length, items } });
  }
  if (scoped != null) {
    // Tenant được gọi tường minh nhưng không có quyền/không có việc: vẫn trả
    // trạng thái rỗng của chính nó thay vì rơi về trạng thái tenant khác.
    if (!_statusByTenant.has(scoped)) {
      _statusByTenant.set(scoped, { last_run: at, last_result: { drafted_count: 0, items: [] } });
    }
    return _statusByTenant.get(scoped).last_result;
  }
  return { drafted_count: drafted.length, items: drafted };
}
