import { t, useLang } from '../i18n/index.js';

const LABELS = {
  RECORDED: 'metrics.source.RECORDED',
  DERIVED: 'metrics.source.DERIVED',
  USER_ENTERED: 'metrics.source.USER_ENTERED',
  ASSUMED: 'metrics.source.ASSUMED',
  DEMO: 'metrics.source.DEMO',
  MODEL: 'metrics.answer_source.model',
  DETERMINISTIC: 'metrics.answer_source.deterministic',
  MOCK: 'metrics.answer_source.mock',
  RETRIEVED_SOURCES: 'metrics.answer_source.retrieved_sources',
  NO_DATA: 'metrics.answer_source.no_data',
};

export default function SourceBadge({ source, detail }) {
  useLang();
  const code = String(source || 'RECORDED').toUpperCase();
  const label = LABELS[code] ? t(LABELS[code]) : t('metrics.source.RECORDED');
  return <span className="badge source-badge" title={detail || t('metrics.source_detail')}>{label}</span>;
}
