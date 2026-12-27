import { useAsyncResource, useKeyedState } from '../hooks/useAsyncResource.js';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
// Báo cáo ngày hiện trường — một ngày làm việc không cần Excel.
// Bốn bước: thông tin chung → nhân lực/thiết bị → khối lượng → vật tư/an toàn.
// Mỗi dòng khối lượng tạo một `progress_entries` DRAFT ở server; trình báo cáo
// là trình các dòng, duyệt báo cáo là VERIFIED các dòng. Không có ô "% tự khai".
// Dùng chung cho /field/daily-report và /hq/daily-report (390px vẫn chạy).

import { useState, useEffect, useRef } from 'react';
import { daily, constructionProgress } from '../api/index.js';
import { toast } from './toast.js';
import { t, useLang } from '../i18n/index.js';
import { formatApiDay, localDay, todayLocal } from '../utils/datetime.js';

const STATUS_LABEL = (status) => `data.status.${status}`;
const ERROR_MESSAGE = (error) => (error?.message || '').slice(0, 300);

export default function DailyReportForm(props) {
  const [projectId] = useProjectSelection();
  return <DailyReportBody key={projectId} selectedProject={projectId} {...props}/>;
}
function DailyReportBody({ onSaved, selectedProject }) {
  useLang(); // form điền hằng ngày — đổi [VI|EN] phải thấy ngay
  const [reportDate, setReportDate] = useState(todayLocal());
  const reportResource = useAsyncResource(selectedProject || null, async () => {
    const report = await daily.today(selectedProject);
    return report ? daily.get(report.id) : null;
  });
  const currentReport = reportResource.data;
  const setCurrentReport = reportResource.setData;
  const loadingReport = reportResource.loading;
  const [header, setHeader] = useKeyedState(currentReport?.id ?? 'new', {
    weather: currentReport?.weather_am || currentReport?.weather || '', note: currentReport?.notes || '',
  });
  const { weather, note } = header;
  const setWeather = weather => setHeader(previous => ({ ...previous, weather }));
  const setNote = note => setHeader(previous => ({ ...previous, note }));
  const [saveState, setSaveState] = useKeyedState(currentReport?.id ?? 'new', 'idle');
  // Hai tab cùng sửa một báo cáo: API PATCH chưa có version/If-Match, nên trước
  // khi ghi phải so `updated_at` với bản đã nạp và CẢNH BÁO thay vì ghi đè.
  const [staleConflict, setStaleConflict] = useKeyedState(currentReport?.id ?? 'new', false);
  const lastServerVersion = useRef(null);
  useEffect(() => {
    // Chỉ đổi qua phản hồi của server (nạp/lưu) — đó là bản mới nhất đã thấy.
    lastServerVersion.current = currentReport?.updated_at || null;
  }, [currentReport?.id, currentReport?.updated_at]);
  const lastSaved = useRef({ reportId: null, weather: '', note: '' });

  // Nhân lực / thiết bị
  const [mpRole, setMpRole] = useState('');
  const [mpHeads, setMpHeads] = useState('');
  const [mpKind, setMpKind] = useState('labor');
  const [mpBusy, setMpBusy] = useState(false);

  // Khối lượng
  const [boqId, setBoqId] = useState('');
  const [activityId, setActivityId] = useState('');
  const [workQty, setWorkQty] = useState('');
  const [workNote, setWorkNote] = useState('');
  const [workBusy, setWorkBusy] = useState(false);

  // Vật tư
  const [matName, setMatName] = useState('');
  const [matCode, setMatCode] = useState('');
  const [matUnit, setMatUnit] = useState('');
  const [matQty, setMatQty] = useState('');
  const [matNote, setMatNote] = useState('');
  const [matBusy, setMatBusy] = useState(false);

  // An toàn / thông tin / kiến nghị
  const [safetyCategory, setSafetyCategory] = useState('');
  const [safetyDesc, setSafetyDesc] = useState('');
  const [safetyBusy, setSafetyBusy] = useState(false);
  const [infoCategory, setInfoCategory] = useState('');
  const [infoDesc, setInfoDesc] = useState('');
  const [infoBusy, setInfoBusy] = useState(false);
  const [recText, setRecText] = useState('');
  const [recBusy, setRecBusy] = useState(false);

  // Từ chối / huỷ
  const [reason, setReason] = useState('');
  const [transitionBusy, setTransitionBusy] = useState(false);

  // Ảnh
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef(null);
  const photoUrls = useRef([]);
  // URL sống theo ảnh đang hiện: thu hồi khi đổi ảnh hoặc rời màn. Hẹn giờ 10
  // phút như bản cũ sẽ làm ảnh đang xem bị hỏng giữa chừng.
  const revokeAllPhotos = () => {
    photoUrls.current.forEach((u) => { try { URL.revokeObjectURL(u); } catch {} });
    photoUrls.current = [];
  };
  useEffect(() => () => revokeAllPhotos(), []);

  const refresh = async (id = currentReport?.id) => {
    if (!id) return null;
    const full = await daily.get(id);
    setCurrentReport(full);
    return full;
  };

  useEffect(() => {
    if (reportResource.error) toast.error(t('dr.err_load_today') + reportResource.error.message);
  }, [reportResource.error]);

  // Tự lưu nháp: thêm/sửa/xoá dòng lưu ngay khi bấm; phần đầu báo cáo lưu sau
  // 1,2 giây ngừng gõ. Chỉ gửi khi báo cáo còn sửa được.
  //
  // Debounce phải FLUSH được: bấm Trình / rời trang ngay sau khi gõ mà không
  // chờ thì chữ vừa gõ mất, và request PATCH còn có thể chạy sau submit → 409.
  const pendingHeaderSave = useRef(null);
  useEffect(() => {
    if (!currentReport?.id || !currentReport.can_edit) { pendingHeaderSave.current = null; return undefined; }
    const saved = lastSaved.current.reportId === currentReport.id ? lastSaved.current : {
      weather: currentReport.weather_am || currentReport.weather || '', note: currentReport.notes || '',
    };
    if (weather === saved.weather && note === saved.note) { pendingHeaderSave.current = null; return undefined; }
    let active = true;
    const run = async () => {
      // Không xoá pending ở đầu: chỉ xoá khi lưu THÀNH CÔNG — lưu thất bại/xung
      // đột mà xoá thì lần Trình sau flush thấy "không còn gì nợ" và submit với
      // phần đầu chưa lưu (verify flush defect).
      try {
        // Đọc lại bản trên server trước khi ghi: tab khác đã lưu thì `updated_at`
        // đổi. Không có version trong PATCH nên đây là chốt tốt nhất không đổi
        // backend; ghi đè im lặng sẽ nuốt mất thay đổi của tab kia.
        // Chỉ bật "Đang lưu..." sau bước kiểm này: trong lúc đọc chưa có gì để
        // báo là đang ghi, và cửa sổ saving không dài thêm vì một lượt GET.
        const fresh = await daily.get(currentReport.id);
        if (lastServerVersion.current && fresh?.updated_at
          && fresh.updated_at !== lastServerVersion.current) {
          if (!active) return 'stale';
          setSaveState('idle');
          setStaleConflict(true);
          return 'stale';
        }
        setSaveState('saving');
        const updated = await daily.update(currentReport.id, { weather_am: weather, notes: note });
        // Ghi nhận đã lưu kể cả khi effect đã dọn: nội dung này thật sự đã lên server.
        lastSaved.current = { reportId: currentReport.id, weather, note };
        if (pendingHeaderSave.current?.run === run) pendingHeaderSave.current = null;
        // Effect đã dọn (người dùng gõ tiếp): lượt này lưu bản cũ, còn bản mới
        // đang chờ — trả 'superseded' để flush chạy nốt lượt mới thay vì submit.
        if (!active) return 'superseded';
        setCurrentReport((prev) => ({ ...prev, ...updated }));
        setSaveState('saved');
        return true;
      } catch (error) {
        if (!active) return false;
        setSaveState('idle');
        toast.error(t('fi.err_generic') + ERROR_MESSAGE(error));
        return false;
      }
    };
    const timer = setTimeout(run, 1200);
    pendingHeaderSave.current = { run, timer };
    return () => {
      active = false;
      clearTimeout(timer);
      // Không xoá pendingHeaderSave: nếu đây là unmount, effect dọn trang bên
      // dưới còn cần gửi nốt. Effect kế tiếp sẽ ghi đè nó.
    };
  }, [weather, note, currentReport, setCurrentReport, setSaveState, setStaleConflict]);

  const flushHeader = async () => {
    // Lặp tới khi không còn lượt lưu nào treo (gõ tiếp trong lúc flush tạo
    // lượt mới 'superseded' lượt cũ) — tối đa 3 vòng rồi trả kết quả cuối.
    for (let i = 0; i < 3; i += 1) {
      const pending = pendingHeaderSave.current;
      if (!pending) return true;
      clearTimeout(pending.timer);
      const result = await pending.run();
      if (result !== 'superseded') return result;
    }
    return false;
  };

  // Rời trang trong SPA = unmount: gửi nốt phần đầu còn nợ (fetch vẫn chạy tiếp).
  useEffect(() => () => {
    const pending = pendingHeaderSave.current;
    if (!pending) return;
    pendingHeaderSave.current = null;
    clearTimeout(pending.timer);
    pending.run();
  }, []);

  // Đóng tab / reload: fetch có thể bị cắt, nên vừa gửi vừa hỏi người dùng.
  useEffect(() => {
    const onBeforeUnload = (event) => {
      if (!pendingHeaderSave.current) return;
      pendingHeaderSave.current.run();
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // BOQ chỉ để chọn khi sửa được, nhưng vẫn phải NẠP khi báo cáo đã khoá: nếu
  // không, danh sách rỗng giả tạo và màn báo "Dự án chưa có BOQ" ngay trên một
  // báo cáo đã có dòng khối lượng gắn BOQ.
  const boqResource = useAsyncResource(selectedProject || null,
    async () => (await constructionProgress.listBoq(selectedProject)).rows || [], []);
  const boqList = boqResource.data, boqError = boqResource.error ? ERROR_MESSAGE(boqResource.error) : '';
  const activityResource = useAsyncResource(boqId && selectedProject ? `${selectedProject}:${boqId}` : null,
    async () => (await constructionProgress.listActivities(selectedProject, { boq_item_id: boqId })).rows || [], []);
  const activityList = activityResource.data;

  async function createReport() {
    if (!selectedProject) { toast.error(t('dr.pick_project')); return; }
    try {
      // Server tạo-or-trả-báo-cáo-cũ cho cùng ngày, im lặng bỏ weather/note vừa
      // nhập. Kiểm trước để mở báo cáo cũ kèm cảnh báo, không đè dữ liệu đã có.
      const list = await daily.reports(selectedProject);
      const existing = (Array.isArray(list) ? list : []).find((report) => localDay(report.report_date) === reportDate && report.status !== 'CLOSED');
      if (existing) {
        toast.error(t('dr.already_exists', { date: reportDate }));
        await refresh(existing.id);
        return;
      }
      const r = await daily.create(selectedProject, { report_date: reportDate, weather, note });
      const full = await refresh(r.id);
      if (full && (full.weather_am || full.weather || '') !== weather && weather) {
        toast.error(t('dr.already_exists', { date: reportDate }));
      }
      if (onSaved) onSaved(r);
    } catch {
      toast.error(t('dr.create_failed'));
    }
  }

  async function addManpower() {
    if (!currentReport) { toast.error(t('dr.create_first')); return; }
    const role_code = mpRole.trim();
    if (!role_code) { toast.error(t('dr.role_code_ph')); return; }
    if (String(mpHeads).trim() === '') { toast.error(t('dr.ask_headcount')); return; }
    const headcount = Number(mpHeads);
    if (!Number.isInteger(headcount) || headcount < 0 || headcount > 100000) { toast.error(t('mp.err_qty_range')); return; }
    setMpBusy(true);
    try {
      await daily.addManpower(currentReport.id, { role_code, headcount, kind: mpKind === 'equipment' ? 'equipment' : 'labor' });
      toast.success(t('dr.toast_added_manpower'));
      setMpRole(''); setMpHeads('');
      await refresh();
    } catch (error) {
      toast.error(t('dr.add_manpower_failed', { role: role_code, count: headcount }) + ' ' + ERROR_MESSAGE(error));
    } finally { setMpBusy(false); }
  }

  async function deleteManpower(logId) {
    try {
      await daily.deleteManpower(currentReport.id, logId);
      await refresh();
      toast.success(t('fi.deleted'));
    } catch (error) { toast.error(t('fi.err_generic') + ERROR_MESSAGE(error)); }
  }

  async function addWorkItem() {
    if (!boqId) { toast.error(t('fi.select_boq_required')); return; }
    const qty = Number(workQty);
    if (!Number.isFinite(qty) || qty <= 0) { toast.error(t('fi.qty_invalid')); return; }
    setWorkBusy(true);
    try {
      await daily.addWorkItem(currentReport.id, {
        boq_item_id: Number(boqId),
        activity_id: activityId ? Number(activityId) : null,
        qty,
        note: workNote || null,
      });
      setWorkQty(''); setWorkNote(''); setActivityId('');
      await refresh();
      toast.success(t('fi.work_item_saved'));
    } catch (error) {
      toast.error(t('fi.err_generic') + ERROR_MESSAGE(error));
    } finally { setWorkBusy(false); }
  }

  async function deleteWorkItem(itemId) {
    try {
      await daily.deleteWorkItem(currentReport.id, itemId);
      await refresh();
      toast.success(t('fi.deleted'));
    } catch (error) { toast.error(t('fi.err_generic') + ERROR_MESSAGE(error)); }
  }

  async function addMaterial() {
    if (!matName.trim() && !matCode.trim()) { toast.error(t('fi.material_name')); return; }
    const qty = Number(matQty);
    if (!Number.isFinite(qty) || qty <= 0) { toast.error(t('fi.qty_invalid')); return; }
    setMatBusy(true);
    try {
      await daily.addMaterial(currentReport.id, {
        material_code: matCode || null,
        name_vi: matName || null,
        unit: matUnit || null,
        quantity: qty,
        notes: matNote || null,
      });
      setMatName(''); setMatCode(''); setMatUnit(''); setMatQty(''); setMatNote('');
      await refresh();
      toast.success(t('fi.material_saved'));
    } catch (error) {
      toast.error(t('fi.err_generic') + ERROR_MESSAGE(error));
    } finally { setMatBusy(false); }
  }

  async function deleteMaterial(itemId) {
    try {
      await daily.deleteMaterial(currentReport.id, itemId);
      await refresh();
      toast.success(t('fi.deleted'));
    } catch (error) { toast.error(t('fi.err_generic') + ERROR_MESSAGE(error)); }
  }

  async function addSafety() {
    if (!safetyDesc.trim()) { toast.error(t('fi.safety_desc')); return; }
    setSafetyBusy(true);
    try {
      await daily.addSafety(currentReport.id, { category: safetyCategory || null, description: safetyDesc });
      setSafetyCategory(''); setSafetyDesc('');
      await refresh();
      toast.success(t('fi.safety_saved'));
    } catch (error) {
      toast.error(t('fi.err_generic') + ERROR_MESSAGE(error));
    } finally { setSafetyBusy(false); }
  }

  async function deleteSafety(itemId) {
    try {
      await daily.deleteSafety(currentReport.id, itemId);
      await refresh();
      toast.success(t('fi.deleted'));
    } catch (error) { toast.error(t('fi.err_generic') + ERROR_MESSAGE(error)); }
  }

  async function addInfo() {
    if (!infoDesc.trim()) { toast.error(t('fi.info_desc')); return; }
    setInfoBusy(true);
    try {
      await daily.addInfo(currentReport.id, { category: infoCategory || null, description: infoDesc });
      setInfoCategory(''); setInfoDesc('');
      await refresh();
      toast.success(t('fi.info_saved'));
    } catch (error) {
      toast.error(t('fi.err_generic') + ERROR_MESSAGE(error));
    } finally { setInfoBusy(false); }
  }

  async function deleteInfo(itemId) {
    try {
      await daily.deleteInfo(currentReport.id, itemId);
      await refresh();
      toast.success(t('fi.deleted'));
    } catch (error) { toast.error(t('fi.err_generic') + ERROR_MESSAGE(error)); }
  }

  async function addRecommendation() {
    if (!recText.trim()) { toast.error(t('fi.recommendation_text')); return; }
    setRecBusy(true);
    try {
      await daily.addRecommendation(currentReport.id, { text: recText });
      setRecText('');
      await refresh();
      toast.success(t('fi.recommendation_saved'));
    } catch (error) {
      toast.error(t('fi.err_generic') + ERROR_MESSAGE(error));
    } finally { setRecBusy(false); }
  }

  async function deleteRecommendation(itemId) {
    try {
      await daily.deleteRecommendation(currentReport.id, itemId);
      await refresh();
      toast.success(t('fi.deleted'));
    } catch (error) { toast.error(t('fi.err_generic') + ERROR_MESSAGE(error)); }
  }

  async function transition(kind) {
    if ((kind === 'reject' || kind === 'void') && !reason.trim()) {
      toast.error(t('fi.reason_required'));
      return;
    }
    // Gõ vào phần đầu rồi bấm Trình ngay: lưu nốt trước khi đổi trạng thái,
    // nếu không chữ vừa gõ mất và PATCH có thể chạy sau submit (409). Lưu
    // thất bại/xung đột thì KHÔNG submit — tránh nộp bản của tab kia.
    // Busy đặt TRƯỚC flush để double-click trong lúc flush không submit song song.
    setTransitionBusy(true);
    try {
      const flushed = await flushHeader();
      if (flushed === 'stale') { toast.error(t('dr.stale_conflict')); return; }
      if (!flushed) return;
      if (kind === 'submit') await daily.submit(currentReport.id);
      if (kind === 'approve') await daily.approve(currentReport.id);
      if (kind === 'reject') await daily.reject(currentReport.id, reason.trim());
      if (kind === 'void') await daily.void(currentReport.id, reason.trim());
      setReason('');
      await refresh();
      const key = { submit: 'fi.submitted', approve: 'fi.approved', reject: 'fi.rejected', void: 'fi.voided' }[kind];
      toast.success(t(key));
    } catch (error) {
      toast.error(t('fi.err_generic') + ERROR_MESSAGE(error));
    } finally { setTransitionBusy(false); }
  }

  const photoResource = useAsyncResource(currentReport?.id ?? null, async signal => {
    const list = await daily.listPhotos(currentReport.id);
    const withUrls = await Promise.all((Array.isArray(list) ? list : []).map(async p => {
      try { return { ...p, url: await daily.photoBlob(p.id) }; }
      catch { return { ...p, url: null }; }
    }));
    if (signal.aborted) {
      withUrls.forEach(p => { if (p.url) URL.revokeObjectURL(p.url); });
      return [];
    }
    revokeAllPhotos();
    withUrls.forEach(p => { if (p.url) photoUrls.current.push(p.url); });
    return withUrls;
  }, []);
  const photos = photoResource.data, photosError = Boolean(photoResource.error);
  const loadPhotos = photoResource.reload;

  async function handleFileSelect(e) {
    const files = Array.from(e.target.files || []);
    if (!files.length || !currentReport) return;
    setUploading(true);
    try {
      const result = await daily.uploadPhotos(currentReport.id, files);
      toast.success(t('fi.photos_uploaded', { count: result.count }));
      loadPhotos();
    } catch (err) {
      toast.error(t('dr.err_upload') + err.message);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  const editable = Boolean(currentReport?.can_edit);
  const workItems = currentReport?.items || [];
  const materials = currentReport?.materials || [];
  const manpower = currentReport?.manpower || [];
  const safety = currentReport?.safety || [];
  const infos = currentReport?.infos || [];
  const recommendations = currentReport?.recommendations || [];
  return (
    <div className="daily-report-form" data-testid="daily-form">
      <h3>{t('dr.h1')}</h3>

      {loadingReport ? <div className="form-step">{t('dr.busy_loading_today')}</div> : !currentReport ? (
        <div className="form-step">
          <label htmlFor="daily-report-date">{t('dr.lbl_date')}</label>
          <input id="daily-report-date" aria-label={t('dr.lbl_date')} type="date" value={reportDate} onChange={(e) => setReportDate(e.target.value)} />

          <label htmlFor="daily-report-weather">{t('dr.lbl_weather')}</label>
          <input id="daily-report-weather" aria-label={t('dr.lbl_weather')} value={weather} onChange={(e) => setWeather(e.target.value)} placeholder={t('dr.weather_ph')} />

          <label htmlFor="daily-report-note">{t('dr.lbl_note')}</label>
          <textarea id="daily-report-note" data-testid="daily-note" aria-label={t('dr.lbl_note')} value={note} onChange={(e) => setNote(e.target.value)} rows={3} />

          <button data-testid="daily-create" type="button" onClick={createReport} className="btn-primary">{t('dr.btn_create')}</button>
        </div>
      ) : (
        <div className="form-step">
          <div className="report-info">
            <strong>#{currentReport.id}</strong> — {formatApiDay(currentReport.report_date)}
            <span className={`status-badge ${currentReport.voided_at ? 'void' : String(currentReport.status).toLowerCase()}`} data-testid="daily-status">
              {currentReport.voided_at ? t('fi.voided_label') : t(STATUS_LABEL(currentReport.status))}
            </span>
            <button data-testid="daily-new-report" type="button" onClick={() => setCurrentReport(null)} className="btn-link">{t('dr.btn_create_new')}</button>
          </div>

          {!editable && (
            <div className="locked-banner" data-testid="daily-locked">{t('fi.locked')}</div>
          )}
          {staleConflict && (
            <div className="locked-banner" role="alert" data-testid="daily-stale-banner">
              {t('dr.stale_conflict')}{' '}
              <button type="button" className="btn-link" data-testid="daily-stale-reload"
                onClick={async () => {
                  // Nạp lại cả phần đầu đang gõ về bản server mới nhất và reset
                  // mốc đã lưu — nếu không autosave sẽ ghi đè tab đã thắng.
                  const full = await refresh();
                  if (full) {
                    const w = full.weather_am || full.weather || '';
                    const n = full.notes || '';
                    setWeather(w); setNote(n);
                    lastSaved.current = { reportId: full.id, weather: w, note: n };
                    lastServerVersion.current = full.updated_at || null;
                  }
                  setStaleConflict(false);
                }}>{t('opsui.retry')}</button>
            </div>
          )}

          {/* 1. Thông tin chung */}
          <section className="field-step" data-testid="field-step-info">
            <h4>{t('fi.step_info')}</h4>
            <div className="field-grid">
              <label>
                {t('dr.lbl_weather')}
                <input data-testid="daily-weather" value={weather} disabled={!editable}
                  onChange={(e) => setWeather(e.target.value)} placeholder={t('dr.weather_ph')} />
              </label>
              <label>
                {t('dr.lbl_note')}
                <textarea data-testid="daily-note-edit" value={note} disabled={!editable} rows={3}
                  onChange={(e) => setNote(e.target.value)} />
              </label>
            </div>
            {editable && saveState === 'saving' && (
              <div className="muted" data-testid="daily-saving">{t('fi.saving')}</div>
            )}
            {editable && saveState === 'saved' && (
              <div className="muted" data-testid="daily-save-state">{t('fi.saved')}</div>
            )}
          </section>

          {/* 2. Nhân lực & thiết bị */}
          <section className="field-step" data-testid="field-step-manpower">
            <h4>{t('fi.step_manpower')}</h4>
            {/* Báo cáo đã duyệt/huỷ: không hiện ô nhập đã khoá. Ô disabled trông
                y như ô sửa được nên người dùng gõ vào rồi tưởng app hỏng. */}
            {editable && <div className="field-inline">
              <input data-testid="daily-mp-role" aria-label={t('dr.role_code_ph')} value={mpRole}
                onChange={(e) => setMpRole(e.target.value)} placeholder={t('dr.role_code_ph')} disabled={!editable} />
              <input data-testid="daily-mp-heads" aria-label={t('dr.ask_headcount')} value={mpHeads}
                onChange={(e) => setMpHeads(e.target.value)} placeholder={t('dr.ask_headcount')}
                inputMode="numeric" disabled={!editable} />
              <select data-testid="daily-mp-kind" aria-label={t('mp.lbl_type')} value={mpKind}
                onChange={(e) => setMpKind(e.target.value)} disabled={!editable}>
                <option value="labor">{t('mp.lbl_workforce')}</option>
                <option value="equipment">{t('mp.lbl_equipment')}</option>
              </select>
              <button data-testid="daily-mp-add" type="button" onClick={addManpower} disabled={mpBusy}
                className="btn-secondary">{t('dr.btn_add_people')}</button>
            </div>}
            {manpower.length > 0 && (
              <ul className="line-list" data-testid="daily-manpower-list">
                {manpower.map((row) => (
                  <li key={row.id} className="line-row">
                    <span className="line-main">{row.role_name_vi || row.role_code}</span>
                    <span className="line-sub">{row.kind === 'equipment' ? t('mp.lbl_equipment') : t('mp.lbl_workforce')} · {row.headcount}</span>
                    {editable && <button type="button" className="btn btn-danger btn-sm" onClick={() => deleteManpower(row.id)}>{t('fi.delete')}</button>}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* 3. Khối lượng thi công */}
          <section className="field-step" data-testid="field-step-work">
            <h4>{t('fi.step_work')}</h4>
            {boqError && <div className="empty">{t('fi.boq_error')} {boqError}</div>}
            {!boqResource.loading && boqList.length === 0 && !boqError && editable && <div className="empty">{t('fi.no_boq')}</div>}
            {boqList.length > 0 && editable && (
              <div className="field-grid">
                <label>
                  {t('fi.work_item')}
                  <select data-testid="daily-work-boq" value={boqId} onChange={(e) => { setBoqId(e.target.value); setActivityId(''); }}>
                    <option value="">{t('fi.pick_boq')}</option>
                    {boqList.map((b) => (
                      <option key={b.id} value={b.id}>{b.code} — {b.description_vi || b.code}</option>
                    ))}
                  </select>
                </label>
                {activityList.length > 0 && (
                  <label>
                    {t('fi.activity')}
                    <select data-testid="daily-work-activity" value={activityId} onChange={(e) => setActivityId(e.target.value)}>
                      <option value="">{t('fi.activity_none')}</option>
                      {activityList.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name_vi || a.code}</option>)}
                    </select>
                  </label>
                )}
                <label>
                  {t('fi.qty')}
                  <input data-testid="daily-work-qty" value={workQty} inputMode="decimal"
                    onChange={(e) => setWorkQty(e.target.value)} placeholder="0" />
                </label>
                <label>
                  {t('fi.note')}
                  <input data-testid="daily-work-note" value={workNote} onChange={(e) => setWorkNote(e.target.value)} />
                </label>
                <button data-testid="daily-work-add" type="button" className="btn-primary" onClick={addWorkItem} disabled={workBusy}>
                  {t('fi.add_work')}
                </button>
              </div>
            )}
            {workItems.length === 0 ? (
              <div className="empty" data-testid="daily-work-empty">{t('fi.no_work')}</div>
            ) : (
              <ul className="line-list" data-testid="daily-work-list">
                {workItems.map((row) => (
                  <li key={row.id} className="line-row" data-testid="daily-work-row">
                    <span className="line-main">{row.boq_code || row.name_vi} · {Number(row.quantity ?? 0)} {row.unit || row.boq_unit || ''}</span>
                    <span className="line-sub">
                      {row.progress_status ? t(STATUS_LABEL(row.progress_status)) : t('fi.legacy_line')}
                      {row.notes ? ` · ${row.notes}` : ''}
                    </span>
                    {editable && <button type="button" className="btn btn-danger btn-sm" onClick={() => deleteWorkItem(row.id)}>{t('fi.delete')}</button>}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* 4. Vật tư, an toàn, thông tin, kiến nghị */}
          <section className="field-step" data-testid="field-step-extras">
            <h4>{t('fi.step_extras')}</h4>

            <h5>{t('fi.materials')}</h5>
            {editable && (
              <div className="field-grid">
                <label>{t('fi.material_code')}<input data-testid="daily-mat-code" value={matCode} onChange={(e) => setMatCode(e.target.value)} /></label>
                <label>{t('fi.material_name')}<input data-testid="daily-mat-name" value={matName} onChange={(e) => setMatName(e.target.value)} /></label>
                <label>{t('fi.unit')}<input data-testid="daily-mat-unit" value={matUnit} onChange={(e) => setMatUnit(e.target.value)} /></label>
                <label>{t('fi.quantity')}<input data-testid="daily-mat-qty" value={matQty} inputMode="decimal" onChange={(e) => setMatQty(e.target.value)} /></label>
                <label>{t('fi.note')}<input data-testid="daily-mat-note" value={matNote} onChange={(e) => setMatNote(e.target.value)} /></label>
                <button data-testid="daily-mat-add" type="button" className="btn-secondary" onClick={addMaterial} disabled={matBusy}>{t('fi.add_material')}</button>
              </div>
            )}
            {materials.length > 0 ? (
              <ul className="line-list" data-testid="daily-material-list">
                {materials.map((row) => (
                  <li key={row.id} className="line-row">
                    <span className="line-main">{row.name_vi || row.material_code} · {Number(row.quantity ?? 0)} {row.unit || ''}</span>
                    {row.notes && <span className="line-sub">{row.notes}</span>}
                    {editable && <button type="button" className="btn btn-danger btn-sm" onClick={() => deleteMaterial(row.id)}>{t('fi.delete')}</button>}
                  </li>
                ))}
              </ul>
            ) : (!editable && (
              <div className="empty" data-testid="daily-material-empty">{t('fi.none')}</div>
            ))}

            <h5>{t('fi.safety')}</h5>
            {editable && (
              <div className="field-grid">
                <label>{t('fi.category')}<input data-testid="daily-safety-category" value={safetyCategory} onChange={(e) => setSafetyCategory(e.target.value)} placeholder={t('fi.safety_category_ph')} /></label>
                <label>{t('fi.safety_desc')}<textarea data-testid="daily-safety-desc" value={safetyDesc} rows={2} onChange={(e) => setSafetyDesc(e.target.value)} /></label>
                <button data-testid="daily-safety-add" type="button" className="btn-secondary" onClick={addSafety} disabled={safetyBusy}>{t('fi.add_safety')}</button>
              </div>
            )}
            {safety.length > 0 ? (
              <ul className="line-list" data-testid="daily-safety-list">
                {safety.map((row) => (
                  <li key={row.id} className="line-row">
                    <span className="line-main">{row.description}</span>
                    {row.category && <span className="line-sub">{row.category}</span>}
                    {editable && <button type="button" className="btn btn-danger btn-sm" onClick={() => deleteSafety(row.id)}>{t('fi.delete')}</button>}
                  </li>
                ))}
              </ul>
            ) : (!editable && (
              <div className="empty" data-testid="daily-safety-empty">{t('fi.none')}</div>
            ))}

            <h5>{t('fi.info')}</h5>
            {editable && (
              <div className="field-grid">
                <label>{t('fi.category')}<input data-testid="daily-info-category" value={infoCategory} onChange={(e) => setInfoCategory(e.target.value)} /></label>
                <label>{t('fi.info_desc')}<textarea data-testid="daily-info-desc" value={infoDesc} rows={2} onChange={(e) => setInfoDesc(e.target.value)} /></label>
                <button data-testid="daily-info-add" type="button" className="btn-secondary" onClick={addInfo} disabled={infoBusy}>{t('fi.add_info')}</button>
              </div>
            )}
            {infos.length > 0 ? (
              <ul className="line-list" data-testid="daily-info-list">
                {infos.map((row) => (
                  <li key={row.id} className="line-row">
                    <span className="line-main">{row.description}</span>
                    {row.category && <span className="line-sub">{row.category}</span>}
                    {editable && <button type="button" className="btn btn-danger btn-sm" onClick={() => deleteInfo(row.id)}>{t('fi.delete')}</button>}
                  </li>
                ))}
              </ul>
            ) : (!editable && (
              <div className="empty" data-testid="daily-info-empty">{t('fi.none')}</div>
            ))}

            <h5>{t('fi.recommendation')}</h5>
            {editable && (
              <div className="field-grid">
                <label>{t('fi.recommendation_text')}<textarea data-testid="daily-rec-text" value={recText} rows={2} onChange={(e) => setRecText(e.target.value)} /></label>
                <button data-testid="daily-rec-add" type="button" className="btn-secondary" onClick={addRecommendation} disabled={recBusy}>{t('fi.add_recommendation')}</button>
              </div>
            )}
            {recommendations.length > 0 ? (
              <ul className="line-list" data-testid="daily-rec-list">
                {recommendations.map((row) => (
                  <li key={row.id} className="line-row">
                    <span className="line-main">{row.text}</span>
                    {editable && <button type="button" className="btn btn-danger btn-sm" onClick={() => deleteRecommendation(row.id)}>{t('fi.delete')}</button>}
                  </li>
                ))}
              </ul>
            ) : (!editable && (
              <div className="empty" data-testid="daily-rec-empty">{t('fi.none')}</div>
            ))}
          </section>

          {/* Ảnh */}
          <section className="field-step" data-testid="field-step-photos">
            <h4>{t('dr.lbl_photos')}</h4>
            {editable && (
              <>
                <input ref={fileInputRef} type="file" accept="image/*" multiple onChange={handleFileSelect} disabled={uploading} data-testid="daily-photo-input" />
                {uploading && <span>{t('dr.busy_uploading')}</span>}
              </>
            )}
            {photoResource.loading && <div role="status" data-testid="daily-photos-loading">{t('g.loading')}</div>}
            {photosError && <div className="empty u-txt-sm">{t('dr.photos_failed')}</div>}
            {photos.length > 0 && (
              <div className="photo-gallery">
                {photos.map((p) => (
                  p.url ? (
                    <a key={p.id} href={p.url} target="_blank" rel="noreferrer" className="photo-thumb">
                      <img src={p.url} alt={p.file_name} loading="lazy" />
                    </a>
                  ) : (
                    <div key={p.id} className="photo-thumb u-txt-xs">{p.file_name}</div>
                  )
                ))}
              </div>
            )}
          </section>

          {/* Trình / duyệt / từ chối / huỷ */}
          <section className="field-step action-row" data-testid="field-step-actions">
            <h4>{t('fi.actions')}</h4>
            {editable && (
              <button data-testid="daily-submit" type="button" className="btn-primary" onClick={() => transition('submit')} disabled={transitionBusy}>
                {t('fi.submit')}
              </button>
            )}
            {currentReport.can_approve && (
              <button data-testid="daily-approve" type="button" className="btn-primary" onClick={() => transition('approve')} disabled={transitionBusy}>
                {t('fi.approve')}
              </button>
            )}
            {currentReport.can_approve && (
              <>
                <input data-testid="daily-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('fi.reason_ph')} />
                <button data-testid="daily-reject" type="button" className="btn-secondary" onClick={() => transition('reject')} disabled={transitionBusy}>
                  {t('fi.reject')}
                </button>
              </>
            )}
            {currentReport.can_void && (
              <>
                {!currentReport.can_approve && (
                  <input data-testid="daily-void-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('fi.reason_ph')} />
                )}
                <button data-testid="daily-void" type="button" className="btn btn-danger" onClick={() => transition('void')} disabled={transitionBusy}>
                  {t('fi.void')}
                </button>
              </>
            )}
            {(currentReport.rejection_reason || currentReport.void_reason) && (
              <div className="muted" data-testid="daily-workflow-reason">
                {currentReport.void_reason ? `${t('fi.void_reason')}: ${currentReport.void_reason}` : `${t('fi.rejected_reason')}: ${currentReport.rejection_reason}`}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
