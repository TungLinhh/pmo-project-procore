// RFI + sổ bản vẽ (P0-3): hai mục trong một màn, cùng gate module `shop`.
// Nút chuyển trạng thái dựng đúng transitions backend: RFI
// DRAFT→OPEN→ANSWERED→CLOSED/OPEN (+VOID), revision DRAFT→ISSUED.
// Backend tự chặn người không phải respondent/PM/admin trả lời — UI chỉ
// hiện nút khi có quyền ghi, lỗi 403 hiện qua toast.
import { useEffect, useState } from 'react';
import { useAsyncResource, useKeyedState } from '../hooks/useAsyncResource.js';
import { drawingSheets, issues as issuesApi, projects, rfis } from '../api/index.js';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { usePermission } from '../hooks/usePermission.js';
import { t, useLang } from '../i18n/index.js';
import { formatApiDay, todayLocal } from '../utils/datetime.js';
import { workflowBadge } from '../utils/status-tone.js';
import PageShell from '../components/PageShell.jsx';
import DataState from '../components/PageState.jsx';
import Modal from '../components/Modal.jsx';
import TablePagination from '../components/TablePagination.jsx';
import { toast } from '../components/toast.js';

const RFI_STATUSES = ['DRAFT', 'OPEN', 'ANSWERED', 'CLOSED', 'VOID'];
const emptyRfi = { title_vi: '', question: '', discipline: '', due_on: '', respondent_id: '', zone_id: '' };
const emptySheet = { code: '', title_vi: '', title_en: '', discipline: '', zone_id: '' };
const emptyRevision = { rev_label: '', change_note: '', upload_id: '' };

function label(prefix, value) {
  const key = `${prefix}.${value}`;
  const text = t(key);
  return text === key ? value : text;
}

function RfiBadge({ status }) {
  return <span className={workflowBadge(status)}>{label('rfi.status', status)}</span>;
}

function DrawingBadge({ status }) {
  return <span className={workflowBadge(status)}>{label('draw.status', status)}</span>;
}

function SheetBadge({ status }) {
  return <span className={workflowBadge(status)}>{label('draw.sheet_status', status)}</span>;
}

export default function RfiDrawings() {
  useLang();
  const canWrite = usePermission('shop', 'write');
  const [projectId] = useProjectSelection();
  const [section, setSection] = useState('rfis');

  // ── RFI ────────────────────────────────────────────────────────────────────
  const [rfiStatus, setRfiStatus] = useState('');
  const [rfiPageSize, setRfiPageSize] = useState(25);
  const [rfiPage, setRfiPage] = useKeyedState(JSON.stringify([projectId, rfiStatus, rfiPageSize]), 1);
  const [rfiReload, setRfiReload] = useState(0);
  const [rfiTotal, setRfiTotal] = useState(0);
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState(emptyRfi);
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState(null);
  const [detailError, setDetailError] = useState(null);
  const [answerOpen, setAnswerOpen] = useState(false);
  const [answerText, setAnswerText] = useState('');
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');
  const [zonesList, setZonesList] = useState([]);
  const [ownersList, setOwnersList] = useState([]);

  useEffect(() => {
    let live = true;
    if (!projectId) return () => { live = false; };
    Promise.all([
      projects.zones(projectId).catch(() => []),
      issuesApi.owners(projectId).catch(() => []),
    ]).then(([zList, oList]) => {
      if (!live) return;
      setZonesList(Array.isArray(zList) ? zList : []);
      setOwnersList(Array.isArray(oList) ? oList : []);
    });
    return () => { live = false; };
  }, [projectId]);

  const rfiPageCount = Math.max(1, Math.ceil((rfiTotal || 0) / rfiPageSize));
  const safeRfiPage = Math.min(Math.max(1, rfiPage), rfiPageCount);
  const { data: { rows: rfiRows }, loading: rfiLoading, error: rfiError } = useAsyncResource(
    projectId && section === 'rfis' ? JSON.stringify([projectId, safeRfiPage, rfiPageSize, rfiStatus, rfiReload]) : null,
    async () => {
      const params = { limit: rfiPageSize, offset: (safeRfiPage - 1) * rfiPageSize };
      if (rfiStatus) params.status = rfiStatus;
      const result = await rfis.list(projectId, params);
      setRfiTotal(result.total ?? result.rows.length);
      return { rows: result.rows, total: result.total ?? result.rows.length };
    },
    { rows: [], total: 0 },
  );

  async function openRfi(id) {
    setDetailError(null);
    try {
      setDetail(await rfis.get(id));
    } catch (e) { setDetailError(e); }
  }

  async function refreshRfi() {
    if (detail?.id) await openRfi(detail.id);
    setRfiReload((n) => n + 1);
  }

  async function runRfi(fn, successKey) {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      toast.success(t(successKey));
      setAnswerOpen(false);
      setVoidOpen(false);
      await refreshRfi();
    } catch (e) {
      toast.error(t('rfi.err_action') + e.message);
    } finally { setBusy(false); }
  }

  async function submitCreateRfi(e) {
    e.preventDefault();
    if (!createForm.title_vi.trim()) { toast.error(t('rfi.title_required')); return; }
    if (!createForm.question.trim()) { toast.error(t('rfi.question_required')); return; }
    setBusy(true);
    try {
      await rfis.create(projectId, {
        title_vi: createForm.title_vi.trim(),
        question: createForm.question.trim(),
        discipline: createForm.discipline.trim() || null,
        due_on: createForm.due_on || null,
        respondent_id: createForm.respondent_id.trim() ? Number(createForm.respondent_id) : null,
        zone_id: createForm.zone_id.trim() ? Number(createForm.zone_id) : null,
      });
      toast.success(t('rfi.created'));
      setCreateOpen(false);
      setCreateForm(emptyRfi);
      setRfiReload((n) => n + 1);
    } catch (e2) {
      toast.error(t('rfi.err_create') + e2.message);
    } finally { setBusy(false); }
  }

  function submitAnswer(e) {
    e.preventDefault();
    if (!answerText.trim()) { toast.error(t('rfi.answer_required')); return; }
    runRfi(() => rfis.transition(detail.id, 'ANSWERED', { answer: answerText.trim() }), 'rfi.transition_done');
  }

  function submitVoid(e) {
    e.preventDefault();
    runRfi(() => rfis.transition(detail.id, 'VOID', { reason: voidReason.trim() || null }), 'rfi.transition_done');
  }

  // ── Sổ bản vẽ ──────────────────────────────────────────────────────────────
  const [drawPageSize, setDrawPageSize] = useState(25);
  const [drawPage, setDrawPage] = useKeyedState(JSON.stringify([projectId, drawPageSize]), 1);
  const [drawReload, setDrawReload] = useState(0);
  const [drawTotal, setDrawTotal] = useState(0);
  const [sheetCreateOpen, setSheetCreateOpen] = useState(false);
  const [sheetForm, setSheetForm] = useState(emptySheet);
  const [sheetDetail, setSheetDetail] = useState(null);
  const [sheetError, setSheetError] = useState(null);
  const [revisionForm, setRevisionForm] = useState(emptyRevision);

  const drawPageCount = Math.max(1, Math.ceil((drawTotal || 0) / drawPageSize));
  const safeDrawPage = Math.min(Math.max(1, drawPage), drawPageCount);
  const { data: { rows: sheetRows }, loading: drawLoading, error: drawError } = useAsyncResource(
    projectId && section === 'drawings' ? JSON.stringify([projectId, safeDrawPage, drawPageSize, drawReload]) : null,
    async () => {
      const result = await drawingSheets.list(projectId, { limit: drawPageSize, offset: (safeDrawPage - 1) * drawPageSize });
      setDrawTotal(result.total ?? result.rows.length);
      return { rows: result.rows, total: result.total ?? result.rows.length };
    },
    { rows: [], total: 0 },
  );

  async function openSheet(id) {
    setSheetError(null);
    try {
      setSheetDetail(await drawingSheets.get(id));
      setRevisionForm(emptyRevision);
    } catch (e) { setSheetError(e); }
  }

  async function refreshSheet() {
    if (sheetDetail?.id) await openSheet(sheetDetail.id);
    setDrawReload((n) => n + 1);
  }

  async function runSheet(fn, successKey) {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      toast.success(t(successKey));
      await refreshSheet();
    } catch (e) {
      toast.error(t('draw.err_action') + e.message);
    } finally { setBusy(false); }
  }

  async function submitCreateSheet(e) {
    e.preventDefault();
    if (!sheetForm.code.trim()) { toast.error(t('draw.code_required')); return; }
    setBusy(true);
    try {
      await drawingSheets.create(projectId, {
        code: sheetForm.code.trim(),
        title_vi: sheetForm.title_vi.trim() || null,
        title_en: sheetForm.title_en.trim() || null,
        discipline: sheetForm.discipline.trim() || null,
        zone_id: sheetForm.zone_id.trim() ? Number(sheetForm.zone_id) : null,
      });
      toast.success(t('draw.created'));
      setSheetCreateOpen(false);
      setSheetForm(emptySheet);
      setDrawReload((n) => n + 1);
    } catch (e2) {
      toast.error(t('draw.err_create') + e2.message);
    } finally { setBusy(false); }
  }

  function submitRevision(e) {
    e.preventDefault();
    runSheet(() => drawingSheets.addRevision(sheetDetail.id, {
      rev_label: revisionForm.rev_label.trim() || null,
      change_note: revisionForm.change_note.trim() || null,
      upload_id: revisionForm.upload_id.trim() ? Number(revisionForm.upload_id) : null,
    }), 'draw.revision_created');
  }

  const actions = section === 'rfis'
    ? (canWrite && projectId && <button type="button" className="btn btn-primary" data-testid="rfi-new" onClick={() => setCreateOpen(true)}>{t('rfi.new')}</button>)
    : (canWrite && projectId && <button type="button" className="btn btn-primary" data-testid="drawing-new" onClick={() => setSheetCreateOpen(true)}>{t('draw.new')}</button>);

  return (
    <PageShell title={t('rfi.title')} description={t('rfi.description')} actions={actions}>
      <section className="toolbar" aria-label={t('rfi.title')}>
        <button
          type="button"
          className={section === 'rfis' ? 'btn btn-primary' : 'btn btn-secondary'}
          data-testid="rfis-tab"
          aria-pressed={section === 'rfis'}
          onClick={() => setSection('rfis')}
        >
          {t('rfi.section_rfi')}
        </button>
        <button
          type="button"
          className={section === 'drawings' ? 'btn btn-primary' : 'btn btn-secondary'}
          data-testid="drawings-tab"
          aria-pressed={section === 'drawings'}
          onClick={() => setSection('drawings')}
        >
          {t('rfi.section_drawings')}
        </button>
        {section === 'rfis' && (
          <select className="input" value={rfiStatus} onChange={(e) => setRfiStatus(e.target.value)} aria-label={t('rfi.filter_status')}>
            <option value="">{t('rfi.filter_status')}</option>
            {RFI_STATUSES.map((item) => <option key={item} value={item}>{label('rfi.status', item)}</option>)}
          </select>
        )}
      </section>

      {section === 'rfis' && (
        <>
          {rfiError && <DataState kind="error" error={rfiError} retry={() => setRfiReload((n) => n + 1)} />}
          {!rfiError && !projectId && !rfiLoading && <DataState kind="empty" reason={t('rfi.need_project')} />}
          {!rfiError && projectId && !rfiLoading && rfiRows.length === 0 && <DataState kind="empty" reason={t('rfi.empty')} />}
          {rfiRows.length > 0 && (
            <div className="card table-scroll">
              <table className="table" data-testid="rfis-table">
                <thead>
                  <tr>
                    <th scope="col">{t('rfi.code')}</th>
                    <th scope="col">{t('rfi.field_title')}</th>
                    <th scope="col">{t('g.status')}</th>
                    <th scope="col">{t('rfi.discipline')}</th>
                    <th scope="col">{t('rfi.due_on')}</th>
                    <th scope="col">{t('rfi.updated')}</th>
                    <th scope="col">{t('rfi.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rfiRows.map((row) => (
                    <tr
                      key={row.id}
                      className="clickable-row"
                      tabIndex={0}
                      data-testid="rfi-row"
                      data-status={row.status}
                      onClick={() => openRfi(row.id)}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget && e.target.closest?.('button,a,input,select,textarea')) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openRfi(row.id);
                        }
                      }}
                    >
                      <td><strong>{row.code}</strong></td>
                      <td>{row.title_vi}</td>
                      <td><RfiBadge status={row.status} /></td>
                      <td>{row.discipline || '—'}</td>
                      <td>{formatApiDay(row.due_on)}</td>
                      <td>{formatApiDay(row.updated_at)}</td>
                      <td>
                        <button type="button" className="btn btn-secondary" data-testid="rfi-open"
                          onClick={(e) => { e.stopPropagation(); openRfi(row.id); }}>
                          {t('rfi.open')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <TablePagination
            page={safeRfiPage}
            pageCount={rfiPageCount}
            total={rfiTotal}
            pageSize={rfiPageSize}
            onPageChange={setRfiPage}
            onPageSizeChange={setRfiPageSize}
            unitKey="unit.record"
          />
        </>
      )}

      {section === 'drawings' && (
        <>
          {drawError && <DataState kind="error" error={drawError} retry={() => setDrawReload((n) => n + 1)} />}
          {!drawError && !projectId && !drawLoading && <DataState kind="empty" reason={t('draw.need_project')} />}
          {!drawError && projectId && !drawLoading && sheetRows.length === 0 && <DataState kind="empty" reason={t('draw.empty')} />}
          {sheetRows.length > 0 && (
            <div className="card table-scroll">
              <table className="table" data-testid="drawing-sheets-table">
                <thead>
                  <tr>
                    <th scope="col">{t('draw.code')}</th>
                    <th scope="col">{t('draw.name')}</th>
                    <th scope="col">{t('draw.discipline')}</th>
                    <th scope="col">{t('draw.current_revision')}</th>
                    <th scope="col">{t('g.status')}</th>
                    <th scope="col">{t('draw.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {sheetRows.map((row) => (
                    <tr
                      key={row.id}
                      className="clickable-row"
                      tabIndex={0}
                      data-testid="drawing-sheet-row"
                      data-status={row.status}
                      onClick={() => openSheet(row.id)}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget && e.target.closest?.('button,a,input,select,textarea')) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openSheet(row.id);
                        }
                      }}
                    >
                      <td><strong>{row.code}</strong></td>
                      <td>{row.title_vi || row.title_en || '—'}</td>
                      <td>{row.discipline || '—'}</td>
                      <td>{row.current_revision_no ?? 0}</td>
                      <td><SheetBadge status={row.status} /></td>
                      <td>
                        <button type="button" className="btn btn-secondary" data-testid="drawing-open"
                          onClick={(e) => { e.stopPropagation(); openSheet(row.id); }}>
                          {t('draw.open')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <TablePagination
            page={safeDrawPage}
            pageCount={drawPageCount}
            total={drawTotal}
            pageSize={drawPageSize}
            onPageChange={setDrawPage}
            onPageSizeChange={setDrawPageSize}
            unitKey="unit.record"
          />
        </>
      )}

      {createOpen && (
        <Modal onClose={() => setCreateOpen(false)} maxWidth={560}>
          <h2>{t('rfi.new')}</h2>
          <div className="modal-actions"><button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>{t('g.close')}</button></div>
          <form onSubmit={submitCreateRfi} className="form-grid">
            <label>
              <span>{t('rfi.field_title')}</span>
              <input className="input" data-testid="rfi-title" value={createForm.title_vi} onChange={(e) => setCreateForm({ ...createForm, title_vi: e.target.value })} required />
            </label>
            <label>
              <span>{t('rfi.question')}</span>
              <textarea className="input" data-testid="rfi-question" value={createForm.question} onChange={(e) => setCreateForm({ ...createForm, question: e.target.value })} required />
            </label>
            <label>
              <span>{t('rfi.discipline')}</span>
              <input className="input" data-testid="rfi-discipline" value={createForm.discipline} onChange={(e) => setCreateForm({ ...createForm, discipline: e.target.value })} />
            </label>
            <label>
              <span>{t('rfi.due_on')}</span>
              <input className="input" data-testid="rfi-due-on" type="date" value={createForm.due_on} onChange={(e) => setCreateForm({ ...createForm, due_on: e.target.value })} />
            </label>
            {projectId && ownersList.length > 0 && (
              <label>
                <span>{t('rfi.pick_respondent')}</span>
                <select className="input" data-testid="rfi-respondent-pick" value={createForm.respondent_id}
                  onChange={(e) => setCreateForm({ ...createForm, respondent_id: e.target.value })}>
                  <option value="">{t('g.select')}</option>
                  {ownersList.map((u) => <option key={u.id} value={String(u.id)}>{u.full_name || u.email} (#{u.id})</option>)}
                </select>
              </label>
            )}
            <label>
              <span>{t('rfi.respondent_id')}</span>
              <input className="input" data-testid="rfi-respondent-id" type="number" min="1" value={createForm.respondent_id} onChange={(e) => setCreateForm({ ...createForm, respondent_id: e.target.value })} />
            </label>
            {projectId && zonesList.length > 0 && (
              <label>
                <span>{t('rfi.pick_zone')}</span>
                <select className="input" data-testid="rfi-zone-pick" value={createForm.zone_id}
                  onChange={(e) => setCreateForm({ ...createForm, zone_id: e.target.value })}>
                  <option value="">{t('g.select')}</option>
                  {zonesList.map((z) => <option key={z.id} value={String(z.id)}>{[z.code, z.name_vi].filter(Boolean).join(' — ')} (#{z.id})</option>)}
                </select>
              </label>
            )}
            <label>
              <span>{t('rfi.zone_id')}</span>
              <input className="input" data-testid="rfi-zone-id" type="number" min="1" value={createForm.zone_id} onChange={(e) => setCreateForm({ ...createForm, zone_id: e.target.value })} />
            </label>
            <div className="form-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>{t('g.cancel')}</button>
              <button type="submit" className="btn btn-primary" data-testid="rfi-save" disabled={busy}>{t('g.create')}</button>
            </div>
          </form>
        </Modal>
      )}

      {(detail || detailError) && (
        <Modal onClose={() => { setDetail(null); setDetailError(null); }} maxWidth={760}>
          {detailError && <DataState kind="error" error={detailError} />}
          {detail && (
            <div data-testid="rfi-detail">
              <h2>{detail.code} — {detail.title_vi}</h2>
              <div className="modal-actions"><button type="button" className="btn btn-secondary" onClick={() => { setDetail(null); setDetailError(null); }}>{t('g.close')}</button></div>
              <p className="meta">
                <RfiBadge status={detail.status} />
                {' · '}{t('rfi.due_on')}: {formatApiDay(detail.due_on)}
                {detail.discipline ? ` · ${detail.discipline}` : ''}
              </p>
              <p><strong>{t('rfi.question')}:</strong> {detail.question}</p>
              {detail.answer && <p><strong>{t('rfi.answer_label')}:</strong> {detail.answer}</p>}
              {detail.void_reason && <p className="meta">{t('rfi.void_reason')}: {detail.void_reason}</p>}

              {canWrite && (
                <div className="toolbar">
                  {detail.status === 'DRAFT' && (
                    <button type="button" className="btn btn-primary" disabled={busy} data-testid="rfi-to-open"
                      onClick={() => runRfi(() => rfis.transition(detail.id, 'OPEN'), 'rfi.transition_done')}>
                      {t('rfi.to_open')}
                    </button>
                  )}
                  {detail.status === 'OPEN' && detail.can_answer && (
                    <button type="button" className="btn btn-primary" disabled={busy} data-testid="rfi-to-answer"
                      onClick={() => { setAnswerText(''); setAnswerOpen(true); }}>
                      {t('rfi.to_answer')}
                    </button>
                  )}
                  {detail.status === 'ANSWERED' && (
                    <>
                      <button type="button" className="btn btn-primary" disabled={busy} data-testid="rfi-to-close"
                        onClick={() => runRfi(() => rfis.transition(detail.id, 'CLOSED'), 'rfi.transition_done')}>
                        {t('rfi.to_close')}
                      </button>
                      <button type="button" className="btn btn-secondary" disabled={busy} data-testid="rfi-to-reopen"
                        onClick={() => runRfi(() => rfis.transition(detail.id, 'OPEN'), 'rfi.transition_done')}>
                        {t('rfi.to_reopen')}
                      </button>
                    </>
                  )}
                  {detail.status !== 'CLOSED' && detail.status !== 'VOID' && (
                    <button type="button" className="btn btn-secondary" disabled={busy} data-testid="rfi-to-void"
                      onClick={() => { setVoidReason(''); setVoidOpen(true); }}>
                      {t('rfi.to_void')}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </Modal>
      )}

      {answerOpen && detail && (
        <Modal onClose={() => setAnswerOpen(false)} maxWidth={560}>
          <h2>{t('rfi.answer')}</h2>
          <div className="modal-actions"><button type="button" className="btn btn-secondary" onClick={() => setAnswerOpen(false)}>{t('g.close')}</button></div>
          <form onSubmit={submitAnswer} className="form-grid">
            <label>
              <span>{t('rfi.answer_label')}</span>
              <textarea className="input" data-testid="rfi-answer-text" value={answerText} onChange={(e) => setAnswerText(e.target.value)} required />
            </label>
            <div className="form-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setAnswerOpen(false)}>{t('g.cancel')}</button>
              <button type="submit" className="btn btn-primary" data-testid="rfi-answer-save" disabled={busy || !answerText.trim()}>{t('rfi.answer_save')}</button>
            </div>
          </form>
        </Modal>
      )}

      {voidOpen && detail && (
        <Modal onClose={() => setVoidOpen(false)} maxWidth={520}>
          <h2>{t('rfi.void_title')}</h2>
          <div className="modal-actions"><button type="button" className="btn btn-secondary" onClick={() => setVoidOpen(false)}>{t('g.close')}</button></div>
          <form onSubmit={submitVoid} className="form-grid">
            <label>
              <span>{t('rfi.void_reason')}</span>
              <textarea className="input" data-testid="rfi-void-reason" value={voidReason} onChange={(e) => setVoidReason(e.target.value)} required />
            </label>
            <div className="form-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setVoidOpen(false)}>{t('g.cancel')}</button>
              <button type="submit" className="btn btn-primary" data-testid="rfi-void-save" disabled={busy || !voidReason.trim()}>{t('rfi.void_save')}</button>
            </div>
          </form>
        </Modal>
      )}

      {sheetCreateOpen && (
        <Modal onClose={() => setSheetCreateOpen(false)} maxWidth={560}>
          <h2>{t('draw.new')}</h2>
          <div className="modal-actions"><button type="button" className="btn btn-secondary" onClick={() => setSheetCreateOpen(false)}>{t('g.close')}</button></div>
          <form onSubmit={submitCreateSheet} className="form-grid">
            <label>
              <span>{t('draw.code')}</span>
              <input className="input" data-testid="drawing-code" value={sheetForm.code} onChange={(e) => setSheetForm({ ...sheetForm, code: e.target.value })} required />
            </label>
            <label>
              <span>{t('draw.name')}</span>
              <input className="input" data-testid="drawing-title" value={sheetForm.title_vi} onChange={(e) => setSheetForm({ ...sheetForm, title_vi: e.target.value })} />
            </label>
            <label>
              <span>{t('draw.title_en')}</span>
              <input className="input" data-testid="drawing-title-en" value={sheetForm.title_en} onChange={(e) => setSheetForm({ ...sheetForm, title_en: e.target.value })} />
            </label>
            <label>
              <span>{t('draw.discipline')}</span>
              <input className="input" data-testid="drawing-discipline" value={sheetForm.discipline} onChange={(e) => setSheetForm({ ...sheetForm, discipline: e.target.value })} />
            </label>
            <label>
              <span>{t('draw.zone_id')}</span>
              <input className="input" data-testid="drawing-zone-id" type="number" min="1" value={sheetForm.zone_id} onChange={(e) => setSheetForm({ ...sheetForm, zone_id: e.target.value })} />
            </label>
            <div className="form-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setSheetCreateOpen(false)}>{t('g.cancel')}</button>
              <button type="submit" className="btn btn-primary" data-testid="drawing-save" disabled={busy}>{t('g.create')}</button>
            </div>
          </form>
        </Modal>
      )}

      {(sheetDetail || sheetError) && (
        <Modal onClose={() => { setSheetDetail(null); setSheetError(null); }} maxWidth={820}>
          {sheetError && <DataState kind="error" error={sheetError} />}
          {sheetDetail && (
            <div data-testid="drawing-detail">
              <h2>{sheetDetail.code} — {sheetDetail.title_vi || sheetDetail.title_en || sheetDetail.code}</h2>
              <div className="modal-actions"><button type="button" className="btn btn-secondary" onClick={() => { setSheetDetail(null); setSheetError(null); }}>{t('g.close')}</button></div>
              <p className="meta">
                <SheetBadge status={sheetDetail.status} />
                {' · '}{t('draw.current_revision')}: {sheetDetail.current_revision_no ?? 0}
              </p>

              {canWrite && (
                <form onSubmit={submitRevision} className="card form-grid">
                  <h3>{t('draw.add_revision')}</h3>
                  <label>
                    <span>{t('draw.rev_label')}</span>
                    <input className="input" data-testid="drawing-rev-label" value={revisionForm.rev_label} onChange={(e) => setRevisionForm({ ...revisionForm, rev_label: e.target.value })} />
                  </label>
                  <label>
                    <span>{t('draw.change_note')}</span>
                    <input className="input" data-testid="drawing-change-note" value={revisionForm.change_note} onChange={(e) => setRevisionForm({ ...revisionForm, change_note: e.target.value })} />
                  </label>
                  <label>
                    <span>{t('draw.upload_id')}</span>
                    <input className="input" data-testid="drawing-revision-upload" type="number" min="1" value={revisionForm.upload_id} onChange={(e) => setRevisionForm({ ...revisionForm, upload_id: e.target.value })} />
                  </label>
                  <div className="form-actions">
                    <button type="submit" className="btn btn-primary" data-testid="drawing-add-revision" disabled={busy}>{t('draw.add_revision')}</button>
                  </div>
                </form>
              )}

              <h3>{t('draw.revisions')}</h3>
              {(sheetDetail.revisions?.length ?? 0) === 0 && <p className="meta">{t('draw.no_revisions')}</p>}
              {sheetDetail.revisions?.length > 0 && (
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col">{t('draw.revision_no')}</th>
                      <th scope="col">{t('draw.rev_label')}</th>
                      <th scope="col">{t('g.status')}</th>
                      <th scope="col">{t('draw.issued_on')}</th>
                      <th scope="col">{t('draw.file_name')}</th>
                      <th scope="col">{t('draw.change_note')}</th>
                      <th scope="col">{t('draw.actions')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sheetDetail.revisions.map((rev) => (
                      <tr key={rev.id} data-testid="drawing-revision-row" data-status={rev.status}>
                        <td>{rev.revision_no}</td>
                        <td>{rev.rev_label || '—'}</td>
                        <td><DrawingBadge status={rev.status} /></td>
                        <td>{formatApiDay(rev.issued_on)}</td>
                        <td>{rev.file_name || '—'}</td>
                        <td>{rev.change_note || '—'}</td>
                        <td>
                          {canWrite && rev.status === 'DRAFT' && (
                            <button type="button" className="btn btn-primary" disabled={busy} data-testid="drawing-issue-revision"
                              onClick={() => runSheet(() => drawingSheets.transitionRevision(rev.id, 'ISSUED', { issued_on: todayLocal() }), 'draw.issued_done')}>
                              {t('draw.issue')}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </Modal>
      )}
    </PageShell>
  );
}
