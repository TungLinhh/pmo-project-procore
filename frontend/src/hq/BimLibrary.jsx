import PageState from '../components/PageState.jsx';
import { Link } from 'react-router-dom';
import BackButton from '../components/BackButton.jsx';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
// BIM model library (Wave 3 C1): upload .ifc, version table
// with parsed storeys/spaces, zone link + suggestions, project quota display.
// BIM library + lightweight browser viewer.
// Enterprise-only ('bim-library'): backend 403s below Enterprise.
import { useEffect, useState } from 'react';
import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { authorizedFetch, projects, bim, getToken, request, defaultProjectId } from '../api/index.js';
import { toast } from '../components/toast.js';
import { ICON } from '../icons.jsx';
import { usePagination } from '../hooks/usePagination.js';
import TablePagination from '../components/TablePagination.jsx';
import { t, th, useLang } from '../i18n/index.js';

const authH = () => ({ Authorization: `Bearer ${getToken()}` });
const fmtMB = (b) => `${(Number(b) / 1048576).toFixed(1)} MB`;

export default function BimLibrary() {
  useLang(); // re-render table headers on VI/EN toggle
  const [allowed, setAllowed] = useState(null);
  const [loadError,setLoadError]=useState(null);
  const [reload,setReload]=useState(0);
  const [selectedProject, setSelectedProject] = useProjectSelection();
  const [file, setFile] = useState(null);
  const [zoneCode, setZoneCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState(null);
  const [suggest, setSuggest] = useState({}); // upload_id -> suggestions

  useEffect(() => {
    request('/me/entitlements')
      .then((j) => setAllowed(Array.isArray(j?.features) && j.features.includes('bim-library')))
      .catch(e => setLoadError(e));
    projects.list().then(list => {
      setSelectedProject((current) => current || defaultProjectId(list));
    }).catch(() => {});
  }, [reload, setSelectedProject]);

  const modelResource = useAsyncResource(allowed && selectedProject ? `${selectedProject}:${reload}` : null,
    async () => { const { rows, total } = await bim.listPage(selectedProject); return { models: rows, serverTotal: total }; },
    { models: [], serverTotal: null });
  const { models, serverTotal } = modelResource.data;
  const loading = modelResource.loading;
  function load() { setLoadError(null); modelResource.reload(); }

  const page = usePagination(models);
  const truncated = serverTotal != null && serverTotal > models.length;

  async function upload() {
    if (!file || !selectedProject) { toast.error(t('bim.need_project_file')); return; }
    setBusy(true);
    try {
      const r = await bim.upload(selectedProject, file, zoneCode.trim());
      if (r.error) throw new Error(r.error);
      const meta = typeof r.report_json === 'string' ? JSON.parse(r.report_json) : r.report_json;
      toast.success(t('bim.toast_saved', { name: r.original_filename, levels: (meta?.storeys || []).length }));
      setFile(null);
      setZoneCode('');
      load(selectedProject);
    } catch (e) { if (e.status===403 || e.status===404) setLoadError(e); else toast.error(t('bim.err_upload') + e.message); } finally { setBusy(false); }
  }

  async function downloadModel(m) {
    setDownloading(m.id);
    try {
      const r = await authorizedFetch(`/api/bim/models/${m.id}/download`, { headers: authH() });
      if (!r.ok) {
        const body = await r.json().catch(() => ({}));
        throw new Error(body.error || `HTTP ${r.status}`);
      }
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = m.original_filename || `bim-model-${m.id}.ifc`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      if (e.status===403 || e.status===404) setLoadError(e); else toast.error(t('bim.err_download') + e.message);
    } finally {
      setDownloading(null);
    }
  }

  async function showSuggestions(m) {
    try {
      const r = await bim.suggestions(m.id);
      if (r.error) throw new Error(r.error);
      setSuggest(prev => ({ ...prev, [m.id]: r.suggestions || [] }));
    } catch (e) { if (e.status===403 || e.status===404) setLoadError(e); else toast.error(t('bim.err_zone_suggest') + e.message); }
  }

  async function linkZone(m, zid) {
    try {
      const r = await bim.linkZone(m.id, zid);
      if (r.error) throw new Error(r.error);
      toast.success(t('bim.toast_zone_set'));
      load(selectedProject);
    } catch (e) { if (e.status===403 || e.status===404) setLoadError(e); else toast.error(t('bim.err_set_zone') + e.message); }
  }

  if(loadError || modelResource.error)return <PageState error={loadError || modelResource.error} retry={()=>{setLoadError(null);setReload(n=>n+1);}} />;
  if(allowed===null || loading)return <PageState kind="loading" />;
  if (allowed === false) {
    return <div><div className="page-header"><h1>{t('bim.h1')}</h1></div>
      <div className="empty">{t('bim.enterprise_only')}</div></div>;
  }

  const usedBytes = models.reduce((s, m) => s + Number(m.file_size || 0), 0);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>{t('bim.h1')}</h1>
          <div className="meta">{t('bim.subtitle')}{fmtMB(usedBytes)} / 2048 MB</div>
        </div>
        <div className="page-header-right">
          <BackButton fallbackTo={`/hq/data${selectedProject ? `?project=${selectedProject}` : ''}`} label={t('nav.back_to_hub')} testId="bim-back-button" />
        </div>
      </div>

      <div className="section">
        <div className="section-title"><span>{t('bim.btn_new_model')}</span></div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <label className="btn btn-secondary" data-testid="bim-file-label" style={{ cursor: 'pointer', position: 'relative', overflow: 'hidden' }}>
            <ICON.upload size={12} />{file ? file.name : t('bim.btn_choose_file')}
            <input
              type="file"
              accept=".ifc"
              aria-label={t('bim.btn_choose_file')}
              data-testid="bim-file-input"
              onChange={e => {
                setFile(e.target.files?.[0] || null);
                // Chọn lại cùng tệp thì trình duyệt không phát `change` khi value
                // không đổi; xoá value để lần chọn sau vẫn có tác dụng.
                e.target.value = '';
              }}
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer' }}
            />
          </label>
          <input data-testid="bim-zone-code" value={zoneCode} onChange={e => setZoneCode(e.target.value)} placeholder={t('bim.zone_ph')} style={{ padding: 6, width: 280 }} />
          <button className="btn" onClick={upload} disabled={busy || !file} title={!file ? t('up.reason_missing_step') : undefined}>
            <ICON.upload size={12} />{busy ? t('bim.busy_loading') : t('bim.btn_upload')}
          </button>
        </div>
      </div>

      <div className="data-table"><div className="data-table-body"><table>
        <thead><tr><th scope="col">{th("Tệp")}</th><th scope="col">{th("Khu vực")}</th><th scope="col" className="num">{th("Dung lượng")}</th><th scope="col" className="num">{th("Tầng")}</th><th scope="col" className="num">{th("Không gian")}</th><th scope="col">{th("Schema")}</th><th scope="col">{th("Tải về")}</th><th scope="col">{th("Xem 3D")}</th></tr></thead>
        <tbody>
          {loading ? <tr><td colSpan={8}>{t('bim.busy_loading')}</td></tr> :
           models.length === 0 ? <tr><td colSpan={8}>{t('bim.empty')}</td></tr> :
           page.visible.map(m => {
             const meta = typeof m.report_json === 'string' ? JSON.parse(m.report_json || '{}') : (m.report_json || {});
             return (
               <tr key={m.id}>
                 <td style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.original_filename}</td>
                 <td><code>{m.zone_code || '—'}</code>{' '}
                   <button className="btn btn-secondary" style={{ padding: '2px 8px', fontSize: 11 }} onClick={() => showSuggestions(m)}>{t('bim.lbl_suggestion')}</button>
                   {(suggest[m.id] || []).map(s => (
                     <button key={s.zone_id} className="btn btn-secondary" style={{ padding: '2px 8px', fontSize: 11, marginLeft: 4 }}
                       onClick={() => linkZone(m, s.zone_id)} title={`score ${s.score}`}>{s.zone_code}</button>
                   ))}
                 </td>
                 <td className="num">{fmtMB(m.file_size)}</td>
                 <td className="num" title={(meta.storeys || []).map(s => s.name).join(', ')}>{(meta.storeys || []).length}</td>
                 <td className="num">{meta.space_count ?? '—'}{meta.truncated ? t('bim.suffix_truncated') : ''}</td>
                 <td style={{ fontSize: 11 }}>{meta.schema || '—'}</td>
                 {/* T40: chỉ file hợp lệ (SUCCESS) mới có nút tải — record thiếu/lỗi không Download. */}
                 <td>{m.status === 'SUCCESS'
                   ? <button className="btn btn-secondary" data-testid="bim-download" style={{ padding: '2px 8px', fontSize: 11 }} onClick={() => downloadModel(m)} disabled={downloading === m.id}>
                     {downloading === m.id ? t('bim.busy_loading') : t('bim.btn_download_ifc')}
                   </button>
                   : <span className="badge" title={m.status || 'STAGED'}>{m.status || 'STAGED'}</span>}</td>
                 <td><Link to={`/hq/bim/${m.id}${selectedProject ? `?project=${selectedProject}` : ''}`} style={{ fontSize: 12 }}>{t('bim.btn_view3d')}</Link></td>
               </tr>
             );
           })}
        </tbody>
      </table>
      {truncated && (
        <div className="meta" style={{ marginTop: 8, color: 'var(--c-pending)' }}>
          {t('bim.truncated', { shown: models.length, total: serverTotal })}
        </div>
      )}
      {!loading && (
        <TablePagination
          page={page.page}
          pageCount={page.pageCount}
          total={page.total}
          pageSize={page.pageSize}
          onPageChange={page.setPage}
          onPageSizeChange={page.changePageSize}
          unitKey="unit.model"
        />
      )}
      </div></div>
    </div>
  );
}
