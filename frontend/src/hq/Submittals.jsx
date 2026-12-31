// Hồ sơ trình duyệt (submittal v2) — một chuỗi bản sửa, nhiều cấp duyệt.
//
// Khác màn "Bản vẽ shop" cũ: trạng thái được suy ra từ **lượt duyệt của bản sửa
// hiện tại**, không phải từ 5 cột `bql_l1..l5`. Nhờ vậy cùng một màn hình dùng
// được cho bản vẽ, vật tư, biện pháp thi công, RFI, mẫu và as-built.
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAsyncResource, useKeyedState } from '../hooks/useAsyncResource.js';
import { submittals, projects, defaultProjectId } from '../api/index.js';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { usePermission } from '../hooks/usePermission.js';
import { t, useLang } from '../i18n/index.js';
import { formatApiDay } from '../utils/datetime.js';
import { workflowBadge } from '../utils/status-tone.js';
import PageShell from '../components/PageShell.jsx';
import DataState from '../components/PageState.jsx';
import Modal from '../components/Modal.jsx';
import ApprovalTrail from '../components/ApprovalTrail.jsx';
import UploadWizard from '../components/UploadWizard.jsx';
import { ICON } from '../icons.jsx';
import { toast } from '../components/toast.js';

const PAGE_SIZE = 20;
const TYPES = ['SHOP_DRAWING', 'MATERIAL', 'METHOD_STATEMENT', 'RFI', 'SAMPLE', 'MOCKUP', 'AS_BUILT'];
const STATUSES = ['DRAFT', 'INTERNAL_REVIEW', 'SUBMITTED', 'REVIEWING', 'APPROVED', 'APPROVED_WITH_COMMENTS', 'REJECTED', 'IFC', 'AS_BUILT', 'VOID'];
const REVISABLE = new Set(['DRAFT', 'INTERNAL_REVIEW', 'SUBMITTED', 'REVIEWING', 'REJECTED', 'APPROVED_WITH_COMMENTS']);
const REVIEWABLE = new Set(['SUBMITTED', 'REVIEWING']);

function label(kind, value) {
  const key = `subm.${kind}.${value}`;
  const text = t(key);
  return text === key ? value : text;
}

function StatusBadge({ status }) {
  return <span className={workflowBadge(status)}>{label('status', status)}</span>;
}

const emptyCreate = { type: 'SHOP_DRAWING', code: '', title_vi: '', required_levels: 1 };

export default function Submittals() {
  useLang();
  const canWrite = usePermission('shop', 'write');
  const canApprove = usePermission('shop', 'approve');
  const canUpload = usePermission('file_upload', 'write');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [voidConfirming, setVoidConfirming] = useState(false);
  const [projectId, setProjectId] = useProjectSelection();
  const [projectError, setProjectError] = useState(null);
  const [searchParams] = useSearchParams();
  const deepLinked = useRef(false);
  const [status, setStatus] = useState('');
  const [type, setType] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useKeyedState(JSON.stringify([projectId, status, type, search]), 1);
  const [reload, setReload] = useState(0);
  const [knownTotal, setKnownTotal] = useState(0);

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState(emptyCreate);
  const [busy, setBusy] = useState(false);

  const [detail, setDetail] = useState(null);
  const [detailError, setDetailError] = useState(null);
  const [revisionNote, setRevisionNote] = useState('');
  const [reviewForm, setReviewForm] = useState({ level: 1, result: 'APPROVED', comment: '' });
  const [transmittalForm, setTransmittalForm] = useState({ direction: 'OUT', counterparty: '', note: '' });

  const pageCount = Math.max(1, Math.ceil((knownTotal || 0) / PAGE_SIZE));
  const safePage = Math.min(Math.max(1, page), pageCount);
  useEffect(() => {
    projects.list().then((list) => { setProjectError(null); setProjectId((current) => current || defaultProjectId(list)); })
      .catch((e) => { const err = new Error(t('shop.err_projects') + e.message); err.requestId = e.requestId; setProjectError(err); });
  }, [setProjectId]);

  const { data: { rows }, loading, error: resourceError } = useAsyncResource(
    projectId ? JSON.stringify([projectId, safePage, status, type, search, reload]) : null, async () => {
    const params = { limit: PAGE_SIZE, offset: (safePage - 1) * PAGE_SIZE };
    if (status) params.status = status;
    if (type) params.type = type;
    if (search.trim()) params.search = search.trim();
    const result = await submittals.list(projectId, params);
    setKnownTotal(result.total ?? result.rows.length);
    return { rows: result.rows, total: result.total ?? result.rows.length };
  }, { rows: [], total: 0 });
  const error = projectError || resourceError;

  async function openDetail(id) {
    setDetailError(null);
    try {
      const data = await submittals.get(id);
      setDetail(data);
      setReviewForm({
        level: Number(data.approval?.current_level) || Math.min(Number(data.required_levels) || 1, (data.reviews?.length || 0) + 1),
        result: 'APPROVED', comment: '',
      });
      setRevisionNote('');
      setTransmittalForm({ direction: 'OUT', counterparty: '', note: '' });
    } catch (e) { setDetailError(e); }
  }

  async function refreshDetail() {
    if (detail?.id) await openDetail(detail.id);
    setReload((n) => n + 1);
  }

  // Deep-link từ thông báo chuông (?submittal=<id>): mở đúng hồ sơ khi đã chọn dự án.
  useEffect(() => {
    const sid = Number(searchParams.get('submittal'));
    if (!deepLinked.current && projectId && Number.isInteger(sid) && sid > 0) {
      deepLinked.current = true;
      openDetail(sid);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, searchParams]);

  async function run(fn, successKey) {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      toast.success(t(successKey));
      await refreshDetail();
    } catch (e) {
      toast.error(t('subm.err_action') + e.message);
    } finally { setBusy(false); }
  }

  async function submitCreate(e) {
    e.preventDefault();
    if (!createForm.code.trim()) { toast.error(t('subm.code_required')); return; }
    setBusy(true);
    try {
      await submittals.create(projectId, {
        type: createForm.type,
        code: createForm.code.trim(),
        title_vi: createForm.title_vi.trim() || null,
        required_levels: Number(createForm.required_levels) || 1,
      });
      toast.success(t('subm.created'));
      setCreateOpen(false);
      setCreateForm(emptyCreate);
      setReload((n) => n + 1);
    } catch (e2) {
      toast.error(t('subm.err_create') + e2.message);
    } finally { setBusy(false); }
  }

  const mayReview = canApprove;

  return (
    <PageShell
      title={t('subm.title')}
      description={t('subm.description')}
      actions={(
        <div className="u-row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {projectId && canWrite && canUpload && (
            <button type="button" className="btn btn-secondary" data-testid="pillar-upload-btn" onClick={() => setUploadOpen(true)}>
              <ICON.upload size={14} />{t('up.import_file')}
            </button>
          )}
          {canWrite && <button className="btn btn-primary" data-testid="submittal-new" onClick={() => setCreateOpen(true)}>{t('subm.new')}</button>}
        </div>
      )}
    >
      <section className="toolbar" aria-label={t('subm.title')}>
        <input
          className="input"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('subm.search')}
          aria-label={t('subm.search')}
        />
        <select className="input" value={type} onChange={(e) => setType(e.target.value)} aria-label={t('subm.filter_type')}>
          <option value="">{t('subm.filter_type')}</option>
          {TYPES.map((item) => <option key={item} value={item}>{label('type', item)}</option>)}
        </select>
        <select className="input" value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t('subm.filter_status')}>
          <option value="">{t('subm.filter_status')}</option>
          {STATUSES.map((item) => <option key={item} value={item}>{label('status', item)}</option>)}
        </select>
      </section>

      {error && <DataState kind="error" error={projectError ? undefined : error} reason={projectError ? error.message : undefined} retry={() => setReload((n) => n + 1)} />}
      {!error && !projectId && !loading && <DataState kind="empty" reason={t('subm.need_project')} />}
      {!error && projectId && !loading && rows.length === 0 && <DataState kind="empty" reason={t('subm.empty')} />}

      {rows.length > 0 && (
        <div className="card table-scroll">
          <table className="table" data-testid="submittals-table">
            <thead>
              <tr>
                <th scope="col">{t('subm.code')}</th>
                <th scope="col">{t('subm.type')}</th>
                <th scope="col">{t('subm.name')}</th>
                <th scope="col">{t('subm.status')}</th>
                <th scope="col">{t('subm.submitter')}</th>
                <th scope="col">{t('subm.revision')}</th>
                <th scope="col">{t('subm.levels')}</th>
                <th scope="col">{t('subm.updated')}</th>
                <th scope="col">{t('subm.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.id}
                  className="clickable-row"
                  tabIndex={0}
                  data-testid="submittal-row"
                  data-status={row.status}
                  onClick={() => openDetail(row.id)}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget && e.target.closest?.('button,a,input,select,textarea')) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      openDetail(row.id);
                    }
                  }}
                >
                  <td><strong>{row.code}</strong></td>
                  <td>{label('type', row.type)}</td>
                  <td>{row.title_vi || t('g.no_data')}</td>
                  <td><StatusBadge status={row.status} /></td>
                  <td data-testid="submittal-submitter">{row.submitted_by_name || '—'}</td>
                  <td>{row.revision_count ?? 0}</td>
                  <td data-testid="submittal-levels">{Number(row.review_count || 0)}/{Number(row.required_levels || 1)}</td>
                  <td>{formatApiDay(row.updated_at)}</td>
                  <td>
                    <button type="button" className="btn btn-secondary" data-testid="submittal-open"
                      onClick={(e) => { e.stopPropagation(); openDetail(row.id); }}>
                      {t('subm.open')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pageCount > 1 && (
        <nav className="pagination" aria-label={t('subm.title')}>
          <button className="btn btn-secondary" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>{t('pag.prev')}</button>
          <span>{safePage} / {pageCount}</span>
          <button className="btn btn-secondary" disabled={safePage >= pageCount} onClick={() => setPage(safePage + 1)}>{t('pag.next')}</button>
        </nav>
      )}

      {createOpen && (
        <Modal onClose={() => setCreateOpen(false)} maxWidth={520}>
          <h2>{t('subm.new')}</h2>
          <div className="modal-actions"><button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>{t('subm.close')}</button></div>
          <form onSubmit={submitCreate} className="form-grid">
            <label>
              <span>{t('subm.type')}</span>
              <select className="input" value={createForm.type} onChange={(e) => setCreateForm({ ...createForm, type: e.target.value })}>
                {TYPES.map((item) => <option key={item} value={item}>{label('type', item)}</option>)}
              </select>
            </label>
            <label>
              <span>{t('subm.code')}</span>
              <input className="input" data-testid="submittal-code" value={createForm.code} onChange={(e) => setCreateForm({ ...createForm, code: e.target.value })} required />
            </label>
            <label>
              <span>{t('subm.name')}</span>
              <input className="input" data-testid="submittal-title" value={createForm.title_vi} onChange={(e) => setCreateForm({ ...createForm, title_vi: e.target.value })} />
            </label>
            <label>
              <span>{t('subm.levels')}</span>
              <input className="input" data-testid="submittal-levels" type="number" min="1" max="5" value={createForm.required_levels} onChange={(e) => setCreateForm({ ...createForm, required_levels: e.target.value })} />
            </label>
            <div className="form-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>{t('g.cancel')}</button>
              <button type="submit" className="btn btn-primary" data-testid="submittal-save" disabled={busy}>{t('subm.save')}</button>
            </div>
          </form>
        </Modal>
      )}

      {(detail || detailError) && (
        <Modal onClose={() => { setDetail(null); setDetailError(null); setVoidConfirming(false); }} maxWidth={820}>
          {detailError && <DataState kind="error" error={detailError} />}
          {detail && (
            <div data-testid="submittal-detail">
              <h2>{detail.code} — {detail.title_vi || label('type', detail.type)}</h2>
              <div className="modal-actions"><button type="button" className="btn btn-secondary" onClick={() => { setDetail(null); setDetailError(null); }}>{t('subm.close')}</button></div>
              <p className="meta">
                <StatusBadge status={detail.status} />
                {' · '}{t('subm.revision')}: {detail.current_revision_no} / {detail.revisions?.length ?? 0}
                {' · '}{t('subm.levels')}: {detail.required_levels}
              </p>

              <ApprovalTrail approval={detail.approval} />

              <div className="toolbar">
                {canWrite && REVISABLE.has(detail.status) && (
                  <button className="btn btn-primary" disabled={busy} data-testid="submittal-add-revision"
                    onClick={() => run(() => submittals.addRevision(detail.id, { note: revisionNote.trim() || null }), 'subm.revision_created')}>
                    {t('subm.add_revision')}
                  </button>
                )}
                {canWrite && (detail.status === 'APPROVED' || detail.status === 'APPROVED_WITH_COMMENTS') && (
                  <button className="btn btn-secondary" disabled={busy} onClick={() => run(() => submittals.transition(detail.id, 'IFC'), 'subm.transition_done')}>
                    {t('subm.to_ifc')}
                  </button>
                )}
                {canWrite && detail.status === 'IFC' && (
                  <button className="btn btn-secondary" disabled={busy} onClick={() => run(() => submittals.transition(detail.id, 'AS_BUILT'), 'subm.transition_done')}>
                    {t('subm.to_as_built')}
                  </button>
                )}
                {canWrite && detail.status !== 'VOID' && (
                  voidConfirming ? (
                    <>
                      <span className="meta" role="alert">{t('subm.confirm_void')}</span>
                      <button type="button" className="btn btn-danger" disabled={busy} data-testid="submittal-void-confirm" onClick={() => {
                        setVoidConfirming(false);
                        run(() => submittals.transition(detail.id, 'VOID'), 'subm.transition_done');
                      }}>{t('subm.to_void')}</button>
                      <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setVoidConfirming(false)}>{t('g.cancel')}</button>
                    </>
                  ) : (
                    <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setVoidConfirming(true)}>{t('subm.to_void')}</button>
                  )
                )}
              </div>

              {canWrite && REVISABLE.has(detail.status) && (
                <label className="field">
                  <span>{t('subm.revision_note')}</span>
                  <input className="input" value={revisionNote} onChange={(e) => setRevisionNote(e.target.value)} />
                </label>
              )}

              <h3>{t('subm.revisions')}</h3>
              {(detail.revisions?.length ?? 0) === 0 && <p className="meta">{t('subm.no_revisions')}</p>}
              {detail.revisions?.length > 0 && (
                <table className="table">
                  <thead><tr><th scope="col">{t('subm.revision')}</th><th scope="col">{t('subm.revision_note')}</th><th scope="col">{t('subm.submitted_at')}</th></tr></thead>
                  <tbody>
                    {detail.revisions.map((rev) => (
                      <tr key={rev.id}><td>R{rev.revision_no}</td><td>{rev.note || '—'}</td><td>{formatApiDay(rev.submitted_at)}</td></tr>
                    ))}
                  </tbody>
                </table>
              )}

              <h3>{t('subm.reviews')}</h3>
              {(detail.reviews?.length ?? 0) === 0 && <p className="meta">{t('subm.no_reviews')}</p>}
              {detail.reviews?.length > 0 && (
                <table className="table">
                  <thead><tr><th scope="col">{t('subm.review_level')}</th><th scope="col">{t('subm.review_result')}</th><th scope="col">{t('subm.review_comment')}</th><th scope="col">{t('subm.reviewed_at')}</th></tr></thead>
                  <tbody>
                    {detail.reviews.map((review) => (
                      <tr key={review.id}>
                        <td>{review.level}</td>
                        <td>{label('result', review.result)}</td>
                        <td>{review.comment || '—'}</td>
                        <td>{formatApiDay(review.reviewed_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {mayReview && REVIEWABLE.has(detail.status) && (
                <div className="card">
                  <h4>{t('subm.add_review')}</h4>
                  <div className="toolbar">
                    <label className="field">
                      <span>{t('subm.review_level')}</span>
                      <input className="input" type="number" min="1" max={detail.approval?.total_levels || detail.required_levels} value={reviewForm.level} readOnly
                        onChange={(e) => setReviewForm({ ...reviewForm, level: e.target.value })} />
                    </label>
                    <label className="field">
                      <span>{t('subm.review_result')}</span>
                      <select className="input" value={reviewForm.result} onChange={(e) => setReviewForm({ ...reviewForm, result: e.target.value })}>
                        {['APPROVED', 'APPROVED_WITH_COMMENTS', 'REJECTED'].map((item) => <option key={item} value={item}>{label('result', item)}</option>)}
                      </select>
                    </label>
                    <label className="field">
                      <span>{t('subm.review_comment')}</span>
                      <input className="input" value={reviewForm.comment} onChange={(e) => setReviewForm({ ...reviewForm, comment: e.target.value })} />
                    </label>
                    <button className="btn btn-primary" disabled={busy} data-testid="submittal-add-review"
                      onClick={() => run(() => submittals.addReview(detail.id, {
                        level: Number(reviewForm.level),
                        result: reviewForm.result,
                        comment: reviewForm.comment.trim() || null,
                      }), 'subm.review_saved')}>
                      {t('subm.add_review')}
                    </button>
                  </div>
                </div>
              )}

              <h3>{t('subm.transmittals')}</h3>
              {(detail.transmittals?.length ?? 0) === 0 && <p className="meta">{t('subm.no_transmittals')}</p>}
              {detail.transmittals?.length > 0 && (
                <table className="table">
                  <thead><tr><th scope="col">{t('subm.direction')}</th><th scope="col">{t('subm.counterparty')}</th><th scope="col">{t('subm.note')}</th><th scope="col">{t('subm.sent_at')}</th></tr></thead>
                  <tbody>
                    {detail.transmittals.map((item) => (
                      <tr key={item.id}>
                        <td>{label('direction', item.direction)}</td>
                        <td>{item.counterparty}</td>
                        <td>{item.note || '—'}</td>
                        <td>{formatApiDay(item.sent_at || item.received_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {canWrite && (
                <div className="card">
                  <h4>{t('subm.add_transmittal')}</h4>
                  <div className="toolbar">
                    <label className="field">
                      <span>{t('subm.direction')}</span>
                      <select className="input" value={transmittalForm.direction}
                        onChange={(e) => setTransmittalForm({ ...transmittalForm, direction: e.target.value })}>
                        {['OUT', 'IN'].map((item) => <option key={item} value={item}>{label('direction', item)}</option>)}
                      </select>
                    </label>
                    <label className="field">
                      <span>{t('subm.counterparty')}</span>
                      <input className="input" value={transmittalForm.counterparty}
                        onChange={(e) => setTransmittalForm({ ...transmittalForm, counterparty: e.target.value })} />
                    </label>
                    <label className="field">
                      <span>{t('subm.note')}</span>
                      <input className="input" value={transmittalForm.note}
                        onChange={(e) => setTransmittalForm({ ...transmittalForm, note: e.target.value })} />
                    </label>
                    <button className="btn btn-secondary" disabled={busy || !transmittalForm.counterparty.trim()}
                      onClick={() => run(() => submittals.addTransmittal(detail.id, {
                        direction: transmittalForm.direction,
                        counterparty: transmittalForm.counterparty.trim(),
                        note: transmittalForm.note.trim() || null,
                      }), 'subm.transmittal_saved')}>
                      {t('subm.add_transmittal')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </Modal>
      )}
      <UploadWizard
        open={uploadOpen}
        onClose={() => { setUploadOpen(false); setReload((n) => n + 1); }}
        onDone={() => setReload((n) => n + 1)}
        defaultProjectId={projectId}
        defaultDocType="shop_drawing"
      />
    </PageShell>
  );
}
