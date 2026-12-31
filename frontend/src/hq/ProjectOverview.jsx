import { useState, useEffect, useCallback, useRef } from 'react';
import LoadFailure from '../components/LoadFailure.jsx';
import { useConfirm } from '../components/confirm-context.js';
// UI-004: Project Overview
import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { isComplete } from '../utils/progress.js';
import { useParams, useNavigate, Link } from 'react-router-dom';import { authorizedFetch, projects, construction, constructionProgress, submittals, exportApi, getToken, getUser, masterData } from '../api/index.js';
import { toast } from '../components/toast.js';
import { ICON } from '../icons.jsx';
import { t, th, useLang, getLang } from '../i18n/index.js';
import { formatApiCurrency, formatApiDate, formatApiNumber, todayLocal } from '../utils/datetime.js';

export default function ProjectOverview() {
  useLang(); // re-render table headers on VI/EN toggle
  const { id } = useParams();
  const nav = useNavigate();
  const me = getUser() || {};
  const canEdit = me.role === 'admin' || me.is_ceo;
  // Đóng kỳ EVM: backend gate requireRole(admin, ceo, pm, pmo) — soi role
  // thẳng như các trang khác (trang này chưa dùng usePermissions snapshot).
  const canCloseEvm = me.is_ceo || ['admin', 'pm', 'pmo'].includes(me.role);
  const confirm = useConfirm();
  const [evmAsOf, setEvmAsOf] = useState(() => todayLocal());
  const [evm, setEvm] = useState(null);
  const [evmLoading, setEvmLoading] = useState(false);
  const [evmError, setEvmError] = useState('');
  const [evmClosing, setEvmClosing] = useState(false);

  const fetchEvm = useCallback((asOf = todayLocal()) => projects.evm(id, asOf), [id]);
  // Tự tải lần đầu như các panel khác; setState chỉ trong callback async
  // (không đồng bộ trong effect) để giữ lint xanh.
  useEffect(() => {
    let live = true;
    fetchEvm()
      .then((data) => { if (live) setEvm(data); })
      .catch((e) => { if (live) setEvmError(t('evm.err_load') + e.message); });
    return () => { live = false; };
  }, [fetchEvm]);
  const evmReqSeq = useRef(0);
  async function loadEvm(asOf = todayLocal()) {
    const seq = ++evmReqSeq.current;
    setEvmLoading(true);
    setEvmError('');
    try {
      const data = await fetchEvm(asOf);
      if (seq !== evmReqSeq.current) return; // lượt cũ về sau: bỏ qua, không ghi-trước-ghi-sau
      setEvm(data);
    } catch (e) {
      if (seq !== evmReqSeq.current) return;
      setEvm(null);
      setEvmError(t('evm.err_load') + e.message);
    } finally {
      if (seq === evmReqSeq.current) setEvmLoading(false);
    }
  }

  async function closeEvmPeriod() {
    evmReqSeq.current += 1;
    setEvmLoading(false); // lượt load đang bay bị huỷ bởi bump: tắt loading luôn, không kẹt
    const ok = confirm ? await confirm({
      title: t('evm.close_title'),
      message: t('evm.close_message', { date: evmAsOf }),
      confirmText: t('evm.close_period'),
    }) : false;
    if (!ok) return;
    setEvmClosing(true);
    setEvmError('');
    try {
      setEvm(await projects.closeEvm(id, { as_of: evmAsOf }));
      toast.success(t('evm.close_success') + ` ${evmAsOf}`);
    } catch (e) {
      setEvm(null);
      setEvmError(t('evm.err_close') + e.message);
    } finally {
      setEvmClosing(false);
    }
  }

  const resource = useAsyncResource(`${id}:${canEdit}`, async () => {
    const [list, legacyRows, submittalPage, departments, dq] = await Promise.all([projects.listAll(), construction.schedule(id, { limit: 5000 }), submittals.list(id, { limit: 500 }),
      canEdit ? masterData.departments() : [],
      // Khối "việc cần xử lý" là phụ: lỗi quyền/route không được làm hỏng
      // toàn bộ trang tổng quan dự án.
      projects.dataQuality(id, { limit: 3 }).catch(() => null)]);
      const current = list.find(x => x.id === Number(id));
      if (!current) throw new Error('Not found');
      let rows = Array.isArray(legacyRows) ? legacyRows : [];
      if (rows.length === 0) {
        const actPage = await constructionProgress.listActivities(id, { limit: 2000 }).catch(() => ({ rows: [] }));
        const actRows = Array.isArray(actPage) ? actPage : (actPage?.rows || []);
        rows = actRows.map((a) => ({
          id: a.id,
          zone_code: a.zone_code || '—',
          name_vi: a.name_vi || a.code,
          name_en: a.name_en || a.name_vi || a.code,
          plan_start_date: a.planned_start,
          plan_end_date: a.planned_end,
          status: a.status,
          progress_pct: a.status === 'DONE' ? 1 : (a.status === 'IN_PROGRESS' ? 0.5 : 0),
          _v2: true,
        }));
      }
      return { project: current, schedule: rows, shopData: submittalPage?.rows || [], shopTotal: submittalPage?.total ?? (submittalPage?.rows || []).length, departments, dq };
  });
  const { project = null, schedule = [], shopData = [], shopTotal = null, departments = [], dq = null } = resource.data || {};
  const loading = resource.loading, loadError = resource.error?.message || '';
  const setRetry = resource.reload;
  const setProject = (project) => resource.setData(current => ({ ...current, project }));

  async function setDept(departmentId) {
    try {
      const updated = await projects.update(id, { department_id: departmentId ? Number(departmentId) : null });
      setProject(updated);
      toast.success(t('ov.toast_dept_set'));
    } catch (e) { toast.error(t('ov.err_load') + e.message); }
  }

  function openSchedule() {
    nav(`/hq/progress?project=${id}`);
  }
  // T25: mọi báo cáo/export của dự án gom ở panel gộp (transfer từ ControlCenter
  // trước khi bỏ bên kia). Cùng API/output/quyền, chỉ đổi chỗ hiển thị.
  async function downloadBlob(url, filename, okMsg) {
    const r = await authorizedFetch(url, { headers: { Authorization: `Bearer ${getToken()}` }});
    if (!r.ok) throw new Error(String(r.status));
    const blob = await r.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    toast.success(okMsg);
  }
  async function doProjectReport() {
    try {
      await downloadBlob(exportApi.projectReport(id), `bao-cao-${project?.code || id}.xlsx`, t('cc.report_loaded'));
    } catch (e) {
      toast.error(t('cc.err_export') + e.message);
    }
  }
  async function doPrintReport() {
    const popup = window.open('about:blank', '_blank');
    // Nội dung cửa sổ in ghi bằng `document.write` nên không đi qua React — dịch
    // thủ công ở đây, và `t()` lấy theo ngôn ngữ đang chọn.
    if (popup) popup.document.write(`<p style="font:14px sans-serif;padding:24px">${t('cc.preparing_report')}</p>`);
    try {
      const r = await authorizedFetch(exportApi.projectPrintReport(id, getLang(), true), {
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      if (!r.ok) {
        const body = await r.json().catch(() => ({}));
        throw new Error(body.error || `HTTP ${r.status}`);
      }
      const url = URL.createObjectURL(await r.blob());
      if (popup) {
        popup.location.href = url;
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } else {
        const a = document.createElement('a');
        a.href = url;
        a.download = `bao-cao-${id}.html`;
        a.click();
        URL.revokeObjectURL(url);
        toast.error(t('cc.print_fallback'));
      }
    } catch (e) {
      try { if (popup) popup.close(); } catch {}
      toast.error(t('cc.print_blocked') + e.message);
    }
  }
  async function doExport() {
    try {
      const url = exportApi.constructionSchedule(id);
      const r = await authorizedFetch(url, { headers: { Authorization: `Bearer ${getToken()}` }});
      if (!r.ok) throw new Error(t('ov.err_export_failed') + r.status);
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `construction-schedule-${project?.code || id}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      toast.success(t('ov.toast_downloaded') + a.download);
    } catch (e) {
      toast.error(t('ov.err_export') + e.message);
    }
  }

  if (loadError) return <LoadFailure title={t('nav.projects')} error={loadError} retry={() => setRetry(n => n + 1)} />;
  if (loading) return <div className="operation-state" role="status">{t('opsui.loading')}</div>;
  if (!project) return <div className="empty">{t('g.loading')}</div>;

  const byZone = {};
  // T28/MET01: cùng predicate overdue với attention/SQL và ProgressDetail —
  // date-only (không new Date), DONE không quá hạn. Không sửa utils dùng chung.
  const isOverdueDay = (s) => {
    if (isComplete(s)) return false;
    if (String(s.status || '').toUpperCase() === 'DONE') return false;
    const plan = String(s.plan_end_date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(plan)) return false;
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    return plan < today;
  };
  schedule.forEach(s => {
    if (!byZone[s.zone_code]) byZone[s.zone_code] = { total: 0, done: 0, inProgress: 0, overdue: 0, items: [] };
    byZone[s.zone_code].total++;
    if (isComplete(s)) byZone[s.zone_code].done++;
    else byZone[s.zone_code].inProgress++;
    if (isOverdueDay(s)) byZone[s.zone_code].overdue++;
    byZone[s.zone_code].items.push(s);
  });

  const totalDone = Object.values(byZone).reduce((s, z) => s + z.done, 0);
  const totalItems = schedule.length;
  const totalOverdue = Object.values(byZone).reduce((s, z) => s + z.overdue, 0);

  // EVM: tiền tệ qua formatApiCurrency, chỉ số qua formatApiNumber; null = "—"
  // kèm lý do unavailable_reason từ backend, không đoán số thay.
  const evmMoney = (v) => v == null ? '—' : formatApiCurrency(v);
  const evmNum = (v) => v == null ? '—' : formatApiNumber(v, { maximumFractionDigits: 2, minimumFractionDigits: 2 });
  const evmPct = (v) => v == null ? '—' : `${formatApiNumber(v, { maximumFractionDigits: 1 })}%`;
  const evmReasonText = (code) => {
    switch (code) {
      case 'NO_BOQ_ITEMS': return t('evm.reason_no_boq');
      case 'VALUE_BASIS_REQUIRED': return t('evm.reason_value_basis');
      case 'PV_WINDOW_MISSING': return t('evm.reason_pv_window');
      case 'CPI_UNAVAILABLE_NO_AC': return t('evm.reason_cpi_no_ac');
      case 'INVALID_AS_OF': return t('evm.reason_invalid_as_of');
      default: return code;
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>{project.code}</h1>
          <div className="meta">{project.name_vi} · {project.name_en} · {t('po.package')}: {project.package || '—'}</div>
          <div className="meta" style={{ marginTop: 4 }}>
            {t('po.department')}:{' '}
            {canEdit ? (
              <select value={project.department_id || ''} onChange={e => setDept(e.target.value)} style={{ fontSize: 12 }}>
                <option value="">{t('ov.unassigned')}</option>
                {departments.map(d => <option key={d.id} value={d.id}>{d.code} · {d.name_vi}</option>)}
              </select>
            ) : project.department_id ? (
              // Cùng dạng với ô chọn: mã · tên, không in id thô.
              [project.department_code, project.department_name_vi].filter(Boolean).join(' · ') || '—'
            ) : '—'}
          </div>
        </div>
        <div className="page-header-right">
          <button className="btn btn-secondary" onClick={openSchedule}><ICON.calendar size={13} />{t('g.schedule')}</button>
          {canEdit && project.status === 'CLOSED' && (
            <button className="btn btn-primary" data-testid="project-reopen"
              onClick={async () => {
                try {
                  await projects.revokeCloseProject(id, {});
                  toast.success(t('po.reopened'));
                  setRetry();
                } catch (e) { toast.error(e.message); }
              }}>{t('po.reopen_project')}</button>
          )}
          {canEdit && project.status !== 'CLOSED' && (
            <button className="btn btn-secondary" data-testid="project-close"
              onClick={async () => {
                const okClose = confirm ? await confirm({
                  title: t('po.close_project'),
                  message: t('po.close_project_msg'),
                  confirmText: t('po.close_project'),
                }) : false;
                if (!okClose) return;
                try {
                  await projects.closeProject(id, {});
                  toast.success(t('po.closed'));
                  setRetry();
                } catch (e) {
                  if (e.code === 'OPEN_OBLIGATIONS') {
                    const forceOk = confirm ? await confirm({
                      title: t('po.close_project'),
                      message: `${e.message}`,
                      confirmText: t('po.close_force'),
                    }) : false;
                    if (!forceOk) return;
                    try {
                      await projects.closeProject(id, { force: true, reason: t('po.close_force_reason') });
                      toast.success(t('po.closed'));
                      setRetry();
                    } catch (e2) { toast.error(e2.message); }
                  } else toast.error(e.message);
                }
              }}>{t('po.close_project')}</button>
          )}
        </div>
      </div>

      <div className="stat-strip">
        <div className="stat"><div className="label">{t('po.total_items')}</div><div className="value">{totalItems}</div></div>
        <div className="stat"><div className="label">{t('g.completed')}</div><div className="value" style={{ color: 'var(--c-on-track)' }}>{totalDone}</div></div>
        <div className="stat"><div className="label">{t('po.in_progress')}</div><div className="value" style={{ color: 'var(--c-watch)' }}>{totalItems - totalDone}</div></div>
        <div className="stat"><div className="label">{t('g.overdue')}</div><div className="value" style={{ color: 'var(--c-behind)' }}>{totalOverdue}</div></div>
        <div className="stat"><div className="label">{t('po.shop_drawings')}</div><div className="value">{shopTotal ?? shopData.length}</div></div>
        {/* API submittals v2 đánh dấu duyệt bằng `approved_at` (timestamp),
            không còn `approval_date` của bảng legacy — đếm theo trường cũ
            luôn ra 0 dù đã duyệt. */}
        <div className="stat"><div className="label">{t('g.approved')}</div><div className="value" style={{ color: 'var(--c-on-track)' }}>{shopData.filter(s => s.approved_at).length}</div></div>
        <div className="stat"><div className="label">{t('g.zones')}</div><div className="value">{Object.keys(byZone).length}</div></div>
      </div>

      <div className="section" data-testid="evm-panel">
        <div className="section-title">
          <span>{t('evm.title')}</span>
          {evm?.period_closed && <span className="badge workflow-APPROVED" data-testid="evm-closed-badge">{t('evm.closed')}</span>}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
          <label>{t('evm.as_of')}{' '}
            <input type="date" data-testid="evm-as-of" value={evmAsOf} max={todayLocal()}
              onChange={e => { evmReqSeq.current += 1; setEvmLoading(false); setEvmAsOf(e.target.value); setEvm(null); setEvmError(''); }} />
          </label>
          <button className="btn btn-secondary btn-sm" data-testid="evm-load" disabled={evmLoading || evmClosing || !evmAsOf} onClick={() => loadEvm(evmAsOf)}>{t('evm.load')}</button>
          {canCloseEvm && !evm?.period_closed && (
            <button className="btn btn-secondary btn-sm" data-testid="evm-close" disabled={evmClosing || evmLoading || !evmAsOf || evmAsOf > todayLocal()} title={evmAsOf && evmAsOf > todayLocal() ? t('evm.reason_future') : undefined} onClick={closeEvmPeriod}>{t('evm.close_period')}</button>
          )}
          {evmLoading && <span className="meta" role="status">{t('g.loading')}</span>}
        </div>
        {evmError && <p className="meta" data-testid="evm-error" style={{ color: 'var(--c-behind)' }}>{evmError}</p>}
        <div className="stat-strip">
          <div className="stat"><div className="label">{t('evm.pv')}</div><div className="value" data-testid="evm-pv">{evmMoney(evm?.pv)}</div></div>
          <div className="stat"><div className="label">{t('evm.ev')}</div><div className="value" data-testid="evm-ev">{evmMoney(evm?.ev)}</div></div>
          <div className="stat"><div className="label">{t('evm.ac')}</div><div className="value" data-testid="evm-ac">{evmMoney(evm?.ac)}</div></div>
          <div className="stat"><div className="label">{t('evm.cpi')}</div><div className="value" data-testid="evm-cpi">{evmNum(evm?.cpi)}</div></div>
          <div className="stat"><div className="label">{t('evm.spi')}</div><div className="value" data-testid="evm-spi">{evmNum(evm?.spi)}</div></div>
          <div className="stat"><div className="label">{t('evm.pct_complete')}</div><div className="value" data-testid="evm-pct">{evmPct(evm?.pct_complete)}</div></div>
        </div>
        <p className="meta" style={{ marginTop: 8 }}>
          {t('evm.bac')}: {evmMoney(evm?.bac)} · {t('evm.cv')}: {evmMoney(evm?.cv)} · {t('evm.sv')}: {evmMoney(evm?.sv)} · {t('evm.eac')}: {evmMoney(evm?.eac)} · {t('evm.etc')}: {evmMoney(evm?.etc)}
        </p>
        {evm && <div className="meta" data-testid="evm-basis" style={{ marginTop: 4 }}>
          <div>{evm.ac_basis === 'paid_amount_cash' ? t('evm.ac_basis_paid') : `${t('evm.ac')}: ${evm.ac_basis}`}</div>
          <div>{evm.pv_basis === 'activity_plan_linear_calendar' ? t('evm.pv_basis_linear') : `${t('evm.pv')}: ${evm.pv_basis}`}</div>
          <div>{evm.weight_basis === 'VALUE' ? t('evm.weight_basis_value') : `${t('evm.weight_basis')}: ${evm.weight_basis}`}</div>
        </div>}
        {evm?.unavailable_reason && (
          <p className="meta" data-testid="evm-unavailable" style={{ marginTop: 4, color: 'var(--c-behind)' }}>
            {String(evm.unavailable_reason).split(',').map(evmReasonText).join(' · ')}
          </p>
        )}
      </div>

      {dq?.actions && <div className="section" data-testid="data-quality-panel">
        <div className="section-title">
          <span>{t('dq.title')} · {t('dq.total')}: {dq.actions.total}</span>
        </div>
        {dq.actions.total === 0
          ? <p className="meta" data-testid="dq-empty">{t('dq.empty')}</p>
          : <div style={{ display: 'grid', gap: 12 }}>
            {dq.actions.groups.map((group) => <div key={group.key} data-testid="dq-group" data-key={group.key}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Link to={group.href}><strong>{t(`dq.group.${group.key}`)}</strong></Link>
                <span className={`badge sev-${group.severity}`}>{group.count}</span>
              </div>
              <ul style={{ margin: '4px 0 0 18px' }}>
                {group.items.map((item) => <li key={`${group.key}-${item.id}`} data-testid="dq-item">
                  <Link to={item.href}><code>{item.code}</code> {item.label}</Link>
                  {item.due_date && <span className="meta"> · {formatApiDate(item.due_date)}</span>}
                </li>)}
              </ul>
              {group.count > group.items.length
                && <p className="meta" style={{ marginLeft: 18 }}>{t('dq.more', { n: group.count - group.items.length })}</p>}
            </div>)}
          </div>}
      </div>}

      <div className="section">
        <div className="section-title">
          <span>{t('g.zones')} ({Object.keys(byZone).length})</span>
          <button className="btn btn-secondary btn-sm" onClick={() => nav(`/hq/progress?project=${id}`)}>{t('ov.btn_open_detail')}<ICON.arrow size={11} />
          </button>
        </div>
        <div className="data-table">
          <div className="data-table-body">
            <table>
              <thead>
                <tr>
                  <th scope="col">{th("Khu vực")}</th>
                  <th scope="col" className="num">{th("Hạng mục")}</th>
                  <th scope="col" className="num">{th("Xong")}</th>
                  <th scope="col" className="num">{th("Đang thực hiện")}</th>
                  <th scope="col" className="num">{th("Quá hạn")}</th>
                  <th scope="col">{th("Tiến độ")}</th>
                  <th scope="col">{th("Sức khỏe")}</th>
                </tr>
              </thead>
              <tbody>
                {Object.keys(byZone).length === 0 && (
                  <tr><td colSpan={7} className="muted" data-testid="zones-empty">{t('ov.no_zones')}</td></tr>
                )}
                {Object.entries(byZone).map(([zone, info]) => {
                  const pct = info.total > 0 ? Math.round(info.done / info.total * 100) : 0;
                  const health = info.overdue > 0 ? 'CRITICAL' : (pct >= 90 ? 'ON_TRACK' : pct >= 70 ? 'WATCH' : pct >= 50 ? 'BEHIND' : 'CRITICAL');
                  const healthKey = { ON_TRACK: 'data.status.ON_TRACK', WATCH: 'dashboard.state.watch', BEHIND: 'data.status.DELAYED', CRITICAL: 'g.critical' }[health] || 'g.critical';
                  const rowCls = info.overdue > 0 ? 'critical' : (pct < 50 ? 'exception' : '');
                  return (
                    <tr
                      key={zone}
                      className={rowCls}
                      tabIndex={0}
                      role="link"
                      onClick={() => nav(`/hq/progress?project=${id}&zone=${zone}`)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          nav(`/hq/progress?project=${id}&zone=${zone}`);
                        }
                      }}
                      style={{ cursor: 'pointer' }}
                    >
                      <td><code>{zone}</code></td>
                      <td className="num">{info.total}</td>
                      <td className="num">{info.done}</td>
                      <td className="num">{info.inProgress}</td>
                      <td className="num">{info.overdue}</td>
                      <td>
                        <div className="cell-bar">
                          <div className="bar"><div className="fill" style={{ width: `${pct}%`, background: health === 'CRITICAL' ? 'var(--c-behind)' : health === 'BEHIND' ? 'var(--c-watch)' : 'var(--c-on-track)' }} /></div>
                          <span>{pct}%</span>
                        </div>
                      </td>
                      <td><span className={`badge health-${health}`}>{t(healthKey)}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* T25: Báo cáo dự án — panel gộp (transfer từ ControlCenter). Cùng API,
          output, quyền; schedule export giữ nguyên cờ ENABLED. */}
      <details className="section" data-testid="project-reports">
        <summary>{t('demo.legacy_reports')}</summary>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
          <button className="btn" data-testid="project-report-xlsx" onClick={doProjectReport}><ICON.download size={13} />{t('cc.btn_export')}</button>
          <button className="btn btn-secondary" data-testid="project-report-print" onClick={doPrintReport}>In / PDF</button>
          {exportApi.ENABLED && <button className="btn btn-secondary" data-testid="project-schedule-xlsx" onClick={doExport}><ICON.download size={13} />{t('g.export')}</button>}
        </div>
      </details>
    </div>
  );
}
