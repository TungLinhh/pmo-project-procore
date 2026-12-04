// Client-safe error body, shared by the global error handler and by any route
// that answers 5xx directly.
//
// 4xx messages are authored by us and stay. 5xx messages come from
// Postgres/internal code and can leak relation names, constraint text and row
// values, so in production they are logged and replaced with a generic string.
// A route that does `res.status(500).json({ error: e.message, stack: e.stack })`
// bypasses the global handler entirely and leaks a full stack trace — this
// module exists so those routes can opt in instead of re-implementing (or
// forgetting) the rule.
export function errorBody(err) {
  const status = err?.status || 500;
  // `code` do route tự đặt (OVER_RECEIPT, INSUFFICIENT_STOCK…) là hợp đồng API,
  // không phải chi tiết Postgres — trả cả ở 4xx. Mã lỗi Postgres thuần số
  // (23505…) vẫn bị bỏ vì đó là chi tiết nội bộ.
  const appCode = status < 500 && /^[A-Z][A-Z0-9_]+$/.test(err?.code || '');
  const details = /^AI_[A-Z_]+$/.test(err?.code || '') || appCode
    ? { code: err.code, ...(err.retryAfterMs ? { retry_after_ms: err.retryAfterMs } : {}) }
    : {};
  if (status < 500 || process.env.NODE_ENV !== 'production') {
    return { error: err?.message || 'Internal error', ...details };
  }
  return { error: 'Internal error', ...details };
}
