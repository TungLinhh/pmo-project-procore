// AI SLA watcher (v0.7.0 §3): overdue submittals → LLM-drafted nudges.
// Human-in-the-loop: drafts land in ai_drafts (pending); NOTHING sends until a
// user approves in the assistant panel. Dedupe: one pending draft per
// submittal per 24h. Monthly cap enforced inside callChat.
//
// Miền dữ liệu: shop submittal VÀ material submittal, mỗi miền đọc đúng một
// nguồn do `lib/source-of-truth.js` quyết định (v2 `submittals` hay bảng legacy
// tương ứng). Trước đây watcher chỉ quét `material_submittals`, nên submittal
// v2 không bao giờ có draft.
import { getDb } from '../../db/index.js';
import { callChat } from './providers.js';
import { getEntitlements, hasFeature } from '../entitlements.js';
import { isTenantAiEnabled } from './decisions.js';
import {
  classifySubmittal, resolveSourcesForTenant, submittalDeadline,
  readMaterialSubmittals, readShopSubmittals,
} from '../source-of-truth.js';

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

const SLA_REVIEW_DAYS = 3;
const DAY_MS = 86400000;
const daysLateOf = (row) => {
  const deadline = submittalDeadline(row, SLA_REVIEW_DAYS);
  if (deadline == null) return 0;
  return Math.max(0, Math.floor((Date.now() - new Date(`${deadline}T00:00:00`).getTime()) / DAY_MS));
};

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
    // Công tắc tenant (9999ci): tắt AI là tắt cả watcher tạo draft bằng model.
    if (!(await isTenantAiEnabled(tenant_id))) continue;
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
    const scanned = { shop: 0, material: 0 };
    const sourcesSeen = { shop: new Set(), material: new Set() };
    const candidates = [];

    const sourcesByProject = await resolveSourcesForTenant(tenant_id, db);
    const projects = sourcesByProject.size
      ? await db.prepare(
        `SELECT id, code, pm_user_id FROM projects
          WHERE tenant_id = ? AND id = ANY(?) ORDER BY id`,
      ).allAsync(tenant_id, [...sourcesByProject.keys()])
      : [];
    for (const project of projects) {
      const resolved = sourcesByProject.get(Number(project.id));
      const [shopRows, materialRows] = await Promise.all([
        readShopSubmittals(project.id, db, resolved),
        readMaterialSubmittals(project.id, db, resolved),
      ]);
      const consider = (row, domain, resourceType) => {
        scanned[domain] += 1;
        sourcesSeen[domain].add(resolved[domain === 'shop' ? 'shop_submittals' : 'material_submittals'].source);
        if (!classifySubmittal(row, { reviewDays: SLA_REVIEW_DAYS }).isOverdue) return;
        candidates.push({
          id: row.id, code: row.code, project_id: project.id, project_code: project.code,
          pm_user_id: project.pm_user_id, resource_type: resourceType, domain,
          days_late: daysLateOf(row), deadline: submittalDeadline(row, SLA_REVIEW_DAYS),
        });
      };
      // shop_drawings legacy không có hạn TVGS/SLA → không phải ứng viên nhắc việc;
      // chỉ submittals v2 của miền shop mới có hạn suy ra từ ngày trình.
      for (const row of shopRows) if (row.source === 'v2') consider(row, 'shop', 'submittal');
      for (const row of materialRows) consider(row, 'material', row.source === 'v2' ? 'submittal' : 'material_submittal');
    }
    candidates.sort((a, b) => String(a.deadline).localeCompare(String(b.deadline)) || a.id - b.id);
    // Chia suất công bằng giữa hai miền: trước đây chỉ có một miền nên thứ tự
    // toàn cục là đủ; thêm miền thứ hai thì 50 hồ sơ shop cũ có thể nuốt hết
    // maxDrafts và material không bao giờ được nhắc. Xen kẽ giữ nguyên thứ tự
    // hạn trong từng miền.
    const byDomain = { shop: candidates.filter((c) => c.domain === 'shop'), material: candidates.filter((c) => c.domain === 'material') };
    const queue = [];
    for (let i = 0; queue.length < candidates.length; i++) {
      for (const domain of ['shop', 'material']) if (byDomain[domain][i]) queue.push(byDomain[domain][i]);
    }
    candidates.length = 0;
    candidates.push(...queue);

    for (const sub of candidates) {
      if (draftedForTenant >= maxDrafts) break;
      const daysLate = sub.days_late;
      try {
        // Dedupe theo (resource_type, id): id của bảng này trùng số với bảng khác.
        const existing = await db.prepare(
          `SELECT 1 FROM ai_drafts d
            WHERE d.kind = 'sla_nudge'
              AND d.payload->>'resource_type' = ?
              AND d.payload->>'submittal_id' = ?
              AND d.created_at > now() - interval '24 hours' LIMIT 1`
        ).getAsync(sub.resource_type, String(sub.id));
        if (existing) continue;
        const r = await callChat(tenant_id, {
          system: DRAFT_SYSTEM,
          user: `Submittal ${sub.code} (dự án ${sub.project_code}) quá hạn ${daysLate} ngày. Viết tin nhắn nhắc TVGS/PM xử lý.`,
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
        ).runAsync(tenant_id, sub.project_id, `[AI] Nhắc submittal ${sub.code} quá hạn`,
          r.text, JSON.stringify({
            submittal_id: sub.id, notify_user_id: notifyUser,
            resource_type: sub.resource_type, resource_id: sub.id,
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
          submittal_id: sub.id, submittal_code: sub.code, days_late: daysLate,
          resource_type: sub.resource_type,
        };
        drafted.push(item);
        tenantItems.push(item);
      } catch (e) {
        console.error(`[ai-watch] submittal ${sub.id}:`, e.message);
      }
    }
    draftedByTenant.set(Number(tenant_id), {
      items: tenantItems,
      scanned,
      sources: {
        shop: [...sourcesSeen.shop].join('|') || 'none',
        material: [...sourcesSeen.material].join('|') || 'none',
      },
    });
  }
  const at = new Date().toISOString();
  for (const [tid, detail] of draftedByTenant) {
    _statusByTenant.set(tid, {
      last_run: at,
      last_result: {
        drafted_count: detail.items.length,
        items: detail.items,
        scanned: detail.scanned,
        sources: detail.sources,
      },
    });
  }
  if (scoped != null) {
    // Tenant được gọi tường minh nhưng không có quyền/không có việc: vẫn trả
    // trạng thái rỗng của chính nó thay vì rơi về trạng thái tenant khác.
    if (!_statusByTenant.has(scoped)) {
      _statusByTenant.set(scoped, {
        last_run: at,
        last_result: { drafted_count: 0, items: [], scanned: { shop: 0, material: 0 }, sources: { shop: 'none', material: 'none' } },
      });
    }
    return _statusByTenant.get(scoped).last_result;
  }
  return { drafted_count: drafted.length, items: drafted };
}
