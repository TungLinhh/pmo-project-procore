// UI-007: Notification Center (in-app only — Email/Zalo OA/Telegram/Push để sau).
import { useState } from 'react';
import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { useNavigate } from 'react-router-dom';
import { ICON } from '../icons.jsx';
import { notifications } from '../api/index.js';
import { formatNotificationText, notificationPreview, relativeTimeVi } from '../utils/datetime.js';
import { t, useLang } from '../i18n/index.js';
import { toast } from '../components/toast.js';
import { useServerPage } from '../hooks/usePagination.js';
import TablePagination from '../components/TablePagination.jsx';

function navFor(n) {
  if (n.resource_type === 'issue' && n.resource_id) return `/hq/issues/item?item=${n.resource_id}`;
  if (n.resource_type === 'directive' && n.issue_id) return `/hq/issues/item?item=${n.issue_id}`;
  if (n.issue_id) return `/hq/issues/item?item=${n.issue_id}`;
  return '/hq';
}

export default function NotificationCenter() {
  useLang();
  const [filter, setFilter] = useState('all');
  const nav = useNavigate();
  // Trang 50 dòng như trần cũ, nhưng giờ đi tiếp được: tổng lấy từ
  // X-Total-Count thay vì coi trang đầu là tất cả.
  const [total, setTotal] = useState(null);
  const page = useServerPage(total, { initialSize: 50 });

  // Bộ đếm đặt `null` nghĩa là "chưa biết", khác với 0 nghĩa là "không có". Không
  // phân biệt hai thứ thì hỏng token ⇒ màn hiện "không có thông báo" và mọi thẻ
  // thống kê đọc `0`, tức người dùng tin là không có gì trong khi thực ra không gọi
  // được API. `BellDropdown.jsx` đã có chốt này; ở đây thì thiếu.
  const resource = useAsyncResource(JSON.stringify([filter, page.page, page.pageSize]), async signal => {
      const params = { limit: page.pageSize, offset: (page.page - 1) * page.pageSize };
      if (filter === 'unread') params.unread_only = 1;
      if (['critical', 'warning', 'info'].includes(filter)) params.severity = filter;
      const { rows, total: count } = await notifications.listPage(params);
      if (!signal.aborted) setTotal(count);
      // Normalize: backend trả array thẳng
      const items = Array.isArray(rows) ? rows : (rows?.items || []);
      const sev = (n) => String(n.severity || '').toLowerCase();
      const unread = items.filter(n => !n.read_at).length;
      const critical = items.filter(n => sev(n) === 'critical').length;
      const warning = items.filter(n => sev(n) === 'warning').length;
      const info = items.filter(n => sev(n) === 'info').length;
      // `total` là tổng của SERVER (X-Total-Count) cho cả danh sách; bốn số kia
      // chỉ đếm trang đang hiện. Không trộn hai nguồn (trước đây ô "info" tính
      // `total - critical - warning` nên là số bịa khi tổng lớn hơn một trang).
      return { items, counts: { total: count ?? items.length, unread, critical, warning, info } };
  }, { items: [], counts: { total: 0, unread: 0, critical: 0, warning: 0, info: 0 } });
  const data = { ...resource.data, failed: !!resource.error };
  const load = resource.reload;

  const items = data.items;
  const c = data.counts;
  const sev = (n) => String(n.severity || '').toLowerCase();
  // Server đã lọc theo `severity`; lọc lại ở đây chỉ để không hiện dòng lạ nếu
  // API cũ chưa hiểu tham số (không phân biệt hoa/thường).
  const filtered = ['critical', 'warning', 'info'].includes(filter) ? items.filter(n => sev(n) === filter) : items;

  // `markRead` lỗi thì `nav()` phía dưới **không chạy** ⇒ bấm thông báo không điều
  // hướng, không báo lỗi, không phản hồi gì. Đánh dấu đã đọc là việc phụ, điều
  // hướng là việc chính — phải sang điều hướng bất kể kết quả đánh dấu.
  async function handleClick(n) {
    if (!n.read_at) {
      try {
        await notifications.markRead(n.id);
      } catch { /* đánh dấu đã đọc là best-effort */ }
      load();
    }
    nav(navFor(n));
  }

  async function markAll() {
    try {
      await notifications.markAllRead();
    } catch {
      toast.error(t('nc.mark_all_failed'));
    }
    load();
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>{t('nc.h1')}</h2>
          <div className="meta">{t('bell.center_summary', { unread: c.unread, shown: items.length, critical: c.critical })}</div>
        </div>
        <div className="page-header-right">
          {c.unread > 0 && <button className="btn btn-secondary" onClick={markAll}>{t('bell.mark_all')}</button>}
        </div>
      </div>

      <div className="filter-bar">
        <button className="btn" onClick={() => nav('/hq/attention')}><ICON.issues size={13} />{t('bell.open_attention')}</button>
      </div>

      <div className="filter-bar">
        <label htmlFor="notification-filter">{t('g.filter')}</label>
        <select id="notification-filter" data-testid="notification-filter" value={filter} onChange={e => { setFilter(e.target.value); page.setPage(1); }}>
          {/* Chỉ mục "tất cả" có tổng đáng tin: đó là X-Total-Count của danh sách
              chưa lọc. Các mục còn lại là bộ lọc phía server, tổng của chúng chỉ
              biết sau khi chọn — đừng gắn số của trang hiện tại vào. */}
          <option value="all">{filter === 'all' ? `${t('g.all')} (${c.total})` : t('g.all')}</option>
          <option value="unread">{t('g.unread')}</option>
          <option value="critical">{t('g.critical')}</option>
          <option value="warning">{t('g.warning')}</option>
          <option value="info">{t('g.info')}</option>
        </select>
      </div>

      <div className="stat-strip">
        <div className="stat"><div className="label">{t('g.total')}</div><div className="value" data-testid="notification-total">{c.total}</div></div>
        <div className="stat"><div className="label">{t('nc.page_unread')}</div><div className="value" data-testid="notification-page-unread" style={{ color: 'var(--c-accent)' }}>{c.unread}</div></div>
        <div className="stat"><div className="label">{t('nc.page_critical')}</div><div className="value" data-testid="notification-page-critical" style={{ color: 'var(--c-critical)' }}>{c.critical}</div></div>
        <div className="stat"><div className="label">{t('nc.page_warning')}</div><div className="value" data-testid="notification-page-warning" style={{ color: 'var(--c-watch)' }}>{c.warning}</div></div>
        <div className="stat"><div className="label">{t('nc.page_info')}</div><div className="value" data-testid="notification-page-info">{c.info}</div></div>
      </div>

      <div className="data-table">
        {data.failed
          ? <div className="empty">{t('nc.load_failed')}</div>
          : filtered.length === 0 ? <div className="empty">{t('bell.empty')}</div> :
          filtered.map(n => {
            const isCrit = n.severity === 'critical';
            const isWarn = n.severity === 'warning';
            return (
              <article
                key={n.id}
                data-testid="notification-row"
                data-has-body={n.body ? 'true' : 'false'}
                style={{
                  padding: '0 16px',
                  borderBottom: '1px solid #f1f5f9',
                  background: n.read_at ? 'var(--c-surface)' : (isCrit ? 'var(--c-critical-bg)' : isWarn ? 'var(--c-watch-bg)' : 'var(--c-primary-bg)'),
                  width: '100%',
                  borderLeft: n.read_at ? '3px solid transparent' : `3px solid ${isCrit ? 'var(--c-critical)' : isWarn ? 'var(--c-watch)' : 'var(--c-primary)'}`,
                }}
              >
                <button
                  type="button"
                  data-testid="notification-open"
                  onClick={() => handleClick(n)}
                  style={{ display: 'block', padding: '12px 0 8px', width: '100%', border: 0, background: 'transparent', color: 'inherit', textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit' }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                    <div data-testid="notification-title" style={{ fontWeight: n.read_at ? 400 : 600, fontSize: 13, overflowWrap: 'anywhere' }}>{notificationPreview(n.title)}</div>
                    {!n.read_at && <span style={{ fontSize: 10, fontWeight: 600, color: isCrit ? 'var(--c-critical)' : isWarn ? 'var(--c-watch)' : 'var(--c-primary)' }}>{t('settings.notification_new')}</span>}
                  </div>
                  {n.body && notificationPreview(n.body) && <div data-testid="notification-preview" style={{ color: 'var(--c-text-2)', fontSize: 12.5, display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2, overflow: 'hidden', overflowWrap: 'anywhere' }}>{notificationPreview(n.body)}</div>}
                  <div style={{ color: 'var(--c-text-3)', marginTop: 6, fontSize: 11 }}>
                    {relativeTimeVi(n.created_at)}
                  </div>
                </button>
                {(n.body || n.resource_type || n.resource_id) && <details data-testid="notification-content-details" style={{ paddingBottom: 10, fontSize: 11 }}>
                  <summary style={{ cursor: 'pointer', color: 'var(--c-text-3)' }}>{t('nc.content_details')}</summary>
                  {n.body && <div data-testid="notification-full-content" style={{ color: 'var(--c-text-2)', margin: '6px 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{formatNotificationText(n.body)}</div>}
                  {(n.resource_type || n.resource_id) && <div><span>{t('settings.notification_source')}: </span><code style={{ color: 'var(--c-text-3)' }}>{n.resource_type}{n.resource_id ? `:${n.resource_id}` : ''}</code></div>}
                </details>}
              </article>
            );
          })
        }
      </div>
      <TablePagination page={page.page} pageCount={page.pageCount} total={page.total} pageSize={page.pageSize}
        onPageChange={page.setPage} onPageSizeChange={page.changePageSize} unitKey="unit.item" />
      <p className="empty" style={{ marginTop: 16, fontSize: 11 }}>{t('bell.channels_note')}</p>
    </div>
  );
}
