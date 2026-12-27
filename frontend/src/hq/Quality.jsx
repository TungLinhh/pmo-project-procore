// QA/QC & AT/VS — nghiệm thu có checklist, NCR và sự cố an toàn.
//
// Màn này bổ sung cho `QaInspections.jsx` (danh sách nghiệm thu phẳng) hai phần
// mà hồ sơ giấy vẫn làm nhưng phần mềm cũ bỏ sót:
//   · mỗi nghiệm thu có nhiều dòng yêu cầu, FAIL một dòng là có căn cứ lập NCR;
//   · NCR và sự cố AT/VS có vòng đời riêng, phải có nguyên nhân gốc + hành động
//     khắc phục đã xong mới đóng được (backend kiểm, UI chỉ phản ánh).
import { useMemo, useState } from 'react';
import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { projects, qa, quality } from '../api/index.js';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { usePermission } from '../hooks/usePermission.js';
import { t, useLang } from '../i18n/index.js';
import { formatApiDay, todayLocal } from '../utils/datetime.js';
import { severityBadge, workflowBadge } from '../utils/status-tone.js';
import PageShell from '../components/PageShell.jsx';
import DataState from '../components/PageState.jsx';
import Modal from '../components/Modal.jsx';
import ApprovalTrail from '../components/ApprovalTrail.jsx';
import TablePagination from '../components/TablePagination.jsx';
import { useServerPage } from '../hooks/usePagination.js';
import { toast } from '../components/toast.js';
import { useConfirm } from '../components/confirm-context.js';

const SEVERITIES = ['MINOR', 'MAJOR', 'CRITICAL'];
const INCIDENT_TYPES = ['INJURY', 'NEAR_MISS', 'PROPERTY_DAMAGE', 'ENVIRONMENT', 'OTHER'];
const INCIDENT_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const CHECK_RESULTS = ['PENDING', 'PASS', 'FAIL', 'NA'];

function tr(key, fallback) {
  const text = t(key);
  return text === key ? fallback : text;
}
const statusLabel = (status) => tr(`qual.status.${status}`, status);
const severityLabel = (severity) => tr(`qual.severity.${severity}`, severity);
const typeLabel = (type) => tr(`qual.type.${type}`, type);
const resultLabel = (result) => tr(`qual.result.${result}`, result);

function StatusBadge({ status }) {
  return <span className={workflowBadge(status)}>{statusLabel(status)}</span>;
}

function DetailRow({ label, children }) {
  return <div><div className="meta">{label}</div><div>{children || '—'}</div></div>;
}

const emptyInspection = () => ({
  code: `INS-${Date.now().toString().slice(-6)}`, title_vi: '', inspector: '',
  zone_id: '', inspected_at: todayLocal(), note: '',
});
const emptyNcr = () => ({
  code: `NCR-${Date.now().toString().slice(-6)}`, title_vi: '', severity: 'MINOR',
  inspection_id: '', due_date: '', description: '', root_cause: '',
});
const emptyIncident = () => ({
  code: `HSE-${Date.now().toString().slice(-6)}`, title_vi: '', incident_type: 'NEAR_MISS',
  severity: 'LOW', occurred_at: '', location: '', lost_days: '0', description: '', immediate_action: '',
});

export default function Quality() {
  useLang();
  const confirm = useConfirm();
  const [projectId] = useProjectSelection();
  const canWrite = usePermission('issue', 'write');

  const [tab, setTab] = useState('inspection');
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  // Mỗi tab là một danh sách server-side riêng: tổng do X-Total-Count báo, và
  // trang cắt ở server nên danh sách dài không còn bị ẩn sau trần 200/500.
  const [totals, setTotals] = useState({ inspection: null, ncr: null, incident: null });
  const page = useServerPage(totals[tab], { initialSize: 25 });

  const [inspectionOpen, setInspectionOpen] = useState(false);
  const [inspectionForm, setInspectionForm] = useState(emptyInspection());
  const [inspectionDetail, setInspectionDetail] = useState(null);
  const [itemForm, setItemForm] = useState({ requirement_vi: '', result: 'PENDING', note: '' });
  // Toàn bộ nghiệm thu của dự án cho ô chọn ở form NCR (trang chỉ có 25 dòng).
  const [inspectionOptions, setInspectionOptions] = useState({ projectId: null, rows: [] });

  const [ncrOpen, setNcrOpen] = useState(false);
  const [ncrForm, setNcrForm] = useState(emptyNcr());
  const [ncrDetail, setNcrDetail] = useState(null);
  const [ncrActionForm, setNcrActionForm] = useState({ action_vi: '', responsible: '', due_date: '' });

  const [incidentOpen, setIncidentOpen] = useState(false);
  const [incidentForm, setIncidentForm] = useState(emptyIncident());
  const [incidentDetail, setIncidentDetail] = useState(null);
  const [incidentActionForm, setIncidentActionForm] = useState({ action_vi: '', responsible: '', due_date: '' });

  const refresh = () => setReload((n) => n + 1);

  const { data: zones } = useAsyncResource(projectId || null, async () => {
    const list = await projects.zones(projectId);
    return Array.isArray(list) ? list : [];
  }, []);
  const { data: { summary, inspections, ncrs, incidents }, loading, error } = useAsyncResource(
    projectId ? JSON.stringify([projectId, reload, tab, page.page, page.pageSize]) : null, async signal => {
    const listParams = { limit: page.pageSize, offset: (page.page - 1) * page.pageSize };
    const jobs = [
      quality.summary(projectId),
      qa.listPage(projectId, listParams),
      quality.listNcrs(projectId, listParams),
      quality.listIncidents(projectId, listParams),
      // Bản đồ NCR↔nghiệm thu (nút "NCR tự sinh" trên dòng nghiệm thu) cần nhìn
      // rộng hơn một trang. Đây là tra cứu, không phải danh sách hiển thị, nên
      // vẫn đọc một lượt 200 như trước trong khi bảng NCR đã phân trang thật.
      tab === 'inspection' ? quality.listNcrs(projectId, { limit: 200 }) : null,
    ];
    const [summaryRow, inspectionPage, ncrPage, incidentPage, ncrMapPage] = await Promise.all(jobs);
    if (!signal.aborted) setTotals({
      inspection: inspectionPage?.total ?? null,
      ncr: ncrPage?.total ?? null,
      incident: incidentPage?.total ?? null,
    });
    return {
      summary: summaryRow,
      inspections: inspectionPage?.rows || [],
      ncrs: tab === 'inspection' ? (ncrMapPage?.rows || []) : (ncrPage?.rows || []),
      incidents: incidentPage?.rows || [],
    };
  }, { summary: null, inspections: [], ncrs: [], incidents: [] });

  // NCR "còn sống" theo nghiệm thu — dùng cho liên kết trên dòng nghiệm thu và
  // để ẩn nút lập NCR khi hệ thống đã tự sinh. VOID không tính (được lập lại).
  const ncrByInspection = useMemo(() => {
    const map = new Map();
    for (const ncr of ncrs) {
      if (ncr.inspection_id && ncr.status !== 'VOID' && !map.has(ncr.inspection_id)) map.set(ncr.inspection_id, ncr);
    }
    return map;
  }, [ncrs]);

  // Gộp danh sách đã nạp với trang hiện tại: dòng vừa tạo/đang mở luôn có mặt
  // kể cả khi lần nạp đầy đủ chưa xong.
  const inspectionChoices = useMemo(() => {
    const byId = new Map();
    if (inspectionOptions.projectId === projectId) {
      for (const row of inspectionOptions.rows) byId.set(row.id, row);
    }
    for (const row of inspections) byId.set(row.id, row);
    return [...byId.values()];
  }, [inspectionOptions, inspections, projectId]);

  async function act(fn, successKey) {
    if (busy) return false;
    setBusy(true);
    try {
      await fn();
      toast.success(t(successKey));
      refresh();
      return true;
    } catch (e) {
      toast.error(`${t('qual.err')}: ${e.message}`);
      return false;
    } finally { setBusy(false); }
  }

  // ── Nghiệm thu ─────────────────────────────────────────────────────────
  async function submitInspection(event) {
    event.preventDefault();
    if (!inspectionForm.code.trim() || !inspectionForm.title_vi.trim()) { toast.error(t('qual.required')); return; }
    const ok = await act(() => qa.create(projectId, {
      code: inspectionForm.code.trim(),
      title_vi: inspectionForm.title_vi.trim(),
      inspector: inspectionForm.inspector.trim() || null,
      zone_id: inspectionForm.zone_id ? Number(inspectionForm.zone_id) : null,
      inspected_at: inspectionForm.inspected_at || null,
      note: inspectionForm.note.trim() || null,
    }), 'qual.inspection_created');
    if (ok) { setInspectionOpen(false); setInspectionForm(emptyInspection()); }
  }

  async function openInspection(row) {
    try {
      const items = await quality.inspectionItems(projectId, row.id);
      setInspectionDetail({ ...row, items: Array.isArray(items) ? items : [] });
      setItemForm({ requirement_vi: '', result: 'PENDING', note: '' });
    } catch (e) { toast.error(`${t('qual.err')}: ${e.message}`); }
  }

  // API danh sách chỉ có limit/offset và sắp id DESC. Đọc 500 dòng đầu là đoán
  // mò: nghiệm thu thứ 501 trở đi không có header nên panel đóng im lặng sau
  // mỗi thao tác. Tìm đúng id bằng tìm kiếm nhị phân trên offset (O(log n)
  // request nhỏ) thay vì tải cả danh sách.
  async function findInspectionById(id) {
    const first = await qa.listPage(projectId, { limit: 1, offset: 0 });
    const total = Number(first.total) || 0;
    let lo = 0;
    let hi = total - 1;
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const found = await qa.listPage(projectId, { limit: 1, offset: mid });
      const row = found.rows?.[0];
      if (!row) break;
      if (Number(row.id) === Number(id)) return row;
      // id DESC: id lớn hơn mục tiêu nằm ở offset nhỏ hơn.
      if (Number(row.id) > Number(id)) lo = mid + 1;
      else hi = mid - 1;
    }
    return null;
  }

  async function reloadInspectionDetail(id) {
    const header = await findInspectionById(id);
    const items = await quality.inspectionItems(projectId, id);
    if (!header) {
      // Không tìm thấy thì báo, đừng đóng panel: người dùng vừa thao tác
      // xong mà hộp thoại biến mất thì không biết chuyện gì đã xảy ra.
      toast.error(`${t('qual.err')}: #${id}`);
      return;
    }
    setInspectionDetail({ ...header, items: Array.isArray(items) ? items : [] });
  }

  // Ô chọn nghiệm thu cho NCR phải thấy cả dự án, không chỉ trang đang hiện.
  // Nạp theo lô 500 khi mở form; lỗi thì giữ nguyên trang hiện tại làm phương án.
  async function loadInspectionOptions() {
    const pid = projectId;
    const rows = [];
    let offset = 0;
    try {
      for (;;) {
        const chunk = await qa.listPage(pid, { limit: 500, offset });
        const batch = chunk.rows || [];
        rows.push(...batch);
        const total = Number(chunk.total);
        if (!batch.length || !Number.isFinite(total) || rows.length >= total) break;
        offset += batch.length;
      }
      setInspectionOptions({ projectId: pid, rows });
    } catch (e) {
      toast.error(`${t('qual.err')}: ${e.message}`);
    }
  }

  async function addItem(event) {
    event.preventDefault();
    if (!itemForm.requirement_vi.trim()) { toast.error(t('qual.required')); return; }
    const ok = await act(() => quality.addInspectionItems(projectId, inspectionDetail.id, [{
      requirement_vi: itemForm.requirement_vi.trim(),
      result: itemForm.result,
      note: itemForm.note.trim() || null,
    }]), 'qual.item_added');
    if (ok) {
      setItemForm({ requirement_vi: '', result: 'PENDING', note: '' });
      await reloadInspectionDetail(inspectionDetail.id);
    }
  }

  async function setItemResult(item, result) {
    const ok = await act(() => quality.updateInspectionItem(item.id, { result }), 'qual.item_updated');
    if (ok) await reloadInspectionDetail(inspectionDetail.id);
  }

  async function removeItem(item) {
    if (!(await confirm({ message: t('qual.confirm_delete_item') }))) return;
    const ok = await act(() => quality.deleteInspectionItem(item.id), 'qual.item_deleted');
    if (ok) await reloadInspectionDetail(inspectionDetail.id);
  }

  async function transitionInspection(row, status) {
    if (status === 'FAILED' && !(await confirm({ message: t('qual.confirm_fail') }))) return;
    const ok = await act(() => qa.update(row.id, status), 'qual.inspection_updated');
    if (ok) {
      if (inspectionDetail?.id === row.id) await reloadInspectionDetail(row.id);
      else refresh();
    }
  }

  // ── NCR ────────────────────────────────────────────────────────────────
  async function submitNcr(event) {
    event.preventDefault();
    if (!ncrForm.code.trim() || !ncrForm.title_vi.trim()) { toast.error(t('qual.required')); return; }
    const ok = await act(() => quality.createNcr(projectId, {
      code: ncrForm.code.trim(),
      title_vi: ncrForm.title_vi.trim(),
      severity: ncrForm.severity,
      inspection_id: ncrForm.inspection_id ? Number(ncrForm.inspection_id) : null,
      due_date: ncrForm.due_date || null,
      description: ncrForm.description.trim() || null,
      root_cause: ncrForm.root_cause.trim() || null,
    }), 'qual.ncr_created');
    if (ok) { setNcrOpen(false); setNcrForm(emptyNcr()); }
  }

  async function openNcr(row) {
    try { setNcrDetail(await quality.getNcr(row.id)); }
    catch (e) { toast.error(`${t('qual.err')}: ${e.message}`); }
  }

  async function ncrTransition(row, to) {
    const extra = {};
    if (to === 'CLOSED' && !row.root_cause) {
      const res = await confirm({
        title: t('qual.close'),
        message: t('qual.prompt_root_cause'),
        requireReason: true,
        confirmText: t('qual.close'),
      });
      if (!res) return;
      extra.root_cause = res.reason;
    }
    if (to === 'VOID') {
      const res = await confirm({
        title: t('qual.void'),
        message: t('qual.prompt_void_reason'),
        requireReason: true,
        confirmText: t('qual.void'),
        confirmStyle: 'danger',
      });
      if (!res) return;
      extra.reason = res.reason;
    }
    const ok = await act(() => quality.transitionNcr(row.id, to, extra), 'qual.ncr_updated');
    if (ok) { setNcrDetail(null); refresh(); }
  }

  async function addNcrAction(event) {
    event.preventDefault();
    if (!ncrActionForm.action_vi.trim()) { toast.error(t('qual.required')); return; }
    const ok = await act(() => quality.addNcrAction(ncrDetail.id, {
      action_vi: ncrActionForm.action_vi.trim(),
      responsible: ncrActionForm.responsible.trim() || null,
      due_date: ncrActionForm.due_date || null,
    }), 'qual.action_added');
    if (ok) {
      setNcrActionForm({ action_vi: '', responsible: '', due_date: '' });
      setNcrDetail(await quality.getNcr(ncrDetail.id));
    }
  }

  async function toggleNcrAction(action) {
    const next = action.status === 'DONE' ? 'OPEN' : 'DONE';
    const ok = await act(() => quality.updateNcrAction(action.id, { status: next }), 'qual.action_updated');
    if (ok) setNcrDetail(await quality.getNcr(ncrDetail.id));
  }

  // ── AT/VS ──────────────────────────────────────────────────────────────
  async function submitIncident(event) {
    event.preventDefault();
    if (!incidentForm.code.trim() || !incidentForm.title_vi.trim()) { toast.error(t('qual.required')); return; }
    const ok = await act(() => quality.createIncident(projectId, {
      code: incidentForm.code.trim(),
      title_vi: incidentForm.title_vi.trim(),
      incident_type: incidentForm.incident_type,
      severity: incidentForm.severity,
      occurred_at: incidentForm.occurred_at ? new Date(incidentForm.occurred_at).toISOString() : null,
      location: incidentForm.location.trim() || null,
      lost_days: Number(incidentForm.lost_days || 0),
      description: incidentForm.description.trim() || null,
      immediate_action: incidentForm.immediate_action.trim() || null,
    }), 'qual.incident_created');
    if (ok) { setIncidentOpen(false); setIncidentForm(emptyIncident()); }
  }

  async function openIncident(row) {
    try { setIncidentDetail(await quality.getIncident(row.id)); }
    catch (e) { toast.error(`${t('qual.err')}: ${e.message}`); }
  }

  async function incidentTransition(row, to) {
    const extra = {};
    if (to === 'CLOSED') {
      if (!row.root_cause) {
        const res = await confirm({
          title: t('qual.close'),
          message: t('qual.prompt_root_cause'),
          requireReason: true,
          confirmText: t('qual.close'),
        });
        if (!res) return;
        extra.root_cause = res.reason;
      }
    }
    if (to === 'VOID') {
      const res = await confirm({
        title: t('qual.void'),
        message: t('qual.prompt_void_reason'),
        requireReason: true,
        confirmText: t('qual.void'),
        confirmStyle: 'danger',
      });
      if (!res) return;
      extra.reason = res.reason;
    }
    const ok = await act(() => quality.transitionIncident(row.id, to, extra), 'qual.incident_updated');
    if (ok) { setIncidentDetail(null); refresh(); }
  }

  async function addIncidentAction(event) {
    event.preventDefault();
    if (!incidentActionForm.action_vi.trim()) { toast.error(t('qual.required')); return; }
    const ok = await act(() => quality.addIncidentAction(incidentDetail.id, {
      action_vi: incidentActionForm.action_vi.trim(),
      responsible: incidentActionForm.responsible.trim() || null,
      due_date: incidentActionForm.due_date || null,
    }), 'qual.action_added');
    if (ok) {
      setIncidentActionForm({ action_vi: '', responsible: '', due_date: '' });
      setIncidentDetail(await quality.getIncident(incidentDetail.id));
    }
  }

  async function toggleIncidentAction(action) {
    const next = action.status === 'DONE' ? 'OPEN' : 'DONE';
    const ok = await act(() => quality.updateIncidentAction(action.id, { status: next }), 'qual.action_updated');
    if (ok) setIncidentDetail(await quality.getIncident(incidentDetail.id));
  }

  const tabs = [
    { id: 'inspection', label: t('qual.tab_inspection') },
    { id: 'ncr', label: t('qual.tab_ncr') },
    { id: 'incident', label: t('qual.tab_incident') },
  ];
  const tabIds = tabs.map((item) => item.id);
  const onTabKeyDown = (event) => {
    const index = tabIds.indexOf(tab);
    let next = null;
    if (event.key === 'ArrowRight') next = tabIds[(index + 1) % tabIds.length];
    else if (event.key === 'ArrowLeft') next = tabIds[(index - 1 + tabIds.length) % tabIds.length];
    else if (event.key === 'Home') next = tabIds[0];
    else if (event.key === 'End') next = tabIds[tabIds.length - 1];
    if (!next) return;
    event.preventDefault();
    setTab(next);
    page.setPage(1);
    document.getElementById(`qual-tab-${next}`)?.focus();
  };
  const dq = summary?.data_quality || [];
  const dqText = (code) => (tr(`qual.dq.${code}`, code));

  return (
    <PageShell title={t('qual.title')} description={t('qual.page_desc')}>
      {error && <DataState kind="error" error={error} retry={refresh} />}
      {!error && !projectId && !loading && <DataState kind="empty" reason={t('qual.need_project')} />}

      {!error && projectId && summary && (
        <section className="card" data-testid="quality-summary">
          <div className="kpi-strip" data-testid="quality-kpi-strip">
            <div className="kpi-card">
              <div className="label">{t('qual.open_inspection')}</div>
              <div className="value" data-testid="qual-open-inspections">{(summary.inspections?.OPEN || 0) + (summary.inspections?.FAILED || 0)}</div>
            </div>
            <div className="kpi-card watch">
              <div className="label">{t('qual.open_ncr')}</div>
              <div className="value" data-testid="qual-open-ncr">{summary.open_ncr || 0}</div>
            </div>
            <div className="kpi-card critical">
              <div className="label">{t('qual.open_incident')}</div>
              <div className="value" data-testid="qual-open-incidents">{summary.open_incidents || 0}</div>
            </div>
            <div className="kpi-card">
              <div className="label">{t('qual.failed_inspection')}</div>
              <div className="value" data-testid="qual-failed-inspections">{summary.inspections?.FAILED || 0}</div>
            </div>
          </div>
          {dq.length > 0 && (
            <p className="meta" data-testid="quality-data-quality">
              {dq.map((row) => `${dqText(row.code)} (${row.count})`).join(' · ')}
            </p>
          )}
        </section>
      )}

      {!error && projectId && (
        <section>
          <div className="toolbar">
            <div role="tablist" aria-label={t('qual.title')} onKeyDown={onTabKeyDown}
              style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {tabs.map((item) => (
                <button key={item.id} id={`qual-tab-${item.id}`} role="tab" aria-selected={tab === item.id}
                  aria-controls="qual-panel" tabIndex={tab === item.id ? 0 : -1}
                  className={`btn ${tab === item.id ? 'btn-primary' : 'btn-secondary'}`}
                  data-testid={`qual-tab-${item.id}`} onClick={() => { setTab(item.id); page.setPage(1); }}>
                  {item.label}
                </button>
              ))}
            </div>
            <span style={{ flex: 1 }} />
            {canWrite && tab === 'inspection' && (
              <button className="btn btn-primary" data-testid="qual-new-inspection" onClick={() => { setInspectionForm(emptyInspection()); setInspectionOpen(true); }}>{t('qual.new_inspection')}</button>
            )}
            {canWrite && tab === 'ncr' && (
              <button className="btn btn-primary" data-testid="qual-new-ncr" onClick={() => { setNcrForm(emptyNcr()); setNcrOpen(true); loadInspectionOptions(); }}>{t('qual.new_ncr')}</button>
            )}
            {canWrite && tab === 'incident' && (
              <button className="btn btn-primary" data-testid="qual-new-incident" onClick={() => { setIncidentForm(emptyIncident()); setIncidentOpen(true); }}>{t('qual.new_incident')}</button>
            )}
          </div>

          <div role="tabpanel" id="qual-panel" aria-labelledby={`qual-tab-${tab}`}>
          {loading && <DataState kind="loading" />}

          {!loading && tab === 'inspection' && (inspections.length === 0 ? <DataState kind="empty" reason={t('qual.empty_inspection')} /> : (
            <div className="card table-scroll">
              <table className="table" data-testid="qual-inspection-table">
                <thead><tr>
                  <th scope="col">{t('qual.code')}</th><th scope="col">{t('qual.item')}</th><th scope="col">{t('qual.zone')}</th>
                  <th scope="col">{t('qual.inspector')}</th><th scope="col">{t('qual.date')}</th><th scope="col">{t('qual.status')}</th><th scope="col">{t('qual.actions')}</th>
                </tr></thead>
                <tbody>
                  {inspections.map((row) => {
                    const linkedNcr = ncrByInspection.get(row.id);
                    return (
                    <tr key={row.id} data-testid="qual-inspection-row" data-status={row.status}>
                      <td><strong>{row.code}</strong></td>
                      <td>{row.title_vi}</td>
                      <td>{row.zone_code || '—'}</td>
                      <td>{row.inspector || '—'}</td>
                      <td>{row.inspected_at ? formatApiDay(row.inspected_at) : '—'}</td>
                      <td><StatusBadge status={row.status} /></td>
                      <td><div className="toolbar">
                        <button className="btn btn-secondary" data-testid="qual-open-inspection" onClick={() => openInspection(row)}>{t('qual.checklist')}</button>
                        {linkedNcr && (
                          <button className="btn btn-secondary" data-testid="qual-inspection-ncr" title={linkedNcr.code} onClick={() => { setTab('ncr'); openNcr(linkedNcr); }}>
                            {t('qual.auto_ncr')}
                          </button>
                        )}
                        {canWrite && row.status === 'FAILED' && !linkedNcr && (
                          <button className="btn btn-secondary" data-testid="qual-create-ncr" onClick={() => {
                            setNcrForm({
                              ...emptyNcr(),
                              code: `NCR-${row.code}`,
                              title_vi: `NCR từ nghiệm thu ${row.code}: ${row.title_vi}`,
                              inspection_id: String(row.id),
                            });
                            setNcrOpen(true);
                            loadInspectionOptions();
                          }}>{t('qual.new_ncr')}</button>
                        )}
                        {canWrite && row.status !== 'PASSED' && (
                          <button className="btn btn-secondary" disabled={busy} data-testid="qual-pass" onClick={() => transitionInspection(row, 'PASSED')}>{t('qual.pass')}</button>
                        )}
                        {canWrite && row.status === 'OPEN' && (
                          <button className="btn btn-secondary" disabled={busy} data-testid="qual-fail" onClick={() => transitionInspection(row, 'FAILED')}>{t('qual.fail')}</button>
                        )}
                        {canWrite && row.status !== 'OPEN' && row.status !== 'FAILED' && (
                          <button className="btn btn-secondary" disabled={busy} onClick={() => transitionInspection(row, 'OPEN')}>{t('qual.reopen')}</button>
                        )}
                      </div></td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
              <TablePagination page={page.page} pageCount={page.pageCount} total={page.total} pageSize={page.pageSize}
                onPageChange={page.setPage} onPageSizeChange={page.changePageSize} unitKey="unit.item" />
            </div>
          ))}

          {!loading && tab === 'ncr' && (ncrs.length === 0 ? <DataState kind="empty" reason={t('qual.empty_ncr')} /> : (
            <div className="card table-scroll">
              <table className="table" data-testid="qual-ncr-table">
                <thead><tr>
                  <th scope="col">{t('qual.code')}</th><th scope="col">{t('qual.item')}</th><th scope="col">{t('qual.severity')}</th>
                  <th scope="col">{t('qual.due_date')}</th><th scope="col">{t('qual.actions_done')}</th><th scope="col">{t('qual.status')}</th><th scope="col">{t('qual.actions')}</th>
                </tr></thead>
                <tbody>
                  {ncrs.map((row) => (
                    <tr key={row.id} data-testid="qual-ncr-row">
                      <td><strong>{row.code}</strong></td>
                      <td>{row.title_vi}</td>
                      <td><span className={severityBadge(row.severity)}>{severityLabel(row.severity)}</span></td>
                      <td>{row.due_date ? formatApiDay(row.due_date) : '—'}</td>
                      <td>{Number(row.done_count || 0)}/{Number(row.action_count || 0)}</td>
                      <td><StatusBadge status={row.status} /></td>
                      <td><button className="btn btn-secondary" data-testid="qual-open-ncr" onClick={() => openNcr(row)}>{t('qual.detail')}</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <TablePagination page={page.page} pageCount={page.pageCount} total={page.total} pageSize={page.pageSize}
                onPageChange={page.setPage} onPageSizeChange={page.changePageSize} unitKey="unit.record" />
            </div>
          ))}

          {!loading && tab === 'incident' && (incidents.length === 0 ? <DataState kind="empty" reason={t('qual.empty_incident')} /> : (
            <div className="card table-scroll">
              <table className="table" data-testid="qual-incident-table">
                <thead><tr>
                  <th scope="col">{t('qual.code')}</th><th scope="col">{t('qual.item')}</th><th scope="col">{t('qual.type')}</th><th scope="col">{t('qual.severity')}</th>
                  <th scope="col">{t('qual.occurred_at')}</th><th scope="col">{t('qual.lost_days')}</th><th scope="col">{t('qual.status')}</th><th scope="col">{t('qual.actions')}</th>
                </tr></thead>
                <tbody>
                  {incidents.map((row) => (
                    <tr key={row.id} data-testid="qual-incident-row">
                      <td><strong>{row.code}</strong></td>
                      <td>{row.title_vi}</td>
                      <td>{typeLabel(row.incident_type)}</td>
                      <td><span className={severityBadge(row.severity)}>{severityLabel(row.severity)}</span></td>
                      <td>{row.occurred_at ? formatApiDay(row.occurred_at) : '—'}</td>
                      <td>{Number(row.lost_days || 0)}</td>
                      <td><StatusBadge status={row.status} /></td>
                      <td><button className="btn btn-secondary" data-testid="qual-open-incident" onClick={() => openIncident(row)}>{t('qual.detail')}</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <TablePagination page={page.page} pageCount={page.pageCount} total={page.total} pageSize={page.pageSize}
                onPageChange={page.setPage} onPageSizeChange={page.changePageSize} unitKey="unit.issue" />
            </div>
          ))}
          </div>
        </section>
      )}

      {inspectionOpen && (
        <Modal onClose={() => setInspectionOpen(false)} maxWidth={720}>
          <h2>{t('qual.new_inspection')}</h2>
          <form className="form-grid" onSubmit={submitInspection} data-testid="qual-inspection-form">
            <label><span>{t('qual.code')}</span><input className="input" value={inspectionForm.code} onChange={(e) => setInspectionForm({ ...inspectionForm, code: e.target.value })} required /></label>
            <label><span>{t('qual.item')}</span><input className="input" value={inspectionForm.title_vi} onChange={(e) => setInspectionForm({ ...inspectionForm, title_vi: e.target.value })} required /></label>
            <label><span>{t('qual.zone')}</span>
              <select className="input" value={inspectionForm.zone_id} onChange={(e) => setInspectionForm({ ...inspectionForm, zone_id: e.target.value })}>
                <option value="">--</option>
                {zones.map((zone) => <option key={zone.id} value={zone.id}>{zone.code}</option>)}
              </select>
            </label>
            <label><span>{t('qual.inspector')}</span><input className="input" value={inspectionForm.inspector} onChange={(e) => setInspectionForm({ ...inspectionForm, inspector: e.target.value })} /></label>
            <label><span>{t('qual.date')}</span><input className="input" type="date" value={inspectionForm.inspected_at} onChange={(e) => setInspectionForm({ ...inspectionForm, inspected_at: e.target.value })} /></label>
            <label><span>{t('qual.note')}</span><input className="input" value={inspectionForm.note} onChange={(e) => setInspectionForm({ ...inspectionForm, note: e.target.value })} /></label>
            <div className="toolbar" style={{ gridColumn: '1 / -1' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setInspectionOpen(false)}>{t('qual.cancel')}</button>
              <button className="btn btn-primary" disabled={busy} data-testid="qual-submit-inspection">{t('qual.save')}</button>
            </div>
          </form>
        </Modal>
      )}

      {inspectionDetail && (
        <Modal onClose={() => setInspectionDetail(null)} maxWidth={860}>
          <h2>{inspectionDetail.code} · {inspectionDetail.title_vi}</h2>
          <div className="kpi-row" style={{ marginBottom: 12 }}>
            <DetailRow label={t('qual.status')}><StatusBadge status={inspectionDetail.status} /></DetailRow>
            <DetailRow label={t('qual.zone')}>{inspectionDetail.zone_code}</DetailRow>
            <DetailRow label={t('qual.inspector')}>{inspectionDetail.inspector}</DetailRow>
            <DetailRow label={t('qual.date')}>{inspectionDetail.inspected_at ? formatApiDay(inspectionDetail.inspected_at) : null}</DetailRow>
          </div>
          <div className="data-table-body"><table className="table" data-testid="qual-checklist">
            <thead><tr><th scope="col">#</th><th scope="col">{t('qual.requirement')}</th><th scope="col">{t('qual.result')}</th><th scope="col">{t('qual.note')}</th><th scope="col" /></tr></thead>
            <tbody>
              {(inspectionDetail.items || []).map((item) => (
                <tr key={item.id} data-testid="qual-checklist-row">
                  <td>{item.seq}</td>
                  <td>{item.requirement_vi}</td>
                  <td>
                    {inspectionDetail.status === 'PASSED' ? resultLabel(item.result) : (
                      <select className="input" data-testid="qual-item-result" value={item.result}
                        disabled={busy || !canWrite} onChange={(e) => setItemResult(item, e.target.value)}>
                        {CHECK_RESULTS.map((result) => <option key={result} value={result}>{resultLabel(result)}</option>)}
                      </select>
                    )}
                  </td>
                  <td>{item.note || '—'}</td>
                  <td>{canWrite && inspectionDetail.status !== 'PASSED' && (
                    <button className="btn btn-secondary" disabled={busy} onClick={() => removeItem(item)}>{t('qual.delete')}</button>
                  )}</td>
                </tr>
              ))}
              {!(inspectionDetail.items || []).length && <tr><td colSpan={5} className="empty">{t('qual.empty_checklist')}</td></tr>}
            </tbody>
          </table></div>
          {canWrite && inspectionDetail.status !== 'PASSED' && (
            <form className="toolbar" style={{ marginTop: 12 }} onSubmit={addItem} data-testid="qual-item-form">
              <input className="input" style={{ flex: 1 }} placeholder={t('qual.requirement')} value={itemForm.requirement_vi}
                onChange={(e) => setItemForm({ ...itemForm, requirement_vi: e.target.value })} />
              <select className="input" value={itemForm.result} onChange={(e) => setItemForm({ ...itemForm, result: e.target.value })}>
                {CHECK_RESULTS.map((result) => <option key={result} value={result}>{resultLabel(result)}</option>)}
              </select>
              <input className="input" placeholder={t('qual.note')} value={itemForm.note} onChange={(e) => setItemForm({ ...itemForm, note: e.target.value })} />
              <button className="btn btn-primary" disabled={busy} data-testid="qual-add-item">{t('qual.add_item')}</button>
            </form>
          )}
        </Modal>
      )}

      {ncrOpen && (
        <Modal onClose={() => setNcrOpen(false)} maxWidth={720}>
          <h2>{t('qual.new_ncr')}</h2>
          <form className="form-grid" onSubmit={submitNcr} data-testid="qual-ncr-form">
            <label><span>{t('qual.code')}</span><input className="input" value={ncrForm.code} onChange={(e) => setNcrForm({ ...ncrForm, code: e.target.value })} required /></label>
            <label><span>{t('qual.item')}</span><input className="input" value={ncrForm.title_vi} onChange={(e) => setNcrForm({ ...ncrForm, title_vi: e.target.value })} required /></label>
            <label><span>{t('qual.severity')}</span>
              <select className="input" value={ncrForm.severity} onChange={(e) => setNcrForm({ ...ncrForm, severity: e.target.value })}>
                {SEVERITIES.map((severity) => <option key={severity} value={severity}>{severityLabel(severity)}</option>)}
              </select>
            </label>
            <label><span>{t('qual.inspection_link')}</span>
              <select className="input" data-testid="qual-inspection-select" value={ncrForm.inspection_id} onChange={(e) => setNcrForm({ ...ncrForm, inspection_id: e.target.value })}>
                <option value="">--</option>
                {inspectionChoices.map((row) => <option key={row.id} value={row.id}>{row.code} · {row.title_vi}</option>)}
              </select>
            </label>
            <label><span>{t('qual.due_date')}</span><input className="input" type="date" value={ncrForm.due_date} onChange={(e) => setNcrForm({ ...ncrForm, due_date: e.target.value })} /></label>
            <label><span>{t('qual.root_cause')}</span><input className="input" value={ncrForm.root_cause} onChange={(e) => setNcrForm({ ...ncrForm, root_cause: e.target.value })} /></label>
            <label style={{ gridColumn: '1 / -1' }}><span>{t('qual.description')}</span><textarea className="input" rows={3} value={ncrForm.description} onChange={(e) => setNcrForm({ ...ncrForm, description: e.target.value })} /></label>
            <div className="toolbar" style={{ gridColumn: '1 / -1' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setNcrOpen(false)}>{t('qual.cancel')}</button>
              <button className="btn btn-primary" disabled={busy} data-testid="qual-submit-ncr">{t('qual.save')}</button>
            </div>
          </form>
        </Modal>
      )}

      {ncrDetail && (
        <Modal onClose={() => setNcrDetail(null)} maxWidth={860}>
          <h2>{ncrDetail.code} · {ncrDetail.title_vi}</h2>
          <div className="kpi-row" style={{ marginBottom: 12 }}>
            <DetailRow label={t('qual.status')}><StatusBadge status={ncrDetail.status} /></DetailRow>
            <DetailRow label={t('qual.severity')}>{severityLabel(ncrDetail.severity)}</DetailRow>
            <DetailRow label={t('qual.inspection_link')}>{ncrDetail.inspection_code}</DetailRow>
            <DetailRow label={t('qual.due_date')}>{ncrDetail.due_date ? formatApiDay(ncrDetail.due_date) : null}</DetailRow>
            <DetailRow label={t('qual.root_cause')}>{ncrDetail.root_cause}</DetailRow>
          </div>
          {ncrDetail.description && <p className="meta">{ncrDetail.description}</p>}
          <ApprovalTrail approval={ncrDetail.approval} testId="ncr-approval-trail" />
          <h3>{t('qual.corrective_actions')}</h3>
          <div className="data-table-body"><table className="table" data-testid="qual-ncr-actions">
            <thead><tr><th scope="col">#</th><th scope="col">{t('qual.action')}</th><th scope="col">{t('qual.responsible')}</th><th scope="col">{t('qual.due_date')}</th><th scope="col">{t('qual.status')}</th><th scope="col" /></tr></thead>
            <tbody>
              {(ncrDetail.actions || []).map((action) => (
                <tr key={action.id} data-testid="qual-ncr-action-row">
                  <td>{action.seq}</td><td>{action.action_vi}</td><td>{action.responsible || '—'}</td>
                  <td>{action.due_date ? formatApiDay(action.due_date) : '—'}</td>
                  <td><StatusBadge status={action.status} /></td>
                  <td>{canWrite && !['CLOSED', 'VOID'].includes(ncrDetail.status) && (
                    <button className="btn btn-secondary" disabled={busy} data-testid="qual-toggle-action" onClick={() => toggleNcrAction(action)}>
                      {action.status === 'DONE' ? t('qual.reopen') : t('qual.mark_done')}
                    </button>
                  )}</td>
                </tr>
              ))}
              {!(ncrDetail.actions || []).length && <tr><td colSpan={6} className="empty">{t('qual.empty_actions')}</td></tr>}
            </tbody>
          </table></div>
          {canWrite && !['CLOSED', 'VOID'].includes(ncrDetail.status) && (
            <form className="toolbar" style={{ marginTop: 12 }} onSubmit={addNcrAction} data-testid="qual-ncr-action-form">
              <input className="input" style={{ flex: 1 }} placeholder={t('qual.action')} value={ncrActionForm.action_vi} onChange={(e) => setNcrActionForm({ ...ncrActionForm, action_vi: e.target.value })} />
              <input className="input" placeholder={t('qual.responsible')} value={ncrActionForm.responsible} onChange={(e) => setNcrActionForm({ ...ncrActionForm, responsible: e.target.value })} />
              <input className="input" type="date" value={ncrActionForm.due_date} onChange={(e) => setNcrActionForm({ ...ncrActionForm, due_date: e.target.value })} />
              <button className="btn btn-primary" disabled={busy} data-testid="qual-add-action">{t('qual.add_action')}</button>
            </form>
          )}
          {canWrite && (
            <div className="toolbar" style={{ marginTop: 12 }}>
              {ncrDetail.status === 'OPEN' && <button className="btn btn-primary" disabled={busy} onClick={() => ncrTransition(ncrDetail, 'ACTION')}>{t('qual.to_action')}</button>}
              {ncrDetail.status === 'ACTION' && <button className="btn btn-primary" disabled={busy} onClick={() => ncrTransition(ncrDetail, 'VERIFY')}>{t('qual.to_verify')}</button>}
              {ncrDetail.status === 'VERIFY' && (
                <>
                  <button className="btn btn-primary" disabled={busy} data-testid="qual-close-ncr" onClick={() => ncrTransition(ncrDetail, 'CLOSED')}>{t('qual.close')}</button>
                  <button className="btn btn-secondary" disabled={busy} onClick={() => ncrTransition(ncrDetail, 'ACTION')}>{t('qual.back_to_action')}</button>
                </>
              )}
              {!['CLOSED', 'VOID'].includes(ncrDetail.status) && <button className="btn btn-secondary" disabled={busy} onClick={() => ncrTransition(ncrDetail, 'VOID')}>{t('qual.void')}</button>}
            </div>
          )}
        </Modal>
      )}

      {incidentOpen && (
        <Modal onClose={() => setIncidentOpen(false)} maxWidth={760}>
          <h2>{t('qual.new_incident')}</h2>
          <form className="form-grid" onSubmit={submitIncident} data-testid="qual-incident-form">
            <label><span>{t('qual.code')}</span><input className="input" value={incidentForm.code} onChange={(e) => setIncidentForm({ ...incidentForm, code: e.target.value })} required /></label>
            <label><span>{t('qual.item')}</span><input className="input" value={incidentForm.title_vi} onChange={(e) => setIncidentForm({ ...incidentForm, title_vi: e.target.value })} required /></label>
            <label><span>{t('qual.type')}</span>
              <select className="input" value={incidentForm.incident_type} onChange={(e) => setIncidentForm({ ...incidentForm, incident_type: e.target.value })}>
                {INCIDENT_TYPES.map((type) => <option key={type} value={type}>{typeLabel(type)}</option>)}
              </select>
            </label>
            <label><span>{t('qual.severity')}</span>
              <select className="input" value={incidentForm.severity} onChange={(e) => setIncidentForm({ ...incidentForm, severity: e.target.value })}>
                {INCIDENT_SEVERITIES.map((severity) => <option key={severity} value={severity}>{severityLabel(severity)}</option>)}
              </select>
            </label>
            <label><span>{t('qual.occurred_at')}</span><input className="input" type="datetime-local" value={incidentForm.occurred_at} onChange={(e) => setIncidentForm({ ...incidentForm, occurred_at: e.target.value })} /></label>
            <label><span>{t('qual.lost_days')}</span><input className="input" type="number" min="0" step="1" value={incidentForm.lost_days} onChange={(e) => setIncidentForm({ ...incidentForm, lost_days: e.target.value })} /></label>
            <label><span>{t('qual.location')}</span><input className="input" value={incidentForm.location} onChange={(e) => setIncidentForm({ ...incidentForm, location: e.target.value })} /></label>
            <label><span>{t('qual.immediate_action')}</span><input className="input" value={incidentForm.immediate_action} onChange={(e) => setIncidentForm({ ...incidentForm, immediate_action: e.target.value })} /></label>
            <label style={{ gridColumn: '1 / -1' }}><span>{t('qual.description')}</span><textarea className="input" rows={3} value={incidentForm.description} onChange={(e) => setIncidentForm({ ...incidentForm, description: e.target.value })} /></label>
            <div className="toolbar" style={{ gridColumn: '1 / -1' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setIncidentOpen(false)}>{t('qual.cancel')}</button>
              <button className="btn btn-primary" disabled={busy} data-testid="qual-submit-incident">{t('qual.save')}</button>
            </div>
          </form>
        </Modal>
      )}

      {incidentDetail && (
        <Modal onClose={() => setIncidentDetail(null)} maxWidth={860}>
          <h2>{incidentDetail.code} · {incidentDetail.title_vi}</h2>
          <div className="kpi-row" style={{ marginBottom: 12 }}>
            <DetailRow label={t('qual.status')}><StatusBadge status={incidentDetail.status} /></DetailRow>
            <DetailRow label={t('qual.type')}>{typeLabel(incidentDetail.incident_type)}</DetailRow>
            <DetailRow label={t('qual.severity')}>{severityLabel(incidentDetail.severity)}</DetailRow>
            <DetailRow label={t('qual.occurred_at')}>{incidentDetail.occurred_at ? formatApiDay(incidentDetail.occurred_at) : null}</DetailRow>
            <DetailRow label={t('qual.lost_days')}>{Number(incidentDetail.lost_days || 0)}</DetailRow>
            <DetailRow label={t('qual.location')}>{incidentDetail.location}</DetailRow>
            <DetailRow label={t('qual.root_cause')}>{incidentDetail.root_cause}</DetailRow>
          </div>
          {incidentDetail.description && <p className="meta">{incidentDetail.description}</p>}
          <ApprovalTrail approval={incidentDetail.approval} testId="incident-approval-trail" />
          <h3>{t('qual.corrective_actions')}</h3>
          <div className="data-table-body"><table className="table" data-testid="qual-incident-actions">
            <thead><tr><th scope="col">#</th><th scope="col">{t('qual.action')}</th><th scope="col">{t('qual.responsible')}</th><th scope="col">{t('qual.due_date')}</th><th scope="col">{t('qual.status')}</th><th scope="col" /></tr></thead>
            <tbody>
              {(incidentDetail.actions || []).map((action) => (
                <tr key={action.id} data-testid="qual-incident-action-row">
                  <td>{action.seq}</td><td>{action.action_vi}</td><td>{action.responsible || '—'}</td>
                  <td>{action.due_date ? formatApiDay(action.due_date) : '—'}</td>
                  <td><StatusBadge status={action.status} /></td>
                  <td>{canWrite && !['CLOSED', 'VOID'].includes(incidentDetail.status) && (
                    <button className="btn btn-secondary" disabled={busy} data-testid="qual-toggle-action" onClick={() => toggleIncidentAction(action)}>
                      {action.status === 'DONE' ? t('qual.reopen') : t('qual.mark_done')}
                    </button>
                  )}</td>
                </tr>
              ))}
              {!(incidentDetail.actions || []).length && <tr><td colSpan={6} className="empty">{t('qual.empty_actions')}</td></tr>}
            </tbody>
          </table></div>
          {canWrite && !['CLOSED', 'VOID'].includes(incidentDetail.status) && (
            <form className="toolbar" style={{ marginTop: 12 }} onSubmit={addIncidentAction} data-testid="qual-incident-action-form">
              <input className="input" style={{ flex: 1 }} placeholder={t('qual.action')} value={incidentActionForm.action_vi} onChange={(e) => setIncidentActionForm({ ...incidentActionForm, action_vi: e.target.value })} />
              <input className="input" placeholder={t('qual.responsible')} value={incidentActionForm.responsible} onChange={(e) => setIncidentActionForm({ ...incidentActionForm, responsible: e.target.value })} />
              <input className="input" type="date" value={incidentActionForm.due_date} onChange={(e) => setIncidentActionForm({ ...incidentActionForm, due_date: e.target.value })} />
              <button className="btn btn-primary" disabled={busy} data-testid="qual-add-action">{t('qual.add_action')}</button>
            </form>
          )}
          {canWrite && (
            <div className="toolbar" style={{ marginTop: 12 }}>
              {incidentDetail.status === 'REPORTED' && <button className="btn btn-primary" disabled={busy} onClick={() => incidentTransition(incidentDetail, 'INVESTIGATING')}>{t('qual.to_investigating')}</button>}
              {incidentDetail.status === 'INVESTIGATING' && <button className="btn btn-primary" disabled={busy} onClick={() => incidentTransition(incidentDetail, 'ACTION')}>{t('qual.to_action')}</button>}
              {incidentDetail.status === 'ACTION' && (
                <>
                  <button className="btn btn-primary" disabled={busy} data-testid="qual-close-incident" onClick={() => incidentTransition(incidentDetail, 'CLOSED')}>{t('qual.close')}</button>
                  <button className="btn btn-secondary" disabled={busy} onClick={() => incidentTransition(incidentDetail, 'INVESTIGATING')}>{t('qual.back_to_investigating')}</button>
                </>
              )}
              {!['CLOSED', 'VOID'].includes(incidentDetail.status) && <button className="btn btn-secondary" disabled={busy} onClick={() => incidentTransition(incidentDetail, 'VOID')}>{t('qual.void')}</button>}
            </div>
          )}
        </Modal>
      )}
    </PageShell>
  );
}
