// Nhật ký quyết định AI (P0-8, bảng ai_decisions từ 9999ci).
// Ghi sau khi câu trả lời đã được retain (evidence_id nối qa_answer_evidence).
// Lỗi ghi log không nuốt im lặng: in ra stderr để vận hành thấy, nhưng không
// làm hỏng câu trả lời đã trả cho người dùng.
import { getDb } from '../../db/index.js';

export async function logAiDecision({ tenantId, projectId = null, userId, question, intent = null, outcome, citationsCount = 0, evidenceId = null, provider = null, model = null } = {}) {
  try {
    await getDb().prepare(
      `INSERT INTO ai_decisions (tenant_id, project_id, user_id, question, intent, outcome, citations_count, evidence_id, provider, model)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).runAsync(tenantId, projectId, userId, String(question || '').slice(0, 2000), intent, outcome, citationsCount, evidenceId, provider, model);
  } catch (e) {
    console.error('[ai-decisions] ghi nhật ký thất bại:', e.message);
  }
}

export async function isTenantAiEnabled(tenantId) {
  const row = await getDb().prepare('SELECT ai_enabled FROM tenants WHERE id = ?').getAsync(tenantId);
  return row?.ai_enabled !== false;
}
