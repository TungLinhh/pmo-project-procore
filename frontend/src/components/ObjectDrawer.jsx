import { useCallback, useEffect, useRef, useState } from 'react';
import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { useEscape } from '../hooks/useEscape.js';
import { authorizedFetch } from '../api/index.js';
import { toast } from './toast.js';
import { DataState } from './DataState.jsx';
import LineageView from './LineageView.jsx';
import BackButton from './BackButton.jsx';
import { useBackNavigation } from './useBackNavigation.js';
import { downloadUploadFile } from '../utils/source-download.js';
import { t, useLang } from '../i18n/index.js';
import { formatApiDate, formatApiDay, formatApiNumber } from '../utils/datetime.js';

// Cùng selector với Modal.jsx: chỉ phần tử thật sự nhận focus được.
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Nhãn cột ưu tiên khoá i18n có sẵn; cột lạ suy từ tên cột do API trả
// (data-driven) thay vì thêm khoá dịch mới cho từng entity.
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
  begin_date: 'data.start_date',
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

function entityLinkLabel(link, lang) {
  if (link?.labelKey) {
    const translated = t(link.labelKey);
    if (translated !== link.labelKey) return translated;
  }
  return (lang === 'en' ? link?.labelEn : link?.labelVi)
    || link?.label
    || link?.toEntity
    || '';
}

// apiBasePath nhận dạng '/api/entities' (mặc định theo spec); cũng chấp
// nhận '/entities' để nơi gọi nối bằng requestPage không bị lặp '/api/api'.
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

function isScalar(value) {
  return value == null || ['string', 'number', 'boolean'].includes(typeof value);
}

// Nhóm entity drawer <-> type của GET /api/lineage/by-entity (backend
// routes/lineage.js ENTITY_TYPES). Chỉ gồm mã drawer có thật trong
// entity-registry; generic_sheet không có mã drawer nên không nằm đây.
const LINEAGE_TYPE_BY_ENTITY = {
  activity: 'activity',
  submittal: 'submittal',
  material_submittal_v2: 'submittal',
  purchase_order: 'purchase_order',
  payment_request: 'payment_request',
  ncr: 'ncr',
  issue: 'issue',
  daily_report: 'daily_report',
  boq_item: 'boq_item',
  construction_schedule_item: 'construction_schedule_item',
  schedule_item: 'construction_schedule_item',
  shop_drawing: 'shop_drawing',
  material: 'material',
  ar_contract: 'ar_contract',
  ar_line: 'ar_line',
};

export default function ObjectDrawer({
  entityType,
  entityId,
  open,
  onClose,
  apiBasePath = '/api/entities',
  onNavigate,
  showLineage = false,
  lineageTitle,
  onOpenFile,
}) {
  const lang = useLang();
  const { pushPanel } = useBackNavigation();
  const [entityStack, setEntityStack] = useState([]);
  const navViaDrawerRef = useRef(false);
  const canFetch = Boolean(open && entityType && entityId != null && entityId !== '');
  const resource = useAsyncResource(
    canFetch ? JSON.stringify([apiBasePath, entityType, entityId]) : null,
    async () => {
      const detailPromise = fetchEntityJson(
        entityApiUrl(apiBasePath, `/${encodeURIComponent(entityType)}/${encodeURIComponent(entityId)}`),
      );
      // History là phụ: lỗi của nó không được làm mất phần chi tiết.
      const historyPromise = fetchEntityJson(
        entityApiUrl(apiBasePath, `/${encodeURIComponent(entityType)}/${encodeURIComponent(entityId)}/history`),
      ).then((data) => (Array.isArray(data) ? data : data?.history || [])).catch(() => []);
      const [detail, history] = await Promise.all([detailPromise, historyPromise]);
      return { detail, history };
    },
    { detail: null, history: [] },
  );

  // Lineage là phụ: fetch riêng, lỗi của nó không làm mất phần chi tiết.
  // lineageTitle nhận khoá i18n hoặc chuỗi thuần — t() trả nguyên khoá khi
  // không tìm thấy (i18n/index.js), nên cả hai trường hợp đều đúng.
  const lineageType = showLineage ? LINEAGE_TYPE_BY_ENTITY[String(entityType || '')] : undefined;
  const lineageResource = useAsyncResource(
    open && lineageType && entityId != null && entityId !== ''
      ? JSON.stringify(['lineage', lineageType, entityId])
      : null,
    async () => fetchEntityJson(
      `/api/lineage/by-entity?type=${encodeURIComponent(lineageType)}&id=${encodeURIComponent(entityId)}`,
    ),
    null,
  );

  const navigateEntity = useCallback((nextType, nextId) => {
    if (!onNavigate || !nextType || nextId == null) return;
    navViaDrawerRef.current = true;
    const currentEntity = resource.data?.detail?.entity || null;
    const currentTitle = entityRowTitle(currentEntity, null) || `${entityType} #${entityId}`;
    setEntityStack((prev) => [...prev, { entityType, entityId, title: currentTitle }]);
    onNavigate(nextType, nextId);
  }, [entityId, entityType, onNavigate, resource.data]);

  const goBackEntity = useCallback(() => {
    if (entityStack.length === 0) {
      onClose?.();
      return;
    }
    const prev = entityStack[entityStack.length - 1];
    setEntityStack((s) => s.slice(0, -1));
    if (prev && onNavigate) onNavigate(prev.entityType, prev.entityId);
  }, [entityStack, onClose, onNavigate]);

  const handleClose = useCallback(() => {
    setEntityStack([]);
    onClose?.();
  }, [onClose]);

  // Register drawer in global NavigationHistory so shell/Esc/back buttons pop cleanly.
  useEffect(() => {
    if (!open) return undefined;
    const label = entityStack.length > 0 ? entityStack[entityStack.length - 1].title : t('ui.close_panel');
    return pushPanel(label, goBackEntity);
  }, [open, entityStack, goBackEntity, pushPanel]);

  const handleOpenLineageNode = (node) => {
    if (!node) return;
    if (node.kind === 'file') {
      const fromId = /^file:(.+)$/.exec(String(node.id || ''));
      const fileId = node.fileId ?? node.uploadId ?? fromId?.[1];
      if (fileId != null && fileId !== '') {
        if (onOpenFile) onOpenFile(fileId, node);
        else downloadUploadFile(fileId, node.label);
      }
      return;
    }
    // Node table/audit không mang rowId nên tự bị bỏ qua ở đây.
    if (node.entityType && node.rowId != null) navigateEntity(node.entityType, node.rowId);
  };

  useEscape(Boolean(open), handleClose);

  const drawerRef = useRef(null);
  const openerRef = useRef(null);

  // Cùng hành vi với Modal.jsx: đưa focus vào drawer khi mở, giữ Tab ở trong,
  // và trả focus về phần tử đã mở nó khi đóng.
  useEffect(() => {
    if (!open) return undefined;
    openerRef.current = document.activeElement;
    const box = drawerRef.current;
    const target = box?.querySelector(FOCUSABLE) || box;
    target?.focus?.();
    return () => {
      if (openerRef.current instanceof HTMLElement) openerRef.current.focus();
    };
  }, [open]);

  function trapTab(e) {
    if (e.key !== 'Tab') return;
    const items = [...(drawerRef.current?.querySelectorAll(FOCUSABLE) || [])].filter((el) => el.offsetParent !== null);
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !drawerRef.current?.contains(active))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (active === last || !drawerRef.current?.contains(active))) {
      e.preventDefault();
      first.focus();
    }
  }

  if (!open) return null;

  const entity = resource.data?.detail?.entity || null;
  const links = Array.isArray(resource.data?.detail?.links) ? resource.data.detail.links : [];
  const history = Array.isArray(resource.data?.history) ? resource.data.history : [];
  const title = entityRowTitle(entity, null) || `#${entityId ?? ''}`;
  const fields = entity
    ? Object.entries(entity).filter(([key, value]) => key !== 'tenant_id' && isScalar(value))
    : [];
  const lineageHeading = t(lineageTitle || 'lineage.title');

  const sourceFile = lineageResource.data?.file || null;

  return (
    <div
      className="object-drawer-backdrop"
      data-testid="object-drawer-backdrop"
      onClick={handleClose}
    >
      <aside
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="object-drawer"
        data-testid="object-drawer"
        tabIndex={-1}
        onKeyDown={trapTab}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="object-drawer-header">
          <div style={{ minWidth: 0 }}>
            {entityStack.length > 0 && (
              <BackButton
                onClick={goBackEntity}
                label={t('ui.previous_entity')}
                fallbackLabel={entityStack[entityStack.length - 1]?.title}
                className="object-drawer-back"
                testId="object-drawer-back"
              />
            )}
            <h2>{title}</h2>
            <small>{entityType} #{String(entityId ?? '')}</small>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleClose} data-testid="object-drawer-close">
            {t('g.close')}
          </button>
        </div>

        {sourceFile && (
          <div className="object-drawer-source-banner" data-testid="object-drawer-source-banner">
            <div className="object-drawer-source-info">
              <span className="object-drawer-source-kicker">{t('prov.source_file_label')}</span>
              <strong>{sourceFile.relative_path || sourceFile.original_filename}</strong>
              <span className="meta">
                {sourceFile.doc_type || ''}
                {sourceFile.file_hash ? (
                  <>
                    {' · '}
                    <code data-testid="object-drawer-hash" title={String(sourceFile.file_hash)}>
                      {t('prov.hash_prefix')}: {String(sourceFile.file_hash).slice(0, 12)}…
                    </code>
                    {' '}
                    <button
                      type="button"
                      className="btn-text"
                      data-testid="object-drawer-copy-hash"
                      style={{ fontSize: 11, padding: '1px 4px' }}
                      onClick={() => {
                        navigator.clipboard?.writeText(String(sourceFile.file_hash))
                          .then(() => toast.success(t('prov.hash_copied')))
                          .catch(() => {});
                      }}
                    >
                      {t('prov.copy_hash')}
                    </button>
                  </>
                ) : ''}
              </span>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => (onOpenFile ? onOpenFile(sourceFile.id, { id: `file:${sourceFile.id}`, label: sourceFile.original_filename }) : downloadUploadFile(sourceFile.id, sourceFile.original_filename))}
            >
              {t('prov.download_source')}
            </button>
          </div>
        )}

        {resource.loading ? <DataState kind="loading" /> : null}
        {!resource.loading && resource.error ? (
          <DataState kind="error" reason={resource.error.message} requestId={resource.error.requestId} retry={resource.reload} />
        ) : null}
        {!resource.loading && !resource.error && !entity ? (
          <DataState kind="empty" reason={t('data.no_rows_reason')} />
        ) : null}

        {entity ? (
          <>
            <section aria-label={t('workspace.data')} style={{ marginTop: 16 }}>
              <h3 style={{ margin: '0 0 8px' }}>{t('workspace.data')}</h3>
              <dl style={{ display: 'grid', gridTemplateColumns: 'minmax(120px, 40%) 1fr', gap: '6px 12px', margin: 0 }}>
                {fields.map(([key, value]) => (
                  <div key={key} style={{ display: 'contents' }}>
                    <dt style={{ fontWeight: 600 }}>{entityColumnLabel(key)}</dt>
                    <dd style={{ margin: 0, overflowWrap: 'anywhere' }}>{formatEntityValue(value)}</dd>
                  </div>
                ))}
              </dl>
            </section>

            <section aria-label={t('cmp.links_count', { n: links.length })} style={{ marginTop: 20 }}>
              <h3 style={{ margin: '0 0 8px' }}>{t('cmp.links_count', { n: links.length })}</h3>
              {links.length === 0 ? <DataState kind="empty" reason={t('g.no_data')} /> : (
                <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 10 }}>
                  {links.map((link, index) => {
                    const samples = Array.isArray(link.sample) ? link.sample : [];
                    return (
                      <li key={`${link.toEntity}:${link.fk || index}:${index}`}>
                        <strong>{entityLinkLabel(link, lang)}</strong>{' '}
                        <span>({formatApiNumber(Number(link.total) || 0)})</span>
                        {samples.length > 0 && (
                          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                            {samples.map((sample) => (
                              <li key={sample.id}>
                                {onNavigate ? (
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-sm"
                                    onClick={() => navigateEntity(link.toEntity, sample.id)}
                                    data-testid="object-drawer-link"
                                    data-entity-type={link.toEntity}
                                    data-entity-id={sample.id}
                                  >
                                    {formatEntityValue(sample.title ?? `#${sample.id}`)}
                                  </button>
                                ) : formatEntityValue(sample.title ?? `#${sample.id}`)}
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section aria-label={t('exec.view_history')} style={{ marginTop: 20 }}>
              <h3 style={{ margin: '0 0 8px' }}>{t('exec.view_history')}</h3>
              {history.length === 0 ? <DataState kind="empty" reason={t('g.no_data')} /> : (
                <ol style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 8 }}>
                  {history.map((entry) => (
                    <li key={entry.id ?? `${entry.recorded_at || entry.created_at}-${entry.action}`}>
                      <strong>{formatEntityValue(entry.action)}</strong>
                      {entry.user_name ? <> · {formatEntityValue(entry.user_name)}</> : null}
                      <div><small>{formatEntityValue(entry.recorded_at || entry.created_at)}</small></div>
                      {entry.note ? <div style={{ overflowWrap: 'anywhere' }}>{formatEntityValue(entry.note)}</div> : null}
                    </li>
                  ))}
                </ol>
              )}
            </section>

            {lineageType ? (
              <section aria-label={lineageHeading} style={{ marginTop: 20 }} data-testid="object-drawer-lineage">
                <h3 style={{ margin: '0 0 8px' }}>{lineageHeading}</h3>
                {lineageResource.loading ? <DataState kind="loading" /> : null}
                {!lineageResource.loading && lineageResource.error ? (
                  <DataState kind="error" reason={lineageResource.error.message} requestId={lineageResource.error.requestId} retry={lineageResource.reload} />
                ) : null}
                {!lineageResource.loading && !lineageResource.error && lineageResource.data?.nodes?.length ? (
                  <LineageView
                    graph={lineageResource.data}
                    onOpenNode={handleOpenLineageNode}
                  />
                ) : null}
                {!lineageResource.loading && !lineageResource.error && !lineageResource.data?.nodes?.length ? (
                  <DataState kind="empty" reason={t('g.no_data')} />
                ) : null}
              </section>
            ) : null}
          </>
        ) : null}
      </aside>
    </div>
  );
}
