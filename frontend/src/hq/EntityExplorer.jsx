import { useMemo, useState } from 'react';
import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { useDebouncedValue } from '../hooks/useDebouncedValue.js';
import { authorizedFetch } from '../api/index.js';
import { DataState } from '../components/DataState.jsx';
import PageShell from '../components/PageShell.jsx';
import TablePagination from '../components/TablePagination.jsx';
import ObjectDrawer from '../components/ObjectDrawer.jsx';
import { t, useLang } from '../i18n/index.js';
import { formatApiDate, formatApiDay, formatApiNumber } from '../utils/datetime.js';

// Helper nhãn/giá trị dùng chung ý tưởng với ObjectDrawer nhưng giữ cục bộ
// ở đây: oxlint (--deny-warnings) cấm export hàm lẫn component trong một
// file (only-export-components), và phạm vi được giao chỉ gồm 4 file.
const COLUMN_LABEL_KEYS = {
  status: 'pay.lbl_status',
  type: 'subm.type',
  kind: 'subm.type',
  severity: 'g.severity',
  category: 'g.category',
  zone_id: 'data.zone',
  project_id: 'g.project',
  vendor_id: 'proc.vendor',
  code: 'data.code',
  name_vi: 'data.project_name',
  start_date: 'data.start_date',
  end_date: 'data.end_date',
  report_date: 'data.report_date',
  amount: 'data.amount',
  due_date: 'data.due_date',
};

function entityColumnLabel(column) {
  const key = COLUMN_LABEL_KEYS[column];
  if (key) {
    const translated = t(key);
    if (translated !== key) return translated;
  }
  return String(column || '')
    .replace(/_id$/, '')
    .split('_')
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ');
}

function formatEntityValue(value) {
  if (value == null || value === '') return t('g.no_data');
  if (typeof value === 'boolean') return value ? t('approval.yes') : t('approval.no');
  if (typeof value === 'number') return formatApiNumber(value);
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return formatApiDay(text);
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) {
    return /T00:00(?::00(?:\.0+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/.test(text)
      ? formatApiDay(text)
      : formatApiDate(text);
  }
  if (/^[A-Z][A-Z0-9_]{1,}$/.test(text)) {
    const stKey = `data.status.${text}`;
    const translated = t(stKey);
    if (translated !== stKey) return translated;
  }
  return text;
}

function entityRowTitle(row, entity) {
  if (!row) return '';
  const preferred = [entity?.titleColumn, entity?.subtitleColumn,
    'name_vi', 'title_vi', 'title', 'contract_name', 'request_no',
    'code', 'description_vi', 'report_date'];
  for (const column of preferred) {
    if (!column) continue;
    const value = row[column];
    if (value != null && value !== '') return formatEntityValue(value);
  }
  return `#${row.id ?? ''}`;
}

function entityApiUrl(apiBasePath, suffix = '') {
  const base = String(apiBasePath || '/api/entities').replace(/\/+$/, '');
  const full = base.startsWith('/api/')
    ? base
    : `/api${base.startsWith('/') ? base : `/${base}`}`;
  return `${full}${suffix}`;
}

async function fetchEntityJson(url) {
  const response = await authorizedFetch(url);
  return response.json();
}

async function fetchEntityPage(url) {
  const response = await authorizedFetch(url);
  const rows = await response.json();
  const header = response.headers.get('X-Total-Count');
  const total = header === null ? null : Number(header);
  return {
    rows: Array.isArray(rows) ? rows : [],
    total: Number.isFinite(total) ? total : null,
  };
}

function entityLabel(entity, lang) {
  return (lang === 'en' ? entity?.labelEn : entity?.labelVi)
    || entity?.labelEn
    || entity?.labelVi
    || entity?.code
    || '';
}

function entityGroupLabel(entity, lang) {
  return (lang === 'en' ? entity?.group : entity?.groupVi)
    || entity?.group
    || entity?.groupVi
    || '';
}

function bucketLabel(bucket) {
  if (bucket?.value === '__null__' || bucket?.value == null) return t('g.no_data');
  return formatEntityValue(bucket.value);
}

export default function EntityExplorer({ defaultProjectId, apiBasePath = '/api/entities', onNavigate } = {}) {
  const lang = useLang();

  const meta = useAsyncResource(
    entityApiUrl(apiBasePath, ''),
    async () => {
      const data = await fetchEntityJson(entityApiUrl(apiBasePath, ''));
      return Array.isArray(data) ? data : data?.entities || [];
    },
    [],
  );
  const entities = useMemo(
    () => (Array.isArray(meta.data) ? meta.data : []),
    [meta.data],
  );
  const groupedEntities = useMemo(() => {
    const groups = new Map();
    for (const entity of entities) {
      const key = entityGroupLabel(entity, lang) || entity?.group || '';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(entity);
    }
    return [...groups.entries()];
  }, [entities, lang]);

  const [selectedCode, setSelectedCode] = useState(null);
  const entity = entities.find((item) => item.code === selectedCode) || entities[0] || null;

  const [projectInput, setProjectInput] = useState(() => (defaultProjectId == null ? '' : String(defaultProjectId)));
  const projectId = /^\d+$/.test(projectInput.trim()) && Number(projectInput) > 0
    ? Number(projectInput)
    : null;

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 220);
  const [facetFilters, setFacetFilters] = useState({});
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [knownTotal, setKnownTotal] = useState(null);
  const [drawer, setDrawer] = useState(null);

  const activeFacetKey = entity
    ? entity.facets.map((column) => `${column}=${facetFilters[column] ?? ''}`).join('|')
    : '';
  const pageCount = knownTotal != null ? Math.max(1, Math.ceil(knownTotal / pageSize)) : 1;
  const effectivePage = Math.min(page, pageCount);

  const facets = useAsyncResource(
    entity ? JSON.stringify([apiBasePath, entity.code, projectId]) : null,
    async () => {
      const params = new URLSearchParams();
      if (projectId != null) params.set('project_id', String(projectId));
      const suffix = params.toString() ? `?${params}` : '';
      const data = await fetchEntityJson(entityApiUrl(apiBasePath, `/${encodeURIComponent(entity.code)}/facets${suffix}`));
      return Array.isArray(data) ? data : data?.facets || [];
    },
    [],
  );

  const rowsResource = useAsyncResource(
    entity ? JSON.stringify([apiBasePath, entity.code, projectId, debouncedSearch, activeFacetKey, effectivePage, pageSize]) : null,
    async () => {
      const params = new URLSearchParams();
      params.set('limit', String(pageSize));
      params.set('offset', String((effectivePage - 1) * pageSize));
      if (projectId != null) params.set('project_id', String(projectId));
      if (debouncedSearch.trim()) params.set('q', debouncedSearch.trim());
      for (const column of entity.facets) {
        const value = facetFilters[column];
        if (value != null && value !== '') params.set(column, String(value));
      }
      const result = await fetchEntityPage(
        entityApiUrl(apiBasePath, `/${encodeURIComponent(entity.code)}?${params}`),
      );
      setKnownTotal(result.total ?? null);
      return result;
    },
    { rows: [], total: null },
  );

  const selectEntity = (code) => {
    setSelectedCode(code);
    setFacetFilters({});
    setPage(1);
    setKnownTotal(null);
  };

  const toggleFacet = (column, value) => {
    setFacetFilters((previous) => {
      const next = { ...previous };
      if (String(previous[column] ?? '') === String(value)) delete next[column];
      else next[column] = String(value);
      return next;
    });
    setPage(1);
  };

  const openObject = (type, id) => {
    setDrawer({ type, id });
  };

  const handleNavigate = (type, id) => {
    selectEntity(type);
    setDrawer({ type, id });
    onNavigate?.(type, id);
  };

  const facetPanels = Array.isArray(facets.data) && facets.data.length > 0
    ? facets.data
    : (entity?.facets || []).map((column) => ({ column, buckets: [] }));

  return (
    <PageShell title={t('workspace.data')} description={t('data.hub_desc')}>
      {meta.loading ? <DataState kind="loading" /> : null}
      {!meta.loading && meta.error ? (
        <DataState kind="error" reason={meta.error.message} requestId={meta.error.requestId} retry={meta.reload} />
      ) : null}
      {!meta.loading && !meta.error && entities.length === 0 ? (
        <DataState kind="empty" reason={t('data.no_rows_reason')} />
      ) : null}

      {entity ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
          <nav aria-label={t('workspace.data')} data-testid="entity-type-list" style={{ flex: '0 1 260px', minWidth: 200 }}>
            {groupedEntities.map(([group, items]) => (
              <section key={group || 'all'} style={{ marginBottom: 12 }}>
                {group ? <h3 style={{ margin: '0 0 6px' }}>{group}</h3> : null}
                <div style={{ display: 'grid', gap: 6 }}>
                  {items.map((item) => (
                    <button
                      key={item.code}
                      type="button"
                      className={item.code === entity.code ? 'btn' : 'btn btn-secondary'}
                      aria-pressed={item.code === entity.code}
                      data-testid={`entity-option-${item.code}`}
                      onClick={() => selectEntity(item.code)}
                    >
                      {entityLabel(item, lang)}
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </nav>

          <div style={{ flex: '1 1 460px', minWidth: 0 }}>
            <section aria-label={t('data.search')} style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'end', marginBottom: 12 }}>
              <label>
                <span>{t('data.search')}</span>{' '}
                <input
                  data-testid="entity-search"
                  type="search"
                  value={search}
                  placeholder={t('data.search_placeholder')}
                  onChange={(event) => { setSearch(event.target.value); setPage(1); }}
                />
              </label>
              <label>
                <span>{t('pay.lbl_project')}</span>{' '}
                <input
                  data-testid="entity-project-filter"
                  type="number"
                  min="1"
                  value={projectInput}
                  onChange={(event) => { setProjectInput(event.target.value); setPage(1); }}
                />
              </label>
              <span>
                <span>{t('data.total_rows')}: </span>
                <strong>{rowsResource.data?.total == null ? t('g.no_data') : formatApiNumber(rowsResource.data.total)}</strong>
              </span>
            </section>

            {entity.facets.length > 0 ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginBottom: 12 }} data-testid="entity-facets">
                {facetPanels.map((panel) => (
                  <section key={panel.column} aria-label={entityColumnLabel(panel.column)}>
                    <h3 style={{ margin: '0 0 6px' }}>{entityColumnLabel(panel.column)}</h3>
                    {facets.loading ? <DataState kind="loading" /> : null}
                    {!facets.loading && facets.error ? (
                      <DataState kind="error" reason={facets.error.message} requestId={facets.error.requestId} retry={facets.reload} />
                    ) : null}
                    {!facets.loading && !facets.error && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {(panel.buckets || []).map((bucket) => {
                          const value = String(bucket.value ?? '__null__');
                          const active = String(facetFilters[panel.column] ?? '') === value;
                          return (
                            <button
                              key={value}
                              type="button"
                              className={active ? 'btn btn-sm' : 'btn btn-secondary btn-sm'}
                              aria-pressed={active}
                              data-testid={`entity-facet-${panel.column}`}
                              data-facet-value={value}
                              onClick={() => toggleFacet(panel.column, value)}
                            >
                              {bucketLabel(bucket)} ({formatApiNumber(Number(bucket.count) || 0)})
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </section>
                ))}
              </div>
            ) : null}

            {rowsResource.loading ? <DataState kind="loading" /> : null}
            {!rowsResource.loading && rowsResource.error ? (
              <DataState kind="error" reason={rowsResource.error.message} requestId={rowsResource.error.requestId} retry={rowsResource.reload} />
            ) : null}
            {!rowsResource.loading && !rowsResource.error && (rowsResource.data?.rows || []).length === 0 ? (
              <DataState kind="empty" reason={t('data.no_rows_reason')} />
            ) : null}
            {!rowsResource.loading && !rowsResource.error && (rowsResource.data?.rows || []).length > 0 ? (
              <>
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse' }} data-testid="entity-table">
                    <thead>
                      <tr>
                        <th scope="col" style={{ textAlign: 'left' }}>{entityColumnLabel(entity.titleColumn)}</th>
                        {entity.facets.map((column) => (
                          <th scope="col" key={column} style={{ textAlign: 'left' }}>{entityColumnLabel(column)}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {(rowsResource.data?.rows || []).map((row) => (
                        <tr
                          key={row.id}
                          className="clickable-row"
                          tabIndex={0}
                          data-testid="entity-row"
                          data-entity-type={entity.code}
                          data-entity-id={row.id}
                          onClick={() => openObject(entity.code, row.id)}
                          onKeyDown={(e) => {
                            if (e.target !== e.currentTarget && e.target.closest?.('button,a,input,select,textarea')) return;
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              openObject(entity.code, row.id);
                            }
                          }}
                        >
                          <td>
                            <button
                              type="button"
                              onClick={(event) => { event.stopPropagation(); openObject(entity.code, row.id); }}
                              style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left', font: 'inherit', color: 'inherit' }}
                            >
                              {entityRowTitle(row, entity)}
                            </button>
                            {entity.subtitleColumn && row[entity.subtitleColumn] != null && row[entity.subtitleColumn] !== '' ? (
                              <div><small>{formatEntityValue(row[entity.subtitleColumn])}</small></div>
                            ) : null}
                          </td>
                          {entity.facets.map((column) => (
                            <td key={column}>{formatEntityValue(row[column])}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <TablePagination
                  page={effectivePage}
                  pageCount={pageCount}
                  total={rowsResource.data?.total || 0}
                  pageSize={pageSize}
                  onPageChange={setPage}
                  onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
                  unitKey="unit.record"
                />
              </>
            ) : null}
          </div>
        </div>
      ) : null}

      <ObjectDrawer showLineage
        entityType={drawer?.type}
        entityId={drawer?.id}
        open={Boolean(drawer)}
        onClose={() => setDrawer(null)}
        apiBasePath={apiBasePath}
        onNavigate={handleNavigate}
      />
    </PageShell>
  );
}
