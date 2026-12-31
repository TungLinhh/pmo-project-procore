import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { usePermission } from '../hooks/usePermission.js';
// UI-005: Progress Detail (mục 7)
import { useEffect, useState } from 'react';
import { useAsyncResource, useKeyedState } from '../hooks/useAsyncResource.js';
import { progressFraction, progressPercent, isComplete } from '../utils/progress.js';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { authorizedFetch, projects, construction, constructionProgress, exportApi, defaultProjectId, request } from '../api/index.js';
import { getToken } from '../api/index.js';
import { toast } from '../components/toast.js';
import { ICON } from '../icons.jsx';
import { HEALTH } from '../constants.js';
import CompressPanel from '../components/CompressPanel.jsx';
import TablePagination from '../components/TablePagination.jsx';
import { t, th, getLang, useLang } from '../i18n/index.js';
import { formatApiDay } from '../utils/datetime.js';
import Modal from '../components/Modal.jsx';
import UploadWizard from '../components/UploadWizard.jsx';

// Nhãn sức khỏe là chữ nghiệp vụ, không phải mã máy: mọi giá trị đều có bản dịch
// (trước đây badge in thẳng 'ON TRACK' / 'BEHIND' cả ở chế độ VI).
const HEALTH_LABEL = {
  [HEALTH.ON_TRACK]: { key: 'data.status.ON_TRACK', status: 'ON_TRACK' },
  [HEALTH.WATCH]: { key: 'dashboard.state.watch', status: 'WARNING' },
  [HEALTH.BEHIND]: { key: 'data.status.DELAYED', status: 'DELAYED' },
  [HEALTH.CRITICAL]: { key: 'g.critical', status: 'CRITICAL' },
  OVERDUE: { key: 'data.status.OVERDUE', status: 'CRITICAL' },
};
function healthText(value) {
  const entry = HEALTH_LABEL[value];
  return entry ? t(entry.key) : value;
}
function HealthBadge({ value }) {
  const entry = HEALTH_LABEL[value] || { status: 'NO_DATA' };
  return <span className={`badge health-${entry.status}`}>{healthText(value)}</span>;
}

export default function ProgressDetail() {
  const canCreateIssue = usePermission('issue', 'write');
  const canWriteSchedule = usePermission('schedule', 'write');
  const canUpload = usePermission('file_upload', 'write');
  const [uploadOpen, setUploadOpen] = useState(false);
  useLang(); // re-render table headers on VI/EN toggle
  const [params] = useSearchParams();
  const nav = useNavigate();
  const initialZone = params.get('zone') || '';
  const focusId = params.get('focus') || '';
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [pageSize, setPageSize] = useState(50);
  const [selectedProject, setSelectedProject] = useProjectSelection();
  const [zone, setZone] = useState(initialZone);
  const [projectError, setProjectError] = useState('');
  const [reloadTick, setReloadTick] = useState(0); // bump to refetch (e.g. after compression apply)
  const [issueDraft, setIssueDraft] = useState(null); // prefilled issue from drill-down
  const [issueBusy, setIssueBusy] = useState(false);

  useEffect(() => {
    projects.list().then(list => {
      const arr = Array.isArray(list) ? list : [];
      setProjectError('');
      setSelectedProject(current => current || defaultProjectId(arr));
    }).catch(() => {
      setProjectError(t('pd.err_projects'));
    });
  }, [setSelectedProject]);

  // Danh sách zone cho bộ lọc lấy từ dữ liệu gốc của dự án, không từ `items`
  // (đã bị chính bộ lọc zone cắt): chọn Z1 xong mà danh sách chỉ còn Z1 thì
  // không thể đổi sang zone khác.
  const { data: projectZones } = useAsyncResource(selectedProject || null, async () => {
    const list = await projects.zones(selectedProject);
    return Array.isArray(list) ? list : [];
  }, []);

  const scope = JSON.stringify([selectedProject, zone, search, statusFilter]);
  const { data: items, loading, error } = useAsyncResource(selectedProject ? `${scope}:${reloadTick}` : null,
    async () => {
      const rows = await construction.schedule(selectedProject, { zone, search: search || undefined, status: statusFilter || undefined });
      if (Array.isArray(rows) && rows.length > 0) return rows;
      // Dự án v2 (activities) không có dòng legacy trong construction_schedule_items:
      // fallback đọc danh sách activities v2 để màn Chi tiết tiến độ không rỗng.
      const actPage = await constructionProgress.listActivities(selectedProject, { limit: 2000 }).catch(() => ({ rows: [] }));
      const actRows = Array.isArray(actPage) ? actPage : (actPage?.rows || []);
      const q = search.trim().toLowerCase();
      return actRows
        .map((a) => ({
          id: a.id,
          level_roman: a.code,
          zone_code: a.zone_code || '',
          name_vi: a.name_vi || a.code,
          name_en: a.name_en || a.name_vi || a.code,
          source_sheet: 'v2',
          plan_start_date: a.planned_start,
          plan_end_date: a.planned_end,
          actual_start_date: a.actual_start,
          actual_end_date: a.actual_end,
          plan_duration_days: a.duration_days,
          status: a.status === 'NOT_STARTED' ? 'PENDING' : a.status,
          progress_pct: a.status === 'DONE' ? 1 : (a.status === 'IN_PROGRESS' ? 0.5 : 0),
          _v2: true,
        }))
        .filter((item) => {
          if (zone && item.zone_code !== zone) return false;
          if (statusFilter && String(item.status || '').toUpperCase() !== statusFilter) return false;
          if (q && !`${item.level_roman} ${item.name_vi} ${item.name_en} ${item.zone_code}`.toLowerCase().includes(q)) return false;
          return true;
        });
    }, []);
  const loadError = projectError || error?.message || '';
  const focusIndex = focusId ? items.findIndex(item => String(item.id) === focusId) : -1;
  const [chosenPage, setPage] = useKeyedState(scope, null);
  const page = chosenPage ?? (focusIndex < 0 ? 1 : Math.floor(focusIndex / pageSize) + 1);
  const [manualDrill, setManualDrill] = useKeyedState(scope, null);
  const [dismissedFocus, setDismissedFocus] = useKeyedState(`${scope}:${focusId}`, false);
  const drill = manualDrill || (!dismissedFocus && focusIndex >= 0 ? items[focusIndex] : null);
  function setDrill(item) { setManualDrill(item); if (!item) setDismissedFocus(true); }
  const sourceFile = useAsyncResource(drill?.upload_id ?? null, () => request(`/uploads/${drill.upload_id}`));
  const drillFile = sourceFile.data?.error ? null : sourceFile.data;
  const drillFileError = sourceFile.error?.message || sourceFile.data?.error || '';

  // T28/MET01: cùng predicate với attention/SQL — date-only, chuẩn hoá scale
  // như progressFraction (null→0, >1→/100), DONE thì không quá hạn.
  // 'OVERDUE' là chuỗi nội bộ của màn này (không thêm vào HEALTH mục 35);
  // CSS .health-OVERDUE và nhánh render đã có sẵn cho nó.
  const OVERDUE = 'OVERDUE';
  function healthOf(item) {
    const pct = progressFraction(item.progress_pct);
    if (pct >= 1) return HEALTH.ON_TRACK;
    if (String(item.status || '').toUpperCase() === 'DONE') return HEALTH.ON_TRACK;
    const plan = String(item.plan_end_date || '').slice(0, 10);
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    if (/^\d{4}-\d{2}-\d{2}$/.test(plan) && plan < today) return OVERDUE;
    if (pct >= 0.7) return HEALTH.WATCH;
    return HEALTH.BEHIND;
  }

  // Drill-down: full extracted record + source file (replaces the old
  // fake issue-detail link — schedule ids are not issue ids).
  function openDrill(item) { setDrill(item); }

  async function createIssueFromDrill() {
    if (!issueDraft?.title?.trim() || !drill) return;
    setIssueBusy(true);
    try {
      const r = await request(`/projects/${selectedProject}/issues`, {
        method: 'POST',
        body: {
          title: issueDraft.title.trim(),
          body: issueDraft.body || '',
          category: 'PROGRESS',
          severity: issueDraft.severity || 'MEDIUM',
          source_resource: 'schedule',
          source_id: drill.id,
          zone_id: drill.zone_id || null,
        },
      });
      if (r.error) throw new Error(r.error);
      toast.success(t('pd.toast_issue_created') + r.id);
      setIssueDraft(null);
      setDrill(null);
      nav(`/hq/issues/item?item=${r.id}`);
    } catch (e) {
      toast.error(t('pd.err_generic') + e.message);
    } finally { setIssueBusy(false); }
  }

  async function downloadOriginal(uploadId, filename) {
    try {
      const r = await authorizedFetch(`/api/uploads/${uploadId}/download`, {
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      if (!r.ok) throw new Error(t('pd.err_source'));
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename || `upload-${uploadId}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    } catch (e) {
      toast.error(e.message);
    }
  }

  async function download() {
    // P2-10: was an unguarded await (network throw → unhandled rejection).
    // (Export buttons are currently hidden via exportApi.ENABLED=false, but the
    // handler must still be safe if re-enabled.)
    try {
      const r = await authorizedFetch(exportApi.constructionSchedule(selectedProject), {
        headers: { Authorization: `Bearer ${getToken()}` }
      });
      if (!r.ok) throw new Error(t('pd.err_export'));
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `construction-schedule-${selectedProject}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    } catch (e) {
      toast.error(t('pd.err_export') + e.message);
    }
  }

  // Zone options: zone thật của dự án + mã còn sót trên dòng lịch (legacy) để
  // không mất lựa chọn nào đang có dữ liệu.
  const zones = Array.from(new Set([
    ...(Array.isArray(projectZones) ? projectZones.map(z => z.code) : []),
    ...items.map(i => i.zone_code),
  ].filter(Boolean))).sort();
  const pageCount = Math.max(1, Math.ceil(items.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const visibleItems = items.slice((safePage - 1) * pageSize, safePage * pageSize);

  // KPI strip
  const total = items.length;
  const statsAvailable = !loading && !loadError;
  const done = items.filter(isComplete).length;
  const overdue = items.filter(i => healthOf(i) === OVERDUE).length;
  const behind = items.filter(i => healthOf(i) === HEALTH.BEHIND).length;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>{t('pd.h1')}</h1>
          <div className="meta">{statsAvailable ? t('pd.schedule_meta', { n: total, z: zones.length }) : t('g.no_data')}</div>
        </div>
        <div className="page-header-right">
          {selectedProject && canWriteSchedule && canUpload && (
            <button type="button" className="btn btn-secondary" data-testid="pillar-upload-btn" onClick={() => setUploadOpen(true)}>
              <ICON.upload size={13} />{t('up.import_file')}
            </button>
          )}
          {exportApi.ENABLED && <button className="btn btn-secondary" onClick={download}><ICON.download size={13} />{t('pd.export_excel')}</button>}
        </div>
      </div>

      <div className="filter-bar">
        <label htmlFor="pd-zone-filter">{t('g.zone')}</label>
        <select id="pd-zone-filter" data-testid="progress-zone-filter" value={zone} onChange={e => setZone(e.target.value)}>
          <option value="">{t('pd.lbl_all')}</option>
          {zones.map(z => <option key={z} value={z}>{z}</option>)}
        </select>
        <label htmlFor="pd-status-filter">{t('pd.lbl_status')}</label>
        <select id="pd-status-filter" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
          <option value="">{t('pd.lbl_all')}</option>
          <option value="DONE">{t('pd.st_done')}</option>
          <option value="IN_PROGRESS">{t('pd.st_doing')}</option>
          <option value="PENDING">{t('pd.lbl_waiting')}</option>
        </select>
        <input
          placeholder={t('pd.search_ph')}
          value={search}
          onChange={e => setSearch(e.target.value)}
          style={{ flex: 1, minWidth: 180 }}
        />
      </div>

      <div className="stat-strip">
        <div className="stat"><div className="label">{t('pd.lbl_total')}</div><div className="value">{statsAvailable ? total : '—'}</div></div>
        <div className="stat"><div className="label">{t('pd.st_done')}</div><div className="value" style={{ color: 'var(--c-on-track)' }}>{statsAvailable ? done : '—'}</div></div>
        <div className="stat"><div className="label">{t('pd.st_doing')}</div><div className="value" style={{ color: 'var(--c-watch)' }}>{statsAvailable ? total - done - overdue : '—'}</div></div>
        <div className="stat"><div className="label">{t('pd.st_overdue')}</div><div className="value" style={{ color: 'var(--c-behind)' }}>{statsAvailable ? overdue : '—'}</div></div>
        <div className="stat"><div className="label">{t('pd.lbl_late')}</div><div className="value" style={{ color: 'var(--c-behind)' }}>{statsAvailable ? behind : '—'}</div></div>
        <div className="stat"><div className="label">{t('pd.lbl_completion')}</div><div className="value">{statsAvailable ? (total > 0 ? `${Math.round(done / total * 100)}%` : '—') : '—'}</div></div>
      </div>

      <CompressPanel projectId={selectedProject} onApplied={() => setReloadTick(t => t + 1)} />

      <div className="data-table">
        <div className="data-table-header">
          <h2>{t('pd.sec_work_items')}</h2>
          <div className="filters">
            <span style={{ fontSize: 11, color: 'var(--c-text-2)' }}>{t('pd.hint_row')}</span>
          </div>
        </div>
        {loading ? <div className="empty loading-state"><span className="spinner" />{t('pd.busy_loading')}</div> :
         loadError ? <div className="empty gate-error"><strong>{t('pd.err_progress')}</strong><div style={{ marginTop: 6 }}>{loadError}</div><button className="btn" style={{ marginTop: 10 }} onClick={() => setReloadTick((n) => n + 1)}>{t('pd.btn_retry')}</button></div> :
         items.length === 0 ? <div className="empty">{t('pd.empty')}</div> :
        <div className="data-table-body">
          <table>
            <thead>
              <tr>
                <th scope="col">{th("Khu vực")}</th>
                <th scope="col">{th("Cấp")}</th>
                <th scope="col">{th("Tên hạng mục")}</th>
                <th scope="col">{th("Sheet nguồn")}</th>
                <th scope="col" className="num">{th("Tiến độ")}</th>
                <th scope="col">{th("Kết thúc KH")}</th>
                <th scope="col">{th("Sức khỏe")}</th>
              </tr>
            </thead>
            <tbody>
              {visibleItems.map(item => {
                const h = healthOf(item);
                const cls = h === OVERDUE || h === HEALTH.CRITICAL ? 'critical' : h === HEALTH.BEHIND ? 'exception' : '';
                return (
                  <tr
                    key={item.id}
                    className={cls ? `${cls} clickable-row` : 'clickable-row'}
                    tabIndex={0}
                    onClick={() => openDrill(item)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget && e.target.closest?.('button,a,input,select,textarea')) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openDrill(item);
                      }
                    }}
                  >
                    <td><code>{item.zone_code}</code></td>
                    <td>{item.level_roman || item.level_arabic || '—'}</td>
                    <td style={{ maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{(getLang() === 'en' ? item.name_en || item.name_vi : item.name_vi || item.name_en) || '—'}</td>
                    <td style={{ color: 'var(--c-text-2)', fontSize: 11 }}>{item.source_sheet || '—'}</td>
                    <td className="num">
                      <div className="cell-bar" style={{ display: 'inline-flex', minWidth: 100 }}>
                        <div className="bar"><div className="fill" style={{ width: `${progressPercent(item.progress_pct)}%` }} /></div>
                        <span style={{ minWidth: 30 }}>{Math.round(progressPercent(item.progress_pct))}%</span>
                      </div>
                    </td>
                    <td style={{ fontSize: 12 }}>{item.plan_end_date ? formatApiDay(item.plan_end_date) : '—'}</td>
                    <td><HealthBadge value={h} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>}
        {!loading && <TablePagination page={safePage} pageCount={pageCount} total={items.length} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} unitKey="unit.work_item" />}
      </div>

      {drill && (
        <Modal onClose={() => setDrill(null)} maxWidth={560}>
          <h3 style={{ marginBottom: 4 }}>{(getLang() === 'en' ? drill.name_en || drill.name_vi : drill.name_vi || drill.name_en) || `${t('pd.lbl_work_item')} #${drill.id}`}</h3>
          <p className="meta" style={{ marginBottom: 12 }}>
            {th('Khu vực')} {drill.zone_code || '—'} · {th('Cấp')} {[drill.level_roman, drill.level_arabic, drill.sublevel].filter(Boolean).join('.') || '—'} · {th('Sheet nguồn')} {drill.source_sheet || '—'}
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px 16px', fontSize: 13, marginBottom: 12 }}>
            <span style={{ color: 'var(--c-text-2)' }}>{t('pd.lbl_progress')}</span><strong>{drill.progress_pct != null ? `${Math.round(progressPercent(drill.progress_pct))}%` : '—'}</strong>
            <span style={{ color: 'var(--c-text-2)' }}>{t('pd.lbl_status')}</span><strong>{drill.status || '—'}</strong>
            <span style={{ color: 'var(--c-text-2)' }}>{t('pd.lbl_plan_start')}</span><span>{drill.plan_start_date ? formatApiDay(drill.plan_start_date) : '—'}</span>
            <span style={{ color: 'var(--c-text-2)' }}>{t('pd.lbl_actual_start')}</span><span>{drill.actual_start_date ? formatApiDay(drill.actual_start_date) : '—'}</span>
            <span style={{ color: 'var(--c-text-2)' }}>{t('pd.lbl_plan_finish')}</span><span>{drill.plan_end_date ? formatApiDay(drill.plan_end_date) : '—'}</span>
            <span style={{ color: 'var(--c-text-2)' }}>{t('pd.lbl_actual_finish')}</span><span>{drill.actual_end_date ? formatApiDay(drill.actual_end_date) : '—'}</span>
            <span style={{ color: 'var(--c-text-2)' }}>{t('pd.lbl_plan_days')}</span><span>{drill.plan_duration_days ?? '—'}</span>
            <span style={{ color: 'var(--c-text-2)' }}>{t('g.health')}</span><span>{healthText(healthOf(drill))}</span>
          </div>
          <div style={{ fontSize: 12, color: 'var(--c-text-2)', marginBottom: 12 }}>
            {t('pd.lbl_source')} {drillFile ? (
              <>{drillFile.relative_path || drillFile.original_filename} (<button className="btn-text" onClick={() => downloadOriginal(drill.upload_id, drillFile.original_filename)}>{t('pd.link_source')}</button>)</>
            ) : drill.upload_id && drillFileError ? (
              <span className="login-error">{t('pd.err_file_info')}{drillFileError}</span>
            ) : drill.upload_id ? (
              t('pd.busy_file_info')
            ) : (
              t('pd.link_lineage')
            )}
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button className="btn btn-secondary" onClick={() => { setDrill(null); nav(`/hq/issues?project=${selectedProject}`); }}>{t('pd.sec_issues')}</button>
            {canCreateIssue && <button className="btn btn-secondary" onClick={() => setIssueDraft({
              title: (getLang() === 'en' ? drill.name_en || drill.name_vi : drill.name_vi || drill.name_en) || `${t('pd.lbl_work_item')} #${drill.id}`,
              body: `${th('Khu vực')} ${drill.zone_code || '—'} · ${th('Sheet nguồn')} ${drill.source_sheet || '—'} · ${t('pd.lbl_progress')} ${drill.progress_pct != null ? Math.round(progressPercent(drill.progress_pct)) + '%' : '—'} · ${t('pd.lbl_plan_finish')} ${drill.plan_end_date ? formatApiDay(drill.plan_end_date) : '—'}`,
              severity: 'MEDIUM',
            })}>{t('pd.btn_create_issue')}</button>}
            <button className="btn" onClick={() => setDrill(null)}>{t('pd.btn_close')}</button>
          </div>
        </Modal>
      )}

      {issueDraft && (
        <Modal onClose={() => !issueBusy && setIssueDraft(null)} maxWidth={520}>
          <h3>{t('pd.btn_create_issue_task')}</h3>
          <div style={{ display: 'grid', gap: 10, marginTop: 12 }}>
            <label>
              <div style={{ fontSize: 11, color: 'var(--c-text-2)' }}>{t('pd.f_title')}</div>
              <input value={issueDraft.title} onChange={e => setIssueDraft({ ...issueDraft, title: e.target.value })} style={{ width: '100%', padding: 6 }} />
            </label>
            <label>
              <div style={{ fontSize: 11, color: 'var(--c-text-2)' }}>{t('g.severity')}</div>
              <select value={issueDraft.severity} onChange={e => setIssueDraft({ ...issueDraft, severity: e.target.value })} style={{ width: '100%', padding: 6 }}>
                <option value="CRITICAL">{t('g.critical')}</option>
                <option value="HIGH">{t('g.sev_high')}</option>
                <option value="MEDIUM">{t('g.sev_medium')}</option>
                <option value="LOW">{t('g.sev_low')}</option>
              </select>
            </label>
            <label>
              <div style={{ fontSize: 11, color: 'var(--c-text-2)' }}>{t('pd.f_desc')}</div>
              <textarea value={issueDraft.body} onChange={e => setIssueDraft({ ...issueDraft, body: e.target.value })} rows={3} style={{ width: '100%', padding: 6, fontFamily: 'inherit' }} />
            </label>
            <div style={{ fontSize: 11, color: 'var(--c-text-2)' }}>{t('pd.lbl_source')}<code>schedule:{drill?.id}</code> · {th('Phân loại')}: PROGRESS</div>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 16, justifyContent: 'flex-end' }}>
            <button className="btn btn-secondary" onClick={() => setIssueDraft(null)} disabled={issueBusy}>{t('pd.btn_cancel')}</button>
            <button className="btn" onClick={createIssueFromDrill} disabled={issueBusy || !issueDraft.title?.trim()}>{issueBusy ? '...' : t('pd.btn_create')}</button>
          </div>
        </Modal>
      )}
      <UploadWizard
        open={uploadOpen}
        onClose={() => { setUploadOpen(false); setReloadTick((n) => n + 1); }}
        onDone={() => setReloadTick((n) => n + 1)}
        defaultProjectId={selectedProject}
        defaultDocType="construction_schedule"
      />
    </div>
  );
}
