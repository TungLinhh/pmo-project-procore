import { usePermissions } from '../hooks/usePermission.js';
// UI-019: Approval Center - inline expand + confirm + same API/logic.
// Pha 9: shop drawing và material submittal legacy đã nghỉ hưu — cả hai là
// `submittals` v2 (type = SHOP_DRAWING | MATERIAL). Duyệt/từ chối đi qua
// /api/submittals/:id/reviews, nên nhiều cấp hoạt động cùng một cơ chế.
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { t, useLang } from '../i18n/index.js';
import { submittals, request, requestPage, getUser } from '../api/index.js';
import { toast } from '../components/toast.js';
import { ICON } from '../icons.jsx';
import { useConfirm } from '../components/confirm-context.js';
import TablePagination from '../components/TablePagination.jsx';
import Modal from '../components/Modal.jsx';
import PageShell from '../components/PageShell.jsx';
import PageState from '../components/PageState.jsx';
import PlannerApprovalQueue from './PlannerApprovalQueue.jsx';
import ApprovalTrail from '../components/ApprovalTrail.jsx';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { formatApiDay, formatApiNumber } from '../utils/datetime.js';

const PAGE = 20;

function ApprovalContent({ access }) {
  useLang(); // tiêu đề trang đổi theo nút [VI|EN]
  const [shopItems, setShopItems] = useState([]);
  const [submittalItems, setSubmittalItems] = useState([]);
  const [paymentItems, setPaymentItems] = useState([]);
  // Tổng server báo cho từng loại: màn này lấy `limit=20` nên phải nói rõ
  // còn bao nhiêu, nếu không 20/47 trông y hệt 20/20.
  const [counts, setCounts] = useState({ shop: null, submittal: null, payment: null });
  const [pages, setPages] = useState({ shop: 1, submittal: 1, payment: 1 });
  const [selectedProject] = useProjectSelection();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [rejectModal, setRejectModal] = useState(null); // { type, id, label }
  const [rejectReason, setRejectReason] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [expandedId, setExpandedId] = useState(null); // { type, id }
  const [detailCache, setDetailCache] = useState({});
  const [detailLoading, setDetailLoading] = useState(false);
  const confirm = useConfirm();
  const loadGeneration = useRef(0);

  const busyKey = (kind, id) => `${kind}-${id}`;
  const off = (n) => (n - 1) * PAGE;
  // Nhãn trạng thái hiển thị: mã máy (REVIEWING, PENDING…) chỉ dành cho EN; ở VI
  // phải ra chữ Việt. Dùng bảng dịch sẵn có của submittal / trạng thái chung.
  const statusText = (type, status) => {
    if (!status) return '—';
    const key = type === 'payment' ? `data.status.${status}` : `subm.status.${status}`;
    const translated = t(key);
    return translated === key ? status : translated;
  };

  async function load(projectId) {
    const pid = projectId ?? selectedProject;
    if (!pid) return;
    const generation = ++loadGeneration.current;
    setLoading(true); setLoadError(null);
    try {
      const [shopPage, subPage, payPage] = await Promise.all([
        requestPage(`/projects/${pid}/submittals?type=SHOP_DRAWING&status_in=SUBMITTED,REVIEWING&limit=${PAGE}&offset=${off(pages.shop)}`),
        requestPage(`/projects/${pid}/submittals?type=MATERIAL&status_in=SUBMITTED,REVIEWING&limit=${PAGE}&offset=${off(pages.submittal)}`),
        requestPage(`/projects/${pid}/payment-requests?status=PENDING&limit=${PAGE}&offset=${off(pages.payment)}`),
      ]);
      if (generation !== loadGeneration.current) return;
      setShopItems(shopPage.rows);
      setSubmittalItems(subPage.rows);
      setPaymentItems(payPage.rows);
      setCounts({ shop: shopPage.total, submittal: subPage.total, payment: payPage.total });
    } catch (e) {
      if (generation !== loadGeneration.current) return;
      setLoadError(e); setShopItems([]); setSubmittalItems([]); setPaymentItems([]);
      setCounts({ shop: null, submittal: null, payment: null }); setRejectModal(null);
    } finally {
      if (generation === loadGeneration.current) setLoading(false);
    }
  }

  useEffect(() => {
    const generationRef = loadGeneration;
    if (selectedProject) load(selectedProject);
    else setLoading(false);
    return () => { generationRef.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProject, pages.shop, pages.submittal, pages.payment]);

  // Quyết xong một mục thì nó rời hàng đợi: phải giảm cả tổng server đang hiển
  // thị (KPI "đang chờ" + thanh phân trang), không chỉ xoá khỏi mảng. Trang
  // hiện tại vừa rỗng thì lùi một trang, nếu không người dùng nhìn trang trống
  // trong khi dữ liệu vẫn còn ở trang trước.
  const removeFrom = (type, id) => {
    setCounts((prev) => (Number.isFinite(prev[type])
      ? { ...prev, [type]: Math.max(0, prev[type] - 1) }
      : prev));
    const rows = type === 'shop' ? shopItems : type === 'submittal' ? submittalItems : paymentItems;
    if (rows.length <= 1 && pages[type] > 1) {
      setPages((prev) => ({ ...prev, [type]: prev[type] - 1 }));
    }
    if (type === 'shop') setShopItems((list) => list.filter((x) => x.id !== id));
    else if (type === 'submittal') setSubmittalItems((list) => list.filter((x) => x.id !== id));
    else setPaymentItems((list) => list.filter((x) => x.id !== id));
  };

  /** Cấp đang chờ của một submittal (một request, nguồn duy nhất là engine). */
  async function currentLevel(id) {
    const detail = await submittals.get(id);
    const level = detail?.approval?.current_level;
    if (!Number.isInteger(level)) throw new Error(t('ap.err_no_instance'));
    return { level, total: detail.approval.total_levels };
  }

  async function reviewSubmittal(type, id, result) {
    const { level, total } = await currentLevel(id);
    const body = { level, result };
    if (result === 'REJECTED') body.comment = rejectReason.trim();
    const r = await submittals.addReview(id, body);
    if (r?.approval?.status === 'APPROVED' || r?.approval?.status === 'REJECTED') removeFrom(type, id);
    else {
      // Còn cấp sau: giữ dòng, tải lại chi tiết để hiện cấp kế tiếp.
      setDetailCache((prev) => { const next = { ...prev }; delete next[`${type}-${id}`]; return next; });
      toast.success(t('ap.toast_level_done').replace('{level}', String(level)).replace('{total}', String(total)));
    }
    setExpandedId(null);
    return r;
  }

  async function approve(type, id) {
    const ok = await confirm({
      title: t('ap.confirm_approve'),
      message: type === 'payment'
        ? t('ap.confirm_approve_payment', { id })
        : t('ap.confirm_approve_submittal', { id }),
      confirmText: t('ap.btn_approve'),
      confirmStyle: 'primary',
    });
    if (!ok) return;
    setBusyId(busyKey(type, id));
    try {
      if (type === 'payment') {
        await request(`/payment-requests/${id}`, { method: 'PUT', body: { status: 'APPROVED' } });
        toast.success(`Payment request #${id} ${t('ap.state_approved')}`);
        removeFrom(type, id);
      } else {
        const r = await reviewSubmittal(type, id, 'APPROVED');
        if (r?.approval?.status === 'APPROVED') toast.success(`Hồ sơ #${id} ${t('ap.state_approved')}`);
      }
    } catch (e) { toast.error(e.message); setRejectModal(null); }
    finally { setBusyId(null); }
  }

  function openReject(type, id, label) {
    setRejectModal({ type, id, label });
    setRejectReason('');
  }

  async function submitReject() {
    if (!rejectReason.trim()) { toast.error(t('ap.need_reject_reason')); return; }
    const { type, id } = rejectModal;
    setBusyId(busyKey(type, id));
    try {
      if (type === 'payment') {
        await request(`/payment-requests/${id}`, { method: 'PUT', body: { status: 'REJECTED', notes: rejectReason } });
        toast.success('Payment #' + id + t('ap.suffix_rejected'));
        removeFrom(type, id);
      } else {
        await reviewSubmittal(type, id, 'REJECTED');
        toast.success(`Hồ sơ #${id} ${t('ap.state_rejected')}`);
      }
      setRejectModal(null);
      setExpandedId(null);
    } catch (e) { toast.error(e.message); /* giữ hộp từ chối + lý do để sửa/thử lại */ }
    finally { setBusyId(null); }
  }

  async function toggleExpand(type, id) {
    if (expandedId && expandedId.type === type && expandedId.id === id) { setExpandedId(null); return; }
    setExpandedId({ type, id });
    const key = `${type}-${id}`;
    if (detailCache[key]) return;
    setDetailLoading(true);
    try {
      const r = type === 'payment' ? await request(`/payment-requests/${id}`) : await submittals.get(id);
      setDetailCache((prev) => ({ ...prev, [key]: r }));
    } catch (e) {
      setDetailCache((prev) => ({ ...prev, [key]: { error: e.message } }));
    } finally { setDetailLoading(false); }
  }

  const totalPending = Object.values(counts).every(Number.isFinite)
    ? Object.values(counts).reduce((sum, count) => sum + count, 0)
    : shopItems.length + submittalItems.length + paymentItems.length;

  if (loadError && !shopItems.length && !submittalItems.length && !paymentItems.length) {
    return <PageState error={loadError} retry={() => load()} />;
  }

  const canDecide = (type) => access.can(type === 'payment' ? 'payment' : type === 'submittal' ? 'material' : 'shop', 'approve');

  function renderItem(type, i) {
    const isExpanded = expandedId && expandedId.type === type && expandedId.id === i.id;
    const detail = detailCache[`${type}-${i.id}`];
    const label = i.code || i.request_no || `#${i.id}`;
    const pendingLevel = detail?.approval?.current_level;
    const status = i.status || (type === 'payment' ? 'PENDING' : 'SUBMITTED');
    return (
      <div key={i.id} style={{ borderBottom: '1px solid var(--c-border)' }}>
        <div style={{ padding: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
              <span className="badge" style={{ background: 'var(--c-surface-2)', color: 'var(--c-text-2)' }}>
                {type === 'shop' ? t('g.shop') : type === 'submittal' ? t('g.submittal') : t('g.payment')}
              </span>
              <span style={{ fontWeight: 600, fontSize: 13 }}>{label}</span>
              <span className={`badge workflow-${status}`}>{statusText(type, status)}</span>
            </div>
            <div style={{ color: 'var(--c-text-2)', fontSize: 12 }}>
              {/* Chỉ nói "cấp đang chờ" khi đã biết thật (chi tiết đã tải); trước đó
                  hiện "Cấp đang chờ: —" cạnh nút Duyệt là nói dối về dữ liệu. */}
              {type !== 'payment' && <>{Number.isInteger(pendingLevel) ? `${t('ap.level_pending')}: ${pendingLevel} · ` : ''}{i.title_vi || i.title_en || '—'}</>}
              {type === 'payment' && <>{t('ap.amount')}: {formatApiNumber(i.amount)} · {t('ap.due')}: {formatApiDay(i.due_date)}</>}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {canDecide(type) && <button className="btn" onClick={() => approve(type, i.id)} disabled={busyId === busyKey(type, i.id)}>
              <ICON.check size={12} />{busyId === busyKey(type, i.id) ? '…' : t('g.approve')}
            </button>}
            {canDecide(type) && <button className="btn btn-secondary" onClick={() => openReject(type, i.id, label)}>
              <ICON.x size={12} />{t('g.reject')}
            </button>}
            <button className="btn btn-secondary" onClick={() => toggleExpand(type, i.id)}>
              <ICON.eye size={12} />{isExpanded ? t('g.hide') : t('g.view_details')}
            </button>
          </div>
        </div>
        {isExpanded && (
          <div style={{ padding: '0 14px 14px 14px', background: 'var(--c-surface-2)', borderTop: '1px solid var(--c-border)' }}>
            <div style={{ padding: '12px 0', fontSize: 12, color: 'var(--c-text-2)' }}>
              {detailLoading && !detail ? t('ap.busy_detail') :
                detail?.error ? <span style={{ color: 'var(--c-critical)' }}>{t('ap.detail_error')}: {detail.error}</span> :
                !detail ? t('ap.empty_detail') :
                detail.approval ? <ApprovalTrail approval={detail.approval} /> :
                <div style={{ fontSize: 12 }}>
                  <div>{detail.request_no || detail.code || ''}</div>
                  <div>{t('ap.amount_label')}: {detail.amount ?? '—'}</div>
                  <div>{t('ap.state_label')}: {detail.status || ''}</div>
                </div>}
            </div>
            <div style={{ display: 'flex', gap: 6, paddingBottom: 12, borderTop: '1px dashed var(--c-border)', paddingTop: 10 }}>
              {canDecide(type) && <button className="btn" onClick={() => approve(type, i.id)} disabled={busyId === busyKey(type, i.id)}>
                <ICON.check size={12} />{busyId === busyKey(type, i.id) ? '...' : t('ap.btn_approve_detail')}
              </button>}
              {canDecide(type) && <button className="btn btn-secondary" onClick={() => openReject(type, i.id, label)}>
                <ICON.x size={12} />{t('ap.btn_reject_detail')}
              </button>}
            </div>
          </div>
        )}
      </div>
    );
  }

  const sections = [
    { type: 'shop', title: t('ap.shop_review'), unit: 'unit.drawing', empty: 'ap.empty_shop', items: shopItems },
    { type: 'submittal', title: t('ap.material_submittal'), unit: 'unit.material', empty: 'ap.empty_submittal', items: submittalItems },
    { type: 'payment', title: t('ap.payment_request'), unit: 'unit.payment', empty: 'ap.empty_payment', items: paymentItems },
  ];

  return (
    <div>
      <div className="approval-toolbar">
        <div className="meta">{totalPending} {t('planner.pending_items')} {loading ? t('ap.busy_loading_paren') : ''}</div>
        <div className="page-header-right">
          <button className="btn btn-secondary" onClick={() => load()} disabled={loading}><ICON.refresh size={12} />{t('g.refresh')}</button>
        </div>
      </div>

      <div className="stat-strip">
        <div className="stat"><div className="label">{t('g.pending')}</div><div className="value" data-testid="approval-kpi-pending" style={{ color: 'var(--c-watch)' }}>{totalPending}</div></div>
        <div className="stat"><div className="label">{t('ap.shop_review')}</div><div className="value" data-testid="approval-kpi-shop">{counts.shop ?? shopItems.length}</div></div>
        <div className="stat"><div className="label">{t('ap.material_submittal')}</div><div className="value" data-testid="approval-kpi-submittal">{counts.submittal ?? submittalItems.length}</div></div>
        <div className="stat"><div className="label">{t('ap.payment_request')}</div><div className="value" data-testid="approval-kpi-payment">{counts.payment ?? paymentItems.length}</div></div>
      </div>

      {sections.map((section) => (
        <div key={section.type} data-testid={`approval-section-${section.type}`}>
          <h2 style={{ fontSize: 14, marginTop: 20, marginBottom: 8 }}>{section.title}</h2>
          {(counts[section.type] ?? 0) > 0 && (
            <TablePagination
              page={pages[section.type]} pageCount={Math.max(1, Math.ceil(counts[section.type] / PAGE))} total={counts[section.type]}
              pageSize={PAGE} unitKey={section.unit}
              onPageChange={(n) => setPages((p) => ({ ...p, [section.type]: n }))}
            />
          )}
          <div className="data-table">
            {loading ? <div className="empty">{t('ap.busy_loading')}</div> :
              section.items.length === 0 ? <div className="empty">{t(section.empty)}</div> :
              section.items.map((i) => renderItem(section.type, i))}
          </div>
        </div>
      ))}

      {totalPending === 0 && !loading && (
        <div className="empty" style={{ marginTop: 30, padding: 40, textAlign: 'center', color: 'var(--c-text-2)' }}>{t('ap.toast_all_done')}</div>
      )}

      {rejectModal && (
        <Modal onClose={() => setRejectModal(null)} maxWidth={520}>
          <h3>{t('g.reject')}: {rejectModal.label}</h3>
          <p className="meta">{t('ap.reject_reason_hint')}</p>
          <textarea value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} rows={4} style={{ width: '100%', padding: 8, border: '1px solid var(--c-border)', borderRadius: 6, fontFamily: 'inherit' }} placeholder={t('ap.reject_ph')} />
          <div style={{ display: 'flex', gap: 8, marginTop: 12, justifyContent: 'flex-end' }}>
            <button className="btn btn-secondary" onClick={() => setRejectModal(null)}>{t('ap.btn_cancel')}</button>
            <button className="btn" style={{ background: 'var(--c-critical)', color: '#fff' }} onClick={submitReject} disabled={busyId}>
              {busyId ? t('ap.busy_working') : t('ap.confirm_reject')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

export default function Approval() {
  useLang();
  const [params, setParams] = useSearchParams();
  const user = getUser();
  const access = usePermissions();
  const mayApprovePlanner = user?.role === 'admin' || (user?.role === 'pmo' && user?.is_ceo);
  const active = params.get('tab') === 'planner' ? 'planner' : 'business';
  function selectTab(tab) {
    const next = new URLSearchParams(params);
    if (tab === 'planner') next.set('tab', 'planner');
    else next.delete('tab');
    setParams(next);
  }
  const tabIds = mayApprovePlanner ? ['business', 'planner'] : ['business'];
  const panelTab = active === 'planner' && mayApprovePlanner ? 'planner' : 'business';
  function onTabKeyDown(event) {
    const index = tabIds.indexOf(panelTab);
    let next = null;
    if (event.key === 'ArrowRight') next = tabIds[(index + 1) % tabIds.length];
    else if (event.key === 'ArrowLeft') next = tabIds[(index - 1 + tabIds.length) % tabIds.length];
    else if (event.key === 'Home') next = tabIds[0];
    else if (event.key === 'End') next = tabIds[tabIds.length - 1];
    if (!next) return;
    event.preventDefault();
    selectTab(next);
    document.getElementById(`approval-${next}-tab`)?.focus();
  }
  if (access.loading) return <PageState kind="loading" />;
  if (access.error) return <PageState error={access.error} retry={access.retry} />;
  if (!access.can('approval', 'read')) return <PageState kind="forbidden" />;
  return <PageShell title={t('nav.approval')} description={t('planner.approval_center_description')}>
    <nav className="approval-tabs" role="tablist" aria-label={t('workspace.tabs')} data-testid="approval-tabs" onKeyDown={onTabKeyDown}>
      <button type="button" id="approval-business-tab" role="tab" aria-selected={active === 'business'} aria-controls="approval-panel" tabIndex={active === 'business' ? 0 : -1} data-testid="approval-business-tab" onClick={() => selectTab('business')}>{t('planner.operational_approvals')}</button>
      {mayApprovePlanner && <button type="button" id="approval-planner-tab" role="tab" aria-selected={active === 'planner'} aria-controls="approval-panel" tabIndex={active === 'planner' ? 0 : -1} data-testid="approval-planner-tab" onClick={() => selectTab('planner')}>{t('planner.planner_approvals')}</button>}
    </nav>
    <div role="tabpanel" id="approval-panel" aria-labelledby={`approval-${panelTab}-tab`}>
      {active === 'planner' && mayApprovePlanner ? <PlannerApprovalQueue /> : active === 'planner' ? <PageState kind="empty" reason={t('planner.awaiting_ceo_admin')} /> : <ApprovalContent access={access} />}
    </div>
  </PageShell>;
}
