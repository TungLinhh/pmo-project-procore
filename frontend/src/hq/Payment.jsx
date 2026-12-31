import { usePermissions } from '../hooks/usePermission.js';
import PageState from '../components/PageState.jsx';
import LoadFailure from '../components/LoadFailure.jsx';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
// Payment page (Mục 6.4) — contract → invoice → payment_request → payment.
import { useEffect, useState } from 'react';
import { useAsyncResource, useKeyedState } from '../hooks/useAsyncResource.js';
import { Link } from 'react-router-dom';
import { authorizedFetch, projects, getToken, getUser, defaultProjectId, request, requestPage } from '../api/index.js';
import { ICON } from '../icons.jsx';
import PieChart from '../components/PieChart.jsx';
import PieTooltip from '../components/PieTooltip.jsx';
import { toast } from '../components/toast.js';
import { useConfirm } from '../components/confirm-context.js';
import TablePagination from '../components/TablePagination.jsx';
import { formatApiCurrency, formatApiDay, formatApiNumber, formatApiTime, isLegacyDateText, todayLocal } from '../utils/datetime.js';
import { newId } from '../utils/id.js';
import { t, th, useLang } from '../i18n/index.js';
import Modal from '../components/Modal.jsx';
import UploadWizard from '../components/UploadWizard.jsx';

function statusLabels() {
  return {
  PENDING: t('pay.st_waiting'),
  SUBMITTED: t('pay.st_submitted'),
  APPROVED: t('pay.st_approved'),
  REJECTED: t('pay.act_reject'),
  PAID: t('pay.st_paid'),
};
}

export default function Payment() {
  useLang(); // re-render table headers on VI/EN toggle
  const confirm = useConfirm();
  const me = getUser() || {};
  const access=usePermissions();
  const canRead=access.can('payment','read');
  const canPay = access.can('payment','write') && (me.role === 'admin' || me.role === 'accounting');
  const canManageRequest = access.can('payment','write') && ['admin', 'accounting', 'pm', 'pmo'].includes(String(me.role || '').toLowerCase());
  const canUpload = access.can('file_upload', 'write');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [selectedProject, setSelectedProject] = useProjectSelection();
  const [projectError, setProjectError] = useState(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [hovered, setHovered] = useState(null);
  // AR (receivables) is Mid(read)/Enterprise(full) only — Small (AP-only) gets
  // 403 from the API; skip the fetch and hide the section (hide, not delete).
  // ERP round-trip (v0.9.0, Enterprise 'erp-export'): ledger export, vendor
  // CSV import with match suggestions, SFTP push per profile + push log.
  const [profiles, setProfiles] = useState([]);
  const [pushProfile, setPushProfile] = useState('');
  const [pushLog, setPushLog] = useState([]);
  const [vendorSugs, setVendorSugs] = useState(null);
  const [erpBusy, setErpBusy] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [addForm, setAddForm] = useState({ contract_id: '', invoice_id: '', request_no: '', amount: '', retention_amount: 0, due_date: '' });
  const [addBusy, setAddBusy] = useState(false);
  const [paying, setPaying] = useState(null);
  const [deciding, setDeciding] = useState(null);
  const [releasing, setReleasing] = useState(null);
  const [lastPayment, setLastPayment] = useState(null);
  const [payForm, setPayForm] = useState(null);
  const [requestStatus, setRequestStatus] = useState('');
  // T34: ONE flat queue — server paging, page 20 dòng. Không cắt client.
  const viewKey = JSON.stringify([selectedProject, requestStatus]);
  const [queuePage, setQueuePage] = useKeyedState(viewKey, 1);
  const QUEUE_SIZE = 20;
  const [knownQueueTotal, setKnownQueueTotal] = useState(null);
  // Hợp đồng đang mở chi tiết (gộp, một lúc một cái).
  const [openContract, setOpenContract] = useKeyedState(viewKey, null);
  const [ledgerPage, setLedgerPage] = useKeyedState(viewKey, 1);
  const [ledgerPageSize, setLedgerPageSize] = useState(25);
  const [arSheet, setArSheet] = useKeyedState(`${selectedProject}:${reloadTick}`, '');

  useEffect(() => {
    projects.list().then(list => {
      setProjectError(null);
      setSelectedProject(current => current || defaultProjectId(list));
    }).catch(e => { const err = new Error(t('pay.err_projects') + e.message); err.requestId = e.requestId; setProjectError(err); });
  }, [reloadTick, setSelectedProject]);

  const mainResource = useAsyncResource(canRead && selectedProject ? `${selectedProject}:${reloadTick}` : null, async signal => {
        const options = { signal };
        const [cs, invList, paymentRows, ent, prSummary] = await Promise.all([
          request(`/projects/${selectedProject}/contracts`, options),
          request(`/projects/${selectedProject}/invoices?limit=1000`, options),
          request(`/projects/${selectedProject}/payments?limit=2000`, options),
          request('/me/entitlements', options),
          request(`/projects/${selectedProject}/payment-requests/summary`, options),
        ]);
        const okAR = Array.isArray(ent?.features) && (ent.features.includes('ar-read') || ent.features.includes('ar-full'));
        const [arcs, lines] = okAR ? await Promise.all([
          request(`/projects/${selectedProject}/ar-contracts`, options), request(`/projects/${selectedProject}/ar-lines`, options),
        ]) : [[], []];
        const invs = {}; for (const inv of invList || []) (invs[inv.contract_id] ||= []).push(inv);
        return { contracts: Array.isArray(cs) ? cs : [], summary: prSummary && !prSummary.error ? prSummary : null,
          invoices: invs, payments: Array.isArray(paymentRows) ? paymentRows : [], canAR: okAR, canERP: Array.isArray(ent?.features) && ent.features.includes('erp-export'), arContracts: arcs || [], arLines: lines || [] };
  }, { contracts: [], summary: null, invoices: {}, payments: [], canAR: false, canERP: false, arContracts: [], arLines: [] });
  const { contracts, summary, invoices, payments, canAR, canERP, arContracts, arLines } = mainResource.data;
  const loading = mainResource.loading;
  const setPayments = update => mainResource.setData(previous => ({ ...previous, payments: typeof update === 'function' ? update(previous.payments) : update }));

  // T34: hàng đợi phẳng — filter status + phân trang ở server, tổng từ header.
  const queuePageCount = Math.max(1, Math.ceil((knownQueueTotal ?? 0) / QUEUE_SIZE));
  const safeQueuePage = knownQueueTotal == null ? queuePage : Math.min(Math.max(1, queuePage), queuePageCount);
  const queueResource = useAsyncResource(canRead && selectedProject ? JSON.stringify([selectedProject, reloadTick, requestStatus, safeQueuePage]) : null, async signal => {
        const params = new URLSearchParams({ limit: String(QUEUE_SIZE), offset: String((safeQueuePage - 1) * QUEUE_SIZE) });
        if (requestStatus) params.set('status', requestStatus);
        const { rows, total } = await requestPage(`/projects/${selectedProject}/payment-requests?${params}`, { signal });
        setKnownQueueTotal(total);
        return { queueItems: Array.isArray(rows) ? rows : [], queueTotal: total };
  }, { queueItems: [], queueTotal: null });
  const { queueItems, queueTotal } = queueResource.data;
  const queueLoading = queueResource.loading;
  const loadError = projectError || mainResource.error || queueResource.error;
  const detailResource = useAsyncResource(openContract ? `${selectedProject}:${openContract}` : null, async () => {
    const result = await request(`/contracts/${openContract}/invoices`);
    const rows = Array.isArray(result) ? result : [];
    return { invoices: await Promise.all(rows.map(async inv => ({ ...inv,
      requests: await request(`/invoices/${inv.id}/payment-requests`).then(r => Array.isArray(r) ? r : []).catch(() => []),
    }))) };
  });
  const contractDetail = detailResource.error ? { invoices: [] } : detailResource.data;
  const setContractDetail = detailResource.setData;
  const detailLoading = detailResource.loading;

  // KPI — amounts arrive as NUMERIC strings from PG; coerce (string + would concatenate).
  const num = (v) => Number(v) || 0;
  // T13/T34: đếm/tổng hiển thị lấy từ summary server (toàn dự án, cùng scope),
  // không dùng page.length hay danh sách bị cắt. amount null → '—' + reason.
  const sumB = (name) => summary?.buckets?.[name] || null;
  // Một nguồn cho mỗi lần đọc: summary v2 khi server trả được, nếu không thì sổ
  // `payments` legacy. Trước đây tử số lấy từ payments còn mẫu số từ summary
  // nên tỷ lệ trộn hai nguồn (và sai hẳn khi một nguồn rỗng).
  const legacyPaidValue = payments.reduce((sum, payment) => sum + num(payment.paid_amount), 0);
  const legacyTotalValue = payments.reduce((sum, payment) => sum + num(payment.amount), 0);
  const paidValue = summary ? (sumB('paid')?.amount ?? 0) : legacyPaidValue;
  const totalValue = summary
    ? ['requested', 'approved', 'paid', 'rejected'].reduce((s, k) => s + (sumB(k)?.amount ?? 0), 0)
    : legacyTotalValue;
  const kpiPaid = sumB('paid') ? sumB('paid').count : null;
  const disp = (v) => (v == null ? '…' : v);
  const kpiApproved = sumB('approved') ? sumB('approved').count : null;
  const kpiOverdue = sumB('overdue') ? sumB('overdue').count : null;
  const paidValuePct = totalValue > 0 ? Math.round((paidValue / totalValue) * 1000) / 10 : null;
  // Đơn vị tiền tự chọn theo độ lớn: "0 ₫" thay vì "0 tỷ", "850 triệu" thay vì
  // "0,85 tỷ". Con số 0 kèm đơn vị "tỷ" đọc như thể có tiền nhưng bị làm tròn mất.
  const shortVnd = (n) => {
    const v = Number(n) || 0;
    if (v === 0) return formatApiCurrency(0);
    if (Math.abs(v) >= 1e9) return `${formatApiNumber(v / 1e9, { maximumFractionDigits: 2 })} ${t('pay.unit_billion_vnd')}`;
    return `${formatApiNumber(v / 1e6, { maximumFractionDigits: 1 })} ${t('pay.unit_million_vnd')}`;
  };
  const kpiTotalText = (() => {
    // Không có summary thì đang hiển thị nguồn legacy → tổng cũng phải là legacy.
    if (!summary) return shortVnd(legacyTotalValue);
    const b = sumB('requested');
    if (b && b.amount == null) return '—';
    return shortVnd(b ? b.amount : totalValue);
  })();
  const kpiTotalTitle = sumB('requested')?.reason || '';
  // T34: chi tiết hợp đồng đang mở (gộp, một lúc một cái) — nạp tươi theo hợp
  // đồng nên đúng cả khi vượt cap, không dùng danh sách cắt.
  const openContractDetail = () => {
    const c = contracts.find((x) => String(x.id) === String(openContract));
    if (!c || !contractDetail) return null;
    return { contract: c, ...contractDetail };
  };
  function selectContract(id) {
    if (String(openContract) === String(id)) { setOpenContract(null); setContractDetail(null); return; }
    setOpenContract(id);
    setContractDetail(null);
  }

  const ledgerPageCount = Math.max(1, Math.ceil(payments.length / ledgerPageSize));
  const safeLedgerPage = Math.min(ledgerPage, ledgerPageCount);
  const visiblePayments = payments.slice((safeLedgerPage - 1) * ledgerPageSize, safeLedgerPage * ledgerPageSize);

  // T34: donut theo buckets summary server (mẫu số thật = tổng các bucket),
  // không theo danh sách cắt.
  const pieBuckets = [
    ['requested', t('pay.st_waiting'), 'var(--c-draft)'],
    ['approved', t('pay.st_approved'), 'var(--c-submitted)'],
    ['paid', t('pay.st_paid'), 'var(--c-on-track)'],
    ['rejected', t('pay.act_reject'), 'var(--c-behind)'],
  ];
  const pieTotal = pieBuckets.reduce((s, [k]) => s + (sumB(k)?.count || 0), 0);
  const pieData = pieBuckets
    .map(([key, label, color]) => ({ label, value: sumB(key)?.count || 0, color }))
    .filter((row) => row.value > 0)
    .map((row) => ({
      ...row,
      breakdown: [{ k: t('pay.lbl_count'), v: row.value }, { k: t('pay.lbl_ratio'), v: pieTotal > 0 ? `${Math.round(row.value / pieTotal * 100)}%` : '0%' }],
    }));

  async function doAdd() {
    if (!addForm.contract_id || !addForm.invoice_id || !addForm.request_no || !addForm.amount) {
      toast.error(t('pay.err_required'));
      return;
    }
    setAddBusy(true);
    try {
      const r = await request(`/invoices/${addForm.invoice_id}/payment-requests`, {
        method: 'POST',
        body: {
          request_no: addForm.request_no,
          request_date: todayLocal(),
          amount: Number(addForm.amount),
          retention_amount: Number(addForm.retention_amount) || 0,
          due_date: addForm.due_date || null,
        },
      });
      if (r.error) throw new Error(r.error);
      toast.success(t('pay.msg_request_created') + addForm.request_no);
      setShowAddModal(false);
      setAddForm({ contract_id: '', invoice_id: '', request_no: '', amount: '', retention_amount: 0, due_date: '' });
      setReloadTick((n) => n + 1);
    } catch (e) {
      toast.error(t('pay.err_generic') + e.message);
    } finally { setAddBusy(false); }
  }

  async function decideRequest(req, status) {
    if (!canManageRequest || deciding) return;
    const approved = status === 'APPROVED';
    const ok = await confirm({
      title: `${approved ? t('pay.act_approve') : t('pay.act_reject')} ${req.request_no}`,
      message: `${vnd(req.amount)} VND${req.retention_amount ? ` · retention ${vnd(req.retention_amount)} VND` : ''}`,
      confirmText: approved ? t('pay.act_approve') : t('pay.act_reject'),
      confirmStyle: approved ? 'primary' : 'danger',
    });
    if (!ok) return;
    setDeciding(req.id);
    try {
      const updated = await request(`/payment-requests/${req.id}`, { method: 'PUT', body: { status } });
      if (updated?.error) throw new Error(updated.error);
      setReloadTick((n) => n + 1);
      toast.success(`${req.request_no}: ${approved ? t('pay.toast_approved') : t('pay.toast_rejected')}`);
    } catch (error) {
      toast.error(t('pay.err_update') + error.message);
    } finally {
      setDeciding(null);
    }
  }

  function openPay(req) {
    if (!canPay) return;
    const key = newId();
    setPayForm({
      request: req,
      paid_amount: Number(req.amount) || 0,
      paid_date: todayLocal(),
      retention_held: Number(req.retention_amount) || 0,
      vat_paid: 0,
      paid_method: 'BANK_TRANSFER',
      notes: '',
      idempotency_key: key,
    });
  }

  async function confirmPay() {
    if (!payForm || paying) return;
    const amount = Number(payForm.paid_amount);
    if (!Number.isFinite(amount) || amount <= 0 || Math.abs(amount - Number(payForm.request.amount || 0)) > 0.005) {
      toast.error(t('pay.err_amount_mismatch'));
      return;
    }
    const reqRow = payForm.request;
    const paidToDate = payments
      .filter((p) => p.invoice_no && p.invoice_no === reqRow.invoice_no)
      .reduce((sum, p) => sum + num(p.paid_amount), 0);
    const retention = num(reqRow.retention_amount);
    // Gửi đúng giá trị người dùng đã chọn (ô trống = 0), không ép về mặc định.
    const retentionHeld = payForm.retention_held === '' ? 0 : Number(payForm.retention_held);
    if (!Number.isFinite(retentionHeld) || retentionHeld < 0 || retentionHeld > retention) {
      toast.error(t('pay.err_retention'));
      return;
    }
    setPaying(reqRow.id);
    const ok = await confirm({
      title: `Xác nhận chi ${reqRow.request_no}`,
      message: `Phải trả: ${vnd(reqRow.amount)} VND · Đã trả cùng hóa đơn: ${vnd(paidToDate)} VND · Retention giữ lần này: ${vnd(retentionHeld)} / ${vnd(retention)} VND`,
      confirmText: t('pay.act_pay'),
      confirmStyle: 'danger',
    });
    if (!ok) { setPaying(null); return; }
    try {
      const body = await request(`/payment-requests/${reqRow.id}/payments`, {
        method: 'POST',
        headers: { 'Idempotency-Key': payForm.idempotency_key },
        body: {
          paid_amount: amount,
          paid_date: payForm.paid_date,
          retention_held: retentionHeld,
          vat_paid: Number(payForm.vat_paid) || 0,
          paid_method: payForm.paid_method,
          notes: payForm.notes,
        },
      });
      setPayments((prev) => [body, ...prev.filter((p) => p.id !== body.id)]);
      setReloadTick((n) => n + 1);
      setLastPayment(body);
      setPayForm(null);
      toast.success(`Đã ghi payment #${body.id}`);
    } catch (e) {
      toast.error(t('pay.err_pay') + e.message);
    } finally {
      setPaying(null);
    }
  }

  async function releaseRetention(reqRow) {
    const payment = payments.find((row) => Number(row.payment_request_id) === Number(reqRow.id));
    const held = num(payment?.retention_held);
    const released = num(reqRow.retention_released_amount);
    const remaining = Math.max(0, held - released);
    if (!payment || remaining <= 0) return;
    const ok = await confirm({
      title: `Release retention ${reqRow.request_no}`,
      message: `Còn giữ ${vnd(remaining)} VND. Sau thao tác sẽ ghi thêm ${vnd(remaining)} VND vào retention đã hoàn trả.`,
      confirmText: t('pay.btn_release_all'),
      confirmStyle: 'danger',
    });
    if (!ok) return;
    setReleasing(reqRow.id);
    try {
      const updated = await request(`/payment-requests/${reqRow.id}/retention/release`, {
        method: 'POST', body: { released_amount: remaining },
      });
      setPayments((prev) => prev.map((item) => item.id === payment.id ? {
        ...item,
        retention_released_amount: updated.retention_released_amount,
        retention_released_at: updated.retention_released_at,
      } : item));
      setReloadTick((n) => n + 1);
      toast.success(t('pay.msg_retention_released'));
    } catch (e) { toast.error(t('pay.err_release') + e.message); }
    finally { setReleasing(null); }
  }

  const totalFmt = (n) => formatApiNumber(Number(n) / 1e9, { maximumFractionDigits: 2 });
  const vnd = (n) => (n == null ? t('g.no_data') : formatApiNumber(n));
  const referenceText = (value) => isLegacyDateText(value) ? t('g.no_data') : (value || t('g.no_data'));
  const referenceTitle = (value) => isLegacyDateText(value) ? t('pay.invalid_reference_date') : undefined;
  const arSheets = Array.from(new Set(arLines.map(l => l.source_sheet))).sort();
  const arLinesShown = arSheet ? arLines.filter(l => l.source_sheet === arSheet) : arLines.slice(0, 100);
  const arSum = (k) => arContracts.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  const availableInvoices = Object.entries(invoices).flatMap(([cid, invs]) => invs.filter(inv => String(inv.contract_id) === String(addForm.contract_id)).map(inv => ({ ...inv, contract_id: cid })));

  if(access.loading)return <PageState kind="loading" />;
  if(access.error)return <PageState error={access.error} retry={access.retry} />;
  if(!canRead)return <PageState kind="forbidden" />;
  if (loadError) return <LoadFailure title={t('pay.lbl_payment')} error={projectError ? projectError.message : loadError} retry={() => setReloadTick(n => n + 1)} />;

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>{t('pay.lbl_payment')}</h1>
          <div className="meta">
            {[`${contracts.length} ${t('pay.unit_contract')}`,
              `${queueTotal ?? '…'} ${t('pay.unit_request')}`,
              summary && kpiTotalText !== '—' ? kpiTotalText : null].filter(Boolean).join(' · ')}
          </div>
        </div>
        <div className="page-header-right">
          <Link className="btn btn-secondary" to={`/hq/data/tables/payments?project=${selectedProject}`}>{t('dashboard.table_open')}</Link>
          {selectedProject && canManageRequest && canUpload && (
            <button type="button" className="btn btn-secondary" data-testid="pillar-upload-btn" onClick={() => setUploadOpen(true)}>
              <ICON.upload size={13} />{t('up.import_file')}
            </button>
          )}
          {canManageRequest && <button className="btn" onClick={() => setShowAddModal(true)}><ICON.plus size={13} />{t('pay.sec_add_request')}</button>}
        </div>
      </div>

      <div className="filter-bar">
        <label htmlFor="pay-status-filter">{t('pay.lbl_status')}</label>
        <select id="pay-status-filter" value={requestStatus} onChange={(event) => { setRequestStatus(event.target.value); setQueuePage(1); }}>
          <option value="">{t('pay.lbl_all')}</option>
          {Object.entries(statusLabels()).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>

      <div className="kpi-strip" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }} data-testid="pay-kpi-summary">
        <div className="kpi-card">
          <div className="label">{t('pay.lbl_total_value')}</div>
          <div className="value" data-testid="pay-kpi-total" title={kpiTotalTitle}>{kpiTotalText}</div>
          <div className="sub">{t('pay.paid_summary', { amount: shortVnd(paidValue), pct: paidValuePct == null ? '…' : `${paidValuePct}%` })}</div>
        </div>
        <div className="kpi-card on-track">
          <div className="label">{t('pay.st_approved')}</div>
          <div className="value" data-testid="pay-kpi-approved">{disp(kpiApproved)}</div>
          <div className="sub">{t('pay.sec_ready')}</div>
        </div>
        <div className="kpi-card critical">
          <div className="label">{t('pay.lbl_overdue')}</div>
          <div className="value" data-testid="pay-kpi-overdue">{disp(kpiOverdue)}</div>
          <div className="sub">{t('pay.note_overdue')}</div>
        </div>
        <div className="kpi-card watch" onMouseEnter={() => setHovered('status')} onMouseLeave={() => setHovered(null)} style={{ position: 'relative' }}>
          <div className="label">{t('pay.lbl_by_status')}</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
            {pieData.length > 0 ? (
              <div className="pie-wrap">
                <PieChart data={pieData} size={64} thickness={14} centerText={`${kpiPaid ?? '…'}`} centerSub={t('pay.suffix_paid')} />
                {hovered === 'status' && <PieTooltip data={pieData} />}
              </div>
            ) : <div style={{ color: 'var(--c-text-3)' }}>—</div>}
          </div>
        </div>
      </div>

      {/* AR — phải thu từ CĐT (Mid/Enterprise only; Small AP-only hides it) */}
      {!loading && canAR && (arContracts.length > 0 || arLines.length > 0) && (
        <details className="section payment-receivables" data-testid="pay-receivables">
          <summary className="section-title">
            <span>{t('pay.sec_ar')}</span>
            <span className="u-txt-sm u-muted">
              {t('pay.ar_summary', { total: totalFmt(arSum('contract_value')), paid: totalFmt(arSum('paid_value')), left: totalFmt(arSum('remaining_value')) })}
            </span>
          </summary>
          <div className="data-table">
            <div className="data-table-body">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{th("Dự án")}</th>
                    <th scope="col">{th("Khách hàng")}</th>
                    <th scope="col" className="num">{th("Giá trị HĐ")}</th>
                    <th scope="col" className="num">{th("Đã TU/TT")}</th>
                    <th scope="col" className="num">{th("Còn lại HĐ")}</th>
                    <th scope="col" className="num">{th("HĐ đã xuất")}</th>
                    <th scope="col" className="num">{th("Đủ ĐK TT ngay")}</th>
                  </tr>
                </thead>
                <tbody>
                  {arContracts.map(c => (
                    <tr key={c.id}>
                      <td>{c.project_name || '—'}</td>
                      <td style={{ maxWidth: 280 }}>{c.client_name || '—'}</td>
                      <td className="num">{vnd(c.contract_value)}</td>
                      <td className="num">{vnd(c.paid_value)}</td>
                      <td className="num">{vnd(c.remaining_value)}</td>
                      <td className="num">{vnd(c.invoiced_value)}</td>
                      <td className="num">{vnd(c.due_now_value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {arSheets.length > 0 && (
            <div className="u-row u-mt-2">
              <label className="u-txt-sm" htmlFor="pay-ar-sheet">{t('pay.sec_sheet')}</label>
              <select id="pay-ar-sheet" className="input-sm" value={arSheet} onChange={e => setArSheet(e.target.value)}>
                <option value="">{t('pay.all_rows')}{arLines.length} {t('pay.unit_rows')}, {t('pay.unit_showing')} 100) —</option>
                {arSheets.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          )}
          {arLinesShown.length > 0 && (
            <div className="data-table u-mt-2">
              <div className="data-table-body">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{th("Loại")}</th>
                      <th scope="col">{th("Hạng mục")}</th>
                      <th scope="col">{th("Số HĐ/chứng từ")}</th>
                      <th scope="col">{th("Ngày")}</th>
                      <th scope="col" className="num">{th("Giá trị (VND)")}</th>
                      <th scope="col">{th("Ghi chú")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {arLinesShown.map(l => (
                      <tr key={l.id}>
                        <td><span className="badge" style={{ background: 'var(--c-surface-2)', color: 'var(--c-text-2)' }}>{l.kind}</span></td>
                        <td style={{ maxWidth: 320 }}>{l.label || '—'}</td>
                        <td><code>{l.ref_no || '—'}</code></td>
                        <td>{formatApiDay(l.ref_date)}</td>
                        <td className="num">{vnd(l.amount)}</td>
                        <td style={{ fontSize: 11 }}>{l.note || ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </details>
      )}

      {/* T34: ONE flat queue — code/hợp đồng/tiền/hạn/trạng thái/thao tác,
          phân trang ở server (20 dòng/trang). Chi tiết hợp đồng gộp bên dưới. */}
      {loading || queueLoading ? <div className="empty">{t('pay.busy_loading')}</div> :
       queueItems.length === 0 ? <div className="empty">{t('pay.empty_filtered')}</div> :
       <div className="data-table" data-testid="pay-queue"><div className="data-table-body"><table>
         <thead><tr>
           <th scope="col">{th("Hồ sơ")}</th><th scope="col">{th("Hợp đồng")}</th><th scope="col" className="num">{th("Giá trị (VND)")}</th>
           <th scope="col">{th("Hạn thanh toán")}</th><th scope="col">{th("Trạng thái")}</th><th scope="col">{th("Thao tác")}</th>
         </tr></thead>
         <tbody>
           {queueItems.map((req) => (
             <tr key={`req-${req.id}`} data-testid="pay-queue-row">
               <td><code>{req.request_no}</code></td>
               <td><button className="btn-text" data-testid="pay-contract-open" title={referenceTitle(req.contract_no)} onClick={() => selectContract(req.contract_id)}><code>{referenceText(req.contract_no)}</code></button></td>
               <td className="num">{vnd(req.amount)}</td>
               <td>{formatApiDay(req.due_date)}</td>
               <td><span className={`badge workflow-${req.status || 'PENDING'}`}>{statusLabels()[req.status] || req.status || statusLabels().PENDING}</span></td>
               <td>
                 {['PENDING', 'SUBMITTED'].includes(req.status) && canManageRequest && (
                   <div className="row-actions">
                     <button className="btn btn-sm" onClick={() => decideRequest(req, 'APPROVED')} disabled={deciding === req.id}>{t('pay.act_approve')}</button>
                     <button className="btn btn-danger btn-sm" onClick={() => decideRequest(req, 'REJECTED')} disabled={deciding === req.id}>{t('pay.act_reject')}</button>
                   </div>
                 )}
                 {req.status === 'APPROVED' && canPay && (
                   <button className="btn btn-sm" onClick={() => openPay(req)} disabled={paying === req.id}>
                     {paying === req.id ? t('pay.busy_working') : t('pay.act_pay')}
                   </button>
                 )}
                 {req.status === 'PAID' && req.retention_status === 'PENDING' && (
                   <div><span className="badge workflow-PENDING">{t('g.retention')}</span>{canPay && <button className="btn btn-secondary btn-sm u-ml-2" onClick={() => releaseRetention(req)} disabled={releasing === req.id}>{releasing === req.id ? t('pay.busy_releasing') : t('g.release')}</button>}</div>
                 )}
                 {req.retention_status === 'RELEASED' && <span className="badge workflow-APPROVED">{t('pay.sec_retention')}</span>}
               </td>
             </tr>
           ))}
         </tbody>
       </table></div></div>
      }
      {!loading && !queueLoading && queueTotal != null && <TablePagination page={safeQueuePage} pageCount={Math.max(1, Math.ceil(queueTotal / QUEUE_SIZE))} total={queueTotal} pageSize={QUEUE_SIZE} onPageChange={setQueuePage} unitKey="unit.row" />}

      {openContractDetail() && (
        <div className="section" data-testid="pay-contract-detail">
          <div className="section-title">
            <span>📄 <span title={referenceTitle(openContractDetail().contract.contract_no)}>{referenceText(openContractDetail().contract.contract_no)}</span> — {openContractDetail().contract.contract_name || t('g.no_data')}</span>
            <button className="btn btn-secondary btn-sm" onClick={() => { setOpenContract(null); setContractDetail(null); }}>{t('pay.btn_cancel')}</button>
          </div>
          {detailLoading ? <div className="empty">{t('pay.busy_loading')}</div> :
           (openContractDetail().invoices || []).map((inv) => (
             <div key={inv.id} className="u-mb-2">
               <div className="meta"><code>{inv.invoice_no}</code> · {formatApiDay(inv.invoice_date)} · <span className="num">{vnd(inv.amount)} VND</span></div>
               {(inv.requests || []).map((req) => (
                 <div key={req.id} className="u-txt-sm" style={{ paddingLeft: 'var(--space-3)' }}>
                   <code>{req.request_no}</code> · <span className="num">{vnd(req.amount)} VND</span> · {formatApiDay(req.due_date)} · {statusLabels()[req.status] || req.status}
                 </div>
               ))}
             </div>
           ))}
        </div>
      )}

      <div className="section">
        <div className="section-title">{t('pay.sec_ledger')}</div>
        {(payments.length >= 2000 || Object.values(invoices).reduce((s, arr) => s + arr.length, 0) >= 1000) && (
          <div className="locked-banner" role="alert" data-testid="pay-list-truncated">{t('pay.list_truncated')}</div>
        )}
        {lastPayment && (
          <div className="gate-banner u-mb-2">{t('pay.st_just_written')}<a href={`#payment-${lastPayment.id}`}>#{lastPayment.id}</a> · {vnd(lastPayment.paid_amount)} VND
          </div>
        )}
        <div className="data-table"><div className="data-table-body"><table>
          <thead><tr><th scope="col">{th("#")}</th><th scope="col">{th("Hợp đồng")}</th><th scope="col">{th("Hóa đơn")}</th><th scope="col" className="num">{th("Đã chi")}</th><th scope="col">{th("Ngày chi")}</th><th scope="col">{th("Phương thức")}</th><th scope="col">{t('pay.retention_held')}</th><th scope="col" className="num">{t('pay.retention_released')}</th></tr></thead>
          <tbody>
            {visiblePayments.map((p) => (
              <tr key={p.id} id={`payment-${p.id}`}>
                <td><a href={`#payment-${p.id}`}>#{p.id}</a></td>
                <td><code title={referenceTitle(p.contract_no)}>{referenceText(p.contract_no)}</code></td>
                <td>{p.invoice_no || '—'}</td>
                <td className="num">{vnd(p.paid_amount)}</td>
                <td>{formatApiDay(p.paid_at)}</td>
                <td>{p.paid_method || '—'}</td>
                <td className="num">{vnd(p.retention_held)}</td>
                <td className="num">{vnd(p.retention_released_amount)}</td>
              </tr>
            ))}
            {!payments.length && <tr><td colSpan={8} style={{ color: 'var(--c-text-2)' }}>{t('pay.empty_ledger')}</td></tr>}
          </tbody>
        </table></div></div>
        {!loading && payments.length > 0 && <TablePagination page={safeLedgerPage} pageCount={ledgerPageCount} total={payments.length} pageSize={ledgerPageSize} onPageChange={setLedgerPage} onPageSizeChange={(size) => { setLedgerPageSize(size); setLedgerPage(1); }} unitKey="unit.payment" />}
      </div>

      {payForm && (
        <Modal onClose={() => !paying && setPayForm(null)} maxWidth={520}>
          <h3>{t('g.pay_now')} {payForm.request.request_no}</h3>
          <div className="breakdown u-mt-2 u-mb-3">
            <div className="row"><span className="k">{t('pay.lbl_due')}</span><span className="v">{vnd(payForm.request.amount)} VND</span></div>
            <div className="row"><span className="k">{t('g.retention')}</span><span className="v">{vnd(payForm.request.retention_amount)} VND</span></div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label>{t('pay.lbl_pay_amount')}<input type="number" value={payForm.paid_amount} readOnly title={t('pay.note_one_instalment')} /></label>
            <label>{t('pay.lbl_paid_date')}<input type="date" value={payForm.paid_date} onChange={(e) => setPayForm({ ...payForm, paid_date: e.target.value })} /></label>
            <label>{t('pay.st_retention_held')}<input type="number" min="0" max={payForm.request.retention_amount || 0} data-testid="pay-retention-held" value={payForm.retention_held} onChange={(e) => setPayForm({ ...payForm, retention_held: e.target.value })} /></label>
            <label>{t('pay.lbl_vat_paid')}<input type="number" min="0" value={payForm.vat_paid} onChange={(e) => setPayForm({ ...payForm, vat_paid: e.target.value })} /></label>
            <label>{t('pay.lbl_method')}<select value={payForm.paid_method} onChange={(e) => setPayForm({ ...payForm, paid_method: e.target.value })}><option value="BANK_TRANSFER">{t('pay.sec_transfers')}</option><option value="CASH">{t('pay.pay_cash')}</option><option value="CARD">{t('pay.pay_card')}</option></select></label>
            <label>{t('pay.lbl_note')}<input value={payForm.notes} onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })} /></label>
          </div>
          <div className="u-row-end u-mt-4">
            <button className="btn btn-secondary" onClick={() => setPayForm(null)} disabled={!!paying}>{t('pay.btn_cancel')}</button>
            <button className="btn" onClick={confirmPay} disabled={!!paying}>{paying ? t('pay.busy_writing') : t('pay.btn_review_pay')}</button>
          </div>
        </Modal>
      )}

      <p className="meta u-mt-3 u-txt-xs">
        {t('pay.note_retention')}
      </p>

      {canERP && selectedProject && (
        <ErpPanel projectId={selectedProject} profiles={profiles} setProfiles={setProfiles}
          pushProfile={pushProfile} setPushProfile={setPushProfile} pushLog={pushLog} setPushLog={setPushLog}
          vendorSugs={vendorSugs} setVendorSugs={setVendorSugs} erpBusy={erpBusy} setErpBusy={setErpBusy} />
      )}

      {/* Add milestone modal */}      {showAddModal && (
        <Modal onClose={() => !addBusy && setShowAddModal(false)} maxWidth={520}>
          <h3>{t('pay.add_pr_milestone')}</h3>
          <div className="u-mt-3" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label style={{ gridColumn: 'span 2' }}>
              <div className="u-txt-xs u-muted">{t('pay.contract_required')}</div>
              <select value={addForm.contract_id} onChange={e => setAddForm({...addForm, contract_id: e.target.value, invoice_id: ''})} className="input-sm u-w-full" >
                <option value="">{t('pay.pick_contract')}</option>
                {contracts.map(c => <option key={c.id} value={c.id}>{referenceText(c.contract_no)} - {c.contract_name || t('g.no_data')}</option>)}
              </select>
            </label>
            <label style={{ gridColumn: 'span 2' }}>
              <div className="u-txt-xs u-muted">{t('pay.invoice_required')}</div>
              <select value={addForm.invoice_id} onChange={e => setAddForm({...addForm, invoice_id: e.target.value})} className="input-sm u-w-full" disabled={!addForm.contract_id}>
                <option value="">{t('pay.pick_invoice')}</option>
                {availableInvoices.map(inv => <option key={inv.id} value={inv.id}>{inv.invoice_no} ({formatApiDay(inv.invoice_date)})</option>)}
              </select>
            </label>
            <label style={{ gridColumn: 'span 2' }}>
              <div className="u-txt-xs u-muted">{t('pay.request_no_required')}</div>
              <input value={addForm.request_no} onChange={e => setAddForm({...addForm, request_no: e.target.value})} className="input-sm u-w-full" placeholder="REQ-2026-XXX" />
            </label>
            <label>
              <div className="u-txt-xs u-muted">{t('pay.amount_required')}</div>
              <input type="number" value={addForm.amount} onChange={e => setAddForm({...addForm, amount: e.target.value})} className="input-sm u-w-full" />
            </label>
            <label>
              <div className="u-txt-xs u-muted">{t('g.retention')}</div>
              <input type="number" value={addForm.retention_amount} onChange={e => setAddForm({...addForm, retention_amount: e.target.value})} className="input-sm u-w-full" />
            </label>
            <label style={{ gridColumn: 'span 2' }}>
              <div className="u-txt-xs u-muted">{t('pay.due_date')}</div>
              <input type="date" value={addForm.due_date} onChange={e => setAddForm({...addForm, due_date: e.target.value})} className="input-sm u-w-full" />
            </label>
          </div>
          <div className="u-row-end u-mt-4">
            <button className="btn btn-secondary" onClick={() => setShowAddModal(false)} disabled={addBusy}>{t('pay.btn_cancel')}</button>
            <button className="btn" onClick={doAdd} disabled={addBusy}>{addBusy ? '...' : t('pay.btn_create')}</button>
          </div>
        </Modal>
      )}
      <UploadWizard
        open={uploadOpen}
        onClose={() => { setUploadOpen(false); setReloadTick((n) => n + 1); }}
        onDone={() => setReloadTick((n) => n + 1)}
        defaultProjectId={selectedProject}
        defaultDocType="supplier_payment"
      />
    </div>
  );
}

// ERP round-trip panel (v0.9.0): export CSV, vendor import suggestions,
// SFTP push per profile + push log. Shown only with 'erp-export' (Enterprise).
function ErpPanel({ projectId, profiles, setProfiles, pushProfile, setPushProfile, pushLog, setPushLog, vendorSugs, setVendorSugs, erpBusy, setErpBusy }) {
  // PHẢI khai báo ở đây. Trước đó `confirm` không có trong phạm vi component nên
  // rơi về `window.confirm` của trình duyệt — hộp thoại native hiện
  // `[object Object]`, `await` trên boolean vẫn chạy tiếp, nên **không lỗi nào được
  // báo**: build xanh, lint xanh (vì `confirm` là global hợp lệ), và người dùng thấy
  // một hộp thoại rác thay vì hộp xác nhận có tiêu đề và nút bấm.
  const confirm = useConfirm();
  const authH = () => ({ Authorization: `Bearer ${getToken()}` });

  useEffect(() => {
    request('/erp/profiles')
      .then(d => { if (Array.isArray(d)) { setProfiles(d); if (d[0] && !pushProfile) setPushProfile(String(d[0].id)); } })
      .catch(() => {});
    request('/erp/push-log')
      .then(d => { if (Array.isArray(d)) setPushLog(d); })
      .catch(() => {});
  }, [projectId]); // eslint-disable-line

  async function downloadCsv() {
    try {
      const r = await authorizedFetch(`/api/export/ap-ledger.csv?project_id=${projectId}`, { headers: authH() });
      if (!r.ok) throw new Error(t('pay.err_export'));
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `ap-ledger-${projectId}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) { toast.error(t('pay.err_generic') + e.message); }
  }

  async function importVendors(e) {
    const f = e.target.files?.[0];
    if (!f) return;
    setErpBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', f);
      const r = await authorizedFetch('/api/erp/vendors/import', { method: 'POST', headers: { Authorization: `Bearer ${getToken()}` }, body: fd }).then(r => r.json());
      if (r.error) throw new Error(r.error);
      setVendorSugs(r);
    } catch (err) { toast.error(t('pay.err_import') + err.message); } finally { setErpBusy(false); e.target.value = ''; }
  }

  async function confirmVendor(s) {
    if (!s.match) return;
    const ok = await confirm({
      title: `Gán MST ${s.tax_id}?`,
      message: `Mã số thuế sẽ được gán cho nhà cung cấp "${s.match.vendor_name}".`,
      confirmText: t('pay.btn_assign'), confirmStyle: 'danger',
    });
    if (!ok) return;
    try {
      const r = await request('/erp/vendors/confirm', {
        method: 'POST', body: { vendor_id: s.match.vendor_id, tax_id: s.tax_id },
      });
      if (r.error) throw new Error(r.error);
      toast.success(`Đã gán MST cho ${r.name}`);
      setVendorSugs(v => ({ ...v, suggestions: (v?.suggestions || []).filter(x => x !== s) }));
    } catch (e) { toast.error(t('pay.err_confirm') + e.message); }
  }

  async function pushNow() {
    if (!pushProfile) { toast.error(t('pay.err_no_sftp')); return; }
    setErpBusy(true);
    try {
      const r = await request('/jobs/erp-push', {
        method: 'POST', body: { profile_id: Number(pushProfile), project_id: Number(projectId) },
      });
      if (r.error) throw new Error(r.error);
      toast.success(`Đã đẩy ${r.rows} dòng → ${r.remote_file}${r.mocked ? ' (mock)' : ''}`);
      const log = await request('/erp/push-log');
      if (Array.isArray(log)) setPushLog(log);
    } catch (e) { toast.error(t('pay.err_push') + e.message); } finally { setErpBusy(false); }
  }

  return (
    <div className="section u-mt-4">
      <div className="section-title"><span>{t('pay.erp_roundtrip')}</span></div>
      <div className="u-row u-mb-2">
        <button className="btn btn-secondary" onClick={downloadCsv}><ICON.download size={12} />{t('pay.btn_export_ap')}</button>
        <label className="btn btn-secondary" style={{ cursor: 'pointer' }}>
          <ICON.upload size={12} />{t('pay.btn_import_vendor')}<input type="file" accept=".csv" className="sr-only" onChange={importVendors} />
        </label>
        <select className="input-sm" value={pushProfile} onChange={e => setPushProfile(e.target.value)} aria-label={t('pay.lbl_sftp_profile')}>
          <option value="">{t('pay.pick_sftp_profile')}</option>
          {profiles.map(p => <option key={p.id} value={p.id}>{p.name} → {p.sftp_user}@{p.sftp_host}</option>)}
        </select>
        <button className="btn btn-secondary" onClick={pushNow} disabled={erpBusy || !pushProfile}>{t('pay.btn_sftp')}</button>
      </div>
      {vendorSugs && (
        <div className="data-table u-mb-2"><div className="data-table-body"><table>
          <thead><tr><th scope="col">{th("NCC trong file")}</th><th scope="col">{th("MST")}</th><th scope="col">{th("Khớp trong hệ thống")}</th><th scope="col"></th></tr></thead>
          <tbody>
            {vendorSugs.suggestions.map((s, i) => (
              <tr key={i}>
                <td>{s.name}</td>
                <td><code>{s.tax_id || '—'}</code></td>
                <td style={{ fontSize: 12 }}>{s.match ? `${s.match.vendor_name} (${s.match.similarity})` : <span style={{ color: 'var(--c-text-2)' }}>{t('pay.ar_unmatched')}</span>}</td>
                <td>{s.match && s.tax_id ? <button className="btn btn-secondary btn-sm" onClick={() => confirmVendor(s)}>{t('pay.sec_confirm_tax')}</button> : null}</td>
              </tr>
            ))}
          </tbody>
        </table></div></div>
      )}
      {pushLog.length > 0 && (
        <div className="data-table"><div className="data-table-body"><table>
          <thead><tr><th scope="col">{th("Thời gian")}</th><th scope="col">{th("Hồ sơ")}</th><th scope="col">{th("Tệp")}</th><th scope="col" className="num">{th("Dung lượng")}</th><th scope="col">{th("Trạng thái")}</th></tr></thead>
          <tbody>
            {pushLog.slice(0, 5).map(l => (
              <tr key={l.id}>
                <td style={{ fontSize: 11 }}>{formatApiTime(l.created_at)}</td>
                <td>{l.profile_name || `#${l.profile_id}`}</td>
                <td style={{ fontSize: 11, maxWidth: 280, overflow: 'hidden', textOverflow: 'ellipsis' }}>{l.remote_file || '—'}</td>
                <td className="num">{l.bytes}</td>
                <td><span className={`badge workflow-${l.status === 'ok' ? 'APPROVED' : 'REJECTED'}`}>{l.status}</span></td>
              </tr>
            ))}
          </tbody>
        </table></div></div>
      )}
    </div>
  );
}
