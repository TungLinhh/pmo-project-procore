import { usePermissions } from '../hooks/usePermission.js';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import DecisionSetPanel from '../components/DecisionSetPanel.jsx';
import PageShell from '../components/PageShell.jsx';
import PageState from '../components/PageState.jsx';
import SourceBadge from '../components/SourceBadge.jsx';
import EntitySafeText from '../components/EntitySafeText.jsx';
import ObjectDrawer from '../components/ObjectDrawer.jsx';
import { downloadUploadFile } from '../utils/source-download.js';
import { useConfirm } from '../components/confirm-context.js';
import { request, requestPage, getUser, construction, constructionProgress, masterData } from '../api/index.js';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { t, useLang, getLang } from '../i18n/index.js';
import { formatApiDay, formatApiDuration } from '../utils/datetime.js';
import { newId } from '../utils/id.js';

// T17: deterministic rationale hiển thị theo locale hiện tại (rationale_vi/en
// từ backend, không dịch bằng model). Text nguồn model giữ nguyên + nhãn MODEL.
function rationaleText(explanation) {
  const inner = explanation?.explanation;
  if (!inner) return '';
  if (explanation.answer_source === 'model') return inner.rationale || '';
  return (getLang() === 'vi' ? inner.rationale_vi : inner.rationale_en) ?? inner.rationale ?? '';
}

const FLOW = ['input', 'compare', 'review', 'decision'];

export default function PlanChange() {
  useLang();
  const confirm = useConfirm();
  const [params, setParams] = useSearchParams();
  const [projectId] = useProjectSelection();
  const access=usePermissions();
  const canRead=access.can('control','read'), canWrite=access.can('control','write');
  const [stage, setStageState] = useState(() => FLOW.includes(params.get('step')) ? params.get('step') : 'input');
  const [mode, setMode] = useState('delay');
  const [activity, setActivity] = useState('');
  const [days, setDays] = useState('');
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('');
  const [decisionSet, setDecisionSet] = useState(null);
  const [draft, setDraft] = useState(null);
  const [rows, setRows] = useState([]);
  const [list, setList] = useState([]);
  const [offset, setOffset] = useState(0);
  const [listOffset, setListOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [listTotal, setListTotal] = useState(0);
  const [listLoading, setListLoading] = useState(false);
  const [approvalReason, setApprovalReason] = useState('');
  const [noticeVi, setNoticeVi] = useState('');
  const [noticeEn, setNoticeEn] = useState('');
  const [explanation, setExplanation] = useState(null);
  const [error, setError] = useState('');
  const [requestId, setRequestId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [modelOff, setModelOff] = useState(true);
  const [activitiesList, setActivitiesList] = useState([]);
  // Nguồn của activitiesList: 'activity' (v2) | 'construction_schedule_item'
  // (legacy) | null (không xác định được). id hai bảng khác nhau nên drawer
  // không được đoán loại entity từ sự có mặt của một dòng trong list.
  const [activitiesSource, setActivitiesSource] = useState(null);
  const [departmentsList, setDepartmentsList] = useState([]);
  const [drawerTarget, setDrawerTarget] = useState(null);
  // T51: nút Làm mới ép tải lại ngay cả khi offset đang 0 (mỗi bấm = +1 request).
  const [listReload, setListReload] = useState(0);
  const user = getUser();
  const mayApprove = canWrite && (user?.role === 'admin' || (user?.role === 'pmo' && user?.is_ceo));
  const base = `/projects/${projectId}/planner-drafts`;
  const draftQueryId = Number(params.get('draft') || 0);

  function setStage(next) {
    setStageState(next);
    const query = new URLSearchParams(params);
    query.set('step', next);
    setParams(query, { replace: true });
  }
  function fail(value) {
    setError(value);
    setRequestId(value.requestId || null);
  }
  async function act(fn) {
    setBusy(true);
    setError('');
    setRequestId(null);
    try { await fn(); }
    catch (value) { fail(value); }
    finally { setBusy(false); }
  }

  // T51: thế hệ request — đổi project giữa chừng thì fetch cũ về bị bỏ,
  // không ghi đè set/draft của project mới.
  const projectGen = useRef(0);
  useEffect(() => { projectGen.current += 1; }, [projectId]);
  const sameProject = (gen) => gen === projectGen.current;

  useEffect(() => {
    setDraft(null);
    setDecisionSet(null);
    setRows([]);
    setList([]);
    setListTotal(0);
    setOffset(0);
    setListOffset(0);
    setActivitiesSource(null);
    setError('');
    setRequestId(null);
  }, [projectId]);

  useEffect(() => {
    let live = true;
    if (!canRead || !projectId) return () => { live = false; };
    Promise.all([
      constructionProgress.listActivities(projectId, { limit: 500 })
        .then((page) => {
          const rows = Array.isArray(page) ? page : (page?.rows || []);
          if (rows.length > 0) return { rows, source: 'activity' };
          return construction.schedule(projectId, { limit: 500 })
            .then((legacy) => ({ rows: Array.isArray(legacy) ? legacy : (legacy?.rows || []), source: 'construction_schedule_item' }))
            .catch(() => ({ rows: [], source: null }));
        })
        .catch(() => ({ rows: [], source: null })),
      masterData.departments().catch(() => []),
    ]).then(([acts, depts]) => {
      if (!live) return;
      setActivitiesList(Array.isArray(acts.rows) ? acts.rows : []);
      setActivitiesSource(acts.source);
      setDepartmentsList(Array.isArray(depts) ? depts : []);
    });
    return () => { live = false; };
  }, [canRead, projectId]);

  // T51: URL bước sau (review/decision) mà không có set/draft → kẹp về Input.
  // Không render panel rỗng mang danh bước sau. Deep-link (?draft=) đang tải
  // thì chưa kết luận — đợi fetch xong.
  useEffect(() => {
    if (draftQueryId > 0 && !draft) return;
    if (stage === 'compare' && !decisionSet) setStage('input');
    else if (stage === 'review' && !draft) setStage(decisionSet ? 'compare' : 'input');
  }, [stage, decisionSet, draft, draftQueryId]); // eslint-disable-line

  useEffect(() => {
    let live = true;
    if (!canRead || !projectId || stage !== 'decision') return () => { live = false; };
    setListLoading(true);
    requestPage(`${base}?limit=25&offset=${listOffset}`)
      .then((page) => { if (live) { setList(page.rows); setListTotal(page.total || 0); } })
      .catch((value) => { if (live) fail(value); })
      .finally(() => { if (live) setListLoading(false); });
    return () => { live = false; };
  }, [canRead, base, projectId, listOffset, listReload, stage, draft?.status]);

  useEffect(() => {
    let live = true;
    if (!canRead || !projectId || !draft || stage !== 'review') return () => { live = false; };
    requestPage(`${base}/${draft.id}/activities?limit=25&offset=${offset}`)
      .then((page) => { if (live) { setRows(page.rows); setTotal(page.total || 0); } })
      .catch((value) => { if (live) fail(value); });
    return () => { live = false; };
  }, [canRead, base, draft, offset, projectId, stage]);

  useEffect(() => {
    if (!canRead || !projectId || draftQueryId <= 0) return;
    const gen = projectGen.current;
    request(`${base}/${draftQueryId}`).then((value) => {
      if (!sameProject(gen)) return;
      setDraft(value);
      setStageState(value.status === 'DRAFT' ? 'review' : 'decision');
      if (value.decision_set_id) request(`/projects/${projectId}/decision-sets/${value.decision_set_id}`).then((set) => { if (sameProject(gen)) setDecisionSet(set); }).catch(fail);
    }).catch(fail);
  // A deep-linked draft is loaded once per id; step changes only update presentation.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRead, base, projectId, draftQueryId]);

  async function create(event) {
    event.preventDefault();
    const gen = projectGen.current;
    await act(async () => {
      const change = mode === 'delay'
        ? { delay_event: { activity_id: Number(activity), duration_working_days: Number(days), reason } }
        : { target_end_date: target };
      const set = await request(`/projects/${projectId}/decision-sets`, {
        method: 'POST', headers: { 'Idempotency-Key': newId() },
        body: { request: change, reason, model_off: modelOff },
      });
      if (!sameProject(gen)) return;
      setDecisionSet(set);
      setDraft(null);
      setRows([]);
      setExplanation(set.explanation);
      setStage('compare');
    });
  }

  async function selectDraft(value) {
    const gen = projectGen.current;
    await act(async () => {
      const selected = await request(`${base}/${value.id}`);
      if (!sameProject(gen)) return;
      setDraft(selected);
      if (selected.decision_set_id) setDecisionSet(await request(`/projects/${projectId}/decision-sets/${selected.decision_set_id}`));
      if (!sameProject(gen)) return;
      setOffset(0);
      setNoticeVi(selected.result.notices?.vi || '');
      setNoticeEn(selected.result.notices?.en || '');
      setExplanation(decisionSet?.explanation || null);
      setStage('review');
    });
  }

  async function approve() {
    const accepted = await confirm({ title: t('ux.review_title'), message: t('ux.review_hint'), confirmText: t('planner.approve'), confirmStyle: 'danger' });
    if (!accepted) return;
    await act(async () => {
      if (draft.decision_set_id) {
        const set = await request(`/projects/${projectId}/decision-sets/${draft.decision_set_id}/approve`, {
          method: 'POST', body: { draft_id: draft.id, reason: approvalReason },
        });
        setDecisionSet(set);
        setDraft(set.drafts.find((item) => item.id === draft.id));
      } else setDraft(await request(`${base}/${draft.id}/approve`, { method: 'POST', body: { reason: approvalReason } }));
      setStage('decision');
    });
  }

  useEffect(()=>{if(canRead && !canWrite)setStage('decision');},[canRead,canWrite]); // eslint-disable-line
  const activeIndex = Math.max(0, FLOW.indexOf(stage));
  const stepAvailable = (index) => index === 0 || (index === 1 && !!decisionSet) || (index === 2 && !!draft) || (index === 3 && (!!decisionSet || !!draft));
  const plan = draft?.result.plan;
  const actMap = new Map(activitiesList.map((item) => [Number(item.id), item]));
  const deptMap = new Map(departmentsList.map((item) => [Number(item.id), item]));
  const stepNav = <ol className="workflow-steps" data-testid="planner-workflow">{FLOW.map((step, index) => (
    <li key={step} aria-current={index === activeIndex ? 'step' : undefined}>
      <button type="button" data-testid={`planner-step-${step}`} disabled={!stepAvailable(index)} title={!stepAvailable(index) ? t('planner.reason_step_locked') : undefined} onClick={() => setStage(step)}>
        <span>{index + 1}</span>{t(`ux.step.${step}`)}
      </button>
    </li>
  ))}</ol>;

  if (access.loading) return <PageState kind="loading" />;
  if (access.error) return <PageState error={access.error} retry={access.retry} />;
  if (!canRead) return <PageState kind="forbidden" />;
  if (error?.status===403 || error?.status===404) return <PageState error={error} />;
  if (!projectId) return <PageShell title={t('planner.title')} description={t('planner.draft_only')}><PageState kind="empty" reason={t('planner.select_project')} /></PageShell>;

  return <div data-testid="plan-change">
    <PageShell className="planner-page" title={t('planner.title')} description={t('planner.draft_only')}>
      {canWrite ? stepNav : <PageState reason={t('access.read_only')} />}
      {error && <PageState kind="error" error={typeof error==='object'?error:undefined} reason={typeof error==='string'?error:undefined} requestId={requestId} />}
      <section className="planner-step-panel" data-testid="planner-step-panel" data-step={stage}>
        {stage === 'input' && canWrite && <form onSubmit={create} className="pillar-card" data-testid="planner-input-step">
          <h2>{t('planner.input_title')}</h2>
          <label>{t('planner.mode')} <select data-testid="planner-mode" value={mode} onChange={(event) => setMode(event.target.value)}><option value="delay">{t('planner.delay')}</option><option value="target">{t('planner.target')}</option></select></label>
          {mode === 'delay' ? <>
            {activitiesList.length > 0 && (
              <label>{t('planner.pick_activity')}
                <select data-testid="planner-activity-pick" value={activity} onChange={(event) => setActivity(event.target.value)}>
                  <option value="">{t('g.select')}</option>
                  {activitiesList.map((item) => (
                    <option key={item.id} value={String(item.id)}>
                      {[item.code || item.wbs_code, item.name_vi || item.name_en].filter(Boolean).join(' — ')} (#{item.id})
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>{t('planner.activity')} <input data-testid="planner-activity" type="number" min="1" required value={activity} onChange={(event) => setActivity(event.target.value)} /></label>
            <label>{t('planner.days')} <input data-testid="planner-days" type="number" min="0" required value={days} onChange={(event) => setDays(event.target.value)} /></label>
          </> : <label>{t('planner.target')} <input data-testid="planner-target-date" type="date" required value={target} onChange={(event) => setTarget(event.target.value)} /></label>}
          <label>{t('planner.reason')} <textarea data-testid="planner-reason" required maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
          <label className="planner-model-toggle"><input type="checkbox" checked={modelOff} onChange={(event) => setModelOff(event.target.checked)} />{t('planner.model_off')}</label>
          <button className="btn" data-testid="planner-submit" disabled={busy}>{t('planner.create')}</button>
        </form>}

        {stage === 'compare' && <div data-testid="planner-compare-step">
          <div className="planner-step-actions"><button className="btn btn-secondary" onClick={() => setStage('input')}>{t('history.previous')}</button></div>
          <DecisionSetPanel set={decisionSet} busy={busy} onSelect={selectDraft} />
          {explanation && <p className="meta" data-testid="planner-explanation"><SourceBadge source={explanation.answer_source === 'model' ? 'MODEL' : 'DETERMINISTIC'} /> {rationaleText(explanation)}</p>}
        </div>}

        {stage === 'review' && draft && <section data-testid="planner-review-step">
          <div className="planner-step-actions"><button className="btn btn-secondary" onClick={() => setStage('compare')}>{t('history.previous')}</button></div>
          <header className="planner-review-heading"><div>
            <h2 data-testid="planner-draft-status" data-status={draft.status}>{t('planner.draft')} {draft.id} · <span>{t(`planner.draft_state.${draft.status}`)}</span></h2>
            <p>{t('planner.computation')}: {t(`planner.status.${plan?.status || 'UNAVAILABLE'}`)}{plan?.reason ? ` · ${plan.reason}` : ''}</p>
          </div>{decisionSet && <SourceBadge source={decisionSet.answer_source === 'model' ? 'MODEL' : 'DETERMINISTIC'} />}</header>
          <section className="planner-action-plan" data-testid="planner-action-plan">
            <div className="planner-action-plan-head">
              <h3>{t('planner.action_plan_title')}</h3>
              <span className="badge">{t(`planner.draft_state.${draft.status}`)}</span>
            </div>
            <div className="planner-governance-strip">
              <span className="is-done">✓ {t('planner.gov_step_1')}</span>
              <span className={draft.status === 'DRAFT' ? 'is-active' : 'is-done'}>{t('planner.gov_step_2')}</span>
              <span className={draft.status === 'APPROVED' ? 'is-done' : ''}>{draft.status === 'APPROVED' ? '✓ ' : ''}{t('planner.gov_step_3')}</span>
            </div>
            <p className="meta" style={{ margin: '6px 0 0' }}>{t('planner.action_tasks_hint')}</p>
          </section>
          {plan?.assumptions?.map((assumption) => <p key={assumption}><SourceBadge source="ASSUMED" /> <EntitySafeText>{assumption}</EntitySafeText></p>)}
          <dl className="planner-impact-summary">
            <div><dt>{t('planner.finish')}</dt><dd>{plan?.before?.finish_date ? formatApiDay(plan.before.finish_date) : t('g.no_data')} → {plan?.after?.finish_date ? formatApiDay(plan.after.finish_date) : t('g.no_data')}</dd></div>
            <div><dt>{t('planner.shift')}</dt><dd>{plan?.finish_shift?.working_days == null ? t('g.no_data') : formatApiDuration(plan.finish_shift.working_days, 'days')}</dd></div>
            <div><dt>{t('planner.departments')}</dt><dd>{plan?.department_deadline_shifts?.rows?.length ? plan.department_deadline_shifts.rows.length : t('g.no_data')}</dd></div>
          </dl>
          {plan?.department_deadline_shifts?.reason === 'no activity-to-department mapping' && <p role="status">{t('metrics.no_department_mappings')}</p>}
          {plan?.department_deadline_shifts?.rows?.length > 0 && <div className="table-wrap"><table><thead><tr><th scope="col">{t('planner.departments')}</th><th scope="col">{t('planner.before')}</th><th scope="col">{t('planner.after')}</th></tr></thead><tbody>{plan.department_deadline_shifts.rows.map((row) => {
            const dept = deptMap.get(Number(row.department_id));
            const deptLabel = dept ? [dept.code, dept.name_vi].filter(Boolean).join(' — ') : row.department_id;
            return <tr key={row.department_id}><td>{deptLabel}</td><td>{formatApiDay(row.before_deadline)}</td><td>{formatApiDay(row.after_deadline)}</td></tr>;
          })}</tbody></table></div>}
          {total > 0 && <div className="table-wrap"><table><thead><tr><th scope="col">{t('planner.activity')}</th><th scope="col">{t('planner.before')}</th><th scope="col">{t('planner.after')}</th><th scope="col">{t('planner.float')}</th></tr></thead><tbody>{rows.map((row) => {
            const actRow = actMap.get(Number(row.activity_id));
            const actLabel = actRow ? `${[actRow.code || actRow.wbs_code, actRow.name_vi || actRow.name_en].filter(Boolean).join(' — ')} (#${row.activity_id})` : row.activity_id;
            return <tr key={row.activity_id}>
              <td>
                <button type="button" className="link-button" data-testid={`planner-trace-activity-${row.activity_id}`}
                  disabled={!activitiesSource}
                  onClick={() => activitiesSource && setDrawerTarget({ type: activitiesSource, id: row.activity_id })}>
                  {actLabel}
                </button>
              </td>
              <td>{formatApiDay(row.before.start_date)} — {formatApiDay(row.before.end_date)}</td>
              <td>{formatApiDay(row.after.start_date)} — {formatApiDay(row.after.end_date)}</td>
              <td>{row.float_consumed_working_days == null ? t('g.no_data') : formatApiDuration(row.float_consumed_working_days, 'days')}</td>
            </tr>;
          })}</tbody></table><div className="table-page-actions"><button disabled={!offset} onClick={() => setOffset((value) => value - 25)}>{t('history.previous')}</button><span>{offset + 1}–{Math.min(offset + rows.length, total)} / {total}</span><button disabled={offset + rows.length >= total} onClick={() => setOffset((value) => value + 25)}>{t('history.next')}</button></div></div>}
          {explanation && <p className="meta"><SourceBadge source={explanation.answer_source === 'model' ? 'MODEL' : 'DETERMINISTIC'} /> {rationaleText(explanation)}</p>}
          <section className="planner-notices"><h3>{t('planner.notices_draft')}</h3><label>VI <textarea maxLength={2000} value={noticeVi} onChange={(event) => setNoticeVi(event.target.value)} /></label><label>EN <textarea maxLength={2000} value={noticeEn} onChange={(event) => setNoticeEn(event.target.value)} /></label>
            {draft.status === 'DRAFT' && <button className="btn btn-secondary" disabled={busy} onClick={() => act(async () => setDraft(await request(`${base}/${draft.id}/notices`, { method: 'PATCH', body: { vi: noticeVi, en: noticeEn } })))}>{t('planner.save_notices')}</button>}
          </section>
          {draft.status === 'DRAFT' && <section className="planner-decision-form" data-testid="planner-review-actions">
            {mayApprove ? <><label>{t('planner.approval_reason')} <textarea data-testid="planner-approval-reason" value={approvalReason} onChange={(event) => setApprovalReason(event.target.value)} /></label>
              <div className="planner-action-row"><button className="btn" data-testid="planner-approve" disabled={busy || !approvalReason.trim() || plan?.status !== 'FEASIBLE' || plan?.calendar?.status !== 'APPROVED'} title={!busy && (!approvalReason.trim() || plan?.status !== 'FEASIBLE' || plan?.calendar?.status !== 'APPROVED') ? t('planner.reason_approve_locked') : undefined} onClick={approve}>{t('planner.approve')}</button>
                <button className="btn btn-secondary" disabled={busy || !approvalReason.trim()} onClick={() => act(async () => { setDraft(await request(`${base}/${draft.id}/reject`, { method: 'POST', body: { reason: approvalReason } })); setStage('decision'); })}>{t('planner.reject')}</button></div>
            </> : <PageState kind="empty" reason={t('planner.awaiting_ceo_admin')} />}
          </section>}
          {draft.status !== 'DRAFT' && <button className="btn" onClick={() => setStage('decision')}>{t('planner.view_decision')}</button>}
        </section>}

        {stage === 'decision' && <section data-testid="planner-decision-step">
          {decisionSet && <DecisionSetPanel set={decisionSet} busy={busy} onSelect={selectDraft} />}
          <div className="planner-history-heading"><h2>{t('planner.history')}</h2><button className="btn btn-secondary" data-testid="planner-history-refresh" onClick={() => { setListReload((n) => n + 1); setListOffset(0); }} disabled={listLoading}>{t('g.refresh')}</button></div>
          {listLoading ? <PageState kind="loading" /> : listTotal === 0 ? <PageState kind="empty" reason={t('planner.no_drafts_reason')} /> : <>
            <div className="table-wrap"><table><thead><tr><th scope="col">{t('planner.draft')}</th><th scope="col">{t('planner.state')}</th><th scope="col">{t('planner.reason')}</th></tr></thead><tbody>{list.map((item) => <tr key={item.id}>
              <td><button className="link-button" onClick={() => selectDraft(item)}>{item.id}</button></td><td>{t(`planner.draft_state.${item.status}`)}</td><td><EntitySafeText>{item.reason}</EntitySafeText></td>
            </tr>)}</tbody></table></div>
            {listTotal > 0 && <div className="table-page-actions"><button disabled={!listOffset} onClick={() => setListOffset((value) => Math.max(0, value - 25))}>{t('history.previous')}</button><span>{listOffset + 1}–{Math.min(listOffset + list.length, listTotal)} / {listTotal}</span><button disabled={listOffset + list.length >= listTotal} onClick={() => setListOffset((value) => value + 25)}>{t('history.next')}</button></div>}
          </>}
        </section>}
      </section>
    </PageShell>
    <ObjectDrawer
      entityType={drawerTarget?.type}
      entityId={drawerTarget?.id}
      open={Boolean(drawerTarget)}
      showLineage={true}
      onClose={() => setDrawerTarget(null)}
      onNavigate={(type, id) => setDrawerTarget({ type, id })}
      onOpenFile={(uid, node) => downloadUploadFile(uid, node?.label)}
    />
  </div>;
}
