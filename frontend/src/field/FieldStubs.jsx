import { useProjectSelection } from '../hooks/useProjectSelection.js';
// Field stubs cho Material, Manpower, Issue, Review, Sync
// Updated: gọi API thật cho material_submittals, issues (mục 43.4/43.8)
import { useState } from 'react';
import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { useNavigate, useParams } from 'react-router-dom';
import { issues as issuesApi, procurement, daily } from '../api/index.js';
import { toast } from '../components/toast.js';
import { ICON } from '../icons.jsx';
import { t, useLang } from '../i18n/index.js';
import { formatApiDate, formatApiDay } from '../utils/datetime.js';

// Nhãn trạng thái/mức độ dùng chung một nguồn với các bảng khác (`g.*`,
// `mobile.*`, `data.status.*`) thay vì in mã thô của API: chế độ VI từng hiện
// "NORMAL · OPEN". Bảng ở đây chỉ là ánh xạ mã → khoá, ghép với Issues.jsx.
const ISSUE_SEVERITY_KEY = { NORMAL: 'mobile.NORMAL', HIGH: 'mobile.HIGH', CRITICAL: 'mobile.CRITICAL', MEDIUM: 'g.sev_medium', LOW: 'g.sev_low' };
const ISSUE_STATUS_KEY = { OPEN: 'g.open', ACK: 'g.ack', IN_PROGRESS: 'g.in_progress', RESOLVED: 'g.resolved', CLOSED: 'g.closed' };

function mappedLabel(map, value) {
  const code = String(value || '').toUpperCase();
  return map[code] ? t(map[code]) : (value || '');
}

// Trạng thái nghiệp vụ: dùng bảng `data.status.*`; trạng thái lạ thì hiện đúng
// giá trị gốc, không bịa nhãn.
function statusLabel(status) {
  const code = String(status || '').toUpperCase();
  if (!code) return '';
  const key = `data.status.${code}`;
  const label = t(key);
  return label === key ? code : label;
}

// Các trạng thái có màu badge trong `styles/global.css` (`.badge.workflow-*`).
// Trạng thái lạ/rỗng rơi về DRAFT thay vì một class không tồn tại (badge mất màu).
const WORKFLOW_STATUSES = new Set(['DRAFT', 'PENDING', 'SUBMITTED', 'REVIEW', 'REVISION', 'IN_PROGRESS', 'APPROVED', 'DONE', 'PAID', 'REJECTED', 'OVERDUE', 'CLOSED']);
function workflowClass(status) {
  const code = String(status || '').toUpperCase();
  return `workflow-${WORKFLOW_STATUSES.has(code) ? code : 'DRAFT'}`;
}

// ===== Material Usage (mục 43.4) =====
export function FieldMaterial() {
  useLang(); // nhãn đổi theo nút [VI|EN] khi đang mở
  // T35: MỘT picker ở shell — form dùng context chung, không select thứ hai.
  const [projectId] = useProjectSelection();

  const [form, setForm] = useState({ code: '', name_vi: '', qty: '' });
  const [busy, setBusy] = useState(false);
  const resource = useAsyncResource(projectId || null, async () => {
    const page = await procurement.listMaterialRequests(projectId, { limit: 20 });
    return Array.isArray(page?.rows) ? page.rows.slice(0, 10) : [];
  }, []);
  const items = resource.data, loading = resource.loading, setItems = resource.setData;

  async function add() {
    if (!projectId) { toast.error(t('fld.pick_project')); return; }
    if (!form.code.trim()) { toast.error(t('fld.material_ph')); return; }
    setBusy(true);
    try {
      // Yêu cầu vật tư v2: một MR mang dòng vật tư, không ghi vào danh mục dẹt.
      const code = `YC-${Date.now().toString().slice(-9)}`;
      const r = await procurement.createMaterialRequest(projectId, {
        code,
        note: form.qty ? `${t('fld.qty_needed_prefix')}: ${form.qty}` : null,
        lines: [{
          material_code: form.code.trim(),
          name_vi: form.name_vi.trim() || form.code.trim(),
          unit: null,
          qty: form.qty ? Number(form.qty) : 1,
        }],
      });
      setItems([r, ...items].slice(0, 10));
      setForm({ code: '', name_vi: '', qty: '' });
      toast.success(t('fld.toast_material'));
    } catch (e) { toast.error(t('fld.err_generic') + e.message); } finally { setBusy(false); }
  }

  return (
    <div>
      <div className="field-card">
        <h2>{t('fld.material_used')}</h2>
        <p style={{ color: 'var(--c-text-2)', fontSize: 12, marginBottom: 12 }}>{t('fld.material_title')}</p>
        <div className="field-stat"><span className="k">{t('fld.mat_db_count')}</span><span className="v">{loading ? '...' : items.length} {t('fld.unit_code')}</span></div>
        <label className="field-label" htmlFor="field-material-code">{t('fld.lbl_material_code')}</label>
        <input id="field-material-code" className="field-input" value={form.code} onChange={e => setForm({ ...form, code: e.target.value })} placeholder={t('fld.mat_ph_code')} />
        <label className="field-label" htmlFor="field-material-name">{t('fld.lbl_material_name')}</label>
        <input id="field-material-name" className="field-input" value={form.name_vi} onChange={e => setForm({ ...form, name_vi: e.target.value })} placeholder={t('fld.mat_ph_name')} />
        {/* Khối lượng là số thật trên dòng yêu cầu vật tư (v2), không còn là
            ghi chú tự do của danh mục dẹt cũ. */}
        <label className="field-label" htmlFor="field-material-qty">{t('fld.material_qty')}</label>
        <input id="field-material-qty" className="field-input" type="number" value={form.qty} onChange={e => setForm({ ...form, qty: e.target.value })} placeholder={t('fld.ph_qty')} />
        <button className="field-button" style={{ marginTop: 12 }} onClick={add} disabled={busy}>
          <ICON.plus size={14} />{busy ? t('fld.busy_saving') : t('fld.sec_material')}
        </button>
        {!loading && items.length > 0 && (
          <ul className="field-list" style={{ marginTop: 12 }}>
            {items.slice(0, 3).map(m => (
              <li key={m.id}>
                <div>
                  <div className="label">{m.code}</div>
                  <div className="meta">{statusLabel(m.status)}{m.note ? ` · ${m.note}` : ''}</div>
                </div>
                <span className="v">{m.line_count ?? ''}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="empty" style={{ marginTop: 16, fontSize: 11 }}>{t('fld.material_submittal_note')}</p>
      </div>
    </div>
  );
}

export function FieldManpower() {
  useLang(); // nhãn đổi theo nút [VI|EN] khi đang mở
  // T35: MỘT picker ở shell — form dùng context chung, không select thứ hai.
  const [projectId] = useProjectSelection();

  const [form, setForm] = useState({ role_name: '', headcount: '', kind: 'labor' });
  const [busy, setBusy] = useState(false);

  const resource = useAsyncResource(projectId || null, async () => {
    const report = await daily.today(projectId);
    if (!report) return [];
    const full = await daily.get(report.id);
    return Array.isArray(full.manpower) ? full.manpower : [];
  }, []);
  const teams = resource.data, loading = resource.loading, reload = resource.reload;

  async function add() {
    if (!projectId) { toast.error(t('fld.pick_project')); return; }
    if (!form.role_name.trim() || !form.headcount) { toast.error(t(form.kind === 'equipment' ? 'fld.err_equip_required' : 'fld.err_team_required')); return; }
    setBusy(true);
    try {
      const rep = await daily.ensureToday(projectId);
      await daily.addManpower(rep.id, { role_name_vi: form.role_name.trim(), headcount: Number(form.headcount), kind: form.kind });
      setForm({ role_name: '', headcount: '', kind: form.kind });
      await reload(projectId);
      toast.success(form.kind === 'equipment' ? t('fld.toast_equip') : t('fld.toast_team'));
    } catch (e) { toast.error(t('fld.err_generic') + e.message); } finally { setBusy(false); }
  }

  return (
    <div>
      <div className="field-card">
        <h2>{t('fld.h2_manpower')}</h2>
        <p style={{ color: 'var(--c-text-2)', fontSize: 12, marginBottom: 12 }}>{t('fld.sec_workforce')}</p>
        <div className="field-stat"><span className="k">{t('fld.sec_team_today')}</span><span className="v">{loading ? '...' : teams.length}</span></div>
        {/* T35: headcount NULL là chưa rõ — hiện lý do, không gộp thành 0. */}
        {!loading && teams.some((row) => row.headcount == null) && (
          <div className="field-stat"><span className="k">{t('mp.unavailable')}</span><span className="v">{teams.filter((row) => row.headcount == null).length}</span></div>
        )}
        <div className="field-stat"><span className="k">{t('fld.stat_total')}</span><span className="v">{teams.filter((t) => (t.kind || 'labor') === 'labor').reduce((s, t) => s + (Number(t.headcount) || 0), 0)}</span></div>
        <div className="field-stat"><span className="k">{t('fld.stat_total_equip')}</span><span className="v">{teams.filter((t) => t.kind === 'equipment').reduce((s, t) => s + (Number(t.headcount) || 0), 0)}</span></div>
        <label className="field-label" htmlFor="field-manpower-kind">{t('fld.lbl_type')}</label>
        <select id="field-manpower-kind" className="field-input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
          <option value="labor">{t('fld.lbl_labour')}</option>
          <option value="equipment">{t('fld.lbl_equipment')}</option>
        </select>
        <label className="field-label" htmlFor="field-manpower-role">{form.kind === 'equipment' ? t('fld.lbl_equip') : t('fld.lbl_team')}</label>
        <input id="field-manpower-role" className="field-input" value={form.role_name} onChange={e => setForm({ ...form, role_name: e.target.value })} placeholder={form.kind === 'equipment' ? t('fld.lbl_equip_ph') : t('fld.lbl_team_ph')} />
        <label className="field-label" htmlFor="field-manpower-headcount">{t('fld.lbl_headcount', { unit: form.kind === 'equipment' ? t('fld.unit_machines') : t('fld.unit_people') })}</label>
        <input id="field-manpower-headcount" className="field-input" type="number" value={form.headcount} onChange={e => setForm({ ...form, headcount: e.target.value })} placeholder={t('fld.ph_headcount')} />
        <button className="field-button" style={{ marginTop: 12 }} onClick={add} disabled={busy}>
          <ICON.plus size={14} />{busy ? t('fld.busy_adding') : t('fld.btn_add_team')}
        </button>
        {!loading && teams.length > 0 && (
          <ul className="field-list" style={{ marginTop: 12 }}>
            {/* Tham số callback ĐỪNG đặt tên là `t`: nó che hàm `t()` dịch của
                i18n, và `t('…')` bên trong sẽ gọi lên object của dòng này →
                `TypeError: t is not a function`. Đã mắc lỗi này ở `Materials.jsx`
                và `Ops.jsx`; xem `scripts/check-i18n-shadow.mjs`. */}
            {teams.slice(0, 5).map((team) => (
              <li key={team.id}>
                <div>
                  <div className="label">{team.role_name_vi || team.role_code}</div>
                  <div className="meta">{(team.kind || 'labor') === 'equipment' ? t('fld.lbl_equipment') : t('fld.lbl_labour')} · {team.notes || ''}</div>
                </div>
                <span className="v">{team.headcount == null ? t('mp.unavailable') : <>{team.headcount} {(team.kind || 'labor') === 'equipment' ? t('fld.unit_machines') : t('fld.unit_people')}</>}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// ===== Issue / Photo (mục 6.5) =====
export function FieldIssue() {
  useLang(); // nhãn đổi theo nút [VI|EN] khi đang mở
  // T35: MỘT picker ở shell — form dùng context chung, không select thứ hai.
  const [projectId] = useProjectSelection();
  const [issue,setIssue]=useState({title:'',body:'',severity:'NORMAL'});
  // idle → (lưu) saved → (sửa tiếp) dirty. Nhãn "đã lưu" chỉ đúng với nội dung
  // vừa gửi; sửa bất kỳ ô nào sau đó phải chuyển sang "chưa lưu", nếu không
  // người dùng tưởng thay đổi mới đã lên server.
  const [saveState,setSaveState]=useState('idle');
  const [saving,setSaving]=useState(false),[saveError,setSaveError]=useState('');
  const [uploading, setUploading] = useState(false);
  const [photoPickError, setPhotoPickError] = useState(false);
  const markDirty = () => setSaveState((state) => state === 'saved' ? 'dirty' : state);
  const resource = useAsyncResource(projectId || null, async () => {
    const [rows, images] = await Promise.all([issuesApi.list(projectId),
      daily.today(projectId).then(report => report ? daily.listPhotos(report.id) : []).catch(() => [])]);
    return { items: Array.isArray(rows) ? rows.slice(0, 5) : [], photos: Array.isArray(images) ? images : [] };
  }, { items: [], photos: [] });
  const { items, photos } = resource.data;
  const loading = resource.loading;
  const setItems = update => resource.setData(current => ({ ...current, items: typeof update === 'function' ? update(current.items) : update }));
  const setPhotos = photos => resource.setData(current => ({ ...current, photos }));

  async function saveIssue(event){event.preventDefault();setSaving(true);setSaveError('');setSaveState('idle');try{const created=await issuesApi.create({project_id:Number(projectId),title:issue.title.trim(),body:issue.body.trim(),severity:issue.severity});setItems(current=>[created,...current].slice(0,5));setIssue({title:'',body:'',severity:'NORMAL'});setSaveState('saved');}catch(e){setSaveError(e.message);}finally{setSaving(false);}}
  async function onPhoto(e) {
    const files = Array.from(e.target.files || []);
    if (!files.length || !projectId) return;
    setUploading(true);
    try {
      const rep = await daily.ensureToday(projectId);
      const r = await daily.uploadPhotos(rep.id, files);
      if (r.error) throw new Error(r.error);
      const list = await daily.listPhotos(rep.id);
      setPhotos(Array.isArray(list) ? list : []);
      toast.success(t('fld.toast_photo_uploaded', { n: files.length }));
    } catch (err) { toast.error(t('fld.err_generic') + err.message); } finally { setUploading(false); e.target.value = ''; }
  }

  return (
    <div>
      <div className="field-card">
        <h2>{t('fs.issue_photo')}</h2>
        <form onSubmit={saveIssue}>
          <label className="field-label" htmlFor="field-issue-title">{t('mobile.issue_title')}</label><input id="field-issue-title" data-testid="field-issue-title" className="field-input" required maxLength={500} value={issue.title} onChange={e=>{markDirty();setIssue({...issue,title:e.target.value});}}/>
          <label className="field-label" htmlFor="field-issue-body">{t('mobile.issue_body')}</label><textarea id="field-issue-body" data-testid="field-issue-body" className="field-input" rows={4} maxLength={5000} value={issue.body} onChange={e=>{markDirty();setIssue({...issue,body:e.target.value});}}/>
          <label className="field-label" htmlFor="field-issue-severity">{t('mobile.severity')}</label><select id="field-issue-severity" className="field-input" value={issue.severity} onChange={e=>{markDirty();setIssue({...issue,severity:e.target.value});}}>{['NORMAL','HIGH','CRITICAL'].map(value=><option key={value} value={value}>{t(`mobile.${value}`)}</option>)}</select>
          <button className="field-button" data-testid="field-issue-save" disabled={saving||!projectId||!issue.title.trim()}>{t('mobile.save_issue')}</button>
          {saveError&&<p role="alert">{saveError}</p>}
          {saveState==='saved'&&<p role="status" data-testid="field-issue-saved">{t('mobile.issue_saved')}</p>}
          {saveState==='dirty'&&<p role="status" data-testid="field-issue-unsaved">{t('mobile.issue_unsaved')}</p>}
        </form>
        <p style={{ color: 'var(--c-text-2)', fontSize: 12, marginBottom: 12 }}>{t('fld.photo_hint')}</p>
        <div className="field-stat"><span className="k">{t('fs.issues_open')}</span><span className="v">{loading ? '...' : items.length}</span></div>
        <div className="field-stat"><span className="k">{t('fld.sec_photo')}</span><span className="v">{photos.length}</span></div>
        {/* Chưa có dự án thì ảnh không có báo cáo nào để gắn: chặn trước khi mở
            hộp chọn file thay vì mở ra rồi im lặng bỏ qua file đã chọn. */}
        <label className="field-button" data-testid="field-photo-pick"
          title={!projectId ? t('fld.pick_project') : undefined}
          style={{ marginTop: 12, textAlign: 'center', cursor: projectId ? 'pointer' : 'not-allowed' }}
          onClick={(e) => { if (!projectId) { e.preventDefault(); setPhotoPickError(true); } }}>
          <ICON.camera size={14} />{uploading ? t('fld.busy_uploading') : t('fld.photo_pick')}
          {/* Không đặt `disabled` theo dự án: label chứa control disabled bị coi
              là disabled, và chặn mở picker đã do preventDefault ở trên lo. */}
          <input type="file" data-testid="field-photo-input" accept="image/*" multiple capture="environment"
            onChange={onPhoto} disabled={uploading} style={{ display: 'none' }} />
        </label>
        {!projectId && photoPickError && (
          <p role="alert" data-testid="field-photo-no-project" style={{ color: 'var(--c-behind)', fontSize: 12 }}>
            {t('fld.pick_project')}
          </p>
        )}
        {photos.length > 0 && (
          <ul className="field-list" style={{ marginTop: 12 }}>
            {photos.slice(0, 5).map(p => (
              <li key={p.id}>
                <div>
                  <div className="label" style={{ fontSize: 12 }}>{p.file_name}</div>
                  <div className="meta">{p.uploaded_at ? formatApiDate(p.uploaded_at) : ''}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
        {!loading && items.length > 0 && (
          <ul className="field-list" style={{ marginTop: 12 }}>
            {items.slice(0, 3).map(it => (
              <li key={it.id}>
                <div>
                  <div className="label">{it.title}</div>
                  <div className="meta">{mappedLabel(ISSUE_SEVERITY_KEY, it.severity)} · {mappedLabel(ISSUE_STATUS_KEY, it.status)}</div>
                </div>
                <span className="badge" style={{ fontSize: 10 }}>{mappedLabel(ISSUE_SEVERITY_KEY, it.severity)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function FieldReview() {
  useLang(); // nhãn đổi theo nút [VI|EN] khi đang mở
  const { id } = useParams();
  const nav = useNavigate();
  // T35: context đọc-không-ghi — báo cáo mở theo id phải thuộc đúng dự án đang
  // chọn; lệch là banner chặn nhầm lẫn, không render nội dung lẫn lộn.
  const [contextProject] = useProjectSelection();

  const validId = /^\d+$/.test(String(id || ''));
  const resource = useAsyncResource(validId ? id : null, () => daily.get(id));
  const report = resource.data, loading = resource.loading, setReloadKey = resource.reload;
  // Phân loại lỗi bằng cấu trúc, không bằng cách dò chữ trong thông điệp đã dịch:
  // bản cũ so regex với chính câu tiếng Việt nên ở chế độ EN nút "Thử lại" biến mất.
  const errorKind = !validId ? 'bad_id' : resource.error ? (resource.error.status === 404 ? 'gone' : 'load') : null;
  const error = errorKind === 'bad_id' ? t('fld.err_bad_report_id')
    : errorKind === 'gone' ? t('fld.err_report_gone')
      : errorKind === 'load' ? t('fld.err_report_load') + resource.error.message : null;

  if (loading) return <div className="field-card" aria-live="polite">{t('fld.loading_report')}</div>;
  if (!report) {
    const canRetry = errorKind === 'load';
    return (
      <div className="field-card" role="alert">
        <h2>{t('fld.no_report_title')}</h2>
        <p style={{ color: 'var(--c-text-2)', fontSize: 12, marginBottom: 12 }}>
          {error || t('fld.no_report_body', { id })}
        </p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="field-button" onClick={() => nav('/field/daily-report')}>{t('fld.open_today_report')}</button>
          <button className="field-button secondary" onClick={() => nav('/field')}>{t('fld.back_to_site')}</button>
          {canRetry && (
            <button className="field-button secondary" onClick={() => setReloadKey((value) => value + 1)}>{t('fld.retry')}</button>
          )}
        </div>
      </div>
    );
  }

  const labor = (report.manpower || []).filter((row) => (row.kind || 'labor') === 'labor');
  const equipment = (report.manpower || []).filter((row) => row.kind === 'equipment');
  // API trả `notes`; `note` là tên cũ của vài payload. Đọc cái có dữ liệu.
  const reportNote = report.notes || report.note;
  // T35: báo cáo thuộc dự án khác với context đang chọn → banner, không render lẫn.
  const projectMismatch = contextProject != null && contextProject !== ''
    && report.project_id != null && Number(report.project_id) !== Number(contextProject);
  return (
    <div>
      <div className="field-card">
        <h2>{t('fh.daily_report')} {formatApiDay(report.report_date)}</h2>
        <p style={{ color: 'var(--c-text-2)', fontSize: 12, marginBottom: 12 }}>{t('fld.lbl_project')}: <code>#{report.project_id}</code></p>
        {projectMismatch && (
          <p role="alert" data-testid="field-review-mismatch" style={{ color: 'var(--c-behind)', fontSize: 12, marginBottom: 12 }}>
            {t('fld.record_mismatch', { report: report.project_id, selected: contextProject })}
          </p>
        )}
        <p style={{ color: 'var(--c-text-2)', fontSize: 12, marginBottom: 12 }}>{t('fld.real_record')}</p>
        <div style={{ padding: 12, background: 'var(--c-surface-2)', border: '1px solid var(--c-border)', borderRadius: 6, marginBottom: 12 }}>
          <div className="field-stat"><span className="k">{t('fld.lbl_status')}</span><span className="v"><span className={`badge ${workflowClass(report.status)}`}>{statusLabel(report.status)}</span></span></div>
          <div className="field-stat"><span className="k">{t('fld.lbl_labour')}</span><span className="v">{labor.reduce((s, row) => s + Number(row.headcount || 0), 0)} {t('fld.unit_people')}</span></div>
          <div className="field-stat"><span className="k">{t('fld.lbl_equipment')}</span><span className="v">{equipment.reduce((s, row) => s + Number(row.headcount || 0), 0)} {t('fld.unit_machines')}</span></div>
          <div className="field-stat"><span className="k">{t('fld.lbl_photos')}</span><span className="v">{(report.photos || []).length}</span></div>
        </div>
        {/* Điều kiện hiện bám đúng giá trị đem hiện — bản cũ kiểm `note` rồi
            render `notes`, nên báo cáo chỉ có `notes` không bao giờ hiện. */}
        {reportNote && <p data-testid="field-review-notes" style={{ whiteSpace: 'pre-wrap', marginBottom: 12 }}>{reportNote}</p>}
        <button className="field-button secondary" onClick={() => nav('/field')}><ICON.back size={14} />{t('fld.btn_back_plain')}</button>
      </div>
    </div>
  );
}
