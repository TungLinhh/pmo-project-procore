// Một nguồn sự thật v2 (đợt 7, mục 29–32): metrics / báo cáo dự án / OTD /
// pillar-sim / AI retrieval phải đọc bảng v2 khi dự án đã có dòng v2, chỉ
// fallback legacy khi chưa có. Bài dựng **cùng một dự án** có cả dữ liệu v2 lẫn
// dữ liệu legacy: mọi con số phải phản ánh v2 (không 0, không đếm legacy).
// Cuối bài đo hai ca biên: dự án chỉ legacy (fallback còn chạy) và dự án chỉ có
// một submittal VOID + shop drawing legacy (VOID không được coi là "đã có v2").
import assert from 'node:assert/strict';
import { scratch } from './support/scratch.mjs';
import { seedTestAccounts, seedSecondTenant } from '../tools/fixture-data.mjs';

const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? `: ${detail}` : ''}`);
};

const freePort = () => new Promise((resolve, reject) => {
  import('node:net').then(({ default: net }) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  }).catch(reject);
});

const s = await scratch({ prefix: 'control_v2_single', port: await freePort() });
const base = s.base;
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
const metric = (bundle, key) => bundle?.project?.metrics?.find((m) => m.key === key)?.value ?? null;

try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  await seedTestAccounts(s.db);
  const admin = await login('admin@hbg.com');
  const pm = await login('pm@hbg.com');
  const site = await login('site@hbg.com');
  const tenantId = (await s.db.query("SELECT tenant_id FROM users WHERE email = 'admin@hbg.com'")).rows[0].tenant_id;
  const adminId = (await s.db.query("SELECT id FROM users WHERE email = 'admin@hbg.com'")).rows[0].id;

  const newProject = async (code) => {
    const r = await api(admin, '/api/projects', { method: 'POST', body: JSON.stringify({ code, name_vi: `Dự án ${code}` }) });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data.id;
  };

  // ── Dự án chính: v2 + legacy cùng tồn tại ────────────────────────────────
  const pid = await newProject(`SS-V2-${Date.now()}`);
  const users = (await s.db.query("SELECT id, email FROM users WHERE email IN ('pm@hbg.com','site@hbg.com')")).rows;
  for (const user of users) await api(admin, `/api/projects/${pid}/members`, { method: 'POST', body: JSON.stringify({ user_id: user.id }) });
  const zone = (await s.db.query('INSERT INTO zones (project_id, code) VALUES ($1, $2) RETURNING id', [pid, 'Z-V2'])).rows[0];

  // BOQ + hoạt động + khối lượng VERIFIED.
  const boq = async (body) => {
    const r = await api(admin, `/api/projects/${pid}/construction/boq-items`, { method: 'POST', body: JSON.stringify(body) });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data.id;
  };
  const b1 = await boq({ code: 'SS-B1', description_vi: 'Bê tông', unit: 'm3', contract_qty: 100, unit_rate: 50 });
  const b2 = await boq({ code: 'SS-B2', description_vi: 'Thép', unit: 'kg', contract_qty: 20, unit_rate: 50 });
  const activity = async (body) => {
    const r = await api(admin, `/api/projects/${pid}/construction/activities`, { method: 'POST', body: JSON.stringify({ zone_id: zone.id, ...body }) });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  const a1 = await activity({ code: 'SS-A1', name_vi: 'Đổ bê tông', boq_item_id: b1, planned_start: '2026-11-01', planned_end: '2026-11-30', status: 'DONE' });
  const a2 = await activity({ code: 'SS-A2', name_vi: 'Buộc thép', boq_item_id: b2, planned_start: '2026-11-01', planned_end: '2026-12-20', status: 'IN_PROGRESS' });
  const a3 = await activity({ code: 'SS-A3', name_vi: 'Nghiệm thu móng', boq_item_id: b1, planned_start: '2026-10-01', planned_end: '2026-11-10', status: 'DONE' });
  const entry = async (body) => {
    const e = await api(site, `/api/projects/${pid}/construction/progress-entries`, { method: 'POST', body: JSON.stringify(body) });
    assert.equal(e.status, 201, JSON.stringify(e.data));
    await api(site, `/api/progress-entries/${e.data.id}/submit`, { method: 'POST' });
    const v = await api(pm, `/api/progress-entries/${e.data.id}/verify`, { method: 'POST' });
    assert.equal(v.status, 200, JSON.stringify(v.data));
  };
  await entry({ boq_item_id: b1, activity_id: a1.id, entry_date: '2026-11-20', qty: 40 });
  await entry({ boq_item_id: b1, activity_id: a3.id, entry_date: '2026-11-20', qty: 20 });

  // Submittals v2: 1 shop SUBMITTED, 1 shop APPROVED, 1 material SUBMITTED.
  const submittal = async (body) => {
    const r = await api(admin, `/api/projects/${pid}/submittals`, { method: 'POST', body: JSON.stringify(body) });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  };
  const submit = async (row) => {
    const r = await api(admin, `/api/submittals/${row.id}/revisions`, { method: 'POST', body: JSON.stringify({ note: 'Trình lần 1' }) });
    assert.equal(r.status, 201, JSON.stringify(r.data));
  };
  const s1 = await submittal({ type: 'SHOP_DRAWING', code: `SS-S1-${Date.now()}`, title_vi: 'Bản vẽ móng' });
  await submit(s1);
  const s2 = await submittal({ type: 'SHOP_DRAWING', code: `SS-S2-${Date.now()}`, title_vi: 'Bản vẽ kết cấu' });
  await submit(s2);
  const review = await api(admin, `/api/submittals/${s2.id}/reviews`, { method: 'POST', body: JSON.stringify({ level: 1, result: 'APPROVED' }) });
  assert.equal(review.status, 201, JSON.stringify(review.data));
  const s3 = await submittal({ type: 'MATERIAL', code: `SS-S3-${Date.now()}`, title_vi: 'Chứng chỉ thép' });
  await submit(s3);
  const shopPendingCode = s1.code;
  const shopApprovedCode = s2.code;
  const materialSubmittalCode = s3.code;

  // Mua hàng v2: PO 2 dòng, GRN nhận đủ dòng 1 + một phần dòng 2.
  const vendor = (await s.db.query(
    "INSERT INTO vendors (tenant_id, code, name, status) VALUES ($1, $2, 'NCC SS', 'ACTIVE') RETURNING id",
    [tenantId, `SS-V-${Date.now()}`],
  )).rows[0];
  const warehouse = await api(admin, `/api/projects/${pid}/procurement/warehouses`, { method: 'POST', body: JSON.stringify({ code: `SS-WH-${Date.now()}`, name_vi: 'Kho SS', type: 'SITE' }) });
  assert.equal(warehouse.status, 201, JSON.stringify(warehouse.data));
  const po = await api(admin, `/api/projects/${pid}/procurement/purchase-orders`, {
    method: 'POST',
    body: JSON.stringify({
      code: `SS-PO-${Date.now()}`, vendor_id: vendor.id, order_date: '2026-11-01', expected_date: '2026-11-30',
      lines: [
        { material_code: 'SS-M1', name_vi: 'Thép D10', unit: 'kg', qty: 100, unit_price: 10 },
        { material_code: 'SS-M2', name_vi: 'Xi măng', unit: 'bao', qty: 50, unit_price: 20 },
      ],
    }),
  });
  assert.equal(po.status, 201, JSON.stringify(po.data));
  await api(admin, `/api/purchase-orders/${po.data.id}/issue`, { method: 'POST' });
  const grn = await api(admin, `/api/purchase-orders/${po.data.id}/goods-receipts`, {
    method: 'POST',
    body: JSON.stringify({
      code: `SS-GRN-${Date.now()}`, warehouse_id: warehouse.data.id, received_date: '2026-11-20',
      lines: [
        { purchase_order_line_id: po.data.lines[0].id, qty_received: 100 },
        { purchase_order_line_id: po.data.lines[1].id, qty_received: 10 },
      ],
    }),
  });
  assert.equal(grn.status, 201, JSON.stringify(grn.data));
  await api(admin, `/api/goods-receipts/${grn.data.id}/post`, { method: 'POST' });
  const poCode = po.data.code;

  // NCR v2 đang mở.
  await api(site, `/api/projects/${pid}/quality/ncrs`, {
    method: 'POST', body: JSON.stringify({ code: `SS-NCR-${Date.now()}`, title_vi: 'Mối nối thép', severity: 'MAJOR', due_date: '2026-11-20' }),
  });

  // Legacy cùng dự án: nếu trộn nguồn, các số dưới đây sẽ tăng thêm.
  await s.db.query(
    `INSERT INTO shop_drawings (project_id, zone_id, drawing_code, status) VALUES ($1, $2, 'SS-LEGACY-SD', 'SUBMITTED')`,
    [pid, zone.id],
  );
  await s.db.query(
    `INSERT INTO materials (project_id, zone_id, material_code, expected_delivery_at) VALUES ($1, $2, 'SS-LEGACY-MAT', '2026-01-01')`,
    [pid, zone.id],
  );
  const legacyItem = (await s.db.query(
    `INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, ordinal, name_vi, progress_pct, status, plan_start_date, plan_end_date)
     VALUES ($1, $2, 'seed', 1, 'Hạng mục legacy', 0.5, 'IN_PROGRESS', '2026-11-01', '2026-11-15') RETURNING id`,
    [pid, zone.id],
  )).rows[0];

  // ── 1. Metrics: đọc v2, không đếm legacy ────────────────────────────────
  const metricsRes = await api(admin, `/api/projects/${pid}/metrics?section=full`);
  const bundle = metricsRes.data;
  const src = bundle?.sources || {};
  check('metrics: nguồn shop/material/schedule = v2',
    src.shop === 'submittals_v2' && src.material === 'procurement_v2' && src.progress === 'progress_v2', JSON.stringify(src));
  check('metrics: shop_approval_backlog đếm submittal v2 đang chờ (không phải 0)',
    metric(bundle, 'shop_approval_backlog') === 1, `got ${metric(bundle, 'shop_approval_backlog')}`);
  check('metrics: schedule_total_count đếm activities v2 (không phải 0)',
    metric(bundle, 'schedule_total_count') === 3, `got ${metric(bundle, 'schedule_total_count')}`);
  check('metrics: schedule_completed_count đếm activity DONE',
    metric(bundle, 'schedule_completed_count') === 2, `got ${metric(bundle, 'schedule_completed_count')}`);
  check('metrics: materials_arrived đếm PO line nhận đủ',
    metric(bundle, 'materials_arrived') === 1, `got ${metric(bundle, 'materials_arrived')}`);
  check('metrics: materials_overdue đếm PO line quá hạn (không cộng legacy)',
    metric(bundle, 'materials_overdue') === 1, `got ${metric(bundle, 'materials_overdue')}`);
  check('metrics: dashboard shop total = submittal v2 không VOID',
    bundle?.dashboard?.shop?.total === 2, `got ${bundle?.dashboard?.shop?.total}`);
  check('metrics: data_quality v2 được công bố',
    Array.isArray(bundle?.data_quality?.v2_issues), `got ${JSON.stringify(bundle?.data_quality?.v2_issues)}`);

  // ── 2. Báo cáo dự án: 4 sheet chi tiết có dữ liệu v2 ────────────────────
  const XLSX = (await import('xlsx')).default;
  const xlsxRes = await fetch(`${base}/api/export/project-report.xlsx?project_id=${pid}`, { headers: { Authorization: `Bearer ${admin}` } });
  const wb = XLSX.read(Buffer.from(await xlsxRes.arrayBuffer()), { type: 'buffer' });
  const rowsOf = (name) => XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1 }).slice(2); // 2 dòng tiêu đề VI/EN
  check('report: sheet Shopdrawing có dòng v2', rowsOf('Shopdrawing').length === 2, `rows=${rowsOf('Shopdrawing').length}`);
  check('report: sheet Vat_tu có dòng PO v2', rowsOf('Vat_tu').length === 2, `rows=${rowsOf('Vat_tu').length}`);
  check('report: sheet Trinh_duyet_MSB có dòng submittal v2', rowsOf('Trinh_duyet_MSB').length === 1, `rows=${rowsOf('Trinh_duyet_MSB').length}`);
  check('report: sheet Thi_cong có dòng activity v2', rowsOf('Thi_cong').length === 3, `rows=${rowsOf('Thi_cong').length}`);
  const htmlRes = await fetch(`${base}/api/export/project-report.html?project_id=${pid}&lang=vi`, { headers: { Authorization: `Bearer ${admin}` } });
  const html = await htmlRes.text();
  check('report HTML: có mã submittal v2', html.includes(shopPendingCode) && html.includes(shopApprovedCode), shopPendingCode);
  check('report HTML: có activity v2', html.includes('Đổ bê tông') && html.includes('Buộc thép'));
  check('report HTML: có vật tư PO v2', html.includes('Thép D10') && html.includes('Xi măng'));
  check('report HTML: không in 5000% từ progress_pct thang 100',
    !/5\.000%|5000%/.test(html), 'không có 5000%');
  check('report HTML: MSB v2 có mặt', html.includes(materialSubmittalCode), materialSubmittalCode);

  // ── 3. OTD: tính trên activities v2 ─────────────────────────────────────
  const otd = await api(admin, `/api/projects/${pid}/otd?from=2026-01-01&to=2026-12-31`);
  check('OTD: nguồn progress_v2', otd.data?.source === 'progress_v2', String(otd.data?.source));
  check('OTD: total = 3 activity có planned_end', otd.data?.total === 3, `got ${otd.data?.total}`);
  check('OTD: on_time = 2, late = 1', otd.data?.on_time === 2 && otd.data?.late === 1, `on=${otd.data?.on_time} late=${otd.data?.late}`);
  check('OTD: otd_pct không null', Math.abs(Number(otd.data?.otd_pct) - 66.7) < 0.1, `got ${otd.data?.otd_pct}`);
  check('OTD: by_zone theo zone v2', (otd.data?.by_zone || []).some((z) => z.zone_code === 'Z-V2' && z.total === 3), JSON.stringify(otd.data?.by_zone));

  // ── 4. Pillar-sim: gate L1/L2 đọc submittals v2 ────────────────────────
  const sim = await api(admin, `/api/projects/${pid}/pillar-scenarios/simulate`, {
    method: 'POST', body: JSON.stringify({ type: 'CTL-01', params: { extend_days: 14 } }),
  });
  check('pillar-sim: simulate 201', sim.status === 201, `status=${sim.status} ${JSON.stringify(sim.data).slice(0, 150)}`);
  const simBase = sim.data?.result?.baseline || {};
  check('pillar-sim: unready_drawings đếm submittal v2 đang chờ',
    Number(simBase.unready_drawings) === 1, `got ${simBase.unready_drawings}`);
  check('pillar-sim: pending_materials đếm submittal v2 MATERIAL đang chờ',
    Number(simBase.pending_materials) === 1, `got ${simBase.pending_materials}`);
  check('pillar-sim: công bố nguồn shop/material',
    simBase.sources?.shop === 'submittals_v2' && simBase.sources?.material === 'submittals_v2', JSON.stringify(simBase.sources));

  // ── 5. AI retrieval: corpus có nguồn v2 ────────────────────────────────
  const savedEnv = {};
  for (const [k, v] of Object.entries(s.env)) { savedEnv[k] = process.env[k]; process.env[k] = v; }
  try {
    const { collectCorpus } = await import('../../backend/src/lib/ai/retrieval.js');
    const corpus = await collectCorpus(tenantId);
    const texts = (type) => corpus.filter((r) => r.resource_type === type).map((r) => r.text).join('\n');
    check('retrieval: corpus có submittal v2', texts('submittal').includes(shopPendingCode), `types=${[...new Set(corpus.map((r) => r.resource_type))].join(',')}`);
    check('retrieval: corpus có material submittal v2', texts('material_submittal_v2').includes(materialSubmittalCode));
    check('retrieval: corpus có activity v2', texts('activity').includes('SS-A1'));
    check('retrieval: corpus có purchase order v2', texts('purchase_order').includes(poCode));
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }

  // ── 6. Ca biên: chỉ legacy → fallback vẫn chạy ─────────────────────────
  const lpid = await newProject(`SS-LEG-${Date.now()}`);
  const lzone = (await s.db.query('INSERT INTO zones (project_id, code) VALUES ($1, $2) RETURNING id', [lpid, 'Z-LEG'])).rows[0];
  await s.db.query(`INSERT INTO shop_drawings (project_id, zone_id, drawing_code, status) VALUES ($1, $2, 'SS-L-SD', 'SUBMITTED')`, [lpid, lzone.id]);
  const legacyHealth = await api(admin, `/api/projects/${lpid}/health`);
  check('legacy-only: nguồn shop = legacy, đếm được shop drawing',
    legacyHealth.data?.sources?.shop === 'legacy' && legacyHealth.data?.metrics?.shop_total === 1,
    `source=${legacyHealth.data?.sources?.shop} total=${legacyHealth.data?.metrics?.shop_total}`);

  // ── 7. Ca biên: chỉ một submittal VOID → KHÔNG coi là đã có v2 ─────────
  const voidPid = await newProject(`SS-VOID-${Date.now()}`);
  const vzone = (await s.db.query('INSERT INTO zones (project_id, code) VALUES ($1, $2) RETURNING id', [voidPid, 'Z-VOID'])).rows[0];
  await s.db.query(`INSERT INTO shop_drawings (project_id, zone_id, drawing_code, status, approval_date) VALUES ($1, $2, 'SS-V-SD', 'APPROVED', CURRENT_DATE)`, [voidPid, vzone.id]);
  await s.db.query(
    `INSERT INTO submittals (tenant_id, project_id, type, code, status, created_by) VALUES ($1, $2, 'SHOP_DRAWING', $3, 'VOID', $4)`,
    [tenantId, voidPid, `SS-VOID-${Date.now()}`, adminId],
  );
  const voidHealth = await api(admin, `/api/projects/${voidPid}/health`);
  check('VOID-only: VOID không làm mất nguồn legacy',
    voidHealth.data?.sources?.shop === 'legacy' && voidHealth.data?.metrics?.shop_total === 1,
    `source=${voidHealth.data?.sources?.shop} total=${voidHealth.data?.metrics?.shop_total}`);
  const voidGates = await api(admin, `/api/projects/${voidPid}/pillar-gates`);
  const g1 = (voidGates.data?.gates || []).find((g) => g.id === 'G1');
  check('VOID-only: gate G1 dùng shop drawing legacy (OPEN, không WAITING vì 0)',
    g1?.state === 'OPEN', `state=${g1?.state} value=${g1?.metric_value}`);

  // ── 8. TVGS escalation cron: v2 trước, legacy sau, đúng tenant, idempotent ──
  // Gọi thẳng `runTvgsEscalation()` (không HTTP): route HTTP có requireAuth nên
  // GUC tenant được set và lỗi rò tenant không tái hiện được (xem
  // cron-tenant-scope.mjs). Cron thật chạy ngoài ngữ cảnh tenant.
  const savedCronEnv = {};
  for (const [k, v] of Object.entries(s.env)) { savedCronEnv[k] = process.env[k]; process.env[k] = v; }
  try {
    const { runTvgsEscalation } = await import('../../backend/src/routes/jobs.js');
    // Dự án chính đã có submittal v2 ⇒ nguồn v2. Đẩy ngày trình quá hạn.
    await s.db.query("UPDATE submittals SET submitted_at = now() - interval '10 days' WHERE id = $1", [s1.id]);
    // Cùng dự án v2: một material_submittal legacy quá hạn KHÔNG được escalate.
    const legacyInV2 = (await s.db.query(
      `INSERT INTO material_submittals (project_id, status, submittal_code, supervisor_deadline, submitted_date)
       VALUES ($1, 'SUBMITTED', $2, CURRENT_DATE - 9, CURRENT_DATE - 9) RETURNING id`,
      [pid, `SS-LEG-IN-V2-${Date.now()}`],
    )).rows[0];
    // Dự án chỉ legacy: vẫn chạy như cũ.
    const legacyProject = (await s.db.query(
      'INSERT INTO projects (tenant_id, code, name_vi) VALUES ($1, $2, $3) RETURNING id',
      [tenantId, `SS-LEGACY-${Date.now()}`, 'Dự án legacy'],
    )).rows[0];
    const legacySub = (await s.db.query(
      `INSERT INTO material_submittals (project_id, status, submittal_code, supervisor_deadline, submitted_date)
       VALUES ($1, 'SUBMITTED', $2, CURRENT_DATE - 9, CURRENT_DATE - 9) RETURNING id`,
      [legacyProject.id, `SS-LEGACY-${Date.now()}`],
    )).rows[0];
    // Tenant thứ hai: cùng loại submittal v2 quá hạn.
    const t2 = await seedSecondTenant(s.db);
    const t2Sub = (await s.db.query(
      `INSERT INTO submittals (tenant_id, project_id, type, code, status, submitted_at, created_by)
       VALUES ($1, $2, 'SHOP_DRAWING', $3, 'SUBMITTED', now() - interval '10 days', $4) RETURNING id`,
      [t2.tenantId, t2.projectId, `SS-T2-${Date.now()}`, t2.adminId],
    )).rows[0];

    const notificationsFor = async (resourceType, resourceId) => (await s.db.query(
      `SELECT n.id, n.tenant_id, u.tenant_id AS user_tenant
         FROM notifications n JOIN users u ON u.id = n.user_id
        WHERE n.resource_type = $1 AND n.resource_id = $2`,
      [resourceType, resourceId],
    )).rows;

    // Chạy theo tenant 1: tenant 2 chưa được đụng.
    await runTvgsEscalation(tenantId);
    const scopedV2 = await notificationsFor('submittal', s1.id);
    check('cron v2: submittal quá hạn của dự án v2 được escalate', scopedV2.length >= 1, `${scopedV2.length} thông báo`);
    check('cron v2: mọi thông báo cùng tenant với người nhận (không rò)',
      scopedV2.length > 0 && scopedV2.every((n) => Number(n.tenant_id) === Number(n.user_tenant)),
      JSON.stringify(scopedV2.map((n) => [n.tenant_id, n.user_tenant])));
    const t2Before = await notificationsFor('submittal', t2Sub.id);
    check('cron: chạy theo tenant không đụng dự án tenant khác', t2Before.length === 0, `${t2Before.length} thông báo`);
    const legacyInV2Notif = await notificationsFor('material_submittal', legacyInV2.id);
    check('cron: dự án đã có v2 không escalate material_submittals legacy (không cộng gộp)',
      legacyInV2Notif.length === 0, `${legacyInV2Notif.length} thông báo`);
    const legacyNotif = await notificationsFor('material_submittal', legacySub.id);
    check('cron legacy: dự án chỉ legacy vẫn chạy như cũ',
      legacyNotif.length >= 1 && legacyNotif.every((n) => Number(n.tenant_id) === Number(n.user_tenant)),
      `${legacyNotif.length} thông báo`);
    const marked = (await s.db.query('SELECT escalated_at FROM submittals WHERE id = $1', [s1.id])).rows[0].escalated_at;
    check('cron v2: escalated_at được ghi trên submittals (không phải bảng legacy)', Boolean(marked));

    const totalBefore = Number((await s.db.query('SELECT count(*)::int AS c FROM notifications')).rows[0].c);
    await runTvgsEscalation(tenantId);
    const totalAfter = Number((await s.db.query('SELECT count(*)::int AS c FROM notifications')).rows[0].c);
    check('cron: chạy lại trong ngày không nhân đôi (idempotent qua escalated_at)',
      totalAfter === totalBefore, `${totalBefore} → ${totalAfter}`);

    // Đường cron thật chạy toàn hệ thống: tenant 2 mới được escalate.
    await runTvgsEscalation();
    const t2After = await notificationsFor('submittal', t2Sub.id);
    check('cron toàn hệ thống: tenant 2 được escalate, không rò chéo',
      t2After.length >= 1
        && t2After.every((n) => Number(n.tenant_id) === Number(n.user_tenant) && Number(n.tenant_id) === Number(t2.tenantId)),
      `${t2After.length} thông báo`);
  } finally {
    for (const [k, v] of Object.entries(savedCronEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }

  // ── 9. ControlCenter: một nguồn cho mỗi miền (không trộn v2 với legacy) ──
  // Không có bài trình duyệt nào mở ControlCenter (nó nằm trong <details> của
  // /hq), nên đo hàm thuần mà màn hình dùng thay vì đọc chữ trong file.
  const { shopNumbers, materialNumbers, progressNumbers } = await import('../../frontend/src/hq/controlNumbers.js');
  const v2Health = {
    sources: { shop: 'submittals_v2', material: 'procurement_v2', schedule: 'progress_v2' },
    metrics: {
      shop_total: 4, shop_approved: 1, shop_pending: 1, shop_approved_pct: 25,
      material_total: 3, material_arrived: 1, material_arrived_pct: 33.3, material_lines_overdue: 2,
      activities_total: 5, activities_done: 2, overdue_items: 1, earned_progress_pct: 40,
    },
  };
  // Dòng legacy cố ý khác hẳn số v2: nếu trộn, các khẳng định dưới sẽ đỏ.
  const legacyRows = {
    shop: [
      { status: 'APPROVED', planned_submit_date: '2020-01-01' },
      { status: 'SUBMITTED', planned_submit_date: '2020-01-01' },
      { status: 'REJECTED' },
    ],
    materials: [{ status: 'ORDERED', need_date: '2020-01-01' }, { status: 'DRAFT' }],
    schedule: [
      { progress_pct: 0.5, plan_end_date: '2020-01-01', zone_code: 'A' },
      { progress_pct: 1, zone_code: 'A' },
      { progress_pct: 0.2, zone_code: 'B' },
    ],
  };
  const shopV2 = shopNumbers({ health: v2Health, rows: legacyRows.shop });
  check('ControlCenter shop: số v2 lấy từ server, không đếm legacy',
    shopV2.source === 'v2' && shopV2.total === 4 && shopV2.approved === 1 && shopV2.review === 1 && shopV2.waiting === 2,
    JSON.stringify(shopV2));
  check('ControlCenter shop: chỉ số v2 chưa công bố là null, không lấp bằng legacy',
    shopV2.revision === null && shopV2.overdue === null, JSON.stringify(shopV2));
  const matV2 = materialNumbers({ health: v2Health, rows: legacyRows.materials });
  check('ControlCenter material: số v2 lấy từ server, không đếm legacy',
    matV2.source === 'v2' && matV2.total === 3 && matV2.arrived === 1 && matV2.overdue === 2 && matV2.waiting === 2,
    JSON.stringify(matV2));
  check('ControlCenter material: trạng thái yêu cầu chưa công bố là null',
    matV2.inTransit === null && matV2.atRisk === null && matV2.categories.length === 0, JSON.stringify(matV2));
  const progV2 = progressNumbers({ health: v2Health, rows: legacyRows.schedule });
  check('ControlCenter progress: số v2 lấy từ server, không đếm legacy',
    progV2.source === 'v2' && progV2.total === 5 && progV2.done === 2 && progV2.overdue === 1 && progV2.zoneProgress.length === 0,
    JSON.stringify(progV2));

  const legacyOnlyHealth = {
    sources: { shop: 'legacy', material: 'legacy', schedule: 'legacy' },
    metrics: { shop_total: null, material_total: null, activities_total: null },
  };
  const shopLegacy = shopNumbers({ health: legacyOnlyHealth, rows: legacyRows.shop });
  const matLegacy = materialNumbers({ health: legacyOnlyHealth, rows: legacyRows.materials });
  const progLegacy = progressNumbers({ health: legacyOnlyHealth, rows: legacyRows.schedule });
  check('ControlCenter legacy: dự án chưa có v2 vẫn đếm dòng legacy như cũ',
    shopLegacy.source === 'legacy' && shopLegacy.total === 3 && shopLegacy.approved === 1
      && shopLegacy.review === 1 && shopLegacy.revision === 1
      && matLegacy.total === 2 && matLegacy.overdue === 1
      && progLegacy.total === 3 && progLegacy.done === 1,
    JSON.stringify({ shop: shopLegacy, mat: matLegacy, prog: progLegacy }));

  const vi = (await import('../../frontend/src/i18n/vi.js')).default;
  const en = (await import('../../frontend/src/i18n/en.js')).default;
  const sourceKeys = ['cc.source_v2', 'cc.source_legacy', 'cc.source_none', 'cc.source_hint'];
  check('ControlCenter: nhãn nguồn có đủ ở cả vi và en', sourceKeys.every((k) => vi[k] && en[k]));
  const { readFileSync } = await import('node:fs');
  const ccText = readFileSync(new URL('../../frontend/src/hq/ControlCenter.jsx', import.meta.url), 'utf8');
  check('ControlCenter: dùng controlNumbers + hiện badge nguồn',
    ccText.includes("from './controlNumbers.js'") && ccText.includes('data-testid="control-source"'));
} finally {
  await s.close();
}

const failed = checks.filter((c) => !c.ok);
console.log(`\n=== Một nguồn sự thật v2: ${checks.length - failed.length}/${checks.length} PASS ===\n`);
if (failed.length) {
  console.log('FAILED:', failed.map((f) => `${f.name} (${f.detail})`));
  process.exit(1);
}
