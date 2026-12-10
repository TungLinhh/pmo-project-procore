// ScheduleGantt — biểu đồ Gantt thuần trình bày (không fetch, không i18n).
// items/baselineItems: ngày 'YYYY-MM-DD' hoặc Date (định dạng theo thành
// phần ngày ĐỊA PHƯƠNG rồi mới neo UTC để cộng ngày không lệch múi giờ).
import { useEffect, useState } from 'react';
import { t, useLang } from '../i18n/index.js';

const DAY_MS = 86400000;
const LABEL_W = 180;
const ROW_H = 32;

const pad2 = (n) => String(n).padStart(2, '0');

function parseDay(value) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const y = value.getFullYear();
    const m = value.getMonth();
    const d = value.getDate();
    return { ms: Date.UTC(y, m, d), label: `${y}-${pad2(m + 1)}-${pad2(d)}` };
  }
  if (typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  const chk = new Date(ms);
  if (chk.getUTCFullYear() !== y || chk.getUTCMonth() !== mo - 1 || chk.getUTCDate() !== d) return null;
  return { ms, label: value.slice(0, 10) };
}

function msToLabel(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

const sameId = (a, b) => a != null && b != null && String(a) === String(b);
const clamp01 = (v) => (v == null || Number.isNaN(Number(v)) ? null : Math.min(1, Math.max(0, Number(v))));

export default function ScheduleGantt({ items, baselineItems = null, today, selectedId = null, onSelect = null, height = null, windowStart = undefined, windowEnd = undefined, onWindowChange = null, showControls = true }) {
  useLang();
  const list = Array.isArray(items) ? items : [];
  const rows = list
    .map((it) => ({ it, start: parseDay(it?.start), end: parseDay(it?.end) }))
    .filter((r) => r.start && r.end);

  const baseById = new Map();
  if (Array.isArray(baselineItems)) {
    for (const b of baselineItems) {
      const s = parseDay(b?.start);
      const e = parseDay(b?.end);
      if (s && e && b?.id != null) baseById.set(String(b.id), { start: s, end: e });
    }
  }

  let dataMin = Infinity;
  let dataMax = -Infinity;
  const grow = (ms) => { if (ms < dataMin) dataMin = ms; if (ms > dataMax) dataMax = ms; };
  for (const r of rows) { grow(r.start.ms); grow(r.end.ms); }
  for (const b of baseById.values()) { grow(b.start.ms); grow(b.end.ms); }

  const parsedWindowStart = parseDay(windowStart);
  const parsedWindowEnd = parseDay(windowEnd);
  const [localWindowStartMs, setLocalWindowStartMs] = useState(null);
  const [localWindowEndMs, setLocalWindowEndMs] = useState(null);
  const [cursorMs, setCursorMs] = useState(null);
  const [playing, setPlaying] = useState(false);

  // Controlled when the prop is not undefined; otherwise local fallback state.
  let winStartMs = windowStart !== undefined ? (parsedWindowStart ? parsedWindowStart.ms : null) : localWindowStartMs;
  let winEndMs = windowEnd !== undefined ? (parsedWindowEnd ? parsedWindowEnd.ms : null) : localWindowEndMs;
  if (winStartMs != null && winEndMs != null && winStartMs > winEndMs) winEndMs = winStartMs;

  const [prevWindow, setPrevWindow] = useState({ start: winStartMs, end: winEndMs });
  // Pause playback when the selected window changes (adjust state during render).
  if (prevWindow.start !== winStartMs || prevWindow.end !== winEndMs) {
    setPrevWindow({ start: winStartMs, end: winEndMs });
    if (playing) setPlaying(false);
  }

  // Axis domain expands to include the selected window (scrubbing zooms in).
  const domainMin = winStartMs != null && Number.isFinite(dataMin) ? Math.min(dataMin, winStartMs) : dataMin;
  let domainMax = winEndMs != null && Number.isFinite(dataMax) ? Math.max(dataMax, winEndMs) : dataMax;
  if (Number.isFinite(domainMin) && Number.isFinite(domainMax) && domainMax < domainMin) domainMax = domainMin;

  const playStartMs = winStartMs ?? domainMin;
  let playEndMs = winEndMs ?? domainMax;
  if (Number.isFinite(playStartMs) && Number.isFinite(playEndMs) && playEndMs < playStartMs) playEndMs = playStartMs;

  // Playback: every 900ms advance the cursor 7 days, looping to the start.
  // Cleanup clears the interval, so playback pauses on unmount too.
  useEffect(() => {
    if (!playing) return undefined;
    const id = setInterval(() => {
      setCursorMs((prev) => {
        const cur = prev ?? playStartMs;
        const next = cur + 7 * DAY_MS;
        return next > playEndMs ? playStartMs : next;
      });
    }, 900);
    return () => clearInterval(id);
  }, [playing, playStartMs, playEndMs]);

  if (!rows.length || !Number.isFinite(dataMin)) return null;

  const min = domainMin;
  const max = domainMax;

  // Effective dimming window: playback uses [cursor, cursor+30d] intersected
  // with the selected window; otherwise the selected window itself (if any).
  let filterStartMs = winStartMs;
  let filterEndMs = winEndMs;
  if (playing && cursorMs != null) {
    filterStartMs = cursorMs;
    filterEndMs = cursorMs + 30 * DAY_MS;
    if (winStartMs != null) filterStartMs = Math.max(filterStartMs, winStartMs);
    if (winEndMs != null) filterEndMs = Math.min(filterEndMs, winEndMs);
  }
  const isDimmed = (start, end) => {
    if (filterStartMs == null && filterEndMs == null) return false;
    const a = Math.min(start.ms, end.ms);
    const b = Math.max(start.ms, end.ms);
    if (filterStartMs != null && b < filterStartMs) return true;
    if (filterEndMs != null && a > filterEndMs) return true;
    return false;
  };
  const spanDays = Math.max(1, Math.round((max - min) / DAY_MS) + 1);
  const plotW = Math.max(560, spanDays * 8);
  const xPct = (ms) => `${((ms - min) / DAY_MS / spanDays) * 100}%`;
  const barStyle = (s, e) => {
    const a = Math.min(s.ms, e.ms);
    const b = Math.max(s.ms, e.ms);
    return {
      left: `${((a - min) / DAY_MS / spanDays) * 100}%`,
      width: `${Math.max(0.6, ((b - a) / DAY_MS + 1) / spanDays * 100)}%`,
    };
  };

  const months = [];
  {
    const d0 = new Date(min);
    let cur = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), 1);
    let guard = 0;
    while (cur <= max && guard < 600) {
      if (cur >= min) {
        const d = new Date(cur);
        months.push({ ms: cur, label: `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}` });
      }
      const d = new Date(cur);
      cur = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
      guard += 1;
    }
  }

  const todayDay = parseDay(today);
  const todayInRange = todayDay && todayDay.ms >= min && todayDay.ms <= max + DAY_MS;

  const pick = (id) => { if (onSelect) onSelect(id); };
  const onRowKey = (e, id) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(id); }
  };
  const hatch = 'repeating-linear-gradient(45deg, var(--c-border-strong) 0 4px, transparent 4px 8px)';

  const handleWindowChange = (which, value) => {
    const parsed = value ? parseDay(value) : null;
    const newMs = parsed ? parsed.ms : null;
    let s = which === 'start' ? newMs : winStartMs;
    let e = which === 'end' ? newMs : winEndMs;
    // Swap guard: clamp the other end to the changed side before firing.
    if (s != null && e != null && s > e) {
      if (which === 'start') e = s;
      else s = e;
    }
    if (windowStart === undefined) setLocalWindowStartMs(s);
    if (windowEnd === undefined) setLocalWindowEndMs(e);
    setPlaying(false);
    if (onWindowChange) onWindowChange(s != null ? msToLabel(s) : null, e != null ? msToLabel(e) : null);
  };

  const togglePlayback = () => {
    if (playing) { setPlaying(false); return; }
    setCursorMs((prev) => (prev != null && prev >= playStartMs && prev <= playEndMs ? prev : playStartMs));
    setPlaying(true);
  };

  const startInputValue = windowStart !== undefined
    ? (parsedWindowStart ? parsedWindowStart.label : '')
    : (localWindowStartMs != null ? msToLabel(localWindowStartMs) : '');
  const endInputValue = windowEnd !== undefined
    ? (parsedWindowEnd ? parsedWindowEnd.label : '')
    : (localWindowEndMs != null ? msToLabel(localWindowEndMs) : '');

  const controlInputStyle = {
    background: 'var(--c-surface)', color: 'var(--c-text)',
    border: '1px solid var(--c-border-strong)', borderRadius: 4,
    padding: '2px 6px', fontSize: 12,
  };
  const controlButtonStyle = { ...controlInputStyle, minWidth: 34, cursor: 'pointer', background: 'var(--c-surface-2)' };

  return (
    <>
      {showControls && list.length > 0 && (
        <div
          data-testid="schedule-gantt-controls"
          style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6, padding: '6px 8px', border: '1px solid var(--c-border)', borderRadius: 6, background: 'var(--c-surface)' }}
        >
          <input
            data-testid="schedule-gantt-window-start"
            type="date"
            aria-label={t('cmd.gantt_start')}
            value={startInputValue}
            onChange={(evt) => handleWindowChange('start', evt.target.value)}
            style={controlInputStyle}
          />
          <input
            data-testid="schedule-gantt-window-end"
            type="date"
            aria-label={t('cmd.gantt_end')}
            value={endInputValue}
            onChange={(evt) => handleWindowChange('end', evt.target.value)}
            style={controlInputStyle}
          />
          <button
            type="button"
            data-testid="schedule-gantt-play-toggle"
            aria-label={playing ? t('cmd.gantt_pause') : t('cmd.gantt_play')}
            title={playing ? t('cmd.gantt_pause') : t('cmd.gantt_play')}
            aria-pressed={playing}
            onClick={togglePlayback}
            style={controlButtonStyle}
          >{playing ? '⏸' : '▶'}</button>
        </div>
      )}
    <div
      data-testid="schedule-gantt"
      style={{ overflowX: 'auto', overflowY: height ? 'auto' : undefined, maxHeight: height || undefined, border: '1px solid var(--c-border)', borderRadius: 6, background: 'var(--c-surface)' }}
    >
      <div style={{ minWidth: LABEL_W + plotW, position: 'relative' }}>
        <div style={{ display: 'flex', height: 22, borderBottom: '1px solid var(--c-border)', background: 'var(--c-surface-2)' }}>
          <div style={{ width: LABEL_W, flex: 'none' }} />
          <div style={{ position: 'relative', flex: 1 }}>
            {months.map((mo) => (
              <span
                key={mo.ms}
                style={{ position: 'absolute', left: xPct(mo.ms), top: 4, fontSize: 10.5, color: 'var(--c-text-3)', whiteSpace: 'nowrap', transform: 'translateX(2px)' }}
              >{mo.label}</span>
            ))}
          </div>
        </div>

        <div style={{ position: 'relative' }}>
          {months.map((mo) => (
            <div
              key={`g-${mo.ms}`}
              style={{ position: 'absolute', top: 0, bottom: 0, left: `calc(${LABEL_W}px + ${xPct(mo.ms)})`, width: 0, borderLeft: '1px solid var(--c-border)', pointerEvents: 'none' }}
            />
          ))}
          {todayInRange && (
            <div
              data-testid="schedule-gantt-today"
              style={{ position: 'absolute', top: 0, bottom: 0, left: `calc(${LABEL_W}px + ${xPct(todayDay.ms)})`, width: 0, borderLeft: '1px solid var(--c-behind)', pointerEvents: 'none', zIndex: 2 }}
            />
          )}
          {rows.map(({ it, start, end }) => {
            const base = baseById.get(String(it.id));
            const prog = clamp01(it.progress);
            const critical = Boolean(it.critical);
            const selected = sameId(it.id, selectedId);
            const dimmed = isDimmed(start, end);
            const title = `${it.name ?? it.id} · ${start.label} → ${end.label}`;
            return (
              <div
                key={String(it.id)}
                data-testid="schedule-gantt-row"
                data-item-id={it.id}
                data-zone-id={it.zoneId ?? undefined}
                data-status={it.status ?? undefined}
                role="button"
                tabIndex={0}
                aria-label={title}
                title={title}
                onClick={() => pick(it.id)}
                onKeyDown={(e) => onRowKey(e, it.id)}
                style={{
                  display: 'flex', height: ROW_H, alignItems: 'center',
                  borderBottom: '1px solid var(--c-border)',
                  cursor: 'pointer',
                  outline: selected ? '2px solid var(--c-primary)' : undefined,
                  outlineOffset: selected ? '-2px' : undefined,
                  background: selected ? 'var(--c-surface-2)' : undefined,
                }}
              >
                <div
                  style={{ width: LABEL_W, flex: 'none', padding: '0 10px', fontSize: 12, color: 'var(--c-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >{it.name ?? it.id}</div>
                <div style={{ position: 'relative', flex: 1, height: '100%' }}>
                  {base && (
                    <div
                      title={title}
                      style={{
                        position: 'absolute', top: 4, height: 7, borderRadius: 3,
                        border: '1px solid var(--c-text-3)', background: hatch,
                        opacity: dimmed ? 0.25 : undefined,
                        ...barStyle(base.start, base.end),
                      }}
                    />
                  )}
                  <div
                    title={title}
                    style={{
                      position: 'absolute', top: base ? 15 : 10, height: 10, borderRadius: 3,
                      background: critical ? 'var(--c-critical)' : 'var(--c-on-track)',
                      opacity: dimmed ? 0.25 : (critical ? 1 : (prog == null ? 0.35 : 0.35 + 0.65 * prog)),
                      ...barStyle(start, end),
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
    </>
  );
}
