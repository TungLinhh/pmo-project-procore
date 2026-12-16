import { ICON } from '../icons.jsx';
import { t, useLang } from '../i18n/index.js';
import { downloadUploadFile } from '../utils/source-download.js';

export default function SourceFilePill({ file, onInspect, compact = false }) {
  useLang();
  if (!file?.upload_id) return null;
  const shortHash = file.file_hash ? String(file.file_hash).slice(0, 8) : '';
  const sheets = Array.isArray(file.source_sheets) && file.source_sheets.length
    ? file.source_sheets.join(', ')
    : file.source_sheet || '';

  return (
    <div className={`source-file-pill${compact ? ' is-compact' : ''}`} data-testid={`source-file-pill-${file.upload_id}`}>
      <div className="source-file-pill-main">
        <span className="source-file-pill-icon" aria-hidden="true"><ICON.audit size={14} /></span>
        <div className="source-file-pill-info">
          <strong className="source-file-pill-name" title={file.relative_path || file.filename}>
            {file.relative_path || file.filename || `#${file.upload_id}`}
          </strong>
          <div className="source-file-pill-meta">
            {sheets ? <span>{t('prov.sheet_prefix')}: {sheets}</span> : null}
            {shortHash ? <code>{t('prov.hash_prefix')}: {shortHash}</code> : null}
            {file.record_count != null ? <span>{t('prov.rows_matched', { n: file.record_count })}</span> : null}
          </div>
        </div>
      </div>
      <div className="source-file-pill-actions">
        {onInspect ? (
          <button type="button" className="btn btn-secondary btn-sm" data-testid={`source-inspect-${file.upload_id}`}
            onClick={() => onInspect(file.upload_id, file)}>
            {t('prov.view_lineage')}
          </button>
        ) : null}
        <button type="button" className="btn btn-secondary btn-sm" data-testid={`source-download-${file.upload_id}`}
          onClick={() => downloadUploadFile(file.upload_id, file.filename)}>
          {t('prov.download_source')}
        </button>
      </div>
    </div>
  );
}
