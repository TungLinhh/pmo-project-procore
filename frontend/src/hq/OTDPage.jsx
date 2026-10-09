import { useProjectSelection } from '../hooks/useProjectSelection.js';
// OTDPage — hiển thị chỉ số OTD (On-Time Delivery) theo dự án
// Decision 2026-09-05: OTD threshold = bám sát kế hoạch (actual_end ≤ planned_end + grace_days)

import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { projects, otd, preferDemoProject } from '../api/index.js';
import { toast } from '../components/Toast.jsx';
import { t, th, useLang, getLang } from '../i18n/index.js';

export default function OTDPage() {
  useLang(); // re-render table headers on VI/EN toggle
  const [, setAllProjects] = useState([]);
  const [selectedProject, setSelectedProject] = useProjectSelection();
  const [data, setData] = useState(null);
  const [graceDays, setGraceDays] = useState(0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    projects.list().then(list => {
      setAllProjects(list);
      if (!selectedProject) setSelectedProject(preferDemoProject(list));
    }).catch((e) => toast.error(t('otd.err_projects') + e.message));
  }, []);

  useEffect(() => {
    if (!selectedProject) return;
    setLoading(true);
    otd.get(selectedProject, { grace_days: graceDays })
      .then(setData)
      .catch((e) => { toast.error(t('otd.err_load') + e.message); setData(null); })
      .finally(() => setLoading(false));
  }, [selectedProject, graceDays]);

  function getColor(pct) {
    if (pct >= 90) return '#22c55e';
    if (pct >= 70) return '#facc15';
    return '#ef4444';
  }

  return (
    <div>
      {/* T36: breadcrumb đúng Tiến độ › Hiệu suất đúng hạn (thay nhãn data-quality sai);
          route /hq/otd cũ giữ nguyên. */}
      <nav className="meta" aria-label="breadcrumb" data-testid="otd-breadcrumb">
        <Link to={selectedProject ? `/hq/progress?project=${selectedProject}` : '/hq/progress'}>{t('nav.progress')}</Link>
        {' › '}
        <span aria-current="page">{getLang() === 'vi' ? 'Hiệu suất đúng hạn' : 'On-time performance'}</span>
      </nav>
      <h2>OTD — On-Time Delivery</h2>
      <p className="muted">{t('otd.subtitle')}</p>

      <div className="otd-filters">
        <label>{t('otd.lbl_grace')}</label>
        <input
          type="number"
          min="0"
          max="30"
          value={graceDays}
          onChange={e => setGraceDays(Number(e.target.value) || 0)}
          style={{ width: 80 }}
        />
      </div>

      {loading && <p>{t('otd.busy_loading')}</p>}

      {data && (
        <div>
          {/* T36: cửa sổ 6 tháng hoàn tất hiện rõ; pct null (thiếu dữ liệu) hiện
              lý do, không 0% giả. */}
          <p className="muted" data-testid="otd-window">
            {t('g.from')} {data.window_start || data.from} → {data.window_end_exclusive ? `${data.window_end_exclusive} (${getLang() === 'vi' ? '6 tháng hoàn tất' : '6 completed months'})` : data.to}
          </p>
          {data.otd_pct == null ? (
            <p role="status" data-testid="otd-no-data">{getLang() === 'vi' ? data.reason_vi : data.reason_en}</p>
          ) : (
          <div className="otd-summary" style={{ borderColor: getColor(data.otd_pct) }}>
            <div className="otd-pct" style={{ color: getColor(data.otd_pct) }}>
              {data.otd_pct}%
            </div>
            <div className="otd-detail">
              <div><strong>{data.on_time}</strong> / {data.total} đúng hạn</div>
              <div className="muted">{t('g.from')} {data.from} → {data.to}</div>
              {data.late > 0 && <div style={{ color: '#ef4444' }}>{data.late} trễ hạn</div>}
              {data.pending_overdue > 0 && <div className="muted" data-testid="otd-pending">{data.pending_overdue} · {getLang() === 'vi' ? data.reason_vi : data.reason_en}</div>}
              {data.unknown_plan > 0 && <div className="muted" data-testid="otd-unknown">? {data.unknown_plan}</div>}
            </div>
          </div>
          )}

          {data.by_zone?.length > 0 && (
            <div className="otd-section">
              <h3>{t('otd.by_zone')}</h3>
              <table className="otd-table">
                <thead>
                  <tr>
                    <th>{th("Khu vực")}</th>
                    <th>{th("Tổng")}</th>
                    <th>{th("Đúng hạn")}</th>
                    <th>{th("OTD %")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.by_zone.map(z => (
                    <tr key={z.zone_id ?? 'null'}>
                      <td>{z.zone_code || '(no zone)'}</td>
                      <td>{z.total}</td>
                      <td>{z.on_time}</td>
                      <td style={{ color: getColor(z.otd_pct), fontWeight: 600 }}>{z.otd_pct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {data.trend?.length > 0 && (
            <div className="otd-section">
              <h3>{t('otd.sec_trend')}</h3>
              <table className="otd-table">
                <thead>
                  <tr>
                    <th>{th("Tháng")}</th>
                    <th>{th("Tổng")}</th>
                    <th>{th("Đúng hạn")}</th>
                    <th>{th("OTD %")}</th>
                  </tr>
                </thead>
                <tbody>
                  {/* Tham số không tên `t` — xem scripts/check-i18n-shadow.mjs */}
                  {data.trend.map((row) => (
                    <tr key={row.month}>
                      <td>{new Date(`${row.month}T00:00:00`).toLocaleDateString(getLang() === 'vi' ? 'vi-VN' : 'en-GB', { year: 'numeric', month: '2-digit' })}</td>
                      <td>{row.total}</td>
                      <td>{row.on_time}</td>
                      <td style={{ color: row.otd_pct == null ? 'var(--c-text-2)' : getColor(row.otd_pct), fontWeight: 600 }}>{row.otd_pct == null ? '—' : `${row.otd_pct}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
