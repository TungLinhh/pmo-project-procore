import { useEffect, useState } from 'react';
import { requestPage, request } from '../api/index.js';
import { t, useLang, getLang } from '../i18n/index.js';
import { getUser } from '../api/index.js';
import PageState from '../components/PageState.jsx';
import DecisionSetPanel from '../components/DecisionSetPanel.jsx';
import EntitySafeText from '../components/EntitySafeText.jsx';
import SourceBadge from '../components/SourceBadge.jsx';
import { formatApiDate, formatApiNumber } from '../utils/datetime.js';
import { useConfirm } from '../components/confirm-context.js';

export default function PlannerApprovalQueue() {
  useLang();
  const user = getUser();
  const confirm = useConfirm();
  const [rows, setRows] = useState([]);
  const [selected, setSelected] = useState(null);
  const [draft, setDraft] = useState(null);
  const [reason, setReason] = useState('');
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [requestId, setRequestId] = useState(null);

  const pageCount = Math.max(1, Math.ceil(total / 25));
  const safeOffset = Math.min(Math.max(0, offset), (pageCount - 1) * 25);

  async function load() {
    setLoading(true);
    setError('');
    setRequestId(null);
    try {
      const page = await requestPage(`/planner/approval-queue?limit=25&offset=${safeOffset}`);
      setRows(page.rows);
      setTotal(page.total || 0);
      if (selected && !page.rows.some((row) => row.id === selected.id)) setSelected(null);
    } catch (value) {
      setError(value);
      setRequestId(value.requestId || null);
    } finally { setLoading(false); }
  }
  useEffect(() => { load(); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [safeOffset]);

  async function approve() {
    if (!selected || !draft || !reason.trim()) return;
    const accepted = await confirm({ title: t('ux.review_title'), message: t('planner.confirm_selected_option'), confirmText: t('planner.approve'), confirmStyle: 'danger' });
    if (!accepted) return;
    setBusy(true);
    setError('');
    setRequestId(null);
    try {
      const updated = await request(`/projects/${selected.project_id}/decision-sets/${selected.id}/approve`, {
        method: 'POST', body: { draft_id: draft.id, reason },
      });
      setSelected({ ...selected, ...updated });
      setDraft(updated.drafts.find((item) => item.id === draft.id));
      await load();
      setReason('');
    } catch (value) {
      setError(value);
      setRequestId(value.requestId || null);
    } finally { setBusy(false); }
  }

  function projectName(row) {
    const name = getLang() === 'vi' ? row.project?.name_vi : row.project?.name_en;
    return name || row.project?.code || t('g.no_data');
  }

  if (!user || !(user.role === 'admin' || (user.role === 'pmo' && user.is_ceo))) {
    return <PageState kind="empty" reason={t('planner.awaiting_ceo_admin')} />;
  }

  if(error)return <PageState error={error} retry={load} />;
  return <section className="planner-approval-queue" data-testid="planner-approval-queue">
    <header className="approval-queue-heading">
      {/* T53: totals đặt tên riêng sets/drafts — không gọi lẫn số payment/planner. */}
      <div><h2>{t('planner.pending_sets')}</h2><p className="meta" data-testid="approval-queue-totals">{total > 0 ? `${formatApiNumber(total)} ${t('planner.option_sets')} · ${formatApiNumber(rows.reduce((n, r) => n + Number(r.pending_count || 0), 0))} ${t('planner.alternatives_pending')}` : t('planner.queue_help')}</p></div>
      <button className="btn btn-secondary" disabled={loading} onClick={load}>{t('g.refresh')}</button>
    </header>
    {error && <PageState kind="error" error={error} requestId={requestId} />}
    {loading ? <PageState kind="loading" /> : total === 0 ? <PageState kind="empty" reason={t('planner.no_pending_sets')} /> : <>
      <div className="approval-set-list">{rows.map((row) => <article key={row.id} className={`approval-set-item${selected?.id === row.id ? ' is-selected' : ''}`} data-testid="approval-decision-set">
        <div className="approval-set-summary">
          <div><h3>{projectName(row)} · {row.project?.code}</h3><p>{t('planner.option_set')} #{row.id} · {formatApiDate(row.created_at)}</p></div>
          <div className="approval-set-meta"><SourceBadge source={row.answer_source === 'model' ? 'MODEL' : 'DETERMINISTIC'} /><span>{formatApiNumber(row.pending_count)} {t('planner.alternatives_pending')}</span></div>
          <button className="btn btn-secondary" data-testid={`approval-open-set-${row.id}`} onClick={() => { setSelected(row); setDraft(null); setReason(''); }}>{t(selected?.id === row.id ? 'planner.set_open' : 'planner.review_set')}</button>
        </div>
        {selected?.id === row.id && <div className="approval-set-review" data-testid="approval-set-review">
          <DecisionSetPanel set={selected} busy={busy} selectedId={draft?.id} onSelect={(value) => { setDraft(value); setReason(''); }} />
          {draft && <section className="approval-choice" data-testid="approval-choice">
            <h3>{t('planner.selected_option')}: {t(`planner.option.${draft.result.option}`)}</h3>
            <p><EntitySafeText>{draft.reason}</EntitySafeText></p>
            <label>{t('planner.approval_reason')} <textarea data-testid="approval-decision-reason" value={reason} maxLength={2000} onChange={(event) => setReason(event.target.value)} /></label>
            <button className="btn" data-testid="approval-apply-choice" disabled={busy || draft.status !== 'DRAFT' || !reason.trim() || !user} onClick={approve}>{t('planner.approve')}</button>
          </section>}
        </div>}
      </article>)}</div>
      {total > 0 && <div className="table-page-actions"><button disabled={!safeOffset || loading} onClick={() => setOffset(Math.max(0, safeOffset - 25))}>{t('history.previous')}</button><span>{safeOffset + 1}–{Math.min(safeOffset + rows.length, total)} / {formatApiNumber(total)}</span><button disabled={safeOffset + rows.length >= total || loading} onClick={() => setOffset(safeOffset + 25)}>{t('history.next')}</button></div>}
    </>}
  </section>;
}
