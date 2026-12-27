import { useId } from 'react';
import { t, useLang } from '../i18n/index.js';

// LineageView — pure SVG graph for the lineage endpoints
// (GET /api/lineage/by-upload/:id, GET /api/lineage/by-entity?type=&id=).
// Layout is column-layered by node kind: file -> table -> row -> audit.
// The parent owns fetching and the empty state; labels arrive via props
// (English defaults here, no new i18n keys).

const KIND_ORDER = { file: 0, table: 1, row: 2, audit: 3 };
const KIND_COLOR = {
  file: 'var(--c-accent)',
  table: 'var(--c-text-3)',
  row: 'var(--c-on-track)',
  audit: 'var(--c-watch)',
};
const DEFAULT_LABELS = { file: 'lineage.file', table: 'lineage.table', row: 'lineage.row', audit: 'lineage.audit', title: 'lineage.title' };

const NODE_W = 180;
const NODE_H = 36;
const COL_GAP = 72;
const ROW_GAP = 12;
const PAD = 8;
const HEADER_H = 28;

const truncate = (s, n = 26) => {
  const t = String(s ?? '');
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const kindOf = (node) => (node?.kind in KIND_ORDER ? node.kind : 'row');
const labelOf = (node) => node?.label || node?.title || node?.id || '';

export default function LineageView({ graph, onOpenNode, height = 320, emptyText = '', labels } = {}) {
  useLang();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const markerId = `lineage-arrow-${uid}`;
  const kindLabels = { ...DEFAULT_LABELS, ...(labels || {}) };

  const rawNodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const rawEdges = Array.isArray(graph?.edges) ? graph.edges : [];

  // Deduplicate nodes by id (first occurrence wins), preserving order.
  const nodes = [];
  const seenNode = new Set();
  for (const n of rawNodes) {
    if (!n?.id || seenNode.has(n.id)) continue;
    seenNode.add(n.id);
    nodes.push(n);
  }

  if (!nodes.length) {
    return emptyText ? <div className="empty">{emptyText}</div> : null;
  }

  const columns = [[], [], [], []];
  for (const n of nodes) columns[KIND_ORDER[kindOf(n)]].push(n);
  const maxCol = Math.max(...columns.map((c, i) => (c.length ? i : -1)));
  const colHeights = columns.map((c) => (c.length ? c.length * NODE_H + (c.length - 1) * ROW_GAP : 0));
  const contentH = Math.max(...colHeights, 0);

  // Positions: x by column, y stacked and centered per column.
  const pos = new Map();
  columns.forEach((col, ci) => {
    const startY = HEADER_H + Math.max(0, (contentH - colHeights[ci]) / 2);
    col.forEach((node, i) => {
      pos.set(node.id, {
        node,
        x: PAD + ci * (NODE_W + COL_GAP),
        y: startY + i * (NODE_H + ROW_GAP),
        col: ci,
      });
    });
  });

  const edges = [];
  const seenEdge = new Set();
  for (const e of rawEdges) {
    const from = e?.source ?? e?.from;
    const to = e?.target ?? e?.to;
    if (!from || !to || !pos.has(from) || !pos.has(to)) continue;
    const key = `${from}->${to}`;
    if (seenEdge.has(key)) continue;
    seenEdge.add(key);
    edges.push({ from, to });
  }

  const width = PAD * 2 + (maxCol + 1) * NODE_W + maxCol * COL_GAP;
  const totalHeight = Math.max(Number(height) || 0, HEADER_H + contentH + PAD * 2);
  const clickable = typeof onOpenNode === 'function';
  const handleNodeKeyDown = (event, node) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    onOpenNode?.(node);
  };

  return (
    <div style={{ overflowX: 'auto', maxWidth: '100%' }} data-testid="lineage-view">
      <svg
        width={width}
        height={totalHeight}
        viewBox={`0 0 ${width} ${totalHeight}`}
        role="group"
        aria-label={t(kindLabels.title)}
        style={{ fontFamily: 'inherit', display: 'block' }}
      >
        <defs>
          <marker id={markerId} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" style={{ fill: 'var(--c-text-3)' }} />
          </marker>
        </defs>

        {columns.map((col, ci) => (col.length ? (
          <text
            key={ci}
            x={PAD + ci * (NODE_W + COL_GAP) + NODE_W / 2}
            y={18}
            textAnchor="middle"
            fontSize={11}
            fontWeight={600}
            style={{ fill: 'var(--c-text-3)' }}
          >
            {t(kindLabels[Object.keys(KIND_ORDER).find((k) => KIND_ORDER[k] === ci)])}
          </text>
        ) : null))}

        {edges.map((e) => {
          const a = pos.get(e.from);
          const b = pos.get(e.to);
          const x1 = a.x + NODE_W;
          const y1 = a.y + NODE_H / 2;
          const x2 = b.x;
          const y2 = b.y + NODE_H / 2;
          const mx = (x1 + x2) / 2;
          return (
            <path
              key={`${e.from}->${e.to}`}
              d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${Math.max(x1 + 2, x2 - 6)} ${y2}`}
              fill="none"
              strokeWidth={1.5}
              style={{ stroke: 'var(--c-border-strong)' }}
              markerEnd={`url(#${markerId})`}
            />
          );
        })}

        {[...pos.values()].map(({ node, x, y }) => {
          const kind = kindOf(node);
          const label = labelOf(node);
          const countPill = node.count != null ? String(node.count) : null;
          const displayLabel = truncate(label, countPill ? 21 : 25);
          const meta = [
            t(kindLabels[kind]),
            node.count != null ? `(${node.count})` : '',
            node.status ? String(node.status) : '',
          ].filter(Boolean).join(' · ');
          return (
            <g
              key={node.id}
              className="lineage-node"
              data-testid={`lineage-node-${node.id}`}
              data-kind={kind}
              role={clickable ? 'button' : undefined}
              tabIndex={clickable ? 0 : undefined}
              aria-label={clickable ? (meta ? `${label} — ${meta}` : label) : undefined}
              onClick={clickable ? () => onOpenNode(node) : undefined}
              onKeyDown={clickable ? (event) => handleNodeKeyDown(event, node) : undefined}
              style={{ cursor: clickable ? 'pointer' : 'default' }}
            >
              <title>{meta ? `${label} — ${meta}` : label}</title>
              <rect
                x={x}
                y={y}
                width={NODE_W}
                height={NODE_H}
                rx={6}
                strokeWidth={1.2}
                style={{ fill: 'var(--c-surface)', stroke: 'var(--c-border-strong)' }}
              />
              <rect
                x={x}
                y={y + 4}
                width={4}
                height={NODE_H - 8}
                rx={2}
                style={{ fill: KIND_COLOR[kind] }}
              />
              <text
                x={x + 12}
                y={y + NODE_H / 2 + 4}
                textAnchor="start"
                fontSize={11.5}
                fontWeight={kind === 'file' ? 600 : 500}
                style={{ fill: 'var(--c-text)' }}
              >
                {displayLabel}
              </text>
              {countPill ? (
                <>
                  <rect
                    x={x + NODE_W - 34}
                    y={y + 9}
                    width={26}
                    height={18}
                    rx={9}
                    style={{ fill: 'var(--c-surface-3)' }}
                  />
                  <text
                    x={x + NODE_W - 21}
                    y={y + 21}
                    textAnchor="middle"
                    fontSize={10}
                    fontWeight={600}
                    style={{ fill: 'var(--c-text-2)' }}
                  >
                    {countPill}
                  </text>
                </>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
