import { useState } from 'react';
import { legalTemplates } from '../api/index.js';
import DataState from '../components/DataState.jsx';
import { toast } from '../components/toast.js';
import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { t, useLang } from '../i18n/index.js';
import { formatApiDay, todayLocal } from '../utils/datetime.js';

export default function LegalTemplates() {
  useLang();
  const [code, setCode] = useState('');
  const [regime, setRegime] = useState('post_2026_07');
  const [titleVi, setTitleVi] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(() => todayLocal());
  const [sourceRef, setSourceRef] = useState('');
  const [bodyTemplate, setBodyTemplate] = useState('');
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [opinions, setOpinions] = useState({});

  const listRes = useAsyncResource(
    'governance-legal-templates',
    () => legalTemplates.list({ limit: 100 }),
    { rows: [], total: 0 },
  );

  const rows = listRes.data?.rows || [];

  const handleCreate = async (e) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    try {
      await legalTemplates.create({
        code: code.trim(),
        regime,
        title_vi: titleVi.trim(),
        effective_from: effectiveFrom,
        source_ref: sourceRef.trim() || null,
        body_template: bodyTemplate.trim() || null,
      });
      toast.success(t('legal.toast_created'));
      setCode('');
      setTitleVi('');
      setSourceRef('');
      setBodyTemplate('');
      listRes.reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setCreating(false);
    }
  };

  const transition = async (row, nextStatus, includeOpinion = false) => {
    if (busyId) return;
    const opinion = (opinions[row.id] ?? row.lawyer_opinion_ref ?? '').trim();
    if (includeOpinion && !opinion) {
      toast.error(t('legal.err_opinion_required'));
      return;
    }
    setBusyId(row.id);
    try {
      await legalTemplates.update(row.id, {
        status: nextStatus,
        ...(includeOpinion ? { lawyer_opinion_ref: opinion } : {}),
      });
      toast.success(t('legal.toast_updated'));
      listRes.reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="legal-templates-page" data-testid="legal-templates-page">
      <div className="gate-banner" role="note" style={{ marginBottom: 16 }}>
        <p style={{ margin: 0 }}>{t('legal.gate_notice')}</p>
      </div>

      <section className="section" style={{ marginBottom: 20 }}>
        <h2>{t('legal.create_title')}</h2>
        <form onSubmit={handleCreate} data-testid="legal-template-create-form" style={{ display: 'grid', gap: 10, maxWidth: 680 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
            <label>
              <span>{t('legal.code')}</span>
              <input
                required
                maxLength={100}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                data-testid="legal-input-code"
              />
            </label>
            <label>
              <span>{t('legal.regime')}</span>
              <select value={regime} onChange={(e) => setRegime(e.target.value)} data-testid="legal-input-regime">
                <option value="post_2026_07">{t('legal.regime_post')}</option>
                <option value="pre_2026_07">{t('legal.regime_pre')}</option>
              </select>
            </label>
            <label>
              <span>{t('legal.effective_from')}</span>
              <input
                required
                type="date"
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
                data-testid="legal-input-effective"
              />
            </label>
          </div>
          <label>
            <span>{t('legal.title_vi')}</span>
            <input required value={titleVi} onChange={(e) => setTitleVi(e.target.value)} data-testid="legal-input-title" />
          </label>
          <label>
            <span>{t('legal.source_ref')}</span>
            <input value={sourceRef} onChange={(e) => setSourceRef(e.target.value)} data-testid="legal-input-source" />
          </label>
          <label>
            <span>{t('legal.body_template')}</span>
            <textarea rows={3} value={bodyTemplate} onChange={(e) => setBodyTemplate(e.target.value)} data-testid="legal-input-body" />
          </label>
          <div>
            <button type="submit" className="btn" disabled={creating} data-testid="legal-create-btn">
              {t('legal.create_btn')}
            </button>
          </div>
        </form>
      </section>

      <section className="section">
        <h2>{t('legal.list_title')}</h2>
        {listRes.error ? (
          <DataState kind="error" reason={listRes.error.message} requestId={listRes.error.requestId} retry={listRes.reload} />
        ) : listRes.loading && rows.length === 0 ? (
          <DataState kind="loading" />
        ) : rows.length === 0 ? (
          <DataState kind="empty" reason={t('legal.empty')} />
        ) : (
          <div className="data-table">
            <div className="data-table-body">
              <table data-testid="legal-templates-table">
                <thead>
                  <tr>
                    <th scope="col">{t('legal.code')}</th>
                    <th scope="col">{t('legal.regime')}</th>
                    <th scope="col" className="num">{t('legal.version')}</th>
                    <th scope="col">{t('legal.title_vi')}</th>
                    <th scope="col">{t('legal.effective_from')}</th>
                    <th scope="col">{t('legal.scope')}</th>
                    <th scope="col">{t('pay.lbl_status')}</th>
                    <th scope="col">{t('legal.opinion_ref')}</th>
                    <th scope="col">{t('legal.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const isNational = row.tenant_id == null;
                    const busy = busyId === row.id;
                    const opinionVal = opinions[row.id] ?? row.lawyer_opinion_ref ?? '';
                    const stKey = `legal.status.${row.status}`;
                    const statusText = t(stKey) === stKey ? row.status : t(stKey);
                    const regimeText = row.regime === 'pre_2026_07'
                      ? t('legal.regime_pre')
                      : row.regime === 'post_2026_07'
                        ? t('legal.regime_post')
                        : row.regime;
                    return (
                      <tr key={row.id} data-testid={`legal-row-${row.id}`}>
                        <td><code>{row.code}</code></td>
                        <td>{regimeText}</td>
                        <td className="num">{`v${row.version}`}</td>
                        <td>{row.title_vi}</td>
                        <td>{row.effective_from ? formatApiDay(row.effective_from) : t('g.no_data')}</td>
                        <td>{isNational ? t('legal.scope_national') : t('legal.scope_tenant')}</td>
                        <td><span className={`badge workflow-${row.status}`}>{statusText}</span></td>
                        <td>
                          {!isNational && row.status === 'DRAFT' ? (
                            <input
                              type="text"
                              value={opinionVal}
                              placeholder={t('legal.opinion_placeholder')}
                              onChange={(e) => setOpinions((prev) => ({ ...prev, [row.id]: e.target.value }))}
                              data-testid={`legal-opinion-${row.id}`}
                              style={{ minWidth: 160 }}
                            />
                          ) : (
                            row.lawyer_opinion_ref || t('g.no_data')
                          )}
                        </td>
                        <td>
                          {isNational ? (
                            <span className="meta">{t('legal.scope_national')}</span>
                          ) : (
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              {row.status === 'DRAFT' && (
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  disabled={busy}
                                  data-testid={`legal-review-${row.id}`}
                                  onClick={() => transition(row, 'LAWYER_REVIEWED', true)}
                                >
                                  {t('legal.action_review')}
                                </button>
                              )}
                              {row.status === 'LAWYER_REVIEWED' && (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  disabled={busy}
                                  data-testid={`legal-publish-${row.id}`}
                                  onClick={() => transition(row, 'ACTIVE')}
                                >
                                  {t('legal.action_publish')}
                                </button>
                              )}
                              {row.status !== 'RETIRED' && (
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  disabled={busy}
                                  data-testid={`legal-retire-${row.id}`}
                                  onClick={() => transition(row, 'RETIRED')}
                                >
                                  {t('legal.action_retire')}
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
