import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { projects, attention, preferDemoProject } from '../api/index.js';
import { ICON } from '../icons.jsx';
import { t, useLang } from '../i18n/index.js';
import PageShell from '../components/PageShell.jsx';
import DataState from '../components/PageState.jsx';
import TablePagination from '../components/TablePagination.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import EntitySafeText from '../components/EntitySafeText.jsx';
import { formatApiDate, formatApiDuration, formatApiNumber } from '../utils/datetime.js';

const GROUP_KEYS = ['schedule', 'shop', 'material', 'payment'];
const PAGE_SIZE = 25;
const PRIORITY_CLASS = { HIGH: 'health-CRITICAL', MED: 'health-WARNING', LOW: 'health-ON_TRACK' };
const PRIORITY_KEY = { HIGH: 'att.sev_high', MED: 'att.sev_medium', LOW: 'att.sev_low' };

export default function Attention() {
  useLang();
  const [projectId, setProjectId] = useProjectSelection();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedGroup = searchParams.get('group');
  const groupKey = GROUP_KEYS.includes(requestedGroup) ? requestedGroup : 'schedule';
  const offset = Math.max(Number.parseInt(searchParams.get('offset'), 10) || 0, 0);
  const page = Math.floor(offset / PAGE_SIZE) + 1;
  const [filters, setFilters] = useState({
    search: searchParams.get('search') || '',
    priority: searchParams.get('priority') || '',
    minLateDays: searchParams.get('min_late_days') || '',
  });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);
  // T26: breakdown severity toàn dự án cho 4 KPI (không lọc theo tab/filter —
  // tổng toàn bộ; chi tiết theo nhóm nằm ở tabs server totals bên dưới).
  const [breakdown, setBreakdown] = useState(null);

  useEffect(() => {
    projects.list().then((list) => setProjectId((current) => current || preferDemoProject(list)))
      .catch((e) => setError(e));
  }, []);

  useEffect(() => {
    if (!projectId) return undefined;
    let live = true;
    setLoading(true);
    setError(null);
    attention.get(projectId, {
      group: groupKey,
      limit: PAGE_SIZE,
      offset,
      search: filters.search || undefined,
      priority: filters.priority || undefined,
      min_late_days: filters.minLateDays || undefined,
    }).then((body) => { if (live) setData(body); })
      .catch((e) => { if (live) { setData(null); setError(e); } })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [projectId, groupKey, offset, filters, reloadTick]);

  useEffect(() => {
    if (!projectId) return undefined;
    let live = true;
    setBreakdown(null);
    attention.get(projectId, { breakdown: 1 }).then((body) => { if (live) setBreakdown(body.breakdown || null); })
      .catch(() => { if (live) setBreakdown(null); });
    return () => { live = false; };
  }, [projectId, reloadTick]);

  const updateRoute = (changes) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value == null || value === '') next.delete(key);
      else next.set(key, String(value));
    }
    setSearchParams(next);
  };
  const updateFilter = (key, value) => {
    setFilters((previous) => ({ ...previous, [key]: value }));
    updateRoute({ [key === 'minLateDays' ? 'min_late_days' : key]: value, offset: '' });
  };
  const groups = data?.groups || [];
  const selected = useMemo(() => groups.find((group) => group.key === groupKey), [groups, groupKey]);
  const pageInfo = data?.page;
  const totalCount = groups.reduce((sum, group) => sum + Number(group.count || 0), 0);
  // T26: 4 KPI toàn dự án từ breakdown server (loading/error thì '…' — không 0).
  const bdGroups = breakdown ? Object.values(breakdown) : null;
  const kpi = (pick) => (bdGroups ? formatApiNumber(bdGroups.reduce((sum, g) => sum + pick(g), 0)) : '…');
  const kpiCards = [
    { key: 'total', label: t('att.total'), value: bdGroups ? formatApiNumber(totalCount) : '…' },
    { key: 'critical', label: t('att.sev_high'), value: kpi((g) => g.severity.HIGH) },
    { key: 'late7', label: t('att.at_least_days', { days: formatApiNumber(7) }), value: kpi((g) => g.late7) },
    { key: 'unassigned', label: t('iss.owner'), value: kpi((g) => g.unassigned) },
  ];
  const tabs = GROUP_KEYS.map((key) => ({
    key,
    label: t(`att.group.${key}`),
    count: groups.find((group) => group.key === key)?.count ?? null,
  }));

  return <PageShell
    className="attention-page"
    title={t('att.h1')}
    description={t('att.subtitle')}
    actions={<button type="button" className="btn btn-secondary" onClick={() => setReloadTick((n) => n + 1)}><ICON.sync size={13} />{t('att.btn_refresh')}</button>}
    kpis={kpiCards.map((k) => <div className="kpi-card" key={k.key} data-testid={`attention-kpi-${k.key}`}><div className="label">{k.label}</div><div className="value">{k.value}</div></div>)}
  >
    <nav className="attention-group-tabs" role="tablist" aria-label={t('att.groups')} data-testid="attention-group-tabs">
      {tabs.map((tab) => <button
        key={tab.key}
        type="button"
        role="tab"
        aria-selected={groupKey === tab.key}
        data-testid="attention-group-tab"
        data-group={tab.key}
        onClick={() => updateRoute({ group: tab.key, offset: '' })}
      >
        <span>{tab.label}</span><span className={`badge ${tab.count ? 'health-WARNING' : 'health-UNKNOWN'}`}>{formatApiNumber(tab.count)}</span>
      </button>)}
    </nav>

    <div className="filter-bar attention-filter-bar" aria-label={t('att.filters')}>
      <label htmlFor="attention-search">{t('data.search')}</label>
      <input id="attention-search" data-testid="attention-search" value={filters.search} onChange={(event) => updateFilter('search', event.target.value)} placeholder={t('g.ph_search')} />
      <label htmlFor="attention-priority">{t('g.severity')}</label>
      <select id="attention-priority" data-testid="attention-severity" value={filters.priority} onChange={(event) => updateFilter('priority', event.target.value)}>
        <option value="">{t('g.all')}</option>
        <option value="HIGH">{t('att.sev_high')}</option>
        <option value="MED">{t('att.sev_medium')}</option>
        <option value="LOW">{t('att.sev_low')}</option>
      </select>
      <label htmlFor="attention-age">{t('att.minimum_late')}</label>
      <select id="attention-age" data-testid="attention-age-filter" value={filters.minLateDays} onChange={(event) => updateFilter('minLateDays', event.target.value)}>
        <option value="">{t('g.all')}</option>
        {[3, 7, 14, 30].map((days) => <option key={days} value={days}>{t('att.at_least_days', { days: formatApiNumber(days) })}</option>)}
      </select>
    </div>

    {error && <DataState kind="error" reason={error.message || t('att.err_load')} requestId={error.requestId} retry={() => setReloadTick((n) => n + 1)} />}
    {!error && loading && <DataState kind="loading" />}
    {!error && !loading && data && selected && <>
      {selected.items.length === 0 ? <DataState kind="empty" reason={t('att.empty_filtered')} /> : <div className="data-table attention-table" data-testid="attention-table">
        <div className="data-table-body">
          <table>
            <thead><tr>
              <th>{t('data.code')}</th><th>{t('att.item')}</th><th>{t('att.due_date')}</th><th className="num">{t('att.late_by')}</th><th>{t('iss.owner')}</th><th>{t('g.severity')}</th><th>{t('att.action')}</th>
            </tr></thead>
            <tbody>{selected.items.map((item) => <tr key={`${selected.key}-${item.id}`} data-testid="attention-row">
              <td><code>{item.code}</code></td>
              <td className="attention-title" title={item.label}><EntitySafeText>{item.label}</EntitySafeText></td>
              <td>{formatApiDate(item.due_date)}</td>
              <td className="num">{formatApiDuration(item.days_late, 'days')}</td>
              <td title={t('history.owner_unset')}>—</td>
              <td><StatusBadge label={t(PRIORITY_KEY[item.priority] || PRIORITY_KEY.LOW)} status={item.priority === 'HIGH' ? 'CRITICAL' : item.priority === 'MED' ? 'WARNING' : 'ON_TRACK'} /></td>
              <td><Link className="btn btn-secondary btn-sm" to={item.href}>{t('att.open_item')} →</Link></td>
            </tr>)}</tbody>
          </table>
          <TablePagination
            page={pageInfo?.page || page}
            pageCount={pageInfo?.page_count || 1}
            total={pageInfo?.total || 0}
            pageSize={PAGE_SIZE}
            onPageChange={(nextPage) => updateRoute({ offset: (nextPage - 1) * PAGE_SIZE })}
            unitKey="unit.item"
          />
        </div>
      </div>}
    </>}
  </PageShell>;
}
