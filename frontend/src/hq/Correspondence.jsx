// Sổ văn bản đi/đến (P0-6): tạo thư, trả lời, xác nhận đã nhận, huỷ kèm lý do
// và bản in. Gate backend là module `shop` ở lát đầu (như RFI/submittals) —
// nút ghi chỉ hiện với `shop.write`; backend vẫn là chốt cuối.
// Đính kèm nhận upload đã stage của đúng dự án: chọn từ danh sách upload của
// dự án (uploads.list) hoặc nhập ID file trực tiếp.
import { useState } from 'react';
import { useAsyncResource, useKeyedState } from '../hooks/useAsyncResource.js';
import { correspondences, uploads } from '../api/index.js';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { usePermission } from '../hooks/usePermission.js';
import { t, useLang } from '../i18n/index.js';
import { formatApiDay } from '../utils/datetime.js';
import { workflowBadge } from '../utils/status-tone.js';
import PageShell from '../components/PageShell.jsx';
import DataState from '../components/PageState.jsx';
import Modal from '../components/Modal.jsx';
import TablePagination from '../components/TablePagination.jsx';
import { toast } from '../components/toast.js';

const STATUSES = ['DRAFT', 'SENT', 'DELIVERED', 'ACKNOWLEDGED', 'REPLIED', 'VOID'];
const KINDS = ['LETTER', 'NOTICE', 'TRANSMITTAL', 'OTHER'];
const METHODS = ['EMAIL', 'HAND', 'POST', 'PLATFORM', 'OTHER'];
const DIRECTIONS = ['OUT', 'IN'];
const ACKABLE = new Set(['SENT', 'DELIVERED']);
const REPLYABLE = new Set(['SENT', 'DELIVERED', 'ACKNOWLEDGED', 'REPLIED']);
const emptyLetter = {
  subject: '', kind: 'LETTER', direction: 'OUT', counterparty_org: '', counterparty_name: '',
  counterparty_email: '', method: '', body: '', sent_at: '', proof_no: '', response_due_at: '',
  submittal_id: '', attachment_pick: '', attachment_manual: '',
};
const emptyReply = { subject: '', body: '', sent_at: '', attachment_pick: '', attachment_manual: '' };

function label(prefix, value) {
  const key = `${prefix}.${value}`;
  const text = t(key);
  return text === key ? value : text;
}

function CorrBadge({ status }) {
  return <span className={workflowBadge(status)}>{label('corr.status', status)}</span>;
}

// ID đính kèm hiệu lực: ô nhập tay thắng ô chọn danh sách khi có giá trị.
function attachmentIdOf(form) {
  const manual = String(form.attachment_manual || '').trim();
  const raw = manual || String(form.attachment_pick || '').trim();
  if (!raw) return null;
  const id = Number(raw);
  return Number.isInteger(id) && id >= 1 ? id : NaN;
}

export default function Correspondence() {
  useLang();
  const canWrite = usePermission('shop', 'write');
  const [projectId] = useProjectSelection();
  const [status, setStatus] = useState('');
  const [kind, setKind] = useState('');
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useKeyedState(JSON.stringify([projectId, status, kind, pageSize]), 1);
  const [reload, setReload] = useState(0);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState(emptyLetter);
  const [detail, setDetail] = useState(null);
  const [detailError, setDetailError] = useState(null);
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyForm, setReplyForm] = useState(emptyReply);
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');

  const pageCount = Math.max(1, Math.ceil((total || 0) / pageSize));
  const safePage = Math.min(Math.max(1, page), pageCount);
  const { data: { rows }, loading, error } = useAsyncResource(
    projectId ? JSON.stringify([projectId, safePage, pageSize, status, kind, reload]) : null,
    async () => {
      const params = { limit: pageSize, offset: (safePage - 1) * pageSize };
      if (status) params.status = status;
      if (kind) params.kind = kind;
      const result = await correspondences.list(projectId, params);
      setTotal(result.total ?? result.rows.length);
      return { rows: result.rows, total: result.total ?? result.rows.length };
    },
    { rows: [], total: 0 },
  );

  // Upload của dự án để chọn đính kèm. Thiếu quyền đọc file tải lên thì danh
  // sách rỗng và người dùng vẫn nhập ID tay — không chặn việc tạo thư.
  const { data: allUploads } = useAsyncResource(
    projectId ? JSON.stringify(['uploads', projectId]) : null,
    async () => {
      try {
        const list = await uploads.list();
        return Array.isArray(list) ? list.filter((item) => Number(item.project_id) === Number(projectId)) : [];
      } catch { return []; }
    },
    [],
  );

  async function openDetail(id) {
    setDetailError(null);
    try {
      setDetail(await correspondences.get(id));
    } catch (e) { setDetailError(e); }
  }

  async function refreshDetail() {
    if (detail?.id) await openDetail(detail.id);
    setReload((n) => n + 1);
  }

  async function runCorr(fn, successKey) {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      toast.success(t(successKey));
      setReplyOpen(false);
      setVoidOpen(false);
      await refreshDetail();
    } catch (e) {
      toast.error(t('corr.err_action') + e.message);
    } finally { setBusy(false); }
  }

  async function openPrint(id) {
    const popup = window.open('about:blank', '_blank');
    try {
      const url = await correspondences.printBlobUrl(id);
      if (popup) {
        popup.location.href = url;
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } else {
        const a = document.createElement('a');
        a.href = url;
        a.target = '_blank';
        a.rel = 'noreferrer';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
    } catch (e) {
      try { popup?.close(); } catch { /* popup đã đóng */ }
      toast.error(t('corr.err_print') + e.message);
    }
  }

  function attachmentField(form, setForm, prefix) {
    return (
      <>
        <label>
          <span>{t('corr.attachment_pick')}</span>
          <select className="input" data-testid={`${prefix}-attachment-pick`} value={form.attachment_pick}
            onChange={(e) => setForm({ ...form, attachment_pick: e.target.value })}>
            <option value="">{t('corr.attachment_none')}</option>
            {allUploads.map((item) => (
              <option key={item.id} value={item.id}>{item.original_filename || item.id}</option>
            ))}
          </select>
        </label>
        <label>
          <span>{t('corr.attachment_manual')}</span>
          <input className="input" data-testid={`${prefix}-attachment-id`} type="number" min="1" value={form.attachment_manual}
            onChange={(e) => setForm({ ...form, attachment_manual: e.target.value })} />
        </label>
      </>
    );
  }

  async function submitCreate(e) {
    e.preventDefault();
    if (!createForm.subject.trim()) { toast.error(t('corr.subject_required')); return; }
    const attachmentId = attachmentIdOf(createForm);
    if (Number.isNaN(attachmentId)) { toast.error(t('corr.attachment_invalid')); return; }
    setBusy(true);
    try {
      await correspondences.create(projectId, {
        subject: createForm.subject.trim(),
        kind: createForm.kind,
        direction: createForm.direction,
        body: createForm.body.trim() || null,
        counterparty_org: createForm.counterparty_org.trim() || null,
        counterparty_name: createForm.counterparty_name.trim() || null,
        counterparty_email: createForm.counterparty_email.trim() || null,
        method: createForm.method || null,
        sent_at: createForm.sent_at || null,
        proof_no: createForm.proof_no.trim() || null,
        response_due_at: createForm.response_due_at || null,
        submittal_id: createForm.submittal_id.trim() ? Number(createForm.submittal_id) : null,
        attachments: attachmentId ? [{ upload_id: attachmentId }] : undefined,
      });
      toast.success(t('corr.created'));
      setCreateOpen(false);
      setCreateForm(emptyLetter);
      setReload((n) => n + 1);
    } catch (e2) {
      toast.error(t('corr.err_create') + e2.message);
    } finally { setBusy(false); }
  }

  function submitReply(e) {
    e.preventDefault();
    const attachmentId = attachmentIdOf(replyForm);
    if (Number.isNaN(attachmentId)) { toast.error(t('corr.attachment_invalid')); return; }
    runCorr(() => correspondences.reply(detail.id, {
      subject: replyForm.subject.trim() || null,
      body: replyForm.body.trim() || null,
      sent_at: replyForm.sent_at || null,
      attachments: attachmentId ? [{ upload_id: attachmentId }] : undefined,
    }), 'corr.reply_created');
  }

  function submitVoid(e) {
    e.preventDefault();
    if (!voidReason.trim()) { toast.error(t('corr.reason_required')); return; }
    runCorr(() => correspondences.voidLetter(detail.id, voidReason.trim()), 'corr.void_done');
  }

  return (
    <PageShell
      title={t('corr.title')}
      description={t('corr.description')}
      actions={canWrite && projectId && (
        <button type="button" className="btn btn-primary" data-testid="correspondence-new" onClick={() => setCreateOpen(true)}>{t('corr.new')}</button>
      )}
    >
      <section className="toolbar" aria-label={t('corr.title')}>
        <select className="input" value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t('corr.filter_kind')}>
          <option value="">{t('corr.filter_kind')}</option>
          {[...KINDS, 'REPLY'].map((item) => <option key={item} value={item}>{label('corr.kind', item)}</option>)}
        </select>
        <select className="input" value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t('corr.filter_status')}>
          <option value="">{t('corr.filter_status')}</option>
          {STATUSES.map((item) => <option key={item} value={item}>{label('corr.status', item)}</option>)}
        </select>
      </section>

      {error && <DataState kind="error" error={error} retry={() => setReload((n) => n + 1)} />}
      {!error && !projectId && !loading && <DataState kind="empty" reason={t('corr.need_project')} />}
      {!error && projectId && !loading && rows.length === 0 && <DataState kind="empty" reason={t('corr.empty')} />}

      {rows.length > 0 && (
        <div className="card table-scroll">
          <table className="table" data-testid="correspondences-table">
            <thead>
              <tr>
                <th scope="col">{t('corr.code')}</th>
                <th scope="col">{t('corr.subject')}</th>
                <th scope="col">{t('corr.kind')}</th>
                <th scope="col">{t('corr.direction')}</th>
                <th scope="col">{t('corr.counterparty_org')}</th>
                <th scope="col">{t('g.status')}</th>
                <th scope="col">{t('corr.sent_at')}</th>
                <th scope="col">{t('corr.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.id}
                  className="clickable-row"
                  tabIndex={0}
                  data-testid="correspondence-row"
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
                  <td>{row.subject}</td>
                  <td>{label('corr.kind', row.kind)}</td>
                  <td>{label('corr.direction', row.direction)}</td>
                  <td>{row.counterparty_org || row.counterparty_name || '—'}</td>
                  <td><CorrBadge status={row.status} /></td>
                  <td>{formatApiDay(row.sent_at)}</td>
                  <td>
                    <button type="button" className="btn btn-secondary" data-testid="correspondence-open"
                      onClick={(e) => { e.stopPropagation(); openDetail(row.id); }}>
                      {t('corr.open')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <TablePagination
        page={safePage}
        pageCount={pageCount}
        total={total}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        unitKey="unit.record"
      />

      {createOpen && (
        <Modal onClose={() => setCreateOpen(false)} maxWidth={640}>
          <h2>{t('corr.new')}</h2>
          <div className="modal-actions"><button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>{t('g.close')}</button></div>
          <form onSubmit={submitCreate} className="form-grid">
            <label>
              <span>{t('corr.subject')}</span>
              <input className="input" data-testid="correspondence-subject" value={createForm.subject} onChange={(e) => setCreateForm({ ...createForm, subject: e.target.value })} required />
            </label>
            <label>
              <span>{t('corr.kind')}</span>
              <select className="input" data-testid="correspondence-kind" value={createForm.kind} onChange={(e) => setCreateForm({ ...createForm, kind: e.target.value })}>
                {KINDS.map((item) => <option key={item} value={item}>{label('corr.kind', item)}</option>)}
              </select>
            </label>
            <label>
              <span>{t('corr.direction')}</span>
              <select className="input" data-testid="correspondence-direction" value={createForm.direction} onChange={(e) => setCreateForm({ ...createForm, direction: e.target.value })}>
                {DIRECTIONS.map((item) => <option key={item} value={item}>{label('corr.direction', item)}</option>)}
              </select>
            </label>
            <label>
              <span>{t('corr.body')}</span>
              <textarea className="input" data-testid="correspondence-body" value={createForm.body} onChange={(e) => setCreateForm({ ...createForm, body: e.target.value })} />
            </label>
            <label>
              <span>{t('corr.counterparty_org')}</span>
              <input className="input" data-testid="correspondence-counterparty-org" value={createForm.counterparty_org} onChange={(e) => setCreateForm({ ...createForm, counterparty_org: e.target.value })} />
            </label>
            <label>
              <span>{t('corr.counterparty_name')}</span>
              <input className="input" data-testid="correspondence-counterparty-name" value={createForm.counterparty_name} onChange={(e) => setCreateForm({ ...createForm, counterparty_name: e.target.value })} />
            </label>
            <label>
              <span>{t('corr.counterparty_email')}</span>
              <input className="input" data-testid="correspondence-counterparty-email" type="email" value={createForm.counterparty_email} onChange={(e) => setCreateForm({ ...createForm, counterparty_email: e.target.value })} />
            </label>
            <label>
              <span>{t('corr.method')}</span>
              <select className="input" data-testid="correspondence-method" value={createForm.method} onChange={(e) => setCreateForm({ ...createForm, method: e.target.value })}>
                <option value="">{t('corr.method_none')}</option>
                {METHODS.map((item) => <option key={item} value={item}>{label('corr.method', item)}</option>)}
              </select>
            </label>
            <label>
              <span>{t('corr.sent_at')}</span>
              <input className="input" data-testid="correspondence-sent-at" type="datetime-local" value={createForm.sent_at} onChange={(e) => setCreateForm({ ...createForm, sent_at: e.target.value })} />
              <small className="meta">{t('corr.sent_at_hint')}</small>
            </label>
            <label>
              <span>{t('corr.proof_no')}</span>
              <input className="input" data-testid="correspondence-proof-no" value={createForm.proof_no} onChange={(e) => setCreateForm({ ...createForm, proof_no: e.target.value })} />
            </label>
            <label>
              <span>{t('corr.response_due_at')}</span>
              <input className="input" data-testid="correspondence-response-due" type="datetime-local" value={createForm.response_due_at} onChange={(e) => setCreateForm({ ...createForm, response_due_at: e.target.value })} />
            </label>
            <label>
              <span>{t('corr.submittal_id')}</span>
              <input className="input" data-testid="correspondence-submittal-id" type="number" min="1" value={createForm.submittal_id} onChange={(e) => setCreateForm({ ...createForm, submittal_id: e.target.value })} />
            </label>
            {attachmentField(createForm, setCreateForm, 'correspondence')}
            <div className="form-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>{t('g.cancel')}</button>
              <button type="submit" className="btn btn-primary" data-testid="correspondence-save" disabled={busy}>{t('g.create')}</button>
            </div>
          </form>
        </Modal>
      )}

      {(detail || detailError) && (
        <Modal onClose={() => { setDetail(null); setDetailError(null); }} maxWidth={820}>
          {detailError && <DataState kind="error" error={detailError} />}
          {detail && (
            <div data-testid="correspondence-detail">
              <h2>{detail.code} — {detail.subject}</h2>
              <div className="modal-actions"><button type="button" className="btn btn-secondary" onClick={() => { setDetail(null); setDetailError(null); }}>{t('g.close')}</button></div>
              <p className="meta">
                <CorrBadge status={detail.status} />
                {' · '}{label('corr.kind', detail.kind)}
                {' · '}{label('corr.direction', detail.direction)}
                {' · '}{t('corr.sent_at')}: {formatApiDay(detail.sent_at)}
                {detail.acknowledged_at ? ` · ${t('corr.acknowledged_at')}: ${formatApiDay(detail.acknowledged_at)}` : ''}
              </p>
              {(detail.counterparty_org || detail.counterparty_name || detail.counterparty_email) && (
                <p className="meta">
                  {[detail.counterparty_org, detail.counterparty_name, detail.counterparty_email].filter(Boolean).join(' — ')}
                </p>
              )}
              {detail.body && <p style={{ whiteSpace: 'pre-wrap' }}>{detail.body}</p>}
              {detail.void_reason && <p className="meta">{t('corr.void_reason')}: {detail.void_reason}</p>}

              <div className="toolbar">
                <button type="button" className="btn btn-secondary" data-testid="correspondence-print" onClick={() => openPrint(detail.id)}>
                  {t('corr.print')}
                </button>
                {canWrite && detail.status === 'DRAFT' && (
                  <button type="button" className="btn btn-primary" disabled={busy} data-testid="correspondence-send"
                    onClick={() => runCorr(() => correspondences.send(detail.id, {}), 'corr.sent_done')}>
                    {t('corr.send')}
                  </button>
                )}
                {canWrite && ACKABLE.has(detail.status) && (
                  <button type="button" className="btn btn-primary" disabled={busy} data-testid="correspondence-ack"
                    onClick={() => runCorr(() => correspondences.ack(detail.id), 'corr.ack_done')}>
                    {t('corr.ack')}
                  </button>
                )}
                {canWrite && REPLYABLE.has(detail.status) && (
                  <button type="button" className="btn btn-secondary" disabled={busy} data-testid="correspondence-reply-open"
                    onClick={() => { setReplyForm(emptyReply); setReplyOpen(true); }}>
                    {t('corr.reply')}
                  </button>
                )}
                {canWrite && detail.status !== 'VOID' && (
                  <button type="button" className="btn btn-secondary" disabled={busy} data-testid="correspondence-void-open"
                    onClick={() => { setVoidReason(''); setVoidOpen(true); }}>
                    {t('corr.void')}
                  </button>
                )}
              </div>

              <h3>{t('corr.files')}</h3>
              {(detail.files?.length ?? 0) === 0 && <p className="meta">{t('corr.no_files')}</p>}
              {detail.files?.length > 0 && (
                <ul>
                  {detail.files.map((file) => (
                    <li key={file.id}>{`${file.original_filename || file.upload_id || ''} — sha256: ${file.file_hash || '—'}`}</li>
                  ))}
                </ul>
              )}

              <h3>{t('corr.replies')}</h3>
              {(detail.replies?.length ?? 0) === 0 && <p className="meta">{t('corr.no_replies')}</p>}
              {detail.replies?.length > 0 && (
                <table className="table">
                  <thead>
                    <tr><th scope="col">{t('corr.code')}</th><th scope="col">{t('corr.subject')}</th><th scope="col">{t('g.status')}</th><th scope="col">{t('corr.sent_at')}</th></tr>
                  </thead>
                  <tbody>
                    {detail.replies.map((reply) => (
                      <tr key={reply.id} data-testid="correspondence-reply-row">
                        <td>{reply.code}</td>
                        <td>{reply.subject}</td>
                        <td><CorrBadge status={reply.status} /></td>
                        <td>{formatApiDay(reply.sent_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </Modal>
      )}

      {replyOpen && detail && (
        <Modal onClose={() => setReplyOpen(false)} maxWidth={640}>
          <h2>{t('corr.reply')}</h2>
          <div className="modal-actions"><button type="button" className="btn btn-secondary" onClick={() => setReplyOpen(false)}>{t('g.close')}</button></div>
          <form onSubmit={submitReply} className="form-grid">
            <label>
              <span>{t('corr.reply_subject')}</span>
              <input className="input" data-testid="correspondence-reply-subject" value={replyForm.subject} onChange={(e) => setReplyForm({ ...replyForm, subject: e.target.value })} />
            </label>
            <label>
              <span>{t('corr.reply_body')}</span>
              <textarea className="input" data-testid="correspondence-reply-body" value={replyForm.body} onChange={(e) => setReplyForm({ ...replyForm, body: e.target.value })} />
            </label>
            <label>
              <span>{t('corr.sent_at')}</span>
              <input className="input" data-testid="correspondence-reply-sent-at" type="datetime-local" value={replyForm.sent_at} onChange={(e) => setReplyForm({ ...replyForm, sent_at: e.target.value })} />
            </label>
            {attachmentField(replyForm, setReplyForm, 'correspondence-reply')}
            <div className="form-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setReplyOpen(false)}>{t('g.cancel')}</button>
              <button type="submit" className="btn btn-primary" data-testid="correspondence-reply-save" disabled={busy}>{t('corr.reply_save')}</button>
            </div>
          </form>
        </Modal>
      )}

      {voidOpen && detail && (
        <Modal onClose={() => setVoidOpen(false)} maxWidth={520}>
          <h2>{t('corr.void_title')}</h2>
          <div className="modal-actions"><button type="button" className="btn btn-secondary" onClick={() => setVoidOpen(false)}>{t('g.close')}</button></div>
          <form onSubmit={submitVoid} className="form-grid">
            <label>
              <span>{t('corr.void_reason')}</span>
              <textarea className="input" data-testid="correspondence-void-reason" value={voidReason} onChange={(e) => setVoidReason(e.target.value)} required />
            </label>
            <div className="form-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setVoidOpen(false)}>{t('g.cancel')}</button>
              <button type="submit" className="btn btn-primary" data-testid="correspondence-void-save" disabled={busy || !voidReason.trim()}>{t('corr.void_save')}</button>
            </div>
          </form>
        </Modal>
      )}
    </PageShell>
  );
}
