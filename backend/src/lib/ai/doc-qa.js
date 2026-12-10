// Document Q&A (P0-8 U1): trả lời từ các chunk retrieval đã có sẵn
// (ai_embeddings qua retrieve()), trích nguyên văn — không gọi model sinh
// văn tự do ở đơn vị đầu. Citation do server dựng từ hàng retrieval thật;
// snippet là nguyên văn chunk_text, không phải model tự nghĩ ra id.

export function answerDocuments({ rows = [], locale = 'vi', asOf = null, formulaVersion = null } = {}) {
  const vi = locale !== 'en';
  if (!rows.length) {
    return {
      answer: vi
        ? 'Không tìm thấy hồ sơ liên quan đã xác minh trong phạm vi dự án được hỏi.'
        : 'No verified related records found in the requested project scope.',
      structured_answer: { summary: vi ? 'Không đủ dữ liệu.' : 'Insufficient data.', claims: [], narratives: [] },
      metrics: [],
      citations: [],
      intent: 'documents',
      locale,
      answer_source: 'deterministic',
      provider: null,
      model: null,
      provider_status: 'NOT_REQUIRED',
      fallback: false,
      fallback_reason: null,
      attempts: 0,
      formula_version: formulaVersion,
      as_of: asOf,
    };
  }
  const citations = rows.map((r) => ({
    resource_type: r.resource_type,
    resource_id: r.resource_id,
    project_id: r.project_id ?? null,
    snippet: String(r.chunk_text || '').slice(0, 600),
    distance: r.dist != null ? Number(r.dist) : null,
  }));
  const narratives = citations.map((c) => ({
    source_id: `${c.resource_type}:${c.resource_id}`,
    text: c.snippet,
  }));
  const summary = vi
    ? `Tìm thấy ${citations.length} hồ sơ liên quan (trích nguyên văn bên dưới).`
    : `Found ${citations.length} related records (verbatim excerpts below).`;
  const lines = [summary, ...narratives.map((n) => `${n.text} [#${n.source_id}]`)];
  return {
    answer: lines.join('\n'),
    structured_answer: { summary, claims: [], narratives },
    metrics: [],
    citations,
    intent: 'documents',
    locale,
    answer_source: 'deterministic',
    provider: null,
    model: null,
    provider_status: 'NOT_REQUIRED',
    fallback: false,
    fallback_reason: null,
    attempts: 0,
    formula_version: formulaVersion,
    as_of: asOf,
  };
}
