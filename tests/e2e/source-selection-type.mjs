// Chọn nguồn legacy/v2 theo LOẠI dòng ĐẠI DIỆN, không theo "miền có ít nhất
// một dòng": một RFI, một MSB, một submittal DRAFT hay một PO CANCELLED không
// được che dữ liệu legacy thật. Bài cũng đo "Cần xử lý" (MSB + đếm đơn PO +
// payment REJECTED) và citation mang resource_type của bảng v2.
//
// Dựng dữ liệu thật trên scratch DB; dự án đặt mã SST-* để lib-cleanup dọn được
// nếu tiến trình chết trước khi scratch kịp drop database.
import assert from 'node:assert/strict';
import { scratch } from './support/scratch.mjs';
import { seedTestAccounts } from '../tools/fixture-data.mjs';
import { cleanupProjectsOnExit } from './lib-cleanup.mjs';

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

const s = await scratch({ prefix: 'source_selection_type', port: await freePort() });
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

// Module backend gọi trực tiếp cần env của scratch; server con đã có env riêng.
const savedEnv = {};
const applyScratchEnv = () => {
  for (const [k, v] of Object.entries(s.env)) { savedEnv[k] = process.env[k]; process.env[k] = v; }
};
const restoreEnv = () => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
};

// Guard chỉ có tác dụng khi tiến trình chết trước `s.close()` (scratch drop cả
// database). Bình thường ta tự gỡ listener trong finally để nó không chạy trên
// database đã bị drop.
const exitBefore = process.listeners('exit');
cleanupProjectsOnExit(['SST-%'], { db: s.env.DATABASE_URL, label: 'source-selection-type' });
const cleanupListeners = process.listeners('exit').filter((listener) => !exitBefore.includes(listener));

try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  applyScratchEnv();
  await seedTestAccounts(s.db);
  const admin = await login('admin@hbg.com');
  const tenantId = Number((await s.db.query("SELECT tenant_id FROM users WHERE email = 'admin@hbg.com'")).rows[0].tenant_id);
  const adminId = Number((await s.db.query("SELECT id FROM users WHERE email = 'admin@hbg.com'")).rows[0].id);
  const sot = await import('../../backend/src/lib/source-of-truth.js');
  // Adapter tí hon đủ cho source-of-truth (prepare → getAsync/allAsync, '?' → $N)
  // trên pool owner của scratch, như metrics/service.js làm với transaction.
  const dbAdapter = {
    prepare(sql) {
      let n = 0;
      const text = sql.replace(/\?/g, () => `$${++n}`);
      return {
        getAsync: (...args) => s.db.query(text, args).then((r) => r.rows[0]),
        allAsync: (...args) => s.db.query(text, args).then((r) => r.rows),
        runAsync: (...args) => s.db.query(text, args).then((r) => ({ changes: r.rowCount })),
      };
    },
  };

  let projectSeq = 0;
  const newProject = async (label) => {
    const r = await api(admin, '/api/projects', {
      method: 'POST',
      body: JSON.stringify({ code: `SST-${label}-${Date.now()}-${projectSeq += 1}`, name_vi: `Dự án ${label}` }),
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return Number(r.data.id);
  };
  const zoneOf = async (pid, code) => Number((await s.db.query(
    'INSERT INTO zones (project_id, code) VALUES ($1, $2) RETURNING id', [pid, code],
  )).rows[0].id);
  const addSubmittal = async (pid, type, status, code) => Number((await s.db.query(
    `INSERT INTO submittals (tenant_id, project_id, type, code, status, submitted_at, created_by)
     VALUES ($1, $2, $3, $4, $5, now(), $6) RETURNING id`,
    [tenantId, pid, type, code, status, adminId],
  )).rows[0].id);
  const addShopLegacy = async (pid, zoneId, code, status = 'SUBMITTED') => Number((await s.db.query(
    `INSERT INTO shop_drawings (project_id, zone_id, drawing_code, status)
     VALUES ($1, $2, $3, $4) RETURNING id`,
    [pid, zoneId, code, status],
  )).rows[0].id);
  const addVendor = async () => Number((await s.db.query(
    "INSERT INTO vendors (tenant_id, code, name, status) VALUES ($1, $2, 'NCC SST', 'ACTIVE') RETURNING id",
    [tenantId, `SST-V-${Date.now()}-${projectSeq += 1}`],
  )).rows[0].id);
  const addPo = async (pid, vendorId, code, status, lineCount = 1) => {
    const poId = Number((await s.db.query(
      `INSERT INTO purchase_orders (tenant_id, project_id, vendor_id, code, order_date, expected_date, status, created_by)
       VALUES ($1, $2, $3, $4, CURRENT_DATE - 30, CURRENT_DATE - 10, $5, $6) RETURNING id`,
      [tenantId, pid, vendorId, code, status, adminId],
    )).rows[0].id);
    const lineIds = [];
    for (let i = 0; i < lineCount; i += 1) {
      lineIds.push(Number((await s.db.query(
        `INSERT INTO purchase_order_lines (tenant_id, purchase_order_id, material_code, name_vi, qty)
         VALUES ($1, $2, $3, 'Vật tư quá hạn', 10) RETURNING id`,
        [tenantId, poId, `${code}-M${i}`],
      )).rows[0].id));
    }
    return { poId, lineIds };
  };
  const resolvedOf = async (pid, domain) => {
    const sources = (await api(admin, `/api/projects/${pid}/health`)).data?.sources || {};
    // health đi qua pillar-gates (khoá trực tiếp), control-summary đi qua
    // control-v2 (khoá dưới `resolved`) — đọc cả hai hình dạng.
    return sources?.resolved?.[domain] ?? sources?.[domain];
  };
  const attentionOf = async (pid) => {
    const r = await api(admin, `/api/jobs/attention?project_id=${pid}`);
    const groups = Array.isArray(r.data?.groups) ? r.data.groups : [];
    return { status: r.status, groups, byKey: Object.fromEntries(groups.map((g) => [g.key, g])) };
  };

  // ── (a) 1 RFI v2 + 1 shop drawing legacy ──────────────────────────────────
  const pidA = await newProject('A');
  const zoneA = await zoneOf(pidA, 'ZA');
  await addSubmittal(pidA, 'RFI', 'SUBMITTED', 'SST-A-RFI');
  await addShopLegacy(pidA, zoneA, 'SST-A-LEGACY');
  const shopA = await resolvedOf(pidA, 'shop_submittals');
  check('(a) RFI v2 không chuyển miền shop sang v2', shopA?.source === 'legacy', JSON.stringify(shopA));
  check('(a) hidden_v2 đếm dòng v2 không đại diện, hidden_legacy=0',
    shopA?.source === 'legacy' && Number(shopA?.legacy_count) >= 1 && Number(shopA?.hidden_v2) >= 1 && Number(shopA?.hidden_legacy) === 0,
    `source=${shopA?.source} legacy=${shopA?.legacy_count} hidden_v2=${shopA?.hidden_v2} hidden_legacy=${shopA?.hidden_legacy}`);
  const rowsA = await sot.readShopSubmittals(pidA, dbAdapter);
  check('(a) reader đọc shop drawing legacy, không đọc RFI',
    rowsA.length === 1 && rowsA[0].code === 'SST-A-LEGACY',
    JSON.stringify(rowsA.map((r) => r.code)));

  // ── (b) 1 submittal DRAFT v2 + 1 legacy thật ──────────────────────────────
  const pidB = await newProject('B');
  const zoneB = await zoneOf(pidB, 'ZB');
  await addSubmittal(pidB, 'SHOP_DRAWING', 'DRAFT', 'SST-B-DRAFT');
  await addShopLegacy(pidB, zoneB, 'SST-B-LEGACY');
  const shopB = await resolvedOf(pidB, 'shop_submittals');
  check('(b) submittal DRAFT không ẩn legacy thật', shopB?.source === 'legacy', JSON.stringify(shopB));
  check('(b) hidden_v2 giữ dòng DRAFT được công bố, hidden_legacy=0',
    shopB?.source === 'legacy' && Number(shopB?.legacy_count) >= 1 && Number(shopB?.hidden_v2) >= 1 && Number(shopB?.hidden_legacy) === 0,
    `source=${shopB?.source} legacy=${shopB?.legacy_count} hidden_v2=${shopB?.hidden_v2} hidden_legacy=${shopB?.hidden_legacy}`);
  const rowsB = await sot.readShopSubmittals(pidB, dbAdapter);
  check('(b) reader đọc legacy thay vì bản nháp',
    rowsB.length === 1 && rowsB[0].code === 'SST-B-LEGACY',
    JSON.stringify(rowsB.map((r) => r.code)));

  // ── (c) MSB quá hạn phải vào "Cần xử lý" + digest ─────────────────────────
  const pidC = await newProject('C');
  await s.db.query(
    `INSERT INTO material_submittals (project_id, status, submittal_code, supervisor_deadline, submitted_date)
     VALUES ($1, 'SUBMITTED', 'SST-C-MSB', CURRENT_DATE - 10, CURRENT_DATE - 10)`,
    [pidC],
  );
  const attC = await attentionOf(pidC);
  const shopC = attC.byKey.shop;
  check('(c) MSB quá hạn vào nhóm shop của Cần xử lý',
    Number(shopC?.count) >= 1 && (shopC?.items || []).some((i) => i.code === 'SST-C-MSB'),
    JSON.stringify({ count: shopC?.count, codes: (shopC?.items || []).map((i) => i.code) }));
  check('(c) giữ đủ 4 khoá nhóm cũ (+deadline)',
    attC.groups.map((g) => g.key).join(',') === 'schedule,shop,material,payment,deadline',
    attC.groups.map((g) => g.key).join(','));
  const digestDate = '2097-12-31';
  await s.db.query('DELETE FROM attention_digest_runs WHERE digest_date = $1', [digestDate]);
  const digest = await api(admin, '/api/jobs/overdue-digest', { method: 'POST', body: JSON.stringify({ date: digestDate }) });
  const digestRuns = (await s.db.query(
    'SELECT item_count FROM attention_digest_runs WHERE digest_date = $1', [digestDate],
  )).rows;
  check('(c) digest ghi nhận việc MSB (không bỏ sót)',
    digest.status === 200 && digestRuns.length >= 1 && Number(digestRuns[0].item_count) >= 1,
    `status=${digest.status} runs=${JSON.stringify(digestRuns)} deliveries=${(digest.data?.deliveries || []).length}`);

  // ── (d) 1 PO 2 dòng quá hạn = 1 đơn ───────────────────────────────────────
  const pidD = await newProject('D');
  const poD = await addPo(pidD, await addVendor(), 'SST-D-PO', 'ISSUED', 2);
  const attD = await attentionOf(pidD);
  const matD = attD.byKey.material;
  check('(d) một PO hai dòng quá hạn đếm là 1 đơn', Number(matD?.count) === 1, `count=${matD?.count}`);
  check('(d) danh sách trả một dòng cho đơn đó',
    (matD?.items || []).length === 1 && String(matD?.items?.[0]?.href || '').includes(`po=${poD.poId}`),
    JSON.stringify((matD?.items || []).map((i) => [i.id, i.href])));

  // ── (e) PO CANCELLED (và DRAFT) không tính là nguồn v2 ────────────────────
  const pidE = await newProject('E');
  const zoneE = await zoneOf(pidE, 'ZE');
  const vendorE = await addVendor();
  await addPo(pidE, vendorE, 'SST-E-PO-CANCELLED', 'CANCELLED', 2);
  await addPo(pidE, vendorE, 'SST-E-PO-DRAFT', 'DRAFT', 1);
  await s.db.query(
    'INSERT INTO materials (project_id, zone_id, material_code) VALUES ($1, $2, $3)',
    [pidE, zoneE, 'SST-E-LEGACY'],
  );
  const procE = await resolvedOf(pidE, 'procurement');
  check('(e) PO CANCELLED/DRAFT không chuyển miền mua hàng sang v2', procE?.source === 'legacy', JSON.stringify(procE));
  const attE = await attentionOf(pidE);
  check('(e) PO CANCELLED không vào Cần xử lý', Number(attE.byKey.material?.count) === 0, `count=${attE.byKey.material?.count}`);

  // ── (f) payment REJECTED không vào nhóm payment ──────────────────────────
  const pidF = await newProject('F');
  const contractF = Number((await s.db.query(
    "INSERT INTO contracts (project_id, contract_no) VALUES ($1, 'SST-F-C') RETURNING id", [pidF],
  )).rows[0].id);
  const invoiceF = Number((await s.db.query(
    "INSERT INTO invoices (contract_id, invoice_no) VALUES ($1, 'SST-F-I') RETURNING id", [contractF],
  )).rows[0].id);
  await s.db.query(
    `INSERT INTO payment_requests (invoice_id, request_no, amount, status, due_date)
     VALUES ($1, 'SST-F-REJECTED', 100, 'REJECTED', CURRENT_DATE - 5),
            ($1, 'SST-F-APPROVED', 200, 'APPROVED', CURRENT_DATE - 5)`,
    [invoiceF],
  );
  const attF = await attentionOf(pidF);
  check('(f) payment REJECTED bị loại, APPROVED quá hạn vẫn đếm',
    Number(attF.byKey.payment?.count) === 1
      && (attF.byKey.payment?.items || []).every((i) => i.code === 'SST-F-APPROVED'),
    JSON.stringify({ count: attF.byKey.payment?.count, codes: (attF.byKey.payment?.items || []).map((i) => i.code) }));

  // ── (M9) citation mang resource_type của bảng v2 + revision tra đúng ─────
  const pidG = await newProject('G');
  const zoneG = await zoneOf(pidG, 'ZG');
  const activityG = Number((await s.db.query(
    `INSERT INTO activities (tenant_id, project_id, zone_id, code, name_vi, planned_start, planned_end, status, created_by)
     VALUES ($1, $2, $3, 'SST-G-ACT', 'Hạng mục G', CURRENT_DATE - 5, CURRENT_DATE + 5, 'IN_PROGRESS', $4) RETURNING id`,
    [tenantId, pidG, zoneG, adminId],
  )).rows[0].id);
  const submittalG = await addSubmittal(pidG, 'SHOP_DRAWING', 'SUBMITTED', 'SST-G-SUB');
  const poG = await addPo(pidG, await addVendor(), 'SST-G-PO', 'ISSUED', 1);
  const metricsG = await api(admin, `/api/projects/${pidG}/metrics?section=full`);
  const refsOf = (key) => metricsG.data?.project?.metrics?.find((m) => m.key === key)?.source_records || [];
  check('(M9) citation activity dùng resource_type v2',
    refsOf('schedule_total_count').some((r) => r.resource_type === 'activity' && Number(r.resource_id) === activityG),
    JSON.stringify(refsOf('schedule_total_count').map((r) => `${r.resource_type}:${r.resource_id}`)));
  check('(M9) citation submittal dùng resource_type v2',
    refsOf('shop_approval_backlog').some((r) => r.resource_type === 'submittal' && Number(r.resource_id) === submittalG),
    JSON.stringify(refsOf('shop_approval_backlog').map((r) => `${r.resource_type}:${r.resource_id}`)));
  check('(M9) citation dòng PO dùng resource_type v2',
    refsOf('materials_arrived').some((r) => r.resource_type === 'purchase_order_line' && Number(r.resource_id) === poG.lineIds[0]),
    JSON.stringify(refsOf('materials_arrived').map((r) => `${r.resource_type}:${r.resource_id}`)));

  const { answerRevisions } = await import('../../backend/src/lib/project-events.js');
  const revisions = answerRevisions({
    citations: [
      { resource_type: 'submittal', resource_id: 42 },
      { resource_type: 'activity', resource_id: 7 },
      { resource_type: 'shop_drawing', resource_id: 3 },
    ],
  }, {
    source_revisions: [
      { source_table: 'submittals', source_key: '42', revision: 9 },
      { source_table: 'activities', source_key: '7', revision: 3 },
      { source_table: 'shop_drawings', source_key: '3', revision: 5 },
    ],
  });
  check('(M9) revision submittal v2 tra đúng bảng submittals', revisions[0]?.revision === 9, JSON.stringify(revisions[0]));
  check('(M9) revision activity v2 tra đúng bảng activities', revisions[1]?.revision === 3, JSON.stringify(revisions[1]));
  check('(M9) revision legacy vẫn tra đúng bảng cũ', revisions[2]?.revision === 5, JSON.stringify(revisions[2]));

  const { workflowEvidence } = await import('../../backend/src/lib/ai/workflow-evidence.js');
  const workflow = workflowEvidence({
    projectId: 1,
    schedule: [{ id: 7, name_vi: 'A', progress_pct: 0.5, plan_end_date: '2020-01-01', verified_qty: 0 }],
    issues: [], materials: [], requests: [],
    shops: [{ id: 42, drawing_code: 'SD', name_vi: '', status: 'SUBMITTED' }],
    submittals: [{ id: 5, submittal_code: 'MSB', status: 'SUBMITTED', schedule_item_id: null }],
    asOf: '2099-01-01',
  });
  const workflowTypes = workflow.map((r) => `${r.resource_type}:${r.resource_id}`);
  check('(M9) workflow-evidence sinh citation v2',
    workflowTypes.includes('activity:7')
      && workflowTypes.includes('submittal:42')
      && workflowTypes.includes('material_submittal_v2:5'),
    JSON.stringify(workflowTypes));
  const workflowLegacy = workflowEvidence({
    projectId: 1,
    schedule: [{ id: 8, project_id: 1, name_vi: 'L', progress_pct: 0.5, plan_end_date: '2020-01-01' }],
    issues: [], materials: [], requests: [],
    shops: [{ id: 43, project_id: 1, drawing_code: 'SD-L', name_vi: '', status: 'SUBMITTED' }],
    submittals: [{ id: 6, project_id: 1, submittal_code: 'MSB-L', status: 'SUBMITTED' }],
    asOf: '2099-01-01',
  });
  const legacyTypes = workflowLegacy.map((r) => `${r.resource_type}:${r.resource_id}`);
  check('(M9) workflow-evidence giữ citation legacy khi đọc bảng cũ',
    legacyTypes.includes('schedule_item:8')
      && legacyTypes.includes('shop_drawing:43')
      && legacyTypes.includes('material_submittal:6'),
    JSON.stringify(legacyTypes));

  // ── (B16) progress v2: progress_pct = earned; đủ khối lượng thì không quá hạn ──
  const pidH = await newProject('H');
  const zoneH = await zoneOf(pidH, 'ZH');
  const boqH = Number((await s.db.query(
    `INSERT INTO boq_items (tenant_id, project_id, code, description_vi, unit, contract_qty, unit_rate, created_by)
     VALUES ($1,$2,'SST-H-BOQ','Bê tông H','m3',100,10,$3) RETURNING id`,
    [tenantId, pidH, adminId],
  )).rows[0].id);
  const addActivityH = async (code, withBoq) => Number((await s.db.query(
    `INSERT INTO activities (tenant_id, project_id, boq_item_id, zone_id, code, name_vi, planned_start, planned_end, duration_days, status, created_by)
     VALUES ($1,$2,$3,$4,$5,'Hạng mục H', CURRENT_DATE - 10, CURRENT_DATE - 1, 10, 'IN_PROGRESS', $6) RETURNING id`,
    [tenantId, pidH, withBoq ? boqH : null, zoneH, code, adminId],
  )).rows[0].id);
  const actFull = await addActivityH('SST-H-FULL', true);
  const actPart = await addActivityH('SST-H-PART', true);
  const actNoBoq = await addActivityH('SST-H-NOBOQ', false);
  await s.db.query(
    `INSERT INTO progress_entries (tenant_id, project_id, boq_item_id, activity_id, entry_date, qty, status, verified_at, created_by)
     VALUES ($1,$2,$3,$4,CURRENT_DATE,100,'VERIFIED',now(),$5), ($1,$2,$3,$6,CURRENT_DATE,25,'VERIFIED',now(),$5)`,
    [tenantId, pidH, boqH, actFull, adminId, actPart],
  );
  const rowsH = await sot.readProgressActivities(pidH, dbAdapter);
  const byIdH = new Map(rowsH.map((r) => [Number(r.id), r]));
  check('(B16) v2 đủ khối lượng: progress_pct=1 và không quá hạn dù quá ngày kế hoạch',
    byIdH.get(actFull)?.progress_pct === 1 && byIdH.get(actFull)?.is_overdue === false,
    JSON.stringify(byIdH.get(actFull)));
  check('(B16) v2 chưa đủ khối lượng: progress_pct=earned (0.25) và quá hạn',
    byIdH.get(actPart)?.progress_pct === 0.25 && byIdH.get(actPart)?.is_overdue === true,
    JSON.stringify(byIdH.get(actPart)));
  check('(B16) v2 không có contract_qty: progress_pct=null',
    byIdH.get(actNoBoq)?.progress_pct === null,
    JSON.stringify(byIdH.get(actNoBoq)));
} finally {
  for (const listener of cleanupListeners) process.removeListener('exit', listener);
  restoreEnv();
  await s.close();
}

const failed = checks.filter((c) => !c.ok);
console.log(`\n=== Chọn nguồn theo loại dòng: ${checks.length - failed.length}/${checks.length} PASS ===\n`);
if (failed.length) {
  console.log('FAILED:', failed.map((f) => `${f.name} (${f.detail})`));
  process.exit(1);
}
