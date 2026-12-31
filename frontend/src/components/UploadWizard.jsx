import { useAsyncResource } from '../hooks/useAsyncResource.js';
//   1. Upload file (POST /api/upload, returns upload_id)
//   2. Configure: project_id, zone_id, doc_type (POST /api/upload/:id/configure)
//   3. Preview: hiển thị parsed rows (từ response configure)
//   4. Commit: insert vào DB (POST /api/upload/:id/commit)
//
// Props: open, onClose, onDone (callback khi commit xong), defaultProjectId (optional)
import { useState, useEffect, useCallback, useId, useRef } from 'react';
import { Link } from 'react-router-dom';
import Modal from './Modal.jsx';
import LineageView from './LineageView.jsx';
import { authorizedFetch, getUser, uploads, projects as apiProjects } from '../api/index.js';
import { toast } from './toast.js';
import { pillarTargetsForDocType } from '../utils/source-download.js';
import { t, useLang } from '../i18n/index.js';

function steps() {
  return [t('up.step_upload'), t('up.step_configure'), t('up.preview'), t('up.done')];
}

export default function UploadWizard({ open, onClose, onDone, defaultProjectId, defaultDocType = '', startBulk }) {
  const titleId = useId();
  const formUid = useId();
  const projectSelectId = `${formUid}-project`;
  const zoneSelectId = `${formUid}-zone`;
  const docTypeSelectId = `${formUid}-doc-type`;
  useLang(); // nhãn trong wizard phải đổi theo nút [VI|EN] khi đang mở
  const me = getUser();
  const viewerRole = String(me?.role || '').toLowerCase();
  const canCreateProject = !me || ['admin', 'pm'].includes(viewerRole);
  // routes/wizard.js:418 của zone là requireRole('admin','pm') — 'site' thấy nút
  // nhưng bấm là 403, nên đừng mời họ vào.
  const canCreateZone = !me || ['admin', 'pm'].includes(viewerRole);
  const [step, setStep] = useState(0);
  const [file, setFile] = useState(null);
  const fileInputRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [uploadId, setUploadId] = useState(null);
  const [uploadConflict, setUploadConflict] = useState('');

  // Bulk intake: multi-file / folder / zip (each staged individually server-side)
  const [bulkMode, setBulkMode] = useState(!!startBulk);
  const [bulkFiles, setBulkFiles] = useState([]); // [{ id, file, rel, state: 'queued'|'uploading'|'done'|'error', upload_id, error }]
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkResult, setBulkResult] = useState(null); // zip batch summary
  // Dòng trong bulkFiles phải có danh tính ổn định: cập nhật theo tham chiếu
  // object (`p === item`) hỏng ngay sau lần đầu — updater tạo object mới nên lần
  // cập nhật kế tiếp không còn khớp, dòng kẹt "uploading" vĩnh viễn.
  const bulkSeq = useRef(0);
  const nextBulkId = () => `bulk-${++bulkSeq.current}`;

  // Step 2 state
  const [projects, setProjects] = useState([]);
  const [docTypes, setDocTypes] = useState([]);
  const [projectChoice, setProjectChoice] = useState(null);
  const projectId = projectChoice ?? (defaultProjectId ? String(defaultProjectId) : '');
  const [zoneId, setZoneId] = useState('');
  const [manualDocType, setDocType] = useState('');
  const {data: zones, setData: setZones} = useAsyncResource(projectId || null, async () => {
    try {return await apiProjects.zones(projectId);} catch {return [];}
  }, []);

  // New project / new zone inline forms
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newZoneOpen, setNewZoneOpen] = useState(false);
  const [newProject, setNewProject] = useState({ code: '', name_vi: '', package: 'MEP' });
  const [newZone, setNewZone] = useState({ code: '', name_vi: '' });

  // Step 3 state
  const [preview, setPreview] = useState(null);
  const [configuring, setConfiguring] = useState(false);
  const [profile, setProfile] = useState(null);
  const [profiling, setProfiling] = useState(false);

  // Step 4 state
  const [result, setResult] = useState(null);
  const [committing, setCommitting] = useState(false);
  const [commitLineage, setCommitLineage] = useState(null);
  // Lineage sau commit là fetch phụ: đổi file/đóng wizard thì bỏ kết quả cũ.
  const lineageSeq = useRef(0);

  // Load projects + doc types on mount
  useEffect(() => {
    if (!open) return;
    apiProjects.list().then(setProjects).catch(e => toast.error(t('up.err_projects') + e.message));
    uploads.wizard.docTypes().then(setDocTypes).catch(e => toast.error(t('up.err_doctypes') + e.message));
    // Auto-detect doc type from filename
  }, [open]);

  // Reset on close.
  // P2-11: the 300ms reset was fire-and-forget — a rapid close→reopen inside
  // the window wiped the fresh session's state (stale reset). The timer is
  // now cancelled on reopen/unmount.
  useEffect(() => {
    if (!open) {
      const t = setTimeout(() => {
        lineageSeq.current += 1;
        setStep(0); setFile(null); setUploadId(null); setUploadConflict('');
        setBulkMode(!!startBulk); setBulkFiles([]); setBulkResult(null); setBulkBusy(false);
        setProjectChoice(null); setZoneId(''); setDocType('');
        setPreview(null); setResult(null); setProfile(null); setCommitLineage(null);
        setNewProjectOpen(false); setNewZoneOpen(false);
        setNewProject({ code: '', name_vi: '', package: 'MEP' });
        setNewZone({ code: '', name_vi: '' });
      }, 300);
      return () => clearTimeout(t);
    }
  }, [open, defaultProjectId, startBulk]);

  // Auto-suggest doc_type from filename (diacritic-insensitive + _/- normalized).
  const guessedDocType = (() => {
    if (!file) return '';
    const isCsvFile = /\.csv$/i.test(file.name);
    if (isCsvFile) {
      return docTypes.find(d => d.id === 'work_management')?.id || '';
    }
    const fn = String(file.name || '')
      .toLowerCase()
      .replace(/[_\-.,+()[\]{}#]+/g, ' ')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/\s+/g, ' ')
      .trim();
    const tok = (word) => new RegExp(`(^|[^a-z0-9])${word}($|[^a-z0-9])`).test(fn);
    // S&P / AP supplier-payment files take priority over material_supply & AR.
    if (/s\s*&\s*p|supplier.*pay|cong no.*ncc|thanh toan.*ncc|\bncc\s+ap\b/.test(fn)) {
      const sp = docTypes.find(d => d.id === 'supplier_payment');
      if (sp) return sp.id;
    }
    const guess = docTypes.find(d => {
      const id = d.id.toLowerCase();
      if (id === 'payment_ar' && (fn.includes('bai tram') || tok('mpm') || tok('hstt') || tok('ipc') || fn.includes('phai thu') || fn.includes('cong no') || tok('ar'))) return true;
      if (id === 'shop_drawing' && (fn.includes('shop') || tok('bql') || tok('shd'))) return true;
      if (id === 'construction_schedule' && (tok('td') || fn.includes('tien do') || fn.includes('schedule') || fn.includes('primavera') || tok('csp'))) return true;
      if (id === 'material_supply' && (fn.includes('vat tu') || tok('msa'))) return true;
      if (id === 'rfa_log' && (tok('mcr') || tok('rfa') || tok('rfi') || fn.includes('duyet khac'))) return true;
      if (id === 'work_breakdown' && fn.includes('so do cay')) return true;
      if (id === 'daily_report' && (fn.includes('bao cao') || fn.includes('nhat ky') || fn.includes('daily'))) return true;
      if (id === 'business_process' && fn.includes('quy trinh')) return true;
      if (id === 'payment_progress' && fn.includes('thanh toan')) return true;
      if (id === 'subcontractor_directory' && fn.includes('thau phu')) return true;
      if (id === 'resource_directory' && fn.includes('nguon luc')) return true;
      return false;
    });
    return guess?.id || '';
  })();
  const isCsvSelected = Boolean(file && /\.csv$/i.test(file.name));
  const profileSuggestion = profile?.suggested_doc_type?.doc_type || '';
  const docType = manualDocType
    || (profile?.suggested_doc_type && ['high', 'medium'].includes(profile.suggested_doc_type.confidence) ? profileSuggestion : '')
    || guessedDocType
    || profileSuggestion
    || defaultDocType
    || '';

  const handleUpload = useCallback(async () => {
    if (!file) return;
    setUploading(true);
    setUploadConflict('');
    setProfile(null);
    setCommitLineage(null);
    try {
      const r = await uploads.upload(file);
      if (r.error) throw new Error(r.error);
      setUploadId(r.upload_id);
      setStep(1);
      setProfiling(true);
      try {
        const prof = await uploads.wizard.profile(r.upload_id);
        setProfile(prof);
      } catch {
        // Profiling is advisory; keep filename guess if endpoint fails.
      } finally {
        setProfiling(false);
      }
    } catch (e) {
      const msg = String(e?.message || '');
      if (e?.code === 'UPLOAD_ALREADY_COMMITTED' || /đã được nạp|trùng nội dung|already.*committed/i.test(msg)) {
        setUploadConflict(msg);
      }
      toast.error(t('up.err_upload') + msg);
    } finally {
      setUploading(false);
    }
  }, [file]);

  // Chọn file mới = phiên configure mới. Giữ doc type/zone của file trước là
  // gửi nhầm ingestor hoặc zone 404 mà người dùng không thấy mình đã chọn gì.
  const pickFile = useCallback((next) => {
    lineageSeq.current += 1;
    setFile(next || null);
    setUploadConflict('');
    setDocType('');
    setZoneId('');
    setUploadId(null);
    setPreview(null);
    setProfile(null);
    setResult(null);
    setCommitLineage(null);
  }, []);

  const collectFiles = useCallback((fileList) => {
    const arr = Array.from(fileList || []).map(f => ({
      id: nextBulkId(), file: f, rel: f.webkitRelativePath || f.name, state: 'queued', upload_id: null, error: null,
    }));
    setBulkFiles(arr);
    setBulkResult(null);
  }, []);

  // Chỉ dòng còn File gốc mới gửi lại được. Mục đến từ batch zip chỉ có
  // upload_id/relative_path (File đã tiêu thụ ở request zip) — đưa chúng vào
  // hàng đợi là gửi `null` lên server rồi báo lỗi khó hiểu.
  const resendable = bulkFiles.filter(f => f.file && (f.state === 'queued' || f.state === 'error'));

  const handleBulkUpload = useCallback(async () => {
    const queued = bulkFiles.filter(f => f.file && (f.state === 'queued' || f.state === 'error'));
    if (!queued.length) return;
    setBulkBusy(true);
    // bounded parallelism: 4 at a time
    const workers = [];
    const queue = [...queued];
    let done = 0; // đếm trực tiếp — bulkFiles trong closure là snapshot trước upload.
    const runOne = async () => {
      while (queue.length) {
        const item = queue.shift();
        setBulkFiles(prev => prev.map(p => p.id === item.id ? { ...p, state: 'uploading', error: null } : p));
        try {
          const r = await uploads.upload(item.file, null, { relativePath: item.rel });
          if (r.error || !r.upload_id) throw new Error(r.error || 'No upload_id');
          done++;
          setBulkFiles(prev => prev.map(p => p.id === item.id ? { ...p, state: 'done', upload_id: r.upload_id } : p));
        } catch (e) {
          setBulkFiles(prev => prev.map(p => p.id === item.id ? { ...p, state: 'error', error: e.message || t('up.st_error') } : p));
        }
      }
    };
    for (let i = 0; i < 4; i++) workers.push(runOne());
    await Promise.all(workers);
    setBulkBusy(false);
    if (done > 0) {
      toast.success(t('up.staged_done', { n: done }));
      if (onDone) onDone({ bulk: true });
    }
  }, [bulkFiles, onDone]);

  const handleZipUpload = useCallback(async (zipFile) => {
    if (!zipFile) return;
    setBulkBusy(true);
    try {
      const r = await uploads.batchZip(zipFile);
      if (r.error) throw new Error(r.error);
      setBulkResult(r);
      setBulkFiles((r.files || []).map(f => ({
        id: nextBulkId(), file: null, rel: f.relative_path, state: f.status === 'STAGED' ? 'done' : 'error',
        upload_id: f.upload_id, error: f.skip_reason,
      })));
      toast.success(t('up.zip_batch_toast', { staged: r.staged, skipped: r.skipped }));
      if (onDone) onDone({ bulk: true, batch: r });
    } catch (e) {
      toast.error(t('up.err_batch') + e.message);
    } finally {
      setBulkBusy(false);
    }
  }, [onDone]);

  const handleCreateProject = useCallback(async () => {
    if (!newProject.code) { toast.error(t('up.project_code_ph')); return; }
    try {
      const p = await uploads.createProject(newProject);
      setProjects(prev => [...prev, p]);
      setProjectChoice(String(p.id));
      setZoneId(''); // dự án mới ⇒ zone của dự án trước không còn hợp lệ
      setNewProjectOpen(false);
      setNewProject({ code: '', name_vi: '', package: 'MEP' });
      toast.success(t('up.project_created') + p.code);
    } catch (e) {
      toast.error(t('up.err_project') + e.message);
    }
  }, [newProject]);

  const handleCreateZone = useCallback(async () => {
    if (!newZone.code || !projectId) { toast.error(t('up.zone_hint')); return; }
    try {
      const z = await uploads.createZone(projectId, newZone);
      setZones(prev => [...prev, z]);
      setZoneId(z.id);
      setNewZoneOpen(false);
      setNewZone({ code: '', name_vi: '' });
      toast.success(t('up.zone_created') + z.code);
    } catch (e) {
      toast.error(t('up.err_zone') + e.message);
    }
  }, [newZone, projectId, setZones]);

  const handleConfigure = useCallback(async () => {
    if (!uploadId || !projectId || !docType) { toast.error(t('up.need_project_doctype')); return; }
    setConfiguring(true);
    try {
      const body = { project_id: Number(projectId), doc_type: docType };
      if (zoneId) body.zone_id = Number(zoneId);
      // Leaving Zone blank must NOT invent a zone code here. The wizard used to
      // send 'GEN-' + docType.slice(0,6), producing GEN-CONSTR / GEN-SHOP_D /
      // GEN-RFA_L, while the ingestors' own default is GEN-TD / GEN-SHOP /
      // GEN-MAT — so the same file landed in a different zone depending on
      // whether it came through this wizard or the review queue. Omitting the
      // field lets the ingestor apply its single default.
      const r = await uploads.wizard.configure(uploadId, body);
      if (r.error) throw new Error(r.error);
      setPreview(r);
      setStep(2);
    } catch (e) {
      toast.error(t('up.err_configure') + e.message);
    } finally {
      setConfiguring(false);
    }
  }, [uploadId, projectId, zoneId, docType]);

  const handleCommit = useCallback(async () => {
    if (!uploadId) return;
    setCommitting(true);
    try {
      const r = await uploads.wizard.commit(uploadId);
      if (r.error) throw new Error(r.error);
      setResult(r);
      setStep(3);
      const seq = ++lineageSeq.current;
      authorizedFetch(`/api/lineage/by-upload/${encodeURIComponent(uploadId)}`)
        .then((res) => res.json())
        .then((g) => { if (seq === lineageSeq.current && g?.nodes?.length) setCommitLineage(g); })
        .catch(() => {});
      toast.success(r.approval_required ? t('readiness.staged') : t('up.insert_rows', { n: r.ok || r.total?.ok || 0 }));
      // Don't auto-navigate — let user click "Đóng" to stay in control
    } catch (e) {
      toast.error(t('up.err_commit') + e.message);
    } finally {
      setCommitting(false);
    }
  }, [uploadId]);

  if (!open) return null;

  return (
    <Modal onClose={onClose} maxWidth={720} className="wizard-modal" backdropClassName="wizard-overlay" labelledBy={titleId}>
        <div className="wizard-header">
          <h2 id={titleId}>{t('up.btn_excel')}</h2>
          <button className="wizard-close" onClick={onClose} aria-label={t('up.close')}>✕</button>
        </div>

        <div className="wizard-steps">
          {steps().map((s, i) => (
            <div key={s} className={`wizard-step ${i === step ? 'active' : i < step ? 'done' : ''}`}>
              <div className="wizard-step-num">{i < step ? '✓' : i + 1}</div>
              <div className="wizard-step-label">{s}</div>
            </div>
          ))}
        </div>

        <div className="wizard-body">
          {step === 0 && (
            <div className="wizard-step-content">
              <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                <button data-testid="upload-single-mode" className={`btn ${!bulkMode ? '' : 'btn-secondary'}`} onClick={() => setBulkMode(false)}>{t('up.mode_single')}</button>
                <button data-testid="upload-bulk-mode" className={`btn ${bulkMode ? '' : 'btn-secondary'}`} onClick={() => setBulkMode(true)}>{t('up.multi_label')}</button>
              </div>
              {!bulkMode ? (
                <div className="wizard-dropzone-wrap">
                  <div className={`wizard-dropzone ${file ? 'has-file' : ''}`}
                role="button"
                tabIndex={0}
                aria-label={t('up.drag_drop')}
                onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); fileInputRef.current?.click(); } }}
                onDragOver={e => { e.preventDefault(); e.currentTarget.classList.add('drag-over'); }}
                onDragLeave={e => e.currentTarget.classList.remove('drag-over')}
                onDrop={e => {
                  e.preventDefault();
                  e.currentTarget.classList.remove('drag-over');
                  const f = e.dataTransfer.files[0];
                  if (f) pickFile(f);
                }}
                onClick={() => fileInputRef.current?.click()}
              >
                {file ? (
                  <div>
                    <div className="wizard-file-name">{file.name}</div>
                    <div className="wizard-file-size">{(file.size / 1024).toFixed(1)} KB</div>
                    <button className="btn-text" onClick={e => { e.stopPropagation(); pickFile(null); if (fileInputRef.current) fileInputRef.current.value = ''; }}>{t('up.pick_other')}</button>
                  </div>
                ) : (
                  <div>
                    <div className="wizard-dropzone-icon">📤</div>
                    <div>{t('up.drag_drop')}</div>
                    <div className="wizard-dropzone-hint">.xlsx, .xls, .csv</div>
                  </div>
                )}
                <input id="wizard-file-input" data-testid="wizard-file-input" type="file" ref={fileInputRef} accept=".xlsx,.xls,.csv" className="sr-only" onChange={e => {
                  const next = e.target.files?.[0] || null;
                  // Xoá value sau khi đọc: chọn lại CÙNG file thì trình duyệt không
                  // phát `change` nếu value không đổi, nên người dùng thấy như nút
                  // không có tác dụng.
                  e.target.value = '';
                  pickFile(next);
                }} />
              </div>
              {uploadConflict && (
                <div className="wizard-suggestion-card" data-testid="wizard-conflict-banner" style={{ marginTop: 10, padding: '8px 12px', borderRadius: 'var(--r-md)', border: '1px solid var(--c-watch)', background: 'var(--c-watch-bg)', fontSize: 12 }}>
                  <strong>{uploadConflict}</strong>
                  <div className="meta" style={{ marginTop: 4 }}>{t('up.conflict_hint')}</div>
                </div>
              )}
              </div>
              ) : (
              <div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                  <label className="btn btn-secondary" style={{ cursor: 'pointer' }}>{t('up.btn_pick_multi')}<input data-testid="bulk-file-input" type="file" multiple accept=".xlsx,.xls,.csv,.zip" className="sr-only" onChange={e => {
                      const list = Array.from(e.target.files || []);
                      e.target.value = '';
                      const zip = list.find(f => /\.zip$/i.test(f.name));
                      if (zip && list.length === 1) handleZipUpload(zip);
                      else collectFiles(list);
                    }} />
                  </label>
                  <label className="btn btn-secondary" style={{ cursor: 'pointer' }}>{t('up.pick_folder')}<input type="file" webkitdirectory="" directory="" className="sr-only" onChange={e => { collectFiles(e.target.files); e.target.value = ''; }} />
                  </label>
                  {bulkFiles.length > 0 && (
                    <button data-testid="bulk-stage" className="btn" onClick={handleBulkUpload} disabled={bulkBusy || resendable.length === 0} title={!bulkBusy && resendable.length === 0 ? t('up.reason_missing_step') : undefined}>
                      {bulkBusy ? t('up.busy_staging') : t('up.stage_files', { n: resendable.length })}
                    </button>
                  )}
                </div>
                {bulkResult && (
                  <div className="meta" style={{ marginBottom: 8 }}>
                    {t('up.zip_batch', { staged: bulkResult.staged, skipped: bulkResult.skipped, total: bulkResult.total })}
                  </div>
                )}
                {bulkFiles.length > 0 && (
                  <ul className="field-list" style={{ maxHeight: 220, overflow: 'auto' }}>
                    {bulkFiles.map(f => (
                      <li key={f.id} data-testid="bulk-file-row" data-state={f.state}>
                        <div>
                          <div className="label" style={{ fontSize: 11 }}>{f.rel}</div>
                          <div className="meta">{f.state === 'done' ? t('up.staged_id', { id: f.upload_id }) : f.state === 'error' ? (f.error || t('up.st_error')) : f.state === 'uploading' ? t('up.busy_uploading') : t('up.st_waiting_stage')}</div>
                        </div>
                        <span data-testid="bulk-file-state" className="badge" style={{ fontSize: 10 }}>{f.state}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {bulkFiles.length === 0 && !bulkResult && (
                  <div className="empty">{t('up.multi_help')}</div>
                )}
              </div>
              )}
            </div>
          )}

          {step === 1 && (
            <div className="wizard-step-content">
              <div className="wizard-field">
                <label htmlFor={projectSelectId}>{t('up.project_req')}</label>
                {!newProjectOpen ? (
                  <div className="wizard-field-row">
                    {/* Đổi dự án thì zone đang chọn thuộc dự án cũ: gửi kèm là
                        404 (hoặc tệ hơn, gắn file vào zone dự án khác). */}
                    <select id={projectSelectId} data-testid="wizard-project-select" value={projectId} onChange={e => { setProjectChoice(e.target.value); setZoneId(''); }}>
                      <option value="">{t('up.project_ph')}</option>
                      {projects.map(p => <option key={p.id} value={p.id}>{p.code} — {p.name_vi || p.code}</option>)}
                    </select>
                    {canCreateProject && <button className="btn-text" onClick={() => setNewProjectOpen(true)}>{t('up.btn_new')}</button>}
                  </div>
                ) : (
                  <div className="wizard-inline-form">
                    <input placeholder={t('up.project_code_example')} value={newProject.code} onChange={e => setNewProject({ ...newProject, code: e.target.value })} />
                    <input placeholder={t('up.zone_new_name')} value={newProject.name_vi} onChange={e => setNewProject({ ...newProject, name_vi: e.target.value })} />
                    <button className="btn-primary-sm" onClick={handleCreateProject}>{t('up.create')}</button>
                    <button className="btn-text" onClick={() => setNewProjectOpen(false)}>{t('up.btn_cancel')}</button>
                  </div>
                )}
              </div>

              <div className="wizard-field">
                <label htmlFor={zoneSelectId}>{t('g.zone')}</label>
                {!newZoneOpen ? (
                  <div className="wizard-field-row">
                    <select id={zoneSelectId} data-testid="wizard-zone-select" value={zoneId} onChange={e => setZoneId(e.target.value)} disabled={!projectId}>
                      <option value="">{t('up.zone_ph')}</option>
                      {zones.map(z => <option key={z.id} value={z.id}>{z.code} — {z.name_vi || z.name_en}</option>)}
                    </select>
                    {projectId && canCreateZone && <button className="btn-text" onClick={() => setNewZoneOpen(true)}>{t('up.btn_new')}</button>}
                  </div>
                ) : (
                  <div className="wizard-inline-form">
                    <input placeholder={t('up.zone_code_example')} value={newZone.code} onChange={e => setNewZone({ ...newZone, code: e.target.value })} />
                    <input placeholder={t('up.name_optional')} value={newZone.name_vi} onChange={e => setNewZone({ ...newZone, name_vi: e.target.value })} />
                    <button className="btn-primary-sm" onClick={handleCreateZone}>{t('up.create')}</button>
                    <button className="btn-text" onClick={() => setNewZoneOpen(false)}>{t('up.btn_cancel')}</button>
                  </div>
                )}
              </div>

              <div className="wizard-field">
                <label htmlFor={docTypeSelectId}>{t('up.doctype_req')}</label>
                <select id={docTypeSelectId} data-testid="doc-type-select" value={docType} onChange={e => setDocType(e.target.value)}>
                  <option value="">{t('up.doctype_ph')}</option>
                  {docTypes.map(d => <option key={d.id} value={d.id}>{d.label}</option>)}
                </select>
                {profiling && (
                  <div className="meta" role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
                    <span className="spinner" aria-hidden="true" />
                    {t('up.profiling')}
                  </div>
                )}
                {isCsvSelected && (
                  <div className="meta" data-testid="wizard-csv-notice" style={{ marginTop: 6, color: 'var(--c-watch)' }}>
                    {t('up.csv_generic_notice')}
                  </div>
                )}
                {profile?.suggested_doc_type && (
                  <div className="wizard-suggestion-card" data-testid="wizard-content-suggestion" style={{ marginTop: 8, padding: '8px 10px', borderRadius: 8, border: '1px solid var(--c-border)', background: 'var(--c-surface-2)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                    <div style={{ fontSize: 12 }}>
                      <strong>{t('up.profile_suggest_title')}:</strong>{' '}
                      <code>{profile.suggested_doc_type.doc_type}</code>
                      {profile.suggested_doc_type.reason ? <span className="meta"> · {profile.suggested_doc_type.reason}</span> : null}
                    </div>
                    {docType !== profile.suggested_doc_type.doc_type && (
                      <button type="button" className="btn btn-secondary btn-sm" data-testid="wizard-apply-suggestion"
                        onClick={() => setDocType(profile.suggested_doc_type.doc_type)}>
                        {t('up.profile_apply')}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {step === 2 && preview && (
            <div className="wizard-step-content">
              <div className="wizard-summary">
                <div className="wizard-summary-row"><span>{t('up.summary_project')}</span><strong>{preview.project?.code}</strong></div>
                {preview.zone && <div className="wizard-summary-row"><span>{t('up.summary_zone')}</span><strong>{preview.zone.code} {preview.zone_auto_created && t('up.zone_new')}</strong></div>}
                <div className="wizard-summary-row"><span>{t('up.type_label')}</span><strong>{preview.doc_type}</strong></div>
                <div className="wizard-summary-row"><span>{t('up.lbl_total_rows')}</span><strong>{preview.total_rows}</strong></div>
              </div>

              {profile?.sheets?.length > 0 && (
                <div className="wizard-preview-sheet" data-testid="wizard-schema-profile" style={{ marginBottom: 12 }}>
                  <div className="wizard-preview-sheet-name">{t('up.schema_profile_title')}</div>
                  {profile.sheets.slice(0, 2).map((sheetProf) => (
                    <div key={sheetProf.sheet} style={{ marginTop: 6 }}>
                      <div className="meta" style={{ marginBottom: 4 }}>{sheetProf.sheet} · {sheetProf.data_rows}</div>
                      <table className="wizard-preview-table">
                        <thead>
                          <tr>
                            <th scope="col">{t('up.schema_col_name')}</th>
                            <th scope="col">{t('up.schema_col_type')}</th>
                            <th scope="col">{t('up.schema_col_fill')}</th>
                            <th scope="col">{t('up.schema_col_sample')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {sheetProf.columns.slice(0, 8).map((col) => (
                            <tr key={col.index}>
                              <td><strong>{col.name}</strong></td>
                              <td><span className="badge">{t(`up.type_${col.inferred_type || 'text'}`)}</span></td>
                              <td>
                                <div className="wizard-fill-cell">
                                  <div className="wizard-fill-bar"><i style={{ width: `${Math.min(100, Math.max(0, Number(col.fill_rate) || 0))}%` }} /></div>
                                  <span>{col.fill_rate}%</span>
                                </div>
                              </td>
                              <td>{(col.sample || []).join(' · ')}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ))}
                </div>
              )}

              {preview.sheets?.map((s, i) => (
                <div key={`${s.sheet}-${i}`} className="wizard-preview-sheet">
                  <div className="wizard-preview-sheet-name">{s.sheet} <span className="badge">{t('up.sheet_rows', { n: s.row_count })}</span></div>
                  {s.sample?.length > 0 && (
                    <table className="wizard-preview-table">
                      <thead>
                        <tr>{Object.keys(s.sample[0]).filter(k => k !== 'rowIndex').map(k => <th scope="col" key={k}>{k}</th>)}</tr>
                      </thead>
                      <tbody>
                        {s.sample.map((r, ri) => (
                          <tr key={r.rowIndex != null ? `row-${r.rowIndex}` : `idx-${ri}`}>
                            {Object.keys(s.sample[0]).filter(k => k !== 'rowIndex').map(k => <td key={k}>{formatCell(r[k])}</td>)}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              ))}
            </div>
          )}

          {step === 3 && result && (() => {
            const pillarTargets = pillarTargetsForDocType(docType, projectId);
            return (
              <div className="wizard-step-content">
                <div className="wizard-result">
                  <div className={`wizard-result-icon ${result.status === 'SUCCESS' ? 'ok' : 'partial'}`}>
                    {result.status === 'SUCCESS' ? '✓' : '!'}
                  </div>
                  <h3>{result.approval_required ? t('readiness.staged') : result.status === 'SUCCESS' ? t('up.insert_ok') : t('up.done_with_errors')}</h3>
                  {result.approval_required && <Link to={`/hq/data-readiness?project=${projectId}`}>{t('readiness.review')}</Link>}
                  <div className="wizard-result-stats">
                    <div><strong>{result.ok ?? result.total?.ok ?? 0}</strong> {t('up.lbl_ok_rows')}</div>
                    <div><strong>{result.errors ?? result.total?.errors ?? 0}</strong> {t('up.lbl_bad_rows')}</div>
                    <div>{t('up.summary_zone')} <strong>{result.zone || t('g.no_data')}</strong></div>
                  </div>
                </div>
                {commitLineage?.nodes?.length > 0 && (
                  <div className="wizard-preview-sheet" data-testid="wizard-commit-lineage">
                    <div className="wizard-preview-sheet-name">{t('prov.lineage_modal_title')}</div>
                    <div style={{ padding: 10 }}>
                      <LineageView graph={commitLineage} height={180} />
                    </div>
                  </div>
                )}
                {pillarTargets.length > 0 && (
                  <div className="wizard-pillar-links" data-testid="wizard-pillar-links">
                    <div className="wizard-pillar-links-title">{t('prov.open_updated_pillars')}</div>
                    <div className="wizard-pillar-links-row">
                      {pillarTargets.map((item) => (
                        <Link key={item.to} className="btn btn-secondary btn-sm" to={item.to}>
                          {t(item.labelKey)} →
                        </Link>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </div>

        <div className="wizard-footer">
          {step > 0 && step < 3 && <button className="btn-secondary" onClick={() => setStep(s => s - 1)}>{t('up.back')}</button>}
          <div className="wizard-footer-spacer" />
          {step === 0 && !bulkMode && <button data-testid="wizard-upload" className="btn-primary" onClick={handleUpload} disabled={!file || uploading} title={!uploading && !file ? t('up.reason_missing_step') : undefined}>{uploading ? t('g.uploading') : t('up.btn_upload')}</button>}
          {step === 0 && bulkMode && <button className="btn-primary" onClick={onClose}>{t('up.finish_review')}</button>}
          {step === 1 && <button data-testid="wizard-configure" className="btn-primary" onClick={handleConfigure} disabled={!projectId || !docType || configuring} title={!configuring && (!projectId || !docType) ? t('up.reason_missing_step') : undefined}>{configuring ? t('up.busy_parsing') : t('up.preview_next')}</button>}
          {/* T39: khóa Hoàn tất khi thiếu dữ liệu — không POST commit 0 dòng. */}
          {step === 2 && <button data-testid="wizard-commit" className="btn-primary" onClick={handleCommit} disabled={committing || !(preview?.total_rows > 0)} title={!committing && !(preview?.total_rows > 0) ? t('up.preview_required') : undefined}>{committing ? t('up.busy_inserting') : t('up.confirm_insert')}</button>}
          {step === 3 && <button className="btn-primary" onClick={onClose}>{t('up.close')}</button>}
        </div>
    </Modal>
  );
}

function formatCell(v) {
  if (v == null) return '';
  if (typeof v === 'boolean') return v ? '✓' : '✗';
  if (typeof v === 'object') return JSON.stringify(v).slice(0, 30);
  const s = String(v);
  return s.length > 40 ? s.slice(0, 40) + '…' : s;
}
