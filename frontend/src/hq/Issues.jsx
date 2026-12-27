import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { usePermission } from '../hooks/usePermission.js';
import { useEffect, useRef, useState } from 'react';
import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { Link, useSearchParams } from 'react-router-dom';
import { projects, issues as issuesApi, request, defaultProjectId } from '../api/index.js';
import { ICON } from '../icons.jsx';
import { toast } from '../components/toast.js';
import Modal from '../components/Modal.jsx';
import { t, useLang } from '../i18n/index.js';
import { useServerPage } from '../hooks/usePagination.js';
import TablePagination from '../components/TablePagination.jsx';
import PageShell from '../components/PageShell.jsx';
import DataState from '../components/PageState.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import EntitySafeText from '../components/EntitySafeText.jsx';
import { formatApiDay, formatApiDuration, formatApiNumber } from '../utils/datetime.js';

const SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
const STATUS_KEY = {
  OPEN: 'g.open', ACK: 'g.ack', IN_PROGRESS: 'g.in_progress',
  RESOLVED: 'g.resolved', CLOSED: 'g.closed',
};
const STATUS_TONE = {
  OPEN: 'WARNING', ACK: 'WARNING', IN_PROGRESS: 'WARNING',
  RESOLVED: 'ON_TRACK', CLOSED: 'ON_TRACK',
};
const SEVERITY_KEY = {
  CRITICAL: 'g.critical', HIGH: 'g.sev_high', MEDIUM: 'g.sev_medium', LOW: 'g.sev_low',
};
const SEVERITY_TONE = { CRITICAL: 'CRITICAL', HIGH: 'CRITICAL', MEDIUM: 'WARNING', LOW: 'NO_DATA' };

const issueAge = (value) => {
  const created = new Date(value);
  return Number.isNaN(created.getTime()) ? null : Math.max(0, Math.floor((Date.now() - created.getTime()) / 86400000));
};

export default function Issues() {
  const canCreate = usePermission('issue', 'write');
  useLang();
  const [selectedProject, setSelectedProject] = useProjectSelection();
  // T27: filter/page/focus qua URL — back từ detail giữ nguyên (không reset).
  const [searchParams, setSearchParams] = useSearchParams();
  const focusId = searchParams.get('focus') || '';
  const focusRef = useRef(null);
  const [filter, setFilter] = useState(() => ({
    severity: searchParams.get('severity') || '',
    status: searchParams.get('status') || '',
    category: searchParams.get('category') || '',
    owner_user_id: searchParams.get('owner') || '',
    min_age_days: searchParams.get('age') || '',
  }));
  const [search, setSearch] = useState(() => searchParams.get('q') || '');
  const [total, setTotal] = useState(null);
  const page = useServerPage(total);
  const [projectError, setProjectError] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [showAddModal, setShowAddModal] = useState(false);
  const [addForm, setAddForm] = useState({ title: '', body: '', category: 'PROGRESS', severity: 'MEDIUM' });
  const [addBusy, setAddBusy] = useState(false);

  useEffect(() => {
    projects.list().then((list) => { setProjectError(null); setSelectedProject(current => current || defaultProjectId(list)); })
      .catch((e) => { const err = new Error(t('iss.err_projects') + e.message); err.requestId = e.requestId; setProjectError(err); });
  }, [setSelectedProject]);

  const metadata = useAsyncResource(selectedProject ? `${selectedProject}:${reloadTick}` : null, async () => {
    const [summary, owners] = await Promise.all([issuesApi.summary(selectedProject), issuesApi.owners(selectedProject)]);
    return { summary, owners: Array.isArray(owners) ? owners : [] };
  }, { summary: null, owners: [] });
  const { summary, owners } = metadata.data;

  const list = useAsyncResource(selectedProject ? JSON.stringify([selectedProject, filter, search, page.page, page.pageSize, reloadTick]) : null, async signal => {
    const result = await issuesApi.listPage(selectedProject, {
      ...filter,
      owner_user_id: filter.owner_user_id || undefined,
      min_age_days: filter.min_age_days || undefined,
      q: search.trim() || undefined,
      limit: page.pageSize, offset: (page.page - 1) * page.pageSize,
    });
    if (!signal.aborted) setTotal(result.total);
    return result.rows;
  }, []);
  const items = list.data;
  const loading = list.loading;
  const error = projectError || metadata.error || list.error;

  const changeFilter = (key, value) => {
    setFilter((previous) => ({ ...previous, [key]: value }));
    page.setPage(1);
    updateRoute({ [key === 'owner_user_id' ? 'owner' : key === 'min_age_days' ? 'age' : key]: value, page: '' });
  };
  const changeSearch = (value) => {
    setSearch(value);
    page.setPage(1);
    updateRoute({ q: value, page: '' });
  };
  const updateRoute = (changes) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value == null || value === '') next.delete(key);
      else next.set(key, String(value));
    }
    setSearchParams(next);
  };
  const urlPage = Math.max(1, Number.parseInt(searchParams.get('page'), 10) || 1);
  useEffect(() => { if (urlPage !== page.page) page.setPage(urlPage); }, [urlPage]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (focusId && focusRef.current) {
      try { focusRef.current.scrollIntoView({ block: 'nearest' }); } catch {}
    }
  }, [focusId, items]);
  const retry = () => setReloadTick((n) => n + 1);
  const kpis = summary ? [
    ['total', 'g.total', summary.total],
    ['open', 'g.open', summary.open],
    ['in-progress', 'g.in_progress', summary.in_progress],
    ['critical', 'g.critical', summary.critical],
  ].map(([key, label, value]) => <div className="kpi-card" key={key} data-testid={key === 'total' ? 'issue-total-card' : undefined}><div className="label">{t(label)}</div><div className="value" data-testid={key === 'total' ? 'issue-total' : undefined}>{formatApiNumber(value)}</div></div>) : [];

  return <PageShell
    className="incident-page"
    title={t('nav.issues')}
    description={t('iss.workspace_description')}
    actions={canCreate && <button type="button" className="btn" onClick={() => setShowAddModal(true)}><ICON.plus size={13} />{t('iss.btn_create')}</button>}
    kpis={kpis}
  >
    <div className="filter-bar incident-filter-bar" aria-label={t('g.filter')}>
      <label htmlFor="issue-severity">{t('g.severity')}</label>
      <select id="issue-severity" data-testid="issue-severity-filter" value={filter.severity} onChange={(event) => changeFilter('severity', event.target.value)}>
        <option value="">{t('g.all')}</option>
        {SEVERITIES.map((severity) => <option key={severity} value={severity}>{t(SEVERITY_KEY[severity])}</option>)}
      </select>
      <label htmlFor="issue-status">{t('g.status')}</label>
      <select id="issue-status" data-testid="issue-status-filter" value={filter.status} onChange={(event) => changeFilter('status', event.target.value)}>
        <option value="">{t('g.all')}</option>
        {Object.keys(STATUS_KEY).map((status) => <option key={status} value={status}>{t(STATUS_KEY[status])}</option>)}
      </select>
      <label htmlFor="issue-category">{t('g.category')}</label>
      <select id="issue-category" data-testid="issue-category-filter" value={filter.category} onChange={(event) => changeFilter('category', event.target.value)}>
        <option value="">{t('g.all')}</option>
        {['PROGRESS', 'QUALITY', 'MATERIAL', 'PAYMENT', 'DESIGN', 'SAFETY'].map((category) => <option key={category} value={category}>{t(`g.${category.toLowerCase()}`)}</option>)}
      </select>
      <label htmlFor="issue-owner">{t('iss.owner')}</label>
      <select id="issue-owner" data-testid="issue-owner-filter" value={filter.owner_user_id} onChange={(event) => changeFilter('owner_user_id', event.target.value)}>
        <option value="">{t('g.all')}</option>
        {owners.map((owner) => <option key={owner.id} value={owner.id}>{owner.name}</option>)}
      </select>
      <label htmlFor="issue-age">{t('iss.minimum_age')}</label>
      <select id="issue-age" data-testid="issue-age-filter" value={filter.min_age_days} onChange={(event) => changeFilter('min_age_days', event.target.value)}>
        <option value="">{t('g.all')}</option>
        {[3, 7, 14, 30, 90].map((days) => <option key={days} value={days}>{t('iss.age_threshold', { days: formatApiNumber(days) })}</option>)}
      </select>
      <label htmlFor="issue-search">{t('data.search')}</label>
      <input id="issue-search" data-testid="issue-search" placeholder={t('g.ph_search')} value={search} onChange={(event) => changeSearch(event.target.value)} />
    </div>

    {error && <DataState kind="error" reason={error.message || t('iss.err_load')} requestId={error.requestId} retry={retry} />}
    {!error && loading && <DataState kind="loading" />}
    {!error && !loading && items.length === 0 && <DataState kind="empty" reason={t('iss.empty')} />}
    {!error && !loading && items.length > 0 && <div className="data-table incident-table-wrap">
      <div className="data-table-body">
        <table data-testid="incident-table">
          <thead><tr>
            <th scope="col">{t('iss.id')}</th><th scope="col">{t('g.severity')}</th><th scope="col">{t('iss.title')}</th><th scope="col">{t('g.category')}</th><th scope="col">{t('iss.owner')}</th><th scope="col" className="num">{t('iss.age')}</th><th scope="col">{t('g.status')}</th><th scope="col">{t('iss.created')}</th>
          </tr></thead>
          <tbody>{items.map((issue) => {
            const severity = String(issue.severity || '').toUpperCase();
            const status = String(issue.status || '').toUpperCase();
            const age = issueAge(issue.created_at);
            const focused = focusId !== '' && String(issue.id) === String(focusId);
            return <tr key={issue.id} ref={focused ? focusRef : null} data-focus={focused ? issue.id : undefined} style={focused ? { outline: '2px solid var(--c-primary)' } : undefined} className={`issue-row ${severity === 'CRITICAL' ? 'critical' : severity === 'HIGH' ? 'exception' : ''}`}>
              <td><Link to={`/hq/issues/item?item=${issue.id}&focus=${issue.id}`}><code>#{formatApiNumber(issue.id)}</code></Link></td>
              <td><StatusBadge label={t(SEVERITY_KEY[severity] || 'g.sev_medium')} status={SEVERITY_TONE[severity] || 'NO_DATA'} /></td>
              <td className="incident-title" title={issue.title}><Link to={`/hq/issues/item?item=${issue.id}&focus=${issue.id}`}><EntitySafeText>{issue.title}</EntitySafeText></Link></td>
              <td><span className="badge">{issue.category ? t(`g.${String(issue.category).toLowerCase()}`) : t('g.no_data')}</span></td>
              <td>{issue.owner_name || t('iss.unassigned')}</td>
              <td className="num">{age == null ? t('g.no_data') : formatApiDuration(age, 'days')}</td>
              <td><StatusBadge label={t(STATUS_KEY[status] || 'g.status')} status={STATUS_TONE[status] || 'NO_DATA'} /></td>
              <td>{formatApiDay(issue.created_at)}</td>
            </tr>;
          })}</tbody>
        </table>
        <TablePagination page={page.page} pageCount={page.pageCount} total={page.total} pageSize={page.pageSize} onPageChange={(next) => { page.setPage(next); updateRoute({ page: next }); }} onPageSizeChange={page.changePageSize} unitKey="unit.issue" />
      </div>
    </div>}

    {showAddModal && <Modal onClose={() => !addBusy && setShowAddModal(false)} maxWidth={540}>
      <h3>{t('iss.create_new')}</h3>
      <div className="incident-create-form">
        <label className="incident-create-wide"><span>{t('iss.lbl_title')}</span><input value={addForm.title} onChange={(event) => setAddForm({ ...addForm, title: event.target.value })} required /></label>
        <label><span>{t('g.severity')}</span><select value={addForm.severity} onChange={(event) => setAddForm({ ...addForm, severity: event.target.value })}>{SEVERITIES.map((severity) => <option key={severity} value={severity}>{t(SEVERITY_KEY[severity])}</option>)}</select></label>
        <label><span>{t('g.category')}</span><select value={addForm.category} onChange={(event) => setAddForm({ ...addForm, category: event.target.value })}>{['PROGRESS', 'QUALITY', 'MATERIAL', 'PAYMENT', 'DESIGN', 'SAFETY'].map((category) => <option key={category} value={category}>{t(`g.${category.toLowerCase()}`)}</option>)}</select></label>
        <label className="incident-create-wide"><span>{t('iss.lbl_desc')}</span><textarea value={addForm.body} onChange={(event) => setAddForm({ ...addForm, body: event.target.value })} rows={4} /></label>
      </div>
      <div className="incident-create-actions">
        <button className="btn btn-secondary" onClick={() => setShowAddModal(false)} disabled={addBusy}>{t('iss.btn_cancel')}</button>
        <button className="btn" disabled={addBusy} onClick={async () => {
          if (!addForm.title) { toast.error(t('iss.need_title')); return; }
          if (!selectedProject) { toast.error(t('iss.pick_project')); return; }
          setAddBusy(true);
          try {
            const created = await request(`/projects/${selectedProject}/issues`, { method: 'POST', body: { ...addForm, project_id: Number(selectedProject) } });
            toast.success(`${t('iss.toast_created')} #${created.id}`);
            setShowAddModal(false);
            setAddForm({ title: '', body: '', category: 'PROGRESS', severity: 'MEDIUM' });
            retry();
          } catch (e) { toast.error(`${t('iss.err_generic')} ${e.message}`); }
          finally { setAddBusy(false); }
        }}>{addBusy ? t('g.loading') : t('iss.btn_create2')}</button>
      </div>
    </Modal>}
  </PageShell>;
}
