// ChainConfig — cấu hình chain duyệt theo bộ phận + gán dept cho users.
// Chains: 1 row per (department|default, resource_type). Xóa = về legacy.
import { useState } from 'react';
import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { request, requestPage } from '../api/index.js';
import { toast } from '../components/toast.js';
import { useConfirm } from '../components/confirm-context.js';
import { ICON } from '../icons.jsx';
import { t, th, useLang } from '../i18n/index.js';

const RESOURCES = [
  'submittal', 'material_request', 'purchase_order', 'ncr', 'hse_incident',
];
const ROLES = ['PM', 'PMO', 'SITE', 'TECHNICAL', 'PROCUREMENT', 'ACCOUNTING', 'ADMIN', 'CEO'];
// T44: CEO không phải role value (role='pmo' + is_ceo=1) nhưng backend
// satisfiesLevel ánh is_ceo → 'CEO' nên nấc CEO vẫn tới được người giữ cờ.
// Giữ nguyên semantics, không đổi nghĩa.
const api = request;
// Departments là ô chọn dùng khắp màn: route danh mục trần 500/trang nên tải
// hết các trang (mẫu MasterDataList), không coi trang đầu là cả danh mục.
async function fetchAllDepartments() {
  const rows = [];
  for (let offset = 0; ;) {
    const page = await requestPage(`/master-data/departments?limit=500&offset=${offset}`);
    rows.push(...page.rows);
    offset += page.rows.length;
    if (!page.rows.length || page.total == null || offset >= page.total) break;
  }
  return rows;
}
const resourceLabel = (code) => t(`cc.res.${code}`);
const roleLabel = (role) => t(`settings.role.${String(role || '').toLowerCase()}`);

export default function ChainConfig() {
  useLang(); // re-render table headers on VI/EN toggle
  const confirm = useConfirm();
  const [form, setForm] = useState({ department_id: '', resource_type: 'submittal', levels: [{ level: 1, role: 'PM', label: '' }] });
  const [busy, setBusy] = useState(false);

  const { data, reload: load } = useAsyncResource('approval-chains', async () => {
    try {
      const [c, d] = await Promise.all([
        api('/approval-chains'),
        fetchAllDepartments(),
      ]);
      return { chains: Array.isArray(c) ? c : [], departments: Array.isArray(d) ? d : [] };
    } catch (e) { toast.error(t('cc.err_load') + e.message); throw e; }
  });
  const chains = data?.chains || [];
  const departments = data?.departments || [];

  const setLevel = (i, k, v) => setForm(f => ({
    ...f, levels: f.levels.map((lv, j) => (j === i ? { ...lv, [k]: v } : lv)),
  }));
  const addLevel = () => setForm(f => (f.levels.length >= 5 ? f : {
    ...f, levels: [...f.levels, { level: f.levels.length + 1, role: 'PM', label: '' }],
  }));
  const dropLevel = () => setForm(f => ({ ...f, levels: f.levels.slice(0, -1) }));

  async function save() {
    setBusy(true);
    try {
      const levels = form.levels.map((lv, i) => ({ level: i + 1, role: lv.role, label: lv.label || '' }));
      await api('/approval-chains', {
        method: 'POST',
        body: JSON.stringify({
          department_id: form.department_id ? Number(form.department_id) : null,
          resource_type: form.resource_type, levels,
        }),
      });
      toast.success(t('cc.toast_saved'));
      load();
    } catch (e) { toast.error(t('cc.err_generic') + e.message); } finally { setBusy(false); }
  }

  async function remove(id) {
    const ok = await confirm({
      title: t('cc.confirm_delete_title'),
      message: t('cc.confirm_delete_msg'),
      confirmText: t('cc.btn_delete'), confirmStyle: 'danger',
    });
    if (!ok) return;
    try { await api('/approval-chains/' + id, { method: 'DELETE' }); toast.success(t('cc.toast_deleted')); load(); }
    catch (e) { toast.error(t('cc.err_generic') + e.message); }
  }

  // Department tree (Wave D2): depth from parent_id map, cycle-guarded locally.
  const deptDepth = (() => {
    const byId = new Map(departments.map(d => [d.id, d]));
    const memo = new Map();
    const depth = (id, seen = new Set()) => {
      if (id == null || seen.has(id)) return 0;
      if (memo.has(id)) return memo.get(id);
      seen.add(id);
      const d = 1 + depth(byId.get(id)?.parent_id ?? null, seen);
      memo.set(id, d);
      return d;
    };
    return new Map(departments.map(d => [d.id, depth(d.id)]));
  })();
  const deptLabel = (d) => `${'— '.repeat(Math.max(0, (deptDepth.get(d.id) || 1) - 1))}${d.code} · ${d.name_vi}`;

  async function setDeptParent(deptId, parentId) {
    try {
      await api('/master-data/departments/' + deptId, {
        method: 'PATCH',
        body: JSON.stringify({ parent_id: parentId ? Number(parentId) : null }),
      });
      toast.success(t('cc.toast_updated'));
      load();
    } catch (e) { toast.error(t('cc.err_generic') + e.message); }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>{t('cc.h1')}</h2>
          <div className="meta">{t('cc.subtitle')}</div>
        </div>
      </div>

      <div className="card" style={{ padding: 16, marginBottom: 16 }}>
        <h2 style={{ fontSize: 13, margin: '0 0 10px' }}>{t('cc.sec_chains')}</h2>
        {chains.length === 0 ? <div className="empty">{t('cc.empty_chains')}</div> : (
          <table>
            <thead><tr><th scope="col">{th("Tài nguyên")}</th><th scope="col">{th("Bộ phận")}</th><th scope="col">{th("Cấp")}</th><th scope="col"></th></tr></thead>
            <tbody>
              {chains.map(c => (
                <tr key={c.id}>
                  <td>{resourceLabel(c.resource_type)}<details><summary>{t('settings.technical_details')}</summary><code>{c.resource_type}</code></details></td>
                  <td>{c.department_code ? `${c.department_code} · ${c.department_name}` : <i>{t('cc.lbl_default_tenant')}</i>}</td>
                  <td>{(c.levels || []).map(l => `${t('cc.level_title')} ${l.level}: ${roleLabel(l.role)}`).join(' → ')}</td>
                  <td><button className="btn btn-secondary" onClick={() => remove(c.id)}>{t('cc.btn_delete')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card" style={{ padding: 16, marginBottom: 16 }}>
        <h2 style={{ fontSize: 13, margin: '0 0 10px' }}>{t('cc.btn_add_chain')}</h2>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
          <label>
            <div style={{ fontSize: 11, color: 'var(--c-text-2)' }}>{t('g.resource')}</div>
            <select value={form.resource_type} onChange={e => setForm({ ...form, resource_type: e.target.value })}>
              {RESOURCES.map(r => <option key={r} value={r}>{resourceLabel(r)}</option>)}
            </select>
          </label>
          <label>
            <div style={{ fontSize: 11, color: 'var(--c-text-2)' }}>{t('cc.lbl_dept')}</div>
            <select value={form.department_id} onChange={e => setForm({ ...form, department_id: e.target.value })}>
              <option value="">{t('cc.lbl_default_tenant')}</option>
              {departments.map(d => <option key={d.id} value={d.id}>{deptLabel(d)}</option>)}
            </select>
          </label>
        </div>
        {form.levels.map((lv, i) => (
          <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 6, alignItems: 'center' }}>
            <b style={{ width: 28 }}>{t('cc.level_title')} {i + 1}</b>
            <select value={lv.role} onChange={e => setLevel(i, 'role', e.target.value)}>
              {ROLES.map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}
            </select>
            <input placeholder={t('cc.lbl_step_label')} value={lv.label} onChange={e => setLevel(i, 'label', e.target.value)} style={{ flex: 1 }} />
          </div>
        ))}
        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          <button className="btn btn-secondary" onClick={addLevel} disabled={form.levels.length >= 5}>{t('cc.btn_add_level')}</button>
          <button className="btn btn-secondary" onClick={dropLevel} disabled={form.levels.length <= 1}>{t('cc.btn_drop_level')}</button>
          <button className="btn" onClick={save} disabled={busy}><ICON.check size={12} />{busy ? '...' : t('cc.btn_save_chain')}</button>
        </div>
      </div>

      <div className="card" style={{ padding: 16, marginBottom: 16 }}>
        <h2 style={{ fontSize: 13, margin: '0 0 10px' }}>{t('cc.sec_tree')}</h2>
        {departments.length === 0 ? <div className="empty">{t('cc.empty_depts')}</div> : (
          <table>
            <thead><tr><th scope="col">{th("Bộ phận")}</th><th scope="col">{th("Thuộc")}</th></tr></thead>
            <tbody>
              {departments.map(d => (
                <tr key={d.id}>
                  <td>{deptLabel(d)}</td>
                  <td>
                    <select value={d.parent_id || ''} onChange={e => setDeptParent(d.id, e.target.value)}>
                      <option value="">{t('cc.t_root')}</option>
                      {departments.filter(x => x.id !== d.id).map(x => <option key={x.id} value={x.id}>{x.code}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

    </div>
  );
}
