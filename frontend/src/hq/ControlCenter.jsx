import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
// UI-003: Project Control Center - 4-pillar dashboard với pie chart + hover tooltip
// Mục 4-6: Construction / Shop / Material / Payment
import { useEffect, useState, useMemo, useRef } from 'react';
import { shopNumbers, materialNumbers, progressNumbers, sourceKind } from './controlNumbers.js';
import { useNavigate } from 'react-router-dom';
import { projects as api, construction, submittals, procurement, getUser, request, uploads, defaultProjectId, qa } from '../api/index.js';
import { ICON } from '../icons.jsx';
import { HEALTH, HEALTH_COLORS } from '../constants.js';
import PieChart from '../components/PieChart.jsx';
import PillarControlPanel from '../components/PillarControlPanel.jsx';
import { toast } from '../components/toast.js';
import { t, th, useLang } from '../i18n/index.js';
import { formatApiDay, formatApiNumber, formatApiTime } from '../utils/datetime.js';
import Modal from '../components/Modal.jsx';

// Helper: get date range from period value
function getDateRange(period, customFrom, customTo) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let from = null, to = today;
  if (period === 'all') {
    from = null;
    to = null;
  } else if (period === 'today') {
    from = today;
  } else if (period === 'this_week') {
    const day = now.getDay() || 7;
    from = new Date(today); from.setDate(today.getDate() - day + 1);
  } else if (period === 'this_month') {
    from = new Date(now.getFullYear(), now.getMonth(), 1);
  } else if (period === 'last_month') {
    from = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    to = new Date(now.getFullYear(), now.getMonth(), 0);
  } else if (period === 'custom' && customFrom && customTo) {
    from = new Date(customFrom);
    to = new Date(customTo);
  }
  return { from, to };
}

function Sparkline({ data, color = 'var(--c-accent)' }) {
  if (!data || data.length === 0) return null;
  const max = Math.max(...data, 1);
  const min = Math.min(...data, 0);
  const range = max - min || 1;
  const w = 80, h = 24;
  const points = data.map((v, i) => {
    const x = (i / (data.length - 1)) * w;
    const y = h - ((v - min) / range) * h;
    return `${x},${y}`;
  }).join(' ');
  return (
    <svg width={w} height={h} style={{ display: 'block' }}>
      <polyline points={points} fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// SRS FR-1.7: mini S-curve KH (xám đứt) vs TT (màu) lũy kế. Ẩn khi <2 điểm.
function SCurveMini({ curve, color = 'var(--c-accent)', title }) {  const p = curve?.planned, a = curve?.actual;
  if (!p?.values?.length && !a?.values?.length) return null;
  const labels = [...new Set([...(p?.labels || []), ...(a?.labels || [])])].sort();
  if (labels.length < 2) return null;
  const at = (s) => {
    let v = 0;
    const m = new Map((s?.labels || []).map((l, i) => [l, s.values[i]]));
    return labels.map((l) => { if (m.has(l)) v = m.get(l); return v; });
  };
  const ps = at(p), as = at(a);
  const max = Math.max(...ps, ...as, 1);
  const w = 220, h = 40;
  const line = (vals) => vals.map((v, i) => `${(i / (labels.length - 1)) * w},${h - (v / max) * (h - 4) - 2}`).join(' ');
  return (
    <div className="s-curve-mini" title={title || `S-curve ${labels[0]} → ${labels[labels.length - 1]}`}>
      <svg width="100%" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid meet" style={{ height: 'auto', display: 'block' }} aria-label={title || t('cc.scurve')}>
        <polyline points={line(ps)} fill="none" stroke="var(--c-text-3)" strokeWidth="1.5" strokeDasharray="4 3" />
        <polyline points={line(as)} fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <div className="s-curve-legend">
        <span><span style={{ color: 'var(--c-text-3)' }}>┄</span>{t('cc.legend_planned_short')}</span>
        <span><span style={{ color }}>─</span>{t('cc.legend_actual')}</span>
      </div>
    </div>
  );
}

// T22: S-curve dùng chung (dashboard + control center) — MỘT component, không
// thư viện mới. Tuần null vẽ GÃY đoạn (không nối qua, không 0 giả); điểm lẻ
// vẽ chấm. Đơn vị/trục chú thích rõ; ẩn khi <2 nhãn như Mini.
export function SCurveChart({ curve, unit, title }) {
  const p = curve?.planned || { labels: [], values: [] };
  const a = curve?.actual || { labels: [], values: [] };
  const labels = [...new Set([...(p.labels || []), ...(a.labels || [])])].sort();
  if (labels.length < 2) return null;
  const at = (s) => {
    const m = new Map((s.labels || []).map((l, i) => [l, s.values[i]]));
    return labels.map((l) => (m.has(l) ? m.get(l) : null));
  };
  const ps = at(p), as = at(a);
  const nums = [...ps, ...as].filter((v) => v != null);
  const max = Math.max(1, ...nums);
  const min = Math.min(0, ...nums);
  const w = 600, h = 120;
  // Chừa lề trái cho nhãn trục Y (min/max) và lề dưới cho nhãn trục X.
  // Tiền VND không compact nên cần lề rộng hơn để nhãn không tràn khỏi svg.
  const left = unit === '%' ? 48 : 76, plotW = w - left - 10, top = 12, base = 100;
  const xy = (v, i) => `${left + (labels.length === 1 ? 0 : (i * plotW) / (labels.length - 1))},${base - ((v - min) / (max - min || 1)) * (base - top)}`;
  const fmtAxis = (v) => unit === '%' ? `${formatApiNumber(v, { maximumFractionDigits: 0 })}%` : formatApiNumber(v, { maximumFractionDigits: 0 });
  const segments = (vals) => {
    const lines = [], dots = [];
    let cur = [];
    const flush = () => {
      if (cur.length > 1) lines.push(cur.join(' '));
      else if (cur.length === 1) dots.push(cur[0]);
      cur = [];
    };
    vals.forEach((v, i) => { if (v == null) flush(); else cur.push(xy(v, i)); });
    flush();
    return { lines, dots };
  };
  const planned = segments(ps), actual = segments(as);
  const dot = (pt, color, key) => {
    const [cx, cy] = pt.split(',').map(Number);
    return <circle key={key} cx={cx} cy={cy} r="4" fill={color} />;
  };
  // Hover xem chi tiết: mỗi đoạn đường có tooltip khoảng ngày (native <title>,
  // không thêm thư viện, không ảnh hưởng layout/assertion).
  const rangeTitle = (prefix) => `${prefix}: ${formatApiDay(labels[0])} → ${formatApiDay(labels[labels.length - 1])}`;
  return (
    <div className="dashboard-curve" data-testid="s-curve">
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label={title || t('cc.scurve')}>
        <line x1={left} y1={base} x2={left + plotW} y2={base} stroke="var(--c-border)" strokeWidth="1" />
        <text data-testid="s-curve-ymax" x={left - 6} y={top + 3} textAnchor="end" fontSize="10" fill="var(--c-text-3)">{fmtAxis(max)}</text>
        <text data-testid="s-curve-ymin" x={left - 6} y={base + 3} textAnchor="end" fontSize="10" fill="var(--c-text-3)">{fmtAxis(min)}</text>
        <text data-testid="s-curve-xfirst" x={left} y={h - 4} textAnchor="start" fontSize="10" fill="var(--c-text-3)">{formatApiDay(labels[0])}</text>
        <text data-testid="s-curve-xlast" x={left + plotW} y={h - 4} textAnchor="end" fontSize="10" fill="var(--c-text-3)">{formatApiDay(labels[labels.length - 1])}</text>
        {planned.lines.map((pts, i) => <polyline key={`p${i}`} points={pts} fill="none" stroke="var(--c-text-3)" strokeWidth="2" strokeDasharray="5 4"><title>{rangeTitle(t('cc.legend_planned_short'))}</title></polyline>)}
        {planned.dots.map((pt, i) => dot(pt, 'var(--c-text-3)', `pd${i}`))}
        {actual.lines.map((pts, i) => <polyline key={`a${i}`} points={pts} fill="none" stroke="var(--c-accent)" strokeWidth="3"><title>{rangeTitle(t('cc.legend_actual'))}</title></polyline>)}
        {actual.dots.map((pt, i) => dot(pt, 'var(--c-accent)', `ad${i}`))}
      </svg>
      <div className="s-curve-legend">
        <span>┄ {t('cc.legend_planned_short')}</span>
        <span>━ {t('cc.legend_actual')}</span>
        {unit === '%' ? <span>%</span> : unit === 'count' ? <span>{t('metrics.unit.items')}</span> : unit === 'VND' ? <span>VND</span> : null}
      </div>
    </div>
  );
}

async function fetchJson(url) {
  return request(String(url).replace(/^\/api(?=\/)/, ''));
}

const EMPTY_ROWS = Object.freeze([]);

export default function ProjectControlCenter() {
  useLang(); // re-render table headers on VI/EN toggle
  const [selectedProject, setSelectedProject] = useProjectSelection();
  const [period, setPeriod] = useState('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  // SRS Mục 2.5 + 5: gate liên thông 4 trụ cột (lớp chờ điều kiện).
  // SRS FR-1.7: S-curve KH vs TT từng trụ cột.
  // SRS FR-1.6: đèn sức khỏe theo ngưỡng cấu hình được (thay logic cứng).
  // SRS Mục 5/L5: lớp điều khiển chỉ hiển thị khi kích hoạt.
  const [showControl, setShowControl] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [uploadFile, setUploadFile] = useState(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  const fileInputRef = useRef(null);
  const nav = useNavigate();
  const viewer = getUser() || {};
  const viewerRole = viewer.is_ceo ? 'CEO' : String(viewer.role || '').toUpperCase();
  const canControl = viewerRole === 'ADMIN' || viewerRole === 'CEO' || viewerRole === 'PM' || viewerRole === 'PMO';
  const canBulkUpload = viewerRole === 'ADMIN' || viewerRole === 'PM';

  const projectList = useAsyncResource('control-projects', async () => {
    const rows = await api.list();
    return Array.isArray(rows) ? rows : [];
  }, []);
  const allProjects = projectList.data;
  useEffect(() => {
    if (!selectedProject && allProjects[0]) setSelectedProject(defaultProjectId(allProjects));
  }, [allProjects, selectedProject, setSelectedProject]);

  const control = useAsyncResource(selectedProject ? selectedProject + ':' + reloadTick : null, async () => {
    let sum;
    try {
      sum = await api.controlSummary(selectedProject);
      if (!sum || !Array.isArray(sum.schedule)) throw Error(t('cc.bad_summary'));
    } catch {
      // Fallback khi /control-summary lỗi: đọc thẳng API v2 cùng nguồn dữ liệu.
      const [schedule, shopPage, payments, payment_requests, materialPage, gates, curves, health, qaRows] = await Promise.all([
        construction.schedule(selectedProject),
        submittals.list(selectedProject, { type: 'SHOP_DRAWING', limit: 500 }),
        fetchJson('/api/projects/' + selectedProject + '/payments'),
        fetchJson('/api/projects/' + selectedProject + '/payment-requests?limit=500'),
        procurement.listMaterialRequests(selectedProject, { limit: 500 }),
        api.pillarGates(selectedProject), api.sCurves(selectedProject), api.health(selectedProject), qa.list(selectedProject),
      ]);
      const shop = shopPage?.rows || [];
      const materials = materialPage?.rows || [];
      sum = { schedule, shop, payments, payment_requests, materials, gates, curves, health,
        qa: { total: qaRows.length, open: qaRows.filter(r => r.status === 'OPEN').length,
          failed: qaRows.filter(r => r.status === 'FAILED').length, passed: qaRows.filter(r => r.status === 'PASSED').length } };
    }
    const recentActivity = await fetchJson('/api/audit?limit=4&project_id=' + selectedProject).catch(() => []);
    return { sum, recentActivity: Array.isArray(recentActivity) ? recentActivity : [], loadedAt: new Date() };
  });
  const sum = control.data?.sum;
  const schedule = Array.isArray(sum?.schedule) ? sum.schedule : EMPTY_ROWS;
  const shopData = Array.isArray(sum?.shop) ? sum.shop : [];
  const materialData = Array.isArray(sum?.materials) ? sum.materials : [];
  const paymentData = sum?.payment_requests?.length ? sum.payment_requests : sum?.payments || [];
  const gateInfo = sum?.gates?.layers ? sum.gates : null;
  const sCurves = sum?.curves?.shop ? sum.curves : null;
  const healthInfo = sum?.health?.signals ? sum.health : null;
  const qaInfo = sum?.qa || null;
  const loadedAt = control.data?.loadedAt || null;
  const recentActivity = control.data?.recentActivity || [];
  const loading = projectList.loading || control.loading;
  const loadError = projectList.error ? t('cc.projects_load_fail') : control.error ? `${t('cc.control_load_fail')}: ${control.error.message}` : '';
  const loadInfo = loadedAt ? t('opsui.summary_loaded') : '';
  useEffect(() => {
    if (loadedAt) window.dispatchEvent(new CustomEvent('pmo:data-loaded', { detail: { at: loadedAt.toISOString() } }));
  }, [loadedAt]);

  useEffect(() => {
    if (!selectedProject) return undefined;
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') setReloadTick((tick) => tick + 1);
    };
    const timer = window.setInterval(refreshWhenVisible, 60_000);
    window.addEventListener('focus', refreshWhenVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshWhenVisible);
    };
  }, [selectedProject]);

  // ===== Apply period filter to schedule =====
  const { from: rangeFrom, to: rangeTo } = useMemo(() => getDateRange(period, customFrom, customTo), [period, customFrom, customTo]);
  const filteredSchedule = useMemo(() => {
    if (!rangeFrom && !rangeTo) return schedule;
    return schedule.filter(s => {
      const d = s.actual_start_date || s.plan_start_date;
      if (!d) return true;  // include if no date
      const dt = new Date(d);
      if (rangeFrom && dt < rangeFrom) return false;
      if (rangeTo && dt > rangeTo) return false;
      return true;
    });
  }, [schedule, rangeFrom, rangeTo]);
  // Use filteredSchedule for all KPIs
  const scheduleForKpi = filteredSchedule;

  // T25: báo cáo/export đã chuyển sang panel "Báo cáo dự án" ở ProjectOverview
  // (cùng API/output/quyền) — ControlCenter giữ điều khiển + nhập liệu.

  async function doUpload() {
    if (!uploadFile) { toast.error(t('cc.pick_file_first')); return; }
    setUploadBusy(true);
    try {
      const r = await uploads.upload(uploadFile, allProjects.find(p => p.id === selectedProject)?.code);
      if (r.error) throw new Error(r.error);
      // Without a project the endpoint stages instead of ingesting and returns
      // neither counter, so the toast used to read "undefined dòng".
      toast.success(r.staged_only
        ? `Đã nạp file — chọn loại tài liệu ở màn Tải lên để ghi vào dữ liệu`
        : `Tải lên thành công: ${r.total_rows} dòng, ${r.ok_rows} dòng hợp lệ`);
      setShowUploadModal(false);
      setUploadFile(null);
    } catch (e) {
      toast.error(t('cc.err_upload') + e.message);
    } finally { setUploadBusy(false); }
  }

  // KPI computations — portfolio counts are real; per-project health comes from
  // the selected project's schedule (no invented baselines).
  // KPI strip: số liệu thật của DỰ ÁN ĐANG XEM (trừ thẻ tổng dự án).
  const totalProjects = allProjects.length;

  // Một nguồn cho mỗi miền. `healthInfo` là bundle server công bố
  // `sources` + `metrics` (đã đọc v2 trước legacy). controlNumbers chỉ trả số
  // v2 khi nguồn là v2; chỉ số server chưa công bố là null → UI hiện "—",
  // không đếm dòng legacy để lấp.
  const referenceTime = loadedAt?.getTime() || 0;
  const shopN = shopNumbers({ health: healthInfo || {}, rows: shopData });
  const matN = materialNumbers({ health: healthInfo || {}, rows: materialData, referenceTime });
  const progN = progressNumbers({ health: healthInfo || {}, rows: scheduleForKpi });
  const sourceOf = (domain) => sourceKind(healthInfo?.sources, domain);
  const hasV2Data = ['shop', 'material', 'schedule'].some((domain) => sourceOf(domain) === 'v2');
  const display = (value) => (value == null ? '—' : value);
  const formatPct = (value) => value == null ? '—' : `${value}%`;

  // Health is server-owned. Do not derive a second status from client counts.
  const levelToHealth = (lv) => (lv === 'green' ? HEALTH.ON_TRACK : lv === 'yellow' ? HEALTH.WATCH : lv === 'red' ? HEALTH.CRITICAL : HEALTH.WATCH);
  const progressHealth = healthInfo?.signals?.manpower?.level
    ? levelToHealth(healthInfo.signals.manpower.level)
    : null;
  const overallHealth = healthInfo?.overall ? levelToHealth(healthInfo.overall) : null;
  const progressColor = HEALTH_COLORS[progressHealth] || { fg: 'var(--c-text-3)' };

  // PILLAR 1: Construction Progress
  const completedItems = progN.done;
  const totalItems = progN.total;
  const actualPct = progN.pct;
  const inProgressItems = progN.inProgress;
  const overdueItems = progN.overdue;
  const doingItems = inProgressItems != null && overdueItems != null ? Math.max(0, inProgressItems - overdueItems) : null;
  const constructionPct = actualPct;
  const constructionPieData = [
    { label: t('cc.done'), value: completedItems, color: progressColor.fg, breakdown: [
      { k: t('cc.work_item'), v: display(completedItems) },
      { k: t('cc.lbl_ratio'), v: formatPct(constructionPct) },
    ]},
    { label: t('cc.in_progress'), value: doingItems, color: 'var(--c-watch)', breakdown: [
      { k: t('cc.work_item'), v: display(doingItems) },
    ]},
    { label: t('cc.overdue'), value: overdueItems, color: 'var(--c-behind)', breakdown: [
      { k: t('cc.work_item'), v: display(overdueItems) },
      { k: t('cc.lbl_note'), v: overdueItems > 0 ? t('cc.btn_escalate') : '—' },
    ]},
  ].filter((slice) => slice.value != null);

  // PILLAR 2: Shopdrawing
  const shopTotal = shopN.total;
  const shopApproved = shopN.approved;
  const shopReview = shopN.review;
  const shopRevision = shopN.revision;
  const shopPending = shopN.waiting;
  const shopOverdue = shopN.overdue;
  const shopApprovalPct = shopN.approvalPct;

  const shopPieData = [
    { label: t('cc.approved'), value: shopApproved, color: 'var(--c-on-track)', breakdown: [
      { k: t('cc.count'), v: display(shopApproved) },
      { k: t('cc.lbl_ratio'), v: formatPct(shopApprovalPct) },
    ]},
    { label: t('cc.review'), value: shopReview, color: 'var(--c-review)', breakdown: [
      { k: t('cc.count'), v: display(shopReview) },
    ]},
    { label: t('cc.revision'), value: shopRevision, color: 'var(--c-behind)', breakdown: [
      { k: t('cc.count'), v: display(shopRevision) },
      { k: t('cc.lbl_note'), v: t('cc.bql_revision') },
    ]},
    { label: t('cc.lbl_waiting'), value: shopPending, color: 'var(--c-draft)', breakdown: [
      { k: t('cc.count'), v: display(shopPending) },
    ]},
  ].filter((slice) => slice.value != null);

  // PILLAR 3: Material
  const matTotal = matN.total;
  const matComplete = matN.arrived;
  const matFollowUp = matN.overdue;
  const matInTransit = matN.inTransit;
  const matWaiting = matN.waiting;
  const matAtRisk = matN.atRisk;
  const matCats = matN.categories;
  const matColors = ['#1e3a5f', '#2c5282', '#2563eb', '#7c3aed', '#b45309', '#15803d'];

  const matPieData = matCats.length > 0 ? matCats.map(([cat, categoryCount], i) => ({
    label: cat,
    value: categoryCount,
    color: matColors[i % matColors.length],
    breakdown: [
      { k: t('cc.count'), v: categoryCount },
      { k: t('cc.lbl_ratio'), v: matTotal > 0 ? `${Math.round(categoryCount / matTotal * 100)}%` : '0%' },
    ],
  })) : (matTotal != null && matTotal > 0 && matComplete != null ? [
    { label: t('cc.done'), value: matComplete, color: 'var(--c-on-track)', breakdown: [
      { k: t('cc.count'), v: matComplete },
      { k: t('cc.lbl_ratio'), v: formatPct(matTotal > 0 ? Math.round(matComplete / matTotal * 100) : null) },
    ]},
    { label: t('cc.lbl_waiting'), value: Math.max(0, matTotal - matComplete), color: 'var(--c-draft)', breakdown: [
      { k: t('cc.count'), v: Math.max(0, matTotal - matComplete) },
    ]},
  ] : []);

  const zoneProgress = progN.zoneProgress;

  // Mỗi thẻ tự nói nguồn của nó: cùng một màn có thể hiện v2 cho miền này và
  // legacy cho miền khác, nên badge theo từng miền thay vì một nhãn chung.
  const sourceBadge = (domain) => {
    const kind = sourceOf(domain);
    const label = kind === 'v2' ? t('cc.source_v2') : kind === 'legacy' ? t('cc.source_legacy') : t('cc.source_none');
    return (
      <span className={`badge source-${kind}`} data-testid="control-source" data-domain={domain} data-source={kind} title={t('cc.source_hint')}>
        {label}
      </span>
    );
  };

  // PILLAR 4: Payment - from payment_requests (falls back to payments ledger rows)
  const payTotal = paymentData.length;
  const st = (p) => String(p.status || '').toUpperCase();
  const payPaid = paymentData.filter(p => st(p) === 'PAID' || p.overall_status === 'PAID' || p.paid_date || p.paid_at).length;
  const payApproved = paymentData.filter(p => !p.paid_date && !p.paid_at
    && (st(p) === 'APPROVED' || p.approval_status === 'APPROVED' || p.overall_status === 'APPROVED')).length;
  const payOverdue = paymentData.filter((payment) => {
    const status = st(payment);
    if (status === 'PAID' || payment.paid_date || payment.paid_at || status === 'APPROVED') return false;
    if (!payment.due_date) return false;
    return new Date(payment.due_date) < new Date();
  }).length;
  const paySubmitted = paymentData.filter((payment) => {
    const status = st(payment);
    if (status === 'PAID' || status === 'APPROVED' || payment.paid_date || payment.paid_at) return false;
    if (payment.due_date && new Date(payment.due_date) < new Date()) return false;
    return status === 'SUBMITTED' || Boolean(payment.submitted_date);
  }).length;
  const payPending = Math.max(0, payTotal - paySubmitted - payApproved - payPaid - payOverdue);
  const payCompletion = payTotal > 0 ? Math.round(payPaid / payTotal * 100) : null;

  const payPieData = [
    { label: t('cc.paid'), value: payPaid, color: 'var(--c-on-track)', breakdown: [
      { k: t('cc.count'), v: payPaid },
      { k: t('cc.lbl_ratio'), v: formatPct(payCompletion) },
    ]},
    { label: t('cc.approved'), value: payApproved, color: 'var(--c-submitted)', breakdown: [
      { k: t('cc.count'), v: payApproved },
    ]},
    { label: t('cc.sent'), value: paySubmitted, color: 'var(--c-pending)', breakdown: [
      { k: t('cc.count'), v: paySubmitted },
    ]},
    { label: t('cc.overdue'), value: payOverdue, color: 'var(--c-behind)', breakdown: [
      { k: t('cc.count'), v: payOverdue },
      { k: t('cc.lbl_note'), v: payOverdue > 0 ? t('cc.vendor_pending') : '—' },
    ]},
    { label: t('cc.lbl_waiting'), value: payPending, color: 'var(--c-draft)', breakdown: [
      { k: t('cc.count'), v: payPending },
    ]},
  ];

  // SRS Mục 5: lớp hiển thị dọc L1→L4 + gate "Chờ điều kiện".
  const layerOf = (pillar) => gateInfo?.layers?.find((l) => l.pillar === pillar) || null;
  const gateById = (id) => gateInfo?.gates?.find((g) => g.id === id) || null;
  const layerWaiting = (pillar) => layerOf(pillar)?.state === 'WAITING';
  // Compact "waiting" line: which gates block this pillar and their numbers.
  // The full reason_vi stays in the title attribute — the old inline text
  // ("G2: Mới 0% < ngưỡng 80% (Túc thời – 1 tuần)") was two lines of jargon
  // repeated for every card.
  const layerReason = (pillar) => {
    const l = layerOf(pillar);
    if (!l || l.state !== 'WAITING') return null;
    const blocked = (l.blocked_by || []).map((id) => gateById(id)).filter(Boolean);
    if (!blocked.length) return t('cc.await_condition');
    return `${t('opsui.waiting')} ${blocked.map((g) => `${g.id} ${Number(g.metric_value)}/${Number(g.threshold_pct)}%`).join(' · ')}`;
  };
  const layerReasonFull = (pillar) => {
    const l = layerOf(pillar);
    if (!l || l.state !== 'WAITING') return '';
    return (l.blocked_by || []).map((id) => gateById(id)).filter(Boolean)
      .map((g) => `${g.id}: ${g.reason_vi}`).join(' — ');
  };
  const gatesOpen = gateInfo?.gates?.filter((g) => g.state === 'OPEN').length ?? null;
  const gatesTotal = gateInfo?.gates?.length ?? null;
  const selProject = allProjects.find((p) => p.id === selectedProject) || null;
  const manpower7d = gateInfo?.metrics?.manpower_7d ?? null;

  return (
    <div className="control-center-page">
      <div className="page-header">
        <div>
          <h1>{t('cc.h1')}</h1>
          <div className="meta">{t('cc.subtitle')}</div>
        </div>
        <div className="page-header-right">
          {canControl && <button className="btn btn-secondary" onClick={() => setShowControl((v) => !v)}>{t('cc.btn_control_layer')}</button>}
          {canBulkUpload && <button className="btn btn-secondary" data-testid="legacy-upload-excel" onClick={() => setShowUploadModal(true)}><ICON.upload size={13} />{t('cc.btn_excel')}</button>}
        </div>
      </div>

      <div className="filter-bar">
        {/* Bộ lọc kỳ chỉ lọc được mảng lịch legacy. Khi dự án đã có dữ liệu v2,
            các con số lấy từ health server chứ không từ mảng đó, nên giữ bộ lọc
            là để nó "trông như đang lọc" mà không đổi gì. Ẩn hẳn thay vì thêm
            tham số kỳ vào API v2 (API không nhận). */}
        {!loading && !hasV2Data && (
          <>
            <label htmlFor="control-period-filter" title={t('cc.filter_period_title')}>{t('cc.lbl_period')}</label>
            <select id="control-period-filter" data-testid="control-period-filter" value={period} onChange={e => setPeriod(e.target.value)}>
              <option value="all">{t('cc.period_all')}</option>
              <option value="today">{t('cc.period_today')}</option>
              <option value="this_week">{t('cc.period_week')}</option>
              <option value="this_month">{t('cc.period_month')}</option>
              <option value="last_month">{t('cc.period_last_month')}</option>
              <option value="custom">{t('cc.period_custom')}</option>
            </select>
            {period === 'custom' && (
              <>
                <input type="date" value={customFrom} onChange={e => setCustomFrom(e.target.value)} style={{ width: 130 }} />
                <span style={{ color: 'var(--c-text-2)' }}>→</span>
                <input type="date" value={customTo} onChange={e => setCustomTo(e.target.value)} style={{ width: 130 }} />
                <button className="btn btn-sm" onClick={() => toast.info(`Lọc ${customFrom} → ${customTo}`)}>{t('cc.btn_apply')}</button>
              </>
            )}
          </>
        )}
        <div className="right">
          <span className="shell-freshness"><span className="dot" />{loadedAt ? `${t('cc.loaded_at')}${formatApiTime(loadedAt)}${loadInfo ? ` · ${loadInfo}` : ''}` : t('cc.loading_dots')}</span>
        </div>
      </div>

      {canControl && showControl && (
        <PillarControlPanel projectId={selectedProject} projectCode={allProjects.find((p) => p.id === selectedProject)?.code} onApplied={() => setReloadTick((n) => n + 1)} />
      )}

      {/* Empty project: 0% vì chưa có dữ liệu, không phải vì tiến độ 0.
          Tránh ticket "số liệu sai" khi dự án mới tạo chưa upload. */}
      {!loading && selectedProject && !hasV2Data && !schedule.length && !shopData.length && !materialData.length && !paymentData.length && (
        <div className="section">
          <div className="empty empty-compact" style={{ textAlign: 'center' }}>
            <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 6 }}>{t('cc.empty_title')}</div>
            <div style={{ fontSize: 12.5, color: 'var(--c-text-2)', marginBottom: 12 }}>{t('cc.empty_help')}</div>
            {/* The header button is gated to admin/PM; this one was not, so a
                site/procurement user could open the write-immediately dialog. */}
            {canBulkUpload && <button className="btn" onClick={() => setShowUploadModal(true)}><ICON.upload size={13} />{t('cc.btn_excel_now')}</button>}
          </div>
        </div>
      )}

      {!loading && !selectedProject && !loadError && (
        <div className="section empty empty-compact" style={{ textAlign: 'center' }}>
          <strong>{t('cc.empty_no_project')}</strong>
          <div style={{ marginTop: 6 }}>{t('cc.empty_pick_project')}</div>
        </div>
      )}

      {!loading && !loadError && selectedProject && <div className="operations-actions" data-testid="operations-actions">
        <div><strong>{t('opsui.next_actions')}</strong><p>{t('opsui.next_actions_hint')}</p></div>
        <button className="btn" onClick={() => nav(`/hq/attention?project=${selectedProject}`)}><ICON.calendar size={14} />{t('nav.attention')}</button>
        {!['SITE', 'TECHNICAL', 'PROCUREMENT'].includes(viewerRole) && <button className="btn btn-secondary" onClick={() => nav(`/hq/approval?project=${selectedProject}`)}><ICON.check size={14} />{t('nav.approval')}</button>}
      </div>}
      {!loadError && <div className="kpi-strip">
        <div className="kpi-card on-track">
          <div className="label">{t('cc.empty_projects_assigned')}</div>
          <div className="value">{totalProjects}</div>
          <div className="sub">{t('cc.st_active')}</div>
        </div>
        <div className="kpi-card on-track">
          <div className="label">{t('cc.lbl_progress_viewing')}</div>
          <div className="value">{formatPct(actualPct)}</div>
          <div className="sub">{display(completedItems)}/{display(totalItems)} {t('g.completed')}</div>
        </div>
        <div className={`kpi-card ${(overdueItems || 0) > 0 ? 'critical' : 'watch'}`}>
          <div className="label">{t('cc.lbl_overdue')}</div>
          <div className="value">{display(overdueItems)}</div>
          <div className="sub">{t('cc.lbl_late_items')}</div>
        </div>
        <div className="kpi-card watch">
          <div className="label">{t('cc.lbl_manpower7')}</div>
          <div className="value">{manpower7d != null ? manpower7d : '…'}</div>
          <div className="sub">{t('cc.lbl_visits')}</div>
        </div>
      </div>}

      <div className="section">
        <div className="section-title">{t('cc.pillars_note')}</div>
        {/* Lớp 0 — Tổng quan dự án (SRS Mục 5): header dọc của stack */}
        <div className="layer-l0">
          <span className="layer-tag">{t('cc.layer0')}</span>
          <strong>{selProject ? selProject.code : '—'}</strong>
          <span className="meta">{selProject?.name_vi || t('cc.pick_project')}</span>
          <span className="right">
            {overallHealth && <span className={`badge health-${overallHealth}`} style={{ marginRight: 8 }}>{overallHealth.replace('_', ' ')}</span>}
            {gatesTotal != null ? `${gatesOpen}/${gatesTotal} cổng mở` : t('cc.loading_portal')}
          </span>
        </div>
        <div className="gate-strip">
          <span className="label">{t('cc.lbl_gate')}</span>
          {gateInfo?.gates?.map((g) => (
            <span
              key={g.id}
              className={`gate-pill ${g.state === 'OPEN' ? 'open' : g.state === 'DISABLED' ? 'off' : 'wait'}`}
              title={`${g.reason_vi || g.id}`}
            >
              {g.id} · {Number(g.metric_value)}/{Number(g.threshold_pct)}%
            </span>
          ))}
          {!gateInfo?.gates?.length && <span className="gate-pill off">{t('cc.loading_dots')}</span>}
        </div>
        {loading ? (
          <div className="pillar-grid" aria-label={t('cc.load_four_pillars')}>
            {[t('cc.pillar_shop'), t('cc.pillar_material'), t('cc.pillar_construction'), t('cc.pillar_payment')].map((label) => (
              <div className="pillar-card pillar-skeleton" key={label} aria-hidden="true">
                <strong>{label}</strong><span /><span /><span />
              </div>
            ))}
          </div>
        ) : loadError ? (
          <div className="empty gate-error">
            <strong>{t('cc.err_loading')}</strong>
            <div style={{ marginTop: 6 }}>{loadError}</div>
            <button className="btn" style={{ marginTop: 12 }} onClick={() => setReloadTick((n) => n + 1)}>{t('cc.btn_retry')}</button>
          </div>
        ) : (
        <div className="pillar-grid layer-stack">
          {/* Shopdrawing L1 (SRS Mục 2.1 + 5) */}
          <button
            type="button"
            className={`pillar-card pillar-card-btn${layerWaiting('shop') ? ' is-waiting' : ''}`}
            onClick={() => nav(`/hq/submittals${selectedProject ? `?project=${selectedProject}` : ''}`)}
          >
            {layerWaiting('shop') && <div className="gate-banner" title={layerReasonFull('shop')}>{layerReason('shop')}</div>}
            <div className="head">
              <h3><span className="layer-tag">L1</span>{t('cc.pillar_shop')}</h3>
              <span className="badge workflow-APPROVED">{shopApprovalPct == null ? '—' : `${shopApprovalPct}% duyệt`}</span>
              {sourceBadge('shop')}
            </div>
            <div className="pillar-summary-row">
              <PieChart data={shopPieData} size={62} thickness={13} centerText={formatPct(shopApprovalPct)} centerSub={t('cc.suffix_approve')} />
              <div className="pillar-stats">
                <div><strong style={{ color: 'var(--c-on-track)' }}>{display(shopApproved)}</strong>{t('cc.suffix_approved')}</div>
                <div><strong style={{ color: 'var(--c-review)' }}>{display(shopReview)}</strong>{t('cc.suffix_review')}</div>
                <div><strong style={{ color: 'var(--c-behind)' }}>{display(shopRevision)}</strong>{t('cc.suffix_revised')}</div>
                <div><strong>{display(shopPending)}</strong>{t('cc.suffix_waiting')}</div>
              </div>
            </div>
            <div className="metric-grid">
              <div><span className="k">{t('cc.lbl_total_drawings')}</span><span className="v sm">{display(shopTotal)}</span></div>
              <div><span className="k">{t('cc.lbl_late_submit')}</span><span className="v sm" style={{ color: shopOverdue > 0 ? 'var(--c-behind)' : shopOverdue == null ? 'var(--c-text-3)' : 'var(--c-on-track)' }}>{display(shopOverdue)}</span></div>
            </div>
            <div className="warnings">
              <SCurveMini curve={sCurves?.shop} title={t('sl.ph_scurve')} />
            </div>
            <div className="view-link">{t('cc.btn_detail')}<ICON.arrow size={11} /></div>
          </button>

          {/* Material L2 (SRS Mục 2.2 + 5) */}
          <button
            type="button"
            className={`pillar-card pillar-card-btn${layerWaiting('material') ? ' is-waiting' : ''}`}
            onClick={() => nav(`/hq/procurement${selectedProject ? `?project=${selectedProject}` : ''}`)}
          >
            {layerWaiting('material') && <div className="gate-banner" title={layerReasonFull('material')}>{layerReason('material')}</div>}
            <div className="head">
              <h3><span className="layer-tag">L2</span>{t('cc.pillar_material')}</h3>
              <span className="badge workflow-PENDING">{matFollowUp == null ? '…' : matFollowUp > 0 ? `${matFollowUp} trễ` : 'OK'}</span>
              {sourceBadge('material')}
            </div>
            <div className="pillar-summary-row">
              <PieChart data={matPieData} size={62} thickness={13} centerText={display(matTotal)} centerSub={t('cc.suffix_unit_code')} />
              <div className="pillar-stats">
                <div><strong style={{ color: 'var(--c-on-track)' }}>{display(matComplete)}</strong>{t('cc.suffix_received')}</div>
                <div><strong style={{ color: 'var(--c-watch)' }}>{display(matInTransit)}</strong>{t('cc.suffix_late_deliver')}</div>
                <div><strong style={{ color: 'var(--c-behind)' }}>{display(matFollowUp)}</strong>{t('cc.suffix_late_submit')}</div>
                <div><strong>{display(matWaiting)}</strong>{t('cc.wait_msb_po')}</div>
              </div>
            </div>
            <div className="metric-grid">
              <div><span className="k">{t('cc.processing')}</span><span className="v sm">{display(matAtRisk)}</span></div>
              <div><span className="k">{t('cc.lbl_feedback')}</span><span className="v sm" title={gateInfo?.feedback?.reason_vi || ''}>{gateInfo?.feedback?.state === 'WAITING' ? t('cc.g5_waiting') : '—'}</span></div>
            </div>
            <div className="warnings">
              <SCurveMini curve={sCurves?.material} title={t('cc.scurve_material')} />
            </div>
            <div className="view-link">{t('cc.btn_detail')}<ICON.arrow size={11} /></div>
          </button>

          {/* Construction + manpower L3 (SRS Mục 2.3 + 5) */}
          <button
            type="button"
            className={`pillar-card pillar-card-btn${layerWaiting('manpower') ? ' is-waiting' : ''}`}
            onClick={() => nav(`/hq/progress${selectedProject ? `?project=${selectedProject}` : ''}`)}
          >
            {layerWaiting('manpower') && <div className="gate-banner" title={layerReasonFull('manpower')}>{layerReason('manpower')}</div>}
            <div className="head">
              <h3><span className="layer-tag">L3</span>{t('cc.pillar_construction')}</h3>
              <span className={`badge ${progressHealth ? `health-${progressHealth}` : 'workflow-DRAFT'}`}>
                {progressHealth ? progressHealth.replace('_', ' ') : '—'}
              </span>
              {sourceBadge('schedule')}
            </div>
            <div className="pillar-summary-row">
              <PieChart data={constructionPieData} size={62} thickness={13} centerText={formatPct(constructionPct)} centerSub={t('g.completed')} />
              <div className="pillar-stats">
                <div><strong style={{ color: 'var(--c-on-track)' }}>{display(completedItems)}</strong> xong / {display(totalItems)}</div>
                <div><strong style={{ color: 'var(--c-watch)' }}>{display(doingItems)}</strong>{t('cc.suffix_doing')}</div>
                <div><strong style={{ color: 'var(--c-behind)' }}>{display(overdueItems)}</strong>{t('cc.suffix_overdue')}</div>
                <div><strong>{manpower7d ?? '—'}</strong>{t('cc.suffix_manpower7')}</div>
              </div>
            </div>
            <div className="metric-grid">
              <div><span className="k">{t('cc.lbl_last_plan')}</span><span className="v sm">{sCurves?.construction?.planned?.labels?.at(-1) || '—'}</span></div>
              <div><span className="k">{t('cc.lbl_zone')}</span><span className="v sm">{display(progN.zoneCount)}</span></div>
            </div>
            <div className="warnings">
              <SCurveMini curve={sCurves?.construction} title={t('cc.scurve_construction')} />
              {zoneProgress.length > 1 && (
                <span className="warn" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--c-text-3)' }} title={t('cc.lbl_progress_zone')}>
                  <Sparkline data={zoneProgress} color={progressColor.fg} />{t('cc.suffix_by_zone')}</span>
              )}
            </div>
            <div className="view-link">{t('cc.btn_detail')}<ICON.arrow size={11} /></div>
          </button>

          {/* Payment L4 (SRS Mục 2.4 + 5) */}
          <button
            type="button"
            className={`pillar-card pillar-card-btn${layerWaiting('payment') ? ' is-waiting' : ''}`}
            onClick={() => nav(`/hq/payment${selectedProject ? `?project=${selectedProject}` : ''}`)}
          >
            {layerWaiting('payment') && <div className="gate-banner" title={layerReasonFull('payment')}>{layerReason('payment')}</div>}
            <div className="head">
              <h3><span className="layer-tag">L4</span>{t('cc.pillar_payment')}</h3>
              <span className={`badge workflow-${payOverdue > 0 ? 'OVERDUE' : 'PENDING'}`}>{payOverdue > 0 ? t('cc.overdue_count', { n: payOverdue }) : 'OK'}</span>
            </div>
            <div className="pillar-summary-row">
              <PieChart data={payPieData} size={62} thickness={13} centerText={formatPct(payCompletion)} centerSub={t('cc.suffix_paid')} />
              <div className="pillar-stats">
                <div><strong style={{ color: 'var(--c-on-track)' }}>{payPaid}</strong>{t('cc.suffix_paid')}</div>
                <div><strong>{payApproved}</strong>{t('cc.suffix_approved')}</div>
                <div><strong style={{ color: 'var(--c-pending)' }}>{paySubmitted}</strong>{t('cc.suffix_submitted')}</div>
                <div><strong style={{ color: 'var(--c-behind)' }}>{payOverdue}</strong>{t('cc.suffix_overdue')}</div>
              </div>
            </div>
            <div className="metric-grid">
              <div><span className="k">{t('cc.lbl_total_docs')}</span><span className="v sm">{payTotal}</span></div>
              <div><span className="k">{t('cc.lbl_waiting')}</span><span className="v sm">{payPending}</span></div>
            </div>
            <div className="warnings">
              <SCurveMini curve={sCurves?.payment} title={t('cc.scurve_payment')} />
            </div>
            <div className="view-link">{t('cc.btn_detail')}<ICON.arrow size={11} /></div>
          </button>

          {/* Optional extension pillar. The four SRS core cards above are unchanged. */}
          <button type="button" className="pillar-card pillar-card-btn" onClick={() => nav(`/hq/quality${selectedProject ? `?project=${selectedProject}` : ''}`)}>
            <div className="head">
              <h3><span className="layer-tag">+</span> QA/QC</h3>
              <span className={`badge ${qaInfo?.failed ? 'workflow-REJECTED' : 'workflow-APPROVED'}`}>
                {qaInfo?.failed ? t('cc.qa_failed_count', { n: qaInfo.failed }) : t('cc.pillar_control')}
              </span>
            </div>
            <div className="metric-grid">
              <div><span className="k">{t('cc.st_open')}</span><span className="v sm">{qaInfo?.open ?? '—'}</span></div>
              <div><span className="k">{t('cc.st_meet')}</span><span className="v sm" style={{ color: 'var(--c-on-track)' }}>{qaInfo?.passed ?? '—'}</span></div>
              <div><span className="k">{t('cc.st_miss')}</span><span className="v sm" style={{ color: qaInfo?.failed ? 'var(--c-behind)' : undefined }}>{qaInfo?.failed ?? '—'}</span></div>
              <div><span className="k">{t('cc.lbl_total')}</span><span className="v sm">{qaInfo?.total ?? '—'}</span></div>
            </div>
            <div className="view-link">{t('cc.btn_open_acceptance')}<ICON.arrow size={11} /></div>
          </button>
        </div>
        )}
      </div>

      <div className="section">
        <div className="section-title">{t('cc.sec_recent')}</div>
        <div className="data-table">
          <div className="data-table-body">
            <table>
              <thead>
                <tr>
                  <th scope="col">{th("Thời gian")}</th>
                  <th scope="col">{th("Sự kiện")}</th>
                  <th scope="col">{th("Chi tiết")}</th>
                  <th scope="col">{th("Trạng thái")}</th>
                </tr>
              </thead>
              <tbody>
                {recentActivity.length === 0 ? (
                  <tr><td colSpan={4} style={{ color: 'var(--c-text-2)' }}>{t('cc.empty_no_activity')}</td></tr>
                ) : recentActivity.map(a => (
                  <tr key={a.id}>
                    <td style={{ color: 'var(--c-text-2)' }}>{formatApiTime(a.created_at)}</td>
                    <td>{a.action}{a.resource_type ? ` · ${a.resource_type}` : ''}</td>
                    <td><code>{(a.note || '').slice(0, 80)}</code></td>
                    <td><span className="badge workflow-DRAFT">{a.user_name || t('cc.suffix_system')}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      {/* Upload Excel modal */}
      {showUploadModal && (
        <Modal onClose={() => !uploadBusy && setShowUploadModal(false)} maxWidth={480}>
          <h3>{t('cc.btn_excel')}</h3>
          <p className="meta">{t('cc.help_sources')}</p>
          <p className="meta">{t('cc.bulk_hint')}{' '}
            <button className="btn-text" onClick={() => { setShowUploadModal(false); nav('/upload'); }}>{t('cc.btn_open_bulk')}</button>
          </p>
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={e => setUploadFile(e.target.files?.[0] || null)}
            style={{ marginTop: 12 }}
          />
          {uploadFile && <div style={{ marginTop: 8, fontSize: 12, color: 'var(--c-text-2)' }}>📎 {uploadFile.name} ({(uploadFile.size/1024).toFixed(1)} KB)</div>}
          <div style={{ display: 'flex', gap: 8, marginTop: 16, justifyContent: 'flex-end' }}>
            <button className="btn btn-secondary" onClick={() => setShowUploadModal(false)} disabled={uploadBusy}>{t('cc.btn_cancel')}</button>
            <button className="btn" onClick={doUpload} disabled={uploadBusy || !uploadFile}>
              {uploadBusy ? t('cc.loading_dots3') : t('cc.upload')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
