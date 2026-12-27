import { useAsyncResource } from '../hooks/useAsyncResource.js';
// CompressPanel — schedule dependency links + CPM compression (v0.6.0).
// Links/auto-chain: schedule write (PM+). Preview/apply/rollback: Enterprise
// only ('schedule-compress' flag) — hidden below Enterprise, backend 403s anyway.
import { useEffect, useState } from 'react';
import { getUser, request } from '../api/index.js';
import { toast } from './toast.js';
import { ICON } from '../icons.jsx';
import { useConfirm } from './confirm-context.js';
import { t, th, useLang } from '../i18n/index.js';
import { formatApiTime } from '../utils/datetime.js';

// AI proposal bodies can be long — show a 2-line gist, full text in <details>.
const gist = (s, n = 220) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
};

export default function CompressPanel(props) {return <CompressPanelBody key={props.projectId} {...props}/>;}
function CompressPanelBody({ projectId, onApplied }) {
  useLang(); // re-render table headers on VI/EN toggle
  const confirm = useConfirm();
  const [canCompress, setCanCompress] = useState(false);
  const [links, setLinks] = useState([]);
  const [linkCount, setLinkCount] = useState(null);
  // Manual link create form (P1: POST existed server-side, no UI).
  const [newPred, setNewPred] = useState('');
  const [newSucc, setNewSucc] = useState('');
  // T28: tên hạng mục cho ô nhập dependency (datalist id – tên, không bịa).
  const [depItems, setDepItems] = useState([]);
  const [newType, setNewType] = useState('FS');
  const [newLag, setNewLag] = useState(0);
  // Compression scenarios (P1: list + rollback existed server-side only).
  // Chờ biết quyền rồi mới tải: key đổi khi `canCompress` về sẽ huỷ request
  // đang bay (ERR_ABORTED) rồi gọi lại — một request thừa, log mạng đỏ.
  const { data: scenarios, reload: refreshScenarios } = useAsyncResource(projectId && canCompress ? projectId : null, async signal => {
    const rows = await request(`/projects/${projectId}/schedule-scenarios`, { signal });
    return Array.isArray(rows) ? rows : [];
  }, []);
  const [target, setTarget] = useState('');
  // Đổi tham số đầu vào (đích/gap/loại trừ) là preview cũ hết hiệu lực — xoá
  // ngay thay vì để nút Áp dụng dùng kịch bản của tham số trước (vòng 5 N15).
  const clearPreview = () => { setPreview(null); setUnderstood(false); };
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [understood, setUnderstood] = useState(false);
  // Suspensions (site shutdown spans) + excluded summary-row ids, sent as policy.
  const [gaps, setGaps] = useState([]);
  const [gapFrom, setGapFrom] = useState('');
  const [gapTo, setGapTo] = useState('');
  const [excluded, setExcluded] = useState([]);
  // Deadline (projects.end_date): CEO/PM/PMO propose → AI auto-proposes timeline.
  const [deadline, setDeadline] = useState('');
  const [deadlineInput, setDeadlineInput] = useState('');
  const [replan, setReplan] = useState(null);
  // Scenario management (admin/CEO): rename + retarget + delete.
  const me = getUser() || {};
  const canManage = me.role === 'admin' || !!me.is_ceo;
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState('');
  const [editTarget, setEditTarget] = useState('');
  const [showAllItems, setShowAllItems] = useState(false);

  useEffect(() => {
    if (!projectId) return;
    request('/me/entitlements')
      .then(j => setCanCompress(Array.isArray(j?.features) && j.features.includes('schedule-compress')))
      .catch(() => setCanCompress(false));
    request(`/projects/${projectId}/schedule-links`)
      .then(d => { setLinks(Array.isArray(d) ? d : []); setLinkCount(Array.isArray(d) ? d.length : null); })
      .catch(() => { setLinks([]); setLinkCount(null); });
    request(`/projects/${projectId}/construction-schedule?limit=500`)
      .then(d => setDepItems(Array.isArray(d?.rows) ? d.rows : Array.isArray(d) ? d : []))
      .catch(() => setDepItems([]));
    // Current deadline (projects.end_date) for the propose box.
    request('/projects')
      .then(list => {
        const p = (Array.isArray(list) ? list : []).find(x => String(x.id) === String(projectId));
        const ed = (p?.end_date || '').slice(0, 10);
        setDeadline(ed); setDeadlineInput(ed); setReplan(null); setPreview(null); setUnderstood(false);
      }).catch(() => {});
  }, [projectId]);

  async function loadLinks() {
    const d = await request(`/projects/${projectId}/schedule-links`);
    setLinks(Array.isArray(d) ? d : []); setLinkCount(Array.isArray(d) ? d.length : null);
  }

  async function autoChain() {
    setBusy(true);
    try {
      const p = await request(`/projects/${projectId}/schedule-links/auto-chain`, { method: 'POST', body: {} });
      if (p.error) throw new Error(p.error);
      if (!p.proposed?.length) { toast.success(t('cmp.no_new_links')); return; }
      const okChain = await confirm({
        title: t('cmp.auto_chain_full'),
        message: t('cmp.confirm_auto_chain', { n: p.proposed.length })
          + (p.skipped?.length ? t('cmp.confirm_auto_chain_skipped', { n: p.skipped.length }) : ''),
        confirmText: t('cmp.create_links'), confirmStyle: 'primary',
      });
      if (!okChain) return;
      const w = await request(`/projects/${projectId}/schedule-links/auto-chain`, { method: 'POST', body: { confirm: true } });
      if (w.error) throw new Error(w.error);
      toast.success(t('cmp.toast_links_created', { n: w.created }));
      await loadLinks();
    } catch (e) { toast.error(t('cmp.err_auto_chain') + e.message); } finally { setBusy(false); }
  }

  async function saveDeadline() {
    if (!deadlineInput || !/^\d{4}-\d{2}-\d{2}$/.test(deadlineInput)) { toast.error(t('cmp.deadline_format')); return; }
    setBusy(true);
    try {
      const r = await request(`/projects/${projectId}`, {
        method: 'PATCH', body: { end_date: deadlineInput },
      });
      if (r.error) throw new Error(r.error);
      setDeadline((r.end_date || deadlineInput).slice(0, 10));
      setReplan(r.replan || null);
      if (r.replan?.skipped) {
        toast.success(t('cmp.deadline_proposed_no_ai', { reason: r.replan.reason || 'n/a' }));
      } else if (r.replan?.scenario) {
        // T15: PATCH ngày chỉ TẠO ĐỀ XUẤT (official giữ nguyên tới khi duyệt) —
        // không bao giờ toast "đã đổi deadline".
        toast.success(t('cmp.deadline_proposed', {
          target: deadlineInput, id: r.replan.scenario.id,
          extra: r.replan.out?.feasible ? ` −${r.replan.out.days_saved}d` : ` (${t('cmp.not_feasible')})`,
        }));
        setTarget(deadlineInput); // prefill compression target with the new deadline
        setPreview({ scenario_id: r.replan.scenario.id, ...r.replan.out });
        setUnderstood(false);
        setShowAllItems(false);
        refreshScenarios();
      } else {
        toast.success(t('cmp.deadline_proposed', { target: deadlineInput, id: 'n/a', extra: '' }));
      }
      onApplied?.();
    } catch (e) { toast.error(t('cmp.err_deadline') + e.message); } finally { setBusy(false); }
  }

  async function runPreview(extraPolicy = {}) {
    if (!target) { toast.error(t('cmp.pick_target_first')); return; }
    setBusy(true);
    try {
      const r = await request(`/projects/${projectId}/schedule-compress/preview`, {
        method: 'POST', body: { target_end_date: target, policy: { suspensions: gaps, exclude_ids: excluded, ...extraPolicy } },
      });
      if (r.error) throw new Error(r.error);
      setPreview(r);
      setUnderstood(false);
      setShowAllItems(false);
      if (Array.isArray(r.excluded_ids)) setExcluded(r.excluded_ids);
    } catch (e) { toast.error(t('cmp.err_preview') + e.message); } finally { setBusy(false); }
  }

  async function excludeAndPreview() {
    const ids = (preview?.summary_candidates || []).map(c => c.id);
    if (!ids.length) return;
    setExcluded(ids);
    await runPreview({ exclude_ids: ids });
  }

  async function applyScenario() {
    if (!preview || !understood) return;
    const okApply = await confirm({
      requireReason: true,
      title: t('cmp.apply_compress'),
      message: t('cmp.confirm_apply', { n: preview.per_item?.length || 0, days: preview.days_saved }),
      confirmText: t('cmp.apply'), confirmStyle: 'primary',
    });
    if (!okApply) return;
    setBusy(true);
    try {
      const r = await request(`/schedule-scenarios/${preview.scenario_id}/apply`, { method: 'POST', body: JSON.stringify({ reason: okApply?.reason }) });
      if (r.error) throw new Error(r.error);
      toast.success(t('cmp.toast_applied', { days: r.days_saved, n: r.changed }));
      setPreview(null);
      refreshScenarios();
      onApplied?.();
    } catch (e) { toast.error(t('cmp.err_apply') + e.message); } finally { setBusy(false); }
  }

  async function createLink() {
    const pred = Number(newPred);
    const succ = Number(newSucc);
    if (!Number.isInteger(pred) || !Number.isInteger(succ)) { toast.error(t('cmp.f_predecessor')); return; }
    setBusy(true);
    try {
      const r = await request(`/projects/${projectId}/schedule-links`, {
        method: 'POST', body: { predecessor_id: pred, successor_id: succ, link_type: newType, lag_days: Number(newLag) || 0 },
      });
      if (r.error) throw new Error(r.error);
      toast.success(t('cmp.toast_link_created', { id: r.id, pred, type: newType, succ }));
      setNewPred(''); setNewSucc(''); setNewLag(0);
      await loadLinks();
    } catch (e) { toast.error(t('cmp.err_create_link') + e.message); } finally { setBusy(false); }
  }

  async function deleteLink(id) {
    const ok = await confirm({ title: t('cmp.btn_delete_link'), message: t('cmp.confirm_delete_link', { id }), confirmText: t('cmp.btn_delete'), confirmStyle: 'danger' });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await request(`/schedule-links/${id}`, { method: 'DELETE' });
      if (r.error) throw new Error(r.error);
      toast.success(t('cmp.toast_link_deleted', { id }));
      setLinks(ls => ls.filter(l => l.id !== id));
      setLinkCount(n => (n ?? 1) - 1);
    } catch (e) { toast.error(t('cmp.err_delete_link') + e.message); } finally { setBusy(false); }
  }

  async function rollbackScenario(id) {
    const ok = await confirm({
      requireReason: true,
      title: t('cmp.rollback_compress'),
      message: t('cmp.confirm_rollback', { id }),
      confirmText: t('g.rollback'), confirmStyle: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await request(`/schedule-scenarios/${id}/rollback`, { method: 'POST', body: JSON.stringify({ reason: ok?.reason }) });
      if (r.error) throw new Error(r.error);
      toast.success(t('cmp.toast_rolled_back', { id, n: r.restored }));
      refreshScenarios();
      onApplied?.();
    } catch (e) { toast.error(t('cmp.err_rollback') + e.message); } finally { setBusy(false); }
  }

  function startEdit(s) {
    setEditingId(s.id);
    setEditName(s.name || '');
    setEditTarget((s.target_end_date || '').slice(0, 10));
  }

  async function saveEdit(id) {
    if (!editName.trim() && !editTarget) { setEditingId(null); return; }
    setBusy(true);
    try {
      const body = {};
      if (editName.trim()) body.name = editName.trim();
      if (editTarget && /^\d{4}-\d{2}-\d{2}$/.test(editTarget)) body.target_end_date = editTarget;
      if (!Object.keys(body).length) { toast.error(t('cmp.new_name_hint')); return; }
      const r = await request(`/schedule-scenarios/${id}`, { method: 'PATCH', body });
      if (r.error) throw new Error(r.error);
      toast.success(body.target_end_date
        ? t('cmp.toast_scenario_recalc', { id, date: body.target_end_date, state: r.result?.feasible ? t('cmp.feasible_lower') : t('cmp.not_feasible') })
        : t('cmp.toast_scenario_renamed', { id }));
      setEditingId(null);
      refreshScenarios();
      onApplied?.();
    } catch (e) { toast.error(t('cmp.err_scenario') + e.message); } finally { setBusy(false); }
  }

  async function deleteScenario(id) {
    const ok = await confirm({
      title: t('cmp.delete_scenario'),
      message: t('cmp.confirm_delete_scenario', { id }),
      confirmText: t('cmp.btn_delete'), confirmStyle: 'danger',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await request(`/schedule-scenarios/${id}`, { method: 'DELETE' });
      if (r.error) throw new Error(r.error);
      toast.success(t('cmp.toast_scenario_deleted', { id }));
      refreshScenarios();
      onApplied?.();
    } catch (e) { toast.error(t('cmp.err_delete') + e.message); } finally { setBusy(false); }
  }

  if (!projectId) return null;
  return (
    <details className="section schedule-tools u-mt-4" data-testid="schedule-tools">
      <summary className="section-title">
        <span><ICON.progress size={13} />{t('cmp.tab_link2')}</span>
        <span className="u-txt-sm u-muted">
          {linkCount === null ? '' : t('cmp.links_count', { n: linkCount })}
        </span>
      </summary>
      {/* Deadline propose (CEO/PM/PMO): PATCH end_date → AI auto-proposes scenario+draft. */}
      <div className="u-row u-mb-2">
        <label className="u-txt-sm" htmlFor="cmp-deadline-input">{deadline ? t('cmp.deadline_current', { d: deadline }) : t('cmp.deadline_plain')}</label>
        <input id="cmp-deadline-input" type="date" value={deadlineInput} onChange={e => setDeadlineInput(e.target.value)} className="input-sm" />
        <button className="btn btn-secondary" onClick={saveDeadline} disabled={busy || !deadlineInput || deadlineInput === deadline}>{t('cmp.tab_deadline2')}</button>
      </div>
      {replan && !replan.skipped && replan.draft && (
        <div className="empty u-mb-2" style={{ textAlign: 'left' }}>
          <div className="u-txt-base">
            <strong>{t('cmp.ai_scenario')}{replan.scenario?.id})</strong>
            {' — '}{replan.out?.feasible ? t('cmp.feasible_days', { days: replan.out.days_saved }) : t('cmp.not_feasible')}
            {(replan.autoExcluded?.length > 0) && (
              <span style={{ color: 'var(--c-text-2)' }}>{t('cmp.suffix_auto_excluded')}{t('cmp.summary_rows_names', { n: replan.autoExcluded.length, names: replan.autoExcluded.map(c => c.name).join(', ') })}</span>
            )}
          </div>
          <div className="u-txt-sm u-mt-1">{gist(replan.draft.body)}</div>
          <details className="u-txt-sm u-mt-1">
            <summary style={{ cursor: 'pointer', color: 'var(--c-primary)' }}>{t('cmp.view_full_ai')}</summary>
            <div className="u-mt-1" style={{ whiteSpace: 'pre-wrap' }}>{replan.draft.body}</div>
          </details>
          <div className="u-txt-xs u-muted u-mt-1">{t('cmp.ceo_gate')}</div>
        </div>
      )}
      {replan?.skipped && (
        <div className="empty u-mb-2">{t('cmp.deadline_no_ai')}{replan.reason || 'n/a'}</div>
      )}
      <div className="u-row u-mb-2">
        <button className="btn btn-secondary" onClick={autoChain} disabled={busy}>
          <ICON.bp size={12} />{t('cmp.auto_chain')}</button>
        {!canCompress && (
          <span className="u-txt-sm u-muted">{t('cmp.enterprise_only')}</span>
        )}
      </div>
      {/* Manual links (P1): create + delete — server shipped in v0.6.0, UI only auto-chain. */}
      <div className="u-row u-mb-2">
        <input value={newPred} onChange={e => setNewPred(e.target.value)} placeholder="pred_id" inputMode="numeric" list="dep-activity-ids" className="input-sm" style={{ width: 80 }} />
        <select className="input-sm" value={newType} onChange={e => setNewType(e.target.value)} title={t('cmp.dep_type_hint')}>
          <option value="FS">FS</option>
          <option value="SS">SS</option>
          <option value="FF">FF</option>
        </select>
        <input value={newSucc} onChange={e => setNewSucc(e.target.value)} placeholder="succ_id" inputMode="numeric" list="dep-activity-ids" className="input-sm" style={{ width: 80 }} />
        <datalist id="dep-activity-ids">
          {depItems.slice(0, 200).map(a => <option key={a.id} value={a.id}>{a.name_vi || a.name_en || `#${a.id}`}</option>)}
        </datalist>
        <input value={newLag} onChange={e => setNewLag(e.target.value)} placeholder="lag" inputMode="numeric" title="lag_days" className="input-sm" style={{ width: 56 }} />
        <button className="btn btn-secondary" data-testid="compress-add-link" onClick={createLink} disabled={busy}>{t('cmp.add_link')}</button>
      </div>
      {links.length > 0 && (
        <div className="data-table u-mb-3"><div className="data-table-body"><table>
          <thead><tr><th scope="col">{th("ID")}</th><th scope="col">{th("Trước")}</th><th scope="col">{th("Loại")}</th><th scope="col">{th("Sau")}</th><th scope="col">{th("Độ trễ")}</th><th scope="col"></th></tr></thead>
          <tbody>
            {links.slice(0, 50).map(l => (
              <tr key={l.id}>
                <td><code>{l.id}</code></td>
                <td style={{ fontSize: 12 }}>{l.pred_name || `#${l.predecessor_id}`}</td>
                <td><code>{l.link_type}</code></td>
                <td style={{ fontSize: 12 }}>{l.succ_name || `#${l.successor_id}`}</td>
                <td className="num">{l.lag_days ?? 0}</td>
                <td><button className="btn btn-secondary btn-sm" onClick={() => deleteLink(l.id)} disabled={busy} title={t('cmp.btn_delete_link')}>×</button></td>
              </tr>
            ))}
          </tbody>
        </table></div></div>
      )}
      {canCompress && (
        <>
        <div className="u-row u-mb-2">
          <label className="u-txt-sm" htmlFor="cmp-target-input">{t('cmp.target_before')}</label>
          <input id="cmp-target-input" type="date" value={target} onChange={e => { setTarget(e.target.value); clearPreview(); }} className="input-sm" />
          <button className="btn btn-secondary" onClick={() => runPreview()} disabled={busy || !target}>
            <ICON.eye size={12} />{t('cmp.preview')}</button>
        </div>
        <div className="u-row u-mb-3">
          <label className="u-txt-sm" htmlFor="cmp-gap-from">{t('cmp.break_from_to')}</label>
          <input id="cmp-gap-from" type="date" value={gapFrom} onChange={e => setGapFrom(e.target.value)} className="input-sm" />
          <input id="cmp-gap-to" aria-label={t('cmp.break_from_to')} type="date" value={gapTo} onChange={e => setGapTo(e.target.value)} className="input-sm" />
          <button className="btn btn-secondary" disabled={busy || !gapFrom || !gapTo || gapFrom > gapTo}
            onClick={() => { setGaps(g => [...g, { from: gapFrom, to: gapTo }]); setGapFrom(''); setGapTo(''); clearPreview(); }}>{t('cmp.add')}</button>
          {gaps.map((g, i) => (
            <span key={i} className="badge u-txt-xs">
              {g.from}→{g.to}
              <button onClick={() => { setGaps(gaps.filter((_, j) => j !== i)); clearPreview(); }} style={{ marginLeft: 'var(--space-1)', cursor: 'pointer', border: 0, background: 'transparent' }} title={t('cmp.btn_delete')}>×</button>
            </span>
          ))}
          {excluded.length > 0 && (
            <span className="badge u-txt-xs">
              {t('cmp.excluded_badge', { n: excluded.length })}
              <button onClick={() => { setExcluded([]); clearPreview(); }} style={{ marginLeft: 'var(--space-1)', cursor: 'pointer', border: 0, background: 'transparent' }} title={t('cmp.btn_drop_exclusion')}>×</button>
            </span>
          )}
        </div>
        </>
      )}
      {canCompress && preview && (
        <div>
          {(preview.holidays_applied?.length > 0 || preview.suspensions_applied?.length > 0) && (
            <div className="u-txt-sm u-muted u-mb-2">
              {t('cmp.holidays_applied')} {[...(preview.holidays_applied || []), ...(preview.suspensions_applied || []).map(g => `${g.from}→${g.to}`)].join(', ')}
            </div>
          )}
          {(preview.summary_candidates?.length > 0) && (
            <div className="empty u-mb-2">
              {t('cmp.summary_detected', { n: preview.summary_candidates.length, names: preview.summary_candidates.map(c => c.name).join(', ') })}
              <button className="btn btn-secondary u-ml-2" onClick={excludeAndPreview} disabled={busy}>{t('cmp.tab_exclude2')}</button>
            </div>
          )}
          <div className="stat-strip u-mb-2">
            <div className="stat"><div className="label">{t('cmp.before')}</div><div className="value">{preview.before_days}d</div></div>
            <div className="stat"><div className="label">{t('g.sau')}</div><div className="value" style={{ color: 'var(--c-on-track)' }}>{preview.after_days}d</div></div>
            <div className="stat"><div className="label">{t('cmp.st_saving')}</div><div className="value">−{preview.days_saved}d</div></div>
            <div className="stat"><div className="label">{t('cmp.st_done_est')}</div><div className="value">{(preview.calendar_end || '').slice(0, 10)}</div></div>
            <div className="stat"><div className="label">{t('cmp.feasible')}</div><div className="value">{preview.feasible ? '✓' : '✗'}</div></div>
          </div>
          {!preview.feasible ? (
            <div className="empty">
              {t('cmp.cannot_reach', { target })}{(preview.bottleneck || []).some(b => b.locked) ? t('cmp.locked_suffix') : ''}: {(preview.bottleneck || []).map(b => `${b.locked ? '🔒 ' : ''}${b.name || `#${b.id}`}`).join(', ') || '—'}
            </div>
          ) : (
            <>
              <div className="data-table"><div className="data-table-body"><table>
                <thead><tr><th scope="col">{th("Hạng mục")}</th><th scope="col" className="num">{th("Cũ (ngày)")}</th><th scope="col" className="num">{th("Mới")}</th><th scope="col">{th("Bắt đầu mới")}</th><th scope="col">{th("Kết thúc mới")}</th><th scope="col">{th("Khoá")}</th></tr></thead>
                <tbody>
                  {(showAllItems ? preview.per_item : preview.per_item.slice(0, 8)).map(p => (
                    <tr key={p.id}>
                      <td style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name || `#${p.id}`}</td>
                      <td className="num">{p.old_dur}</td>
                      <td className="num">{p.new_dur}{p.at_floor ? t('cmp.floor_suffix') : ''}</td>
                      <td style={{ fontSize: 12 }}>{(p.new_start || '').slice(0, 10)}</td>
                      <td style={{ fontSize: 12 }}>{(p.new_end || '').slice(0, 10)}</td>
                      <td>{p.was_critical ? <span className="badge workflow-REVIEW">KEY</span> : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div></div>
              {(preview.per_item?.length > 8) && (
                <button className="btn btn-secondary btn-sm u-mt-1" onClick={() => setShowAllItems(v => !v)}>
                  {showAllItems ? t('cmp.collapse_items', { shown: 8, total: preview.per_item.length }) : t('cmp.expand_items', { n: preview.per_item.length })}
                </button>
              )}
              <div className="u-row u-mt-2">
                <label className="u-txt-sm" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <input type="checkbox" checked={understood} onChange={e => setUnderstood(e.target.checked)} />{t('cmp.agree_overwrite')}</label>
                <button className="btn" onClick={applyScenario} disabled={busy || !understood}>
                  <ICON.check size={12} />{t('cmp.apply_days', { days: preview.days_saved })}
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {/* Scenarios: admin/CEO quản lý toàn bộ (đổi tên, tính lại mục tiêu, xóa nháp) + rollback. */}
      {canCompress && scenarios.length > 0 && (
        <div className="u-mt-3">
          <div className="section-title u-txt-sm">{t('cmp.scenarios_title', { n: scenarios.length })}</div>
          <div className="data-table"><div className="data-table-body"><table>
            <thead><tr><th scope="col">{th("ID")}</th><th scope="col">{th("Tên")}</th><th scope="col">{th("Mục tiêu")}</th><th scope="col">{th("Trạng thái")}</th><th scope="col">{th("Tạo lúc")}</th><th scope="col"></th></tr></thead>
            <tbody>
              {scenarios.map(s => (
                <tr key={s.id}>
                  <td><code>{s.id}</code></td>
                  <td style={{ fontSize: 12 }}>
                    {editingId === s.id ? (
                      <input value={editName} onChange={e => setEditName(e.target.value)} style={{ width: 160, padding: 4 }} placeholder={t('cmp.lbl_new_name')} />
                    ) : (s.name || '—')}
                  </td>
                  <td style={{ fontSize: 12 }}>
                    {editingId === s.id ? (
                      <input type="date" value={editTarget} onChange={e => setEditTarget(e.target.value)} style={{ padding: 4 }} title={t('cmp.lbl_new_target')} />
                    ) : (s.target_end_date || '').slice(0, 10)}
                  </td>
                  <td><span className="badge">{s.status}</span></td>
                  <td style={{ fontSize: 12 }}>{formatApiTime(s.created_at)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {editingId === s.id ? (<>
                      <button className="btn btn-secondary btn-sm" onClick={() => saveEdit(s.id)} disabled={busy}>{t('cmp.save')}</button>{' '}
                      <button className="btn btn-secondary btn-sm" onClick={() => setEditingId(null)} disabled={busy}>{t('cmp.btn_cancel2')}</button>
                    </>) : (<>
                      {s.status === 'APPLIED' && (
                        <><button className="btn btn-secondary btn-sm" onClick={() => rollbackScenario(s.id)} disabled={busy}>{t('g.rollback')}</button>{' '}</>
                      )}
                      {canManage && s.status !== 'APPLIED' && (
                        <><button className="btn btn-secondary btn-sm" onClick={() => startEdit(s)} disabled={busy} title={t('cmp.btn_recalc')}>{t('cmp.btn_edit')}</button>{' '}</>
                      )}
                      {canManage && s.status === 'DRAFT' && (
                        <button className="btn btn-secondary btn-sm" onClick={() => deleteScenario(s.id)} disabled={busy} title={t('cmp.btn_delete_draft')}>{t('cmp.btn_delete')}</button>
                      )}
                    </>)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div></div>
        </div>
      )}
    </details>
  );
}
