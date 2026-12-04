import LoadFailure from '../components/LoadFailure.jsx';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { useDebouncedValue } from '../hooks/useDebouncedValue.js';
import { usePermission } from '../hooks/usePermission.js';
// Shopdrawing List (mục 6.2) — T32: server search/filter/sort/page + summary.
import { Link, useSearchParams } from 'react-router-dom';
import { useEffect, useMemo, useRef, useState } from 'react';
import { authorizedFetch, projects, request, requestPage, shop as shopApi, exportApi, defaultProjectId } from '../api/index.js';
import { getToken } from '../api/index.js';
import { ICON } from '../icons.jsx';
import PieChart from '../components/PieChart.jsx';
import TablePagination from '../components/TablePagination.jsx';
import { toast } from '../components/toast.js';
import { t, th, useLang } from '../i18n/index.js';
import Modal from '../components/Modal.jsx';

const PAGE_SIZE = 20;

// T32/T11: official giữ nguyên; approval_date legacy chỉ là tín hiệu derived +
// conflict (không backfill APPROVED). BQL fail nghĩa là vòng sửa (revision).
function classifyRow(item) {
  const official = String(item.status || 'DRAFT').toUpperCase();
  const conflict = item.approval_date != null && official !== 'APPROVED';
  let code = official;
  if (official === 'REJECTED') code = 'REJECTED';
  else if (official === 'APPROVED') code = 'APPROVED';
  else if (item.bql_l1_response === 'F' || item.bql_l2_response === 'F') code = 'REVISION';
  else if (official === 'SUBMITTED' || official === 'REVIEW' || item.bql_l1_response) code = 'REVIEW';
  else code = 'PENDING';
  return { code, official, conflict };
}

export default function ShopList() {
  const canRecordAsBuilt = usePermission('shop', 'write');
  useLang(); // re-render table headers on VI/EN toggle
  const [params] = useSearchParams();
  const [, setAllProjects] = useState([]);
  const [selectedProject, setSelectedProject] = useProjectSelection();
  const [search, setSearch] = useState('');
  const searchQuery = useDebouncedValue(search);
  const [zone, setZone] = useState('');
  const [stateFilter, setStateFilter] = useState('');
  const [zoneOptions, setZoneOptions] = useState([]);
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(null);
  const [summary, setSummary] = useState(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);
  const [asBuiltTarget, setAsBuiltTarget] = useState(null);
  const [asBuiltNote, setAsBuiltNote] = useState('');
  const [savingAsBuilt, setSavingAsBuilt] = useState(false);
  // U5: deep-link từ chuông (?drawing=<id|code>) — highlight + cuộn tới dòng (một lần).
  const focusRef = params.get('drawing');
  const scrolled = useRef(false);
  useEffect(() => { scrolled.current = false; }, [selectedProject, reloadTick, search, zone, stateFilter, page, pageSize]);
  // Stale-response guard: a slow earlier project must never overwrite the current one.
  useEffect(() => {
    projects.list().then(list => {
      setAllProjects(list);
      if (!selectedProject) setSelectedProject(defaultProjectId(list));
    }).catch(e => setLoadError(e.message));
  }, [reloadTick]);
  useEffect(() => { setPage(1); }, [selectedProject, searchQuery, zone, stateFilter]);

  useEffect(() => {
    if (!selectedProject) return;
    let live = true;
    setLoading(true); setLoadError('');
    // T32: list mở rộng ở /shop-drawings (search/zone/status/sort/page server).
    const listQuery = new URLSearchParams({ project_id: String(selectedProject), limit: String(pageSize), offset: String((page - 1) * pageSize) });
    if (searchQuery.trim()) listQuery.set('search', searchQuery.trim());
    if (zone) listQuery.set('zone', zone);
    if (stateFilter) listQuery.set('status', stateFilter);
    Promise.all([
      requestPage(`/shop-drawings?${listQuery}`),
      projects.zones(selectedProject).catch(() => []),
      request(`/shop-drawings/summary?project_id=${selectedProject}`).catch(() => null),
    ]).then(([{ rows, total: t }, zones, sum]) => {
      if (!live) return;
      setItems(Array.isArray(rows) ? rows : []);
      setTotal(t);
      setZoneOptions(Array.isArray(zones) ? zones : []);
      setSummary(sum && !sum.error ? sum : null);
    }).catch((e) => { if (live) { setLoadError(e.message); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [selectedProject, reloadTick, searchQuery, zone, stateFilter, page, pageSize]);

  async function saveAsBuilt() {
    if (!asBuiltTarget || savingAsBuilt) return;
    setSavingAsBuilt(true);
    try {
      const updated = await shopApi.asBuilt(asBuiltTarget.id, asBuiltNote.trim());
      setItems((prev) => prev.map((item) => (item.id === updated.id
        ? { ...item, ...updated, zone_code: updated.zone_code ?? item.zone_code, work_item_code: updated.work_item_code ?? item.work_item_code }
        : item)));
      setAsBuiltTarget(null);
      setAsBuiltNote('');
      toast.success(`Đã ghi nhận as-built ${updated.drawing_code}`);
    } catch (e) { toast.error(t('shop.err_save_asbuilt') + e.message); }
    finally { setSavingAsBuilt(false); }
  }

  // 4 KPI từ summary server (toàn phạm vi, không page.length). Null = đang tải.
  const kpi = (name) => summary?.[name];
  const donut = useMemo(() => {    const rows = summary?.statuses || [];
    const palette = { APPROVED: '#15803d', SUBMITTED: '#2563eb', REVIEW: '#7c3aed', DRAFT: '#6b7280', REJECTED: '#b91c1c', PENDING: '#9ca3af' };
    return rows.map((r) => ({ label: r.status, value: r.n, color: palette[r.status] || '#6b7280' }));
  }, [summary]);

  if (loadError) return <LoadFailure title={t('nav.shop')} error={loadError} retry={() => setReloadTick(n => n + 1)} />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>{t('nav.shop')}</h1>
          <div className="meta">Pipeline: Draft → Submit → BQL Review → Approval</div>
        </div>
        <div className="page-header-right">
          <Link className="btn btn-secondary" to={`/hq/data/tables/shop-drawings?project=${selectedProject}`}>{t('dashboard.table_open')}</Link>
          {exportApi.ENABLED && <button className="btn" onClick={async () => {
            const r = await authorizedFetch(exportApi.shopDrawings(selectedProject), { headers: { Authorization: `Bearer ${getToken()}` } });
            const blob = await r.blob();
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `shop-drawings-${selectedProject}.xlsx`;
            a.click();
          }}><ICON.download size={13} />{t('g.export')}</button>}
        </div>
      </div>

      <div className="filter-bar">
        <label>{t('g.zone')}</label>
        <select value={zone} onChange={e => setZone(e.target.value)}>
          <option value="">{t('g.all')}</option>
          {zoneOptions.map(z => <option key={z.id || z.code} value={z.code}>{z.code}</option>)}
        </select>
        <label>{t('g.status')}</label>
        <select value={stateFilter} onChange={e => setStateFilter(e.target.value)}>
          <option value="">{t('g.all')}</option>
          {['DRAFT', 'SUBMITTED', 'REVIEW', 'APPROVED', 'REJECTED'].map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <input data-testid="shop-search" placeholder={t('sl.ph_search_code_name')} value={search} onChange={e => setSearch(e.target.value)} style={{ flex: 1, minWidth: 200 }} />
      </div>

      <div className="kpi-strip" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }} data-testid="shop-kpis">
        <div className="kpi-card on-track"><div className="label">{t('g.approved')}</div><div className="value" data-testid="shop-kpi-approved">{kpi('approved') ?? '…'}</div></div>
        <div className="kpi-card watch"><div className="label">{t('sl.in_review')}</div><div className="value" data-testid="shop-kpi-review">{kpi('review_pending') ?? '…'}</div></div>
        <div className="kpi-card critical"><div className="label">{t('sl.overdue')}</div><div className="value" data-testid="shop-kpi-late">{kpi('submission_late') ?? '…'}</div></div>
        <div className="kpi-card"><div className="label">{t('g.revision')}</div><div className="value" data-testid="shop-kpi-revision">{kpi('revision') ?? '…'}</div></div>
      </div>

      <div className="section" data-testid="shop-status-donut">
        <div className="section-title">{th('Trạng thái')}</div>
        {donut.length === 0 ? <div className="empty">{t('shop.empty')}</div> : <>
          <PieChart data={donut} size={72} thickness={13} centerText={String(summary?.total ?? '')} centerSub={t('dashboard.chart_unit.drawings')} />
          <div className="dashboard-chart-legend">{donut.filter((row) => row.value > 0).map((row) => <div key={row.label}><i style={{ background: row.color }} /><span>{row.label}</span><strong>{row.value}</strong></div>)}</div>
          {(summary?.conflict || 0) > 0 && <p className="meta" data-testid="shop-conflict-note">⚠ {summary.conflict} · {t('g.warning')}</p>}
        </>}
      </div>

      <div className="data-table">
        <div className="data-table-body">
          <table>
            <thead>
              <tr>
                <th>{th("Khu vực")}</th>
                <th>{th("Mã")}</th>
                <th>{th("Tên")}</th>
                <th>{th("Trạng thái")}</th>
                <th>{th("Kế hoạch")}</th>
                <th>{th("Thực tế")}</th>
                <th>{th("Phê duyệt")}</th>
                <th>{th("L1")}</th>
                <th>{th("L2")}</th>
                <th>{th("As-built")}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? <tr><td colSpan="10" className="empty">{t('g.loading')}</td></tr> :
               items.length === 0 ? <tr><td colSpan="10" className="empty">{t('shop.empty')}</td></tr> :
                items.map(item => {
                  const s = classifyRow(item);
                  const isFocus = !!focusRef && (String(item.id) === focusRef || item.drawing_code === focusRef);
                  return (
                    <tr key={item.id}
                      style={isFocus ? { outline: '2px solid var(--c-accent)', outlineOffset: -2 } : undefined}
                      ref={(el) => { if (el && isFocus && !scrolled.current) { scrolled.current = true; try { el.scrollIntoView({ block: 'center' }); } catch {} } }}
                    >
                      <td><code>{item.zone_code || '—'}</code></td>
                      <td><code>{item.drawing_code}</code></td>
                      <td style={{ maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name_vi || '—'}</td>
                      <td><span className={`badge workflow-${s.code}`} title={s.conflict ? String(item.approval_date || '').slice(0, 10) : undefined}>{s.code}{s.conflict ? ' ⚠' : ''}</span></td>
                      <td style={{ fontSize: 12 }}>{(item.planned_submit_date || '').slice(0, 10) || '—'}</td>
                      <td style={{ fontSize: 12 }}>{(item.actual_submit_date || '').slice(0, 10) || '—'}</td>
                      <td>{item.approval_date ? String(item.approval_date).slice(0, 10) : '—'}</td>
                      <td>{item.bql_l1_response || '—'}</td>
                      <td>{item.bql_l2_response || '—'}</td>
                      <td>{item.as_built_status === 'RECORDED'
                        ? <span className="badge workflow-APPROVED">{String(item.as_built_at || '').slice(0, 10)}</span>
                        : item.status === 'APPROVED' && canRecordAsBuilt
                          ? <button className="btn btn-secondary btn-sm" onClick={() => setAsBuiltTarget(item)}>{t('shop.btn_record')}</button>
                          : '—'}</td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
          {!loading && (
            <TablePagination
              page={page}
              pageCount={Math.max(1, Math.ceil((total || 0) / pageSize))}
              total={total || 0}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
              unitKey="unit.drawing"
            />
          )}
        </div>
      </div>
      {asBuiltTarget && (
        <Modal onClose={() => !savingAsBuilt && setAsBuiltTarget(null)} maxWidth={520}>
          <h3>As-built · {asBuiltTarget.drawing_code}</h3>
          <p className="meta">{t('shop.asbuilt_note')}</p>
          <textarea value={asBuiltNote} onChange={(e) => setAsBuiltNote(e.target.value)} placeholder={t('shop.asbuilt_ph')} style={{ width: '100%', minHeight: 100 }} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
            <button className="btn btn-secondary" onClick={() => setAsBuiltTarget(null)} disabled={savingAsBuilt}>{t('shop.btn_cancel')}</button>
            <button className="btn" onClick={saveAsBuilt} disabled={savingAsBuilt}>{savingAsBuilt ? t('shop.busy_saving') : t('shop.btn_record_asbuilt')}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
