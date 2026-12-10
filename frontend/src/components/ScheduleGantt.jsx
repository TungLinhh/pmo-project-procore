// ScheduleGantt — biểu đồ Gantt thuần trình bày (không fetch, không i18n).
// items/baselineItems: ngày 'YYYY-MM-DD' hoặc Date (định dạng theo thành
// phần ngày ĐỊA PHƯƠNG rồi mới neo UTC để cộng ngày không lệch múi giờ).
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

const sameId = (a, b) => a != null && b != null && String(a) === String(b);
const clamp01 = (v) => (v == null || Number.isNaN(Number(v)) ? null : Math.min(1, Math.max(0, Number(v))));

export default function ScheduleGantt({ items, baselineItems = null, today, selectedId = null, onSelect = null, height = null }) {
  const list = Array.isArray(items) ? items : [];
  const rows = list
    .map((it) => ({ it, start: parseDay(it?.start), end: parseDay(it?.end) }))
    .filter((r) => r.start && r.end);
  if (!rows.length) return null;

  const baseById = new Map();
  if (Array.isArray(baselineItems)) {
    for (const b of baselineItems) {
      const s = parseDay(b?.start);
      const e = parseDay(b?.end);
      if (s && e && b?.id != null) baseById.set(String(b.id), { start: s, end: e });
    }
  }

  let min = Infinity;
  let max = -Infinity;
  const grow = (ms) => { if (ms < min) min = ms; if (ms > max) max = ms; };
  for (const r of rows) { grow(r.start.ms); grow(r.end.ms); }
  for (const b of baseById.values()) { grow(b.start.ms); grow(b.end.ms); }
  if (!Number.isFinite(min)) return null;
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

  return (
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
                        ...barStyle(base.start, base.end),
                      }}
                    />
                  )}
                  <div
                    title={title}
                    style={{
                      position: 'absolute', top: base ? 15 : 10, height: 10, borderRadius: 3,
                      background: critical ? 'var(--c-critical)' : 'var(--c-on-track)',
                      opacity: critical ? 1 : (prog == null ? 0.35 : 0.35 + 0.65 * prog),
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
  );
}
