import { usePermissions } from '../hooks/usePermission.js';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { request, requestPage, getUser, projects } from '../api/index.js';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { t, useLang } from '../i18n/index.js';
import { formatApiDay, formatApiDuration, formatApiNumber } from '../utils/datetime.js';
import { newId } from '../utils/id.js';
import PageShell from '../components/PageShell.jsx';
import PageState from '../components/PageState.jsx';
import EntitySafeText from '../components/EntitySafeText.jsx';
import DecisionSetPanel from '../components/DecisionSetPanel.jsx';
import ResumeResources from '../components/ResumeResources.jsx';
import ProjectHistory from '../components/ProjectHistory.jsx';

const HOLD_STEPS = ['scope', 'reason', 'preview', 'confirm'];
const RESUME_STEPS = ['review', 'options', 'approval'];

function stateLabel(status) {
  const key = `susp.state.${status}`;
  const value = t(key);
  return value === key ? status : value;
}

function rate(value) {
  return value == null ? t('planner.unavailable') : `${formatApiNumber(value, { maximumFractionDigits: 3 })} ${t('susp.pp_day')}`;
}

export default function Suspensions() {
  const [projectId] = useProjectSelection();
  return <ProjectSuspensions key={projectId || 'none'} projectId={projectId} />;
}

function ProjectSuspensions({ projectId }) {
  useLang();
  const access=usePermissions();
  const canRead=access.can('control','read'), canWrite=access.can('control','write');
  const [rows, setRows] = useState([]);
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [scope, setScope] = useState('project');
  const [ids, setIds] = useState('');
  const [reason, setReason] = useState('');
  const [start, setStart] = useState('');
  const [duration, setDuration] = useState('');
  const [hold, setHold] = useState(null);
  const [decisionReason, setDecisionReason] = useState('');
  const [resumeDate, setResumeDate] = useState('');
  const [availableDays, setAvailableDays] = useState('');
  const [review, setReview] = useState(null);
  const [decisionSet, setDecisionSet] = useState(null);
  const [draft, setDraft] = useState(null);
  const [flow, setFlow] = useState('hold');
  const [step, setStep] = useState('scope');
  const [error, setError] = useState('');
  const [requestId, setRequestId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [zonesList, setZonesList] = useState([]);
  const user = getUser();
  const mayApprove = canWrite && (user?.role === 'admin' || (user?.role === 'pmo' && user?.is_ceo));
  const base = `/projects/${projectId}/suspensions`;
  const steps = flow === 'hold' ? HOLD_STEPS : RESUME_STEPS;

  async function refresh() {
    const page = await requestPage(`${base}?limit=25&offset=${offset}`);
    setRows(page.rows);
    setTotal(page.total || 0);
  }
  useEffect(() => {
    let live = true;
    if (!canRead || !projectId) return () => { live = false; };
    requestPage(`${base}?limit=25&offset=${offset}`).then((page) => {
      if (live) { setRows(page.rows); setTotal(page.total || 0); }
    }).catch((value) => { if (live) { setError(value); setRequestId(value.requestId || null); } });
    return () => { live = false; };
  }, [canRead, base, projectId, offset]);

  useEffect(() => {
    let live = true;
    if (!canRead || !projectId) return () => { live = false; };
    projects.zones(projectId).then((list) => {
      if (live) setZonesList(Array.isArray(list) ? list : []);
    }).catch(() => { if (live) setZonesList([]); });
    return () => { live = false; };
  }, [canRead, projectId]);

  async function act(fn) {
    setBusy(true);
    setError('');
    setRequestId(null);
    try { await fn(); await refresh(); }
    catch (value) { setError(value); setRequestId(value.requestId || null); }
    finally { setBusy(false); }
  }

  function resetHoldFlow() {
    setFlow('hold');
    setStep('scope');
    setHold(null);
    setReview(null);
    setDecisionSet(null);
    setDraft(null);
    setReason('');
    setStart('');
    setDuration('');
    setIds('');
    setDecisionReason('');
    setResumeDate('');
    setAvailableDays('');
  }

  function continueScope() {
    const selectedIds = ids.split(',').map((value) => value.trim()).filter(Boolean);
    if (scope !== 'project' && (!selectedIds.length || selectedIds.some((value) => !/^\d+$/.test(value)))) {
      setError(t(scope === 'zone' ? 'susp.zone_ids_required' : 'susp.package_ids_required'));
      return;
    }
    setError('');
    setStep('reason');
  }

  async function createHold(event) {
    event.preventDefault();
    await act(async () => {
      const selectedIds = scope === 'project' ? [] : ids.split(',').map((value) => Number(value.trim()));
      const created = await request(base, {
        method: 'POST', headers: { 'Idempotency-Key': newId() },
        body: { scope, scope_ids: selectedIds, reason, start_date: start, expected_duration_days: duration === '' ? null : Number(duration) },
      });
      setHold(created);
      setReview(null);
      setDecisionSet(null);
      setDraft(null);
      setStep('preview');
    });
  }

  async function selectHold(id) {
    await act(async () => {
      const selected = await request(`${base}/${id}`);
      setHold(selected);
      setFlow('hold');
      setStep(selected.status === 'DRAFT' ? 'preview' : 'confirm');
      // T52: đổi hold reset lý do/date của hold trước — không lẫn sang hold mới.
      setDecisionReason('');
      setResumeDate('');
      setAvailableDays('');
      setReason('');
      setReview(null);
      setDecisionSet(null);
      setDraft(null);
    });
  }

  async function approveHold() {
    await act(async () => {
      const approved = await request(`${base}/${hold.id}/approve`, { method: 'POST', body: { reason: decisionReason } });
      setHold(approved);
    });
  }

  async function beginResume() {
    await act(async () => {
      setFlow('resume');
      setStep('review');
      setDecisionSet(null);
      setDraft(null);
      // T52: lý do nối lại luôn trống mới — không dùng lại lý do tạm dừng cũ.
      setReason('');
      setDecisionReason('');
      setResumeDate('');
      setAvailableDays('');
      setReview(await request(`${base}/${hold.id}/review`));
    });
  }

  async function createResumeOptions(event) {
    event.preventDefault();
    await act(async () => {
      const set = await request(`${base}/${hold.id}/resume-decision-set`, {
        method: 'POST', headers: { 'Idempotency-Key': newId() },
        body: { resume_date: resumeDate, available_working_days: Number(availableDays), reason },
      });
      setDecisionSet(set);
      setStep('options');
    });
  }

  async function selectResumeDraft(selected) {
    setDraft(selected);
    setDecisionReason('');
    setStep('approval');
  }

  async function approveResume() {
    await act(async () => {
      const updated = await request(`/projects/${projectId}/decision-sets/${draft.decision_set_id}/approve`, {
        method: 'POST', body: { draft_id: draft.id, reason: decisionReason },
      });
      setDecisionSet(updated);
      setDraft(updated.drafts.find((item) => item.id === draft.id));
      setHold(await request(`${base}/${hold.id}`));
    });
  }

  if (access.loading) return <PageState kind="loading" />;
  if (access.error) return <PageState error={access.error} retry={access.retry} />;
  if (!canRead) return <PageState kind="forbidden" />;
  if (error?.status===403 || error?.status===404) return <PageState error={error} />;
  if (!projectId) return <PageShell title={t('susp.title')} description={t('susp.draft_only')}><PageState kind="empty" reason={t('planner.select_project')} /></PageShell>;

  const activeIndex = Math.max(0, steps.indexOf(step));
  const stepNav = <ol className="workflow-steps" data-testid="suspension-workflow">{steps.map((name, index) => <li key={name} aria-current={index === activeIndex ? 'step' : undefined}>
    <button type="button" disabled={index > activeIndex} title={index > activeIndex ? t('susp.reason_step_locked') : undefined} onClick={() => index < activeIndex && setStep(name)}><span>{index + 1}</span>{t(`susp.step.${name}`)}</button>
  </li>)}</ol>;
  const pillarKeys = ['construction', 'shop_drawings', 'materials', 'payments'];
  const checklist = review?.checklist || [];

  return <div data-testid="suspensions-screen">
    <PageShell title={t('susp.title')} description={t('susp.draft_only')} actions={canWrite && <button className="btn btn-secondary" onClick={resetHoldFlow}>{t('susp.new_hold')}</button>}>
      {error && <PageState kind="error" error={typeof error==='object'?error:undefined} reason={typeof error==='string'?error:undefined} requestId={requestId} />}
      <section className="planner-step-panel" data-testid="planner-step-panel" data-flow={flow} data-step={step}>
        {canWrite ? stepNav : <PageState reason={t('access.read_only')} />}
        {canWrite && flow === 'hold' && step === 'scope' && <section className="pillar-card" data-testid="hold-scope-step">
          <h2>{t('susp.step.scope')}</h2>
          <label>{t('susp.scope')} <select data-testid="hold-scope-mode" value={scope} onChange={(event) => setScope(event.target.value)}>{['project', 'zone', 'package'].map((value) => <option key={value} value={value}>{t(`susp.${value}`)}</option>)}</select></label>
          {scope !== 'project' && <label>{t(scope === 'zone' ? 'susp.zone_ids' : 'susp.package_ids')} <input data-testid="hold-scope-ids" value={ids} onChange={(event) => setIds(event.target.value)} placeholder={t('susp.scope_ids_example')} /></label>}
          {scope === 'zone' && projectId && zonesList.length > 0 && (
            <div style={{ display: 'grid', gap: 6, marginTop: 6 }}>
              <span className="meta">{t('susp.pick_zones')}</span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {zonesList.map((z) => {
                  const selected = ids.split(',').map((v) => v.trim()).filter(Boolean);
                  const active = selected.includes(String(z.id));
                  const toggle = () => {
                    const next = active ? selected.filter((v) => v !== String(z.id)) : [...selected, String(z.id)];
                    setIds(next.join(', '));
                  };
                  return (
                    <button
                      type="button"
                      key={z.id}
                      className={`btn btn-sm ${active ? 'btn-primary' : 'btn-secondary'}`}
                      data-testid={`hold-zone-chip-${z.id}`}
                      onClick={toggle}
                    >
                      {[z.code, z.name_vi].filter(Boolean).join(' — ')} (#{z.id})
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div className="planner-action-row"><button className="btn" data-testid="hold-scope-next" disabled={busy} onClick={continueScope}>{t('history.next')}</button></div>
        </section>}

        {canWrite && flow === 'hold' && step === 'reason' && <form className="pillar-card" onSubmit={createHold} data-testid="hold-reason-step">
          <button className="link-button" type="button" onClick={() => setStep('scope')}>{t('history.previous')}</button>
          <h2>{t('susp.step.reason')}</h2>
          <p className="meta">{t(`susp.${scope}`)}{scope !== 'project' && ids ? ` · ${ids}` : ''}</p>
          <label>{t('planner.reason')} <textarea data-testid="hold-reason" required maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
          <label>{t('susp.start')} <input data-testid="hold-start" type="date" required value={start} onChange={(event) => setStart(event.target.value)} /></label>
          <label>{t('susp.duration')} <input type="number" min="0" value={duration} onChange={(event) => setDuration(event.target.value)} /></label>
          <button className="btn" data-testid="hold-create" disabled={busy || !reason.trim() || !start}>{t('susp.create_preview')}</button>
        </form>}

        {flow === 'hold' && step === 'preview' && hold && <section className="pillar-card" data-testid="hold-preview-step">
          <h2>{t('susp.step.preview')}</h2>
          <p>{t('susp.preview_notice')}</p>
          <dl className="planner-impact-summary">
            <div><dt>{t('susp.scope')}</dt><dd>{t(`susp.${hold.scope}`)}{hold.scope_ids?.length ? ` · ${hold.scope_ids.join(', ')}` : ''}</dd></div>
            <div><dt>{t('susp.start')}</dt><dd>{formatApiDay(hold.start_date)}</dd></div>
            <div><dt>{t('susp.duration')}</dt><dd>{hold.expected_duration_days == null ? t('g.no_data') : formatApiDuration(hold.expected_duration_days, 'days')}</dd></div>
          </dl>
          <p><strong>{t('planner.reason')}:</strong> <EntitySafeText>{hold.reason}</EntitySafeText></p>
          {hold.reference_rates?.project && <p>{t('susp.reference')}: {stateLabel(hold.reference_rates.project.status)} · {rate(hold.reference_rates.project.per_working_day)}</p>}
          <div className="planner-action-row"><button className="btn btn-secondary" onClick={() => setStep('reason')}>{t('history.previous')}</button><button className="btn" data-testid="hold-preview-next" onClick={() => setStep('confirm')}>{t('susp.continue_confirm')}</button></div>
        </section>}

        {flow === 'hold' && step === 'confirm' && hold && <section className="pillar-card" data-testid="hold-confirm-step">
          <h2>{t('susp.step.confirm')}</h2>
          <p data-testid="hold-status" data-status={hold.status}>{t('susp.hold')} #{hold.id} · {stateLabel(hold.status)}</p>
          <p><EntitySafeText>{hold.reason}</EntitySafeText></p>
          {hold.status === 'DRAFT' && (mayApprove ? <>
            <label>{t('planner.approval_reason')} <textarea data-testid="hold-decision-reason" maxLength={2000} value={decisionReason} onChange={(event) => setDecisionReason(event.target.value)} /></label>
            <div className="planner-action-row"><button className="btn" data-testid="hold-approve" disabled={busy || !decisionReason.trim()} onClick={approveHold}>{t('planner.approve')}</button><button className="btn btn-secondary" disabled={busy || !decisionReason.trim()} onClick={() => act(async () => setHold(await request(`${base}/${hold.id}/reject`, { method: 'POST', body: { reason: decisionReason } })))}>{t('planner.reject')}</button></div>
          </> : <PageState kind="empty" reason={t('planner.awaiting_ceo_admin')} />)}
          {canWrite && hold.status === 'ACTIVE' && <div className="planner-action-row"><button className="btn" data-testid="resume-review" disabled={busy} onClick={beginResume}>{t('susp.review')}</button>{mayApprove && <button className="btn btn-secondary" disabled={busy || !decisionReason.trim()} onClick={() => act(async () => setHold(await request(`${base}/${hold.id}/release-covered`, { method: 'POST', body: { reason: decisionReason } })))}>{t('susp.release_covered')}</button>}</div>}
          {hold.status === 'ACTIVE' && mayApprove && <label>{t('planner.approval_reason')} <textarea value={decisionReason} maxLength={2000} onChange={(event) => setDecisionReason(event.target.value)} /></label>}
          {hold.status === 'RELEASED' && <PageState kind="empty" reason={t('susp.already_resumed')} />}
        </section>}

        {flow === 'resume' && step === 'review' && <form className="pillar-card" onSubmit={createResumeOptions} data-testid="resume-review-step">
          <button className="link-button" type="button" onClick={() => { setFlow('hold'); setStep('confirm'); }}>{t('history.previous')}</button>
          <h2>{t('susp.step.review')}</h2>
          {!review ? <PageState kind="loading" /> : <>
            <p>{t('susp.nothing_carried')}</p>
            <div className="resume-pillar-review" data-testid="resume-checklist">{pillarKeys.map((pillar) => {
              const entries = checklist.filter((entry) => entry.pillar === pillar);
              return <section key={pillar} className="resume-pillar-card">
                <h3>{t(`history.pillar.${pillar}`)}</h3>
                {entries.length ? entries.map((entry) => (
                  <p key={entry.key}>
                    <span>{t(`susp.check.${entry.key}`)}</span>
                    <strong>{t(`susp.review_status.${entry.status}`) || entry.status}</strong>
                    {entry.value != null && <small>{formatApiNumber(entry.value)}</small>}
                  </p>
                )) : <p>{t('g.no_data')}</p>}
              </section>;
            })}</div>
            <label>{t('susp.resume_date')} <input data-testid="resume-date" type="date" required value={resumeDate} onChange={(event) => setResumeDate(event.target.value)} /></label>
            <label>{t('susp.available_days')} <input data-testid="resume-days" type="number" min="1" required value={availableDays} onChange={(event) => setAvailableDays(event.target.value)} /></label>
            <label>{t('planner.reason')} <textarea data-testid="resume-reason" required maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
            <button className="btn" data-testid="resume-submit" disabled={busy || hold.status !== 'ACTIVE' || !resumeDate || !availableDays || !reason.trim()} title={!busy && (hold.status !== 'ACTIVE' || !resumeDate || !availableDays || !reason.trim()) ? t('susp.reason_submit_locked') : undefined}>{t('susp.submit_resume')}</button>
          </>}
        </form>}

        {flow === 'resume' && step === 'options' && <section data-testid="resume-options-step">
          <button className="link-button" onClick={() => setStep('review')}>{t('history.previous')}</button>
          <h2>{t('susp.step.options')}</h2>
          <DecisionSetPanel set={decisionSet} busy={busy} onSelect={selectResumeDraft} />
        </section>}

        {flow === 'resume' && step === 'approval' && draft && <section className="pillar-card" data-testid="resume-approval-step">
          <button className="link-button" onClick={() => setStep('options')}>{t('history.previous')}</button>
          <h2>{t('susp.step.approval')}</h2>
          <p data-testid="resume-draft-status" data-status={draft.status}>{t('planner.draft')} #{draft.id} · {t(`planner.draft_state.${draft.status}`)}</p>
          <p>{t(`planner.status.${draft.result.resume?.status || 'UNAVAILABLE'}`)}{draft.result.resume?.reason ? ` · ${draft.result.resume.reason}` : ''}</p>
          {draft.result.resume?.status === 'UNAVAILABLE' && <p>{t('susp.missing_resume')}</p>}
          {draft.result.resume?.status === 'FEASIBLE' && <><ResumeResources projectId={projectId} draftId={draft.id} /><p>{t('susp.rate_required')}: {rate(draft.result.resume?.rates?.project.required_per_working_day)} · {t('susp.reference')}: {rate(draft.result.resume?.rates?.project.reference_per_working_day)}</p></>}
          {hold && <p>{t('susp.hold')} #{hold.id} · {stateLabel(hold.status)}</p>}
          {mayApprove && draft.status === 'DRAFT' && <>
            <label>{t('planner.approval_reason')} <textarea data-testid="resume-decision-reason" value={decisionReason} maxLength={2000} onChange={(event) => setDecisionReason(event.target.value)} /></label>
            <button className="btn" data-testid="resume-approve" disabled={busy || draft.result.resume?.status !== 'FEASIBLE' || !decisionReason.trim()} title={!busy && (draft.result.resume?.status !== 'FEASIBLE' || !decisionReason.trim()) ? t('susp.reason_approve_locked') : undefined} onClick={approveResume}>{t('planner.approve')}</button>
          </>}
          {draft.status === 'APPROVED' && <PageState kind="empty" reason={t('susp.already_resumed')} />}
          <Link to={`/hq/plan-change?project=${projectId}&draft=${draft.id}`}>{t('susp.open_plan')}</Link>
        </section>}
      </section>

      <details key={rows.length > 0 ? 'has-rows' : 'empty'} className="suspension-history" data-testid="suspension-history" open={rows.length > 0}>
        <summary>{t('susp.history')} {total > 0 ? `· ${formatApiNumber(total)}` : ''}</summary>
        {total === 0 && rows.length === 0 ? <PageState kind="empty" reason={t('susp.no_history')} /> : <>
          <div className="table-wrap"><table><thead><tr><th scope="col">{t('planner.draft')}</th><th scope="col">{t('susp.scope')}</th><th scope="col">{t('susp.state')}</th><th scope="col">{t('planner.reason')}</th></tr></thead><tbody>{rows.map((row) => <tr data-testid={`hold-row-${row.id}`} data-status={row.status} key={row.id}>
            <td><button className="link-button" onClick={() => selectHold(row.id)}>{row.id}</button></td><td>{t(`susp.${row.scope}`)}</td><td>{stateLabel(row.status)}</td><td><EntitySafeText>{row.reason}</EntitySafeText></td>
          </tr>)}</tbody></table></div>
          {total > 0 && <div className="table-page-actions"><button disabled={!offset} onClick={() => setOffset((value) => Math.max(0, value - 25))}>{t('history.previous')}</button><span>{offset + 1}–{Math.min(offset + rows.length, total)} / {formatApiNumber(total)}</span><button disabled={offset + rows.length >= total} onClick={() => setOffset((value) => value + 25)}>{t('history.next')}</button></div>}
        </>}
      </details>
      <ProjectHistory projectId={projectId} key={hold?.status} />
    </PageShell>
  </div>;
}
