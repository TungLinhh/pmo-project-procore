import { t, useLang } from '../i18n/index.js';

export default function TablePagination({
  page,
  pageCount,
  total,
  pageSize,
  onPageChange,
  onPageSizeChange,
  unitKey = 'unit.item',
}) {
  // Component dùng chung nên phải re-render khi bấm [VI|EN]; nếu không,
  // thanh phân trang là thứ duy nhất còn tiếng Việt trên trang khi bật EN.
  useLang();
  if (!total) return null;
  // Một trang thì nút chuyển trang chỉ mời bấm vào thứ không đi đâu
  // ("Trang 1/1" với 1 dòng trông như dữ liệu bị cắt) — nhưng bộ chọn cỡ trang
  // và phần đếm vẫn có ích, nên chỉ ẩn phần điều hướng, không ẩn cả thanh.
  // Trước đây `pageCount <= 1` trả null sớm nên mất luôn bộ chọn cỡ trang.
  const pages = Math.max(1, Number(pageCount) || 1);
  const multiPage = pages > 1;
  if (!multiPage && !onPageSizeChange) return null;
  const safePage = Math.min(Math.max(1, Number(page) || 1), pages);
  const start = (safePage - 1) * pageSize + 1;
  const end = Math.min(total, safePage * pageSize);
  const count = (
    <span className="table-pagination-count" data-testid="table-pagination-count">
      {t('pag.showing', { start, end, total, unit: t(unitKey) })}
    </span>
  );
  const sizePicker = onPageSizeChange && (
    <label className="table-page-size">
      {t('pag.show')}
      <select
        value={pageSize}
        onChange={(event) => onPageSizeChange(Number(event.target.value))}
        aria-label={t('pag.per_page')}
        data-testid="table-page-size"
      >
        {[25, 50, 100].map((size) => <option key={size} value={size}>{size}</option>)}
      </select>
    </label>
  );

  // Một trang: không có gì để chuyển, nên không dựng thanh "Trang 1/1" (nhiều
  // bài kiểm khẳng định nó vắng mặt). Chỉ còn dòng đếm + bộ chọn cỡ trang.
  if (!multiPage) {
    return (
      <div
        className="table-pagination-controls"
        data-testid="table-pagination-single"
        style={{ justifyContent: 'space-between', marginTop: 8 }}
      >
        {count}
        {sizePicker}
      </div>
    );
  }

  return (
    <div className="table-pagination" aria-label={t('pag.aria')} data-testid="table-pagination">
      {count}
      <div className="table-pagination-controls">
        {sizePicker}
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => onPageChange(safePage - 1)}
          disabled={safePage <= 1}
          aria-label={t('pag.prev')}
          data-testid="table-pagination-prev"
        >
          ‹
        </button>
        <span className="table-page-count" data-testid="table-page-count">{t('pag.page_of', { page: safePage, pages })}</span>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => onPageChange(safePage + 1)}
          disabled={safePage >= pages}
          aria-label={t('pag.next')}
          data-testid="table-pagination-next"
        >
          ›
        </button>
      </div>
    </div>
  );
}
