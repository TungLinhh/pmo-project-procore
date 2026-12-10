import LoadFailure from '../components/LoadFailure.jsx';
// UI-004: Project Overview
import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { isComplete } from '../utils/progress.js';
import { useParams, useNavigate, Link } from 'react-router-dom';import { authorizedFetch, projects, construction, submittals, exportApi, getToken, getUser, masterData } from '../api/index.js';
import { toast } from '../components/toast.js';
import { ICON } from '../icons.jsx';
import { t, th, useLang, getLang } from '../i18n/index.js';
import { formatApiDate } from '../utils/datetime.js';

export default function ProjectOverview() {
  useLang(); // re-render table headers on VI/EN toggle
  const { id } = useParams();
  const nav = useNavigate();
  const me = getUser() || {};
  const canEdit = me.role === 'admin' || me.is_ceo;

  const resource = useAsyncResource(`${id}:${canEdit}`, async () => {
    const [list, rows, submittalPage, departments, dq] = await Promise.all([projects.list(), construction.schedule(id, { limit: 5000 }), submittals.list(id, { limit: 500 }),
      canEdit ? masterData.departments() : [],
      // Khối "việc cần xử lý" là phụ: lỗi quyền/route không được làm hỏng
      // toàn bộ trang tổng quan dự án.
      projects.dataQuality(id, { limit: 3 }).catch(() => null)]);
      const current = list.find(x => x.id === Number(id));
      if (!current) throw new Error('Not found');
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

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>{project.code}</h1>
          <div className="meta">{project.name_vi} · {project.name_en} · Package: {project.package || '—'}</div>
          <div className="meta" style={{ marginTop: 4 }}>
            Bộ phận:{' '}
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
                  <th>{th("Khu vực")}</th>
                  <th className="num">{th("Hạng mục")}</th>
                  <th className="num">{th("Xong")}</th>
                  <th className="num">{th("Đang thực hiện")}</th>
                  <th className="num">{th("Quá hạn")}</th>
                  <th>{th("Tiến độ")}</th>
                  <th>{th("Sức khỏe")}</th>
                </tr>
              </thead>
              <tbody>
                {Object.keys(byZone).length === 0 && (
                  <tr><td colSpan={7} className="muted" data-testid="zones-empty">{t('ov.no_zones')}</td></tr>
                )}
                {Object.entries(byZone).map(([zone, info]) => {
                  const pct = info.total > 0 ? Math.round(info.done / info.total * 100) : 0;
                  const health = info.overdue > 0 ? 'CRITICAL' : (pct >= 90 ? 'ON_TRACK' : pct >= 70 ? 'WATCH' : pct >= 50 ? 'BEHIND' : 'CRITICAL');
                  const rowCls = info.overdue > 0 ? 'critical' : (pct < 50 ? 'exception' : '');
                  return (
                    <tr key={zone} className={rowCls} onClick={() => nav(`/hq/progress?project=${id}&zone=${zone}`)} style={{ cursor: 'pointer' }}>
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
                      <td><span className={`badge health-${health}`}>{health.replace('_', ' ')}</span></td>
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
