import { t, useLang } from '../i18n/index.js';
import SourceBadge from './SourceBadge.jsx';
import EntitySafeText from './EntitySafeText.jsx';
import { formatApiCurrency, formatApiDay, formatApiDuration, formatApiNumber } from '../utils/datetime.js';

function optionFor(draft) {
  return draft.result.options?.find((option) => option.type === draft.result.option);
}

function missingLabel(input) {
  const value = String(input || '').toLowerCase();
  if (value.includes('overlap') || value.includes('dependency link')) return t('planner.scope.approved_overlap');
  if (value.includes('package') || value.includes('handover') || value.includes('zone')) return t('planner.scope.approved_package');
  if (value.includes('working days') || value.includes('available productive')) return t('planner.scope.available_capacity');
  if (value.includes('worker') || value.includes('labor') || value.includes('norm') || value.includes('resource') || value.includes('crew') || value.includes('productivity') || value.includes('rate')) return t('planner.scope.approved_labor');
  return t('planner.additional_evidence');
}

function valuesFor(draft) {
  const plan = draft.result.plan;
  const option = optionFor(draft);
  const resume = draft.result.resume;
  const cost = option?.cost_impact;
  // T16: nullworkers không thành 0 — resources rỗng nghĩa là thiếu dữ liệu.
  const resources = Array.isArray(resume?.resources) ? resume.resources : [];
  const resumeWorkers = resources.length
    ? resources.reduce((total, resource) => total + Number(resource.required_daily_workers || 0), 0)
    : null;
  const workers = option?.manpower_impact?.average_daily_workforce ?? resumeWorkers;
  const departmentCount = plan?.department_deadline_shifts?.rows?.length;
  return {
    // T16: finish dự báo và resume date là hai nhãn riêng — không fallback.
    finish: plan?.after?.finish_date ?? null,
    resume: draft.request?.resume_date ?? null,
    shift: plan?.finish_shift?.calendar_days ?? null,
    float: plan?.after?.minimum_float_working_days ?? plan?.after?.min_float_working_days ?? null,
    departments: departmentCount || null,
    workers: Number.isFinite(workers) ? workers : null,
    cost: cost?.status === 'AVAILABLE' && cost.delta != null ? cost : null,
    window: draft.request?.available_working_days ?? null,
  };
}

function showValue(key, draft) {
  const value = valuesFor(draft)[key];
  if (key === 'finish' || key === 'resume') return value ? formatApiDay(value) : t('g.no_data');
  if (key === 'cost') {
    if (!value) return t('g.no_data');
    return value.currency === 'VND' ? formatApiCurrency(value.delta) : `${formatApiNumber(value.delta)} ${value.currency || ''}`.trim();
  }
  if (value == null) return t('g.no_data');
  if (key === 'shift' || key === 'float' || key === 'window') return formatApiDuration(value, 'days');
  if (key === 'workers') return `${formatApiNumber(value, { maximumFractionDigits: 2 })} ${t('planner.people_per_day')}`;
  if (key === 'departments') return `${formatApiNumber(value)} ${t('planner.departments')}`;
  return formatApiNumber(value);
}

const compareKeys = ['finish', 'resume', 'shift', 'float', 'departments', 'workers', 'cost', 'window'];
const compareLabel = (key) => (key === 'resume' ? t('susp.resume_date') : t(`planner.compare.${key}`));

export default function DecisionSetPanel({ set, onSelect, busy, selectedId }) {
  const lang = useLang();
  if (!set) return null;
  const differences = compareKeys.filter((key) => {
    const values = set.drafts.map((draft) => {
      const value = valuesFor(draft)[key];
      return value && typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
    });
    return values.some(Boolean) && new Set(values).size > 1;
  });
  // T16: đề xuất do backend chốt (recommended_id + rank_reason), không phải
  // phần tử đầu mảng — xáo thứ tự client không đổi đề xuất.
  const recommendedId = set.recommended_id ?? set.drafts[0]?.id;
  const source = set.answer_source || set.explanation?.answer_source || 'deterministic';

  return (
    <section className="section decision-set-panel" data-testid="decision-set">
      <header className="decision-set-heading">
        <div>
          <h2>{t('planner.option_set')} #{set.id}</h2>
          <p className="meta"><SourceBadge source={source === 'model' ? 'MODEL' : 'DETERMINISTIC'} /> <span>{t(source === 'model' ? 'planner.ranked_by_free_model' : 'planner.ranking_by_rules')}</span></p>
        </div>
        <span className="badge">{set.status === 'DRAFT' ? t('planner.awaiting_review') : t('planner.decided')}</span>
      </header>
      <p className="decision-set-rationale">{t('planner.rationale_summary')}</p>
      {!set.drafts.length && <p role="status">{t('demo.infeasible')}</p>}
      <div className="decision-alternatives">
        {set.drafts.map((draft) => {
          const recommended = draft.id === recommendedId;
          const label = draft.result.option?.startsWith('RESUME_')
            ? t('susp.resume_option', { days: formatApiDuration(draft.request?.available_working_days, 'days') })
            : t(`planner.option.${draft.result.option}`);
          return (
            <article className={`decision-alternative${recommended ? ' is-recommended' : ''}`} key={draft.id} data-testid="decision-alternative" data-status={draft.status}>
              <div className="decision-alternative-heading">
                <h3>{label}</h3>
                {recommended && <span className="recommendation-badge">{t('planner.recommended')}</span>}
              </div>
              {/* T53: lý do đề xuất do backend chốt (rank_reason) — không phải vị trí. */}
              {recommended && set.rank_reason && <p className="meta" data-testid="recommendation-reason">{set.rank_reason}</p>}
              <span className="badge">{t(`planner.draft_state.${draft.status}`)}</span>
              {differences.length > 0 && <dl className="decision-differences">
                {differences.map((key) => <div key={key} className={key === 'finish' || key === 'shift' ? 'is-key-impact' : ''}>
                  <dt data-testid={`compare-${key}`}>{compareLabel(key)}</dt>
                  <dd data-testid={`compare-${key}-value`}>{showValue(key, draft)}</dd>
                </div>)}
              </dl>}
              <details className="decision-notices">
                <summary>{t('planner.notices_draft')}</summary>
                <p>{draft.result.notices?.[lang] || t('g.no_data')}</p>
              </details>
              {/* T53: một lựa chọn duy nhất (radio) — onSelect giữ một draft. */}
              <label className="decision-choice">
                <input type="radio" name={`decision-set-${set.id}`} data-testid={`planner-choose-${draft.result.option}`}
                  checked={selectedId === draft.id}
                  disabled={busy || draft.status !== 'DRAFT'} onChange={() => onSelect(draft)} />
                {t('planner.review_option')}
              </label>
            </article>
          );
        })}
      </div>
      {set.unavailable?.length > 0 && <section className="decision-unavailable" aria-label={t('planner.unavailable_options')}>
        <h3>{t('planner.unavailable_options')}</h3>
        <div className="decision-unavailable-grid">{set.unavailable.map((option, index) => <article key={`${option.type}-${index}`}>
          <h4>{t(`planner.option.${option.type}`)}</h4>
          <p>{t('planner.not_available_reason')}: {t('planner.not_available_summary')}</p>
          {option.missing_inputs?.length > 0 && <p>{t('planner.missing_inputs')}: {[...new Set(option.missing_inputs.map(missingLabel))].join(' · ')}</p>}
          {(option.reason || option.missing_inputs?.length > 0) && <details><summary>{t('planner.input_detail')}</summary><p><EntitySafeText>{option.reason || ''}</EntitySafeText></p>{option.missing_inputs?.map((input, itemIndex) => <p key={`${input}-${itemIndex}`}><EntitySafeText>{input}</EntitySafeText></p>)}</details>}
        </article>)}</div>
      </section>}
      {set.drafts.length > 1 && <p className="meta">{t('demo.supersede_hint')}</p>}
    </section>
  );
}
