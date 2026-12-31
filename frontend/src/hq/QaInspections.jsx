import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { projects, qa, getUser, defaultProjectId } from '../api/index.js';
import { toast } from '../components/toast.js';
import { ICON } from '../icons.jsx';
import { usePagination } from '../hooks/usePagination.js';
import TablePagination from '../components/TablePagination.jsx';
import DateField from '../components/DateField.jsx';
import { formatApiDay } from '../utils/datetime.js';
import { t, th, useLang } from '../i18n/index.js';

function statusMeta() {
  return {
  OPEN: { label: t('qa.st_open'), cls: 'workflow-PENDING' },
  FAILED: { label: t('qa.st_fail'), cls: 'workflow-REJECTED' },
  PASSED: { label: t('qa.st_pass'), cls: 'workflow-APPROVED' },
};
}

export default function QaInspections() {
  useLang(); // re-render table headers on VI/EN toggle
  const [projectId, setProjectId] = useProjectSelection();
  const [busy, setBusy] = useState(null);
  const [form, setForm] = useState({ code: '', title_vi: '', inspector: '', note: '', zone_id: '', inspected_at: '' });
  // T30: lọc client trên tập full (server không có filter) — zone/status/date/search.
  const [filter, setFilter] = useState({ zone: '', status: '', date: '', search: '' });
  // T30: nút ghi theo đúng matrix issue.write (admin/pm/site/technical + member
  // do backend chặn); các vai khác chỉ đọc — backend vẫn 403 crafted request.
  const meRole = String((getUser() || {}).role || '').toUpperCase();
  const canWrite = ['ADMIN', 'PM', 'SITE', 'TECHNICAL'].includes(meRole);

  useEffect(() => {
    projects.list().then((list) => setProjectId((current) => current || defaultProjectId(list))).catch((e) => toast.error(e.message));
  }, [setProjectId]);
  // The zone picker needs the project's zones; without them the Zone column
  // could never be filled from this screen. `data` là null trong lúc tải (và
  // khi chưa chọn dự án) nên phải mặc định mảng rỗng, không `.map` lên null.
  const { data: zonesData } = useAsyncResource(projectId, () => projects.zones(projectId).catch(() => []), []);
  const zones = Array.isArray(zonesData) ? zonesData : [];
  const zoneCode = (zoneId) => zones.find((z) => Number(z.id) === Number(zoneId))?.code || null;
  // INSERT/UPDATE của backend trả dòng thô `qa_inspections`, không kèm
  // `zone_code` như danh sách: thay nguyên dòng làm cột Khu vực biến mất.
  const withZone = (row) => ({ ...row, zone_code: row.zone_code || zoneCode(row.zone_id) });
  const resource = useAsyncResource(projectId, async signal => {
    try {
      const rows = [];
      let serverTotal = null;
      for (let offset = 0; ;) {
        const page = await qa.listPage(projectId, { limit: 500, offset });
        const batch = page.rows || [];
        rows.push(...batch);
        serverTotal = page.total ?? serverTotal;
        const total = Number(page.total);
        if (!batch.length || !Number.isFinite(total) || rows.length >= total) break;
        offset += batch.length;
      }
      return { items: rows, serverTotal };
    } catch (e) { if (!signal.aborted) toast.error(t('qa.err_load') + e.message); return { items: [], serverTotal: null }; }
  }, { items: [], serverTotal: null });
  const { items, serverTotal } = resource.data;
  const loading = resource.loading;
  const setItems = update => resource.setData(previous => ({ ...previous, items: typeof update === 'function' ? update(previous.items) : update }));

  async function create(e) {
    e.preventDefault();
    if (!projectId || !form.code.trim() || !form.title_vi.trim()) {
      toast.error(t('qa.need_project'));
      return;
    }
    setBusy('create');
    try {
      const row = await qa.create(projectId, {
        ...form,
        code: form.code.trim(),
        title_vi: form.title_vi.trim(),
        zone_id: form.zone_id ? Number(form.zone_id) : null,
        inspected_at: form.inspected_at || null,
      });
      setItems((prev) => [withZone(row), ...prev]);
      setForm({ code: '', title_vi: '', inspector: '', note: '', zone_id: '', inspected_at: '' });
      toast.success(t('qa.toast_created'));
    } catch (err) { toast.error(err.message); }
    finally { setBusy(null); }
  }

  async function transition(row, status) {
    setBusy(row.id);
    try {
      const updated = await qa.update(row.id, status);
      setItems((prev) => prev.map((item) => item.id === row.id ? withZone({ ...item, ...updated }) : item));
      toast.success(t('qa.moved_to', { code: row.code, status: statusMeta()[status].label }));
    } catch (err) { toast.error(err.message); }
    finally { setBusy(null); }
  }

  const counts = Object.fromEntries(Object.keys(statusMeta()).map((key) => [key, items.filter((row) => row.status === key).length]));

  // T30: lọc client trên tập full đã tải (server chưa có filter).
  const filtered = items.filter((row) => {
    if (filter.zone && String(row.zone_id || '') !== String(filter.zone)) return false;
    if (filter.status && row.status !== filter.status) return false;
    if (filter.date && String(row.inspected_at || '').slice(0, 10) !== filter.date) return false;
    if (filter.search) {
      const q = filter.search.trim().toLowerCase();
      if (q && ![row.code, row.title_vi, row.inspector].filter(Boolean).join(' ').toLowerCase().includes(q)) return false;
    }
    return true;
  });

  // Thống kê phía trên tính từ tập full (toàn bộ các trang đã tải hết); bảng
  // cắt ở trình duyệt bên dưới theo filter. `truncated` chỉ còn đúng khi
  // server không báo tổng để biết đã tải hết chưa.
  const page = usePagination(filtered);
  const truncated = serverTotal != null && serverTotal > items.length;

  return (
    <div>
      <div className="page-header">
        <div><h1>{t('qa.h1')}</h1><div className="meta">{t('qa.subtitle')}</div></div>
      </div>
      <div className="legacy-banner" role="note">
        <span>{t('qa.legacy_notice')}</span>
        <Link className="btn btn-secondary btn-sm" to={`/hq/quality${projectId ? `?project=${projectId}` : ''}`}>{t('qa.open_quality')}</Link>
      </div>
      <div className="kpi-strip" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }} data-testid="qa-kpis">
        <div className="kpi-card"><div className="label">{t('qa.lbl_total')}</div><div className="value">{items.length}</div></div>
        <div className="kpi-card watch"><div className="label">{t('qa.st_open')}</div><div className="value">{counts.OPEN || 0}</div></div>
        <div className="kpi-card critical"><div className="label">{t('qa.st_fail')}</div><div className="value">{counts.FAILED || 0}</div></div>
        <div className="kpi-card on-track"><div className="label">{t('qa.st_pass')}</div><div className="value">{counts.PASSED || 0}</div></div>
      </div>
      <div className="section">
        <div className="section-title">{t('g.filter')}</div>
        <div className="filter-bar" data-testid="qa-filters">
          <label>{th('Khu vực')}<select data-testid="qa-zone-filter" value={filter.zone} onChange={(e) => setFilter({ ...filter, zone: e.target.value })} style={{ maxWidth: 160 }}>
            <option value="">{t('g.all')}</option>
            {zones.map((z) => <option key={z.id} value={z.id}>{z.code}</option>)}
          </select></label>
          <label>{t('g.status')}<select data-testid="qa-status-filter" value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })}>
            <option value="">{t('g.all')}</option>
            {Object.keys(statusMeta()).map((s) => <option key={s} value={s}>{t(statusMeta()[s].label)}</option>)}
          </select></label>
          <label htmlFor="qa-date-filter">{th('Ngày')}<DateField id="qa-date-filter" testId="qa-date-filter" value={filter.date} onChange={(date) => setFilter({ ...filter, date })} aria-label={th('Ngày')} style={{ width: 140 }} /></label>
          <input data-testid="qa-search" placeholder={t('g.ph_search')} value={filter.search} onChange={(e) => setFilter({ ...filter, search: e.target.value })} style={{ flex: 1, minWidth: 140 }} />
        </div>
      </div>
      {canWrite && <form className="section" data-testid="qa-create-form" onSubmit={create}>
        <div className="section-title">{t('qa.btn_create')}</div>
        <div className="filter-bar">
          <input placeholder={t('qa.lbl_code')} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
          <input placeholder={t('qa.lbl_item')} value={form.title_vi} onChange={(e) => setForm({ ...form, title_vi: e.target.value })} style={{ flex: 1 }} />
          <input placeholder={t('qa.lbl_inspector')} value={form.inspector} onChange={(e) => setForm({ ...form, inspector: e.target.value })} />
          <select value={form.zone_id || ''} onChange={(e) => setForm({ ...form, zone_id: e.target.value })} style={{ maxWidth: 160 }}>
            <option value="">{t('qa.zone_ph')}</option>
            {zones.map((z) => <option key={z.id} value={z.id}>{z.code}</option>)}
          </select>
          <DateField testId="qa-date-create" value={form.inspected_at} onChange={(inspected_at) => setForm({ ...form, inspected_at })}
            title={t('qa.lbl_date')} aria-label={t('qa.lbl_date')} style={{ width: 140 }} />
          <input placeholder={t('qa.lbl_note')} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} style={{ flex: 1 }} />
          <button className="btn" disabled={busy === 'create'}><ICON.plus size={13} />{busy === 'create' ? t('qa.busy_saving') : t('qa.btn_add')}</button>
        </div>
      </form>}
      <div className="data-table"><div className="data-table-body"><table>
        <thead><tr><th scope="col">{th("Mã")}</th><th scope="col">{th("Hạng mục")}</th><th scope="col">{th("Khu vực")}</th><th scope="col">{th("Người kiểm tra")}</th><th scope="col">{th("Ngày")}</th><th scope="col">{th("Trạng thái")}</th><th scope="col">{th("Thao tác")}</th></tr></thead>
        <tbody>
          {loading && <tr><td colSpan={7}>{t('qa.busy_loading')}</td></tr>}
          {!loading && page.visible.map((row) => {
            const status = statusMeta()[row.status] || statusMeta().OPEN;
            return <tr key={row.id} data-status={row.status}>
              <td><code>{row.code}</code></td><td>{row.title_vi}</td><td>{row.zone_code || '—'}</td>
              <td>{row.inspector || '—'}</td><td>{row.inspected_at ? formatApiDay(row.inspected_at) : '—'}</td>
              <td><span className={`badge ${status.cls}`}>{status.label}</span></td>
              <td><div style={{ display: 'flex', gap: 6 }}>
                {canWrite && row.status !== 'PASSED' && <button className="btn btn-secondary btn-sm" data-testid="qa-pass" disabled={busy === row.id} onClick={() => transition(row, 'PASSED')}>{t('qa.st_pass')}</button>}
                {canWrite && row.status === 'OPEN' && <button className="btn btn-secondary" data-testid="qa-fail" disabled={busy === row.id} onClick={() => transition(row, 'FAILED')}>{t('qa.st_fail')}</button>}
                {canWrite && row.status !== 'OPEN' && <button className="btn btn-secondary" data-testid="qa-reopen" disabled={busy === row.id} onClick={() => transition(row, 'OPEN')}>{t('qa.btn_reopen')}</button>}
              </div></td>
            </tr>;
          })}
          {!loading && !filtered.length && <tr><td colSpan={7} className="empty">{t('qa.empty')}</td></tr>}
        </tbody>
      </table>
      {truncated && (
        <div className="meta" style={{ marginTop: 8, color: 'var(--c-pending)' }}>
          {t('qa.truncated', { shown: items.length, total: serverTotal })}
        </div>
      )}
      {!loading && (page.pageCount > 1 || page.pageSize !== 25) && (
        <TablePagination
          page={page.page}
          pageCount={page.pageCount}
          total={page.total}
          pageSize={page.pageSize}
          onPageChange={page.setPage}
          onPageSizeChange={page.changePageSize}
          unitKey="unit.work_item"
        />
      )}</div></div>
    </div>
  );
}
