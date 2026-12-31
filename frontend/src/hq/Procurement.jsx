// Mua hàng & kho — MR → PO → GRN → tồn kho.
//
// Màn này thay mô hình dẹt `materials.request_date_1..4` / `delivery_date_1..4`:
// mỗi đợt yêu cầu và mỗi đợt giao là một dòng riêng, không giới hạn 4. Tồn kho
// chỉ đọc từ sổ giao dịch đã ghi sổ, không có ô "nhập %" hay số tồn gõ tay.
import { useEffect, useState } from 'react';
import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { procurement, masterData, projects, defaultProjectId } from '../api/index.js';
import { useProjectSelection } from '../hooks/useProjectSelection.js';
import { usePermission } from '../hooks/usePermission.js';
import { t, useLang } from '../i18n/index.js';
import { formatApiCurrency, formatApiDay, formatApiNumber, todayLocal } from '../utils/datetime.js';
import { workflowBadge } from '../utils/status-tone.js';
import PageShell from '../components/PageShell.jsx';
import DataState from '../components/PageState.jsx';
import Modal from '../components/Modal.jsx';
import ApprovalTrail from '../components/ApprovalTrail.jsx';
import TablePagination from '../components/TablePagination.jsx';
import UploadWizard from '../components/UploadWizard.jsx';
import { ICON } from '../icons.jsx';
import { useServerPage } from '../hooks/usePagination.js';
import { toast } from '../components/toast.js';
import { useConfirm } from '../components/confirm-context.js';

const PAGE_SIZE = 50;
const PRIORITIES = ['LOW', 'NORMAL', 'URGENT'];

function tr(key, fallback) {
  const text = t(key);
  return text === key ? fallback : text;
}
const statusLabel = (status) => tr(`proc.status.${status}`, status);
const priorityLabel = (priority) => tr(`proc.priority.${priority}`, priority);

function StatusBadge({ status }) {
  return <span className={workflowBadge(status)}>{statusLabel(status)}</span>;
}

const emptyLine = () => ({ material_code: '', name_vi: '', unit: '', qty: '', unit_price: '' });
const emptyMr = () => ({ code: `MR-${Date.now().toString().slice(-6)}`, need_date: todayLocal(), priority: 'NORMAL', note: '', lines: [emptyLine()] });
const emptyPo = () => ({ code: `PO-${Date.now().toString().slice(-6)}`, vendor_id: '', material_request_id: '', order_date: todayLocal(), expected_date: '', lines: [] });
const emptyStock = (warehouses) => ({
  warehouse_id: warehouses[0]?.id ? String(warehouses[0].id) : '', material_code: '', name_vi: '', unit: '',
  txn_type: 'ISSUE', qty: '', qty_delta: '', note: '',
});

function LinesEditor({ lines, setLines, withPrice, testPrefix }) {
  const update = (index, field, value) => {
    setLines(lines.map((line, i) => (i === index ? { ...line, [field]: value } : line)));
  };
  return (
    <div className="form-grid">
      {lines.map((line, index) => (
        <div key={index} className="card" style={{ padding: 8 }} data-testid={`${testPrefix}-line`}>
          <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))' }}>
            <label>
              <span>{t('proc.material_code')}</span>
              <input className="input" data-testid={`${testPrefix}-line-code-${index}`} value={line.material_code}
                onChange={(e) => update(index, 'material_code', e.target.value)} required />
            </label>
            <label>
              <span>{t('proc.material_name')}</span>
              <input className="input" data-testid={`${testPrefix}-line-name-${index}`} value={line.name_vi}
                onChange={(e) => update(index, 'name_vi', e.target.value)} required />
            </label>
            <label>
              <span>{t('proc.unit')}</span>
              <input className="input" value={line.unit || ''} onChange={(e) => update(index, 'unit', e.target.value)} />
            </label>
            <label>
              <span>{t('proc.qty')}</span>
              <input className="input" data-testid={`${testPrefix}-line-qty-${index}`} type="number" min="0" step="any" value={line.qty}
                onChange={(e) => update(index, 'qty', e.target.value)} required />
            </label>
            {withPrice && (
              <label>
                <span>{t('proc.unit_price')}</span>
                <input className="input" data-testid={`${testPrefix}-line-price-${index}`} type="number" min="0" step="any" value={line.unit_price}
                  onChange={(e) => update(index, 'unit_price', e.target.value)} required />
              </label>
            )}
          </div>
          {lines.length > 1 && (
            <button type="button" className="btn btn-secondary" onClick={() => setLines(lines.filter((_, i) => i !== index))}>
              {t('proc.remove_line')}
            </button>
          )}
        </div>
      ))}
      <button type="button" className="btn btn-secondary" data-testid={`${testPrefix}-add-line`}
        onClick={() => setLines([...lines, emptyLine()])}>{t('proc.add_line')}</button>
    </div>
  );
}

export default function Procurement() {
  useLang();
  const confirm = useConfirm();
  const [projectId, setProjectId] = useProjectSelection();
  const [projectError, setProjectError] = useState(null);
  const canWrite = usePermission('material', 'write');
  const canApprove = usePermission('material', 'approve');
  const canManageWarehouse = usePermission('master_data', 'write');
  const canUpload = usePermission('file_upload', 'write');
  const [uploadOpen, setUploadOpen] = useState(false);

  const [tab, setTab] = useState('mr');
  const [vendors, setVendors] = useState([]);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  // Tổng số dòng từng tab do X-Total-Count báo; danh sách cắt ở server nên
  // tab dài hơn một trang vẫn đi tới được thay vì dừng im lặng ở 50 dòng.
  const [totals, setTotals] = useState({});
  const page = useServerPage(totals[tab], { initialSize: PAGE_SIZE });

  const [mrOpen, setMrOpen] = useState(false);
  const [mrForm, setMrForm] = useState(emptyMr());
  const [poOpen, setPoOpen] = useState(false);
  const [poForm, setPoForm] = useState(emptyPo());
  const [poMrOptions, setPoMrOptions] = useState([]);
  const [grnTarget, setGrnTarget] = useState(null);
  const [approvalView, setApprovalView] = useState(null);
  const [grnForm, setGrnForm] = useState({ code: '', warehouse_id: '', received_date: todayLocal(), lines: [] });
  const [stockOpen, setStockOpen] = useState(false);
  const [stockForm, setStockForm] = useState(emptyStock([]));
  const [warehouseOpen, setWarehouseOpen] = useState(false);
  const [warehouseForm, setWarehouseForm] = useState({ code: '', name_vi: '', type: 'SITE' });
  const [vendorForm, setVendorForm] = useState({ code: '', name: '' });

  useEffect(() => {
    projects.list().then((list) => { setProjectError(null); setProjectId((current) => current || defaultProjectId(list)); })
      .catch((e) => { const err = new Error(t('mat.err_projects') + e.message); err.requestId = e.requestId; setProjectError(err); });
  }, [setProjectId]);

  const { data: { summary, warehouses, mrs, pos, grns, stock }, loading, error: resourceError } = useAsyncResource(
    projectId ? JSON.stringify([projectId, tab, reload, page.page, page.pageSize]) : null, async () => {
    const listParams = { limit: page.pageSize, offset: (page.page - 1) * page.pageSize };
    const jobs = [procurement.summary(projectId), procurement.listWarehouses(projectId)];
    if (tab === 'mr') jobs.push(procurement.listMaterialRequests(projectId, listParams));
    if (tab === 'po') jobs.push(procurement.listPurchaseOrders(projectId, listParams));
    if (tab === 'grn') jobs.push(procurement.listGoodsReceipts(projectId, listParams));
    if (tab === 'stock') jobs.push(procurement.listStock(projectId));
    const results = await Promise.all(jobs);
    const listPage = results[2];
    if (tab !== 'stock') setTotals((previous) => ({ ...previous, [tab]: listPage?.total ?? null }));
    return { summary: results[0], warehouses: Array.isArray(results[1]) ? results[1] : [],
      mrs: tab === 'mr' ? listPage?.rows || [] : [], pos: tab === 'po' ? listPage?.rows || [] : [],
      grns: tab === 'grn' ? listPage?.rows || [] : [], stock: tab === 'stock' && Array.isArray(listPage) ? listPage : [] };
  }, { summary: null, warehouses: [], mrs: [], pos: [], grns: [], stock: [] });

  useEffect(() => {
    if (!projectId) return;
    masterData.vendors().then((list) => setVendors(Array.isArray(list) ? list : [])).catch(() => setVendors([]));
  }, [projectId, reload]);

  useEffect(() => {
    if (!projectId) return;
    (async () => {
      try {
        const rows = [];
        for (let offset = 0; ;) {
          const page = await procurement.listMaterialRequests(projectId, { status: 'APPROVED', limit: 200, offset });
          const batch = page.rows || [];
          rows.push(...batch);
          const total = Number(page.total);
          if (!batch.length || !Number.isFinite(total) || rows.length >= total) break;
          offset += batch.length;
        }
        setPoMrOptions(rows);
      } catch { setPoMrOptions([]); }
    })();
  }, [projectId, reload]);

  const error = projectError || resourceError;
  const refresh = () => setReload((n) => n + 1);

  async function act(fn, successKey) {
    if (busy) return false;
    setBusy(true);
    try {
      await fn();
      toast.success(t(successKey));
      refresh();
      return true;
    } catch (e) {
      toast.error(`${t('proc.err')}: ${e.message}`);
      return false;
    } finally { setBusy(false); }
  }

  async function submitMr(event) {
    event.preventDefault();
    const lines = mrForm.lines.map((line) => ({
      material_code: line.material_code.trim(), name_vi: line.name_vi.trim(),
      unit: line.unit.trim() || null, qty: Number(line.qty),
    }));
    if (!mrForm.code.trim()) { toast.error(t('proc.code_required')); return; }
    if (lines.some((line) => !line.material_code || !line.name_vi || !(line.qty > 0))) {
      toast.error(t('proc.lines_required'));
      return;
    }
    const ok = await act(() => procurement.createMaterialRequest(projectId, {
      code: mrForm.code.trim(), need_date: mrForm.need_date || null,
      priority: mrForm.priority, note: mrForm.note.trim() || null, lines,
    }), 'proc.mr_created'); if (ok) { setMrOpen(false); setMrForm(emptyMr()); }
  }

  async function pickMrForPo(mrId) {
    setPoForm((form) => ({ ...form, material_request_id: mrId, lines: [] }));
    if (!mrId) return;
    try {
      const detail = await procurement.getMaterialRequest(mrId);
      setPoForm((form) => ({
        ...form,
        lines: (detail.lines || []).map((line) => ({
          material_request_line_id: line.id, material_code: line.material_code, name_vi: line.name_vi,
          unit: line.unit || '', qty: String(line.qty), unit_price: '',
        })),
      }));
    } catch (e) { toast.error(`${t('proc.err')}: ${e.message}`); }
  }

  async function submitPo(event) {
    event.preventDefault();
    if (!poForm.vendor_id) { toast.error(t('proc.vendor_required')); return; }
    if (!poForm.lines.length) { toast.error(t('proc.lines_required')); return; }
    const lines = poForm.lines.map((line) => ({
      material_request_line_id: line.material_request_line_id || null,
      material_code: line.material_code.trim(), name_vi: line.name_vi.trim(),
      unit: line.unit?.trim() || null, qty: Number(line.qty), unit_price: Number(line.unit_price),
    }));
    if (lines.some((line) => !(line.qty > 0) || !(line.unit_price >= 0))) {
      toast.error(t('proc.lines_required'));
      return;
    }
    const ok = await act(() => procurement.createPurchaseOrder(projectId, {
      code: poForm.code.trim(), vendor_id: Number(poForm.vendor_id),
      material_request_id: poForm.material_request_id ? Number(poForm.material_request_id) : null,
      order_date: poForm.order_date, expected_date: poForm.expected_date || null, lines,
    }), 'proc.po_created'); if (ok) { setPoOpen(false); setPoForm(emptyPo()); }
  }

  async function openGrn(po) {
    try {
      const detail = await procurement.getPurchaseOrder(po.id);
      const remaining = (detail.lines || []).map((line) => {
        const left = Math.max(Number(line.qty) - Number(line.received_qty || 0), 0);
        return {
          purchase_order_line_id: line.id, material_code: line.material_code, name_vi: line.name_vi,
          unit: line.unit || '', ordered: Number(line.qty), received: Number(line.received_qty || 0),
          qty_received: left ? String(left) : '', qty_rejected: '0',
        };
      });
      setGrnTarget(detail);
      setGrnForm({
        code: `GRN-${Date.now().toString().slice(-6)}`,
        warehouse_id: warehouses[0]?.id ? String(warehouses[0].id) : '',
        received_date: todayLocal(),
        lines: remaining,
      });
    } catch (e) { toast.error(`${t('proc.err')}: ${e.message}`); }
  }

  async function submitGrn(event) {
    event.preventDefault();
    if (!grnForm.warehouse_id) { toast.error(t('proc.warehouse_required')); return; }
    const lines = grnForm.lines
      .map((line) => ({
        purchase_order_line_id: line.purchase_order_line_id,
        qty_received: Number(line.qty_received || 0),
        qty_rejected: Number(line.qty_rejected || 0),
        note: line.note || null,
      }))
      .filter((line) => line.qty_received + line.qty_rejected > 0);
    if (!lines.length) { toast.error(t('proc.lines_required')); return; }
    const ok = await act(() => procurement.createGoodsReceipt(grnTarget.id, {
      code: grnForm.code.trim(), warehouse_id: Number(grnForm.warehouse_id),
      received_date: grnForm.received_date, lines,
    }), 'proc.grn_created'); if (ok) setGrnTarget(null);
  }

  async function submitStock(event) {
    event.preventDefault();
    const isIssue = stockForm.txn_type === 'ISSUE';
    const qty = Number(isIssue ? stockForm.qty : stockForm.qty_delta);
    if (!stockForm.warehouse_id || !stockForm.material_code.trim() || !Number.isFinite(qty) || qty === 0) {
      toast.error(t('proc.stock_fields_required'));
      return;
    }
    if (!isIssue && !stockForm.note.trim()) { toast.error(t('proc.note_required')); return; }
    const ok = await act(() => procurement.createTransaction(projectId, {
      warehouse_id: Number(stockForm.warehouse_id), material_code: stockForm.material_code.trim(),
      name_vi: stockForm.name_vi.trim() || null, unit: stockForm.unit.trim() || null,
      txn_type: stockForm.txn_type, ...(isIssue ? { qty: Math.abs(qty) } : { qty_delta: qty }),
      note: stockForm.note.trim() || null,
    }), 'proc.stock_saved'); if (ok) { setStockOpen(false); setStockForm(emptyStock(warehouses)); }
  }

  async function submitWarehouse(event) {
    event.preventDefault();
    if (!warehouseForm.code.trim() || !warehouseForm.name_vi.trim()) { toast.error(t('proc.warehouse_fields_required')); return; }
    const ok = await act(() => procurement.createWarehouse(projectId, {
      code: warehouseForm.code.trim(), name_vi: warehouseForm.name_vi.trim(), type: warehouseForm.type,
    }), 'proc.warehouse_created'); if (ok) { setWarehouseOpen(false); setWarehouseForm({ code: '', name_vi: '', type: 'SITE' }); }
  }

  async function createVendor(event) {
    event.preventDefault();
    if (!vendorForm.name.trim()) { toast.error(t('proc.vendor_required')); return; }
    const ok = await act(() => masterData.create('vendors', {
      code: vendorForm.code.trim() || null, name: vendorForm.name.trim(), status: 'ACTIVE',
    }), 'proc.vendor_created'); if (ok) setVendorForm({ code: '', name: '' });
  }

  const tabs = [
    { id: 'mr', label: t('proc.tab.mr') },
    { id: 'po', label: t('proc.tab.po') },
    { id: 'grn', label: t('proc.tab.grn') },
    { id: 'stock', label: t('proc.tab.stock') },
  ];
  const tabIds = tabs.map((item) => item.id);
  const onTabKeyDown = (event) => {
    const index = tabIds.indexOf(tab);
    let next = null;
    if (event.key === 'ArrowRight') next = tabIds[(index + 1) % tabIds.length];
    else if (event.key === 'ArrowLeft') next = tabIds[(index - 1 + tabIds.length) % tabIds.length];
    else if (event.key === 'Home') next = tabIds[0];
    else if (event.key === 'End') next = tabIds[tabIds.length - 1];
    if (!next) return;
    event.preventDefault();
    setTab(next);
    page.setPage(1);
    document.getElementById(`proc-tab-${next}`)?.focus();
  };

  const reject = async (row) => {
    const res = await confirm({
      title: t('proc.reject_reason'),
      message: row.code,
      requireReason: true,
      confirmText: t('proc.reject'),
      confirmStyle: 'danger',
    });
    if (!res) return;
    act(() => procurement.rejectMaterialRequest(row.id, res.reason), 'proc.rejected');
  };

  async function openApproval(kind, id) {
    try {
      const detail = kind === 'mr'
        ? await procurement.getMaterialRequest(id)
        : await procurement.getPurchaseOrder(id);
      setApprovalView({ kind, detail });
    } catch (e) { toast.error(`${t('proc.err')}: ${e.message}`); }
  }

  return (
    <PageShell
      title={t('proc.title')}
      description={t('proc.description')}
      actions={projectId && ((canWrite && canUpload) || canManageWarehouse) && (
        <div className="u-row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {canWrite && canUpload && (
            <button type="button" className="btn btn-secondary" data-testid="pillar-upload-btn" onClick={() => setUploadOpen(true)}>
              <ICON.upload size={14} />{t('up.import_file')}
            </button>
          )}
          {canManageWarehouse && (
            <button className="btn btn-secondary" data-testid="proc-new-warehouse" onClick={() => setWarehouseOpen(true)}>
              {t('proc.new_warehouse')}
            </button>
          )}
        </div>
      )}
    >
      {error && <DataState kind="error" error={projectError ? undefined : error} reason={projectError ? error.message : undefined} retry={refresh} />}
      {!error && !projectId && !loading && <DataState kind="empty" reason={t('proc.need_project')} />}

      {!error && projectId && summary && (
        <section className="card" data-testid="procurement-summary">
          <div className="kpi-strip" data-testid="proc-kpi-strip">
            <div className="kpi-card">
              <div className="label">{t('proc.open_mr')}</div>
              <div className="value" data-testid="proc-open-mr">{summary.open_material_requests || 0}</div>
            </div>
            <div className={`kpi-card${Number(summary.overdue_purchase_orders) > 0 ? ' critical' : ''}`}>
              <div className="label">{t('proc.overdue_po')}</div>
              <div className="value" data-testid="proc-overdue-po">{summary.overdue_purchase_orders || 0}</div>
            </div>
            <div className="kpi-card">
              <div className="label">{t('proc.po_value')}</div>
              <div className="value" data-testid="proc-po-value">{formatApiCurrency(summary.po_value || 0)}</div>
            </div>
            <div className="kpi-card">
              <div className="label">{t('proc.stock_lines')}</div>
              <div className="value" data-testid="proc-stock-lines">{summary.stock_lines || 0}</div>
            </div>
          </div>
          {summary.lead_time && (
            <div data-testid="proc-lead-time">
              <p className="meta">
                {t('proc.lead_time')}:{' '}
                <strong data-testid="proc-lead-time-avg">
                  {summary.lead_time.avg_days == null
                    ? t('proc.lead_time_none')
                    : t('proc.lead_time_days', { n: formatApiNumber(summary.lead_time.avg_days) })}
                </strong>
                {' · '}
                <span data-testid="proc-lead-time-lines">
                  {t('proc.lead_time_lines', {
                    measured: summary.lead_time.measured_lines || 0,
                    pending: summary.lead_time.pending_lines || 0,
                  })}
                </span>
              </p>
              {(summary.lead_time.by_vendor || []).length > 0 && (
                <table className="table" data-testid="proc-lead-time-vendors">
                  <thead>
                    <tr>
                      <th scope="col">{t('proc.vendor')}</th>
                      <th scope="col">{t('proc.lead_time_avg')}</th>
                      <th scope="col">{t('proc.lines')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.lead_time.by_vendor.map((row) => (
                      <tr key={row.vendor_id ?? row.name}>
                        <td>{row.name || '—'}</td>
                        <td>{row.avg_days == null ? t('proc.lead_time_none') : t('proc.lead_time_days', { n: formatApiNumber(row.avg_days) })}</td>
                        <td>{row.lines}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
          {(summary.data_quality || []).length > 0 && (
            <p className="meta" data-testid="proc-data-quality">
              {summary.data_quality.map((row) => `${t(`proc.dq.${row.code}`) === `proc.dq.${row.code}` ? row.code : t(`proc.dq.${row.code}`)} (${row.count})`).join(' · ')}
            </p>
          )}
        </section>
      )}

      {!error && projectId && (
        <section>
          <div className="toolbar">
            <div role="tablist" aria-label={t('proc.title')} onKeyDown={onTabKeyDown}
              style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {tabs.map((item) => (
                <button key={item.id} id={`proc-tab-${item.id}`} role="tab" aria-selected={tab === item.id}
                  aria-controls="proc-panel" tabIndex={tab === item.id ? 0 : -1}
                  className={`btn ${tab === item.id ? 'btn-primary' : 'btn-secondary'}`}
                  data-testid={`proc-tab-${item.id}`} onClick={() => { setTab(item.id); page.setPage(1); }}>
                  {item.label}
                </button>
              ))}
            </div>
            <span style={{ flex: 1 }} />
            {tab === 'mr' && canWrite && (
              <button className="btn btn-primary" data-testid="proc-new-mr" onClick={() => { setMrForm(emptyMr()); setMrOpen(true); }}>{t('proc.new_mr')}</button>
            )}
            {tab === 'po' && canWrite && (
              <button className="btn btn-primary" data-testid="proc-new-po" onClick={() => { setPoForm(emptyPo()); setPoOpen(true); }}>{t('proc.new_po')}</button>
            )}
            {tab === 'stock' && canWrite && (
              <button className="btn btn-primary" data-testid="proc-new-txn" onClick={() => { setStockForm(emptyStock(warehouses)); setStockOpen(true); }}>{t('proc.stock_txn')}</button>
            )}
          </div>

          <div role="tabpanel" id="proc-panel" aria-labelledby={`proc-tab-${tab}`}>
          {tab === 'mr' && (mrs.length === 0 ? <DataState kind="empty" reason={t('proc.empty_mr')} /> : (
            <div className="card table-scroll">
              <table className="table" data-testid="proc-mr-table">
                <thead><tr>
                  <th scope="col">{t('proc.code')}</th><th scope="col">{t('proc.need_date')}</th><th scope="col">{t('proc.priority')}</th>
                  <th scope="col">{t('proc.lines')}</th><th scope="col">{t('proc.status')}</th><th scope="col">{t('proc.actions')}</th>
                </tr></thead>
                <tbody>
                  {mrs.map((row) => (
                    <tr key={row.id} data-testid="proc-mr-row">
                      <td><strong>{row.code}</strong></td>
                      <td>{row.need_date ? formatApiDay(row.need_date) : '—'}</td>
                      <td>{priorityLabel(row.priority)}</td>
                      <td>{row.line_count}</td>
                      <td><StatusBadge status={row.status} /></td>
                      <td><div className="toolbar">
                        <button className="btn btn-secondary" disabled={busy} data-testid="proc-mr-approval"
                          onClick={() => openApproval('mr', row.id)}>{t('appr.history')}</button>
                        {canWrite && ['DRAFT', 'REJECTED'].includes(row.status) && (
                          <button className="btn btn-secondary" disabled={busy} data-testid="proc-mr-submit"
                            onClick={() => act(() => procurement.submitMaterialRequest(row.id), 'proc.submitted')}>{t('proc.submit')}</button>
                        )}
                        {canApprove && row.status === 'SUBMITTED' && (
                          <>
                            <button className="btn btn-primary" disabled={busy} data-testid="proc-mr-approve"
                              onClick={() => act(() => procurement.approveMaterialRequest(row.id), 'proc.approved')}>{t('proc.approve')}</button>
                            <button className="btn btn-secondary" disabled={busy} onClick={() => reject(row)}>{t('proc.reject')}</button>
                          </>
                        )}
                        {canApprove && row.status === 'ORDERED' && (
                          <button className="btn btn-secondary" disabled={busy}
                            onClick={() => act(() => procurement.closeMaterialRequest(row.id), 'proc.closed')}>{t('proc.close')}</button>
                        )}
                        {canWrite && ['DRAFT', 'SUBMITTED', 'APPROVED'].includes(row.status) && (
                          <button className="btn btn-danger" disabled={busy}
                            onClick={async () => { if (await confirm({ message: t('proc.confirm_cancel') })) act(() => procurement.cancelMaterialRequest(row.id), 'proc.cancelled'); }}>{t('proc.cancel')}</button>
                        )}
                      </div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <TablePagination page={page.page} pageCount={page.pageCount} total={page.total} pageSize={page.pageSize}
                onPageChange={page.setPage} onPageSizeChange={page.changePageSize} unitKey="unit.row" />
            </div>
          ))}

          {tab === 'po' && (pos.length === 0 ? <DataState kind="empty" reason={t('proc.empty_po')} /> : (
            <div className="card table-scroll">
              <table className="table" data-testid="proc-po-table">
                <thead><tr>
                  <th scope="col">{t('proc.code')}</th><th scope="col">{t('proc.vendor')}</th><th scope="col">{t('proc.order_date')}</th>
                  <th scope="col">{t('proc.expected_date')}</th><th scope="col">{t('proc.value')}</th><th scope="col">{t('proc.received')}</th>
                  <th scope="col">{t('proc.status')}</th><th scope="col">{t('proc.actions')}</th>
                </tr></thead>
                <tbody>
                  {pos.map((row) => (
                    <tr key={row.id} data-testid="proc-po-row">
                      <td><strong>{row.code}</strong></td>
                      <td>{row.vendor_name}</td>
                      <td>{formatApiDay(row.order_date)}</td>
                      <td>{row.expected_date ? formatApiDay(row.expected_date) : '—'}</td>
                      <td>{formatApiCurrency(row.total_value || 0)}</td>
                      <td>{formatApiNumber(row.received_qty || 0)}</td>
                      <td><StatusBadge status={row.status} /></td>
                      <td><div className="toolbar">
                        <button className="btn btn-secondary" disabled={busy} data-testid="proc-po-approval"
                          onClick={() => openApproval('po', row.id)}>{t('appr.history')}</button>
                        {canApprove && row.status === 'DRAFT' && (
                          <button className="btn btn-primary" disabled={busy} data-testid="proc-po-issue"
                            onClick={() => act(() => procurement.issuePurchaseOrder(row.id), 'proc.issued')}>{t('proc.issue_po')}</button>
                        )}
                        {canWrite && ['ISSUED', 'PARTIALLY_RECEIVED'].includes(row.status) && (
                          <button className="btn btn-primary" disabled={busy} data-testid="proc-po-receive"
                            onClick={() => openGrn(row)}>{t('proc.receive')}</button>
                        )}
                        {canApprove && row.status === 'PARTIALLY_RECEIVED' && (
                          <button className="btn btn-secondary" disabled={busy} data-testid="proc-po-close"
                            onClick={async () => { if (await confirm({ message: t('proc.confirm_close_po') })) act(() => procurement.closePurchaseOrder(row.id), 'proc.closed'); }}>{t('proc.close_po')}</button>
                        )}
                        {canApprove && ['DRAFT', 'ISSUED'].includes(row.status) && (
                          <button className="btn btn-danger" disabled={busy}
                            onClick={async () => { if (await confirm({ message: t('proc.confirm_cancel') })) act(() => procurement.cancelPurchaseOrder(row.id), 'proc.cancelled'); }}>{t('proc.cancel')}</button>
                        )}
                      </div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <TablePagination page={page.page} pageCount={page.pageCount} total={page.total} pageSize={page.pageSize}
                onPageChange={page.setPage} onPageSizeChange={page.changePageSize} unitKey="unit.row" />
            </div>
          ))}

          {tab === 'grn' && (grns.length === 0 ? <DataState kind="empty" reason={t('proc.empty_grn')} /> : (
            <div className="card table-scroll">
              <table className="table" data-testid="proc-grn-table">
                <thead><tr>
                  <th scope="col">{t('proc.code')}</th><th scope="col">{t('proc.po')}</th><th scope="col">{t('proc.warehouse')}</th>
                  <th scope="col">{t('proc.received_date')}</th><th scope="col">{t('proc.status')}</th><th scope="col">{t('proc.actions')}</th>
                </tr></thead>
                <tbody>
                  {grns.map((row) => (
                    <tr key={row.id} data-testid="proc-grn-row">
                      <td><strong>{row.code}</strong></td>
                      <td>{row.po_code}</td>
                      <td>{row.warehouse_code}</td>
                      <td>{formatApiDay(row.received_date)}</td>
                      <td><StatusBadge status={row.status} /></td>
                      <td><div className="toolbar">
                        {canApprove && row.status === 'DRAFT' && (
                          <button className="btn btn-primary" disabled={busy} data-testid="proc-grn-post"
                            onClick={() => act(() => procurement.postGoodsReceipt(row.id), 'proc.posted')}>{t('proc.post')}</button>
                        )}
                        {canApprove && ['DRAFT', 'POSTED'].includes(row.status) && (
                          <button className="btn btn-danger" disabled={busy} data-testid="proc-grn-void"
                            onClick={async () => {
                              const res = await confirm({
                                title: t('proc.void_reason'),
                                message: row.code,
                                requireReason: true,
                                confirmText: t('proc.void'),
                                confirmStyle: 'danger',
                              });
                              if (!res) return;
                              act(() => procurement.voidGoodsReceipt(row.id, res.reason), 'proc.voided');
                            }}>{t('proc.void')}</button>
                        )}
                      </div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <TablePagination page={page.page} pageCount={page.pageCount} total={page.total} pageSize={page.pageSize}
                onPageChange={page.setPage} onPageSizeChange={page.changePageSize} unitKey="unit.row" />
            </div>
          ))}

          {tab === 'stock' && (stock.length === 0 ? <DataState kind="empty" reason={t('proc.empty_stock')} /> : (
            <div className="card table-scroll">
              <table className="table" data-testid="proc-stock-table">
                <thead><tr>
                  <th scope="col">{t('proc.warehouse')}</th><th scope="col">{t('proc.material_code')}</th><th scope="col">{t('proc.material_name')}</th>
                  <th scope="col">{t('proc.unit')}</th><th scope="col">{t('proc.on_hand')}</th><th scope="col">{t('proc.last_txn')}</th>
                </tr></thead>
                <tbody>
                  {stock.map((row, index) => (
                    <tr key={`${row.warehouse_id}-${row.material_code}-${index}`} data-testid="proc-stock-row">
                      <td>{row.warehouse_code}</td>
                      <td><strong>{row.material_code}</strong></td>
                      <td>{row.name_vi || '—'}</td>
                      <td>{row.unit || '—'}</td>
                      <td data-testid="proc-stock-qty">{formatApiNumber(row.qty)}</td>
                      <td>{row.last_txn_date ? formatApiDay(row.last_txn_date) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
          </div>
        </section>
      )}

      {mrOpen && (
        <Modal onClose={() => setMrOpen(false)} maxWidth={820}>
          <h2>{t('proc.new_mr')}</h2>
          <form onSubmit={submitMr} className="form-grid">
            <label><span>{t('proc.code')}</span>
              <input className="input" data-testid="proc-mr-code" value={mrForm.code}
                onChange={(e) => setMrForm({ ...mrForm, code: e.target.value })} required /></label>
            <label><span>{t('proc.need_date')}</span>
              <input className="input" type="date" value={mrForm.need_date}
                onChange={(e) => setMrForm({ ...mrForm, need_date: e.target.value })} /></label>
            <label><span>{t('proc.priority')}</span>
              <select className="input" value={mrForm.priority} onChange={(e) => setMrForm({ ...mrForm, priority: e.target.value })}>
                {PRIORITIES.map((item) => <option key={item} value={item}>{priorityLabel(item)}</option>)}
              </select></label>
            <label><span>{t('proc.note')}</span>
              <input className="input" value={mrForm.note} onChange={(e) => setMrForm({ ...mrForm, note: e.target.value })} /></label>
            <LinesEditor lines={mrForm.lines} setLines={(lines) => setMrForm({ ...mrForm, lines })} testPrefix="proc-mr" />
            <div className="form-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setMrOpen(false)}>{t('g.cancel')}</button>
              <button type="submit" className="btn btn-primary" data-testid="proc-mr-save" disabled={busy}>{t('proc.save')}</button>
            </div>
          </form>
        </Modal>
      )}

      {poOpen && (
        <Modal onClose={() => setPoOpen(false)} maxWidth={900}>
          <h2>{t('proc.new_po')}</h2>
          <form onSubmit={submitPo} className="form-grid">
            <label><span>{t('proc.code')}</span>
              <input className="input" data-testid="proc-po-code" value={poForm.code}
                onChange={(e) => setPoForm({ ...poForm, code: e.target.value })} required /></label>
            <label><span>{t('proc.mr')}</span>
              <select className="input" data-testid="proc-po-mr" value={poForm.material_request_id}
                onChange={(e) => pickMrForPo(e.target.value)}>
                <option value="">{t('proc.no_mr')}</option>
                {poMrOptions.map((mr) => <option key={mr.id} value={mr.id}>{mr.code}</option>)}
              </select></label>
            <label><span>{t('proc.vendor')}</span>
              <select className="input" data-testid="proc-po-vendor" value={poForm.vendor_id}
                onChange={(e) => setPoForm({ ...poForm, vendor_id: e.target.value })} required>
                <option value="">—</option>
                {vendors.filter((v) => (v.status || 'ACTIVE') === 'ACTIVE').map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select></label>
            <label><span>{t('proc.order_date')}</span>
              <input className="input" type="date" value={poForm.order_date}
                onChange={(e) => setPoForm({ ...poForm, order_date: e.target.value })} required /></label>
            <label><span>{t('proc.expected_date')}</span>
              <input className="input" type="date" value={poForm.expected_date}
                onChange={(e) => setPoForm({ ...poForm, expected_date: e.target.value })} /></label>
            {vendors.length === 0 && (
              <div className="card" style={{ padding: 8 }} data-testid="proc-vendor-inline">
                <p className="meta">{t('proc.no_vendor_hint')}</p>
                <div className="form-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))' }}>
                  <input className="input" placeholder={t('proc.code')} value={vendorForm.code}
                    onChange={(e) => setVendorForm({ ...vendorForm, code: e.target.value })} />
                  <input className="input" placeholder={t('proc.vendor')} value={vendorForm.name}
                    onChange={(e) => setVendorForm({ ...vendorForm, name: e.target.value })} />
                  <button type="button" className="btn btn-secondary" onClick={createVendor}>{t('proc.add_vendor')}</button>
                </div>
              </div>
            )}
            <LinesEditor lines={poForm.lines} setLines={(lines) => setPoForm({ ...poForm, lines })} withPrice testPrefix="proc-po" />
            <div className="form-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setPoOpen(false)}>{t('g.cancel')}</button>
              <button type="submit" className="btn btn-primary" data-testid="proc-po-save" disabled={busy}>{t('proc.save')}</button>
            </div>
          </form>
        </Modal>
      )}

      {approvalView && (
        <Modal onClose={() => setApprovalView(null)} maxWidth={620}>
          <h2>{approvalView.detail.code} — {t('appr.history')}</h2>
          <div className="modal-actions">
            <button type="button" className="btn btn-secondary" onClick={() => setApprovalView(null)}>{t('subm.close')}</button>
          </div>
          <ApprovalTrail approval={approvalView.detail.approval}
            testId={`proc-${approvalView.kind}-approval-trail`} />
        </Modal>
      )}

      {grnTarget && (
        <Modal onClose={() => setGrnTarget(null)} maxWidth={820}>
          <h2>{t('proc.new_grn')} — {grnTarget.code}</h2>
          <form onSubmit={submitGrn} className="form-grid">
            <label><span>{t('proc.code')}</span>
              <input className="input" data-testid="proc-grn-code" value={grnForm.code}
                onChange={(e) => setGrnForm({ ...grnForm, code: e.target.value })} required /></label>
            <label><span>{t('proc.warehouse')}</span>
              <select className="input" data-testid="proc-grn-warehouse" value={grnForm.warehouse_id}
                onChange={(e) => setGrnForm({ ...grnForm, warehouse_id: e.target.value })} required>
                <option value="">—</option>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name_vi}</option>)}
              </select></label>
            <label><span>{t('proc.received_date')}</span>
              <input className="input" type="date" value={grnForm.received_date}
                onChange={(e) => setGrnForm({ ...grnForm, received_date: e.target.value })} required /></label>
            <div className="card" style={{ padding: 8 }}>
              <table className="table">
                <thead><tr>
                  <th scope="col">{t('proc.material_code')}</th><th scope="col">{t('proc.ordered')}</th><th scope="col">{t('proc.received')}</th><th scope="col">{t('proc.receive_now')}</th><th scope="col">{t('proc.qty_rejected')}</th>
                </tr></thead>
                <tbody>
                  {grnForm.lines.map((line, index) => (
                    <tr key={line.purchase_order_line_id}>
                      <td>{line.material_code} — {line.name_vi}</td>
                      <td>{formatApiNumber(line.ordered)}</td>
                      <td>{formatApiNumber(line.received)}</td>
                      <td>
                        <input className="input" data-testid={`proc-grn-line-qty-${index}`} type="number" min="0" step="any"
                          value={line.qty_received}
                          onChange={(e) => setGrnForm({
                            ...grnForm,
                            lines: grnForm.lines.map((l, i) => (i === index ? { ...l, qty_received: e.target.value } : l)),
                          })} />
                      </td>
                      <td>
                        <input className="input" data-testid={`proc-grn-line-rejected-${index}`} type="number" min="0" step="any"
                          value={line.qty_rejected}
                          onChange={(e) => setGrnForm({
                            ...grnForm,
                            lines: grnForm.lines.map((l, i) => (i === index ? { ...l, qty_rejected: e.target.value } : l)),
                          })} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="form-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setGrnTarget(null)}>{t('g.cancel')}</button>
              <button type="submit" className="btn btn-primary" data-testid="proc-grn-save" disabled={busy}>{t('proc.save')}</button>
            </div>
          </form>
        </Modal>
      )}

      {stockOpen && (
        <Modal onClose={() => setStockOpen(false)} maxWidth={560}>
          <h2>{t('proc.stock_txn')}</h2>
          <form onSubmit={submitStock} className="form-grid">
            <label><span>{t('proc.warehouse')}</span>
              <select className="input" data-testid="proc-txn-warehouse" value={stockForm.warehouse_id}
                onChange={(e) => setStockForm({ ...stockForm, warehouse_id: e.target.value })} required>
                <option value="">—</option>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name_vi}</option>)}
              </select></label>
            <label><span>{t('proc.txn_type')}</span>
              <select className="input" value={stockForm.txn_type} onChange={(e) => setStockForm({ ...stockForm, txn_type: e.target.value })}>
                <option value="ISSUE">{t('proc.txn.ISSUE')}</option>
                <option value="ADJUSTMENT">{t('proc.txn.ADJUSTMENT')}</option>
              </select></label>
            <label><span>{t('proc.material_code')}</span>
              <input className="input" data-testid="proc-txn-code" value={stockForm.material_code}
                onChange={(e) => setStockForm({ ...stockForm, material_code: e.target.value })} required /></label>
            <label><span>{t('proc.material_name')}</span>
              <input className="input" value={stockForm.name_vi} onChange={(e) => setStockForm({ ...stockForm, name_vi: e.target.value })} /></label>
            <label><span>{t('proc.unit')}</span>
              <input className="input" value={stockForm.unit} onChange={(e) => setStockForm({ ...stockForm, unit: e.target.value })} /></label>
            {stockForm.txn_type === 'ISSUE' ? (
              <label><span>{t('proc.issue_qty')}</span>
                <input className="input" data-testid="proc-txn-qty" type="number" min="0" step="any" value={stockForm.qty}
                  onChange={(e) => setStockForm({ ...stockForm, qty: e.target.value })} required /></label>
            ) : (
              <label><span>{t('proc.adjust_delta')}</span>
                <input className="input" data-testid="proc-txn-delta" type="number" step="any" value={stockForm.qty_delta}
                  onChange={(e) => setStockForm({ ...stockForm, qty_delta: e.target.value })} required /></label>
            )}
            <label><span>{t('proc.note')}</span>
              <input className="input" data-testid="proc-txn-note" value={stockForm.note}
                onChange={(e) => setStockForm({ ...stockForm, note: e.target.value })} /></label>
            <div className="form-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setStockOpen(false)}>{t('g.cancel')}</button>
              <button type="submit" className="btn btn-primary" data-testid="proc-txn-save" disabled={busy}>{t('proc.save')}</button>
            </div>
          </form>
        </Modal>
      )}

      {warehouseOpen && (
        <Modal onClose={() => setWarehouseOpen(false)} maxWidth={480}>
          <h2>{t('proc.new_warehouse')}</h2>
          <form onSubmit={submitWarehouse} className="form-grid">
            <label><span>{t('proc.code')}</span>
              <input className="input" data-testid="proc-warehouse-code" value={warehouseForm.code}
                onChange={(e) => setWarehouseForm({ ...warehouseForm, code: e.target.value })} required /></label>
            <label><span>{t('proc.warehouse_name')}</span>
              <input className="input" data-testid="proc-warehouse-name" value={warehouseForm.name_vi}
                onChange={(e) => setWarehouseForm({ ...warehouseForm, name_vi: e.target.value })} required /></label>
            <label><span>{t('proc.warehouse_type')}</span>
              <select className="input" value={warehouseForm.type} onChange={(e) => setWarehouseForm({ ...warehouseForm, type: e.target.value })}>
                <option value="SITE">{t('proc.warehouse_type.SITE')}</option>
                <option value="CENTRAL">{t('proc.warehouse_type.CENTRAL')}</option>
                <option value="SUB">{t('proc.warehouse_type.SUB')}</option>
              </select></label>
            <div className="form-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setWarehouseOpen(false)}>{t('g.cancel')}</button>
              <button type="submit" className="btn btn-primary" data-testid="proc-warehouse-save" disabled={busy}>{t('proc.save')}</button>
            </div>
          </form>
        </Modal>
      )}
      <UploadWizard
        open={uploadOpen}
        onClose={() => { setUploadOpen(false); refresh(); }}
        onDone={refresh}
        defaultProjectId={projectId}
        defaultDocType="material_supply"
      />
    </PageShell>
  );
}
