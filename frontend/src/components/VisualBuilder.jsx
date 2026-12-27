// VisualBuilder — bộ dựng biểu đồ thuần theo props: chọn tập dữ liệu,
// chọn loại biểu đồ (cột/tròn), bấm nhóm để đào một bảng dòng thuộc nhóm.
// Không tự gọi API: caller nạp rows và khai `groupOf`/`valueOf` cho từng tập.
import { useState } from 'react';
import { t, useLang } from '../i18n/index.js';
import { formatApiNumber } from '../utils/datetime.js';

const COLORS = [
  'var(--c-accent)',
  'var(--c-on-track)',
  'var(--c-watch)',
  'var(--c-behind)',
  'var(--c-primary)',
  'var(--c-text-2)',
  'var(--c-text-3)',
  'var(--c-on-track)',
  'var(--c-watch)',
  'var(--c-behind)',
];

const isScalar = (value) => value == null || ['string', 'number', 'boolean'].includes(typeof value);

function formatValue(value) {
  return Number.isFinite(Number(value)) && String(value).trim() !== ''
    ? formatApiNumber(Number(value))
    : String(value ?? '—');
}

export default function VisualBuilder({ datasets, emptyText }) {
  useLang();
  const [datasetId, setDatasetId] = useState(null);
  const [chartType, setChartType] = useState('bar');
  const [selectedGroup, setSelectedGroup] = useState(null);

  const list = Array.isArray(datasets) ? datasets.filter((d) => d && d.id != null) : [];
  const dataset = list.find((d) => String(d.id) === String(datasetId)) || list[0] || null;
  const rows = Array.isArray(dataset?.rows) ? dataset.rows : [];

  // Thuần theo props (rows thường nhỏ) — không memo để tránh phụ thuộc
  // danh tính mảng do caller dựng lại mỗi render.
  const groups = (() => {
    if (!dataset || !rows.length) return [];
    const byGroup = new Map();
    for (const row of rows) {
      let key;
      try {
        key = dataset.groupOf ? dataset.groupOf(row) : '';
      } catch {
        key = '';
      }
      const label = key == null || String(key) === '' ? t('cmd.visual_no_group') : String(key);
      const metric = dataset.valueOf ? Number(dataset.valueOf(row)) || 0 : 1;
      const entry = byGroup.get(label) || { label, value: 0, count: 0, rows: [] };
      entry.value += metric;
      entry.count += 1;
      entry.rows.push(row);
      byGroup.set(label, entry);
    }
    return [...byGroup.values()]
      .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label))
      .slice(0, 10);
  })();

  const total = groups.reduce((sum, g) => sum + g.value, 0);
  const max = Math.max(1, ...groups.map((g) => g.value));
  const activeGroup = groups.find((g) => g.label === selectedGroup) || null;

  const drill = (() => {
    if (!activeGroup) return { columns: [], rows: [] };
    const shown = activeGroup.rows.slice(0, 15);
    const columns = shown.length
      ? Object.entries(shown[0])
          .filter(([, value]) => isScalar(value))
          .slice(0, 4)
          .map(([key]) => key)
      : [];
    return { columns, rows: shown };
  })();

  if (!dataset || rows.length === 0) {
    return emptyText ? <p className="visual-empty">{emptyText}</p> : null;
  }

  const pickDataset = (id) => {
    setDatasetId(id);
    setSelectedGroup(null);
  };
  const toggleGroup = (label) => setSelectedGroup((prev) => (prev === label ? null : label));

  // Donut: mỗi nhóm là một vòng tròn SVG dùng stroke-dasharray, offset dồn
  // theo thứ tự nhóm; bấm vào vòng tròn (hoặc dòng chú thích) để đào chi tiết.
  const RADIUS = 44;
  const CIRC = 2 * Math.PI * RADIUS;
  const segments = groups.reduce((acc, g, i) => {
    const len = total > 0 ? (g.value / total) * CIRC : 0;
    const start = acc.length ? acc[acc.length - 1].end : 0;
    return [...acc, { ...g, len, offset: CIRC * 0.25 - start, end: start + len, color: COLORS[i % COLORS.length] }];
  }, []);

  return (
    <div className="visual-builder" data-testid="visual-builder">
      <div className="visual-controls">
        <label className="visual-control">
          <span>{t('cmd.visual_dataset')}</span>
          <select
            value={String(dataset.id)}
            onChange={(e) => pickDataset(e.target.value)}
            aria-label={t('cmd.visual_dataset')}
          >
            {list.map((d) => (
              <option key={String(d.id)} value={String(d.id)}>{d.label}</option>
            ))}
          </select>
        </label>
        <label className="visual-control">
          <span>{t('cmd.visual_chart_type')}</span>
          <select
            value={chartType}
            onChange={(e) => setChartType(e.target.value)}
            aria-label={t('cmd.visual_chart_type')}
          >
            <option value="bar">{t('cmd.visual_bar')}</option>
            <option value="donut">{t('cmd.visual_donut')}</option>
          </select>
        </label>
      </div>

      {chartType === 'donut' ? (
        <div className="visual-donut-row">
          <svg className="visual-donut" viewBox="0 0 120 120" role="img" aria-label={t('cmd.visual_chart_type')}>
            <circle cx="60" cy="60" r={RADIUS} fill="none" stroke="var(--c-border)" strokeWidth="16" />
            {segments.filter((s) => s.len > 0).map((s) => (
              <circle
                key={s.label}
                cx="60"
                cy="60"
                r={RADIUS}
                fill="none"
                stroke={s.color}
                strokeWidth={activeGroup?.label === s.label ? 20 : 16}
                strokeDasharray={`${Math.max(0, s.len - 1)} ${CIRC - Math.max(0, s.len - 1)}`}
                strokeDashoffset={s.offset}
                className="visual-seg"
                data-selected={activeGroup?.label === s.label || undefined}
                onClick={() => toggleGroup(s.label)}
              >
                <title>{`${s.label}: ${formatValue(s.value)}`}</title>
              </circle>
            ))}
            <text x="60" y="58" textAnchor="middle" className="visual-donut-center">{formatValue(total)}</text>
            <text x="60" y="72" textAnchor="middle" className="visual-donut-sub">{t('cmd.visual_count')}</text>
          </svg>
          <div className="visual-legend">
            {segments.map((s) => (
              <button
                key={s.label}
                type="button"
                className="visual-legend-item"
                aria-pressed={activeGroup?.label === s.label}
                onClick={() => toggleGroup(s.label)}
              >
                <span className="visual-swatch" style={{ background: s.color }} aria-hidden="true" />
                <span className="visual-legend-label">{s.label}</span>
                <strong>{formatValue(s.value)}</strong>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="visual-bars">
          {groups.map((g, i) => (
            <button
              key={g.label}
              type="button"
              className="visual-bar-row"
              aria-pressed={activeGroup?.label === g.label}
              data-selected={activeGroup?.label === g.label || undefined}
              onClick={() => toggleGroup(g.label)}
            >
              <span className="visual-bar-label" title={g.label}>{g.label}</span>
              <span className="visual-bar-track" aria-hidden="true">
                <span
                  className="visual-bar-fill"
                  style={{ width: `${Math.max(0, (g.value / max) * 100)}%`, background: COLORS[i % COLORS.length] }}
                />
              </span>
              <span className="visual-bar-value">{formatValue(g.value)}</span>
            </button>
          ))}
        </div>
      )}

      {activeGroup && (
        <div className="visual-drill" data-testid="visual-drill">
          <div className="command-caption">{t('cmd.visual_drill_title', { group: activeGroup.label })}</div>
          <div className="data-table command-matrix-wrap">
            <div className="data-table-body">
              <table className="visual-drill-table">
                <thead>
                  <tr>
                    {drill.columns.map((col) => <th scope="col" key={col}>{col}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {drill.rows.map((row, i) => (
                    <tr key={i}>
                      {drill.columns.map((col) => (
                        <td key={col}>{row?.[col] == null ? '—' : String(row[col])}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
