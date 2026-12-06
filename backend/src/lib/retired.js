// Endpoint legacy đã nghỉ hưu (Pha 9).
//
// Trả `410 Gone` thay vì 404: 404 nói "không có gì ở đây", 410 nói "đã bỏ, đi
// đường khác" — và body/`Location` chỉ đúng đường mới. Client cũ nhận lỗi rõ
// ràng thay vì tưởng dữ liệu biến mất.
//
// `replacement` là chuỗi, hoặc hàm nhận `(req, projectId)` trả chuỗi/tương đối.
export function retiredRoute(replacement) {
  return (req, res) => {
    const pid = Number(req.params?.id || req.params?.projectId || req.body?.project_id || req.query?.project_id);
    const target = typeof replacement === 'function'
      ? replacement(req, Number.isFinite(pid) ? pid : null)
      : replacement;
    if (target) res.set('Location', target);
    res.status(410).json({
      error: 'Endpoint đã nghỉ hưu; dùng API v2',
      code: 'GONE',
      replacement: target ?? null,
    });
  };
}

/** Đường dẫn project-scoped, giữ `project_id` nếu client cũ có gửi. */
export const projectPath = (suffix) => (_req, pid) => (pid ? `/api/projects/${pid}/${suffix}` : `/api/${suffix}`);
