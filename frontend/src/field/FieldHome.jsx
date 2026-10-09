import { useProjectSelection } from '../hooks/useProjectSelection.js';
// Field Home (mục 9)
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { daily } from '../api/index.js';
import { ICON } from '../icons.jsx';
import { t, useLang } from '../i18n/index.js';
import { formatApiDay } from '../utils/datetime.js';

export default function FieldHome() {
  useLang(); // trang chủ field — đổi [VI|EN] phải thấy ngay
  const [selectedProject] = useProjectSelection();
  const [recentReports, setRecentReports] = useState([]);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const nav = useNavigate();

  useEffect(() => {
    if (!selectedProject) return undefined;
    let live = true;
    setLoading(true); setError(null); setRecentReports([]);
    daily.reports(selectedProject).then(rows => { if (live) setRecentReports(rows); })
      .catch(e => { if (live) setError(e.message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [selectedProject, retry]);

  return (
    <div>
      <div className="field-card">
        <h2>{t('fh.sec_today_tasks')}</h2>
        <button className="field-button" onClick={() => nav('/field/daily-report')}>
          <ICON.edit size={16} />{t('fh.task_daily_report')}</button>
        <button className="field-button" onClick={() => nav('/field/issue')}>
          <ICON.camera size={16} />{t('fh.task_photo_issue')}</button>
        <button className="field-button secondary" onClick={() => nav('/field/daily-progress')}>
          <ICON.progress size={16} />{t('fh.task_progress')}</button>
        <button className="field-button secondary" onClick={() => nav('/field/material')}>
          <ICON.materials size={16} />{t('fh.task_material')}</button>
        <button className="field-button secondary" onClick={() => nav('/field/manpower')}>
          <ICON.manpower size={16} />{t('fh.task_manpower')}</button>
      </div>

      <div className="field-card">
        <h2>{t('fh.recent_reports', { n: recentReports.length })}</h2>
        {loading ? <p role="status">{t('opsui.loading')}</p> : error ? <div role="alert"><p>{t('opsui.load_failed')}: {error}</p><button className="field-button secondary" onClick={() => setRetry(n => n + 1)}>{t('opsui.retry')}</button></div> : recentReports.length === 0 ? (
          <p style={{ color: 'var(--c-text-2)', fontSize: 12, padding: 8 }}>
            {t('fh.empty_reports')}
          </p>
        ) : (
          <ul className="field-list">
            {recentReports.slice(0, 5).map(r => (
              <li key={r.id} role="button" tabIndex={0}
                onClick={() => nav(`/field/review/${r.id}`)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); nav(`/field/review/${r.id}`); } }}>
                <div>
                  <div className="label">{t('fh.daily_report')} {formatApiDay(r.report_date)}</div>
                  <div className="meta">{r.prepared_by_name || r.prepared_by || '—'} · {r.work_items_count || 0} items · {r.manpower_count || 0} manpower</div>
                </div>
                <span className={`badge workflow-${r.status || 'DRAFT'}`}>{r.status || 'DRAFT'}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <button className="field-button secondary" onClick={() => nav('/field/sync')}>
        <ICON.sync size={14} /> {t('fld.h2_queue')}
      </button>
    </div>
  );
}
