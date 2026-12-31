import { useState } from 'react';
import { attention, authorizedFetch, construction, constructionProgress, dashboard, dataCatalog, getUser, issues, procurement, projects, request, submittals } from '../api/index.js';
import { DATASET_BY_ID } from './data-catalog-definitions.js';
import ScheduleGantt from '../components/ScheduleGantt.jsx';
import ZoneMap from '../components/ZoneMap.jsx';
import DependencyGraph from '../components/DependencyGraph.jsx';
import ObjectDrawer from '../components/ObjectDrawer.jsx';
import DataState from '../components/DataState.jsx';
import { toast } from '../components/toast.js';
import PageShell from '../components/PageShell.jsx';
import PillarControlPanel from '../components/PillarControlPanel.jsx';
import VisualBuilder from '../components/VisualBuilder.jsx';
import { useAsyncResource, useKeyedState } from '../hooks/useAsyncResource.js';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { t, useLang } from '../i18n/index.js';
import { formatApiCurrency, formatApiDate, formatApiDay, formatApiDuration, formatApiNumber } from '../utils/datetime.js';
import '../styles/command-center.css';

// Portfolio health order: worst first (red, yellow, unknown, green).
const HEALTH_ORDER = { red: 0, yellow: 1, unknown: 2, green: 3 };
const healthOf = (row) => {
  const level = row?.health?.overall;
  return HEALTH_ORDER[level] != null ? level : 'unknown';
};

// Linear extrapolation over the last actual points (index domain). Returns
// null when a fit is not meaningful: fewer than 2 points, a flat index span,
// or no planned horizon beyond the last actual point.
function forecastLine(actualByIndex, labelsLength) {
  const points = actualByIndex
    .map((value, index) => (value == null ? null : { index, value }))
    .filter(Boolean)
    .slice(-4);
  if (points.length < 2) return null;
  const last = points[points.length - 1];
  if (last.index >= labelsLength - 1) return null;
  const xMean = points.reduce((sum, p) => sum + p.index, 0) / points.length;
  const yMean = points.reduce((sum, p) => sum + p.value, 0) / points.length;
  const denom = points.reduce((sum, p) => sum + (p.index - xMean) ** 2, 0);
  if (!denom) return null;
  const slope = points.reduce((sum, p) => sum + (p.index - xMean) * (p.value - yMean), 0) / denom;
  const intercept = yMean - slope * xMean;
  const line = [{ index: last.index, value: last.value }];
  for (let index = last.index + 1; index < labelsLength; index += 1) {
    line.push({ index, value: Math.max(0, intercept + slope * index) });
  }
  return line.length > 1 ? line : null;
}

// Inline SVG planned-vs-actual chart with the optional forecast line.
// Null weeks break the line instead of being drawn as zero (same rule as
// SCurveChart in ControlCenter.jsx).
function CommandSCurve({ curves }) {
  const curve = curves?.construction;
  const planned = curve?.planned || { labels: [], values: [] };
  const actual = curve?.actual || { labels: [], values: [] };
  const labels = [...new Set([...(planned.labels || []), ...(actual.labels || [])])].sort();
  const at = (series) => {
    const map = new Map((series?.labels || []).map((label, i) => [label, series.values?.[i]]));
    return labels.map((label) => (map.has(label) ? map.get(label) : null));
  };
  const plannedValues = at(planned);
  const actualValues = at(actual);
  const forecast = labels.length >= 2 ? forecastLine(actualValues, labels.length) : null;
  const numeric = [...plannedValues, ...actualValues, ...(forecast || []).map((p) => p.value)]
    .filter((value) => value != null && Number.isFinite(Number(value)));
  if (labels.length < 2 || numeric.length === 0) {
    return <DataState kind="empty" reason={t('cmd.scurve_empty')} />;
  }

  const unit = curves?.unit?.construction;
  const width = 640;
  const height = 200;
  const left = 56;
  const plotW = width - left - 12;
  const top = 14;
  const base = height - 30;
  const max = Math.max(1, ...numeric.map(Number));
  const min = Math.min(0, ...numeric.map(Number));
  const xy = (value, index) => {
    const x = left + (index * plotW) / (labels.length - 1);
    const y = base - ((Number(value) - min) / (max - min || 1)) * (base - top);
    return `${x},${y}`;
  };
  const segments = (values) => {
    const lines = [];
    const dots = [];
    let current = [];
    const flush = () => {
      if (current.length > 1) lines.push(current.join(' '));
      else if (current.length === 1) dots.push(current[0]);
      current = [];
    };
    values.forEach((value, index) => {
      if (value == null) flush();
      else current.push(xy(value, index));
    });
    flush();
    return { lines, dots };
  };
  const plannedSeg = segments(plannedValues);
  const actualSeg = segments(actualValues);
  const forecastPoints = forecast ? forecast.map((p) => xy(p.value, p.index)).join(' ') : null;
  const dot = (pt, color, key) => {
    const [cx, cy] = pt.split(',').map(Number);
    return <circle key={key} cx={cx} cy={cy} r="4" fill={color} />;
  };
  const fmtAxis = (value) => (unit === '%'
    ? `${formatApiNumber(value, { maximumFractionDigits: 0 })}%`
    : formatApiNumber(value, { maximumFractionDigits: 0 }));
  const rangeTitle = (prefix) => `${prefix}: ${formatApiDay(labels[0])} -> ${formatApiDay(labels[labels.length - 1])}`;

  return (
    <div data-testid="command-scurve">
      <svg className="command-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={t('cmd.scurve_title')}>
        <line x1={left} y1={base} x2={left + plotW} y2={base} stroke="var(--c-border)" strokeWidth="1" />
        <text x={left - 6} y={top + 3} textAnchor="end" fontSize="10" fill="var(--c-text-3)">{fmtAxis(max)}</text>
        <text x={left - 6} y={base + 3} textAnchor="end" fontSize="10" fill="var(--c-text-3)">{fmtAxis(min)}</text>
        <text x={left} y={height - 6} textAnchor="start" fontSize="10" fill="var(--c-text-3)">{formatApiDay(labels[0])}</text>
        <text x={left + plotW} y={height - 6} textAnchor="end" fontSize="10" fill="var(--c-text-3)">{formatApiDay(labels[labels.length - 1])}</text>
        {plannedSeg.lines.map((pts, i) => (
          <polyline key={`p${i}`} points={pts} fill="none" stroke="var(--c-text-3)" strokeWidth="2" strokeDasharray="5 4">
            <title>{rangeTitle(t('cc.legend_planned_short'))}</title>
          </polyline>
        ))}
        {plannedSeg.dots.map((pt, i) => dot(pt, 'var(--c-text-3)', `pd${i}`))}
        {actualSeg.lines.map((pts, i) => (
          <polyline key={`a${i}`} points={pts} fill="none" stroke="var(--c-accent)" strokeWidth="3">
            <title>{rangeTitle(t('cc.legend_actual'))}</title>
          </polyline>
        ))}
        {actualSeg.dots.map((pt, i) => dot(pt, 'var(--c-accent)', `ad${i}`))}
        {forecastPoints && (
          <polyline points={forecastPoints} fill="none" stroke="var(--c-watch)" strokeWidth="2" strokeDasharray="6 3">
            <title>{t('cmd.forecast_note')}</title>
          </polyline>
        )}
      </svg>
      <div className="command-legend">
        <span><span className="command-legend-planned" aria-hidden="true">{'┄ '}</span>{t('cc.legend_planned_short')}</span>
        <span><span aria-hidden="true">{'━ '}</span>{t('cc.legend_actual')}</span>
        {forecastPoints && <span><span className="command-legend-forecast" aria-hidden="true">{'┄ '}</span>{t('cmd.forecast_note')}</span>}
        {unit === '%' ? <span>{'%'}</span> : unit === 'count' ? <span>{t('metrics.unit.items')}</span> : unit === 'VND' ? <span>{'VND'}</span> : null}
      </div>
      {forecastPoints && <p className="command-caption">{t('cmd.forecast_caption')}</p>}
    </div>
  );
}

const businessToday = () => Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
const isItemDone = (item) => String(item?.status || '').toUpperCase() === 'DONE' || (item?.progress != null && Number(item.progress) >= 1);
const isItemOverdue = (item, today) => !isItemDone(item) && /^\d{4}-\d{2}-\d{2}$/.test(String(item?.end || '').slice(0, 10)) && String(item.end).slice(0, 10) < today;

function itemMatchesWindow(item, window) {
  if (!window?.start && !window?.end) return true;
  const s = String(item?.start || item?.end || '').slice(0, 10);
  const e = String(item?.end || item?.start || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !/^\d{4}-\d{2}-\d{2}$/.test(e)) return true;
  if (window.start && e < window.start) return false;
  if (window.end && s > window.end) return false;
  return true;
}

function buildFallbackSequentialLinks(items) {
  const byZone = new Map();
  for (const item of items) {
    const key = String(item?.zoneKey ?? '');
    if (!byZone.has(key)) byZone.set(key, []);
    byZone.get(key).push(item);
  }
  const links = [];
  for (const list of byZone.values()) {
    const sorted = [...list]
      .filter((i) => /^\d{4}-\d{2}-\d{2}$/.test(String(i?.start || '').slice(0, 10)))
      .sort((a, b) => String(a.start).localeCompare(String(b.start)) || String(a.end || '').localeCompare(String(b.end || '')) || Number(a.id) - Number(b.id));
    for (let idx = 1; idx < sorted.length; idx += 1) {
      const prev = sorted[idx - 1];
      const curr = sorted[idx];
      const prevEnd = String(prev.end || prev.start).slice(0, 10);
      const currStart = String(curr.start).slice(0, 10);
      if (prevEnd <= currStart) {
        links.push({ predecessor_id: prev.id, successor_id: curr.id, link_type: 'FS' });
      }
    }
  }
  return links;
}

function groupByZone(items) {
  const today = businessToday();
  const byZone = new Map();
  for (const item of items) {
    const key = String(item?.zoneKey ?? '');
    if (!byZone.has(key)) byZone.set(key, { key, total: 0, done: 0, overdue: 0 });
    const zone = byZone.get(key);
    zone.total += 1;
    if (isItemDone(item)) zone.done += 1;
    if (isItemOverdue(item, today)) zone.overdue += 1;
  }
  return [...byZone.values()].sort((a, b) => a.key.localeCompare(b.key));
}

export default function CommandCenter() {
  useLang();
  const me = getUser() || {};
  const privileged = ['admin', 'pm', 'pmo'].includes(String(me.role || '').toLowerCase()) || !!me.is_ceo;
  const [projectId, setProjectId] = useProjectSelection();
  const [filter, setFilter] = useState(null);
  const [activeTab, setActiveTab] = useState('overview');
  const [selectedZoneId, setSelectedZoneId] = useKeyedState(projectId, null);

  const portfolioRes = useAsyncResource(
    privileged ? 'command-portfolio' : null,
    async () => {
      const [rowsResult, summaryResult] = await Promise.allSettled([
        dashboard.portfolio(true),
        dashboard.summary(),
      ]);
      if (rowsResult.status === 'rejected') throw rowsResult.reason;
      const rows = Array.isArray(rowsResult.value) ? rowsResult.value : [];
      const stamps = rows
        .map((row) => row?.project?.updated_at)
        .map((value) => new Date(value).getTime())
        .filter((value) => Number.isFinite(value));
      const sorted = [...rows].sort((a, b) => HEALTH_ORDER[healthOf(a)] - HEALTH_ORDER[healthOf(b)]);
      return {
        rows: sorted,
        closed: summaryResult.status === 'fulfilled' ? summaryResult.value?.projects_closed ?? null : null,
        updatedAt: stamps.length ? new Date(Math.max(...stamps)).toISOString() : null,
      };
    },
    { rows: [], closed: null, updatedAt: null },
  );
  const curvesRes = useAsyncResource(
    privileged && projectId ? `command-curves:${projectId}` : null,
    () => projects.sCurves(projectId),
    null,
  );
  const [selectedActivityId, setSelectedActivityId] = useKeyedState(projectId, null);
  const [timeWindow, setTimeWindow] = useKeyedState(projectId, { start: null, end: null });
  const [drawerTarget, setDrawerTarget] = useState(null);
  const openActivity = (id) => {
    setSelectedActivityId(id);
    if (id != null) setDrawerTarget({ type: 'activity', id });
  };
  const toggleZone = (id) => {
    const key = String(id ?? '');
    setSelectedZoneId((prev) => (prev === key ? null : key));
  };
  const openSourceFile = async (uploadId, node) => {
    try {
      const res = await authorizedFetch(`/api/uploads/${encodeURIComponent(uploadId)}/download`);
      const blob = await res.blob();
      const disp = res.headers.get('Content-Disposition') || '';
      const nameMatch = /filename\*?=(?:UTF-8''|"?)([^";]+)/i.exec(disp);
      const filename = nameMatch ? decodeURIComponent(nameMatch[1].replace(/"/g, '')) : (node?.label || `upload-${uploadId}`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      toast.error(`${t('cmd.file_download_error')}${e.message}`);
    }
  };
  const zonesRes = useAsyncResource(
    privileged && projectId ? `command-zones:${projectId}` : null,
    async () => {
      const asArray = (v) => (Array.isArray(v) ? v : v?.rows || []);
      const [actsResult, legacyResult, entriesResult, boqResult, zoneListResult, linksResult] = await Promise.all([
        constructionProgress.listActivities(projectId, { limit: 500 }).catch(() => []),
        construction.schedule(projectId, { limit: 5000 }).catch(() => []),
        constructionProgress.listEntries(projectId, { limit: 500 }).catch(() => []),
        constructionProgress.listBoq(projectId, { limit: 500 }).catch(() => []),
        request(`/projects/${projectId}/zones`).catch(() => []),
        request(`/projects/${projectId}/schedule-links`).catch(() => []),
      ]);
      const acts = asArray(actsResult);
      const pageTotal = (v, rows) => (v != null && typeof v === 'object' && !Array.isArray(v) && Number.isFinite(Number(v.total)) ? Number(v.total) : rows.length);
      const truncated = pageTotal(actsResult, acts) > acts.length
        || pageTotal(entriesResult, asArray(entriesResult)) > asArray(entriesResult).length
        || pageTotal(boqResult, asArray(boqResult)) > asArray(boqResult).length;
      const boqById = new Map(asArray(boqResult).map((b) => [Number(b.id), b]));
      const verifiedByActivity = new Map();
      for (const e of asArray(entriesResult)) {
        if (String(e.status || '').toUpperCase() !== 'VERIFIED' || e.activity_id == null) continue;
        const key = Number(e.activity_id);
        verifiedByActivity.set(key, (verifiedByActivity.get(key) || 0) + (Number(e.qty) || 0));
      }
      const progressOf = (a) => {
        if (String(a.status || '').toUpperCase() === 'DONE') return 1;
        const qty = Number(boqById.get(Number(a.boq_item_id))?.contract_qty);
        const verified = verifiedByActivity.get(Number(a.id)) || 0;
        return Number.isFinite(qty) && qty > 0 ? Math.min(1, verified / qty) : null;
      };
      const items = acts.length
        ? acts.map((a) => ({
            id: a.id, name: a.name_vi || a.code || `#${a.id}`, start: a.planned_start, end: a.planned_end,
            status: a.status, zoneId: a.zone_id ?? null, zoneKey: String(a.zone_id ?? ''), progress: progressOf(a),
          }))
        : asArray(legacyResult).map((a) => ({
            id: a.id, name: a.name_vi || a.name || `#${a.id}`, start: a.plan_start_date, end: a.plan_end_date,
            status: a.status, zoneId: a.zone_id ?? null, zoneKey: String(a.zone_code ?? a.zone_id ?? ''),
            progress: a.progress_pct != null ? Number(a.progress_pct) / (Number(a.progress_pct) > 1 ? 100 : 1) : null,
          }));
      return { items, zones: asArray(zoneListResult), links: asArray(linksResult), truncated };
    },
    { items: [], zones: [], links: [], truncated: false },
  );
  // VisualBuilder datasets beyond the schedule: nạp khi mount section, lỗi
  // một nguồn không kéo sập nguồn còn lại (allSettled, thiếu thì rỗng).
  const visualRes = useAsyncResource(
    privileged && projectId ? `command-visual:${projectId}` : null,
    async () => {
      const [subResult, mrResult] = await Promise.allSettled([
        submittals.list(projectId, { limit: 200 }),
        procurement.listMaterialRequests(projectId, { limit: 200 }),
      ]);
      const rowsOf = (r) => (r.status === 'fulfilled' ? r.value?.rows || [] : []);
      return { submittals: rowsOf(subResult), materialRequests: rowsOf(mrResult) };
    },
    { submittals: [], materialRequests: [] },
  );
  // Thẻ đề xuất AI là trạng thái cục bộ: đóng thẻ chỉ ẩn ở màn này, không
  // gọi endpoint ghi nào. Đổi dự án thì thẻ thuộc dự án cũ tự biến mất.
  const [aiCard, setAiCard] = useKeyedState(projectId, null);
  const [aiError, setAiError] = useKeyedState(projectId, null);
  const [aiBusy, setAiBusy] = useState(false);
  const [inboxAssigned, setInboxAssigned] = useState(() => new Set());
  const [inboxDismissed, setInboxDismissed] = useState(() => new Set());
  const [inboxBusyKey, setInboxBusyKey] = useState(null);
  const [inboxScope, setInboxScope] = useState('auto');
  const scheduleRes = useAsyncResource(
    privileged && projectId ? `command-report-schedule:${projectId}` : null,
    () => request(`/projects/${projectId}/report-schedules`),
    null,
  );
  const inboxRes = useAsyncResource(
    privileged && projectId ? `command-inbox:${projectId}` : null,
    () => attention.get(projectId),
    null,
  );
  const portfolioInboxRes = useAsyncResource(
    privileged ? 'command-inbox-portfolio' : null,
    () => attention.portfolio({ limit: 50 }),
    null,
  );
  const catalogRes = useAsyncResource(
    privileged && projectId ? `command-catalog:${projectId}` : null,
    () => dataCatalog.summary(projectId),
    null,
  );
  const assignInboxItem = async (group, item, key) => {
    if (inboxBusyKey) return;
    setInboxBusyKey(key);
    try {
      await issues.create({
        project_id: item.project_id ?? projectId,
        title: String(item.label || item.code || item.id || ''),
        body: `${group?.title || item.group_title || ''} — ${item.code || ''} · ${item.days_late ?? ''}`,
        category: 'PROGRESS',
        severity: item.priority === 'HIGH' ? 'HIGH' : 'MEDIUM',
        source_resource: item.kind || group?.key || item.group_key || null,
        source_id: item.resource_id ?? null,
      });
      setInboxAssigned((prev) => new Set(prev).add(key));
      toast.success(t('cmd.inbox_assigned'));
    } catch (e) {
      toast.error(`${t('cmd.inbox_title')}: ${e.message}`);
    } finally {
      setInboxBusyKey(null);
    }
  };
  const [showPillarPanel, setShowPillarPanel] = useKeyedState(projectId, false);

  const handleTabKeyDown = (e) => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    const idx = viewTabs.findIndex((vt) => vt.id === activeTab);
    const nextIdx = e.key === 'Home' ? 0
      : e.key === 'End' ? viewTabs.length - 1
        : (idx + (e.key === 'ArrowRight' ? 1 : -1) + viewTabs.length) % viewTabs.length;
    e.preventDefault();
    setActiveTab(viewTabs[nextIdx].id);
  };

  if (!privileged) {
    return (
      <PageShell className="command-center" title={t('nav.command')} description={t('cmd.description')}>
        <DataState kind="forbidden" reason={t('cmd.forbidden_reason')} />
      </PageShell>
    );
  }

  const rows = portfolioRes.data?.rows || [];
  const closed = portfolioRes.data?.closed ?? null;
  const updatedAt = portfolioRes.data?.updatedAt ?? null;
  const redCount = rows.filter((row) => healthOf(row) === 'red').length;
  const yellowCount = rows.filter((row) => healthOf(row) === 'yellow').length;
  const overdueValues = rows.map((row) => row?.health?.metrics?.overdue_items ?? null);
  const overdueKnown = overdueValues.filter((value) => value != null);
  const overdueTotal = overdueKnown.reduce((sum, value) => sum + (Number(value) || 0), 0);
  const overdueProjects = rows.filter((row) => Number(row?.health?.metrics?.overdue_items) > 0).length;

  const cards = [
    {
      key: null, tone: 'neutral', label: t('cmd.projects_total'), value: rows.length,
      sub: t('cmd.active_only'), filterKey: null,
    },
    {
      key: 'red', tone: 'red', label: t('cmd.projects_red'), value: redCount,
      sub: t('cmd.of_total', { total: formatApiNumber(rows.length) }), filterKey: 'red',
    },
    {
      key: 'yellow', tone: 'yellow', label: t('cmd.projects_yellow'), value: yellowCount,
      sub: t('cmd.of_total', { total: formatApiNumber(rows.length) }), filterKey: 'yellow',
    },
    {
      key: 'overdue', tone: 'red', label: t('cmd.overdue_work'),
      value: overdueKnown.length ? overdueTotal : t('g.no_data'),
      sub: overdueKnown.length
        ? t('cmd.overdue_projects', { count: formatApiNumber(overdueProjects) })
        : t('cmd.overdue_unavailable'),
      filterKey: 'overdue',
    },
    {
      key: 'closed', tone: 'neutral', label: t('cmd.projects_closed'),
      value: closed != null ? closed : t('g.no_data'),
      sub: t('cmd.closed_sub'), filterKey: 'closed',
    },
  ];
  const activeCard = cards.find((card) => card.filterKey === filter) || null;

  const filteredRows = rows.filter((row) => {
    if (filter === 'red') return healthOf(row) === 'red';
    if (filter === 'yellow') return healthOf(row) === 'yellow';
    if (filter === 'overdue') return Number(row?.health?.metrics?.overdue_items) > 0;
    if (filter === 'closed') return false;
    return true;
  });
  const selectedRow = projectId ? rows.find((row) => Number(row?.project?.id) === Number(projectId)) || null : null;
  const scheduleItems = zonesRes.data?.items || [];
  const zoneRows = groupByZone(scheduleItems);
  const todayStr = businessToday();
  const zoneFilteredItems = selectedZoneId ? scheduleItems.filter((i) => String(i.zoneKey) === String(selectedZoneId)) : scheduleItems;
  const visibleItems = zoneFilteredItems.filter((i) => itemMatchesWindow(i, timeWindow));
  const zoneMapData = (zonesRes.data?.zones || []).map((z) => {
    const stat = zoneRows.find((r) => r.key === String(z.id) || r.key === String(z.code));
    return {
      id: z.id, code: z.code, name: z.name_vi || z.name_en || z.code,
      polygon: Array.isArray(z.polygon) ? z.polygon : null,
      progressPct: stat && stat.total > 0 ? stat.done / stat.total : null,
      overdue: stat?.overdue || 0,
      hasData: Boolean(stat && stat.total > 0),
    };
  });
  const overdueIds = visibleItems.filter((i) => isItemOverdue(i, todayStr)).map((i) => i.id);
  const focusActivityId = (selectedActivityId && visibleItems.some((i) => Number(i.id) === Number(selectedActivityId))
    ? selectedActivityId
    : null) || overdueIds[0] || visibleItems[0]?.id || null;
  const hasExplicitLinks = (zonesRes.data?.links || []).length > 0;
  const graphEdges = hasExplicitLinks
    ? zonesRes.data.links.map((l) => ({ from: l.predecessor_id, to: l.successor_id, type: l.link_type }))
    : buildFallbackSequentialLinks(visibleItems).map((l) => ({ from: l.predecessor_id, to: l.successor_id, type: `${l.link_type}*` }));

  // --- AI staged proposal (CTL-02): chỉ simulate + giữ thẻ ở state cục bộ.
  // Simulate endpoint tự lưu một DRAFT kịch bản phía server (route cũ của
  // PillarControlPanel), nhưng panel này không bao giờ gọi apply/rollback.
  const aiResult = aiCard?.result || null;
  const aiCost = aiResult?.after?.estimated_cost_vnd ?? aiResult?.after?.cost_estimate
    ?? aiResult?.after?.estimated_cost ?? aiResult?.deltas?.estimated_cost_vnd ?? null;
  const aiDaysSaved = aiResult?.deltas?.cut_days
    ?? (aiResult?.before?.remaining_days != null && aiResult?.after?.remaining_days != null
      ? aiResult.before.remaining_days - aiResult.after.remaining_days
      : null);
  const aiCriticalIds = (() => {
    const cpm = aiResult?.after?.cpm;
    const fromCpm = Array.isArray(cpm?.critical_item_ids) ? cpm.critical_item_ids : [];
    const fromPerItem = Array.isArray(cpm?.per_item)
      ? cpm.per_item.map((p) => (p && typeof p === 'object' ? p.id : p)).filter((id) => id != null)
      : [];
    return [...new Set([...fromCpm, ...fromPerItem].map(Number).filter((id) => Number.isFinite(id)))];
  })();
  const aiEvidence = aiCriticalIds
    .map((id) => scheduleItems.find((item) => Number(item.id) === id))
    .filter(Boolean)
    .slice(0, 6)
    .map((item) => {
      const endDay = String(item.end || '').slice(0, 10);
      const lateDays = /^\d{4}-\d{2}-\d{2}$/.test(endDay) && !isItemDone(item)
        ? Math.round((new Date(`${todayStr}T00:00:00Z`) - new Date(`${endDay}T00:00:00Z`)) / 86400000)
        : 0;
      return { item, lateDays: lateDays > 0 ? lateDays : 0 };
    });

  const proposeAi = async () => {
    if (!projectId || aiBusy) return;
    setAiBusy(true);
    setAiError(null);
    setShowPillarPanel(false);
    try {
      const row = await request(`/projects/${projectId}/pillar-scenarios/simulate`, {
        method: 'POST',
        body: { type: 'CTL-02', params: { cut_days: 7 } },
      });
      let result = row?.result;
      if (result && typeof result !== 'object') {
        try { result = JSON.parse(result); } catch { result = {}; }
      }
      setAiCard({ scenarioId: row?.id ?? null, result: result && typeof result === 'object' ? result : {} });
    } catch (e) {
      // 422 INSUFFICIENT_DATA: errorBody mang message của server trong
      // e.message — DataState hiển thị nguyên văn cho 422.
      setAiError(e);
    } finally {
      setAiBusy(false);
    }
  };
  const dismissAi = () => {
    setAiCard(null);
    setShowPillarPanel(false);
  };
  const focusEvidence = (item) => {
    setActiveTab('schedule');
    setSelectedZoneId(null);
    setTimeWindow({ start: null, end: null });
    setSelectedActivityId(item.id);
    setDrawerTarget({ type: 'activity', id: item.id });
  };

  const visualDatasets = [
    {
      id: 'submittals', label: t('cmd.visual_ds_submittals'),
      rows: visualRes.data?.submittals || [],
      groupOf: (r) => String(r?.status || ''),
    },
    {
      id: 'material-requests', label: t('cmd.visual_ds_material_requests'),
      rows: visualRes.data?.materialRequests || [],
      groupOf: (r) => String(r?.status || ''),
    },
    {
      id: 'schedule', label: t('cmd.visual_ds_schedule'),
      rows: scheduleItems,
      groupOf: (r) => String(r?.status || ''),
    },
  ];

  const toggleSchedule = async () => {
    try {
      if (scheduleRes.data?.id) {
        await request(`/projects/${projectId}/report-schedules`, { method: 'DELETE' });
        toast.success(t('cmd.snapshot_cancelled'));
      } else {
        await request(`/projects/${projectId}/report-schedules`, { method: 'POST', body: { weekday: 1, hour: 8 } });
        toast.success(t('cmd.snapshot_scheduled'));
      }
      scheduleRes.reload();
    } catch (e) {
      toast.error(`${t('cmd.snapshot_schedule')}: ${e.message}`);
    }
  };
  const refresh = () => {
    portfolioRes.reload();
    portfolioInboxRes.reload();
    catalogRes.reload();
    curvesRes.reload();
    zonesRes.reload();
    visualRes.reload();
    inboxRes.reload();
  };
  const toggleCard = (filterKey) => setFilter((prev) => {
    const next = prev === filterKey ? null : filterKey;
    if (next === 'closed') setActiveTab('actions');
    return next;
  });

  const viewTabs = [
    { id: 'overview', label: t('cmd.tab_overview') },
    { id: 'schedule', label: t('cmd.tab_schedule') },
    { id: 'actions', label: t('cmd.tab_actions') },
    { id: 'visuals', label: t('cmd.tab_visuals') },
  ];

  return (
    <PageShell className="command-center" title={t('nav.command')} description={t('cmd.description')}>
      <div className="command-freshness" data-testid="command-freshness">
        <span>{t('cmd.updated_at')}: <strong>{updatedAt ? formatApiDate(updatedAt) : t('cmd.just_loaded')}</strong></span>
        <span aria-hidden="true">{'·'}</span>
        <span>{t('cmd.projects_total')}: <strong>{formatApiNumber(rows.length)}</strong></span>
        <span aria-hidden="true">{'·'}</span>
        <span>{t('cmd.projects_closed')}: <strong>{closed != null ? formatApiNumber(closed) : t('g.no_data')}</strong></span>
        <span className="command-freshness-spacer" />
        {projectId && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={toggleSchedule}
            disabled={scheduleRes.loading}
            data-testid="command-snapshot-toggle"
          >
            {scheduleRes.data?.id ? t('cmd.snapshot_cancel') : t('cmd.snapshot_schedule')}
          </button>
        )}
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={refresh}
          disabled={portfolioRes.loading}
          aria-label={t('cmd.refresh')}
        >
          {portfolioRes.loading && <span className="spinner" aria-hidden="true" />}
          {portfolioRes.loading ? t('cmd.refreshing') : t('cmd.refresh')}
        </button>
      </div>

      <p className="command-orientation-hint" data-testid="command-orientation-hint">{t('cmd.orientation_hint')}</p>

      {portfolioRes.error ? (
        <DataState kind="error" reason={portfolioRes.error.message} requestId={portfolioRes.error.requestId} retry={refresh} />
      ) : portfolioRes.loading && rows.length === 0 ? (
        <DataState kind="loading" />
      ) : (
        <>
          <div className="command-scorecards" role="group" aria-label={t('cmd.scorecards')} data-testid="command-scorecards">
            {cards.map((card) => (
              <button
                key={card.label}
                type="button"
                className="command-card"
                data-tone={card.tone}
                aria-pressed={filter === card.filterKey}
                onClick={() => toggleCard(card.filterKey)}
              >
                <span className="command-card-label">{card.label}</span>
                <span className="command-card-value">{card.value}</span>
                <span className="command-card-sub">{card.sub}</span>
              </button>
            ))}
          </div>

          {filter && (
            <div className="command-filterbar" data-testid="command-filterbar">
              <span>{t('cmd.filtering_by', { label: activeCard?.label || '' })}</span>
              <button type="button" className="btn-text" onClick={() => setFilter(null)}>{t('cmd.clear_filter')}</button>
            </div>
          )}

          <section className="section command-panel" data-testid="command-matrix">
            <div className="section-title">
              <span>{t('cmd.matrix_title')}</span>
              <span className="meta">{`${formatApiNumber(filteredRows.length)} / ${formatApiNumber(rows.length)}`}</span>
            </div>
            {rows.length === 0 ? (
              <DataState kind="empty" reason={t('cmd.no_projects')} />
            ) : filteredRows.length === 0 ? (
              <DataState kind="empty" reason={filter === 'closed' ? `${t('cmd.closed_not_in_matrix')} ${t('cmd.closed_obligations_hint')}` : t('cmd.filter_empty')} />
            ) : (
              <div className="data-table command-matrix-wrap">
                <div className="data-table-body">
                  <table className="command-matrix-table">
                    <thead>
                      <tr>
                        <th scope="col">{t('cmd.col_project')}</th>
                        <th scope="col" className="num">{t('cmd.col_progress')}</th>
                        <th scope="col">{t('cmd.col_health')}</th>
                        <th scope="col" className="num">{t('cmd.col_overdue')}</th>
                        <th scope="col" className="num">{t('cmd.col_ncr_open')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRows.map((row) => {
                        const level = healthOf(row);
                        const earned = row?.v2?.earned_progress_pct ?? row?.health?.metrics?.earned_progress_pct ?? null;
                        const overdue = row?.health?.metrics?.overdue_items ?? null;
                        const ncrOpen = row?.v2?.ncr_open ?? row?.health?.metrics?.ncr_open ?? null;
                        const selected = Number(row?.project?.id) === Number(projectId);
                        const code = row?.project?.code || row?.project?.name || row?.project?.id;
                        return (
                          <tr
                            key={row?.project?.id}
                            className="clickable-row"
                            tabIndex={0}
                            data-selected={selected || undefined}
                            onClick={() => setProjectId(row?.project?.id)}
                            onKeyDown={(e) => {
                              if (e.target !== e.currentTarget && e.target.closest?.('button,a,input,select,textarea')) return;
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                setProjectId(row?.project?.id);
                              }
                            }}
                          >
                            <td>
                              <button
                                type="button"
                                className="command-row-btn"
                                aria-label={t('cmd.project_select_aria', { code: String(code) })}
                                onClick={(event) => { event.stopPropagation(); setProjectId(row?.project?.id); }}
                              >
                                {code}
                              </button>
                              {row?.project?.name && row?.project?.name !== code && (
                                <span className="command-project-name">{` ${row.project.name}`}</span>
                              )}
                            </td>
                            <td className="num">
                              {earned == null
                                ? <span title={t('cmd.earned_unavailable')}>{t('g.no_data')}</span>
                                : `${formatApiNumber(earned, { maximumFractionDigits: 1 })}%`}
                            </td>
                            <td><span className={`badge health-${level.toUpperCase()}`}>{t(`cmd.health_${level}`)}</span></td>
                            <td className="num">
                              {overdue == null
                                ? <span title={t('cmd.overdue_unavailable')}>{t('g.no_data')}</span>
                                : formatApiNumber(overdue)}
                            </td>
                            <td className="num">
                              {ncrOpen == null
                                ? <span title={t('cmd.ncr_unavailable')}>{t('g.no_data')}</span>
                                : formatApiNumber(ncrOpen)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>

          <div
            className="command-view-tabs"
            role="tablist"
            aria-label={t('nav.command')}
            data-testid="command-view-tabs"
            onKeyDown={handleTabKeyDown}
          >
            {viewTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                className="command-view-tab"
                data-testid={`command-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {activeTab === 'overview' && (
            <>
              {projectId && Array.isArray(catalogRes.data?.datasets) && (
                <div className="command-freshness" style={{ flexWrap: 'wrap', gap: '8px 14px' }} data-testid="command-domain-freshness">
                  <span className="meta">{t('cmd.domain_freshness')}:</span>
                  {['submittals', 'schedule', 'material-requests', 'daily-reports', 'payments', 'data-quality'].map((dsId) => {
                    const ds = catalogRes.data.datasets.find((d) => d.id === dsId);
                    const def = DATASET_BY_ID[dsId];
                    if (!ds || !def || !ds.available) return null;
                    const total = Number(ds.total) || 0;
                    const label = t(def.title);
                    const targetHref = `${def.action}?project=${projectId}`;
                    if (dsId === 'data-quality') {
                      return (
                        <a key={dsId} href={targetHref} className={`badge ${total > 0 ? 'workflow-PENDING' : 'workflow-APPROVED'}`} data-testid={`domain-fresh-${dsId}`}>
                          {`${label}: ${total > 0 ? t('cmd.domain_gaps', { n: formatApiNumber(total) }) : t('cmd.domain_ok')}`}
                        </a>
                      );
                    }
                    const missing = total === 0 || !ds.last_record;
                    return (
                      <a key={dsId} href={targetHref} className={`badge ${missing ? 'workflow-OVERDUE' : 'workflow-APPROVED'}`} data-testid={`domain-fresh-${dsId}`}>
                        {missing
                          ? `${label}: ${t('cmd.domain_missing')}`
                          : `${label}: ${formatApiNumber(total)} · ${formatApiDate(ds.last_record)}`}
                      </a>
                    );
                  })}
                </div>
              )}
              <div className="command-two-col">
                <section className="command-panel" data-testid="command-scurve-panel">
                  <div className="section-title">
                    <span>{t('cmd.scurve_title')}</span>
                    {selectedRow && <span className="meta">{selectedRow.project?.code}</span>}
                  </div>
                  {!projectId ? (
                    <DataState kind="empty" reason={t('cmd.select_project')} />
                  ) : curvesRes.error ? (
                    <DataState kind="error" reason={curvesRes.error.message} requestId={curvesRes.error.requestId} retry={curvesRes.reload} />
                  ) : curvesRes.loading && !curvesRes.data ? (
                    <DataState kind="loading" />
                  ) : (
                    <CommandSCurve curves={curvesRes.data} />
                  )}
                </section>

                <section className="command-panel" data-testid="command-lookahead-panel">
                  <div className="section-title">
                    <span>{t('cmd.lookahead_title')}</span>
                    {selectedRow && <span className="meta">{selectedRow.project?.code}</span>}
                  </div>
                  {!projectId ? (
                    <DataState kind="empty" reason={t('cmd.select_project')} />
                  ) : zonesRes.error ? (
                    <DataState kind="error" reason={zonesRes.error.message} requestId={zonesRes.error.requestId} retry={zonesRes.reload} />
                  ) : zonesRes.loading && scheduleItems.length === 0 ? (
                    <DataState kind="loading" />
                  ) : (
                    (() => {
                      const [hy, hm, hd] = todayStr.split('-').map(Number);
                      const horizonDate = new Date(hy, hm - 1, hd + 42);
                      const horizonEnd = `${horizonDate.getFullYear()}-${String(horizonDate.getMonth() + 1).padStart(2, '0')}-${String(horizonDate.getDate()).padStart(2, '0')}`;
                      const rows = visibleItems
                        .filter((i) => i.start && String(i.start).slice(0, 10) <= horizonEnd && String(i.end || i.start).slice(0, 10) >= todayStr)
                        .sort((a, b) => String(a.start).localeCompare(String(b.start)))
                        .slice(0, 12);
                      if (!rows.length) return <DataState kind="empty" reason={t('cmd.lookahead_empty')} />;
                      return (
                        <div className="data-table command-matrix-wrap">
                          <div className="data-table-body">
                            <table className="command-zone-table">
                              <tbody>
                                {rows.map((i) => {
                                  const overdue = isItemOverdue(i, todayStr);
                                  return (
                                    <tr
                                      key={i.id}
                                      className="clickable-row"
                                      tabIndex={0}
                                      onClick={() => openActivity(i.id)}
                                      onKeyDown={(e) => {
                                        if (e.target !== e.currentTarget && e.target.closest?.('button,a,input,select,textarea')) return;
                                        if (e.key === 'Enter' || e.key === ' ') {
                                          e.preventDefault();
                                          openActivity(i.id);
                                        }
                                      }}
                                    >
                                      <td>
                                        <div>{i.name}</div>
                                        <div className="meta">{formatApiDay(i.start)} → {formatApiDay(i.end)}</div>
                                      </td>
                                      <td className="num" style={overdue ? { color: 'var(--c-behind)', fontWeight: 600 } : undefined}>
                                        {overdue ? t('cmd.lookahead_late') : (i.progress != null ? `${Math.round(Number(i.progress) * 100)}%` : '')}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      );
                    })()
                  )}
                </section>
              </div>
            </>
          )}

          {activeTab === 'schedule' && (
          <section className="command-panel" data-testid="command-schedule-panel">
            <div className="section-title">
              <span>{t('cmd.schedule_title')}</span>
              {selectedRow && <span className="meta">{selectedRow.project?.code}</span>}
            </div>
            {zonesRes.error ? (
              <DataState kind="error" reason={zonesRes.error.message} requestId={zonesRes.error.requestId} retry={zonesRes.reload} />
            ) : zonesRes.loading && scheduleItems.length === 0 ? (
              <DataState kind="loading" />
            ) : scheduleItems.length === 0 ? (
              <DataState kind="empty" reason={t('cmd.zone_empty')} />
            ) : (
              <div className="command-schedule-stack">
                {zonesRes.data?.truncated && <p className="meta" data-testid="command-truncated-note">{t('cmd.truncated_note')}</p>}
                {(selectedZoneId || timeWindow.start || timeWindow.end) && (
                  <div className="command-filterbar" data-testid="command-surface-filters">
                    {selectedZoneId && (
                      <button type="button" className="btn-text" data-testid="command-clear-zone" onClick={() => setSelectedZoneId(null)}>
                        {t('cmd.clear_zone_filter')}
                      </button>
                    )}
                    {(timeWindow.start || timeWindow.end) && (
                      <button type="button" className="btn-text" data-testid="command-clear-window" onClick={() => setTimeWindow({ start: null, end: null })}>
                        {t('cmd.clear_window_filter')}
                      </button>
                    )}
                  </div>
                )}
                <ZoneMap zones={zoneMapData} selectedId={selectedZoneId} onSelect={toggleZone} />
                <ScheduleGantt
                  items={zoneFilteredItems.map((i) => ({
                    id: i.id, name: i.name, start: i.start, end: i.end,
                    progress: i.progress, status: i.status, critical: isItemOverdue(i, todayStr), zoneId: i.zoneId,
                  }))}
                  today={todayStr}
                  selectedId={selectedActivityId}
                  windowStart={timeWindow.start}
                  windowEnd={timeWindow.end}
                  onWindowChange={(start, end) => setTimeWindow({ start, end })}
                  onSelect={openActivity}
                />
                <div>
                  <div className="section-title">
                    <span>{t('cmd.why_delayed')}</span>
                    {!hasExplicitLinks && graphEdges.length > 0 && (
                      <span className="badge workflow-PENDING" data-testid="command-inferred-links-badge">
                        {t('cmd.inferred_links_badge')}
                      </span>
                    )}
                  </div>
                  <div className="command-graph-wrap">
                  <DependencyGraph
                    nodes={visibleItems.map((i) => ({ id: i.id, label: i.name, status: i.status, overdue: isItemOverdue(i, todayStr) ? 1 : 0 }))}
                    edges={graphEdges}
                    criticalIds={overdueIds}
                    focusId={focusActivityId}
                    depth={3}
                    selectedId={selectedActivityId}
                    onSelect={openActivity}
                  />
                  </div>
                </div>
              </div>
            )}
          </section>
          )}

          {activeTab === 'actions' && (
            <>

          <section className="command-panel" data-testid="command-inbox-panel">
            <div className="section-title">
              <span>{t('cmd.inbox_title')}</span>
              <span style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                {(() => {
                  const effectiveScope = inboxScope === 'auto'
                    ? (filter === 'closed' || !projectId ? 'portfolio' : 'project')
                    : inboxScope;
                  return (
                    <>
                      <button
                        type="button"
                        className={`btn btn-sm ${effectiveScope === 'portfolio' ? '' : 'btn-secondary'}`}
                        data-testid="command-inbox-scope-portfolio"
                        onClick={() => setInboxScope('portfolio')}
                      >
                        {t('cmd.inbox_scope_portfolio')}
                      </button>
                      {projectId && (
                        <button
                          type="button"
                          className={`btn btn-sm ${effectiveScope === 'project' ? '' : 'btn-secondary'}`}
                          data-testid="command-inbox-scope-project"
                          onClick={() => setInboxScope('project')}
                        >
                          {selectedRow?.project?.code || t('cmd.inbox_scope_project')}
                        </button>
                      )}
                    </>
                  );
                })()}
              </span>
            </div>
            {(() => {
              const effectiveScope = inboxScope === 'auto'
                ? (filter === 'closed' || !projectId ? 'portfolio' : 'project')
                : inboxScope;
              if (effectiveScope === 'portfolio') {
                if (portfolioInboxRes.error) {
                  return <DataState kind="error" reason={portfolioInboxRes.error.message} requestId={portfolioInboxRes.error.requestId} retry={portfolioInboxRes.reload} />;
                }
                if (portfolioInboxRes.loading && !portfolioInboxRes.data) {
                  return <DataState kind="loading" />;
                }
                const allItems = portfolioInboxRes.data?.items || [];
                const scoped = filter === 'closed' ? allItems.filter((item) => item.project_status === 'CLOSED') : allItems;
                const visible = scoped
                  .filter((item) => !inboxDismissed.has(`p:${item.project_id}:${item.group_key}:${item.id}:${item.resource_id ?? ''}`))
                  .slice(0, 12);
                if (!visible.length) return <DataState kind="empty" reason={t('cmd.inbox_portfolio_empty')} />;
                return (
                  <div className="data-table command-matrix-wrap">
                    <div className="data-table-body">
                      <table className="command-zone-table" data-testid="command-inbox-portfolio-table">
                        <tbody>
                          {visible.map((item) => {
                            const key = `p:${item.project_id}:${item.group_key}:${item.id}:${item.resource_id ?? ''}`;
                            const assigned = inboxAssigned.has(key);
                            return (
                              <tr key={key}>
                                <td>
                                  <div>
                                    <strong>{item.project_code}</strong>{' '}
                                    {item.project_status === 'CLOSED' && <span className="badge workflow-VOID" data-testid="inbox-project-closed">{t('cmd.status_closed')}</span>}{' '}
                                    {item.lifecycle_state === 'SUSPENDED' && <span className="badge workflow-PENDING" data-testid="inbox-project-suspended">{t('cmd.status_suspended')}</span>}{' '}
                                    <span>{item.label || item.code}</span>
                                  </div>
                                  <div className="meta">{item.group_title}{item.days_late != null ? ` · ${formatApiDuration(item.days_late, 'days')}` : ''}</div>
                                </td>
                                <td className="num">
                                  {assigned ? (
                                    <span className="meta">{t('cmd.inbox_assigned')}</span>
                                  ) : (
                                    <>
                                      <button type="button" className="btn btn-secondary btn-sm" disabled={inboxBusyKey === key} onClick={() => assignInboxItem(null, item, key)}>{t('cmd.inbox_assign')}</button>{' '}
                                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setInboxDismissed((prev) => new Set(prev).add(key))}>{t('cmd.inbox_dismiss')}</button>
                                    </>
                                  )}
                                </td>
                                <td className="num">
                                  {item.href ? <a className="btn btn-secondary btn-sm" href={item.href}>{t('cmd.inbox_open')}</a> : null}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              }
              if (!projectId) return <DataState kind="empty" reason={t('cmd.select_project')} />;
              if (inboxRes.error) {
                return <DataState kind="error" reason={inboxRes.error.message} requestId={inboxRes.error.requestId} retry={inboxRes.reload} />;
              }
              if (inboxRes.loading && !inboxRes.data) {
                return <DataState kind="loading" />;
              }
              const flat = (inboxRes.data?.groups || []).flatMap((g) => (g.items || []).map((item) => ({ group: g, item })));
              const visible = flat.filter(({ item, group }) => !inboxDismissed.has(`${group.key}:${item.id}:${item.resource_id ?? ''}`)).slice(0, 8);
              if (!visible.length) return <DataState kind="empty" reason={t('cmd.inbox_empty')} />;
              return (
                <div className="data-table command-matrix-wrap">
                  <div className="data-table-body">
                    <table className="command-zone-table">
                      <tbody>
                        {visible.map(({ group, item }) => {
                          const key = `${group.key}:${item.id}:${item.resource_id ?? ''}`;
                          const assigned = inboxAssigned.has(key);
                          return (
                            <tr key={key}>
                              <td>
                                <div>{item.label || item.code}</div>
                                <div className="meta">{group.title}{item.days_late != null ? ` · ${formatApiDuration(item.days_late, 'days')}` : ''}</div>
                              </td>
                              <td className="num">
                                {assigned ? (
                                  <span className="meta">{t('cmd.inbox_assigned')}</span>
                                ) : (
                                  <>
                                    <button type="button" className="btn btn-secondary btn-sm" disabled={inboxBusyKey === key} onClick={() => assignInboxItem(group, item, key)}>{t('cmd.inbox_assign')}</button>{' '}
                                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setInboxDismissed((prev) => new Set(prev).add(key))}>{t('cmd.inbox_dismiss')}</button>
                                  </>
                                )}
                              </td>
                              <td className="num">
                                {item.href ? <a className="btn btn-secondary btn-sm" href={item.href}>{t('cmd.inbox_open')}</a> : null}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })()}
          </section>

          <section className="command-panel" data-testid="command-ai-panel">
            <div className="section-title">
              <span>{t('cmd.ai_panel_title')}</span>
              {selectedRow && <span className="meta">{selectedRow.project?.code}</span>}
            </div>
            {!projectId ? (
              <DataState kind="empty" reason={t('cmd.select_project')} />
            ) : (
              <>
                <div className="command-ai-row">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={proposeAi}
                    disabled={aiBusy}
                    data-testid="command-ai-propose"
                  >
                    {aiBusy && <span className="spinner" aria-hidden="true" />}
                    {t('cmd.ai_propose')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    aria-expanded={showPillarPanel}
                    data-testid="command-open-scenarios"
                    onClick={() => setShowPillarPanel((v) => !v)}
                  >
                    {t('cmd.open_scenarios')}
                  </button>
                </div>
                {aiError && (
                  <div style={{ marginTop: 'var(--space-3)' }}>
                    <DataState kind="error" error={aiError} requestId={aiError.requestId} retry={proposeAi} />
                  </div>
                )}
                {aiCard && aiResult && (
                  <div className="command-ai-card" data-testid="command-ai-card">
                    <div className="command-ai-card-head">
                      <strong>{t('cmd.ai_card_title')}</strong>
                      <span className="badge workflow-PENDING" data-testid="command-ai-sim-badge">{t('cmd.simulation_badge')}</span>
                      <span className="command-ai-lines" style={{ marginTop: 0 }}>
                        <span>
                          {`${t('cmd.ai_risk_label')}: `}
                          <span className={`badge ${aiResult.risk === 'HIGH' ? 'workflow-OVERDUE' : aiResult.risk === 'MED' ? 'workflow-PENDING' : 'workflow-APPROVED'}`}>
                            {aiResult.risk || t('g.no_data')}
                          </span>
                        </span>
                      </span>
                      <button
                        type="button"
                        className="command-ai-dismiss"
                        aria-label={t('cmd.ai_dismiss_aria')}
                        onClick={dismissAi}
                      >
                        {'×'}
                      </button>
                    </div>
                    <div className="command-ai-lines">
                      <span>
                        {t('cmd.ai_completion', {
                          before: aiResult.before?.completion ? formatApiDay(aiResult.before.completion) : t('g.no_data'),
                          after: aiResult.after?.completion ? formatApiDay(aiResult.after.completion) : t('g.no_data'),
                        })}
                      </span>
                      {aiDaysSaved != null && Number.isFinite(Number(aiDaysSaved)) && (
                        <span>{t('cmd.ai_days_saved', { days: formatApiNumber(Number(aiDaysSaved)) })}</span>
                      )}
                      {aiCost != null && (
                        <span>{t('cmd.ai_cost', { cost: formatApiCurrency(aiCost) })}</span>
                      )}
                    </div>
                    {(aiResult.notes_vi || []).length > 0 && (
                      <ul className="command-ai-notes">
                        {(aiResult.notes_vi || []).slice(0, 2).map((note, i) => (
                          <li key={i}>{note}</li>
                        ))}
                      </ul>
                    )}
                    {aiEvidence.length > 0 && (
                      <div className="command-ai-chips">
                        <span className="command-ai-chips-label">{t('cmd.ai_evidence')}</span>
                        {aiEvidence.map(({ item, lateDays }) => (
                          <button
                            key={item.id}
                            type="button"
                            className={`command-ai-chip${lateDays > 0 ? ' command-ai-chip-late' : ''}`}
                            onClick={() => focusEvidence(item)}
                          >
                            {lateDays > 0
                              ? `${item.name} · ${t('cmd.ai_overdue_days', { days: formatApiNumber(lateDays) })}`
                              : item.name}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="command-ai-actions">
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-expanded={showPillarPanel}
                        onClick={() => setShowPillarPanel((v) => !v)}
                      >
                        {t('cmd.ai_open')}
                      </button>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={dismissAi}>
                        {t('g.cancel')}
                      </button>
                    </div>
                  </div>
                )}
                {showPillarPanel && (
                  <PillarControlPanel
                    projectId={projectId}
                    projectCode={selectedRow?.project?.code}
                    onApplied={refresh}
                  />
                )}
              </>
            )}
          </section>
            </>
          )}

          {activeTab === 'visuals' && (
          <section className="command-panel" data-testid="command-visual-panel">
            <div className="section-title">
              <span>{t('cmd.visual_title')}</span>
              {selectedRow && <span className="meta">{selectedRow.project?.code}</span>}
            </div>
            {!projectId ? (
              <DataState kind="empty" reason={t('cmd.select_project')} />
            ) : visualRes.error ? (
              <DataState kind="error" reason={visualRes.error.message} requestId={visualRes.error.requestId} retry={visualRes.reload} />
            ) : visualRes.loading && !visualRes.data?.submittals?.length && !visualRes.data?.materialRequests?.length && scheduleItems.length === 0 ? (
              <DataState kind="loading" />
            ) : (
              <VisualBuilder datasets={visualDatasets} emptyText={t('cmd.visual_empty')} />
            )}
          </section>
          )}
        </>
      )}
      <ObjectDrawer
        entityType={drawerTarget?.type || 'activity'}
        entityId={drawerTarget?.id ?? null}
        open={drawerTarget != null}
        onClose={() => setDrawerTarget(null)}
        onNavigate={(type, id) => setDrawerTarget({ type, id })}
        onOpenFile={openSourceFile}
        showLineage
      />
    </PageShell>
  );
}
