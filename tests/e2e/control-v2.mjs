import assert from 'node:assert/strict';
import { scratch } from './support/scratch.mjs';
import { seedTestAccounts } from '../tools/fixture-data.mjs';

// Lớp điều khiển v2: health / pillar gate / S-curve / dashboard phải đọc **dữ
// liệu mới** (submittals, PO/GRN, BOQ + progress, NCR) chứ không chỉ bảng phẳng
// cũ. Bài này dựng dự án chỉ có dữ liệu v2 và kiểm từng con số; sau đó dựng dự
// án legacy (shop_drawings) để chắc fallback vẫn chạy; cuối cùng dự án trống để
// chắc không trả 0 giả.
const s = await scratch({ prefix: 'control_v2', port: 3522 });
const base = 'http://127.0.0.1:3522';
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? `: ${detail}` : ''}`);
};

async function api(as, path, opts = {}) {
  const res = await fetch(`${base}${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(as ? { Authorization: `Bearer ${as}` } : {}),
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text.slice(0, 300); }
  return { status: res.status, data, headers: res.headers };
}
async function login(email) {
  const r = await api(null, '/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password: 'admin123' }) });
  assert.equal(r.status, 200, `login ${email}: ${JSON.stringify(r.data)}`);
  return r.data.token;
}

try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  await seedTestAccounts(s.db);
  const admin = await login('admin@hbg.com');
  const pmToken = await login('pm@hbg.com');
  const siteToken = await login('site@hbg.com');
  const procToken = await login('procurement@hbg.com');

  // ── Dự án + thành viên ───────────────────────────────────────────────────
  const projectRes = await api(admin, '/api/projects', {
    method: 'POST', body: JSON.stringify({ code: `CTLV2-${Date.now()}`, name_vi: 'Dự án kiểm thử lớp điều khiển' }),
  });
  assert.equal(projectRes.status, 201, JSON.stringify(projectRes.data));
  const pid = projectRes.data.id;
  const users = (await s.db.query(
    "SELECT id, email FROM users WHERE email IN ('pm@hbg.com','site@hbg.com','procurement@hbg.com')"
  )).rows;
  for (const user of users) {
    const m = await api(admin, `/api/projects/${pid}/members`, { method: 'POST', body: JSON.stringify({ user_id: user.id }) });
    assert.ok([200, 201].includes(m.status), `add member ${user.email}: ${m.status}`);
  }

  // ── Thi công: 2 BOQ, 2 hoạt động, khối lượng đã duyệt ────────────────────
  const boq = (body) => api(admin, `/api/projects/${pid}/construction/boq-items`, { method: 'POST', body: JSON.stringify(body) });
  const b1 = await boq({ code: 'C-1', description_vi: 'Bê tông móng', unit: 'm3', contract_qty: 100, unit_rate: 50 });
  const b2 = await boq({ code: 'C-2', description_vi: 'Cốt thép', unit: 'kg', contract_qty: 20, unit_rate: 50 });
  check('tạo 2 BOQ', b1.status === 201 && b2.status === 201, `${b1.status}/${b2.status}`);

  const activity = (body) => api(admin, `/api/projects/${pid}/construction/activities`, {
    method: 'POST', body: JSON.stringify(body),
  });
  const a1 = await activity({ code: 'CA-1', name_vi: 'Đổ bê tông', boq_item_id: b1.data.id, planned_start: '2026-11-01', planned_end: '2026-11-30' });
  const a2 = await activity({ code: 'CA-2', name_vi: 'Buộc cốt thép', boq_item_id: b2.data.id, planned_start: '2026-11-01', planned_end: '2026-11-30' });
  check('tạo 2 hoạt động', a1.status === 201 && a2.status === 201, `${a1.status}/${a2.status}`);

  const entry = async (body) => {
    const e = await api(siteToken, `/api/projects/${pid}/construction/progress-entries`, { method: 'POST', body: JSON.stringify(body) });
    assert.equal(e.status, 201, JSON.stringify(e.data));
    await api(siteToken, `/api/progress-entries/${e.data.id}/submit`, { method: 'POST' });
    const v = await api(pmToken, `/api/progress-entries/${e.data.id}/verify`, { method: 'POST' });
    assert.equal(v.status, 200, JSON.stringify(v.data));
    return e.data;
  };
  await entry({ boq_item_id: b1.data.id, activity_id: a1.data.id, entry_date: '2026-12-01', qty: 40 });
  await entry({ boq_item_id: b2.data.id, activity_id: a2.data.id, entry_date: '2026-12-02', qty: 20 });

  // ── Submittal: 1 đã duyệt + 1 còn nháp ───────────────────────────────────
  const submittal = (body) => api(admin, `/api/projects/${pid}/submittals`, { method: 'POST', body: JSON.stringify(body) });
  const sub1 = await submittal({ type: 'SHOP_DRAWING', code: `SUB-A-${Date.now()}`, title_vi: 'Bản vẽ móng' });
  assert.equal(sub1.status, 201, JSON.stringify(sub1.data));
  await api(admin, `/api/submittals/${sub1.data.id}/revisions`, { method: 'POST', body: JSON.stringify({ note: 'Lần 1' }) });
  const review = await api(admin, `/api/submittals/${sub1.data.id}/reviews`, {
    method: 'POST', body: JSON.stringify({ level: 1, result: 'APPROVED' }),
  });
  check('submittal duyệt xong', review.status === 201);
  const sub2 = await submittal({ type: 'MATERIAL', code: `SUB-B-${Date.now()}`, title_vi: 'Chứng chỉ vật tư' });
  check('tạo submittal nháp thứ hai', sub2.status === 201);

  // ── Mua hàng: MR → PO → GRN (một dòng đủ, một dòng thiếu) ────────────────
  const warehouse = await api(procToken, `/api/projects/${pid}/procurement/warehouses`, {
    method: 'POST', body: JSON.stringify({ code: `WH-${Date.now()}`, name_vi: 'Kho công trường', type: 'SITE' }),
  });
  assert.equal(warehouse.status, 201, JSON.stringify(warehouse.data));
  const tenant = (await s.db.query('SELECT tenant_id FROM users WHERE email = $1', ['admin@hbg.com'])).rows[0].tenant_id;
  const vendor = (await s.db.query(
    "INSERT INTO vendors (tenant_id, code, name, status) VALUES ($1, $2, $3, 'ACTIVE') RETURNING id",
    [tenant, `V-${Date.now()}`, 'NCC kiểm thử'],
  )).rows[0];

  const mr = await api(siteToken, `/api/projects/${pid}/procurement/material-requests`, {
    method: 'POST',
    body: JSON.stringify({
      code: `MR-${Date.now()}`, need_date: '2026-12-01', priority: 'NORMAL',
      lines: [
        { material_code: 'THEP-D10', name_vi: 'Thép D10', unit: 'kg', qty: 100 },
        { material_code: 'XM-PCB40', name_vi: 'Xi măng PCB40', unit: 'bao', qty: 50 },
      ],
    }),
  });
  assert.equal(mr.status, 201, JSON.stringify(mr.data));
  await api(siteToken, `/api/material-requests/${mr.data.id}/submit`, { method: 'POST' });
  await api(procToken, `/api/material-requests/${mr.data.id}/approve`, { method: 'POST' });

  const po = await api(procToken, `/api/projects/${pid}/procurement/purchase-orders`, {
    method: 'POST',
    body: JSON.stringify({
      code: `PO-${Date.now()}`, vendor_id: vendor.id, material_request_id: mr.data.id,
      order_date: '2026-11-10', expected_date: '2026-11-30',
      lines: [
        { material_request_line_id: mr.data.lines[0].id, material_code: 'THEP-D10', name_vi: 'Thép D10', unit: 'kg', qty: 100, unit_price: 10 },
        { material_request_line_id: mr.data.lines[1].id, material_code: 'XM-PCB40', name_vi: 'Xi măng PCB40', unit: 'bao', qty: 50, unit_price: 20 },
      ],
    }),
  });
  assert.equal(po.status, 201, JSON.stringify(po.data));
  // Bốn mắt phát hành PO: PM phát hành thay procurement (người tạo PO).
  await api(pmToken, `/api/purchase-orders/${po.data.id}/issue`, { method: 'POST' });
  const grn = await api(siteToken, `/api/purchase-orders/${po.data.id}/goods-receipts`, {
    method: 'POST',
    body: JSON.stringify({
      code: `GRN-${Date.now()}`, warehouse_id: warehouse.data.id, received_date: '2026-11-28',
      lines: [
        { purchase_order_line_id: po.data.lines[0].id, qty_received: 60 },
        { purchase_order_line_id: po.data.lines[1].id, qty_received: 50 },
      ],
    }),
  });
  assert.equal(grn.status, 201, JSON.stringify(grn.data));
  await api(pmToken, `/api/goods-receipts/${grn.data.id}/post`, { method: 'POST' });

  // ── Chất lượng: 1 NCR đang mở, quá hạn, chưa có hành động ────────────────
  const ncr = await api(siteToken, `/api/projects/${pid}/quality/ncrs`, {
    method: 'POST',
    body: JSON.stringify({ code: `NCR-${Date.now()}`, title_vi: 'Cốt thép thiếu thanh', severity: 'MAJOR', due_date: '2026-11-20' }),
  });
  check('tạo NCR đang mở', ncr.status === 201 && ncr.data.status === 'OPEN', `${ncr.status} ${ncr.data.status}`);

  // ── Health: mọi con số lấy từ bảng mới, không phải bảng cũ ───────────────
  const health = await api(admin, `/api/projects/${pid}/health`);
  const hm = health.data?.metrics || {};
  const hs = health.data?.sources || {};
  check('GET health 200', health.status === 200, String(health.status));
  check('tiến độ earned đọc từ BOQ + khối lượng VERIFIED',
    hm.earned_progress_pct === 50 && hm.weight_basis === 'VALUE', `pct=${hm.earned_progress_pct} basis=${hm.weight_basis}`);
  // B16: CA-2 đã VERIFIED đủ 20/20 nên không còn quá hạn dù quá planned_end; chỉ CA-1 (40/100) quá hạn.
  check('hoạt động quá hạn đọc từ activities',
    hm.activities_total === 2 && hm.overdue_items === 1, `total=${hm.activities_total} overdue=${hm.overdue_items}`);
  // Miền shop chỉ đếm submittal loại shop: sub2 là MATERIAL (DRAFT) nên thuộc miền
  // material_submittals, không cộng vào shop. Trước đây total=2/pending=1 vì
  // gộp hai miền và tính cả DRAFT là "pending".
  check('submittal shop đọc từ bảng mới, không lấn miền material',
    hm.shop_total === 1 && hm.shop_approved === 1 && hm.shop_pending === 0, `total=${hm.shop_total} approved=${hm.shop_approved} pending=${hm.shop_pending}`);
  check('vật tư đọc từ PO + GRN',
    hm.material_total === 2 && hm.material_arrived === 1 && hm.material_lines_overdue === 1,
    `total=${hm.material_total} arrived=${hm.material_arrived} overdue=${hm.material_lines_overdue}`);
  check('NCR đang mở vào health', hm.ncr_open === 1 && hm.ncr_overdue === 1, `open=${hm.ncr_open} overdue=${hm.ncr_overdue}`);
  check('nguồn được công bố, không trộn legacy',
    hs.shop === 'submittals_v2' && hs.material === 'procurement_v2' && hs.schedule === 'progress_v2' && hs.quality === 'quality_v2',
    JSON.stringify(hs));
  check('đèn chất lượng theo NCR', health.data?.signals?.quality?.level === 'yellow', String(health.data?.signals?.quality?.level));
  check('đèn vật tư theo PO quá hạn', health.data?.signals?.material?.level === 'yellow', String(health.data?.signals?.material?.level));
  const dq = new Set((health.data?.data_quality || []).map((d) => d.code));
  check('data_quality nêu việc cần xử lý',
    dq.has('NCR_OVERDUE') && dq.has('NCR_NO_ACTION') && dq.has('PO_OVERDUE'), [...dq].join(','));

  // ── S-curve: điểm thực tế lấy từ dữ liệu mới ─────────────────────────────
  const curves = await api(admin, `/api/projects/${pid}/s-curves`);
  const cs = curves.data?.sources || {};
  check('S-curve 200 + nguồn v2',
    curves.status === 200 && cs.construction === 'progress_v2' && cs.material === 'procurement_v2' && cs.shop === 'submittals_v2',
    JSON.stringify(cs));
  check('S-curve thi công có điểm thực tế',
    (curves.data?.construction?.actual?.values?.length || 0) === 1, `actual=${curves.data?.construction?.actual?.values?.length}`);
  check('S-curve vật tư có điểm thực tế',
    (curves.data?.material?.actual?.values?.length || 0) === 1, `actual=${curves.data?.material?.actual?.values?.length}`);

  // ── Pillar gate: điểm % duyệt / vật tư / tiến độ dùng v2 ─────────────────
  const gates = await api(admin, `/api/projects/${pid}/pillar-gates`);
  const gm = gates.data?.metrics || {};
  // shop_total=1: chỉ submittal SHOP_DRAWING; MATERIAL thuộc miền material.
  check('pillar gate đọc v2',
    gm.shop_total === 1 && gm.material_total === 2 && gm.schedule_done_pct === 50,
    `shop=${gm.shop_total} material=${gm.material_total} sched=${gm.schedule_done_pct}`);
  check('pillar gate công bố nguồn', gm.sources?.schedule === 'progress_v2', JSON.stringify(gm.sources));

  // ── Dashboard + control-summary + portfolio (additive) ───────────────────
  const dash = await api(admin, '/api/dashboard');
  // submittals_v2_pending đếm hồ sơ chờ duyệt (SUBMITTED/REVIEWING): sub2 là
  // MATERIAL DRAFT nên không còn được tính như trước.
  check('dashboard đếm NCR/submittal/PO v2',
    dash.status === 200 && dash.data?.ncrs_open === 1 && dash.data?.submittals_v2_pending === 0 && dash.data?.po_lines_overdue === 1,
    `ncr=${dash.data?.ncrs_open} sub=${dash.data?.submittals_v2_pending} po=${dash.data?.po_lines_overdue}`);

  const summary = await api(admin, `/api/projects/${pid}/control-summary`);
  check('control-summary trả khối v2',
    summary.status === 200 && summary.data?.v2?.progress?.progress_pct === 50
      && summary.data?.health?.metrics?.ncr_open === 1, `status=${summary.status}`);

  const portfolio = await api(admin, '/api/dashboard/portfolio-kpi?fresh=1');
  const mine = (portfolio.data || []).find((row) => Number(row.project?.id) === Number(pid));
  check('portfolio có số v2 cho dự án',
    portfolio.status === 200 && mine?.v2?.earned_progress_pct === 50 && mine?.v2?.ncr_open === 1,
    `status=${portfolio.status} pct=${mine?.v2?.earned_progress_pct}`);

  // B17: thêm một dòng trễ thứ hai cho CÙNG đơn PO — PO_OVERDUE phải đếm 1 đơn,
  // còn lines_overdue vẫn đếm 2 dòng.
  await s.db.query(
    `INSERT INTO purchase_order_lines (tenant_id, purchase_order_id, material_code, name_vi, unit, qty, unit_price)
     VALUES ($1, $2, $3, 'Vật tư trễ thứ ba', 'kg', 10, 5)`,
    [tenant, po.data.id, `XM-LATE-${Date.now()}`],
  );
  const healthLate = await api(admin, `/api/projects/${pid}/health?fresh=1`);
  const poOverdueEntry = (healthLate.data?.data_quality || []).find((d) => d.code === 'PO_OVERDUE');
  check('PO_OVERDUE đếm theo đơn (1), không theo dòng (2)',
    poOverdueEntry?.count === 1 && healthLate.data?.metrics?.material_lines_overdue === 2,
    `po=${poOverdueEntry?.count} lines=${healthLate.data?.metrics?.material_lines_overdue}`);

  // ── Fallback legacy: dự án chỉ có shop_drawings vẫn đọc bảng cũ ──────────
  const legacyProject = await api(admin, '/api/projects', {
    method: 'POST', body: JSON.stringify({ code: `CTLV2-LEG-${Date.now()}`, name_vi: 'Dự án legacy' }),
  });
  const lpid = legacyProject.data.id;
  const zone = (await s.db.query(
    'INSERT INTO zones (project_id, code) VALUES ($1, $2) RETURNING id', [lpid, 'Z-1'],
  )).rows[0];
  await s.db.query(
    `INSERT INTO shop_drawings (project_id, zone_id, drawing_code, status)
     VALUES ($1, $2, $3, 'SUBMITTED')`, [lpid, zone.id, 'SD-LEG-1'],
  );
  const legacyHealth = await api(admin, `/api/projects/${lpid}/health`);
  check('legacy: nguồn shop = legacy, vẫn đếm được',
    legacyHealth.data?.sources?.shop === 'legacy' && legacyHealth.data?.metrics?.shop_total === 1,
    `source=${legacyHealth.data?.sources?.shop} total=${legacyHealth.data?.metrics?.shop_total}`);
  check('legacy: không bịa tiến độ v2',
    legacyHealth.data?.metrics?.earned_progress_pct === null,
    String(legacyHealth.data?.metrics?.earned_progress_pct));

  // ── Dự án trống: null thay vì 0 giả ──────────────────────────────────────
  const emptyProject = await api(admin, '/api/projects', {
    method: 'POST', body: JSON.stringify({ code: `CTLV2-EMPTY-${Date.now()}`, name_vi: 'Dự án trống' }),
  });
  const emptyHealth = await api(admin, `/api/projects/${emptyProject.data.id}/health`);
  check('dự án trống: chưa có nguồn, không trả 0 giả',
    emptyHealth.data?.metrics?.earned_progress_pct === null && emptyHealth.data?.metrics?.activities_total === null,
    `pct=${emptyHealth.data?.metrics?.earned_progress_pct} activities=${emptyHealth.data?.metrics?.activities_total}`);
  check('dự án trống: S-curve rỗng nhưng 200', (await api(admin, `/api/projects/${emptyProject.data.id}/s-curves`)).status === 200);

  // ── Không đếm trùng: dự án v2 không cộng thêm bảng legacy ────────────────
  const recheck = await api(admin, `/api/projects/${pid}/health`);
  check('không cộng gộp hai nguồn', recheck.data?.metrics?.shop_total === 1, String(recheck.data?.metrics?.shop_total));

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n=== Control layer v2: ${checks.length - failed.length}/${checks.length} PASS ===\n`);
  if (failed.length) {
    console.log('FAILED:', failed.map((f) => `${f.name} (${f.detail})`));
    process.exit(1);
  }
} finally {
  await s.close();
}
