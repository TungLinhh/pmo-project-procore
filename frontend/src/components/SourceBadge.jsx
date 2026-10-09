import { t, useLang } from '../i18n/index.js';

const LABELS = {
  RECORDED: 'metrics.source.RECORDED',
  DERIVED: 'metrics.source.DERIVED',
  USER_ENTERED: 'metrics.source.USER_ENTERED',
  ASSUMED: 'metrics.source.ASSUMED',
  DEMO: 'metrics.source.DEMO',
  UNKNOWN: 'metrics.source.UNKNOWN',
  MODEL: 'metrics.answer_source.model',
  DETERMINISTIC: 'metrics.answer_source.deterministic',
  MOCK: 'metrics.answer_source.mock',
  RETRIEVED_SOURCES: 'metrics.answer_source.retrieved_sources',
  NO_DATA: 'metrics.answer_source.no_data',
};

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

// T18: nguồn thiếu/lạ → UNKNOWN xám + reason, KHÔNG BAO GIỜ gán RECORDED giả.
export default function SourceBadge({ source, detail }) {
  useLang();
  const raw = source == null || String(source).trim() === '' ? 'UNKNOWN' : String(source).toUpperCase();
  const code = hasOwn(LABELS, raw) ? raw : 'UNKNOWN';
  const label = t(LABELS[code]);
  const title = detail || (code === 'UNKNOWN' ? t('metrics.source_unknown_detail') : t('metrics.source_detail'));
  const gray = code === 'UNKNOWN' ? { background: 'var(--c-surface-2)', color: 'var(--c-text-2)' } : undefined;
  return <span className="badge source-badge" title={title} style={gray}>{label}</span>;
}
