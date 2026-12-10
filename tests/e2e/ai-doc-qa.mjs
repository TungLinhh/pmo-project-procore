import '../tools/require-test-target.mjs';
// P0-8 đơn vị đầu: /ask mode=documents qua retrieval() thật (mock embed của
// harness), citation server dựng trỏ đúng chunk thật, câu không có hồ sơ bị
// từ chối với citations=[]; công tắc tenant ai_enabled chặn cả hai đường và
// ghi ai_decisions. Marker hiếm để mock bag-of-words khớp đúng issue seed.
import { api, loginAs, J, ok, psql, summary } from './lib.mjs';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';
import { getOwnerDb, closeDb } from '../../backend/src/db/index.js';
import { CHAT_MODEL, EMBED_MODEL } from '../../backend/src/lib/ai/model-preference.js';

const T = await loginAs('admin@hbg.com');
ok(!!T, 'login admin');
const H = { Authorization: `Bearer ${T}` };
const stamp = Date.now();
const projA = await api('/api/projects', { method: 'POST', ...J(T, { code: `AIDOCA-${stamp}`, name_vi: 'AI doc A' }) });
const projB = await api('/api/projects', { method: 'POST', ...J(T, { code: `AIDOCB-${stamp}`, name_vi: 'AI doc B trống' }) });
ok(!!projA.data?.id && !!projB.data?.id, `tạo 2 dự án (A=${projA.data?.id} B=${projB.data?.id})`);
const PID = projA.data.id; const OID = projB.data.id;

const owner = getOwnerDb();
const tenantId = Number((await owner.prepare('SELECT tenant_id FROM projects WHERE id = ?').getAsync(PID)).tenant_id);
const issue = await owner.prepare(
  `INSERT INTO issues (tenant_id, project_id, title, body, severity, status) VALUES (?, ?, 'ZXYQVTVALVE van xả alpha', 'ZXYQVTVALVE áp suất van xả cần kiểm tra định kỳ', 'MEDIUM', 'OPEN') RETURNING id`,
).getAsync(tenantId, PID);
const ISSUE = Number(issue.id);

cleanupRowsOnExit([
  ['ai_decisions', `tenant_id = ${tenantId} AND project_id IN (${PID}, ${OID})`],
  ['ai_embeddings', `project_id IN (${PID}, ${OID})`],
  // qa_answer_evidence không xoá được (trigger bất biến 9999az) — giữ lại là
  // đúng thiết kế; scratch DB của harness bị huỷ sau bài nên không rác.
  ['issues', `id = ${ISSUE}`],
  ['audit_log', `context->>'project_id' IN ('${PID}', '${OID}')`],
  ['projects', `id IN (${PID}, ${OID})`],
]);

// Cấu hình embed/chat mock như ai-assistant.mjs (route đã duyệt model).
const cfg = await api('/api/ai/config', {
  method: 'PUT',
  ...J(T, { configs: [
    { purpose: 'chat', provider: 'openrouter', model: CHAT_MODEL },
    { purpose: 'embed', provider: 'openrouter', model: EMBED_MODEL },
  ] }),
});
ok(cfg.status === 200, `cấu hình AI mock (status=${cfg.status} ${JSON.stringify(cfg.data).slice(0, 150)})`);
const bf = await api('/api/ai/backfill', { method: 'POST', headers: H, body: '{}' });
ok(bf.status === 200 && bf.data?.embedded >= 1, `backfill nhúng corpus (embedded=${bf.data?.embedded})`);

const askDoc = (projectId, question) => api('/api/ai/ask', {
  method: 'POST', ...J(T, { mode: 'documents', project_id: projectId, question }),
});
const hit = await askDoc(PID, 'ZXYQVTVALVE van xả alpha là gì?');
ok(hit.status === 200, `ask documents 200 (status=${hit.status} ${JSON.stringify(hit.data).slice(0, 200)})`);
const citations = hit.data?.citations || [];
ok(citations.length >= 1 && citations.some((c) => Number(c.resource_id) === ISSUE),
  `citation trỏ đúng issue seed (citations=${JSON.stringify(citations.map((c) => [c.resource_type, c.resource_id]))})`);
ok(citations.every((c) => String(c.snippet || '').includes('ZXYQVTVALVE')),
  'mọi snippet là nguyên văn chunk chứa marker');
ok(!!hit.data?.evidence_id, `có evidence_id (got ${hit.data?.evidence_id})`);

const miss = await askDoc(OID, 'ZXYQVTVALVE van xả alpha là gì?');
ok(miss.status === 200 && (miss.data?.citations || []).length === 0,
  `dự án trống -> từ chối citations=[] (status=${miss.status} citations=${miss.data?.citations?.length})`);

// ai_decisions: ANSWERED + REFUSED + evidence nối đúng.
const decA = Number(psql(`SELECT count(*) FROM ai_decisions WHERE tenant_id=${tenantId} AND project_id=${PID} AND outcome='ANSWERED' AND intent='documents';`));
const decRefused = Number(psql(`SELECT count(*) FROM ai_decisions WHERE tenant_id=${tenantId} AND project_id=${OID} AND outcome='REFUSED';`));
ok(decA >= 1 && decRefused >= 1, `ai_decisions ghi ANSWERED/REFUSED (answered=${decA} refused=${decRefused})`);

// Công tắc tenant: tắt -> 403 AI_DISABLED + BLOCKED; bật lại -> chạy.
const off = await api('/api/ai/tenant-setting', { method: 'POST', ...J(T, { enabled: false }) });
ok(off.status === 200 && off.data?.ai_enabled === false, `tắt AI tenant (status=${off.status})`);
const blocked = await askDoc(PID, 'ZXYQVTVALVE van xả alpha là gì?');
ok(blocked.status === 403 && blocked.data?.error === 'AI_DISABLED', `ask bị chặn khi tắt (status=${blocked.status} err=${blocked.data?.error})`);
const decBlocked = Number(psql(`SELECT count(*) FROM ai_decisions WHERE tenant_id=${tenantId} AND outcome='BLOCKED';`));
ok(decBlocked >= 1, `ai_decisions ghi BLOCKED (blocked=${decBlocked})`);
const on = await api('/api/ai/tenant-setting', { method: 'POST', ...J(T, { enabled: true }) });
ok(on.status === 200 && on.data?.ai_enabled === true, `bật lại AI tenant (status=${on.status})`);
const back = await askDoc(PID, 'ZXYQVTVALVE van xả alpha là gì?');
ok(back.status === 200 && (back.data?.citations || []).length >= 1, `bật lại -> ask chạy (status=${back.status})`);

await closeDb();
summary();
