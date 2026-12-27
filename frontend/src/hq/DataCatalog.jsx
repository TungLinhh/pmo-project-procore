import { useCallback, useMemo, useState } from 'react';
import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { useDebouncedValue } from '../hooks/useDebouncedValue.js';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { authorizedFetch, dataCatalog } from '../api/index.js';
import { DataState } from '../components/DataState.jsx';
import PageShell from '../components/PageShell.jsx';
import TablePagination from '../components/TablePagination.jsx';
import { ICON } from '../icons.jsx';
import { formatApiCurrency, formatApiDate, formatApiDay, formatApiDuration, formatApiNumber, isLegacyDateText } from '../utils/datetime.js';
import { t, useLang } from '../i18n/index.js';
import { progressPercent } from '../utils/progress.js';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { DATASETS, DATASET_BY_ID } from './data-catalog-definitions.js';
import './data-catalog.css';

const actionProjectRoutes = new Set(['schedule', 'work-items', 'submittals', 'material-requests', 'payments', 'manpower', 'daily-reports', 'department-mappings', 'data-quality', 'uploads', 'bim-models']);
const statusFilterOptions = ['ACTIVE', 'CLOSED', 'DRAFT', 'PENDING', 'SUBMITTED', 'APPROVED', 'REJECTED', 'PAID', 'IN_PROGRESS', 'COMPLETED', 'PROCESSING', 'SUCCESS', 'PARTIAL', 'FAILED', 'STAGED', 'CONFIGURED', 'INACTIVE'];
function enumText(value, prefix) {
  const raw = String(value || '');
  const choices = prefix === 'data.status' || prefix === 'data.gap' ? [raw.toUpperCase()] : [raw.toLowerCase(), raw.toUpperCase()];
  for (const choice of choices) {
    const key = `${prefix}.${choice}`;
    const translated = t(key);
    if (translated !== key) return translated;
  }
  return t('data.value_other');
}

function displayValue(row, column) {
  const [key, , , format] = column;
  const value = row[key];
  if (value == null || value === '') return t('g.no_data');
  if (isLegacyDateText(value)) return t('g.no_data');
  // Cột khai báo format 'date' là ngày lịch: API trả timestamp đầy đủ nên in
  // kèm giờ (07:00 do múi giờ) là nhiễu, không phải dữ liệu người dùng cần.
  if (format === 'date') return formatApiDay(value);
  if (format === 'number') return formatApiNumber(value);
  if (format === 'days') return formatApiDuration(value, 'days');
  if (format === 'currency') return formatApiCurrency(value);
  if (format === 'progress') return `${formatApiNumber(progressPercent(value), { maximumFractionDigits: 1 })}%`;
  if (format === 'bytes') return `${formatApiNumber(Number(value) / 1048576, { maximumFractionDigits: 1 })} MB`;
  if (format === 'recordType') return enumText(value, 'data.type');
  if (format === 'gaps') {
    return String(value).split('|').filter(Boolean).map((gap) => enumText(gap, 'data.gap')).join(', ');
  }
  if (key === 'status' || key === 'report_status') return enumText(value, 'data.status');
  if (key === 'expected_doc_type') return enumText(value, 'data.document');
  if (key === 'item_type') return enumText(value, 'data.type');
  return String(value);
}

function useCatalogTable(id, projectId) {
  // T38: page/sort/filter qua URL — back từ workspace giữ nguyên trạng thái bảng.
  const [urlParams, setUrlParams] = useSearchParams();
  const [search, setSearchState] = useState(() => urlParams.get('q') || '');
  const [status, setStatusState] = useState(() => urlParams.get('status') || '');
  const [sort, setSortState] = useState(() => urlParams.get('sort') || 'id');
  const [direction, setDirectionState] = useState(() => urlParams.get('dir') || 'desc');
  const [page, setPageState] = useState(() => Math.max(1, Number.parseInt(urlParams.get('page'), 10) || 1));
  const [pageSize, setPageSize] = useState(25);

  const writeUrl = useCallback((changes) => {
    setUrlParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) {
        if (value == null || value === '' || (key === 'page' && Number(value) <= 1)) next.delete(key);
        else next.set(key, String(value));
      }
      return next;
    });
  }, [setUrlParams]);
  const setSearch = (value) => { setPageState(1); setSearchState(value); writeUrl({ q: value, page: '' }); };
  const setStatus = (value) => { setPageState(1); setStatusState(value); writeUrl({ status: value, page: '' }); };
  const setPage = (value) => { setPageState(value); writeUrl({ page: value }); };

  const debouncedSearch = useDebouncedValue(search, 220);
  // Kẹp trang vượt tổng ngay khi render (deep-link ?page=99 / tổng co lại):
  // không kẹp thì rơi vào bẫy rỗng — bảng 0 dòng và thanh phân trang không
  // được dựng. Trang hiệu lực suy từ total đã biết, không setState trong effect.
  const [knownTotal, setKnownTotal] = useState(null);
  const pageCount = knownTotal != null ? Math.max(1, Math.ceil(knownTotal / pageSize)) : 1;
  const effectivePage = Math.min(page, pageCount);
  const resource = useAsyncResource(actionProjectRoutes.has(id) && !projectId ? null : JSON.stringify([id,projectId,effectivePage,pageSize,debouncedSearch,status,sort,direction]),
    async () => {
      const result = await dataCatalog.table(id, projectId, { limit: pageSize, offset: (effectivePage - 1) * pageSize, search: debouncedSearch, status, sort, direction });
      setKnownTotal(result.total ?? null);
      return result;
    },
    { rows: [], total: null });
  const { rows, total } = resource.data;
  const loading = resource.loading, error = resource.error;

  const changeSort = (nextSort) => {
    if (!nextSort) return;
    setPage(1);
    if (sort === nextSort) {
      const next = direction === 'asc' ? 'desc' : 'asc';
      setDirectionState(next);
      writeUrl({ sort: nextSort, dir: next, page: '' });
    } else {
      setSortState(nextSort);
      setDirectionState('asc');
      writeUrl({ sort: nextSort, dir: 'asc', page: '' });
    }
  };
  return { rows, total, loading, error, retry: resource.reload, search, setSearch: (value) => { setPage(1); setSearch(value); }, status, setStatus: (value) => { setPage(1); setStatus(value); }, sort, direction, changeSort, page, setPage, pageSize, setPageSize };
}

function CatalogCard({ dataset, record, projectId }) {
  const Icon = ICON[dataset.icon] || ICON.database;
  const needsProject = actionProjectRoutes.has(dataset.id) && !projectId;
  const available = record?.available === true;
  const to = `${`/hq/data/tables/${dataset.id}`}${projectId ? `?project=${projectId}` : ''}`;
  const body = (
    <>
      <div className="data-catalog-card-top"><span className="data-catalog-icon"><Icon size={19} /></span><span className="data-catalog-card-count">{available ? formatApiNumber(record.total) : t('g.no_data')}</span></div>
      <h2>{t(dataset.title)}</h2>
      <p>{t(dataset.description)}</p>
      <small>{record?.last_record ? t('data.last_record', { date: formatApiDate(record.last_record) }) : t('data.no_timestamp')}</small>
      {record?.hidden_legacy > 0 && <small data-testid="data-hidden-legacy">{t('data.hidden_legacy', { count: formatApiNumber(record.hidden_legacy) })}</small>}
      {record?.hidden_v2 > 0 && <small data-testid="data-hidden-v2">{t('data.hidden_v2', { count: formatApiNumber(record.hidden_v2) })}</small>}
      {record?.quality_count > 0 && <span className="data-catalog-warning" title={t('data.quality_warning', { count: formatApiNumber(record.quality_count) })}>{t('data.quality_warning', { count: formatApiNumber(record.quality_count) })}</span>}
      {needsProject && <span className="data-catalog-card-reason">{t('data.no_project')}</span>}
      {!available && record?.reason === 'feature_unavailable' && <span className="data-catalog-card-reason">{t('data.feature_unavailable')}</span>}
    </>
  );
  return needsProject || !available
    ? <article className="data-catalog-card is-unavailable" data-testid="data-catalog-card" data-dataset={dataset.id} aria-disabled="true">{body}</article>
    : <Link className="data-catalog-card" data-testid="data-catalog-card" data-dataset={dataset.id} to={to}>{body}<span className="data-catalog-card-link">{t('data.open_table')} →</span></Link>;
}

export function DataCatalogHub() {
  useLang();
  const [projectId] = useProjectSelection();
  const hub = useAsyncResource(projectId ?? 'all', () => dataCatalog.summary(projectId));
  const catalog = hub.data, error = hub.error, setRetry = hub.reload;
  const records = useMemo(() => Object.fromEntries((catalog?.datasets || []).map((record) => [record.id, record])), [catalog]);

  const sections = [
    { key: 'pillars', titleKey: 'data.sec_pillars', ids: ['submittals', 'material-requests', 'schedule', 'work-items', 'daily-reports', 'manpower', 'payments'] },
    { key: 'ingest', titleKey: 'data.sec_ingest', ids: ['uploads', 'data-quality', 'bim-models'] },
    { key: 'foundation', titleKey: 'data.sec_foundation', ids: ['projects', 'departments', 'department-mappings'] },
  ];
  const seen = new Set(sections.flatMap((s) => s.ids));
  const extras = DATASETS.filter((d) => !seen.has(d.id));

  return <PageShell title={t('workspace.data')} description={t('data.hub_desc')} className="data-catalog-page"
    actions={<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      <Link className="btn" to="/upload">{t('data.btn_upload')}</Link>
      <Link className="btn btn-secondary" to={`/hq/explorer${projectId ? `?project=${projectId}` : ''}`}>{t('data.btn_explorer')}</Link>
      <Link className="btn btn-secondary" to={`/hq/uploads${projectId ? `?project=${projectId}` : ''}`}>{t('data.uploads')}</Link>
    </div>}>
    <section data-testid="data-hub" aria-label={t('workspace.data')} style={{ display: 'grid', gap: 18 }}>
      {error ? <DataState kind="error" reason={error.message} requestId={error.requestId} retry={() => setRetry((n) => n + 1)} /> : catalog ? (
        <>
          {sections.map((sec) => {
            const list = sec.ids.map((id) => DATASET_BY_ID[id]).filter(Boolean);
            if (!list.length) return null;
            return (
              <div key={sec.key} data-testid={`data-hub-group-${sec.key}`}>
                <h2 style={{ margin: '0 0 10px', fontSize: 15 }}>{t(sec.titleKey)}</h2>
                <div className="data-catalog-grid">
                  {list.map((dataset) => <CatalogCard key={dataset.id} dataset={dataset} record={records[dataset.id]} projectId={projectId} />)}
                </div>
              </div>
            );
          })}
          {extras.length > 0 && (
            <div className="data-catalog-grid">
              {extras.map((dataset) => <CatalogCard key={dataset.id} dataset={dataset} record={records[dataset.id]} projectId={projectId} />)}
            </div>
          )}
        </>
      ) : <DataState kind="loading" reason={t('data.loading')} />}
    </section>
  </PageShell>;
}

export default function DataCatalogTable() {
  useLang();
  const { dataset: id } = useParams();
  const dataset = DATASET_BY_ID[id];
  const [projectId] = useProjectSelection();
  const table = useCatalogTable(id, projectId);
  const [exportError, setExportError] = useState(null);
  if (!dataset) return <PageShell title={t('workspace.data')}><DataState kind="error" reason={t('data.load_failed')} /></PageShell>;
  const missingProject = actionProjectRoutes.has(id) && !projectId;
  const pageCount = Math.max(1, Math.ceil((table.total || 0) / table.pageSize));
  const actionUrl = `${dataset.action}${projectId ? `${dataset.action.includes('?') ? '&' : '?'}project=${projectId}` : ''}`;
  const hasRows = table.rows.length > 0;
  async function exportExistingCsv(kind) {
    setExportError(null);
    try {
      const path = kind === 'payments'
        ? `/api/export/ap-ledger.csv?project_id=${projectId}`
        : `/api/projects/${projectId}/data-readiness/gaps`;
      const response = await authorizedFetch(path);
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        const failure = new Error(body.error || `HTTP ${response.status}`);
        failure.status = response.status;
        failure.requestId = response.headers.get('X-Request-ID');
        throw failure;
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = kind === 'payments' ? `ap-ledger-${projectId}.csv` : `data-quality-gaps-${projectId}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (cause) { setExportError(cause); }
  }
  const exportAction = dataset.export && projectId
    ? <button type="button" className="btn btn-secondary" onClick={() => exportExistingCsv(dataset.export)}>{t(dataset.export === 'payments' ? 'pay.btn_export_ap' : 'readiness.export')}</button>
    : null;

  return <PageShell title={t(dataset.title)} description={t(dataset.description)} className="data-catalog-page data-catalog-table-page" actions={<>{exportAction}<Link className="btn btn-secondary" to={`/hq/data${projectId ? `?project=${projectId}` : ''}`}>{t('data.hub_back')}</Link><Link className="btn" to={actionUrl}>{t('data.open_workspace')}</Link></>}>
    <section className="data-catalog-table-tools" aria-label={t('data.search')}>
      <label><span>{t('data.search')}</span><input data-testid="data-table-search" type="search" value={table.search} onChange={(event) => table.setSearch(event.target.value)} placeholder={t('data.search_placeholder')} /></label>
      {dataset.statusFilter && <label><span>{t('data.status_filter')}</span><select data-testid="data-table-status-filter" value={table.status} onChange={(event) => table.setStatus(event.target.value)}><option value="">{t('data.all_statuses')}</option>{statusFilterOptions.map((value) => <option key={value} value={value}>{enumText(value, 'data.status')}</option>)}</select></label>}
      <div className="data-catalog-total"><span>{t('data.total_rows')}</span><strong>{table.total == null || table.total === 0 ? t('g.no_data') : formatApiNumber(table.total)}</strong></div>
      <small>{t('data.filter_hint')}</small>
    </section>
    {exportError && <DataState kind="error" reason={exportError.message} requestId={exportError.requestId} retry={() => exportExistingCsv(dataset.export)} />}
    {missingProject ? <DataState kind="empty" reason={t('data.no_project_reason')} /> : table.loading ? <DataState kind="loading" /> : table.error ? <DataState kind="error" reason={table.error.message} requestId={table.error.requestId} retry={table.retry} /> : !hasRows ? <DataState kind="empty" reason={t('data.no_rows_reason')} /> : <>
      <div className="data-table-body data-catalog-table-scroll" data-testid="data-table-scroll">
        <table className="data-catalog-table" data-testid="data-table">
          <thead><tr>{dataset.columns.map(([key, label, sortKey]) => <th scope="col" key={key} aria-sort={table.sort === sortKey ? (table.direction === 'asc' ? 'ascending' : 'descending') : 'none'}>
            {sortKey ? <button type="button" className="data-catalog-sort" onClick={() => table.changeSort(sortKey)}>{t(label)}{table.sort === sortKey ? (table.direction === 'asc' ? ' ↑' : ' ↓') : ''}</button> : t(label)}
          </th>)}</tr></thead>
          <tbody>{table.rows.map((row, index) => <tr key={row.id ?? `${row.record_type || id}:${row.record_id ?? `${table.page}-${index}`}`}>
            {dataset.columns.map((column) => {
              const value = row[column[0]];
              const title = isLegacyDateText(value) ? t('data.invalid_date_identifier') : displayValue(row, column);
              return <td key={column[0]} title={title}>{id === 'projects' && column[0] === 'code' ? <Link to={`/hq/projects/${row.id}${projectId ? `?project=${projectId}` : ''}`}>{displayValue(row, column)}</Link> : displayValue(row, column)}</td>;
            })}
          </tr>)}</tbody>
        </table>
      </div>
      <TablePagination page={table.page} pageCount={pageCount} total={table.total || 0} pageSize={table.pageSize} onPageChange={table.setPage} onPageSizeChange={(size) => { table.setPageSize(size); table.setPage(1); }} />
    </>}
  </PageShell>;
}
