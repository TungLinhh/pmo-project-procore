// DependencyGraph — DAG phụ thuộc thuần trình bày (không fetch, không i18n).
// edges: predecessor -> successor. Khi có focusId: chỉ vẽ upstream của focus
// (BFS ngược tối đa depth bước). Không có focus (hoặc focus không thuộc
// nodes): 60 node đầu + mọi cạnh giữa chúng. Layout theo tầng longest-path,
// thứ tự trong tầng ổn định theo (level, id) để render không nhảy.
const NODE_W = 160;
const NODE_H = 28;
const LEVEL_STEP = 170;
const ROW_STEP = 36;
const PAD = 8;
const MAX_NODES = 60;

const sameId = (a, b) => a != null && b != null && String(a) === String(b);

function truncate(s, max = 22) {
  const t = String(s ?? '');
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export default function DependencyGraph({
  nodes,
  edges,
  criticalIds = null,
  focusId = null,
  depth = 2,
  selectedId = null,
  onSelect = null,
}) {
  const allNodes = (Array.isArray(nodes) ? nodes : []).filter((n) => n && n.id != null);
  const allEdges = (Array.isArray(edges) ? edges : []).filter((e) => e && e.from != null && e.to != null);
  if (!allNodes.length) return null;

  const byId = new Map(allNodes.map((n) => [String(n.id), n]));
  const crit = new Set((Array.isArray(criticalIds) ? criticalIds : []).map(String));

  let visibleIds;
  const focusKey = focusId != null ? String(focusId) : null;
  if (focusKey && byId.has(focusKey)) {
    const preds = new Map();
    for (const e of allEdges) {
      const to = String(e.to);
      const from = String(e.from);
      if (!byId.has(from) || !byId.has(to)) continue;
      if (!preds.has(to)) preds.set(to, []);
      preds.get(to).push(from);
    }
    const maxDepth = Math.max(0, Number(depth) || 0);
    visibleIds = new Set([focusKey]);
    let frontier = [focusKey];
    for (let step = 0; step < maxDepth && frontier.length; step += 1) {
      const next = [];
      for (const cur of frontier) {
        for (const p of preds.get(cur) || []) {
          if (!visibleIds.has(p)) { visibleIds.add(p); next.push(p); }
        }
      }
      frontier = next;
    }
  } else {
    visibleIds = new Set(allNodes.slice(0, MAX_NODES).map((n) => String(n.id)));
  }

  const visNodes = allNodes.filter((n) => visibleIds.has(String(n.id)));
  if (!visNodes.length) return null;
  const visEdges = allEdges.filter(
    (e) => visibleIds.has(String(e.from)) && visibleIds.has(String(e.to)) && !sameId(e.from, e.to),
  );

  // Longest-path level trên đồ thị con hiển thị; vòng lặp (cycle) bị chặn
  // bằng tập đang duyệt dở và xếp tầng 0 cho node quay lại.
  const predOf = new Map(visNodes.map((n) => [String(n.id), []]));
  for (const e of visEdges) predOf.get(String(e.to))?.push(String(e.from));

  const memo = new Map();
  const visiting = new Set();
  const levelOf = (key) => {
    if (memo.has(key)) return memo.get(key);
    if (visiting.has(key)) return 0;
    visiting.add(key);
    let lv = 0;
    for (const p of predOf.get(key) || []) lv = Math.max(lv, levelOf(p) + 1);
    visiting.delete(key);
    memo.set(key, lv);
    return lv;
  };

  const laid = visNodes
    .map((n) => ({ n, key: String(n.id), level: levelOf(String(n.id)) }))
    .sort((a, b) => (a.level - b.level) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  const rowInLevel = new Map();
  const pos = new Map();
  let maxLevel = 0;
  let maxRow = 0;
  for (const item of laid) {
    const row = rowInLevel.get(item.level) || 0;
    rowInLevel.set(item.level, row + 1);
    if (item.level > maxLevel) maxLevel = item.level;
    if (row > maxRow) maxRow = row;
    pos.set(item.key, {
      x: PAD + item.level * LEVEL_STEP,
      y: PAD + row * ROW_STEP,
    });
  }

  const viewW = PAD * 2 + (maxLevel + 1) * LEVEL_STEP - (LEVEL_STEP - NODE_W);
  const viewH = PAD * 2 + (maxRow + 1) * ROW_STEP - (ROW_STEP - NODE_H);

  const pick = (id) => { if (onSelect) onSelect(id); };
  const onKey = (e, id) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(id); }
  };

  return (
    <div data-testid="dependency-graph" style={{ overflowX: 'auto' }}>
      <svg viewBox={`0 0 ${viewW} ${viewH}`} style={{ width: '100%', height: 'auto', display: 'block' }} role="group">
        <defs>
          <marker id="dep-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--c-text-3)" />
          </marker>
          <marker id="dep-arrow-critical" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--c-behind)" />
          </marker>
        </defs>

        {visEdges.map((e, i) => {
          const a = pos.get(String(e.from));
          const b = pos.get(String(e.to));
          if (!a || !b) return null;
          const isCrit = crit.has(String(e.from)) && crit.has(String(e.to));
          const x1 = a.x + NODE_W;
          const y1 = a.y + NODE_H / 2;
          const x2 = b.x;
          const y2 = b.y + NODE_H / 2;
          const bend = Math.max(12, Math.abs(x2 - x1) / 2);
          return (
            <path
              key={`${String(e.from)}>${String(e.to)}-${i}`}
              data-testid="dependency-graph-edge"
              data-critical={isCrit || undefined}
              d={`M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2 - 4} ${y2}`}
              fill="none"
              stroke={isCrit ? 'var(--c-behind)' : 'var(--c-text-3)'}
              strokeWidth={isCrit ? 2.5 : 1.2}
              markerEnd={isCrit ? 'url(#dep-arrow-critical)' : 'url(#dep-arrow)'}
            />
          );
        })}

        {laid.map(({ n, key }) => {
          const p = pos.get(key);
          const selected = sameId(n.id, selectedId);
          const focused = sameId(n.id, focusId);
          const label = String(n.label ?? n.id);
          const overdue = Number(n.overdue) > 0;
          return (
            <g
              key={key}
              data-testid="dependency-graph-node"
              data-node-id={n.id}
              role="button"
              tabIndex={0}
              aria-label={label}
              onClick={() => pick(n.id)}
              onKeyDown={(e) => onKey(e, n.id)}
              style={{ cursor: 'pointer' }}
            >
              <title>{label}{n.status ? ` · ${n.status}` : ''}</title>
              <rect
                x={p.x}
                y={p.y}
                width={NODE_W}
                height={NODE_H}
                rx="4"
                fill="var(--c-surface)"
                stroke={selected || focused ? 'var(--c-primary)' : crit.has(key) ? 'var(--c-behind)' : 'var(--c-border-strong)'}
                strokeWidth={selected || focused ? 2 : 1.2}
              />
              <text
                x={p.x + 8}
                y={p.y + NODE_H / 2}
                dominantBaseline="middle"
                fontSize="12"
                fill="var(--c-text)"
                style={{ pointerEvents: 'none' }}
              >{truncate(label)}</text>
              {overdue && (
                <circle cx={p.x + NODE_W - 9} cy={p.y + 8} r="4" fill="var(--c-behind)" style={{ pointerEvents: 'none' }} />
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
