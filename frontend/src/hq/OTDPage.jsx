import { useProjectSelection } from '../hooks/useProjectSelection.js';
// OTDPage — hiển thị chỉ số OTD (On-Time Delivery) theo dự án
// Decision 2026-09-05: OTD threshold = bám sát kế hoạch (actual_end ≤ planned_end + grace_days)

import { useState, useEffect } from 'react';
import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { Link } from 'react-router-dom';
import { projects, otd, defaultProjectId } from '../api/index.js';
import { toast } from '../components/toast.js';
import { t, th, useLang, getLang } from '../i18n/index.js';
import { formatApiDay, parseApiDate } from '../utils/datetime.js';

export default function OTDPage() {
  useLang(); // re-render table headers on VI/EN toggle
  const [selectedProject, setSelectedProject] = useProjectSelection();
  const [graceDays, setGraceDays] = useState(0);

  useEffect(() => {
    projects.list().then(list => {
      if (!selectedProject) setSelectedProject(defaultProjectId(list));
    }).catch((e) => toast.error(t('otd.err_projects') + e.message));
  }, [selectedProject, setSelectedProject]);

  const { data, loading, error } = useAsyncResource(selectedProject ? `${selectedProject}:${graceDays}` : null,
    () => otd.get(selectedProject, { grace_days: graceDays }));

  function getColor(pct) {
    if (pct >= 90) return '#22c55e';
    if (pct >= 70) return '#facc15';
    return '#ef4444';
  }

  // `window_end_exclusive` là mốc MỞ (ngày đầu tháng kế tiếp). In thẳng nó như
  // mốc bao gồm là lùi cửa sổ đi một ngày so với số liệu OTD tính bên trong.
  const windowEndInclusive = (() => {
    if (!data?.window_end_exclusive) return null;
    const day = parseApiDate(data.window_end_exclusive);
    if (!day) return null;
    day.setDate(day.getDate() - 1);
    return day;
  })();

  return (
    <div>
      {/* T36: breadcrumb đúng Tiến độ › Hiệu suất đúng hạn (thay nhãn data-quality sai);
          route /hq/otd cũ giữ nguyên. */}
      <nav className="meta" aria-label="breadcrumb" data-testid="otd-breadcrumb">
        <Link to={selectedProject ? `/hq/progress?project=${selectedProject}` : '/hq/progress'}>{t('nav.progress')}</Link>
        {' › '}
        <span aria-current="page">{t('otd.breadcrumb_otd')}</span>
      </nav>
      <div className="page-header">
        <div>
          <h1>{t('otd.h1')}</h1>
          <p className="muted">{t('otd.subtitle')}</p>
        </div>
      </div>

      <div className="otd-filters">
        <label htmlFor="otd-grace-days">{t('otd.lbl_grace')}</label>
        <input
          id="otd-grace-days"
          type="number"
          min="0"
          max="30"
          value={graceDays}
          onChange={e => setGraceDays(Number(e.target.value) || 0)}
          style={{ width: 80 }}
        />
      </div>

      {loading && <p>{t('otd.busy_loading')}</p>}
      {error && <p role="alert">{t('otd.err_load')}{error.message}</p>}

      {data && (
        <div>
          {/* T36: cửa sổ 6 tháng hoàn tất hiện rõ; pct null (thiếu dữ liệu) hiện
              lý do, không 0% giả. */}
          <p className="muted" data-testid="otd-window">
            {t('g.from')} {formatApiDay(data.window_start || data.from)} → {windowEndInclusive ? `${formatApiDay(windowEndInclusive)} (${t('otd.completed_months')})` : formatApiDay(data.to)}
          </p>
          {data.otd_pct == null ? (
            <p role="status" data-testid="otd-no-data">{getLang() === 'vi' ? data.reason_vi : data.reason_en}</p>
          ) : (
          <div className="otd-summary" style={{ borderColor: getColor(data.otd_pct) }}>
            <div className="otd-pct" style={{ color: getColor(data.otd_pct) }}>
              {data.otd_pct}%
            </div>
            <div className="otd-detail">
              <div><strong>{data.on_time}</strong> / {data.total} {t('otd.on_time')}</div>
              <div className="muted">{t('g.from')} {formatApiDay(data.from)} → {formatApiDay(data.to)}</div>
              {data.late > 0 && <div style={{ color: '#ef4444' }}>{data.late} {t('otd.late')}</div>}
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
                    <th scope="col">{th("Khu vực")}</th>
                    <th scope="col">{th("Tổng")}</th>
                    <th scope="col">{th("Đúng hạn")}</th>
                    <th scope="col">{th("OTD %")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.by_zone.map(z => (
                    <tr key={z.zone_id ?? 'null'}>
                      <td>{z.zone_code || t('otd.no_zone')}</td>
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
                    <th scope="col">{th("Tháng")}</th>
                    <th scope="col">{th("Tổng")}</th>
                    <th scope="col">{th("Đúng hạn")}</th>
                    <th scope="col">{th("OTD %")}</th>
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
