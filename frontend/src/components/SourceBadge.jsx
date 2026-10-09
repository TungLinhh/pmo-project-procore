import { t, useLang } from '../i18n/index.js';

const LABELS = {
  RECORDED: 'metrics.source.RECORDED',
  DERIVED: 'metrics.source.DERIVED',
  USER_ENTERED: 'metrics.source.USER_ENTERED',
  ASSUMED: 'metrics.source.ASSUMED',
  DEMO: 'metrics.source.DEMO',
};

export default function SourceBadge({ source, detail }) {
  useLang();
  const code = String(source || 'RECORDED').toUpperCase();
  const label = LABELS[code] ? t(LABELS[code]) : t('metrics.source.RECORDED');
  return <span className="badge source-badge" title={detail || t('metrics.source_detail')}>{label}</span>;
}
