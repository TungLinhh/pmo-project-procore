// Backup — sao lưu dữ liệu hàng ngày (SRS NFR). Admin/CEO (server giữ chuẩn).
// Hiển thị lịch chạy, chính sách giữ bản, danh sách file + nút chạy tay.
import { useEffect, useState } from 'react';
import { request } from '../api/index.js';
import { toast } from '../components/Toast.jsx';
import { useConfirm } from '../components/Confirm.jsx';
import { t, th, useLang, getLang } from '../i18n/index.js';
import { formatApiDate, formatApiNumber } from '../utils/datetime.js';

const api = request;

const fmtSize = (b) => (b >= 1048576 ? `${formatApiNumber(b / 1048576, { maximumFractionDigits: 1 })} MB` : `${formatApiNumber(Math.round((b || 0) / 1024))} KB`);
const fmtTime = (value) => formatApiDate(value);

export default function Backup() {
  useLang(); // re-render table headers on VI/EN toggle
  const confirm = useConfirm();
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(false);

  async function load() {
    try { setInfo(await api('/admin/backups')); }
    catch (e) { toast.error(t('bk.err_load') + e.message); }
  }
  useEffect(() => { load(); }, []);

  async function runNow() {
    const ok = await confirm({
      title: t('bk.btn_run_now'),
      message: t('bk.confirm_msg'),
      confirmText: t('bk.btn_backup'), confirmStyle: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await api('/admin/backups/run', { method: 'POST' });
      toast.success(t('settings.backup_done', { file: r.file, size: fmtSize(r.size) }));
      load();
    } catch (e) { toast.error(t('bk.err_run2') + e.message + (e.requestId ? ` [${e.requestId}]` : '')); } finally { setBusy(false); }
  }

  const rows = info?.backups || [];
  return (
    <div>
      <div className="page-header">
        <div>
          <h2>{t('bk.h1b')}</h2>
          <div className="meta">{t('bk.subtitle')}</div>
        </div>
        <div className="page-header-right">
          <button className="btn" onClick={runNow} disabled={busy}>{t('bk.btn_run_now')}</button>
        </div>
      </div>
      <div className="kpi-strip" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
        <div className="kpi-card on-track">
          <div className="label">{t('bk.lbl_last')}</div>
          <div className="value" style={{ fontSize: 18 }}>{info?.last_run ? fmtTime(info.last_run.at) : '—'}</div>
          <div className="sub">{info?.last_run?.error ? t('settings.backup_failed') : t('settings.backup_status')}</div>
          {/* T48: file tạo xong ≠ đã xác minh khôi phục — không nhận đã verify khi chưa có. */}
          {info?.last_run && !info.last_run.error && (
            <div className="sub" data-testid="backup-restore-unverified" style={{ color: 'var(--c-text-2)' }}>
              {getLang() === 'vi' ? 'Chưa xác minh khả năng khôi phục từ bản này.' : 'Restore from this backup is not verified yet.'}
            </div>
          )}
        </div>
        <div className="kpi-card">
          <div className="label">{t('bk.lbl_next')}</div>
          <div className="value" style={{ fontSize: 18 }}>{info?.next_run ? fmtTime(info.next_run) : '—'}</div>
          <div className="sub">{t('bk.daily_at', { h: String(info?.hour ?? 2).padStart(2, '0') })}</div>
        </div>
        <div className="kpi-card watch">
          <div className="label">{t('bk.lbl_retention')}</div>
          <div className="value">{rows.length}</div>
          <div className="sub">{t('bk.keep_policy', { n: info?.keep ?? 7 })}</div>
        </div>
        <div className="kpi-card">
          <div className="label">{t('bk.lbl_dir')}</div>
          <div className="value" style={{ fontSize: 13 }}>{t('settings.backup_storage')}</div>
          <div className="sub"><details><summary>{t('settings.technical_details')}</summary><code>{info?.dir || '—'}</code><p>{t('bk.dir_hint')}</p></details></div>
        </div>
      </div>
      <div className="section">
        <div className="section-title">{t('bk.sec_copies')}</div>
        <div className="data-table"><div className="data-table-body"><table>
          <thead><tr><th>{th("Tệp")}</th><th className="num">{th("Dung lượng")}</th><th>{th("Thời điểm")}</th></tr></thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.file}>
                <td><code>{b.file}</code></td>
                <td className="num">{fmtSize(b.size)}</td>
                <td>{fmtTime(b.mtime)}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={3} style={{ color: 'var(--c-text-3)', fontSize: 12 }}>{t('bk.empty')}</td></tr>}
          </tbody>
        </table></div></div>
      </div>
    </div>
  );
}
