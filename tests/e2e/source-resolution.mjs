// Một nguồn cho mỗi MIỀN dữ liệu (lib/source-of-truth.js), không phải mỗi dự án.
//
// Bốn ca dựng bằng dữ liệu thật trên scratch DB:
//   A: shop submittal v2 DRAFT + material_submittals legacy SUBMITTED
//      ⇒ shop=v2, material_submittals=legacy; pillar-sim đếm 1; sheet MSB 1 dòng;
//        TVGS quét material 1 dòng; AI watcher thấy cả hai miền.
//   B: PO CANCELLED + material legacy quá hạn
//      ⇒ procurement=legacy; health đếm 1; S-curve material planned>0.
//   C: BOQ + 0 activity + construction_schedule_items quá hạn
//      ⇒ progress=legacy; attention.schedule === health.overdue_items.
//   D: 7 submittal đủ trạng thái ⇒ pending = 2 ở control-v2 và pillar-sim.
//
// Bài này được thiết kế để ĐỎ trên code cũ (detected.* mức dự án) và xanh sau
// khi chuyển sang source-of-truth.
import assert from 'node:assert/strict';
import { scratch } from './support/scratch.mjs';
import { seedTestAccounts } from '../tools/fixture-data.mjs';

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

const s = await scratch({ prefix: 'source_resolution', port: await freePort() });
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

// Module backend gọi trực tiếp (TVGS, watcher, source-of-truth) cần env của
// scratch; server đã có env riêng của nó.
const savedEnv = {};
const applyScratchEnv = () => {
  for (const [k, v] of Object.entries(s.env)) { savedEnv[k] = process.env[k]; process.env[k] = v; }
};
const restoreEnv = () => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
};

try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  applyScratchEnv();
  // Trên HEAD file này chưa tồn tại: ghi nhận ca classify là đỏ thay vì nổ import.
  let sot = null;
  try { sot = await import('../../backend/src/lib/source-of-truth.js'); } catch { sot = null; }

  await seedTestAccounts(s.db);
  const admin = await login('admin@hbg.com');
  const tenantId = Number((await s.db.query("SELECT tenant_id FROM users WHERE email = 'admin@hbg.com'")).rows[0].tenant_id);
  const adminId = Number((await s.db.query("SELECT id FROM users WHERE email = 'admin@hbg.com'")).rows[0].id);
  const newProject = async (code) => {
    const r = await api(admin, '/api/projects', { method: 'POST', body: JSON.stringify({ code: `${code}-${Date.now()}`, name_vi: `Dự án ${code}` }) });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data.id;
  };
  const zoneOf = async (pid, code = 'Z1') => Number((await s.db.query(
    'INSERT INTO zones (project_id, code) VALUES ($1, $2) RETURNING id', [pid, code],
  )).rows[0].id);
  // simulate() tu choi (422 INSUFFICIENT_DATA) khi du an khong co hang muc
  // lich nao — cac ca do baseline phai seed it nhat mot hang muc co plan_end.
  const seedScheduleItem = async (pid, zoneId) => {
    await s.db.query(
      `INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, ordinal, name_vi, status, progress_pct, plan_start_date, plan_end_date)
       VALUES ($1, $2, 'SR', 1, 'Hang muc lich SR', 'IN_PROGRESS', 0, CURRENT_DATE - 5, CURRENT_DATE + 30)`,
      [pid, zoneId],
    );
  };

  // ── A ────────────────────────────────────────────────────────────────────
  const pidA = await newProject('SR-A');
  const zoneA = await zoneOf(pidA, 'ZA');
  await s.db.query(
    `INSERT INTO submittals (tenant_id, project_id, type, code, status, created_by)
     VALUES ($1, $2, 'SHOP_DRAWING', 'SR-A-SHOP', 'DRAFT', $3)`,
    [tenantId, pidA, adminId],
  );
  await s.db.query(
    `INSERT INTO material_submittals (project_id, status, submittal_code, supervisor_deadline, submitted_date)
     VALUES ($1, 'SUBMITTED', 'SR-A-MSB', CURRENT_DATE - 10, CURRENT_DATE - 10)`,
    [pidA],
  );
  void zoneA;
  await seedScheduleItem(pidA, zoneA);

  const simA = await api(admin, `/api/projects/${pidA}/pillar-scenarios/simulate`, {
    method: 'POST', body: JSON.stringify({ type: 'CTL-01', params: { extend_days: 14 } }),
  });
  const simBaseA = simA.data?.result?.baseline || {};
  check('A: pillar-sim gate material đếm 1 MSB legacy', Number(simBaseA.pending_materials) === 1, `got ${simBaseA.pending_materials}`);
  check('A: nguồn shop=v2, material_submittals=legacy',
    simBaseA.sources?.shop_submittals?.source === 'v2' && simBaseA.sources?.material_submittals?.source === 'legacy',
    JSON.stringify(simBaseA.sources));

  const XLSX = (await import('xlsx')).default;
  const xlsxRes = await fetch(`${base}/api/export/project-report.xlsx?project_id=${pidA}`, { headers: { Authorization: `Bearer ${admin}` } });
  const wb = XLSX.read(Buffer.from(await xlsxRes.arrayBuffer()), { type: 'buffer' });
  const msbRows = XLSX.utils.sheet_to_json(wb.Sheets.Trinh_duyet_MSB, { header: 1 }).slice(2);
  check('A: sheet MSB của báo cáo có 1 dòng legacy', msbRows.length === 1, `rows=${msbRows.length}`);

  const { runTvgsEscalation } = await import('../../backend/src/routes/jobs.js');
  const tvgsA = await runTvgsEscalation(tenantId);
  const tvgsItem = (tvgsA.items || []).find((i) => i.submittal_code === 'SR-A-MSB' && i.source === 'material_submittal');
  check('A: TVGS quét material legacy 1 dòng', Boolean(tvgsItem),
    JSON.stringify((tvgsA.items || []).map((i) => [i.submittal_code, i.source])));

  const { runAiSlaWatch } = await import('../../backend/src/lib/ai/watcher.js');
  const watchA = await runAiSlaWatch({ scopeTenantId: tenantId, maxDrafts: 20 });
  check('A: AI watcher thấy cả hai miền (shop + material)',
    Number(watchA?.scanned?.shop) >= 1 && Number(watchA?.scanned?.material) >= 1,
    JSON.stringify(watchA?.scanned));
  check('A: AI watcher draft cho MSB legacy',
    (watchA?.items || []).some((i) => i.submittal_code === 'SR-A-MSB'),
    JSON.stringify((watchA?.items || []).map((i) => i.submittal_code)));

  // ── B ────────────────────────────────────────────────────────────────────
  const pidB = await newProject('SR-B');
  const zoneB = await zoneOf(pidB, 'ZB');
  const vendorB = Number((await s.db.query(
    "INSERT INTO vendors (tenant_id, code, name) VALUES ($1, $2, 'NCC B') RETURNING id",
    [tenantId, `SR-B-V-${Date.now()}`],
  )).rows[0].id);
  await s.db.query(
    `INSERT INTO purchase_orders (tenant_id, project_id, vendor_id, code, order_date, expected_date, status, created_by)
     VALUES ($1, $2, $3, 'SR-B-PO', CURRENT_DATE - 20, CURRENT_DATE - 10, 'CANCELLED', $4)`,
    [tenantId, pidB, vendorB, adminId],
  );
  await s.db.query(
    `INSERT INTO materials (project_id, zone_id, material_code, expected_delivery_at)
     VALUES ($1, $2, 'SR-B-MAT', CURRENT_DATE - 40)`,
    [pidB, zoneB],
  );
  const healthB = await api(admin, `/api/projects/${pidB}/health`);
  check('B: procurement = legacy dù có PO CANCELLED',
    healthB.data?.sources?.procurement?.source === 'legacy', JSON.stringify(healthB.data?.sources?.procurement));
  check('B: health.material_total = 1', healthB.data?.metrics?.material_total === 1, `got ${healthB.data?.metrics?.material_total}`);
  check('B: health.material_delayed = 1', healthB.data?.metrics?.material_lines_overdue === 1, `got ${healthB.data?.metrics?.material_lines_overdue}`);
  const curvesB = await api(admin, `/api/projects/${pidB}/s-curves`);
  const matPlannedB = curvesB.data?.material?.planned?.values || [];
  check('B: S-curve material planned > 0', Number(matPlannedB[matPlannedB.length - 1] || 0) > 0, JSON.stringify(matPlannedB));

  // ── C ────────────────────────────────────────────────────────────────────
  const pidC = await newProject('SR-C');
  const zoneC = await zoneOf(pidC, 'ZC');
  const boqC = await api(admin, `/api/projects/${pidC}/construction/boq-items`, {
    method: 'POST',
    body: JSON.stringify({ code: 'SR-C-BOQ', description_vi: 'Bê tông', unit: 'm3', contract_qty: 100, unit_rate: 50 }),
  });
  assert.equal(boqC.status, 201, JSON.stringify(boqC.data));
  const csiC = Number((await s.db.query(
    `INSERT INTO construction_schedule_items
       (project_id, zone_id, source_sheet, ordinal, name_vi, progress_pct, status, plan_start_date, plan_end_date)
     VALUES ($1, $2, 'seed', 1, 'Hạng mục C quá hạn', 0.2, 'IN_PROGRESS', CURRENT_DATE - 20, CURRENT_DATE - 5)
     RETURNING id`,
    [pidC, zoneC],
  )).rows[0].id);
  const healthC = await api(admin, `/api/projects/${pidC}/health`);
  const attentionC = await api(admin, `/api/jobs/attention?project_id=${pidC}`);
  const scheduleGroupC = (attentionC.data?.groups || []).find((g) => g.key === 'schedule');
  check('C: progress = legacy dù có BOQ item',
    healthC.data?.sources?.progress?.source === 'legacy', JSON.stringify(healthC.data?.sources?.progress));
  check('C: attention.schedule === health.overdue_items',
    scheduleGroupC?.count === healthC.data?.metrics?.overdue_items,
    `attention=${scheduleGroupC?.count} health=${healthC.data?.metrics?.overdue_items}`);
  check('C: cả hai đếm đúng 1 dòng quá hạn',
    scheduleGroupC?.count === 1 && healthC.data?.metrics?.overdue_items === 1,
    `attention=${scheduleGroupC?.count} health=${healthC.data?.metrics?.overdue_items}`);
  // Cùng nguồn, không chỉ cùng số: attention trả đúng id của dòng legacy mà
  // health đã đếm.
  check('C: attention trỏ đúng dòng construction_schedule_items legacy',
    Number(scheduleGroupC?.items?.[0]?.id) === csiC,
    `attention id=${scheduleGroupC?.items?.[0]?.id} seeded=${csiC}`);

  // ── D ────────────────────────────────────────────────────────────────────
  const pidD = await newProject('SR-D');
  await seedScheduleItem(pidD, await zoneOf(pidD, 'ZD'));
  const statusesD = ['DRAFT', 'INTERNAL_REVIEW', 'SUBMITTED', 'REVIEWING', 'APPROVED', 'APPROVED_WITH_COMMENTS', 'VOID'];
  for (const [i, status] of statusesD.entries()) {
    await s.db.query(
      `INSERT INTO submittals (tenant_id, project_id, type, code, status, created_by)
       VALUES ($1, $2, 'SHOP_DRAWING', $3, $4, $5)`,
      [tenantId, pidD, `SR-D-S-${i}`, status, adminId],
    );
    await s.db.query(
      `INSERT INTO submittals (tenant_id, project_id, type, code, status, created_by)
       VALUES ($1, $2, 'MATERIAL', $3, $4, $5)`,
      [tenantId, pidD, `SR-D-M-${i}`, status, adminId],
    );
  }
  const classifiedD = statusesD.map((status) => sot?.classifySubmittal({ status }) ?? null);
  check('D: classify pending chỉ SUBMITTED/REVIEWING',
    classifiedD.filter((c) => c?.isPending).length === 2,
    JSON.stringify(statusesD.map((st, i) => [st, classifiedD[i]?.isPending])));
  check('D: VOID và APPROVED_WITH_COMMENTS không pending',
    classifiedD[6]?.isVoid === true && classifiedD[6]?.isPending === false
      && classifiedD[5]?.isApproved === true && classifiedD[5]?.isPending === false,
    JSON.stringify({ void: classifiedD[6], approvedComments: classifiedD[5] }));

  const summaryD = await api(admin, `/api/projects/${pidD}/control-summary`);
  const simD = await api(admin, `/api/projects/${pidD}/pillar-scenarios/simulate`, {
    method: 'POST', body: JSON.stringify({ type: 'CTL-01', params: { extend_days: 14 } }),
  });
  const simBaseD = simD.data?.result?.baseline || {};
  const pendingControlD = summaryD.data?.v2?.submittals?.pending;
  const pendingControlMatD = summaryD.data?.v2?.material_submittals?.pending;
  const pendingSimShopD = Number(simBaseD.unready_drawings);
  const pendingSimMatD = Number(simBaseD.pending_materials);
  check('D: control-v2 shop pending = 2', pendingControlD === 2, `got ${pendingControlD}`);
  check('D: control-v2 material pending = 2', pendingControlMatD === 2, `got ${pendingControlMatD}`);
  check('D: pillar-sim shop pending = 2', pendingSimShopD === 2, `got ${pendingSimShopD}`);
  check('D: pillar-sim material pending = 2', pendingSimMatD === 2, `got ${pendingSimMatD}`);
  check('D: control-v2 và pillar-sim không còn lệch nhau',
    new Set([pendingControlD, pendingControlMatD, pendingSimShopD, pendingSimMatD]).size === 1,
    JSON.stringify([pendingControlD, pendingControlMatD, pendingSimShopD, pendingSimMatD]));
} finally {
  restoreEnv();
  await s.close();
}

const failed = checks.filter((c) => !c.ok);
console.log(`\n=== Một nguồn cho mỗi miền: ${checks.length - failed.length}/${checks.length} PASS ===\n`);
if (failed.length) {
  console.log('FAILED:', failed.map((f) => `${f.name} (${f.detail})`));
  process.exit(1);
}
