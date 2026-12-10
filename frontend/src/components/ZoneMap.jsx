// ZoneMap — bản đồ khu vực thuần trình bày (không fetch, không i18n).
// polygon: mảng {x,y} trong hệ 0..100 (9999cq). Zone chưa có polygon được
// xếp thành ô lưới dự phòng 2 cột để màn vẫn dùng được trước khi khai
// hình học. Legend thuộc về parent.
import { useId } from 'react';

const sameId = (a, b) => a != null && b != null && String(a) === String(b);
const clamp01 = (v) => (v == null || Number.isNaN(Number(v)) ? null : Math.min(1, Math.max(0, Number(v))));

function validPoints(polygon) {
  if (!Array.isArray(polygon) || polygon.length < 3) return null;
  const pts = polygon
    .map((p) => ({ x: Number(p?.x), y: Number(p?.y) }))
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
    .map((p) => ({ x: Math.min(100, Math.max(0, p.x)), y: Math.min(100, Math.max(0, p.y)) }));
  return pts.length >= 3 ? pts : null;
}

export default function ZoneMap({ zones, selectedId = null, onSelect = null, renderLabel = null }) {
  const rawId = useId();
  const patternId = `zone-hatch-${rawId.replace(/[^A-Za-z0-9_-]/g, '')}`;
  const list = Array.isArray(zones) ? zones : [];
  if (!list.length) return null;

  const labelOf = (z) => {
    if (renderLabel) return renderLabel(z);
    return z.code ?? z.name ?? z.id;
  };
  const pick = (id) => { if (onSelect) onSelect(id); };
  const onKey = (e, id) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(id); }
  };

  const withPoly = [];
  const fallback = [];
  for (const z of list) {
    const pts = validPoints(z?.polygon);
    if (pts) withPoly.push({ z, pts });
    else fallback.push(z);
  }

  const fillFor = (z) => {
    if (z.hasData === false) return `url(#${patternId})`;
    if (Number(z.overdue) > 0) return 'var(--c-behind)';
    const p = clamp01(z.progressPct);
    return p == null ? 'var(--c-surface-3)' : 'var(--c-on-track)';
  };
  const opacityFor = (z) => {
    if (z.hasData === false) return 1;
    if (Number(z.overdue) > 0) return 0.45;
    const p = clamp01(z.progressPct);
    return p == null ? 0.6 : 0.25 + 0.6 * p;
  };

  return (
    <div data-testid="zone-map">
      {withPoly.length > 0 && (
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="xMidYMid meet"
          style={{ width: '100%', height: 'auto', display: 'block' }}
          role="group"
        >
          <defs>
            <pattern id={patternId} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="4" stroke="var(--c-border-strong)" strokeWidth="1" />
            </pattern>
          </defs>
          {withPoly.map(({ z, pts }) => {
            const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
            const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
            const selected = sameId(z.id, selectedId);
            const noData = z.hasData === false;
            const title = `${z.code ?? z.id}${z.name ? ` · ${z.name}` : ''}`;
            return (
              <g
                key={String(z.id)}
                data-testid="zone-map-zone"
                data-zone-id={z.id}
                role="button"
                tabIndex={0}
                aria-label={title}
                onClick={() => pick(z.id)}
                onKeyDown={(e) => onKey(e, z.id)}
                style={{ cursor: 'pointer' }}
              >
                <title>{title}</title>
                <polygon
                  points={pts.map((p) => `${p.x},${p.y}`).join(' ')}
                  fill={fillFor(z)}
                  fillOpacity={opacityFor(z)}
                  stroke={selected ? 'var(--c-primary)' : noData ? 'var(--c-text-3)' : 'var(--c-text-2)'}
                  strokeWidth={selected ? 1.4 : 0.5}
                  strokeDasharray={noData ? '2 1.5' : undefined}
                  strokeLinejoin="round"
                />
                <text
                  x={cx}
                  y={cy}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fontSize="4"
                  fill="var(--c-text)"
                  style={{ pointerEvents: 'none' }}
                >{labelOf(z)}</text>
              </g>
            );
          })}
        </svg>
      )}

      {fallback.length > 0 && (
        <div
          data-testid="zone-map-fallback"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, marginTop: withPoly.length ? 8 : 0 }}
        >
          {fallback.map((z) => {
            const selected = sameId(z.id, selectedId);
            const noData = z.hasData === false;
            const title = `${z.code ?? z.id}${z.name ? ` · ${z.name}` : ''}`;
            return (
              <div
                key={String(z.id)}
                data-testid="zone-map-zone"
                data-zone-id={z.id}
                role="button"
                tabIndex={0}
                aria-label={title}
                title={title}
                onClick={() => pick(z.id)}
                onKeyDown={(e) => onKey(e, z.id)}
                style={{
                  minHeight: 44,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '6px 10px',
                  borderRadius: 6,
                  border: selected
                    ? '2px solid var(--c-primary)'
                    : noData
                      ? '1px dashed var(--c-text-3)'
                      : '1px solid var(--c-border-strong)',
                  background: noData
                    ? 'repeating-linear-gradient(45deg, var(--c-surface-3) 0 6px, var(--c-surface) 6px 12px)'
                    : fillFor(z),
                  opacity: noData ? 1 : opacityFor(z),
                  color: 'var(--c-text)',
                  fontSize: 12.5,
                  fontWeight: 600,
                  cursor: 'pointer',
                  textAlign: 'center',
                  overflow: 'hidden',
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{labelOf(z)}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
