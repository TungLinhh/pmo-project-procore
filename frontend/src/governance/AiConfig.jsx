import LoadFailure from '../components/LoadFailure.jsx';
// AI provider config (v0.7.0 §1): switch chat/embed routing anytime, no restart.
// Admin/CEO only. Tenant keys are encrypted and write-only; environment fallback remains supported.
import { useEffect, useState } from 'react';
import { request } from '../api/index.js';
import { toast } from '../components/Toast.jsx';
import { ICON } from '../icons.jsx';
import { t, th, useLang, getLang } from '../i18n/index.js';
const PROVIDERS = ['openai', 'anthropic', 'google', 'openrouter'];
const DEFAULT_ENVS = { openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY', google: 'GOOGLE_API_KEY', openrouter: 'OPENROUTER_API_KEY' };

export default function AiConfig() {
  useLang(); // re-render table headers on VI/EN toggle
  const [configs, setConfigs] = useState([]);
  const [credential,setCredential]=useState(null),[apiKey,setApiKey]=useState(''),[keyReason,setKeyReason]=useState(''),[keyBusy,setKeyBusy]=useState(false),[keyError,setKeyError]=useState('');
  const [cap, setCap] = useState(20);
  const [mock, setMock] = useState(false);
  const [usage, setUsage] = useState({ rows: [], spent_usd: 0, cap_usd: 20 });
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [freeOnly, setFreeOnly] = useState(true);
  const [preferred,setPreferred]=useState([]);
  const [effectiveOrder, setEffectiveOrder] = useState([]);
  const [legacyRoutes, setLegacyRoutes] = useState([]);
  const [models, setModels] = useState([]);
  const [catalogError, setCatalogError] = useState('');
  const [indexRows, setIndexRows] = useState([]);
  const [form, setForm] = useState({ purpose: 'chat', provider: 'openrouter', model: '', priority: 0, enabled: true });

  async function load() {
    setLoading(true); setLoadError('');
    try {
      const [c, u, index, secret] = await Promise.all([request('/ai/config'), request('/ai/usage'), request('/ai/index-status'),request('/ai/credential')]);
      setCredential(secret);
      setConfigs(c.configs || []); setCap(c.monthly_cap_usd ?? 20); setMock(!!c.mock);
      setFreeOnly(c.free_only !== false);setPreferred(c.preferred_free_models||[]); setUsage(u); setIndexRows(index.rows || []);
      // T42: thứ tự hiệu lực từ backend; tuyến cũ (nvidia seed) nằm riêng.
      setEffectiveOrder(c.effective_order || c.preferred_free_models || []);
      setLegacyRoutes(c.legacy_routes || []);
    } catch (e) { setLoadError(e.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);
  useEffect(() => {
    const controller = new AbortController();
    setCatalogError(''); setModels([]);
    request(`/ai/models?purpose=${form.purpose}`, { signal: controller.signal })
      .then(r => { if (!controller.signal.aborted) setModels(r.models || []); })
      .catch(e => { if (!controller.signal.aborted) setCatalogError(e.message); });
    return () => controller.abort();
  }, [form.purpose]);
  useEffect(() => {
    if (!busy) return undefined;
    const timer = setInterval(() => request('/ai/index-status').then(r => setIndexRows(r.rows || [])).catch(() => {}), 3000);
    return () => clearInterval(timer);
  }, [busy]);
  async function backfill() {
    setBusy(true);
    try { await request('/ai/backfill', { method: 'POST' }); await load(); }
    catch (e) { toast.error(e.message); }
    finally { setBusy(false); }
  }

  async function save(next) {
    const capValue = Number(cap);
    if (!Number.isFinite(capValue) || capValue < 0) { toast.error(t('aic.err_cap_zero')); return; }
    setBusy(true);
    try {
      await request('/ai/config', { method: 'PUT', body: { configs: next, monthly_cap_usd: capValue } });
      toast.success(t('aic.toast_routing'));
      load();
    } catch (e) { toast.error(t('aic.err_save') + e.message); } finally { setBusy(false); }
  }

  function addRow() {
    if (!form.model.trim()) { toast.error(t('aic.model_ph')); return; }
    save([...configs.map(({ id: _id, ...rest }) => rest), {
      purpose: form.purpose, provider: form.provider, model: form.model.trim(),
      api_key_env: DEFAULT_ENVS[form.provider], priority: Number(form.priority) || 0, enabled: form.enabled,
    }]);
  }

  async function testConn(purpose) {
    setBusy(true);
    try {
      await request('/ai/test', { method: 'POST', body: { purpose } });
      toast.success(t('settings.ai_test_ok'));
    } catch (e) { toast.error(t('aic.err_test') + e.message); } finally { setBusy(false); }
  }

  async function saveKey(remove=false){
    setKeyBusy(true);setKeyError('');
    try{const result=await request('/ai/credential',{method:remove?'DELETE':'PUT',body:remove?{reason:keyReason}:{api_key:apiKey,reason:keyReason}});setCredential(result);setApiKey('');setKeyReason('');toast.success(t('ux.key_saved'));await load();}
    catch(e){setKeyError(e.code==='AI_KEY_ENCRYPTION_UNAVAILABLE'?t('ux.encryption_required'):t('ux.key_failed'));}
    finally{setKeyBusy(false);}
  }

  if (loadError) return <LoadFailure title={t('aic.h1')} error={loadError} retry={load} />;
  if (loading && !configs.length) return <div role="status">{t('opsui.loading')}</div>;
  return (
    <div>
      <div className="meta">{t('ux.key_note')}{mock ? t('aic.suffix_mock') : ''}</div>
      {freeOnly && <span className="ai-source-label">{t('opsui.free_only')}</span>}

      <section className="section" data-testid="preferred-model-order">
        <h2>{t('settings.ai_fallback_title')}</h2>
        <p className="meta">{t('settings.ai_fallback_desc')}</p>
        {/* T42: thứ tự HIỆU LỰC (backend) — tuyến cũ/disabled nằm riêng bên dưới. */}
        {freeOnly && effectiveOrder.length > 0 && <ol className="settings-free-model-order" data-testid="effective-order">
          {effectiveOrder.map((model, index) => <li key={model}><span>{t('settings.free_model_rank', { n: index + 1 })}</span><details><summary>{t('settings.technical_details')}</summary><code>{model}</code></details></li>)}
        </ol>}
        {legacyRoutes.length > 0 && <details className="section" data-testid="legacy-routes">
          <summary className="section-title">{getLang() === 'vi' ? 'Tuyến cũ đã tắt (lịch sử)' : 'Disabled legacy routes (history)'}</summary>
          <p className="meta">{getLang() === 'vi' ? 'Giữ để tra cứu, không dùng dự phòng.' : 'Kept for reference, not used for fallback.'}</p>
          <ul>{legacyRoutes.map((r) => <li key={r.id}><code>{r.model}</code> · {r.purpose} · {getLang() === 'vi' ? 'đã thay bằng thứ tự hiệu lực' : 'superseded by effective order'}</li>)}</ul>
        </details>}
        <div className="settings-ai-actions">
          <button className="btn btn-secondary" onClick={() => testConn('chat')} disabled={busy || loading || !!loadError}>{t('settings.ai_test_assistant')}</button>
          <button className="btn btn-secondary" onClick={() => testConn('embed')} disabled={busy || loading || !!loadError}>{t('settings.ai_test_search')}</button>
        </div>
      </section>
      <section className="section" data-testid="ai-credential-form">
        <h2>{t('ux.key_title')}</h2><p className="meta">{t('ux.key_private')}</p>
        <p data-testid="credential-status">{t('ux.key_status')}: {credential?.configured?t(`ux.key_source.${credential.source}`):t('aic.missing')}</p>
        {!credential?.encryption_ready&&<p role="alert">{t('ux.encryption_required')}</p>}
        {keyError&&<p role="alert">{keyError}</p>}
        <form onSubmit={e=>{e.preventDefault();saveKey();}} className="credential-fields">
          <label>{t('ux.api_key')}<input data-testid="ai-api-key" type="password" autoComplete="new-password" spellCheck={false} value={apiKey} maxLength={250} onChange={e=>setApiKey(e.target.value)} /></label>
          <label>{t('ux.change_reason')}<input data-testid="ai-key-reason" value={keyReason} maxLength={1000} onChange={e=>setKeyReason(e.target.value)} /></label>
          <button className="btn" data-testid="ai-key-save" disabled={keyBusy||!credential?.encryption_ready||!apiKey.trim()||!keyReason.trim()}>{t('ux.key_save')}</button>
          {credential?.source==='tenant'&&<button type="button" className="btn btn-secondary" disabled={keyBusy||!keyReason.trim()} onClick={()=>saveKey(true)}>{t('ux.key_remove')}</button>}
        </form>
      </section>

      {loading && <div className="operation-state" role="status">{t('opsui.loading')}</div>}
      {loadError && <div className="operation-state" role="alert">{t('opsui.load_failed')}: {loadError} <button className="btn-text" onClick={load}>{t('opsui.retry')}</button></div>}
      <details className="section settings-ai-technical">
        <summary className="section-title">{t('ux.additional_routes')}</summary>
        <p className="meta">{t('ux.preferred_models')}</p>
        <div>
        <div className="data-table"><div className="data-table-body"><table>
          <thead><tr><th>{th("Mục đích")}</th><th>{th("Nhà cung cấp")}</th><th>{th("Mô hình")}</th><th>{th("Biến môi trường chứa key")}</th><th>{th("Đã có key")}</th><th>{th("Ưu tiên")}</th><th>{th("Bật")}</th><th></th></tr></thead>
          <tbody>
            {configs.length === 0 && <tr><td colSpan={8}>{t('aic.empty')}</td></tr>}
            {configs.map((c, i) => (
              <tr key={c.id ?? i}>
                <td><code>{c.purpose}</code></td>
                <td>{c.provider}</td>
                <td style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.model}{legacyRoutes.some((l) => l.id === c.id) && <span className="badge" style={{ marginLeft: 6 }} title={getLang() === 'vi' ? 'Tuyến cũ, không dùng dự phòng' : 'Legacy, not used for fallback'}>{getLang() === 'vi' ? 'cũ' : 'legacy'}</span>}</td>
                <td><code style={{ fontSize: 11 }}>{c.api_key_env}</code></td>
                <td>{c.key_present ? '✓' : <span style={{ color: 'var(--c-critical)' }}>{t('aic.missing')}</span>}</td>
                <td className="num">{c.priority}</td>
                <td>{c.enabled ? '✓' : '—'}</td>
                <td><button className="btn btn-secondary" style={{ padding: '2px 8px', fontSize: 11 }}
                  onClick={() => save(configs.filter((_, j) => j !== i).map(({ id: _id, ...rest }) => rest))} disabled={busy || loading || !!loadError}>{t('aic.btn_delete')}</button></td>
              </tr>
            ))}
          </tbody>
        </table></div></div>
      </div>

      <div className="section">
        <div className="section-title"><span>{t('aic.btn_add_routing')}</span></div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <select value={form.purpose} onChange={e => setForm({ ...form, purpose: e.target.value, model: '' })}>
            <option value="chat">chat</option>
            <option value="embed">embed</option>
          </select>
          <select value={form.provider} onChange={e => setForm({ ...form, provider: e.target.value })}>
            {(freeOnly ? ['openrouter'] : PROVIDERS).map(p => <option key={p} value={p}>{p}</option>)}
          </select>
          <select aria-label={t('aic.model_ph')} value={form.model} onChange={e => setForm({ ...form, model: e.target.value })}
            disabled={!!catalogError || models.length === 0} style={{ flex: 1, minWidth: 220, padding: 6 }}>
            <option value="">{t(freeOnly?'ux.choose_free_model':'aic.model_ph')}</option>
            {models.map(m => <option key={m.id} value={m.id}>{m.id}</option>)}
          </select>
          <label style={{ fontSize: 12 }}>{t('aic.lbl_priority')}<input type="number" value={form.priority} onChange={e => setForm({ ...form, priority: e.target.value })} style={{ width: 50, padding: 6 }} /></label>
          <button className="btn" onClick={addRow} disabled={busy || loading || !!loadError}><ICON.plus size={12} />{t('aic.btn_add_save')}</button>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
          <label style={{ fontSize: 12 }}>{t('aic.lbl_month_cap')}<input type="number" min="0.01" step="0.01" value={cap} onChange={e => setCap(e.target.value)} style={{ width: 70, padding: 6 }} /></label>
          <button className="btn btn-secondary" onClick={() => save(configs.map(({ id: _id, ...rest }) => rest))} disabled={busy || loading || !!loadError}>{t('aic.btn_save_cap')}</button>
        </div>
      </div>
      </details>

      {catalogError && <div className="operation-state" role="alert">{t('opsui.catalog_failed')}</div>}
      <div className="section">
        <div className="section-title"><span>{t('settings.index_title')}</span><button className="btn btn-secondary" onClick={backfill} disabled={busy || loading || !!loadError}>{t('opsui.backfill')}</button></div>
        <div style={{ padding: 14 }}>
          {!indexRows.length && <p className="meta">{t('opsui.index_stale')}</p>}
          {indexRows.map((row) => <div key={row.embed_model} className="settings-index-row"><p className="meta">{row.running ? t('settings.index_progress', { done: row.embedded_rows, total: row.total_rows }) : t(row.stale ? 'opsui.index_stale' : 'opsui.index_ready')}</p>
            <details><summary>{t('settings.technical_details')}</summary><code>{row.embed_model}</code></details>
          </div>)}
        </div>
      </div>
      <details className="section settings-ai-technical">
        <summary className="section-title">{t('settings.ai_usage_details')}</summary>
        <div className="section-title"><span>{t('aic.lbl_spend_month')}</span>
          <span style={{ fontSize: 12 }}>${Number(usage.spent_usd || 0).toFixed(4)} / ${usage.cap_usd}</span></div>
        <div className="data-table"><div className="data-table-body"><table>
          <thead><tr><th>{th("Nhà cung cấp")}</th><th>{th("Mô hình")}</th><th>{th("Mục đích")}</th><th className="num">{th("Số lần gọi")}</th><th className="num">{th("Token vào/ra")}</th><th className="num">{th("USD (ước)")}</th></tr></thead>
          <tbody>
            {(usage.rows || []).length === 0 && <tr><td colSpan={6}>{t('aic.empty_calls')}</td></tr>}
            {(usage.rows || []).map((r, i) => (
              <tr key={i}><td>{r.provider}</td><td style={{ fontSize: 11 }}>{r.model}</td><td>{r.purpose}</td>
                <td className="num">{r.calls}</td><td className="num">{r.tokens_in}/{r.tokens_out}</td>
                <td className="num">${Number(r.est_cost_usd || 0).toFixed(4)}</td></tr>
            ))}
          </tbody>
        </table></div></div>
      </details>
    </div>
  );
}
