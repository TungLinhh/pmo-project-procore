// Thi công — khối lượng đã duyệt là nguồn duy nhất của tiến độ.
//
// Màn này cố ý không có ô "nhập % tiến độ". Người dùng nhập khối lượng theo
// ngày; người có quyền duyệt xác nhận; thẻ tiến độ chỉ tổng hợp các dòng đã
// VERIFIED. Hạng mục thiếu khối lượng/đơn giá hiện ở phần cảnh báo dữ liệu,
// không bị chia đều hay coi là 0.
import { useState } from 'react';
import { useAsyncResource, useKeyedState } from '../hooks/useAsyncResource.js';
import { constructionProgress } from '../api/index.js';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { usePermission } from '../hooks/usePermission.js';
import { t, useLang } from '../i18n/index.js';
import { formatApiDay, formatApiNumber, todayLocal } from '../utils/datetime.js';
import PageShell from '../components/PageShell.jsx';
import DataState from '../components/PageState.jsx';
import Modal from '../components/Modal.jsx';
import UploadWizard from '../components/UploadWizard.jsx';
import { ICON } from '../icons.jsx';
import { toast } from '../components/toast.js';
import { useConfirm } from '../components/confirm-context.js';

const PAGE_SIZE = 25;
const STATUSES = ['DRAFT', 'SUBMITTED', 'VERIFIED', 'REJECTED', 'VOIDED'];
const EDITABLE = new Set(['DRAFT', 'REJECTED']);

function label(value) {
  const key = `cons.status.${value}`;
  const text = t(key);
  return text === key ? value : text;
}

function StatusBadge({ status }) {
  return <span className={`badge badge-${String(status || '').toLowerCase()}`}>{label(status)}</span>;
}

const emptyBoq = { code: '', description_vi: '', unit: '', contract_qty: '', unit_rate: '' };
const emptyEntry = () => ({ boq_item_id: '', entry_date: todayLocal(), qty: '', note: '' });

export default function Progress() {
  useLang();
  const confirm = useConfirm();
  const canWrite = usePermission('daily_report', 'write');
  const canApprove = usePermission('daily_report', 'approve');
  const canManageBoq = usePermission('work_item', 'write');
  const canUpload = usePermission('file_upload', 'write');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [projectId] = useProjectSelection();

  const [status, setStatus] = useState('');
  const [page, setPage] = useKeyedState(JSON.stringify([projectId, status]), 1);
  const [reload, setReload] = useState(0);
  const [knownTotal, setKnownTotal] = useState(0);
  const [busy, setBusy] = useState(false);

  const [boqOpen, setBoqOpen] = useState(false);
  const [boqForm, setBoqForm] = useState(emptyBoq);
  const [entryOpen, setEntryOpen] = useState(false);
  const [entryForm, setEntryForm] = useState(emptyEntry);
  const [rejectModal, setRejectModal] = useState(null);

  const pageCount = Math.max(1, Math.ceil((knownTotal || 0) / PAGE_SIZE));
  const safePage = Math.min(Math.max(1, page), pageCount);
  const { data: { summary, boq, entries }, loading, error } = useAsyncResource(
    projectId ? JSON.stringify([projectId, safePage, status, reload]) : null, async () => {
    const params = { limit: PAGE_SIZE, offset: (safePage - 1) * PAGE_SIZE };
    if (status) params.status = status;
    const [summaryResult, boqResult, entryResult] = await Promise.all([
      constructionProgress.summary(projectId),
      constructionProgress.listBoq(projectId),
      constructionProgress.listEntries(projectId, params),
    ]);
    setKnownTotal(entryResult.total ?? (entryResult.rows || []).length);
    return { summary: summaryResult, boq: Array.isArray(boqResult) ? boqResult : (boqResult.rows || []),
      entries: entryResult.rows || [], total: entryResult.total ?? (entryResult.rows || []).length };
  }, { summary: null, boq: [], entries: [], total: 0 });
  const progressText = summary?.progress_pct == null
    ? t('cons.unavailable')
    : `${formatApiNumber(summary.progress_pct, { maximumFractionDigits: 2 })}%`;
  const basisText = summary?.weight_basis === 'VALUE' ? t('cons.basis.VALUE')
    : summary?.weight_basis === 'DURATION' ? t('cons.basis.DURATION')
      : t('cons.basis.NONE');

  async function refresh() { setReload((n) => n + 1); }

  async function act(fn, successKey) {
    if (busy) return false;
    setBusy(true);
    try {
      await fn();
      toast.success(t(successKey));
      await refresh();
      return true;
    } catch (e) {
      toast.error(t('cons.err') + e.message);
      return false;
    } finally { setBusy(false); }
  }

  async function submitBoq(e) {
    e.preventDefault();
    if (!boqForm.code.trim()) { toast.error(t('cons.code_required')); return; }
    const saved = await act(() => constructionProgress.createBoq(projectId, {
      code: boqForm.code.trim(),
      description_vi: boqForm.description_vi.trim() || null,
      unit: boqForm.unit.trim() || null,
      contract_qty: boqForm.contract_qty === '' ? null : Number(boqForm.contract_qty),
      unit_rate: boqForm.unit_rate === '' ? null : Number(boqForm.unit_rate),
    }), 'cons.boq_created');
    if (!saved) return;
    setBoqOpen(false);
    setBoqForm(emptyBoq);
  }

  async function submitEntry(e) {
    e.preventDefault();
    if (!entryForm.boq_item_id) { toast.error(t('cons.boq_required')); return; }
    const qty = Number(entryForm.qty);
    if (!Number.isFinite(qty) || qty <= 0) { toast.error(t('cons.qty_required')); return; }
    const saved = await act(() => constructionProgress.createEntry(projectId, {
      boq_item_id: Number(entryForm.boq_item_id),
      entry_date: entryForm.entry_date,
      qty,
      note: entryForm.note.trim() || null,
    }), 'cons.entry_created');
    if (!saved) return;
    setEntryOpen(false);
    setEntryForm(emptyEntry());
  }

  function rejectEntry(row) {
    setRejectModal({ row, reason: '' });
  }

  async function submitRejectEntry(e) {
    e.preventDefault();
    if (!rejectModal) return;
    const reason = rejectModal.reason.trim();
    if (!reason) { toast.error(t('cons.reason_required')); return; }
    const saved = await act(() => constructionProgress.reject(rejectModal.row.id, reason), 'cons.rejected');
    if (saved) setRejectModal(null);
  }

  return (
    <PageShell
      title={t('cons.title')}
      description={t('cons.description')}
      actions={canWrite && projectId && (
        <div className="u-row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {canUpload && (
            <button type="button" className="btn btn-secondary" data-testid="pillar-upload-btn" onClick={() => setUploadOpen(true)}>
              <ICON.upload size={14} />{t('up.import_file')}
            </button>
          )}
          <button className="btn btn-primary" data-testid="progress-new" onClick={() => setEntryOpen(true)}>{t('cons.entry_new')}</button>
        </div>
      )}
    >
      {error && <DataState kind="error" error={error} retry={refresh} />}
      {!error && !projectId && !loading && <DataState kind="empty" reason={t('cons.need_project')} />}
      {!error && projectId && loading && <DataState kind="loading" />}

      {!error && projectId && !loading && summary && (
        <section className="card" data-testid="progress-summary">
          <div className="kpi-row">
            <div>
              <div className="meta">{t('cons.progress')}</div>
              <strong data-testid="progress-pct" style={{ fontSize: 28 }}>{progressText}</strong>
            </div>
            <div>
              <div className="meta">{t('cons.basis')}</div>
              <strong data-testid="progress-basis">{basisText}</strong>
            </div>
            <div>
              <div className="meta">{t('cons.unverified')}</div>
              <strong data-testid="progress-unverified">{summary.unverified_entries || 0}</strong>
            </div>
            <div>
              <div className="meta">{t('cons.missing')}</div>
              <strong data-testid="progress-missing-count">{summary.missing?.length || 0}</strong>
            </div>
            <div>
              <div className="meta">{t('cons.overruns')}</div>
              <strong data-testid="progress-overrun-count">{summary.overruns?.length || 0}</strong>
            </div>
          </div>
          {summary.unavailable_reason && <p className="meta" data-testid="progress-reason">{t('cons.reason.' + summary.unavailable_reason)}</p>}
          {(summary.missing?.length > 0 || summary.overruns?.length > 0) && (
            <p className="meta" data-testid="progress-quality">
              {[
                ...(summary.missing || []).map((m) => `${m.code}: ${t('cons.missing_reason.' + m.reason)}`),
                ...(summary.overruns || []).map((o) => `${o.code}: ${o.earned_pct}%`),
              ].join(' · ')}
            </p>
          )}
        </section>
      )}

      {!error && projectId && !loading && (
        <section>
          <div className="toolbar" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h2 style={{ margin: 0 }}>{t('cons.boq')}</h2>
            {canManageBoq && (
              <button className="btn btn-secondary" data-testid="boq-new" onClick={() => setBoqOpen(true)}>{t('cons.boq_new')}</button>
            )}
          </div>
          {boq.length === 0 ? <DataState kind="empty" reason={t('cons.empty_boq')} /> : (
            <div className="card table-scroll">
              <table className="table" data-testid="boq-table">
                <thead>
                  <tr>
                    <th scope="col">{t('cons.boq_code')}</th>
                    <th scope="col">{t('cons.boq_desc')}</th>
                    <th scope="col">{t('cons.boq_unit')}</th>
                    <th scope="col">{t('cons.boq_contract_qty')}</th>
                    <th scope="col">{t('cons.boq_unit_rate')}</th>
                    <th scope="col">{t('cons.boq_verified')}</th>
                  </tr>
                </thead>
                <tbody>
                  {boq.map((row) => (
                    <tr key={row.id} data-testid="boq-row">
                      <td><strong>{row.code}</strong></td>
                      <td>{row.description_vi || '—'}</td>
                      <td>{row.unit || '—'}</td>
                      <td>{row.contract_qty == null ? '—' : formatApiNumber(row.contract_qty)}</td>
                      <td>{row.unit_rate == null ? '—' : formatApiNumber(row.unit_rate)}</td>
                      <td>{formatApiNumber(row.verified_qty || 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {!error && projectId && !loading && (
        <section>
          <div className="toolbar" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h2 style={{ margin: 0 }}>{t('cons.entries')}</h2>
            <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}
              aria-label={t('cons.filter_status')} data-testid="progress-status-filter">
              <option value="">{t('cons.filter_status')}</option>
              {STATUSES.map((item) => <option key={item} value={item}>{label(item)}</option>)}
            </select>
          </div>
          {entries.length === 0 ? <DataState kind="empty" reason={t('cons.empty_entries')} /> : (
            <div className="card table-scroll">
              <table className="table" data-testid="progress-table">
                <thead>
                  <tr>
                    <th scope="col">{t('cons.entry_date')}</th>
                    <th scope="col">{t('cons.boq_code')}</th>
                    <th scope="col">{t('cons.entry_qty')}</th>
                    <th scope="col">{t('cons.status')}</th>
                    <th scope="col">{t('cons.entry_note')}</th>
                    <th scope="col">{t('cons.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((row) => (
                    <tr key={row.id} data-testid="progress-entry-row">
                      <td>{formatApiDay(row.entry_date)}</td>
                      <td>{row.boq_code}</td>
                      <td>{formatApiNumber(row.qty)} {row.unit || ''}</td>
                      <td><StatusBadge status={row.status} /></td>
                      <td>{row.rejection_reason || row.note || '—'}</td>
                      <td>
                        <div className="toolbar">
                          {canWrite && EDITABLE.has(row.status) && (
                            <button className="btn btn-secondary" disabled={busy} data-testid="progress-edit"
                              onClick={async () => {
                                const res = await confirm({
                                  title: t('cons.edit_qty'),
                                  message: row.boq_code || '',
                                  confirmText: t('cons.save'),
                                  input: {
                                    label: t('cons.edit_qty_prompt'),
                                    defaultValue: String(row.qty),
                                    inputMode: 'decimal',
                                    validate: (value) => {
                                      const qty = Number(String(value).replace(',', '.'));
                                      return !Number.isFinite(qty) || qty <= 0 ? t('cons.qty_invalid') : null;
                                    },
                                  },
                                });
                                if (!res) return;
                                const qty = Number(String(res.value).replace(',', '.'));
                                await act(() => constructionProgress.updateEntry(row.id, { qty }), 'cons.qty_updated');
                              }}>
                              {t('cons.edit_qty')}
                            </button>
                          )}
                          {canWrite && EDITABLE.has(row.status) && (
                            <button className="btn btn-secondary" disabled={busy} data-testid="progress-submit"
                              onClick={() => act(() => constructionProgress.submit(row.id), 'cons.submitted')}>
                              {t('cons.submit')}
                            </button>
                          )}
                          {canApprove && row.status === 'SUBMITTED' && (
                            <>
                              <button className="btn btn-primary" disabled={busy} data-testid="progress-verify"
                                onClick={() => act(() => constructionProgress.verify(row.id), 'cons.verified')}>
                                {t('cons.verify')}
                              </button>
                              <button className="btn btn-secondary" disabled={busy} data-testid="progress-reject"
                                onClick={() => rejectEntry(row)}>
                                {t('cons.reject')}
                              </button>
                            </>
                          )}
                          {canApprove && row.status === 'VERIFIED' && (
                            <button className="btn btn-secondary" disabled={busy} data-testid="progress-void"
                              onClick={async () => {
                                if (await confirm({ message: t('cons.confirm_void') })) act(() => constructionProgress.voidEntry(row.id), 'cons.voided');
                              }}>
                              {t('cons.void')}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {pageCount > 1 && (
            <nav className="pagination" aria-label={t('cons.entries')}>
              <button className="btn btn-secondary" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>{t('pag.prev')}</button>
              <span>{safePage} / {pageCount}</span>
              <button className="btn btn-secondary" disabled={safePage >= pageCount} onClick={() => setPage(safePage + 1)}>{t('pag.next')}</button>
            </nav>
          )}
        </section>
      )}

      {boqOpen && (
        <Modal onClose={() => setBoqOpen(false)} maxWidth={560}>
          <h2>{t('cons.boq_new')}</h2>
          <form onSubmit={submitBoq} className="form-grid">
            <label>
              <span>{t('cons.boq_code')}</span>
              <input className="input" data-testid="boq-code" value={boqForm.code}
                onChange={(e) => setBoqForm({ ...boqForm, code: e.target.value })} required />
            </label>
            <label>
              <span>{t('cons.boq_desc')}</span>
              <input className="input" data-testid="boq-desc" value={boqForm.description_vi}
                onChange={(e) => setBoqForm({ ...boqForm, description_vi: e.target.value })} />
            </label>
            <label>
              <span>{t('cons.boq_unit')}</span>
              <input className="input" data-testid="boq-unit" value={boqForm.unit}
                onChange={(e) => setBoqForm({ ...boqForm, unit: e.target.value })} />
            </label>
            <label>
              <span>{t('cons.boq_contract_qty')}</span>
              <input className="input" data-testid="boq-qty" type="number" min="0" step="any" value={boqForm.contract_qty}
                onChange={(e) => setBoqForm({ ...boqForm, contract_qty: e.target.value })} />
            </label>
            <label>
              <span>{t('cons.boq_unit_rate')}</span>
              <input className="input" data-testid="boq-rate" type="number" min="0" step="any" value={boqForm.unit_rate}
                onChange={(e) => setBoqForm({ ...boqForm, unit_rate: e.target.value })} />
            </label>
            <div className="form-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setBoqOpen(false)}>{t('g.cancel')}</button>
              <button type="submit" className="btn btn-primary" data-testid="boq-save" disabled={busy}>{t('cons.save')}</button>
            </div>
          </form>
        </Modal>
      )}

      {entryOpen && (
        <Modal onClose={() => setEntryOpen(false)} maxWidth={560}>
          <h2>{t('cons.entry_new')}</h2>
          <form onSubmit={submitEntry} className="form-grid">
            <label>
              <span>{t('cons.boq_code')}</span>
              <select className="input" data-testid="progress-boq-select" value={entryForm.boq_item_id}
                onChange={(e) => setEntryForm({ ...entryForm, boq_item_id: e.target.value })} required>
                <option value="">{t('cons.boq_required')}</option>
                {boq.map((row) => <option key={row.id} value={row.id}>{row.code} — {row.description_vi || ''}</option>)}
              </select>
            </label>
            <label>
              <span>{t('cons.entry_date')}</span>
              <input className="input" data-testid="progress-date" type="date" value={entryForm.entry_date}
                onChange={(e) => setEntryForm({ ...entryForm, entry_date: e.target.value })} required />
            </label>
            <label>
              <span>{t('cons.entry_qty')}</span>
              <input className="input" data-testid="progress-qty" type="number" min="0" step="any" value={entryForm.qty}
                onChange={(e) => setEntryForm({ ...entryForm, qty: e.target.value })} required />
            </label>
            <label>
              <span>{t('cons.entry_note')}</span>
              <input className="input" data-testid="progress-note" value={entryForm.note}
                onChange={(e) => setEntryForm({ ...entryForm, note: e.target.value })} />
            </label>
            <div className="form-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setEntryOpen(false)}>{t('g.cancel')}</button>
              <button type="submit" className="btn btn-primary" data-testid="progress-save" disabled={busy}>{t('cons.save')}</button>
            </div>
          </form>
        </Modal>
      )}

      {rejectModal && (
        <Modal onClose={() => setRejectModal(null)} maxWidth={480}>
          <h2>{t('cons.reject')}</h2>
          <form onSubmit={submitRejectEntry} className="form-grid">
            <label>
              <span>{t('cons.reject_reason')}</span>
              <textarea
                className="input"
                data-testid="progress-reject-reason"
                rows={3}
                value={rejectModal.reason}
                onChange={(e) => setRejectModal({ ...rejectModal, reason: e.target.value })}
                required
              />
            </label>
            <div className="form-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setRejectModal(null)}>{t('g.cancel')}</button>
              <button type="submit" className="btn btn-primary" data-testid="progress-reject-confirm" disabled={busy || !rejectModal.reason.trim()}>{t('cons.reject')}</button>
            </div>
          </form>
        </Modal>
      )}
      <UploadWizard
        open={uploadOpen}
        onClose={() => { setUploadOpen(false); refresh(); }}
        onDone={refresh}
        defaultProjectId={projectId}
        defaultDocType="construction_schedule"
      />
    </PageShell>
  );
}
