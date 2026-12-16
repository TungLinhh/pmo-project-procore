import { useId } from 'react';
import { useNavigate } from 'react-router-dom';
import Modal from './Modal.jsx';
import LineageView from './LineageView.jsx';
import { DataState } from './DataState.jsx';
import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { authorizedFetch } from '../api/index.js';
import { downloadUploadFile, pillarTargetsForDocType } from '../utils/source-download.js';
import { formatApiDate } from '../utils/datetime.js';
import { t, useLang } from '../i18n/index.js';

export default function UploadLineageModal({ uploadId, open, onClose }) {
  useLang();
  const nav = useNavigate();
  const titleId = useId();
  const res = useAsyncResource(
    open && uploadId ? `upload-lineage:${uploadId}` : null,
    async () => {
      const r = await authorizedFetch(`/api/lineage/by-upload/${encodeURIComponent(uploadId)}`);
      return r.json();
    },
    null,
  );

  if (!open || !uploadId) return null;
  const file = res.data?.file || null;
  const targets = file ? pillarTargetsForDocType(file.doc_type, file.project_id) : [];

  return (
    <Modal onClose={onClose} maxWidth={780} labelledBy={titleId}>
      <div className="lineage-modal" data-testid="upload-lineage-modal">
        <div className="lineage-modal-head">
          <div>
            <h2 id={titleId}>{t('prov.lineage_modal_title')}</h2>
            {file && (
              <div className="meta" style={{ marginTop: 4 }}>
                <strong>{file.relative_path || file.original_filename}</strong>
                {file.doc_type ? ` · ${file.doc_type}` : ''}
                {file.status ? ` · ${file.status}` : ''}
                {file.created_at ? ` · ${formatApiDate(file.created_at)}` : ''}
                {file.file_hash ? <> · <code>{t('prov.hash_prefix')}: {String(file.file_hash).slice(0, 12)}</code></> : null}
              </div>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {file && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => downloadUploadFile(file.id, file.original_filename)}>
                {t('prov.download_source')}
              </button>
            )}
            <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>{t('g.close')}</button>
          </div>
        </div>

        <div className="lineage-modal-body">
          {res.loading && <DataState kind="loading" />}
          {!res.loading && res.error && <DataState kind="error" reason={res.error.message} retry={res.reload} />}
          {!res.loading && !res.error && res.data && (
            <LineageView graph={res.data} emptyText={t('g.no_data')} />
          )}
        </div>

        {targets.length > 0 && (
          <div className="wizard-pillar-links" style={{ marginTop: 14 }}>
            <span className="meta" style={{ fontWeight: 600 }}>{t('prov.open_updated_pillars')}:</span>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
              {targets.map((item) => (
                <button key={item.to} type="button" className="btn btn-secondary btn-sm"
                  onClick={() => { onClose(); nav(item.to); }}>
                  {t(item.labelKey)} →
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
