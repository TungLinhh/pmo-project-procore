// HealthConfig — cấu hình điều khiển PMO: ngưỡng đèn (SRS FR-1.6) + gate liên
// trụ cột (SRS 3.1). Backend requireRole admin/ceo/pmo + audit. scope=project
// override riêng từng dự án; scope=tenant làm default cho mọi project.
import { useEffect, useState } from 'react';
import { toast } from '../components/toast.js';
import { projects as projectsApi } from '../api/index.js';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { t, th, useLang, getLang } from '../i18n/index.js';

const metricLabels = {
  overdue_items: 'hc.metric.overdue_items',
  approval_pct: 'hc.metric.approval_pct',
  payment_overdue: 'hc.metric.payment_overdue',
  material_delayed: 'hc.metric.material_delayed',
};
const gateLabels = { G1: 'hc.gate.G1', G2: 'hc.gate.G2', G3: 'hc.gate.G3', G4: 'hc.gate.G4', G5: 'hc.gate.G5' };
const pillarLabels = { shop: 'hc.pillar.shop', material: 'hc.pillar.material', manpower: 'hc.pillar.manpower', payment: 'hc.pillar.payment' };

function dirHint() {
  return {
  high_bad: t('hc.dir_higher_worse'),
  low_bad: t('hc.dir_lower_worse'),
};
}

function scopeLabel() {
  return { default: t('hc.lbl_default'), tenant: t('hc.scope_tenant_short'), project: t('hc.lbl_project') };
}

function gateStateLabel(state) {
  return t(`hc.state.${state}`);
}

export default function HealthConfig() {
  useLang(); // re-render table headers on VI/EN toggle
  const [projectId] = useProjectSelection();
  const [scope, setScope] = useState('project');
  const [rows, setRows] = useState([]);
  const [gates, setGates] = useState([]);
  const [gateScope, setGateScope] = useState('project');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!projectId) return;
    projectsApi.healthThresholds(projectId)
      .then((d) => setRows(Array.isArray(d) ? d.map((r) => ({ ...r })) : []))
      .catch((e) => toast.error(t('hc.err_load_threshold') + e.message));
    projectsApi.pillarGates(projectId)
      .then((d) => setGates(Array.isArray(d?.gates) ? d.gates.map((g) => ({ ...g })) : []))
      .catch((e) => toast.error(t('hc.err_load_gate') + e.message));
  }, [projectId]);

  const setVal = (metric, k, v) => setRows((rs) => rs.map((r) => (r.metric === metric ? { ...r, [k]: v } : r)));
  const setGate = (id, k, v) => setGates((gs) => gs.map((g) => (g.id === id ? { ...g, [k]: v } : g)));

  async function save() {
    const thresholds = [];
    // T43: validation messages song ngữ tại chỗ (i18n ngoài phạm vi).
    const needNumbers = (id) => getLang() === 'vi' ? `${id}: nhập số cho cả 2 ngưỡng` : `${id}: enter numbers for both thresholds`;
    for (const r of rows) {
      // Number('') is 0, so clearing a field passed validation and wrote a
      // threshold of 0 — which turns e.g. approval_pct=0 into "everything is
      // red" with no warning. Reject a blank explicitly.
      const yRaw = String(r.yellow_at ?? '').trim().replace(',', '.');
      const dRaw = String(r.red_at ?? '').trim().replace(',', '.');
      if (yRaw === '' || dRaw === '') { toast.error(needNumbers(r.metric)); return; }
      const y = Number(yRaw), d = Number(dRaw);
      if (!Number.isFinite(y) || !Number.isFinite(d)) { toast.error(needNumbers(r.metric)); return; }
      if (r.direction === 'high_bad' && y > d) { toast.error(getLang() === 'vi' ? `${r.metric}: high_bad cần vàng ≤ đỏ` : `${r.metric}: high_bad needs yellow ≤ red`); return; }
      if (r.direction === 'low_bad' && d > y) { toast.error(getLang() === 'vi' ? `${r.metric}: low_bad cần đỏ ≤ vàng` : `${r.metric}: low_bad needs red ≤ yellow`); return; }
      thresholds.push({ metric: r.metric, yellow_at: y, red_at: d });
    }
    setBusy(true);
    try {
      await projectsApi.saveThresholds(projectId, { scope, thresholds });
      toast.success(getLang() === 'vi' ? `Đã lưu ngưỡng (${scope === 'tenant' ? t('hc.scope_tenant_short') : t('hc.scope_project_short')})` : `Thresholds saved (${scope === 'tenant' ? t('hc.scope_tenant_short') : t('hc.scope_project_short')})`);
      const d = await projectsApi.healthThresholds(projectId);
      setRows(Array.isArray(d) ? d : []);
    } catch (e) { toast.error(t('hc.err_save_threshold') + e.message); } finally { setBusy(false); }
  }

  async function saveGates() {
    const list = [];
    for (const g of gates) {
      const t = g.threshold_pct === '' || g.threshold_pct == null ? null : Number(g.threshold_pct);
      if (t != null && (!Number.isFinite(t) || t < 0 || t > 100)) { toast.error(getLang() === 'vi' ? `${g.id}: ngưỡng 0..100` : `${g.id}: threshold 0..100`); return; }
      list.push({ from: g.from, to: g.to, enabled: !!g.enabled, ...(t != null ? { threshold_pct: t } : {}) });
    }
    setBusy(true);
    try {
      await projectsApi.saveGates(projectId, { scope: gateScope, gates: list });
      toast.success(getLang() === 'vi' ? `Đã lưu gate (${gateScope === 'tenant' ? t('hc.scope_tenant_short') : t('hc.scope_project_short')})` : `Gates saved (${gateScope === 'tenant' ? t('hc.scope_tenant_short') : t('hc.scope_project_short')})`);
      const d = await projectsApi.pillarGates(projectId);
      setGates(Array.isArray(d?.gates) ? d.gates : []);
    } catch (e) { toast.error(t('hc.err_save_gate') + e.message); } finally { setBusy(false); }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h2>{t('hc.h1')}</h2>
          <div className="meta">{t('hc.subtitle')}</div>
        </div>
      </div>
      <div className="filter-bar">
        <label>{t('hc.lbl_scope')}<select value={scope} onChange={(e) => setScope(e.target.value)} style={{ marginLeft: 6 }}>
            <option value="project">{t('hc.scope_project')}</option>
            <option value="tenant">{t('hc.scope_tenant')}</option>
          </select>
        </label>
        <div className="right">
          <button className="btn btn-sm" onClick={save} disabled={busy || !projectId}>{t('hc.btn_save_threshold')}</button>
        </div>
      </div>
      <div className="section">
        <div className="data-table"><div className="data-table-body"><table>
          <thead><tr><th scope="col">{th("Chỉ số")}</th><th scope="col">{th("Ngữ nghĩa")}</th><th scope="col">{th("Vàng tại")}</th><th scope="col">{th("Đỏ tại")}</th><th scope="col">{th("Đang áp dụng")}</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.metric}>
                <td><strong>{t(metricLabels[r.metric] || 'hc.metric.unknown')}</strong><details><summary>{t('settings.technical_details')}</summary><code>{r.metric}</code></details></td>
                <td style={{ fontSize: 12 }}>{dirHint()[r.direction] || r.direction}</td>
                <td><input type="number" step="any" value={r.yellow_at ?? ''} onChange={(e) => setVal(r.metric, 'yellow_at', e.target.value)} style={{ width: 90 }} /></td>
                <td><input type="number" step="any" value={r.red_at ?? ''} onChange={(e) => setVal(r.metric, 'red_at', e.target.value)} style={{ width: 90 }} /></td>
                <td><span className="badge">{scopeLabel()[r.scope] || r.scope}</span></td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={5} style={{ color: 'var(--c-text-3)', fontSize: 12 }}>{t('hc.pick_project_first')}</td></tr>}
          </tbody>
        </table></div></div>
      </div>
      <div className="section">
        <div className="section-title">{t('hc.sec_gates')}</div>
        <div className="filter-bar">
          <label>{t('hc.lbl_scope')}<select value={gateScope} onChange={(e) => setGateScope(e.target.value)} style={{ marginLeft: 6 }}>
              <option value="project">{t('hc.scope_project')}</option>
              <option value="tenant">{t('hc.scope_tenant')}</option>
            </select>
          </label>
          <div className="right">
            <button className="btn btn-sm" onClick={saveGates} disabled={busy || !projectId}>{t('hc.btn_save_gate')}</button>
          </div>
        </div>
        <div className="data-table"><div className="data-table-body"><table>
          <thead><tr><th scope="col">{t('hc.condition')}</th><th scope="col">{th("Điều kiện")}</th><th scope="col">{th("Mở")}</th><th scope="col">{th("Ngưỡng %")}</th><th scope="col">{th("Trạng thái")}</th><th scope="col">{th("Đang áp dụng")}</th></tr></thead>
          <tbody>
            {gates.map((g) => (
              <tr key={g.id}>
                <td><strong>{g.id}</strong><div style={{ fontSize: 11, color: 'var(--c-text-3)' }}>{t(pillarLabels[g.from] || 'hc.pillar.unknown')} → {t(pillarLabels[g.to] || 'hc.pillar.unknown')}</div></td>
                <td style={{ fontSize: 12 }}>{t(gateLabels[g.id] || 'hc.gate.unknown')}</td>
                <td><input type="checkbox" checked={!!g.enabled} onChange={(e) => setGate(g.id, 'enabled', e.target.checked)} /></td>
                <td><input type="number" min={0} max={100} step="any" value={g.threshold_pct ?? ''} onChange={(e) => setGate(g.id, 'threshold_pct', e.target.value)} style={{ width: 80 }} /></td>
                <td><span className="badge">{gateStateLabel(g.state)}</span></td>
                <td><span className="badge">{scopeLabel()[g.scope] || g.scope}</span></td>
              </tr>
            ))}
            {!gates.length && <tr><td colSpan={6} style={{ color: 'var(--c-text-3)', fontSize: 12 }}>{t('hc.pick_project_first_gate')}</td></tr>}
          </tbody>
        </table></div></div>
      </div>
    </div>
  );
}
