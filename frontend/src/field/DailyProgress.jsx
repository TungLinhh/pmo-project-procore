import { useProjectSelection } from '../hooks/useProjectSelection.js';
// Field Daily Progress entry (mục 11)
import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { construction } from '../api/index.js';
import { toast } from '../components/toast.js';
import { ICON } from '../icons.jsx';
import { t, useLang } from '../i18n/index.js';
import { enqueue, wireAutoFlush } from './outbox.js';

export default function DailyProgress() {
  useLang(); // đổi [VI|EN] phải thấy ngay khi đang mở
  const nav = useNavigate();
  const [selectedProject] = useProjectSelection();
  const [zones, setZones] = useState([]);
  const [zone, setZone] = useState('');
  const [items, setItems] = useState([]);
  const [selectedItem, setSelectedItem] = useState(null);
  const [progress, setProgress] = useState(0);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    wireAutoFlush();
  }, []);

  useEffect(() => {
    if (!selectedProject) return;
    let live = true;
    setItems([]); setZones([]); setZone(''); setLoadError('');
    setSelectedItem(null);
    setProgress(0);
    setNotes('');
    construction.schedule(selectedProject).then(items => {
      if (!live) return;
      const zs = Array.from(new Set(items.map(i => i.zone_code))).sort();
      setZones(zs);
      setItems(items);
    }).catch(e => { if (live) setLoadError(e.message); });
    return () => { live = false; };
  }, [selectedProject, retry]);

  const itemsForZone = items.filter(i => i.zone_code === zone);

  async function save() {
    if (!selectedItem) return;
    const percentage = Number(progress);
    if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
      toast.error(t('mat.err_progress_range'));
      return;
    }
    setSaving(true);
    const payload = { progress_pct: percentage / 100, note: notes.trim() || undefined };
    try {
      await construction.updateProgress(selectedProject, selectedItem, payload);
      toast.success(`Đã lưu tiến độ: ${progress}%`);
      nav('/field/home');
    } catch (e) {
      // Offline (or flaky site network): queue progress locally, flush on reconnect.
      const offline = e instanceof TypeError || /Failed to fetch|NetworkError|Load failed/i.test(e.message || '');
      if (offline) {
        try {
          enqueue({
            resource_type: 'construction_schedule_item',
            server_record_id: Number(selectedItem),
            resource_json: payload,
          });
          toast.success(`Đã lưu offline ${progress}% — sẽ gửi khi có mạng (xem /field/sync)`);
          nav('/field/home');
        } catch {
          toast.error(t('toast.local_save_failed'));
        }
      } else {
        toast.error(t('dp.err_generic') + e.message);
      }
    } finally { setSaving(false); }
  }

  return (
    <div>
      {loadError && <div className="operation-state" role="alert">{t('opsui.load_failed')}: {loadError} <button className="btn-text" onClick={() => setRetry(n => n + 1)}>{t('opsui.retry')}</button></div>}
      <div className="field-card">
        <h2>{t('dp.btn_new')}</h2>

        <label className="field-label">{t('g.zone')}</label>
        <select className="field-input" data-testid="field-progress-zone" value={zone} onChange={e => {
          setZone(e.target.value); setSelectedItem(null); setProgress(0); setNotes('');
        }}>
          <option value="">{t('dp.pick_zone')}</option>
          {zones.map(z => <option key={z} value={z}>{z}</option>)}
        </select>

        {zone && (
          <>
            <label className="field-label">{t('dp.lbl_zone')}</label>
            <select className="field-input" data-testid="field-progress-item" value={selectedItem || ''} onChange={e => {
              const id = e.target.value;
              setSelectedItem(id);
              const item = itemsForZone.find((row) => String(row.id) === String(id));
              setProgress(Math.round(Number(item?.progress_pct || 0) * 100));
              setNotes(item?.notes || '');
            }}>
              <option value="">{t('dp.pick_item')}</option>
              {itemsForZone.slice(0, 100).map(i => <option key={i.id} value={i.id}>{i.name_vi || '—'}</option>)}
            </select>

            <label className="field-label">{t('dp.lbl_progress')}</label>
            <input
              type="number"
              data-testid="field-progress-value"
              className="field-input"
              min="0" max="100"
              value={progress}
              onChange={e => setProgress(Number(e.target.value))}
            />
            <div className="cell-bar" style={{ marginTop: 8 }}>
              <div className="bar"><div className="fill" style={{ width: `${progress}%` }} /></div>
              <span style={{ minWidth: 36, textAlign: 'right' }}>{progress}%</span>
            </div>

            <label className="field-label">{t('dp.lbl_note')}</label>
            <textarea
              data-testid="field-progress-note"
              className="field-input"
              style={{ minHeight: 80, fontSize: 14 }}
              value={notes}
              onChange={e => setNotes(e.target.value)}
              placeholder={t('dp.note_ph')}
            />
          </>
        )}

        <div style={{ marginTop: 16 }}>
          <button className="field-button" data-testid="field-progress-save" disabled={!selectedItem || saving} onClick={save}>
            <ICON.arrow size={14} /> {saving ? t('dp.busy_saving') : t('dp.btn_save')}
          </button>
          <div className="meta" style={{ marginTop: 6, textAlign: 'center' }}>{t('dp.note_inline')}</div>
        </div>
      </div>
    </div>
  );
}
