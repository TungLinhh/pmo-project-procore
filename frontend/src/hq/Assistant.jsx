import { MetricRows } from '../components/MetricsPanel.jsx';
// AI Assistant (v0.7.0 §3): semantic Q&A with citations + drafts inbox.
// Enterprise-only ('ai-assistant'): backend 403s below Enterprise; the shell
// hides the nav link, this screen shows an upgrade note if reached directly.
import { useEffect, useState, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { request, getUser } from '../api/index.js';
import { toast } from '../components/toast.js';
import { useConfirm } from '../components/confirm-context.js';
import { ICON } from '../icons.jsx';
import { t, useLang, getLang } from '../i18n/index.js';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { AiGuide, SampleChips, GuideTips, GuideRules, ParsePreview } from '../components/AiGuide.jsx';
import {
  parseProgressPreview, askNowChips,
  progressSamples, progressRules, progressTips, draftTips,
} from './ai-guidance.js';
import PageShell from '../components/PageShell.jsx';
import DataState from '../components/DataState.jsx';
import SourceBadge from '../components/SourceBadge.jsx';
import EntitySafeText from '../components/EntitySafeText.jsx';
import { isCeoAdmin, canApproveDraft, canDismissDraft } from '../components/navigation-access.js';
import { formatApiDate, formatApiDay, formatApiDuration, formatApiNumber } from '../utils/datetime.js';

function safePayload(value) {
  if (value && typeof value === 'object') return value;
  try { const parsed = JSON.parse(value || '{}'); return parsed && typeof parsed === 'object' ? parsed : {}; } catch { return {}; }
}

function Citation({ c, nav }) {
  const typeKey = `ai.citation_type.${c.resource_type}`;
  const resourceLabel = t(typeKey) === typeKey ? t('ai.source_record') : t(typeKey);
  const label = `${resourceLabel} ${formatApiNumber(c.resource_id)}`;
  const projectQuery = c.project_id ? `?project=${c.project_id}` : '';
  const target = {
    issue: `/hq/issues/item?item=${c.resource_id}`,
    construction_schedule_item: `/hq/progress${projectQuery}`,
    schedule_item: `/hq/progress${projectQuery}`,
    shop_drawing: `/hq/shop${projectQuery}`,
    material: `/hq/materials${projectQuery}`,
    material_submittal: `/hq/materials${projectQuery}`,
    ar_line: `/hq/payment${projectQuery}`,
    payment_request: `/hq/payment${projectQuery}`,
    payment: `/hq/payment${projectQuery}`,
    directive: `/hq/issues${projectQuery}`,
    work_item: `/hq/progress${projectQuery}`,
    daily_note: `/field/daily-report${projectQuery}`,
    daily_report: `/field/daily-report${projectQuery}`,
  }[c.resource_type];
  if (target) {
    return <button className="badge" style={{ cursor: 'pointer', margin: '0 4px 4px 0' }} onClick={() => nav(target)} title={t('ai.btn_sources')} aria-label={`${t('ai.btn_sources')}: ${label}`}>{label}</button>;
  }
  return <span className="badge" style={{ margin: '0 4px 4px 0' }} title={t('ai.source_record')}>{label}</span>;
}

const ASSISTANT_TABS = [
  { id: 'ask', label: 'ai.tab_ask2', description: 'ai.tab_ask_desc', icon: ICON.search },
  { id: 'drafts', label: 'ai.tab_proposals', description: 'ai.tab_proposals_desc', icon: ICON.bell },
  { id: 'progress', label: 'ai.tab_progress2', description: 'ai.tab_progress_desc', icon: ICON.edit },
];

function statusLabel(status) {
  const key = `ai.status.${status}`;
  return t(key) === key ? t('ai.lifecycle.unknown') : t(key);
}

function lifecycleLabel(lifecycle) {
  const key = `ai.lifecycle.${lifecycle || 'unknown'}`;
  return t(key) === key ? t('ai.lifecycle.unknown') : t(key);
}

function draftKindLabel(kind) {
  const key = `ai.draft_kind.${kind}`;
  return t(key) === key ? t('ai.draft_kind.other') : t(key);
}

function missingFieldLabel(field) {
  const key = `ai.missing.${field}`;
  return t(key) === key ? t('ai.missing_fields') : t(key);
}

export default function Assistant() {
  useLang();
  const [projectId] = useProjectSelection();
  return <AssistantWorkspace key={projectId || 'all'} projectId={projectId} />;
}

function AssistantWorkspace({ projectId }) {
  const nav = useNavigate();
  const confirm = useConfirm();
  const [params, setParams] = useSearchParams();
  const initialTab = ['ask', 'drafts', 'progress'].includes(params.get('tab')) ? params.get('tab') : 'ask';
  const [tab, setTab] = useState(initialTab);
  const [allowed, setAllowed] = useState(null); // null=loading, false=plan gate
  const [question, setQuestion] = useState(()=>params.get('question')||'');
  const askController = useRef(null);
  const proposalRetry = useRef(null);
  const [entitlementError, setEntitlementError] = useState('');
  const [entitlementRetry, setEntitlementRetry] = useState(0);
  useEffect(() => () => askController.current?.abort(), []);
  const [answer, setAnswer] = useState(null);
  const [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState([]);
  const [draftLoading, setDraftLoading] = useState(false);
  const [draftError, setDraftError] = useState(null);
  const [draftFilter, setDraftFilter] = useState('pending');
  // T50: lọc drafts theo dự án đang chọn hoặc tất cả (nhãn rõ).
  const [draftProject, setDraftProject] = useState('all');
  const [deciding, setDeciding] = useState(null);
  const [progressText, setProgressText] = useState('');
  const [progressProposal, setProgressProposal] = useState(null);
  const [progressRows, setProgressRows] = useState([]);
  const [progressFilter, setProgressFilter] = useState('pending');
  const [progressLoading, setProgressLoading] = useState(false);
  const [progressError, setProgressError] = useState(null);
  const [progressBusy, setProgressBusy] = useState(false);

  useEffect(() => {
    const next = params.get('tab');
    if (['ask', 'drafts', 'progress'].includes(next) && next !== tab) setTab(next);
  }, [params, tab]);

  function selectTab(next) {
    setTab(next);
    setParams((current) => {
      const updated = new URLSearchParams(current);
      updated.set('tab', next);
      return updated;
    }, { replace: true });
  }

  useEffect(() => {
    request('/me/entitlements')
      .then((j) => setAllowed(Array.isArray(j?.features) && j.features.includes('ai-assistant')))
      .catch(setEntitlementError);
  }, [entitlementRetry]);

  const viewer = getUser() || {};
  // T08: CEO là is_ceo flag (role pmo + is_ceo=1); admin theo role. Không so
  // chuỗi role viết thường vì role value đó không tồn tại trong users.role.
  const canApplyProgress = isCeoAdmin(viewer);

  async function loadProgressProposals() {
    if (!projectId) { setProgressRows([]); setProgressLoading(false); setProgressError(null); return; }
    setProgressLoading(true);
    setProgressError(null);
    try {
      const rows = await request(`/ai/progress-proposals?project_id=${projectId}&status=${progressFilter}`);
      setProgressRows(Array.isArray(rows) ? rows : []);
    } catch (e) { setProgressError(e); }
    finally { setProgressLoading(false); }
  }

  useEffect(() => { if (allowed && tab === 'progress') loadProgressProposals(); }, [allowed, tab, projectId, progressFilter]); // eslint-disable-line

  // T50: đổi dự án xóa kết quả/đề xuất cũ — không hiện answer/proposal của
  // project 1 dưới project 2. Danh sách tải lại theo effect riêng.
  useEffect(() => { setAnswer(null); setProgressProposal(null); }, [projectId]);

  async function createProgressProposal() {
    if (!projectId || !progressText.trim()) return;
    setProgressBusy(true);
    try {
      const text = progressText.trim();
      if (!proposalRetry.current || proposalRetry.current.text !== text) proposalRetry.current = { text, key: crypto.randomUUID() };
      const idempotencyKey = proposalRetry.current.key;
      const result = await request('/ai/progress-proposals', {
        method: 'POST', body: { project_id: Number(projectId), text: progressText.trim(), idempotency_key: idempotencyKey },
      });
      if (result.error) throw new Error(result.error);
      setProgressProposal(result.proposal);
      setProgressText('');
      proposalRetry.current = null;
      await loadProgressProposals();
      toast.success(result.replayed ? t('ai.progress_replayed') : t('ai.progress_created'));
    } catch (e) { toast.error(t('ai.progress_err_create') + e.message); }
    finally { setProgressBusy(false); }
  }

  async function applyProgressProposal(id) {
    const approved = await confirm({
      requireReason: true,
      title: t('ai.c_apply_title'),
      message: t('ai.c_apply_msg'),
      confirmText: t('ai.c_apply_btn'), confirmStyle: 'danger',
    });
    if (!approved) return;
    setProgressBusy(true);
    try {
      const result = await request(`/ai/progress-proposals/${id}/apply`, { method: 'POST', body: JSON.stringify({ reason: approved?.reason }) });
      if (result.error) throw new Error(result.error);
      setProgressProposal(result.proposal || null);
      await loadProgressProposals();
      toast.success(t('ai.progress_applied'));
    } catch (e) { toast.error(t('ai.progress_err_apply') + e.message); }
    finally { setProgressBusy(false); }
  }

  async function rollbackProgressProposal(id) {
    const approved = await confirm({
      requireReason: true,
      title: t('ai.c_rollback_title'),
      message: t('ai.c_rollback_msg'),
      confirmText: 'Rollback', confirmStyle: 'danger',
    });
    if (!approved) return;
    setProgressBusy(true);
    try {
      const result = await request(`/ai/progress-proposals/${id}/rollback`, { method: 'POST', body: JSON.stringify({ reason: approved?.reason }) });
      if (result.error) throw new Error(result.error);
      setProgressProposal(result.proposal || null);
      await loadProgressProposals();
      toast.success(t('ai.progress_rolled_back'));
    } catch (e) { toast.error(t('ai.progress_err_rollback') + e.message); }
    finally { setProgressBusy(false); }
  }

  async function loadDrafts(status = draftFilter, projectScope = draftProject) {
    setDraftLoading(true);
    setDraftError(null);
    try {
      // T50: project filter server-side; 'all' kèm nhãn rõ ở select bên dưới.
      const scope = projectScope === 'current' && projectId ? `&project_id=${projectId}` : '';
      const r = await request(`/ai/drafts?status=${status}${scope}`);
      setDrafts(Array.isArray(r) ? r : []);
    } catch (e) { setDraftError(e); }
    finally { setDraftLoading(false); }
  }
  // T50: đổi scope dự án tải lại drafts (tab đang mở) — không giữ list cũ.
  useEffect(() => { if (allowed && tab === 'drafts') loadDrafts(); }, [allowed, tab, draftProject, projectId]); // eslint-disable-line

  useEffect(()=>{if(!answer?.queue_url||!['QUEUED','RUNNING'].includes(answer.queue_status))return;let active=true,timer;async function poll(){try{const job=await request(answer.queue_url);if(!active)return;if(job.status==='DONE'){setAnswer({...job.result,queue_status:'DONE'});return;}if(['EXHAUSTED','EXPIRED'].includes(job.status)){setAnswer(current=>({...current,queue_status:job.status}));return;}}catch(e){if(!active)return;if([403,404,410].includes(e.status)){setAnswer(current=>({...current,queue_status:'EXPIRED'}));return;}}if(active)timer=setTimeout(poll,5000);}timer=setTimeout(poll,5000);return()=>{active=false;clearTimeout(timer);};},[answer?.queue_url,answer?.queue_status]);

  async function ask(sample) {
    const prompt=typeof sample==='string'?sample:question;
    if (!prompt.trim()||!projectId||busy) return;
    askController.current?.abort();
    const controller = new AbortController();
    askController.current = controller;
    setBusy(true);
    setAnswer(null);
    try {
      const r = await request('/ai/ask', {
        method: 'POST', body: { question: prompt.trim(), project_id: projectId || undefined, locale:getLang() }, signal: controller.signal,
      });
      if (r.error) {
        // Model nghen nhung da tim thay nguon: hien citations + loi de bam Hoi lai.
        if ((r.citations || []).length) setAnswer({ answer: '', error: r.error, citations: r.citations });
        throw new Error(r.error);
      }
      setAnswer(r);
    } catch (e) {
      if (controller.signal.aborted) return;
      setAnswer({ answer: '', error: e.message, code: e.code, request_id: e.requestId, citations: e.response?.citations || [], answer_source: 'retrieved_sources', index_status: e.response?.index_status });
    } finally { if (!controller.signal.aborted) setBusy(false); }
  }

  async function decide(draft, how) {
    const id = draft.id;
    const appliesProgress = how === 'approve' && draft.kind === 'progress_update';
    const appliesSchedule = how === 'approve' && draft.kind === 'schedule_replan';
    // U6: approve gửi thông báo ra ngoài — bắt xác nhận, chống click nhầm.
    const ok = await confirm({
      requireReason: how === 'approve',
      title: appliesProgress ? t('ai.c_apply_title') : appliesSchedule ? t('ai.c_schedule_apply_title') : how === 'approve' ? t('ai.c_approve_title') : t('ai.c_dismiss_title'),
      message: appliesProgress ? t('ai.c_apply_msg') : appliesSchedule ? t('ai.c_schedule_apply_msg') : how === 'approve'
        ? t('ai.c_approve_msg')
        : t('ai.c_dismiss_msg'),
      confirmText: appliesProgress ? t('ai.c_apply_btn') : appliesSchedule ? t('ai.schedule_apply') : how === 'approve' ? t('ai.approve_btn') : t('ai.dismiss_btn'),
      confirmStyle: how === 'approve' ? 'danger' : 'primary',
    });
    if (!ok) return;
    setDeciding(id);
    try {
      const r = await request(`/ai/drafts/${id}/${how}`, { method: 'POST', body: JSON.stringify({ reason: ok?.reason }) });
      if (r.error) throw new Error(r.error);
      toast.success(how === 'approve' ? t('ai.approved_toast') : t('ai.dismissed_toast'));
      loadDrafts();
    } catch (e) { toast.error(t('ai.err_generic') + e.message); }
    finally { setDeciding(null); }
  }

  if (entitlementError) return <PageShell title={t('ai.h1')} description={t('ai.page_meta')}><DataState kind="error" reason={t('ai.entitlement_error')} requestId={entitlementError.requestId} retry={() => { setEntitlementError(null); setEntitlementRetry(n => n + 1); }} /></PageShell>;
  if (allowed === null) return <PageShell title={t('ai.h1')} description={t('ai.page_meta')}><DataState kind="loading" /></PageShell>;
  if (allowed === false) {
    return <PageShell title={t('ai.h1')} description={t('ai.page_meta')}><DataState kind="empty" reason={t('ai.enterprise_only')} /></PageShell>;
  }

  return (
    <PageShell className="assistant-page-shell" title={t('ai.h1')} description={t('ai.page_meta')}>
      <nav className="assistant-tabs" role="tablist" aria-label={t('workspace.tabs')} data-testid="assistant-tabs">
        {ASSISTANT_TABS.map(({ id, label, description, icon: TabIcon }) => (
          <button key={id} id={`assistant-tab-${id}`} type="button" role="tab" aria-selected={tab === id}
            aria-controls={`assistant-panel-${id}`} data-testid="assistant-tab" data-tab={id}
            className={`assistant-workspace-tab${tab === id ? ' active' : ''}`} onClick={() => selectTab(id)}>
            <span className="assistant-workspace-tab-title"><TabIcon size={15} aria-hidden="true" />{t(label)}</span>
            <span data-testid="assistant-tab-description">{t(description)}</span>
          </button>
        ))}
      </nav>

      {tab === 'ask' && (
        <section id="assistant-panel-ask" role="tabpanel" aria-labelledby="assistant-tab-ask" data-testid="assistant-two-pane" className="assistant-two-pane">
          <section className="section assistant-compose" aria-label={t('ai.tab_ask2')}>
            <label className="assistant-question-label" htmlFor="assistant-question">{t('ai.tab_ask2')}</label>
            <textarea id="assistant-question" data-testid="ai-question" aria-label={t('ai.ph_submittal')} value={question} onChange={e => setQuestion(e.target.value)} placeholder={t('ai.ph_submittal')} rows={3}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } }} />
            <button data-testid="ai-ask" className="btn assistant-ask-button" onClick={ask} disabled={busy || !question.trim() || !projectId}>
              <ICON.search size={13} />{busy ? t('ai.busy_thinking') : t('ai.btn_ask')}
            </button>
            {/* T49/B2: 3 chips hỏi ngay — bấm là hỏi luôn (một lần thực thi). */}
            <div className="assistant-ask-now" data-testid="assistant-ask-now">
              {askNowChips().map((chip) => (
                <button key={chip.text} type="button" className="ai-guide-chip" data-testid="assistant-ask-now-chip"
                  title={chip.text} aria-label={chip.label} disabled={busy || !projectId}
                  onClick={() => { setQuestion(chip.text); ask(chip.text); }}>{chip.label}</button>
              ))}
            </div>
            {!projectId && <p className="meta assistant-project-hint" role="status">{t('aiguide.pick_project')}</p>}
          </section>

          <section className="section assistant-examples-panel" aria-label={t('ai.sample_click_to_ask')}>
            <div className="assistant-example-groups" data-testid="assistant-examples">
              <p className="assistant-example-hint" data-testid="assistant-example-hint">{t('ai.sample_click_to_ask')}</p>
              {[
                ['status', ['pillars', 'weekly', 'shop', 'materials', 'payments', 'spi']],
                ['delay', ['delayed', 'causes']],
                ['changes', ['changes']],
              ].map(([group, keys]) => (
                <section className="assistant-example-group" key={group}>
                  <h2>{t(`demo.examples.${group}`)}</h2>
                  <div className="assistant-example-list">
                    {keys.map((key) => {
                      const sample = t(key === 'changes' ? 'demo.question.changes' : `ux.sample.${key}`);
                      const label = key === 'spi' ? t('ai.sample_progress_index') : sample;
                      return <button key={key} type="button" className="ai-guide-chip" data-testid="assistant-sample" title={sample} aria-label={sample}
                        onClick={() => { setQuestion(sample); ask(sample); }}>{label}</button>;
                    })}
                  </div>
                </section>
              ))}
            </div>
          </section>

          <section className="section assistant-results" aria-labelledby="assistant-result-heading" data-testid="assistant-result">
            <h2 id="assistant-result-heading">{t('ai.answer_title')}</h2>
            {busy && <DataState kind="loading" reason={t('ai.answer_loading')} />}
            {!busy && !answer && <div data-testid="assistant-result-empty"><DataState kind="empty" reason={projectId ? t('ai.answer_waiting') : t('aiguide.pick_project')} /></div>}
            {answer && <div className="assistant-answer-body">
              {answer.index_status === 'stale' && <div className="ai-warning" role="status">{t('opsui.index_stale')}</div>}
              {answer.answer_source && <div data-testid="assistant-result-source"><SourceBadge source={answer.answer_source} detail={t('ai.answer_source_detail')} /></div>}
              {answer.queue_status && <p role="status" data-testid="answer-queue">{t(`ai.queue.${answer.queue_status}`)}</p>}
              {answer.fallback && <p className="assistant-fallback" role="status" data-testid="answer-fallback">{t('ai.answer_fallback')}</p>}
              {answer.metrics && <div data-testid="assistant-metric-results"><MetricRows metrics={answer.metrics} /></div>}
              {answer.manual_norm_url && <a href={answer.manual_norm_url}>{t('norms.unavailable_hint')}</a>}
              {answer.as_of && <p className="meta">{t('ai.data_as_of')}: {formatApiDate(answer.as_of)}</p>}
              {answer.error && <DataState kind="error" reason={t('ai.answer_error_friendly')} requestId={answer.request_id} retry={() => ask()} />}
              {!answer.error && <EntitySafeText as="div" className="assistant-answer-text">{answer.structured_answer?.summary || answer.answer}</EntitySafeText>}
              {answer.structured_answer?.narratives?.map((n) => <blockquote key={n.source_id}><EntitySafeText>{n.text}</EntitySafeText><small>{t('ai.source_record')} · {formatApiNumber(n.source_id)}</small></blockquote>)}
              <div className="assistant-citations">{(answer.citations || []).map((c, i) => <Citation key={`${c.resource_type}-${c.resource_id}-${i}`} c={c} nav={nav} />)}</div>
              {projectId && /delay|late|deadline|chậm|trễ|hạn/i.test(question) && <button className="btn btn-secondary" data-testid="assistant-decision-set" onClick={() => nav(`/hq/plan-change?project=${projectId}`)}>{t('demo.create_set')}</button>}
              {(answer.provider || answer.warning || answer.code || answer.fallback_reason || answer.latency_ms != null) && (
                <details data-testid="assistant-technical-details" className="assistant-technical-details">
                  <summary>{t('ai.technical_details')}</summary>
                  {answer.warning && <EntitySafeText as="p">{answer.warning}</EntitySafeText>}
                  <dl>
                    {answer.provider && <><dt>{t('ai.provider_name')}</dt><dd>{answer.provider}</dd></>}
                    {answer.model && <><dt>{t('ai.model_name')}</dt><dd>{answer.model}</dd></>}
                    {answer.route_status && <><dt>{t('ai.route_status')}</dt><dd>{answer.route_status}</dd></>}
                    {answer.code && <><dt>{t('ai.request_code')}</dt><dd>{answer.code}</dd></>}
                    {answer.fallback_reason && <><dt>{t('ai.fallback_reason')}</dt><dd>{answer.fallback_reason}</dd></>}
                    {answer.latency_ms != null && <><dt>{t('ai.response_time')}</dt><dd>{formatApiNumber(answer.latency_ms)} {t('ai.milliseconds')}</dd></>}
                  </dl>
                </details>
              )}
            </div>}
          </section>
        </section>
      )}

      {tab === 'progress' && (
        <div id="assistant-panel-progress" role="tabpanel" aria-labelledby="assistant-tab-progress" data-testid="assistant-panel-progress">
          <div className="section" style={{ marginBottom: 8 }}>
            <div className="section-title">{t('ai.progress_title')}</div>
            <div className="meta" style={{ marginBottom: 8 }}>{t('ai.progress_hint_full')}</div>
            <textarea
              value={progressText}
              onChange={(e) => setProgressText(e.target.value)}
              placeholder={t('ai.ph_progress')}
              rows={4}
              style={{ width: '100%', boxSizing: 'border-box', padding: 8 }}
            />
            <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
              <button data-testid="ai-progress-create" className="btn" onClick={createProgressProposal} disabled={progressBusy || !projectId || !progressText.trim()}>
                <ICON.edit size={12} />{progressBusy ? t('ai.busy_creating') : t('ai.progress_create')}
              </button>
              {!projectId && <span className="meta">{t('ai.pick_project')}</span>}
            </div>
            {progressText.trim() && <ParsePreview preview={parseProgressPreview(progressText)} projectChosen={Boolean(projectId)} />}
            <AiGuide title={t('aiguide.tab_progress')}>
              <SampleChips samples={progressSamples()} onPick={setProgressText} note={t('ai.hint_click_sample')} />
              <GuideRules rules={progressRules()} />
              <GuideTips items={progressTips()} />
            </AiGuide>
          </div>
          {progressProposal && (() => {
            const p = safePayload(progressProposal.payload);
            const before = p.before || {};
            const after = p.after || {};
            return <div className="section" style={{ marginBottom: 8 }}>
              <div className="section-title"><EntitySafeText>{progressProposal.title}</EntitySafeText></div>
              <div className="meta">{p.lifecycle ? lifecycleLabel(p.lifecycle) : statusLabel(progressProposal.status)} · {p.target?.code || t('ai.progress_unnamed')}</div>
              <EntitySafeText as="div" className="assistant-answer-text">{progressProposal.body}</EntitySafeText>
              {p.missing_fields?.length > 0 && <div className="login-error">{t('ai.missing_fields')}: {p.missing_fields.map(missingFieldLabel).join(', ')}</div>}
              {p.lifecycle === 'proposed' && <div className="meta">{t('ai.progress_diff', { now: before.progress_percent ?? '—', next: after.progress_percent ?? '—' })}</div>}
              <div style={{ marginTop: 6 }}>
                {(p.citations || []).map((c, i) => <Citation key={`${c.resource_type}-${c.resource_id}-${i}`} c={c} nav={nav} />)}
              </div>
              {progressProposal.status === 'pending' && p.lifecycle === 'proposed' && canApplyProgress && (
                <button className="btn" style={{ marginTop: 8 }} disabled={progressBusy} onClick={() => applyProgressProposal(progressProposal.id)}>
                  <ICON.check size={12} />{t('ai.act_apply_progress')}</button>
              )}
              {progressProposal.status === 'approved' && p.lifecycle === 'applied' && canApplyProgress && (
                <button className="btn btn-secondary" style={{ marginTop: 8 }} disabled={progressBusy} onClick={() => rollbackProgressProposal(progressProposal.id)}>
                  <ICON.back size={12} />{t('ai.act_rollback')}
                </button>
              )}
              {progressProposal.status === 'pending' && p.lifecycle === 'proposed' && !canApplyProgress && (
                <div className="meta" style={{ marginTop: 8 }}>{t('ai.progress_admin_gate')}</div>
              )}
            </div>;
          })()}
          <div className="section">
            <div className="section-title">{t('ai.progress_history_title')}</div>
            <label>{t('g.status')} <select data-testid="progress-status-filter" value={progressFilter} onChange={event => setProgressFilter(event.target.value)}>
              {['pending', 'approved', 'dismissed'].map(status => <option key={status} value={status}>{t(`ai.filter.${status}`)}</option>)}
            </select></label>
            {progressError ? <DataState kind="error" reason={t('ai.err_proposals')} requestId={progressError.requestId} retry={loadProgressProposals} /> :
              progressLoading ? <DataState kind="loading" reason={t('ai.busy_loading_proposals')} /> :
              !projectId ? <DataState kind="empty" reason={t('ai.pick_project')} /> :
              progressRows.length === 0 ? <DataState kind="empty" reason={t('ai.progress_empty')} /> : progressRows.map((row) => {
              const p = safePayload(row.payload);
              return <button key={row.id} className="section" style={{ display: 'block', width: '100%', textAlign: 'left', marginBottom: 6 }} onClick={() => setProgressProposal(row)}>
                <strong><EntitySafeText>{row.title}</EntitySafeText></strong><span className="meta" style={{ display: 'block' }}>{p.lifecycle ? lifecycleLabel(p.lifecycle) : statusLabel(row.status)} · {p.target?.code || t('ai.unknown')}</span>
              </button>;
            })}
          </div>
        </div>
      )}

      {tab === 'drafts' && (
        <div id="assistant-panel-drafts" role="tabpanel" aria-labelledby="assistant-tab-drafts" data-testid="assistant-panel-drafts">
          <div className="filter-bar">
            {['pending', 'approved', 'dismissed'].map(s => (
              <button key={s} className={draftFilter === s ? 'btn' : 'btn btn-secondary'} aria-pressed={draftFilter === s}
                onClick={() => { setDraftFilter(s); loadDrafts(s); }}>{t(`ai.filter.${s}`)}</button>
            ))}
            {/* T50: lọc theo dự án hoặc tất cả (nhãn rõ, không im lặng). */}
            <label>{t('ai.filter_project')}
              <select data-testid="drafts-project-filter" value={draftProject} onChange={(e) => setDraftProject(e.target.value)}>
                <option value="all">{t('ai.filter_all_projects')}</option>
                {projectId && <option value="current">{t('ai.filter_current_project')}</option>}
              </select>
            </label>
          </div>
          <AiGuide title={t('aiguide.tab_drafts')}>
            <GuideTips items={draftTips()} />
          </AiGuide>
          {draftError ? <DataState kind="error" reason={t('ai.err_drafts')} requestId={draftError.requestId} retry={() => loadDrafts()} /> :
            draftLoading ? <DataState kind="loading" reason={t('ai.busy_loading_proposals')} /> :
            drafts.length === 0 ? <DataState kind="empty" reason={t('ai.empty_drafts')} /> :
            drafts.map(d => {
              const bodyGist = String(d.body || '').replace(/\s+/g, ' ').trim();
              const short = bodyGist.length > 200 ? bodyGist.slice(0, 200) + '…' : bodyGist;
              return (
              <div key={d.id} className="section" style={{ marginBottom: 8 }}>
                <div className="section-title"><EntitySafeText>{d.title}</EntitySafeText>
                  <span style={{ fontSize: 12, color: 'var(--c-text-2)' }}>{draftKindLabel(d.kind)} · {d.project_code || ''} · {formatApiDay(d.created_at)}</span>
                </div>
                <EntitySafeText as="div" className="assistant-draft-summary">{short}</EntitySafeText>
                {bodyGist.length > 200 && (
                  <details style={{ fontSize: 12, marginBottom: 8 }}>
                    <summary style={{ cursor: 'pointer', color: 'var(--c-primary)' }}>{t('ai.progress_view_full')}</summary>
                    <EntitySafeText as="div" style={{ whiteSpace: 'pre-wrap', marginTop: 4 }}>{d.body}</EntitySafeText>
                  </details>
                )}
                {d.kind === 'schedule_replan' && (() => {
                  let p = null;
                  try { p = typeof d.payload === 'string' ? JSON.parse(d.payload) : d.payload; } catch { p = null; }
                  if (!p) return null;
                  return (
                    <div className="assistant-scenario-summary">
                      <strong>{t('ai.scenario_label', { id: formatApiNumber(p.scenario_id) })}</strong>
                      <span>{p.feasible ? t('ai.feasible') : t('ai.infeasible')}</span>
                      {p.feasible && p.days_saved != null && <span>{t('ai.saved_days', { duration: formatApiDuration(p.days_saved, 'days') })}</span>}
                      {p.before_days != null && p.after_days != null && <span>{t('ai.duration_compare', { before: formatApiDuration(p.before_days, 'days'), after: formatApiDuration(p.after_days, 'days') })}</span>}
                      {(p.calendar_end || p.target_end_date) && <span>{t('ai.target_date', { date: formatApiDay(p.calendar_end || p.target_end_date) })}</span>}
                      {(p.bottleneck || []).length > 0 && <p>{t('ai.bottlenecks')}: {(p.bottleneck || []).map(b => `${b.locked ? '🔒 ' : ''}${b.name || t('ai.unidentified')}`).join(', ')}</p>}
                      {(p.auto_excluded || []).length > 0 && <p>{t('ai.toast_auto_excluded')}{(p.auto_excluded || []).map(c => c.name || t('ai.unidentified')).join(', ')}</p>}
                      <div className="meta">{t('ai.draft_replan_note')}</div>
                    </div>
                  );
                })()}
                {d.status === 'pending' && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {canApproveDraft(viewer) && (d.kind !== 'progress_update' || safePayload(d.payload).lifecycle === 'proposed') ? (
                      <button className="btn" data-testid="assistant-draft-approve" disabled={deciding === d.id} onClick={() => decide(d, 'approve')}><ICON.check size={12} />{t(d.kind === 'progress_update' ? 'ai.act_apply_progress' : d.kind === 'schedule_replan' ? 'ai.schedule_apply' : 'ai.act_approve_send2')}</button>
                    ) : !canApproveDraft(viewer) ? (
                      <span className="meta" data-testid="assistant-draft-gate-note" style={{ alignSelf: 'center' }}>{t('ai.progress_admin_gate')}</span>
                    ) : <span className="meta">{t('ai.missing_fields')}: {(safePayload(d.payload).missing_fields || []).map(missingFieldLabel).join(', ')}</span>}
                    {canDismissDraft(viewer, d.kind) && (
                      <button className="btn btn-secondary" data-testid="assistant-draft-dismiss" disabled={deciding === d.id} onClick={() => decide(d, 'dismiss')}><ICON.x size={12} />{t('ai.dismiss_btn')}</button>
                    )}
                  </div>
                )}
              </div>
              );
            })}
        </div>
      )}
    </PageShell>
  );
}
