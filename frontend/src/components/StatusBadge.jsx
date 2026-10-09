import { useLang } from '../i18n/index.js';

const CLASSES = {
  ON_TRACK: 'health-ON_TRACK',
  HEALTHY: 'health-ON_TRACK',
  WARNING: 'health-WARNING',
  CRITICAL: 'health-CRITICAL',
  DELAYED: 'health-CRITICAL',
  NO_DATA: 'health-UNKNOWN',
};

export default function StatusBadge({ label, status, title }) {
  useLang();
  return <span className={`badge ${CLASSES[String(status || '').toUpperCase()] || 'health-UNKNOWN'}`} title={title}>{label}</span>;
}
