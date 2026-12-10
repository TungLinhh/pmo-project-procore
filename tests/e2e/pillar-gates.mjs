import '../tools/require-test-target.mjs';
// Pillar gates E2E (SRS Mục 2.5 + 5): GET trạng thái liên thông + PUT cấu hình
// PMO + audit. Env-driven (BASE_URL, PGHOST/PGPORT/…/PSQL_BIN), tự dọn rác.
import { psqlQuery, apiBase } from '../tools/env.mjs';
import { cleanupProjectsOnExit } from './lib-cleanup.mjs';

const BASE = apiBase();
let pass = 0, fail = 0;
const ok = (name, detail) => { pass++; console.log(`  PASS — ${name}: ${detail}`); };
const ng = (name, detail) => { fail++; console.log(`  FAIL — ${name}: ${detail}`); };


// Dọn dự án thử nghiệm nếu bài dừng giữa chừng — xem `lib-cleanup.mjs`.
cleanupProjectsOnExit(['GATE-%', 'GATE2-%'], { label: 'pillar-gates' });
async function api(token, path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (token) headers.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + path, { ...opts, headers });
  const t = await r.text();
  let data; try { data = JSON.parse(t); } catch { data = t; }
  return { status: r.status, data };
}
const exec = (sql) => psqlQuery(sql);

const login = await api(null, '/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }) });
const T = login.data?.token;
if (!T) { console.log('NO TOKEN'); process.exit(1); }
ok('login', 'admin@hbg.com');

// Throwaway project (xóa cuối test).
const code = `GATE-${Date.now()}`;
const proj = await api(T, '/api/projects', { method: 'POST', body: JSON.stringify({ code, name_vi: 'Gate test' }) });
const PID = proj.data?.id;
if (!PID) { ng('create project', JSON.stringify(proj.data).slice(0, 160)); console.log(`${fail} FAILURE(S)`); process.exit(1); }
ok('create project', `id=${PID}`);

// Snapshot tenant defaults có sẵn (để finally khôi phục, không phá config PMO).
const TENANT_ID = exec(`SELECT tenant_id FROM projects WHERE id = ${PID}`);
const tenantSnap = exec(`SELECT from_pillar || '|' || to_pillar || '|' || (CASE WHEN enabled THEN 1 ELSE 0 END) || '|' || threshold_pct || '|' || COALESCE(note, '') FROM pillar_gate_configs WHERE tenant_id = ${TENANT_ID} AND project_id = 0 ORDER BY from_pillar, to_pillar`);

try {
  // 1. GET gates trên project trống → 200, đủ 5 gates + 4 layers, L2-L4 WAITING.
  const g0 = await api(T, `/api/projects/${PID}/pillar-gates`);
  if (g0.status !== 200) ng('GET gates', `status=${g0.status}`);
  else {
    const gates = g0.data?.gates || [];
    const layers = g0.data?.layers || [];
    (gates.length === 5 ? ok : ng)('5 gates', gates.map((g) => g.id).join(','));
    (layers.length === 4 ? ok : ng)('4 layers', layers.map((l) => `L${l.layer}:${l.state}`).join(' '));
    const l2 = layers.find((l) => l.pillar === 'material');
    (l2?.state === 'WAITING' && l2?.blocked_by?.includes('G1') ? ok : ng)('L2 chờ điều kiện', JSON.stringify(l2).slice(0, 120));
    (g0.data?.feedback?.state ? ok : ng)('feedback G5', g0.data?.feedback?.state || 'missing');
  }

  // 2. PUT config: tắt G1 → L2 READY (không chặn).
  const put1 = await api(T, `/api/projects/${PID}/pillar-gates`, {
    method: 'PUT', body: JSON.stringify({ gates: [{ from: 'shop', to: 'material', enabled: false }] }),
  });
  if (put1.status !== 200) ng('PUT disable G1', `status=${put1.status} ${JSON.stringify(put1.data).slice(0, 120)}`);
  else ok('PUT disable G1', 'saved');
  const g1 = await api(T, `/api/projects/${PID}/pillar-gates`);
  const l2b = g1.data?.layers?.find((l) => l.pillar === 'material');
  const g1row = g1.data?.gates?.find((g) => g.id === 'G1');
  (g1row?.state === 'DISABLED' && l2b?.state === 'READY' ? ok : ng)('G1 tắt → L2 READY', `G1=${g1row?.state} L2=${l2b?.state}`);

  // 3. PUT ngưỡng 0 cho G2/G3/G4 → L3+L4 thoát WAITING do thiếu dữ liệu? Không:
  // ngưỡng 0 vẫn WAITING khi chưa có dữ liệu nguồn (thiết kế) — kiểm tra G4.
  const put2 = await api(T, `/api/projects/${PID}/pillar-gates`, {
    method: 'PUT', body: JSON.stringify({ gates: [{ from: 'manpower', to: 'payment', enabled: true, threshold_pct: 0 }] }),
  });
  if (put2.status !== 200) ng('PUT threshold G4=0', `status=${put2.status}`);
  else ok('PUT threshold G4=0', 'saved');
  const g2 = await api(T, `/api/projects/${PID}/pillar-gates`);
  const g4 = g2.data?.gates?.find((g) => g.id === 'G4');
  (g4?.threshold_pct === 0 ? ok : ng)('G4 threshold persisted', `got ${g4?.threshold_pct}`);

  // 4. PUT gate lạ → 400.
  const bad = await api(T, `/api/projects/${PID}/pillar-gates`, {
    method: 'PUT', body: JSON.stringify({ gates: [{ from: 'shop', to: 'shop' }] }),
  });
  (bad.status === 400 ? ok : ng)('unknown gate 400', `status=${bad.status}`);

  // 5. Audit log ghi nhận cấu hình gate.
  const audit = await api(T, `/api/audit?resource_type=pillar_gate_config&resource_id=${PID}&limit=5`);
  (Array.isArray(audit.data) && audit.data.length > 0 ? ok : ng)('audit gate config', `rows=${audit.data?.length ?? '?'}`);

  // 6. Work-item gate đọc đúng nguồn đã chọn — dự án chỉ có dữ liệu v2
  //    (submittals v2 gắn work_item + activities v2, KHÔNG có dòng legacy):
  //    G1/G2 của hạng mục phải OPEN từ submittals v2. Trước đây hàm work-item
  //    chỉ JOIN bảng legacy nên mẫu số = 0 và gate WAITING sai, trong khi
  //    project gate (qua source-of-truth) đọc đúng nguồn v2.
  const projV2 = await api(T, '/api/projects', { method: 'POST', body: JSON.stringify({ code: `GATE-V2-${Date.now()}`, name_vi: 'Gate v2 only' }) });
  const PIDV2 = projV2.data?.id;
  if (!PIDV2) ng('create v2 project', JSON.stringify(projV2.data).slice(0, 160));
  else {
    const ADMIN_ID = exec(`SELECT id FROM users WHERE email = 'admin@hbg.com' ORDER BY id LIMIT 1`);
    const WI_V2 = exec(`INSERT INTO work_items (project_id, code, name_vi) VALUES (${PIDV2}, 'WI-V2-1', 'Hạng mục v2') RETURNING id`).split('\n')[0];
    exec(`INSERT INTO submittals (tenant_id, project_id, work_item_id, type, code, title_vi, status, created_by) VALUES
      (${TENANT_ID}, ${PIDV2}, ${WI_V2}, 'SHOP_DRAWING', 'SD-V2-1', 'Bản vẽ v2 một', 'APPROVED', ${ADMIN_ID}),
      (${TENANT_ID}, ${PIDV2}, ${WI_V2}, 'SHOP_DRAWING', 'SD-V2-2', 'Bản vẽ v2 hai', 'APPROVED', ${ADMIN_ID}),
      (${TENANT_ID}, ${PIDV2}, ${WI_V2}, 'MATERIAL', 'MSB-V2-1', 'Hồ sơ vật tư v2', 'APPROVED', ${ADMIN_ID})`);
    exec(`INSERT INTO activities (tenant_id, project_id, code, name_vi, status, planned_start, planned_end, duration_days, created_by) VALUES
      (${TENANT_ID}, ${PIDV2}, 'ACT-V2-1', 'Hoạt động v2 một', 'DONE', CURRENT_DATE - 10, CURRENT_DATE - 1, 10, ${ADMIN_ID}),
      (${TENANT_ID}, ${PIDV2}, 'ACT-V2-2', 'Hoạt động v2 hai', 'DONE', CURRENT_DATE - 10, CURRENT_DATE - 1, 10, ${ADMIN_ID})`);
    (Number(exec(`SELECT COUNT(*) FROM shop_drawings WHERE project_id = ${PIDV2}`)) === 0
      && Number(exec(`SELECT COUNT(*) FROM construction_schedule_items WHERE project_id = ${PIDV2}`)) === 0 ? ok : ng)(
      'v2 fixture: không có dòng legacy', `shop_drawings=${exec(`SELECT COUNT(*) FROM shop_drawings WHERE project_id = ${PIDV2}`)}`);
    await api(T, `/api/projects/${PIDV2}/pillar-gates`, {
      method: 'PUT', body: JSON.stringify({ gates: [
        { from: 'shop', to: 'material', enabled: true, threshold_pct: 80 },
        { from: 'shop', to: 'manpower', enabled: true, threshold_pct: 80 },
      ] }),
    });
    const gv2 = await api(T, `/api/projects/${PIDV2}/pillar-gates?work_item_id=${WI_V2}`);
    const wi2 = (gv2.data?.work_items || []).find((w) => Number(w.work_item_id) === Number(WI_V2));
    (wi2?.metrics?.shop_total === 2 && wi2?.metrics?.shop_approved === 2 && wi2?.metrics?.shop_approved_pct === 100 ? ok : ng)(
      'work-item v2: shop từ submittals v2', JSON.stringify(wi2?.metrics).slice(0, 160));
    const g1v2 = wi2?.gates?.find((g) => g.id === 'G1');
    const g2v2 = wi2?.gates?.find((g) => g.id === 'G2');
    (g1v2?.state === 'OPEN' && g2v2?.state === 'OPEN' ? ok : ng)(
      'work-item v2: G1/G2 OPEN (không WAITING mẫu số 0)', `G1=${g1v2?.state} G2=${g2v2?.state}`);
    (wi2?.metrics?.msb_total === 1 && wi2?.metrics?.msb_approved_pct === 100 ? ok : ng)(
      'work-item v2: msb từ submittal MATERIAL v2', JSON.stringify(wi2?.metrics).slice(0, 160));
    (wi2?.sources?.shop_submittals?.source === 'v2' && wi2?.sources?.shop === 'submittals_v2' && wi2?.sources?.progress?.source === 'v2' ? ok : ng)(
      'work-item v2: sources khai v2', JSON.stringify(wi2?.sources).slice(0, 200));
    // activities/PO v2 không có work_item_id: số theo hạng mục phải được KHAI
    // trong data_quality thay vì im lặng thành mẫu số 0 (không JOIN legacy giả số).
    const unattr = (wi2?.data_quality || []).find((d) => d.code === 'WORK_ITEM_UNATTRIBUTABLE' && d.domain === 'progress');
    (unattr?.count === 2 ? ok : ng)('work-item v2: progress không quy được cho hạng mục được khai', JSON.stringify(unattr));
    (gv2.data?.metrics?.shop_total === 2 ? ok : ng)('project gate cùng nguồn: shop_total=2', `got ${gv2.data?.metrics?.shop_total}`);
    exec(`DELETE FROM pillar_gate_configs WHERE project_id = ${PIDV2}`);
    exec(`DELETE FROM submittals WHERE project_id = ${PIDV2}`);
    exec(`DELETE FROM activities WHERE project_id = ${PIDV2}`);
    exec(`DELETE FROM work_items WHERE project_id = ${PIDV2}`);
    exec(`DELETE FROM projects WHERE id = ${PIDV2}`);
  }

  // 7. Dự án legacy thuần vẫn tính đúng như cũ — qua adapter legacy của
  //    source-of-truth (shop_drawings/material_submittals/materials/
  //    construction_schedule_items gắn work_item_id), không phải JOIN trực tiếp.
  const projLeg = await api(T, '/api/projects', { method: 'POST', body: JSON.stringify({ code: `GATE-LEG-${Date.now()}`, name_vi: 'Gate legacy only' }) });
  const PIDLEG = projLeg.data?.id;
  if (!PIDLEG) ng('create legacy project', JSON.stringify(projLeg.data).slice(0, 160));
  else {
    const ZONE_L = exec(`INSERT INTO zones (project_id, code) VALUES (${PIDLEG}, 'Z-LEG') RETURNING id`).split('\n')[0];
    const WI_L = exec(`INSERT INTO work_items (project_id, zone_id, code, name_vi) VALUES (${PIDLEG}, ${ZONE_L}, 'WI-LEG-1', 'Hạng mục legacy') RETURNING id`).split('\n')[0];
    exec(`INSERT INTO shop_drawings (project_id, zone_id, work_item_id, drawing_code, name_vi, status) VALUES
      (${PIDLEG}, ${ZONE_L}, ${WI_L}, 'SD-LEG-1', 'Bản vẽ legacy duyệt', 'APPROVED'),
      (${PIDLEG}, ${ZONE_L}, ${WI_L}, 'SD-LEG-2', 'Bản vẽ legacy chờ', 'SUBMITTED')`);
    exec(`INSERT INTO material_submittals (project_id, work_item_id, submittal_code, status) VALUES (${PIDLEG}, ${WI_L}, 'MSB-LEG-1', 'APPROVED')`);
    exec(`INSERT INTO materials (project_id, zone_id, work_item_id, material_code, name_vi, procurement_status) VALUES
      (${PIDLEG}, ${ZONE_L}, ${WI_L}, 'MAT-LEG-1', 'Vật tư đã giao', 'DELIVERED'),
      (${PIDLEG}, ${ZONE_L}, ${WI_L}, 'MAT-LEG-2', 'Vật tư chưa giao', 'REQUESTED')`);
    exec(`INSERT INTO construction_schedule_items (project_id, zone_id, work_item_id, name_vi, progress_pct, status) VALUES
      (${PIDLEG}, ${ZONE_L}, ${WI_L}, 'Lịch legacy xong', 1, 'DONE')`);
    await api(T, `/api/projects/${PIDLEG}/pillar-gates`, {
      method: 'PUT', body: JSON.stringify({ gates: [
        { from: 'shop', to: 'material', enabled: true, threshold_pct: 80 },
        { from: 'shop', to: 'manpower', enabled: true, threshold_pct: 80 },
        { from: 'manpower', to: 'payment', enabled: true, threshold_pct: 1 },
      ] }),
    });
    const gleg = await api(T, `/api/projects/${PIDLEG}/pillar-gates?work_item_id=${WI_L}`);
    const wil = (gleg.data?.work_items || []).find((w) => Number(w.work_item_id) === Number(WI_L));
    (wil?.metrics?.shop_total === 2 && wil?.metrics?.shop_approved === 1 && wil?.metrics?.shop_approved_pct === 50 ? ok : ng)(
      'work-item legacy: shop 1/2 duyệt', JSON.stringify(wil?.metrics).slice(0, 160));
    (wil?.metrics?.msb_total === 1 && wil?.metrics?.msb_approved_pct === 100 ? ok : ng)(
      'work-item legacy: msb duyệt', JSON.stringify(wil?.metrics).slice(0, 160));
    (wil?.metrics?.material_total === 2 && wil?.metrics?.material_arrived === 1 && wil?.metrics?.material_arrived_pct === 50 ? ok : ng)(
      'work-item legacy: vật tư 1/2 về', JSON.stringify(wil?.metrics).slice(0, 160));
    (wil?.metrics?.schedule_total === 1 && wil?.metrics?.schedule_done === 1 && wil?.metrics?.schedule_done_pct === 100 ? ok : ng)(
      'work-item legacy: lịch xong', JSON.stringify(wil?.metrics).slice(0, 160));
    const g1l = wil?.gates?.find((g) => g.id === 'G1');
    const g4l = wil?.gates?.find((g) => g.id === 'G4');
    (g1l?.state === 'WAITING' && g1l?.metric_value === 50 ? ok : ng)(
      'work-item legacy: G1 WAITING vì 50% < ngưỡng (không phải mẫu số 0)', `state=${g1l?.state} value=${g1l?.metric_value}`);
    (g4l?.state === 'OPEN' ? ok : ng)('work-item legacy: G4 OPEN', `state=${g4l?.state}`);
    (wil?.sources?.shop_submittals?.source === 'legacy' && wil?.sources?.progress?.source === 'legacy' ? ok : ng)(
      'work-item legacy: sources khai legacy', JSON.stringify(wil?.sources).slice(0, 200));
    exec(`DELETE FROM pillar_gate_configs WHERE project_id = ${PIDLEG}`);
    exec(`DELETE FROM material_submittals WHERE project_id = ${PIDLEG}`);
    exec(`DELETE FROM shop_drawings WHERE project_id = ${PIDLEG}`);
    exec(`DELETE FROM materials WHERE project_id = ${PIDLEG}`);
    exec(`DELETE FROM construction_schedule_items WHERE project_id = ${PIDLEG}`);
    exec(`DELETE FROM work_items WHERE project_id = ${PIDLEG}`);
    exec(`DELETE FROM zones WHERE project_id = ${PIDLEG}`);
    exec(`DELETE FROM projects WHERE id = ${PIDLEG}`);
  }

  // 8. Tenant scope: tắt G2 ở tenant → scope=tenant; project mới kế thừa.
  const putT = await api(T, `/api/projects/${PID}/pillar-gates`, {
    method: 'PUT', body: JSON.stringify({ scope: 'tenant', gates: [{ from: 'shop', to: 'manpower', enabled: false }] }),
  });
  (putT.status === 200 ? ok : ng)('PUT tenant scope', `status=${putT.status}`);
  const gT = await api(T, `/api/projects/${PID}/pillar-gates`);
  const g2t = gT.data?.gates?.find((g) => g.id === 'G2');
  (g2t?.state === 'DISABLED' && g2t?.scope === 'tenant' ? ok : ng)('G2 tenant DISABLED', `state=${g2t?.state} scope=${g2t?.scope}`);
  const proj2 = await api(T, '/api/projects', { method: 'POST', body: JSON.stringify({ code: `GATE2-${Date.now()}` }) });
  const PID2 = proj2.data?.id;
  const gN = await api(T, `/api/projects/${PID2}/pillar-gates`);
  const g2n = gN.data?.gates?.find((g) => g.id === 'G2');
  (g2n?.state === 'DISABLED' && g2n?.scope === 'tenant' ? ok : ng)('new project inherits tenant', `state=${g2n?.state} scope=${g2n?.scope}`);
  // Override project thắng tenant: bật lại G2 ở PID2.
  await api(T, `/api/projects/${PID2}/pillar-gates`, {
    method: 'PUT', body: JSON.stringify({ gates: [{ from: 'shop', to: 'manpower', enabled: true }] }),
  });
  const gO = await api(T, `/api/projects/${PID2}/pillar-gates`);
  const g2o = gO.data?.gates?.find((g) => g.id === 'G2');
  (g2o?.scope === 'project' ? ok : ng)('project beats tenant', `scope=${g2o?.scope}`);
  // Dự án trống: mọi tín hiệu không có nguồn là unknown (không giả xanh/đỏ),
  // overall unknown. (Quality = 0 NCR thật khi đã có dòng NCR/HSE thì xanh là đúng.)
  const healthEmpty = await api(T, `/api/projects/${PID2}/health`);
  (healthEmpty.data?.overall === 'unknown' && healthEmpty.data?.signals?.shop?.level === 'unknown' && healthEmpty.data?.signals?.manpower?.level === 'unknown' ? ok : ng)('project trong -> overall unknown (khong xanh/do gia)', `overall=${healthEmpty.data?.overall} shop=${healthEmpty.data?.signals?.shop?.level} manpower=${healthEmpty.data?.signals?.manpower?.level}`);
  exec(`DELETE FROM pillar_gate_configs WHERE project_id = ${PID2}`);
  exec(`DELETE FROM projects WHERE id = ${PID2}`);
} finally {
  exec(`DELETE FROM pillar_gate_configs WHERE project_id = ${PID} OR project_id = 0`);
  for (const line of tenantSnap.split('\n').filter(Boolean)) {
    const [fp, tp, en, th, ...noteParts] = line.split('|');
    const note = noteParts.join('|').replace(/'/g, "''");
    exec(`INSERT INTO pillar_gate_configs (tenant_id, project_id, from_pillar, to_pillar, enabled, threshold_pct, note, updated_by) VALUES (${TENANT_ID}, 0, '${fp}', '${tp}', ${en === '1'}, ${th}, ${note ? `'${note}'` : 'NULL'}, 1)`);
  }
  exec(`DELETE FROM projects WHERE id = ${PID}`);
  ok('cleanup', `project ${PID} removed`);
}

console.log(fail ? `\n${fail} FAILURE(S)` : '\nALL PASS');
process.exit(fail ? 1 : 0);
