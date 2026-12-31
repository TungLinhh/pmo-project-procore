// Review queue: staged batch files → classification → confirm (wizard configure) → commit.
// Lists every file_uploads row with its classification; ambiguous/unknown rows
// get one-click confirm that delegates to the existing wizard configure flow.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { usePermission } from '../hooks/usePermission.js';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { authorizedFetch, uploads, projects as apiProjects, getToken } from '../api/index.js';
import UploadWizard from '../components/UploadWizard.jsx';
import UploadLineageModal from '../components/UploadLineageModal.jsx';
import { pillarTargetsForDocType } from '../utils/source-download.js';
import { toast } from '../components/toast.js';
import { t, th, useLang } from '../i18n/index.js';
const BASE = '/api';
function req(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  return authorizedFetch(`${BASE}${path}`, { ...opts, headers }).then(async r => {
    const j = await r.json().catch(() => ({ error: r.statusText }));
    if (!r.ok) {
      // T39: giữ mã yêu cầu + trạng thái trên lỗi để UI hiện retry đúng.
      const err = new Error(j.error || t('rq.error_request_failed'));
      err.status = r.status;
      err.requestId = r.headers.get('X-Request-ID') || j.request_id;
      throw err;
    }
    return j;
  });
}

const reviewApi = {
  list: () => req('/uploads/review'),
  classify: (ids) => req('/upload/classify', { method: 'POST', body: JSON.stringify(ids?.length ? { upload_ids: ids } : {}) }),
};

export default function ReviewQueue() {
  useLang();
  const canUpload = usePermission('file_upload', 'write');
  const [selectedProjectId] = useProjectSelection();
  const [busy, setBusy] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [lineageUploadId, setLineageUploadId] = useState(null);
  const [filter, setFilter] = useState('needs-review');
  const [confirmId, setConfirmId] = useState(null);
  const [confirmForm, setConfirmForm] = useState({ project_id: '', doc_type: '' });
  const [newProjOpen, setNewProjOpen] = useState(false);
  const [newProj, setNewProj] = useState({ code: '', name_vi: '' });
  const [rowsView, setRowsView] = useState({}); // uploadId -> {loading, rows, error}
  const [rowsLimit, setRowsLimit] = useState({}); // uploadId -> số dòng đang xem trước
  const PREVIEW = 50;

  async function createProjectInline() {
    if (!newProj.code.trim()) { toast.error(t('rq.err_need_code')); return; }
    try {
      const p = await uploads.createProject({ code: newProj.code.trim(), name_vi: newProj.name_vi.trim() || newProj.code.trim() });
      setProjects(prev => [...prev, p]);
      setConfirmForm(f => ({ ...f, project_id: p.id }));
      setNewProjOpen(false);
      setNewProj({ code: '', name_vi: '' });
      toast.success(t('rq.created_project') + p.code);
    } catch (e) { toast.error(t('rq.err_create_project') + e.message); }
  }

  const review = useAsyncResource('review-queue', async () => {
      const [d, projects] = await Promise.all([reviewApi.list(), apiProjects.list().catch(() => [])]);
      // Phản hồi là object `{rows, skipped_no_access, has_more, …}`, không phải mảng
      // thô. `Array.isArray(d) ? d : []` âm thầm biến hàng đợi thành **trống** khi
      // hình dạng đổi — cùng lớp lỗi "suy giảm im lặng" mà `NotificationCenter` từng mắc.
      // Giờ đọc `rows` và **hiện** số dòng bị ẩn vì thiếu quyền, vì server quét theo lô
      // tới khi đủ dòng nhìn thấy: nếu không báo, người dùng tưởng hàng đợi trống.
      return { rows: Array.isArray(d?.rows) ? d.rows : [], projects, skipped: Number(d?.skipped_no_access) || 0, hasMore: d?.has_more === true };
  }, { rows: [], projects: [], skipped: 0, hasMore: false });
  const { rows, projects, skipped, hasMore } = review.data;
  const loading = review.loading;
  const load = review.reload;
  const setProjects = (update) => review.setData(current => ({ ...current, projects: typeof update === 'function' ? update(current.projects) : update }));

  async function classifyAll() {
    setBusy(true);
    try {
      const staged = rows.filter(r => r.status === 'STAGED').map(r => r.id);
      const r = await reviewApi.classify(staged.length ? staged : undefined);
      toast.success(t('rq.toast_classified', { n: r.classified }));
      load();
    } catch (e) { toast.error(t('rq.err_classify') + e.message); }
    finally { setBusy(false); }
  }

  async function downloadSource(id, name) {
    // T39: giữ tải nguồn gốc (multipart/file gốc) — lỗi hiện mã yêu cầu.
    try {
      const r = await authorizedFetch(`${BASE}/uploads/${id}/download`, { headers: { Authorization: `Bearer ${getToken()}` } });
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name || `upload-${id}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    } catch (e) { toast.error(t('rq.err_load') + e.message + (e.requestId ? ` [${e.requestId}]` : '')); }
  }

  async function confirmRow(id) {
    if (!confirmForm.project_id || !confirmForm.doc_type) { toast.error(t('rq.pick_project_doc_type')); return; }
    setBusy(true);
    try {
      const r = await uploads.wizard.configure(id, { project_id: Number(confirmForm.project_id), doc_type: confirmForm.doc_type });
      if (r.error) throw new Error(r.error);
      toast.success(t('rq.toast_configured', { n: r.total_rows }));
      setConfirmId(null);
      load();
    } catch (e) { toast.error(t('rq.err_confirm') + e.message); }
    finally { setBusy(false); }
  }

  async function toggleRows(id, retry = false) {
    if (rowsView[id]?.rows || (rowsView[id]?.error && !retry)) {
      setRowsView(v => { const n = { ...v }; delete n[id]; return n; });
      return;
    }
    setRowsView(v => ({ ...v, [id]: { loading: true } }));
    try {
      const d = await req(`/uploads/${id}/rows`);
      setRowsView(v => ({ ...v, [id]: { rows: d.rows || [] } }));
    } catch (e) {
      setRowsView(v => ({ ...v, [id]: { error: { message: e.message, requestId: e.requestId || e.status } } }));
    }
  }

  async function commitRow(id) {
    setBusy(true);
    try {
      const r = await uploads.wizard.commit(id);
      if (r.error) throw new Error(r.error);
      toast.success(t('rq.toast_committed', { status: r.status }));
      load();
    } catch (e) { toast.error(t('rq.err_commit') + e.message); }
    finally { setBusy(false); }
  }

  const inFilter = (r, f) => {
    if (f === 'all') return true;
    if (f === 'needs-review') return ['STAGED', 'CONFIGURED'].includes(r.status) && (!r.classification || r.classification.family === 'unknown');
    if (f === 'staged') return ['STAGED', 'CONFIGURED'].includes(r.status);
    if (f === 'skipped') return (r.status || '').startsWith('SKIPPED');
    if (f === 'done') return ['SUCCESS', 'PARTIAL', 'FAILED'].includes(r.status);
    return true;
  };
  const countFor = (f) => rows.filter(r => inFilter(r, f)).length;
  const visible = rows.filter(r => inFilter(r, filter));

  return (
    <div>
      {review.error && <p role="alert">{t('rq.err_load')}{review.error.message} <button onClick={load}>{t('rq.btn_refresh')}</button></p>}
      <div className="page-header">
        <div>
          <h1>{t('rq.h1')}</h1>
          <div className="meta">{rows.length} files · {rows.filter(r => r.status === 'STAGED').length} staged · {rows.filter(r => (r.status || '').startsWith('SKIPPED')).length} skipped</div>
        </div>
        <div className="page-header-right">
          {canUpload && (
            <button className="btn" data-testid="review-open-upload" onClick={() => setUploadOpen(true)}>
              + {t('rq.upload_new_btn')}
            </button>
          )}
          <button className="btn btn-secondary" data-testid="classify-staged" onClick={classifyAll} disabled={busy}>{t('rq.btn_classify')}</button>
          <button className="btn btn-secondary" onClick={load} disabled={loading}>{t('rq.btn_refresh')}</button>
        </div>
      </div>

      {!canUpload && (
        <div className="section" style={{ marginBottom: 12, padding: '10px 14px' }}>
          <span className="meta">{t('rq.ceo_audit_note')}</span>
        </div>
      )}

      {skipped > 0 && (
        // Không báo thì hàng đợi trông **rỗng** trong khi thực ra chỉ là không có quyền
        // xem những dòng đó. Server quét theo lô tới khi đủ `limit` dòng nhìn thấy, nên
        // con số này là số dòng bị bỏ trong lần quét vừa rồi.
        <div className="empty" style={{ marginBottom: 12 }}>
          {t('rq.hidden_no_access', { count: skipped })}
        </div>
      )}
      {hasMore && !skipped && (
        <div className="meta" style={{ marginBottom: 8 }}>{t('rq.has_more')}</div>
      )}

      <div className="filter-bar">
        <label htmlFor="review-filter">{t('rq.filter')}</label>
        <select id="review-filter" data-testid="review-filter" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="needs-review">{t('rq.filter_needs_review')} ({countFor('needs-review')})</option>
          <option value="staged">{t('rq.filter_staged')} ({countFor('staged')})</option>
          <option value="skipped">{t('rq.filter_skipped')} ({countFor('skipped')})</option>
          <option value="done">{t('rq.filter_done')} ({countFor('done')})</option>
          <option value="all">{t('rq.filter_all')} ({countFor('all')})</option>
        </select>
      </div>

      {visible.length < rows.length && (
        // Mặc định "Cần review" ẩn file vừa ghi xong; không có lối thoát thì
        // người dùng vừa commit xong tưởng dữ liệu biến mất.
        <div className="meta" data-testid="review-filter-hint" style={{ marginBottom: 8 }}>
          {t('rq.filter_hidden', { count: rows.length - visible.length })}{' '}
          <button type="button" className="btn-text" onClick={() => setFilter('all')}>{t('rq.filter_show_all')}</button>
        </div>
      )}

      <div className="data-table">
        {loading ? <div className="empty">{t('g.loading')}</div> :
          visible.length === 0 ? <div className="empty">{rows.length ? t('rq.no_match_filter') : t('rq.empty')}</div> :
          visible.map(r => {
            const c = r.classification || {};
            return (
              <div key={r.id} data-testid="upload-review-row" data-upload-id={r.id} style={{ padding: '10px 14px', borderBottom: '1px solid var(--c-border)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{r.relative_path || r.original_filename}</div>
                    <div style={{ fontSize: 11, color: 'var(--c-text-2)' }}>
                      {c.family || '—'}{c.zone ? ` · zone ${c.zone}` : ''}{c.summary ? ' · rollup' : ''} · {r.expected_doc_type || t('rq.no_doc_type')} · {r.project_code || t('rq.no_project')}
                    </div>
                    {r.skip_reason && <div style={{ fontSize: 11, color: 'var(--c-watch)' }}>{t('rq.skipped_prefix')}{r.skip_reason}</div>}
                    {c.reason && <div style={{ fontSize: 11, color: 'var(--c-text-3)' }}>{t('rq.predicted_prefix')}{c.reason} ({c.confidence})</div>}
                    {r.report_summary && (r.report_summary.error_items?.length > 0 || r.report_summary.duplicate_rows?.length > 0) && (
                      <details data-testid="review-dlq-details" style={{ marginTop: 6, fontSize: 12 }}>
                        <summary style={{ cursor: 'pointer', color: 'var(--c-watch)', fontWeight: 600 }}>
                          {t('rq.dlq_title')}
                          {r.report_summary.error_items?.length > 0 ? ` · ${t('rq.dlq_errors_count', { n: r.report_summary.error_items.length })}` : ''}
                          {r.report_summary.duplicate_rows?.length > 0 ? ` · ${t('rq.dlq_dups_count', { n: r.report_summary.duplicate_rows.length })}` : ''}
                        </summary>
                        <div style={{ marginTop: 6, display: 'grid', gap: 6 }}>
                          {r.report_summary.error_items?.length > 0 && (
                            <div>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                style={{ marginBottom: 6 }}
                                onClick={() => {
                                  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
                                  const csv = [
                                    ['sheet', 'row', 'ref', 'reason'].join(','),
                                    ...r.report_summary.error_items.map((it) => [esc(it.sheet), esc(it.row), esc(it.ref), esc(it.error || it.message)].join(',')),
                                  ].join('\n');
                                  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
                                  const url = URL.createObjectURL(blob);
                                  const a = document.createElement('a');
                                  a.href = url;
                                  a.download = `dlq-upload-${r.id}.csv`;
                                  a.click();
                                  URL.revokeObjectURL(url);
                                }}
                              >
                                {t('rq.dlq_export_csv')}
                              </button>
                              <div style={{ overflowX: 'auto' }}>
                                <table className="wizard-preview-table">
                                  <thead>
                                    <tr>
                                      <th scope="col">{t('rq.dlq_sheet')}</th>
                                      <th scope="col">{t('rq.dlq_row')}</th>
                                      <th scope="col">{t('rq.dlq_ref')}</th>
                                      <th scope="col">{t('rq.dlq_reason')}</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {r.report_summary.error_items.map((it, idx) => (
                                      <tr key={idx}>
                                        <td>{it.sheet || '—'}</td>
                                        <td>{it.row ?? '—'}</td>
                                        <td>{it.ref || '—'}</td>
                                        <td>{it.error || it.message || '—'}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          )}
                          {r.report_summary.duplicate_rows?.length > 0 && (
                            <div className="meta">
                              {t('rq.dlq_dups_count', { n: r.report_summary.duplicate_rows.length })}:{' '}
                              {r.report_summary.duplicate_rows.slice(0, 8).map((d) => `${d.ref || '?'} (${d.sheet || ''}#${d.row ?? '?'})`).join(', ')}
                            </div>
                          )}
                        </div>
                      </details>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className="badge">{r.status}</span>
                    {['STAGED', 'CONFIGURED'].includes(r.status) && confirmId !== r.id && (
                      <button className="btn btn-secondary" onClick={() => { setConfirmId(r.id); setNewProjOpen(false); setConfirmForm({ project_id: r.project_id || '', doc_type: r.expected_doc_type || '' }); }} data-testid="confirm-upload">{t('g.confirm')}</button>
                    )}
                    {r.status === 'CONFIGURED' && (
                      <button className="btn" data-testid="commit-upload" onClick={() => commitRow(r.id)} disabled={busy}>{t('g.commit')}</button>
                    )}
                    <button className="btn btn-secondary" data-testid="download-source" onClick={() => downloadSource(r.id, r.original_filename)} title={t('rq.download_source_title')}>{t('rq.download_source')}</button>
                    {['SUCCESS', 'PARTIAL'].includes(r.status) && (
                      <>
                        <button className="btn btn-secondary" data-testid="review-view-lineage" onClick={() => setLineageUploadId(r.id)}>
                          {t('rq.view_lineage')}
                        </button>
                        {r.project_id && pillarTargetsForDocType(r.expected_doc_type, r.project_id)[0] && (
                          <Link className="btn btn-secondary" to={pillarTargetsForDocType(r.expected_doc_type, r.project_id)[0].to}>
                            {t('rq.open_pillar')} →
                          </Link>
                        )}
                        <button className="btn btn-secondary" onClick={() => toggleRows(r.id)} disabled={!!rowsView[r.id]?.loading}>
                          {rowsView[r.id]?.rows ? t('rq.hide_rows') : t('rq.view_rows')}
                        </button>
                      </>
                    )}
                  </div>
                </div>
                {confirmId === r.id && (
                  <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    {!newProjOpen ? (
                      <>
                        <select data-testid="confirm-project" value={confirmForm.project_id} onChange={e => setConfirmForm({ ...confirmForm, project_id: e.target.value })}>
                          <option value="">-- project --</option>
                          {projects.map(p => <option key={p.id} value={p.id}>{p.code}</option>)}
                        </select>
                        <button className="btn-text" onClick={() => setNewProjOpen(true)}>{t('rq.btn_new_project')}</button>
                      </>
                    ) : (
                      <>
                        <input placeholder="Code (vd: CT-2026-01)" value={newProj.code} onChange={e => setNewProj({ ...newProj, code: e.target.value })} style={{ width: 200 }} />
                        <input placeholder={t('rq.name_optional')} value={newProj.name_vi} onChange={e => setNewProj({ ...newProj, name_vi: e.target.value })} style={{ width: 200 }} />
                        <button className="btn" onClick={createProjectInline} disabled={busy}>{t('g.create')}</button>
                        <button className="btn-text" onClick={() => setNewProjOpen(false)}>{t('g.cancel')}</button>
                      </>
                    )}
                    <input data-testid="confirm-doc-type" placeholder="doc_type" value={confirmForm.doc_type} onChange={e => setConfirmForm({ ...confirmForm, doc_type: e.target.value })} style={{ width: 180 }} />
                    <button data-testid="confirm-configure" className="btn" onClick={() => confirmRow(r.id)} disabled={busy}>{t('rq.btn_configure')}</button>
                    <button className="btn btn-secondary" onClick={() => { setConfirmId(null); setNewProjOpen(false); }}>{t('g.cancel')}</button>
                  </div>
                )}
                {rowsView[r.id] && (
                  <div style={{ marginTop: 8, overflowX: 'auto' }}>
                    {rowsView[r.id].loading && <div style={{ fontSize: 12 }}>{t('rq.loading_rows')}</div>}
                    {rowsView[r.id].error && <div style={{ fontSize: 12, color: 'var(--c-text-2)' }} role="alert">{rowsView[r.id].error.message}{rowsView[r.id].error.requestId ? ` [${rowsView[r.id].error.requestId}]` : ''} <button className="btn-text" onClick={() => toggleRows(r.id, true)}>{t('rq.btn_refresh')}</button></div>}
                    {rowsView[r.id].rows && (() => {
                      // Trước đây cắt im lặng ở 50 dòng: file 5.000 dòng trông y
                      // hệt file 50 dòng. Giờ nói rõ đang xem trước bao nhiêu
                      // trên tổng bao nhiêu và cho mở thêm từng lô.
                      const allRows = rowsView[r.id].rows;
                      const limit = rowsLimit[r.id] || PREVIEW;
                      const shown = allRows.slice(0, limit);
                      return (<>
                        <div className="meta" data-testid="review-rows-count" style={{ marginBottom: 4 }}>
                          {t('rq.rows_preview', { shown: shown.length, total: allRows.length })}
                        </div>
                        <table className="wizard-preview-table">
                          <thead><tr><th scope="col">{th('Sheet')}</th><th scope="col">#</th><th scope="col">C1</th><th scope="col">C2</th><th scope="col">C3</th><th scope="col">C4</th><th scope="col">C5</th><th scope="col">C6</th></tr></thead>
                          <tbody>
                            {shown.map((g, i) => (
                              <tr key={i}>
                                <td style={{ fontSize: 11 }}>{g.source_sheet}</td>
                                <td>{g.ordinal}</td>
                                {[g.col_1, g.col_2, g.col_3, g.col_4, g.col_5, g.col_6].map((c, j) => (
                                  <td key={j} style={{ fontSize: 11, maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c ?? ''}</td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {shown.length < allRows.length && (
                          <button type="button" className="btn-text" data-testid="review-rows-more"
                            onClick={() => setRowsLimit(v => ({ ...v, [r.id]: limit + PREVIEW }))}>
                            {t('rq.rows_show_more')}
                          </button>
                        )}
                      </>);
                    })()}
                  </div>
                )}
              </div>
            );
          })}
      </div>
      <UploadWizard
        open={uploadOpen}
        defaultProjectId={selectedProjectId || undefined}
        onClose={() => { setUploadOpen(false); load(); }}
      />
      <UploadLineageModal
        uploadId={lineageUploadId}
        open={Boolean(lineageUploadId)}
        onClose={() => setLineageUploadId(null)}
      />
    </div>
  );
}
