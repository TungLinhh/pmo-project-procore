import { useAsyncResource, useKeyedState } from '../hooks/useAsyncResource.js';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { request } from '../api/index.js';
import { ICON } from '../icons.jsx';
import PieChart from './PieChart.jsx';
import SourceBadge from './SourceBadge.jsx';
import StatusBadge from './StatusBadge.jsx';
import EntitySafeText from './EntitySafeText.jsx';
import { RemoteSection, MetricValue } from './MetricsPanel.jsx';
import { SCurveChart } from '../hq/ControlCenter.jsx';
import { formatApiCurrency, formatApiDate, formatApiDay, formatApiDuration, formatApiNumber, formatApiMetric } from '../utils/datetime.js';
import DataState from './DataState.jsx';
import { t, useLang, getLang } from '../i18n/index.js';

const PILLARS = [
  {
    key: 'construction', metric: 'earned_progress_pct', icon: 'progress',
    workspace: '/hq/progress', dataset: 'schedule',
    secondary: ['planned_progress_pct', 'delay_days', 'spi'],
  },
  {
    key: 'shop_drawings', metric: 'shop_approval_backlog', icon: 'shop',
    workspace: '/hq/submittals', dataset: 'submittals',
    secondary: ['shop.total', 'shop.approved', 'shop.review'],
  },
  {
    key: 'materials', metric: 'materials_overdue', icon: 'materials',
    workspace: '/hq/procurement', dataset: 'material-requests',
    secondary: ['materials.total', 'materials.arrived', 'materials.unknown'],
  },
  {
    key: 'payments', metric: 'payment_cash_pct', icon: 'payment',
    workspace: '/hq/payment', dataset: 'payments',
    secondary: ['payment_paid_amount', 'payment_contract_value', 'payment_overdue_count'],
  },
];

function displayMetric(metric) {
  return formatApiMetric(metric);
}

function translatedStatus(status) {
  const key = `data.status.${String(status || '').toUpperCase()}`;
  const label = t(key);
  return label === key ? t('dashboard.other_status') : label;
}

function stateFor(pillar, metrics, dashboard, attention) {
  const main = metrics.find((metric) => metric.key === pillar.metric);
  const related = (key) => metrics.find((metric) => metric.key === key)?.value;
  const attentionCount = (key) => (attention?.groups || []).find((group) => group.key === key)?.count;
  if (pillar.key === 'payments' && main?.value == null) {
    // % thiếu giá trị hợp đồng, nhưng tiền đã chi (RECORDED) + quá hạn có thật.
    const paid = related('payment_paid_amount');
    const overdue = related('payment_overdue_count');
    if (paid == null && overdue == null) return { kind: 'no_data', reason: main?.unavailable_reason };
    return Number(overdue) > 0 ? { kind: 'late' } : { kind: 'good' };
  }
  if (pillar.key === 'construction' && main?.value == null) {
    // % gia quyền thiếu trọng số lá, nhưng số đếm hoàn thành/tổng vẫn có thật.
    const done = related('schedule_completed_count');
    const total = related('schedule_total_count');
    if (done == null || total == null) return { kind: 'no_data', reason: main?.unavailable_reason };
    if (Number(attentionCount('schedule')) > 0) return { kind: 'late', reason: main?.unavailable_reason };
    return { kind: 'watch', reason: main?.unavailable_reason };
  }
  if (main?.value == null
    || (pillar.key === 'shop_drawings' && (!dashboard?.shop?.available || dashboard.shop.total === 0))
    || (pillar.key === 'materials' && (!dashboard?.materials?.available || dashboard.materials.total === 0))) return { kind: 'no_data', reason: main?.unavailable_reason };
  if (pillar.key === 'construction') {
    const delay = related('delay_days');
    if (delay == null) return { kind: 'no_data', reason: 'delay_days' };
    return delay > 0 ? { kind: 'late' } : { kind: 'good' };
  }
  if (pillar.key === 'materials' && Number(dashboard?.materials?.unknown) > 0) return { kind: 'watch' };
  const overdue = pillar.key === 'shop_drawings' || pillar.key === 'materials'
    ? Number(main.value)
    : Number(related('payment_overdue_count'));
  if (!Number.isFinite(overdue)) return { kind: 'no_data' };
  return overdue > 0 ? { kind: 'late' } : { kind: 'good' };
}

function MetricLine({ label, value, metric, reasonKey, href }) {
  const reason = metric?.value == null ? t(`dashboard.reason.${metric?.key || reasonKey || 'default'}`) : '';
  const shown = value ?? (metric ? displayMetric(metric) : t('g.no_data'));
  return (
    <div className="dashboard-measure" title={reason || undefined}>
      <span>{label}</span>
      {href ? <Link to={href}><strong>{shown}</strong></Link> : <strong>{shown}</strong>}
    </div>
  );
}

function MetricReason({ metric, fallbackKey }) {
  const key = metric?.value == null ? metric?.key : fallbackKey;
  return <small className="dashboard-data-reason">{t(`dashboard.reason.${key || 'default'}`)}</small>;
}

function shopChartData(dashboard) {
  const statusCounts = dashboard?.shop?.statuses || [];
  const color = (status) => status === 'APPROVED' ? 'var(--c-on-track)'
    : ['SUBMITTED', 'REVIEW', 'PENDING'].includes(status) ? 'var(--c-watch)'
      : ['REJECTED', 'OVERDUE'].includes(status) ? 'var(--c-behind)' : 'var(--c-text-3)';
  return statusCounts.map((row) => ({ label: translatedStatus(row.status), value: row.count, color: color(row.status) }));
}

function shopStatusCount(dashboard, statuses) {
  return (dashboard?.shop?.statuses || []).filter((row) => statuses.includes(row.status)).reduce((sum, row) => sum + row.count, 0);
}

function ShopChart({ dashboard }) {
  const data = shopChartData(dashboard);
  if (!dashboard?.shop?.available || dashboard.shop.total === 0) {
    return <p className="dashboard-chart-empty">{t('dashboard.chart_missing')} · {t('dashboard.reason.shop_approval_backlog')}</p>;
  }
  return (
    <div className="dashboard-chart-row" data-testid="shop-status-chart">
      <PieChart data={data} size={72} thickness={13} centerText={formatApiNumber(dashboard.shop.total)} centerSub={t('dashboard.chart_unit.drawings')} />
      <div className="dashboard-chart-legend">{data.filter((row) => row.value > 0).map((row) => <div key={row.label}><i style={{ background: row.color }} /><span>{row.label}</span><strong>{formatApiNumber(row.value)}</strong></div>)}</div>
    </div>
  );
}

// T22: chi tiết tuần gộp mặc định, render lười (mở mới tính hàng), ô null
// hiện thiếu dữ liệu + lý do. Bảng máy chủ phân trang là followup (cần API).
function CurveDetails({ curve, labels }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="dashboard-curve-table" data-testid="dashboard-curve-details" onToggle={(e) => setOpen(e.target.open)}>
      <summary>{t('dashboard.details')}</summary>
      {open && <table><thead><tr><th scope="col">{t('metrics.as_of')}</th><th scope="col">{t('cc.legend_planned_short')}</th><th scope="col">{t('cc.legend_actual')}</th></tr></thead><tbody>{labels.map((date) => {
        const planned = curve.planned.values[curve.planned.labels.indexOf(date)];
        const actual = curve.actual.values[curve.actual.labels.indexOf(date)];
        return <tr key={date}><td>{formatApiDay(date)}</td><td>{planned == null ? t('g.no_data') : formatApiNumber(planned)}</td><td>{actual == null ? t('g.no_data') : formatApiNumber(actual)}</td></tr>;
      })}</tbody></table>}
    </details>
  );
}

function MaterialsChart({ dashboard }) {
  const material = dashboard?.materials;
  if (!material?.available || material.total === 0 || [material.arrived, material.overdue, material.unknown, material.waiting].some((value) => value == null)) {
    return <p className="dashboard-chart-empty">{t('dashboard.chart_missing')} · {t('dashboard.reason.materials_overdue')}</p>;
  }
  const data = [
    { label: t('dashboard.material_arrived'), value: material.arrived, color: 'var(--c-on-track)' },
    { label: t('dashboard.material_overdue'), value: material.overdue, color: 'var(--c-behind)' },
    { label: t('dashboard.material_no_date'), value: material.unknown, color: 'var(--c-text-3)' },
    { label: t('dashboard.material_waiting'), value: material.waiting, color: 'var(--c-watch)' },
  ];
  return (
    <div className="dashboard-chart-row" data-testid="material-status-chart">
      <PieChart data={data} size={72} thickness={13} centerText={formatApiNumber(material.total)} centerSub={t('dashboard.chart_unit.items')} />
      <div className="dashboard-chart-legend">{data.filter((row) => row.value > 0).map((row) => <div key={row.label}><i style={{ background: row.color }} /><span>{row.label}</span><strong>{formatApiNumber(row.value)}</strong></div>)}</div>
    </div>
  );
}

function PaymentChart({ metrics }) {
  const cash = metrics.find((metric) => metric.key === 'payment_cash_pct');
  const earned = metrics.find((metric) => metric.key === 'earned_progress_pct');
  if (cash?.value == null || earned?.value == null) {
    // Fallback trung thực khi thiếu %: KHÔNG vẽ thanh % giả từ số VND/đếm
    // (không cùng đơn vị). Hiện số đã chi + quá hạn có thật + lý do thiếu %.
    const paid = metrics.find((metric) => metric.key === 'payment_paid_amount');
    const overdue = metrics.find((metric) => metric.key === 'payment_overdue_count');
    if (paid?.value == null && overdue?.value == null) {
      const reason = earned?.value == null ? 'earned_progress_pct' : 'payment_cash_pct';
      return <p className="dashboard-chart-empty" data-testid="payment-chart-empty">{t('dashboard.chart_missing')} · {t(`dashboard.reason.${reason}`)}</p>;
    }
    return (
      <div className="dashboard-comparison" data-testid="payment-progress-fallback">
        {paid?.value != null && <div className="dashboard-comparison-row"><span>{t('metrics.payment_paid_amount')}</span><strong>{displayMetric(paid)}</strong></div>}
        {overdue?.value != null && <div className="dashboard-comparison-row"><span>{t('metrics.payment_overdue_count')}</span><strong style={{ color: 'var(--c-behind)' }}>{displayMetric(overdue)}</strong></div>}
        <small className="dashboard-data-reason">{t('dashboard.reason.payment_cash_pct')}</small>
      </div>
    );
  }
  return (
    <div className="dashboard-comparison" data-testid="payment-progress-chart">
      {[[t('dashboard.cash_progress'), cash.value, 'var(--c-primary)'], [t('dashboard.earned_progress'), earned.value, 'var(--c-on-track)']].map(([label, value, color]) => (
        <div className="dashboard-comparison-row" key={label}>
          <span>{label}</span><div className="dashboard-bar"><i style={{ width: `${Math.min(100, Math.max(0, value))}%`, background: color }} /></div><strong>{formatApiNumber(value, { maximumFractionDigits: 1 })}%</strong>
        </div>
      ))}
    </div>
  );
}

function PillarChart({ pillar, metrics, dashboard, curves }) {
  if (pillar.key === 'construction') {
    // earned null nhưng đường cong có số thật: giữ biểu đồ + một dòng chú thích
    // gọn (không nhét vào 3 dòng phụ — dashboard-redesign chốt [3,3,3,3]).
    const actual = curves?.construction?.actual;
    let note = null;
    const earnedNull = !metrics.some((m) => m.key === 'earned_progress_pct' && m.value != null);
    if (earnedNull && Array.isArray(actual?.labels)) {
      let li = -1;
      for (let i = 0; i < actual.labels.length; i++) if (actual.values?.[i] != null) li = i;
      if (li >= 0) {
        // Đơn vị của đường cong do server công bố (VND / % / count…). Trước đây
        // luôn gắn "Hạng mục" nên một số tiền 112.500.000 đọc thành hạng mục.
        const unit = curves?.unit?.construction;
        const raw = actual.values[li];
        const shown = unit === 'VND' ? formatApiCurrency(raw)
          : unit === '%' ? `${formatApiNumber(raw)}%`
            : unit === 'count' ? `${formatApiNumber(raw)} ${t('cc.work_item')}`
              : formatApiNumber(raw);
        note = `${t('cc.legend_actual')}: ${shown} · ${formatApiDay(actual.labels[li])}`;
      }
    }
    return <><SCurveChart curve={curves?.construction} unit={curves?.unit?.construction} title={t('dashboard.construction_curve')} />{note && <p className="dashboard-curve-note" title={t('cc.scurve')}>{note}</p>}</>;
  }
  if (pillar.key === 'shop_drawings') return <ShopChart dashboard={dashboard} />;
  if (pillar.key === 'materials') return <MaterialsChart dashboard={dashboard} />;
  return <PaymentChart metrics={metrics} />;
}

function secondaryMeasures(pillar, metrics, dashboard, attention, projectId) {
  const metric = (key) => metrics.find((row) => row.key === key);
  if (pillar.key === 'construction') {
    const earned = metric('earned_progress_pct');
    const done = metric('schedule_completed_count');
    const total = metric('schedule_total_count');
    if (earned?.value == null && done?.value != null && total?.value != null) {
      // % thiếu trọng số: dòng phụ hiện số thật — đếm hoàn thành, vấn đề mở,
      // quá hạn từ hàng đợi (kèm deep-link), thay vì 3 ô "Chưa có dữ liệu".
      const sched = (attention?.groups || []).find((group) => group.key === 'schedule');
      return [
        { label: t('metrics.schedule_completed_count'), value: `${formatApiNumber(done.value)} / ${formatApiNumber(total.value)}`, metric: done },
        { metric: metric('issues_open'), label: t('metrics.issues_open') },
        sched?.count != null
          ? { label: t('metrics.schedule_overdue_items'), value: formatApiNumber(sched.count), metric: metric('delay_days'), href: `/hq/attention?project=${projectId}&group=schedule` }
          : { metric: metric('delay_days'), label: t('metrics.delay_days') },
      ];
    }
    return pillar.secondary.map((key) => ({ metric: metric(key), label: key === 'spi' ? t('dashboard.schedule_efficiency') : t(`metrics.${key}`) }));
  }
  if (pillar.key === 'shop_drawings') {
    const available = dashboard?.shop?.available && dashboard.shop.total > 0;
    return [
      { label: t('data.total_rows'), value: available ? formatApiNumber(dashboard.shop.total) : t('g.no_data'), reasonKey: 'shop_approval_backlog' },
      { label: t('dashboard.approved'), value: available ? formatApiNumber(shopStatusCount(dashboard, ['APPROVED'])) : t('g.no_data'), reasonKey: 'shop_approval_backlog' },
      { label: t('dashboard.under_review'), value: available ? formatApiNumber(shopStatusCount(dashboard, ['SUBMITTED', 'REVIEW', 'PENDING'])) : t('g.no_data'), reasonKey: 'shop_approval_backlog' },
    ];
  }
  if (pillar.key === 'materials') {
    const material = dashboard?.materials;
    const available = material?.available && material.total > 0;
    const overdue = metric('materials_overdue');
    if (available && Number(overdue?.value) === 0 && Number(material.unknown) > 0) {
      // Quá hạn 0 nhưng hàng trăm mục thiếu ngày giao: hiện toàn cảnh thay vì
      // 3 dòng lệch (headline 203 trùng dòng phụ "thiếu ngày giao").
      return [
        { label: t('data.total_rows'), value: formatApiNumber(material.total), reasonKey: 'materials_overdue' },
        { label: t('dashboard.material_arrived'), value: formatApiNumber(material.arrived), reasonKey: 'materials_arrived' },
        { metric: overdue, label: t('metrics.materials_overdue') },
      ];
    }
    return [
      { label: t('data.total_rows'), value: available ? formatApiNumber(material.total) : t('g.no_data'), reasonKey: 'materials_overdue' },
      { label: t('dashboard.material_arrived'), value: available ? formatApiNumber(material.arrived) : t('g.no_data'), reasonKey: 'materials_arrived' },
      { label: t('dashboard.material_no_date'), value: available ? formatApiNumber(material.unknown) : t('g.no_data'), reasonKey: 'materials_arrival_unknown' },
    ];
  }
  return pillar.secondary.map((key) => ({ metric: metric(key), label: t(`metrics.${key}`) }));
}

function PillarCard({ pillar, metrics, dashboard, curves, projectId, attention }) {
  const Icon = ICON[pillar.icon];
  const foundMain = metrics.find((metric) => metric.key === pillar.metric);
  const noDatasetRows = (pillar.key === 'shop_drawings' && (!dashboard?.shop?.available || dashboard.shop.total === 0))
    || (pillar.key === 'materials' && (!dashboard?.materials?.available || dashboard.materials.total === 0));
  const main = noDatasetRows ? { ...foundMain, value: null } : foundMain;
  const state = stateFor(pillar, metrics, dashboard, attention);
  // Headline fallback: tiền đã chi là số RECORDED có thật — khi thiếu % (thiếu
  // giá trị hợp đồng) thì hiện số đã chi thay vì ô "trống" to, kèm đúng lý do
  // thiếu %. Không bịa % từ số VND.
  const paidMetric = pillar.key === 'payments' ? metrics.find((metric) => metric.key === 'payment_paid_amount') : null;
  let headline = main?.value != null ? main : (paidMetric?.value != null ? paidMetric : main);
  let headlineDisplay = null;
  if (pillar.key === 'construction' && main?.value == null) {
    // % thiếu trọng số lá: headline hiện số đếm hoàn thành/tổng có thật.
    const done = metrics.find((metric) => metric.key === 'schedule_completed_count');
    const total = metrics.find((metric) => metric.key === 'schedule_total_count');
    if (done?.value != null && total?.value != null) {
      headline = done;
      headlineDisplay = `${formatApiNumber(done.value)} / ${formatApiNumber(total.value)}`;
    }
  }
  if (pillar.key === 'materials' && Number(main?.value) === 0 && Number(dashboard?.materials?.unknown) > 0) {
    // Quá hạn 0 nhưng hàng trăm mục thiếu ngày giao: headline hiện số thiếu
    // ngày giao (đúng như bảng cũ), dòng phụ giữ toàn cảnh.
    headline = { key: 'materials_arrival_unknown', value: dashboard.materials.unknown, unit: 'count', provenance: 'DERIVED' };
  }
  const materialsFallback = pillar.key === 'materials' && headline?.key === 'materials_arrival_unknown';
  const headlineReason = (main?.value != null && headline === main) || materialsFallback ? '' : t(`dashboard.reason.${main?.key || 'default'}`);
  const secondary = secondaryMeasures(pillar, metrics, dashboard, attention, projectId);
  const shopAllDraft = pillar.key === 'shop_drawings' && main?.value === 0 && (dashboard?.shop?.total || 0) > 0
    && shopStatusCount(dashboard, ['DRAFT']) === dashboard.shop.total;
  const projectQuery = `?project=${projectId}`;
  const table = `/hq/data/tables/${pillar.dataset}${projectQuery}`;
  const workspace = `${pillar.workspace}${projectQuery}`;
  return (
    <article className="dashboard-pillar-card" data-testid="pillar-card" data-pillar={pillar.key} data-state={state.kind}>
      <header className="dashboard-pillar-heading"><span className="dashboard-pillar-icon"><Icon size={18} /></span><h2>{t(`history.pillar.${pillar.key}`)}</h2><StatusBadge label={t(`dashboard.state.${state.kind}`)} status={state.kind === 'good' ? 'ON_TRACK' : state.kind === 'late' ? 'DELAYED' : state.kind === 'watch' ? 'WARNING' : 'NO_DATA'} /></header>
      <div className="dashboard-pillar-main" title={headlineReason || undefined}>
        <span className="dashboard-pillar-main-label">{t('dashboard.main_measure')}: {t(`metrics.${headline?.key || pillar.metric}`)}</span>
        <strong data-testid="pillar-primary-value">{headlineDisplay ?? displayMetric(headline)}</strong>
        {main?.value == null && <MetricReason metric={main} />}
        {shopAllDraft && <small className="dashboard-data-reason" data-testid="shop-draft-hint">{formatApiNumber(dashboard.shop.total)} {t('dashboard.chart_unit.drawings')} {t('dashboard.shop_all_draft_hint')}</small>}
      </div>
      <PillarChart pillar={pillar} metrics={metrics} dashboard={dashboard} curves={curves} />
      <div className="dashboard-pillar-measures">{secondary.map((item) => (
        <MetricLine key={item.metric?.key || item.label} label={item.label} value={item.value} metric={item.metric} reasonKey={item.reasonKey} href={item.href} />
      ))}</div>
      <div className="dashboard-pillar-footer">
        <div className="dashboard-pillar-actions">
          <SourceBadge source={main?.provenance || 'RECORDED'} detail={t(`dashboard.reason.${main?.key || 'default'}`)} />
          <div className="dashboard-pillar-buttons">
            <RemoteSection className="dashboard-pillar-details" title={t('dashboard.details')} path={`/projects/${projectId}/metrics?section=project`}>{(data) => {
              const rows = data.project.metrics.filter((metric) => metric.pillar === pillar.key);
              return <div className="dashboard-metric-details">{rows.map((metric) => <p key={metric.id}><strong>{t(`metrics.${metric.key}`)}:</strong> <MetricValue metric={metric} /></p>)}</div>;
            }}</RemoteSection>
            <Link className="btn btn-secondary btn-sm" to={table}>{t('dashboard.table_open')}</Link>
            <Link className="btn btn-sm" to={workspace}>{t('dashboard.pillar_open')} →</Link>
          </div>
        </div>
      </div>
    </article>
  );
}

function StatusStrip({ project, asOf, onRefresh }) {
  const lifecycle = String(project?.lifecycle_state || project?.status || '').toUpperCase();
  const lifecycleKey = `data.status.${lifecycle}`;
  const lifecycleLabel = t(lifecycleKey) === lifecycleKey ? t('dashboard.state.no_data') : t(lifecycleKey);
  return (
    <section className="dashboard-status-strip" data-testid="dashboard-status-strip" aria-label={t('dashboard.project_state')}>
      <div className="dashboard-status-project"><strong>{project?.code || t('g.no_data')}</strong><StatusBadge label={lifecycleLabel} status={lifecycle} /></div>
      <div><span>{t('demo.official_finish')}</span><strong>{project?.end_date ? formatApiDay(project.end_date) : t('g.no_data')}</strong></div>
      <div><span>{t('demo.forecast')}</span><strong>{t('dashboard.forecast_missing')}</strong><small>{t('demo.forecast_reason')}</small></div>
      <div><span>{t('dashboard.last_updated')}</span><strong>{asOf ? formatApiDate(asOf) : t('g.no_data')}</strong></div>
      <button className="btn btn-secondary dashboard-refresh" type="button" onClick={onRefresh}><span aria-hidden="true">↻</span> {t('dashboard.reload')}</button>
    </section>
  );
}

function DigestBody({ data }) {
  const [answer, setAnswer] = useKeyedState(data, data);
  useEffect(() => {
    if (!answer.queue_url || !['QUEUED', 'RUNNING'].includes(answer.queue_status)) return undefined;
    let active = true;
    let timer;
    async function poll() {
      try {
        const job = await request(answer.queue_url);
        if (!active) return;
        if (job.status === 'DONE') { setAnswer({ ...job.result, queue_status: 'DONE' }); return; }
        if (['EXHAUSTED', 'EXPIRED'].includes(job.status)) { setAnswer((current) => ({ ...current, queue_status: job.status })); return; }
      } catch (error) {
        if ([403, 404, 410].includes(error.status) && active) { setAnswer((current) => ({ ...current, queue_status: 'EXPIRED' })); return; }
      }
      if (active) timer = setTimeout(poll, 5000);
    }
    timer = setTimeout(poll, 5000);
    return () => { active = false; clearTimeout(timer); };
  }, [answer.queue_url, answer.queue_status, setAnswer]);
  const calculated = answer.answer_source === 'deterministic' || !answer.model;
  const featured = ['earned_progress_pct', 'shop_approval_backlog', 'materials_overdue', 'payment_cash_pct'];
  // T23 (B2): 3 bullets từ KẾT QUẢ TÍNH — summary + claim đầu. Không bịa nhãn
  // ngữ nghĩa khi dữ liệu không có; không placeholder rỗng.
  const claimBullets = (answer.metrics || []).filter((metric) => featured.includes(metric.key)).slice(0, 2);
  const shown = [...(answer.structured_answer?.summary ? [answer.structured_answer.summary] : []), ...claimBullets.map((metric) => `${t(`metrics.${metric.key}`)}: ${metric.value ?? t('g.no_data')}`)].slice(0, 3);
  return (
    <div className="dashboard-digest-body">
      <p data-testid="digest-source" data-answer-source={calculated ? 'deterministic' : 'model'}>{calculated ? <><SourceBadge source="DERIVED" detail={t('dashboard.computed_source')} /> <span>{t('dashboard.computed_source')}</span></> : <><span className="badge">{t('dashboard.model_source')}</span> <span>{t('dashboard.model_source')}</span></>} · {answer.cache_hit ? t('exec.cached') : t('exec.fresh')}{answer.as_of ? <> · {formatApiDate(answer.as_of)}</> : null}</p>
      {!calculated && <details><summary>{t('dashboard.model_name')}</summary><p>{[answer.provider, answer.model].filter(Boolean).join(' · ') || t('g.no_data')}</p></details>}
      {answer.fallback && <p role="status">{t('exec.fallback')}</p>}
      {answer.queue_status && <p role="status">{t(`ai.queue.${answer.queue_status}`)}</p>}
      {calculated
        ? <><ul data-testid="digest-bullets">{shown.map((line, i) => <li key={i}><EntitySafeText>{line}</EntitySafeText></li>)}</ul><div className="dashboard-digest-metrics">{(answer.metrics || []).filter((metric) => featured.includes(metric.key)).map((metric) => <p key={metric.id}><span>{t(`metrics.${metric.key}`)}</span><MetricValue metric={metric} /></p>)}</div></>
        : <EntitySafeText as="p" className="dashboard-model-answer">{answer.answer}</EntitySafeText>}
    </div>
  );
}

const SEV_RANK = { HIGH: 0, MED: 1, LOW: 2 };
const SEV_KEY = { HIGH: 'att.sev_high', MED: 'att.sev_medium', LOW: 'att.sev_low' };
function ActionQueue({ projectId, attention, error, retry }) {
  if (error) return <div className="dashboard-section-state"><DataState kind="error" reason={error.message} requestId={error.requestId} retry={retry}/></div>;
  if (!attention) return <p role="status">{t('g.loading')}</p>;
  // T21 (B2): hàng đợi ưu tiên là ITEMS (code/title | type | due | trễ | severity
  // | Open), severity → trễ giảm dần → id ổn định, tối đa 5 dòng. Tổng vẫn đọc
  // từ server (attention.total), không đếm trang.
  const items = (attention.groups || []).flatMap((group) => (group.items || []).map((item) => ({ ...item, group: group.key })));
  items.sort((a, b) => (SEV_RANK[a.priority] ?? 9) - (SEV_RANK[b.priority] ?? 9)
    || (b.days_late ?? 0) - (a.days_late ?? 0) || Number(a.id) - Number(b.id));
  const rows = items.slice(0, 5);
  if (!rows.length) return <p role="status" data-testid="attention-empty">{t('dashboard.no_attention')}</p>;
  return <>
    <div className="dashboard-action-queue" data-testid="dashboard-queue">{rows.map((item) => <div key={`${item.group}-${item.id}`} className="dashboard-action-row" data-testid="attention-row" data-severity={item.priority} data-group={item.group}>
      <span className="dashboard-action-title" title={item.label}>{item.code && item.code !== item.label ? <code>{item.code}</code> : null} {item.amount != null ? formatApiCurrency(item.amount) : item.label}</span>
      <Link className="dashboard-action-type" to={`/hq/attention?project=${projectId}&group=${item.group}`}>{t(`att.group.${item.group}`)}</Link>
      <span className="dashboard-action-due">{item.due_date ? formatApiDay(item.due_date) : t('g.no_data')}</span>
      <strong className="dashboard-action-late">{formatApiDuration(item.days_late ?? 0, 'days')}</strong>
      <span className={`badge sev-${item.priority}`}>{t(SEV_KEY[item.priority] || 'att.sev_low')}</span>
      <Link className="dashboard-action-link" to={item.href}>{t('demo.open_action')} →</Link>
    </div>)}</div>
    <Link className="dashboard-all-attention" to={`/hq/attention?project=${projectId}`}>{t('dashboard.attention_all')} →</Link>
  </>;
}

function eventHref(projectId, row) {
  if (row.kind === 'planner') return `/hq/plan-change?project=${projectId}&draft=${row.id}`;
  if (row.kind === 'compression') return `/hq/progress?project=${projectId}`;
  if (row.kind === 'suspension') return `/hq/suspensions?project=${projectId}`;
  return `/hq/data-readiness?project=${projectId}`;
}

// T24 (B2 khối 4): 5 quyết định gần đây (loại/giờ/trạng thái/link exact) +
// Xem lịch sử (full, gộp + phân trang máy chủ + lười). Actor chưa có ở API
// timeline nên không bịa — followup backend.
function RecentDecisions({ projectId, base }) {
  const { data: events, error, reload } = useAsyncResource(base, signal => request(`${base}/timeline?limit=5`, { signal }));
  const [expanded, setExpanded] = useState(false);
  if (error) return <div className="dashboard-section-state"><DataState kind="error" reason={error.message} requestId={error.requestId} retry={reload} /></div>;
  if (!events) return <p role="status">{t('g.loading')}</p>;
  const rows = (events.rows || []).slice(0, 5);
  return (
    <div data-testid="recent-decisions">
      {rows.length
        ? <ul className="recent-decisions-list">{rows.map((row) => <li key={`${row.kind}-${row.id}`}>
          <Link to={eventHref(projectId, row)}>{t(`exec.kind.${row.kind}`)} {formatApiNumber(row.id)}</Link>
          <span> · {formatApiDate(row.created_at)}</span>
          <span> · {translatedStatus(row.status)}</span>
        </li>)}</ul>
        : <p data-testid="timeline-empty">{t('exec.empty')}</p>}
      {events.total > 0 && <div className="recent-decisions-actions">
        <button className="btn btn-secondary" data-testid="view-history" onClick={() => setExpanded((v) => !v)}>{t('exec.view_history')}</button>
      </div>}
      {expanded && <RemoteSection title={t('exec.timeline')} path={`${base}/timeline`} data-testid="executive-timeline">{(data) => <div className="data-table-body"><table><thead><tr><th scope="col">{t('metrics.as_of')}</th><th scope="col">{t('history.change')}</th><th scope="col">{t('data.status')}</th><th scope="col">{t('planner.reason')}</th></tr></thead><tbody>{data.rows.map((row) => <tr key={`${row.kind}-${row.id}`}><td>{formatApiDate(row.created_at)}</td><td><Link to={eventHref(projectId, row)}>{t(`exec.kind.${row.kind}`)} {formatApiNumber(row.id)}</Link></td><td>{translatedStatus(row.status)}</td><td>{row.reason}</td></tr>)}</tbody></table></div>}</RemoteSection>}
    </div>
  );
}

export default function ExecutiveDashboard({ projectId, project, asOf, metrics, dashboard, onRefresh, children }) {
  useLang();
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const [modelOff, setModelOff] = useState(true);
  const attentionResource = useAsyncResource(projectId ? `attention:${projectId}` : null, signal => request(`/jobs/attention?project_id=${projectId}`, { signal }));
  const curveResource = useAsyncResource(projectId ? `curves:${projectId}` : null, signal => request(`/projects/${projectId}/s-curves`, { signal }));
  const attention = attentionResource.data, attentionError = attentionResource.error;
  const curves = curveResource.data, curveError = curveResource.error;
  const base = `/projects/${projectId}/executive`;
  const curve = curves?.construction;
  const curveLabels = useMemo(() => [...new Set([...(curve?.planned?.labels || []), ...(curve?.actual?.labels || [])])].sort(), [curve]);

  return <div data-testid="executive-dashboard">
    <StatusStrip project={project} asOf={asOf} onRefresh={onRefresh} />
    <div className="dashboard-pillar-grid" data-testid="dashboard-pillars">{PILLARS.map((pillar) => <PillarCard key={pillar.key} pillar={pillar} metrics={metrics} dashboard={dashboard} curves={curves} projectId={projectId} attention={attention} />)}</div>

    <section className="section dashboard-priority" data-testid="dashboard-priority">
      <header className="dashboard-section-heading"><div><h2>{t('exec.attention')}</h2><p className="meta">{t('dashboard.priority_description')}</p></div></header>
      <ActionQueue projectId={projectId} attention={attention} error={attentionError} retry={attentionResource.reload} />
    </section>

    <details className="dashboard-more" data-testid="dashboard-more" onToggle={(event) => { if (event.target === event.currentTarget) setAnalysisOpen(event.currentTarget.open); }}>
      <summary>{t('dashboard.analysis_history')}<span className="meta">{t('dashboard.analysis_history_hint')}</span></summary>
      {analysisOpen && <div className="dashboard-more-content dashboard-analysis-grid">
    <section className="section dashboard-progress" data-testid="dashboard-progress">
      <header className="dashboard-section-heading"><div><h2>{t('cc.scurve')}</h2><p className="meta">{t('dashboard.construction_curve')}</p></div><Link className="btn btn-secondary btn-sm" to={`/hq/data/tables/schedule?project=${projectId}`}>{t('dashboard.table_open')}</Link></header>
      {curveError ? <div className="dashboard-section-state"><DataState kind="error" reason={curveError.message} requestId={curveError.requestId} retry={curveResource.reload} /></div>
        : !curves ? <p role="status">{t('g.loading')}</p>
          : curveLabels.length < 2 ? <p role="status">{t('dashboard.chart_missing')} · {t('dashboard.reason.earned_progress_pct')}</p>
            : <><SCurveChart curve={curve} unit={curves?.unit?.construction} title={t('dashboard.construction_curve')} /><CurveDetails curve={curve} labels={curveLabels} /></>}
    </section>

    <section className="section dashboard-weekly" data-testid="dashboard-weekly">
      <header className="dashboard-section-heading"><div><h2>{t('exec.digest')}</h2><p className="meta">{t('dashboard.digest_description')}</p></div><label className="dashboard-model-toggle"><input data-testid="dashboard-model-off" type="checkbox" checked={modelOff} onChange={(event) => setModelOff(event.target.checked)} />{t('exec.model_off')}</label></header>
      <div className="example-questions">{['ask_attention_first', 'ask_pillar_behind', 'ask_adjust_options'].map((intent) => <Link key={intent} data-testid="dashboard-question" className="btn btn-secondary btn-sm" to={`/hq/assistant?project=${projectId}&question=${encodeURIComponent(t(`dashboard.${intent}`))}`}>{t(`dashboard.${intent}`)}</Link>)}</div>
      <RemoteSection key={`digest-${getLang()}-${modelOff}`} title={t('dashboard.digest_expand')} path={`${base}/digest?locale=${getLang()}&model_off=${modelOff ? '1' : '0'}`} data-testid="executive-digest">{(data) => <DigestBody data={data} />}</RemoteSection>
    </section>

    {/* T25: khối 4 duy nhất dưới 4 thẻ — quyết định gần đây + holds khi active.
        Không khối cũ ẩn chứa hàng nghìn nút DOM. */}
    <section className="section dashboard-decisions" data-testid="dashboard-decisions">
      <header className="dashboard-section-heading"><div><h2>{t('exec.timeline')}</h2></div></header>
      <section aria-label={t('exec.timeline')}>
        <RecentDecisions projectId={projectId} base={base} />
      </section>
      <RemoteSection title={t('exec.holds')} path={`${base}/holds`} data-testid="executive-holds">{(data) => (data.total
        ? <div><p>{t('susp.project')}: {translatedStatus(data.lifecycle_state)}</p>{data.rows.map((row) => <p key={row.id}><Link to={`/hq/suspensions?project=${projectId}`}>{t(`susp.${row.scope}`)} {formatApiNumber(row.id)} · {translatedStatus(row.status)} · {formatApiDay(row.start_date)} · {row.scope_ids.map(formatApiNumber).join(', ')}</Link></p>)}</div>
        : null)}</RemoteSection>
    </section>
    <section className="section dashboard-ledger-card" data-testid="dashboard-ledger-card">
      <header className="dashboard-section-heading"><div><h2>{t('dashboard.analysis_grid_ledger')}</h2><p className="meta">{t('dashboard.ledger_hint')}</p></div></header>
      {children}
    </section>
      </div>}
    </details>
  </div>;
}
