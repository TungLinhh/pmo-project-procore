import LoadFailure from '../components/LoadFailure.jsx';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { usePermission } from '../hooks/usePermission.js';
// Material list page (Mục 6.3) — T33: server search/filter/sort/page + summary.
import { Link } from 'react-router-dom';
import { useEffect, useMemo, useState } from 'react';
import { projects, materials, getUser, defaultProjectId, request, requestPage } from '../api/index.js';
import { ICON } from '../icons.jsx';
import PieChart from '../components/PieChart.jsx';
import TablePagination from '../components/TablePagination.jsx';
import { toast } from '../components/toast.js';
import { t, th, useLang } from '../i18n/index.js';
import Modal from '../components/Modal.jsx';

// Hàm chứ không phải hằng ở cấp module: `t()` gọi ở cấp module được tính MỘT LẦN
// lúc nạp, nên bấm [VI|EN] sau đó nhãn vẫn giữ ngôn ngữ cũ. Hàm thì tính lại
// mỗi lần render, và `useLang()` trong component ép render lại.
function lifecycleLabel(status) {
  return {
    REQUESTED: t('mat.st_requested'),
    MSB_PREPARING: t('mat.st_msb'),
    MSB_APPROVED: t('mat.st_msb_approved'),
    PO_ISSUED: t('mat.st_po'),
    PRODUCTION: t('mat.st_production'),
    IN_TRANSIT: t('mat.st_delivery'),
    DELIVERED: t('mat.st_received'),
    ACCEPTED: t('mat.st_accepted'),
  }[status];
}

const PAGE_SIZE = 20;
const STATUSES = ['REQUESTED', 'MSB_PREPARING', 'MSB_APPROVED', 'PO_ISSUED', 'PRODUCTION', 'IN_TRANSIT', 'DELIVERED', 'ACCEPTED'];

export default function Materials() {
  const canCreate = usePermission('material', 'write');
  useLang(); // re-render table headers on VI/EN toggle
  const [, setAllProjects] = useState([]);
  const [selectedProject, setSelectedProject] = useProjectSelection();
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(null);
  const [summary, setSummary] = useState(null);
  const [zoneOptions, setZoneOptions] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [zone, setZone] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [showAddModal, setShowAddModal] = useState(false);
  const [addForm, setAddForm] = useState({ material_code: '', name_vi: '', name_en: '', zone_id: '', progress_pct: 0 });
  const [addBusy, setAddBusy] = useState(false);
  // T09: modal nhập PO/nghiệm thu tay (blank + validation + Hủy không POST).
  const [advanceTarget, setAdvanceTarget] = useState(null);
  const [advForm, setAdvForm] = useState({ po_number: '', expected_delivery_at: '', acceptance_result: '', evidence: '' });
  const [advBusy, setAdvBusy] = useState(false);
  const me = getUser() || {};
  const canAdvance = ['admin', 'procurement', 'site', 'pm'].includes(String(me.role || '').toLowerCase());
  const canAccept = ['admin', 'site'].includes(String(me.role || '').toLowerCase());

  useEffect(() => {
    projects.list().then(list => {
      setAllProjects(list);
      if (!selectedProject) setSelectedProject(defaultProjectId(list));
    }).catch(e => setLoadError(e.message));
  }, [reloadTick]);
  useEffect(() => { setPage(1); }, [selectedProject, search, statusFilter, zone]);

  useEffect(() => {
    if (!selectedProject) return;
    let live = true;
    setLoading(true); setLoadError('');
    // T33: mọi lọc/phân trang ở server; summary toàn phạm vi cho KPI/chart.
    const listQuery = new URLSearchParams({ project_id: String(selectedProject), limit: String(pageSize), offset: String((page - 1) * pageSize) });
    if (search.trim()) listQuery.set('search', search.trim());
    if (statusFilter) listQuery.set('status', statusFilter);
    if (zone) listQuery.set('zone', zone);
    Promise.all([
      requestPage(`/materials?${listQuery}`),
      projects.zones(selectedProject).catch(() => []),
      request(`/materials/summary?project_id=${selectedProject}`).catch(() => null),
    ]).then(([{ rows, total: t }, zones, sum]) => {
      if (!live) return;
      setItems(Array.isArray(rows) ? rows : []);
      setTotal(t);
      setZoneOptions(Array.isArray(zones) ? zones : []);
      setSummary(sum && !sum.error ? sum : null);
    }).catch((e) => { if (live) setLoadError(e.message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [selectedProject, reloadTick, search, statusFilter, zone, page, pageSize]);

  const nextStatus = (material) => {
    const status = String(material.procurement_status || 'REQUESTED').toUpperCase();
    const next = {
      REQUESTED: ['MSB_PREPARING', t('mat.btn_send_msb2')],
      MSB_PREPARING: ['MSB_APPROVED', t('mat.btn_send_msb')],
      MSB_APPROVED: ['PO_ISSUED', t('mat.btn_po')],
      PO_ISSUED: ['IN_TRANSIT', t('mat.st_delivery_start')],
      PRODUCTION: ['IN_TRANSIT', t('mat.btn_deliver')],
      IN_TRANSIT: ['DELIVERED', t('mat.btn_receive')],
      DELIVERED: ['ACCEPTED', t('mat.btn_accept')],
    }[status];
    if (!next || (status === 'DELIVERED' && !canAccept)) return null;
    return { to: next[0], label: next[1] };
  };
  async function advanceMaterial(material) {
    const next = nextStatus(material);
    if (!next) return;
    // T09: PO_ISSUED/ACCEPTED mở modal nhập tay — không tự sinh PO, không PASS
    // mặc định. Các bước khác giữ một-click như cũ.
    if (next.to === 'PO_ISSUED' || next.to === 'ACCEPTED') {
      setAdvForm({ po_number: '', expected_delivery_at: '', acceptance_result: '', evidence: '' });
      setAdvanceTarget({ material, next });
      return;
    }
    try {
      const updated = await materials.lifecycle(material.id, {
        to_status: next.to,
        expected_status: material.procurement_status || 'REQUESTED',
      });
      setItems((rows) => rows.map((row) => row.id === updated.id ? updated : row));
      toast.success(`${material.material_code}: ${next.label}`);
    } catch (error) {
      toast.error(`Không chuyển được vật tư: ${error.message}`);
    }
  }
  async function confirmAdvance() {
    if (!advanceTarget) return;
    const { material, next } = advanceTarget;
    if (next.to === 'PO_ISSUED' && !advForm.po_number.trim()) { toast.error(t('mat.err_po_required')); return; }
    if (next.to === 'ACCEPTED' && !advForm.acceptance_result) { toast.error(t('mat.err_result_required')); return; }
    if (next.to === 'ACCEPTED' && !advForm.evidence.trim()) { toast.error(t('mat.err_evidence_required')); return; }
    setAdvBusy(true);
    try {
      const updated = await materials.lifecycle(material.id, {
        to_status: next.to,
        expected_status: material.procurement_status || 'REQUESTED',
        ...(next.to === 'PO_ISSUED'
          ? { po_number: advForm.po_number.trim(), ...(advForm.expected_delivery_at ? { expected_delivery_at: advForm.expected_delivery_at } : {}) }
          : {}),
        ...(next.to === 'ACCEPTED' ? { acceptance_result: advForm.acceptance_result, note: advForm.evidence.trim() } : {}),
      });
      setItems((rows) => rows.map((row) => row.id === updated.id ? updated : row));
      toast.success(`${material.material_code}: ${next.label}`);
      setAdvanceTarget(null);
    } catch (error) {
      toast.error(`Không chuyển được vật tư: ${error.message}`);
    } finally { setAdvBusy(false); }
  }

  // T33: phân phối theo procurement_status (không theo từ đầu tên — đổi tên
  // không đổi nhóm). Null tiến độ có lý do riêng, không 0.
  const donut = useMemo(() => {
    const rows = summary?.by_status || [];
    const palette = ['#1e3a5f', '#2c5282', '#2563eb', '#7c3aed', '#b45309', '#15803d', '#6b7280', '#9ca3af'];
    return rows.map((r, i) => ({ label: r.status || 'UNKNOWN', value: r.n, color: palette[i % palette.length] }));
  }, [summary]);
  const kpi = (name) => summary?.[name];

  if (loadError) return <LoadFailure title={t('nav.materials')} error={loadError} retry={() => setReloadTick(n => n + 1)} />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>{t('nav.materials')}</h1>
          <div className="meta">{t('mat.counts', { items: summary?.total ?? items.length, cats: donut.length })}</div>
        </div>
        <div className="page-header-right">
          <Link className="btn btn-secondary" to={`/hq/data/tables/materials?project=${selectedProject}`}>{t('dashboard.table_open')}</Link>
          {canCreate && <button className="btn" onClick={() => setShowAddModal(true)}><ICON.plus size={13} />{t('mat.btn_add')}</button>}
        </div>
      </div>

      <div className="filter-bar">
        <label>{t('mat.lbl_status')}</label>
        <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
          <option value="">{t('mat.lbl_all')}</option>
          {STATUSES.map((value) => <option key={value} value={value}>{lifecycleLabel(value) || value}</option>)}
        </select>
        <label>{t('g.zone')}</label>
        <select value={zone} onChange={(e) => setZone(e.target.value)}>
          <option value="">{t('g.all')}</option>
          {zoneOptions.map(z => <option key={z.id || z.code} value={z.code}>{z.code}</option>)}
        </select>
        <input placeholder={t('mat.search_ph')} value={search} onChange={e => setSearch(e.target.value)} style={{ flex: 1, minWidth: 180 }} />
      </div>

      <div className="kpi-strip" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }} data-testid="mat-kpis">
        <div className="kpi-card on-track"><div className="label">{t('mat.st_received_accepted')}</div><div className="value" data-testid="mat-kpi-delivered">{kpi('delivered') ?? '…'}</div></div>
        <div className="kpi-card watch"><div className="label">{t('mat.st_received')}</div><div className="value" data-testid="mat-kpi-await">{kpi('await_acceptance') ?? '…'}</div></div>
        <div className="kpi-card critical"><div className="label">{t('sl.overdue')}</div><div className="value" data-testid="mat-kpi-late">{kpi('late') ?? '…'}</div></div>
        <div className="kpi-card"><div className="label">{t('mat.lbl_total')}</div><div className="value" data-testid="mat-kpi-total">{summary?.total ?? '…'}</div></div>
      </div>
      {summary && (summary.missing_dates > 0 || summary.unknown_progress > 0) && <p className="meta" data-testid="mat-gaps" title={[summary.unknown_progress_reason].filter(Boolean).join(' ')}>
        ⚠ {summary.missing_dates} · ? {summary.unknown_progress}
      </p>}

      <div className="section" data-testid="mat-status-chart">
        <div className="section-title">{th('Trạng thái')}</div>
        {donut.length === 0 ? <div className="empty">{t('mat.empty')}</div> : <>
          <PieChart data={donut} size={72} thickness={13} centerText={`${summary?.total ?? ''}`} centerSub={t('mat.suffix_group')} />
          <div className="dashboard-chart-legend">{donut.filter((row) => row.value > 0).map((row) => <div key={row.label}><i style={{ background: row.color }} /><span>{lifecycleLabel(row.label) || row.label}</span><strong>{row.value}</strong></div>)}</div>
        </>}
      </div>

      <div className="data-table">
        <div className="data-table-body">
          {loading ? <div className="empty">{t('mat.busy_loading')}</div> :
           items.length === 0 ? <div className="empty">{t('mat.empty_filtered')}</div> :
           <table>
              <thead>
                <tr>
                  <th>{th("Mã")}</th>
                  <th>{th("Tên (VI)")}</th>
                  <th>{th("Tên (EN)")}</th>
                  <th>{th("Khu vực")}</th>
                  <th className="num">{th("Tiến độ nhập")}</th>
                  <th>{th("Vòng đời")}</th>
                  <th>{th("Thao tác")}</th>
                </tr>
              </thead>
              <tbody>
                {items.map(m => {
                  const st = String(m.procurement_status || 'REQUESTED').toUpperCase();
                  return (
                  <tr key={m.id}>
                    <td><code>{m.material_code}</code></td>
                    <td style={{ maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.name_vi || '—'}</td>
                    <td style={{ color: 'var(--c-text-2)', fontSize: 12 }}>{m.name_en || '—'}</td>
                    <td>{m.zone_code ? <code>{m.zone_code}</code> : (m.zone_id ? <code>#{m.zone_id}</code> : '—')}</td>
                    <td className="num">
                      <div className="cell-bar" style={{ display: 'inline-flex', minWidth: 100 }}>
                        <div className="bar"><div className="fill" style={{ width: `${(m.progress_pct || 0) * 100}%` }} /></div>
                        <span title={m.progress_pct == null ? (summary?.unknown_progress_reason || '') : undefined}>{m.progress_pct == null ? '—' : `${Math.round(m.progress_pct * 100)}%`}</span>
                      </div>
                    </td>
                    <td><span className="badge workflow-DRAFT">{lifecycleLabel(st) || st}</span></td>
                    <td>{canAdvance && nextStatus(m) ? <button className="btn btn-secondary btn-sm" data-testid="mat-advance" onClick={() => advanceMaterial(m)}>{nextStatus(m).label}</button> : '—'}</td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          }
        </div>
        {!loading && (
          <TablePagination
            page={page}
            pageCount={Math.max(1, Math.ceil((total || 0) / pageSize))}
            total={total || 0}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
            unitKey="unit.material"
          />
        )}
      </div>
      {/* T09: modal nhập PO/nghiệm thu tay — mở trước POST, blank, Hủy không ghi */}
      {advanceTarget && (
        <Modal onClose={() => !advBusy && setAdvanceTarget(null)} maxWidth={480}>
          <h3 data-testid="mat-advance-title">
            {advanceTarget.next.to === 'PO_ISSUED' ? t('mat.adv_po_title') : t('mat.adv_accept_title')}
            {' — '}{advanceTarget.material.material_code}
          </h3>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 12 }} data-testid="mat-advance-modal">
            {advanceTarget.next.to === 'PO_ISSUED' ? (
              <>
                <label style={{ gridColumn: 'span 2' }}>
                  <div style={{ fontSize: 11, color: 'var(--c-text-2)' }}>{t('mat.adv_po_number')}</div>
                  <input data-testid="mat-po-input" value={advForm.po_number} onChange={e => setAdvForm({ ...advForm, po_number: e.target.value })} style={{ width: '100%', padding: 6 }} placeholder={t('mat.adv_po_ph')} />
                </label>
                <label style={{ gridColumn: 'span 2' }}>
                  <div style={{ fontSize: 11, color: 'var(--c-text-2)' }}>{t('mat.adv_delivery_date')}</div>
                  <input data-testid="mat-date-input" type="date" value={advForm.expected_delivery_at} onChange={e => setAdvForm({ ...advForm, expected_delivery_at: e.target.value })} style={{ width: '100%', padding: 6 }} />
                </label>
              </>
            ) : (
              <>
                <label style={{ gridColumn: 'span 2' }}>
                  <div style={{ fontSize: 11, color: 'var(--c-text-2)' }}>{t('mat.adv_result')}</div>
                  <select data-testid="mat-result-select" value={advForm.acceptance_result} onChange={e => setAdvForm({ ...advForm, acceptance_result: e.target.value })} style={{ width: '100%', padding: 6 }}>
                    <option value="">{t('mat.adv_result_ph')}</option>
                    <option value="PASS">{t('mat.adv_pass')}</option>
                    <option value="FAIL">{t('mat.adv_fail')}</option>
                  </select>
                </label>
                <label style={{ gridColumn: 'span 2' }}>
                  <div style={{ fontSize: 11, color: 'var(--c-text-2)' }}>{t('mat.adv_evidence')}</div>
                  <textarea data-testid="mat-evidence-input" value={advForm.evidence} onChange={e => setAdvForm({ ...advForm, evidence: e.target.value })} rows={3} style={{ width: '100%', padding: 6 }} placeholder={t('mat.adv_evidence_ph')} />
                </label>
              </>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 16, justifyContent: 'flex-end' }}>
            <button className="btn btn-secondary" data-testid="mat-advance-cancel" onClick={() => setAdvanceTarget(null)} disabled={advBusy}>{t('mat.btn_cancel')}</button>
            <button className="btn" data-testid="mat-advance-confirm" onClick={confirmAdvance} disabled={advBusy}>{advBusy ? t('mat.busy_saving') : t('mat.adv_confirm')}</button>
          </div>
        </Modal>
      )}
      {/* Add material modal */}
      {showAddModal && (
        <Modal onClose={() => !addBusy && setShowAddModal(false)} maxWidth={480}>
          <h3>{t('mat.btn_add')}</h3>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginTop: 12 }}>
            <label style={{ gridColumn: 'span 1' }}>
              <div style={{ fontSize: 11, color: 'var(--c-text-2)' }}>{t('mat.f_code')}</div>
              <input data-testid="material-code" value={addForm.material_code} onChange={e => setAddForm({...addForm, material_code: e.target.value})} required style={{ width: '100%', padding: 6 }} placeholder="Vd: MEP-PLB-001" />
            </label>
            <label>
              <div style={{ fontSize: 11, color: 'var(--c-text-2)' }}>{t('mat.lbl_zone')}</div>
              <input type="number" value={addForm.zone_id} onChange={e => setAddForm({...addForm, zone_id: e.target.value})} style={{ width: '100%', padding: 6 }} />
            </label>
            <label style={{ gridColumn: 'span 2' }}>
              <div style={{ fontSize: 11, color: 'var(--c-text-2)' }}>{t('mat.f_name_vi')}</div>
              <input data-testid="material-name" value={addForm.name_vi} onChange={e => setAddForm({...addForm, name_vi: e.target.value})} style={{ width: '100%', padding: 6 }} />
            </label>
            <label style={{ gridColumn: 'span 2' }}>
              <div style={{ fontSize: 11, color: 'var(--c-text-2)' }}>{t('mat.f_name_en')}</div>
              <input value={addForm.name_en} onChange={(e) => setAddForm({ ...addForm, name_en: e.target.value })} style={{ width: '100%', padding: 6 }} />
            </label>
            <label style={{ gridColumn: 'span 2' }}>
              <div style={{ fontSize: 11, color: 'var(--c-text-2)' }}>{t('mat.f_progress')}</div>
              <input type="text" inputMode="decimal" placeholder={t('mat.qty_ph')}
                value={addForm.progress_pct}
                onChange={e => setAddForm({ ...addForm, progress_pct: e.target.value })}
                style={{ width: '100%', padding: 6 }} />
            </label>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 16, justifyContent: 'flex-end' }}>
            <button className="btn btn-secondary" onClick={() => setShowAddModal(false)} disabled={addBusy}>{t('mat.btn_cancel')}</button>
            <button className="btn" onClick={async () => {
              if (!addForm.material_code) { toast.error(t('mat.err_code_required')); return; }
              const rawPct = String(addForm.progress_pct ?? '').trim().replace(',', '.');
              const pct = rawPct === '' ? 0 : Number(rawPct);
              if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
                toast.error(t('mat.err_progress_range')); return;
              }
              setAddBusy(true);
              try {
                const r = await materials.createUsage({ ...addForm, project_id: Number(selectedProject), progress_pct: pct / 100, zone_id: Number(addForm.zone_id) || null });
                if (r.error) throw new Error(r.error);
                toast.success(t('mat.toast_added') + addForm.material_code);
                setItems([r, ...items]);
                setShowAddModal(false);
                setAddForm({ material_code: '', name_vi: '', name_en: '', zone_id: '', progress_pct: 0 });
              } catch (e) {
                toast.error(t('mat.err_generic') + e.message);
              } finally { setAddBusy(false); }
            }} disabled={addBusy}>{addBusy ? t('mat.busy_saving') : t('mat.btn_save')}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
