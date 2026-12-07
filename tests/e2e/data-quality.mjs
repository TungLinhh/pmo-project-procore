import '../tools/require-test-target.mjs';
// Chất lượng dữ liệu theo dự án (Pha 10): mỗi nhóm lỗ hổng trả `count` toàn dự
// án + vài dòng cụ thể kèm deep-link, và chỉ dự án người dùng có quyền mới đọc
// được. Bài tự dựng dữ liệu rồi tự dọn (kể cả khi dừng giữa chừng).
//
// Chạy: node scripts/with-test-db.mjs --task T10 -- node tests/e2e/data-quality.mjs
import { psqlQuery, apiBase } from '../tools/env.mjs';

const BASE = apiBase();
let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS — ${name}${detail ? `: ${detail}` : ''}`); }
  else { fail++; console.log(`  FAIL — ${name}${detail ? `: ${detail}` : ''}`); }
};
const exec = (sql) => psqlQuery(sql);

async function api(token, path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(BASE + path, { ...opts, headers });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text.slice(0, 300); }
  return { status: res.status, data };
}

const stamp = Date.now();
const login = await api(null, '/api/auth/login', {
  method: 'POST',
  body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
});
const T = login.data?.token;
if (!T) { console.log('NO TOKEN'); process.exit(1); }

const created = await api(T, '/api/projects', {
  method: 'POST',
  body: JSON.stringify({ code: `DQ-${stamp}`, name_vi: 'Data quality test' }),
});
const PID = created.data?.id;
if (!PID) { console.log('CREATE PROJECT FAILED', JSON.stringify(created.data)); process.exit(1); }

// Xoá con trước cha. `lib-cleanup.cleanupProjectsOnExit` không biết các bảng v2
// (boq_items/ncrs/purchase_orders/submittals) nên tự dọn ở đây, đăng ký trên
// `exit` để bắt cả `process.exit(1)`.
const cleanupSql = `
DELETE FROM ncr_actions WHERE ncr_id IN (SELECT id FROM ncrs WHERE project_id = ${PID});
DELETE FROM ncrs WHERE project_id = ${PID};
DELETE FROM goods_receipt_lines WHERE goods_receipt_id IN (SELECT id FROM goods_receipts WHERE project_id = ${PID});
DELETE FROM goods_receipts WHERE project_id = ${PID};
DELETE FROM purchase_order_lines WHERE purchase_order_id IN (SELECT id FROM purchase_orders WHERE project_id = ${PID});
DELETE FROM purchase_orders WHERE project_id = ${PID};
DELETE FROM submittal_reviews WHERE revision_id IN (SELECT r.id FROM submittal_revisions r JOIN submittals s ON s.id = r.submittal_id WHERE s.project_id = ${PID});
DELETE FROM submittal_revisions WHERE submittal_id IN (SELECT id FROM submittals WHERE project_id = ${PID});
DELETE FROM submittals WHERE project_id = ${PID};
DELETE FROM progress_entries WHERE project_id = ${PID};
DELETE FROM boq_items WHERE project_id = ${PID};
DELETE FROM qa_inspections WHERE project_id = ${PID};
DELETE FROM project_members WHERE project_id = ${PID};
DELETE FROM zones WHERE project_id = ${PID};
DELETE FROM projects WHERE id = ${PID};
`;
const cleanup = (label = 'data-quality') => {
  try { exec(cleanupSql); } catch (e) { console.error(`[cleanup:${label}] ${e.message}`); }
};
process.on('exit', () => cleanup('data-quality-exit'));

try {
  exec(`INSERT INTO zones (project_id, code, name_en) VALUES (${PID}, 'Z1', 'Zone 1')`);
  const zone = Number(exec(`SELECT id FROM zones WHERE project_id = ${PID} AND code = 'Z1'`).split('\n')[0]);

  // 3 hạng mục BOQ thiếu đơn giá (có khối lượng) + 1 thiếu khối lượng (có giá).
  exec(`INSERT INTO boq_items (tenant_id, project_id, code, description_vi, contract_qty, unit_rate, created_by)
        SELECT p.tenant_id, p.id, 'BOQ-P' || g, 'Thieu don gia ' || g, 10, NULL,
               (SELECT id FROM users WHERE email = 'admin@hbg.com' LIMIT 1)
          FROM projects p, generate_series(1,3) g WHERE p.id = ${PID}`);
  exec(`INSERT INTO boq_items (tenant_id, project_id, code, description_vi, contract_qty, unit_rate, created_by)
        SELECT p.tenant_id, p.id, 'BOQ-Q1', 'Thieu khoi luong', NULL, 5,
               (SELECT id FROM users WHERE email = 'admin@hbg.com' LIMIT 1)
          FROM projects p WHERE p.id = ${PID}`);

  // Một dòng khối lượng DRAFT chờ duyệt.
  exec(`INSERT INTO progress_entries (tenant_id, project_id, boq_item_id, entry_date, qty, status, created_by)
        SELECT p.tenant_id, p.id, b.id, CURRENT_DATE - 2, 1, 'DRAFT',
               (SELECT id FROM users WHERE email = 'admin@hbg.com' LIMIT 1)
          FROM projects p JOIN boq_items b ON b.project_id = p.id AND b.code = 'BOQ-P1'
         WHERE p.id = ${PID}`);

  // Hồ sơ v2 đã trình 20 ngày, quá mốc duyệt 14 ngày.
  exec(`INSERT INTO submittals (tenant_id, project_id, type, code, title_vi, status, submitted_at, created_by)
        SELECT p.tenant_id, p.id, 'SHOP_DRAWING', 'DQ-SUB-1', 'Ho so tre', 'SUBMITTED', now() - interval '20 days',
               (SELECT id FROM users WHERE email = 'admin@hbg.com' LIMIT 1)
          FROM projects p WHERE p.id = ${PID}`);

  // PO đã phát hành, quá hạn giao, còn dòng chưa nhận.
  exec(`INSERT INTO vendors (tenant_id, code, name, status)
        SELECT tenant_id, 'DQ-V-${stamp}', 'Vendor DQ', 'ACTIVE' FROM projects WHERE id = ${PID}`);
  exec(`INSERT INTO purchase_orders (tenant_id, project_id, vendor_id, code, order_date, expected_date, status, created_by)
        SELECT p.tenant_id, p.id, (SELECT id FROM vendors WHERE code = 'DQ-V-${stamp}' AND tenant_id = p.tenant_id),
               'DQ-PO-1', CURRENT_DATE - 10, CURRENT_DATE - 5, 'ISSUED',
               (SELECT id FROM users WHERE email = 'admin@hbg.com' LIMIT 1)
          FROM projects p WHERE p.id = ${PID}`);
  exec(`INSERT INTO purchase_order_lines (tenant_id, purchase_order_id, material_code, name_vi, qty)
        SELECT p.tenant_id, po.id, 'M1', 'Vat tu tre', 3
          FROM projects p JOIN purchase_orders po ON po.project_id = p.id AND po.code = 'DQ-PO-1'
         WHERE p.id = ${PID}`);

  // NCR quá hạn + nghiệm thu FAILED chưa lập NCR.
  exec(`INSERT INTO ncrs (tenant_id, project_id, code, title_vi, status, due_date, created_by)
        SELECT p.tenant_id, p.id, 'DQ-NCR-1', 'NCR tre', 'OPEN', CURRENT_DATE - 4,
               (SELECT id FROM users WHERE email = 'admin@hbg.com' LIMIT 1)
          FROM projects p WHERE p.id = ${PID}`);
  exec(`INSERT INTO qa_inspections (tenant_id, project_id, zone_id, code, title_vi, status, inspected_at, created_by)
        SELECT p.tenant_id, p.id, ${zone}, 'DQ-QA-1', 'Nghiem thu hong', 'FAILED', CURRENT_DATE - 1,
               (SELECT id FROM users WHERE email = 'admin@hbg.com' LIMIT 1)
          FROM projects p WHERE p.id = ${PID}`);

  const res = await api(T, `/api/projects/${PID}/data-quality?limit=2`);
  const actions = res.data?.actions;
  const groups = Array.isArray(actions?.groups) ? actions.groups : [];
  const byKey = Object.fromEntries(groups.map((g) => [g.key, g]));
  ok('endpoint 200', res.status === 200, `status=${res.status}${res.status === 200 ? '' : ` body=${JSON.stringify(res.data).slice(0, 400)}`}`);
  ok('legacy data_quality block kept', typeof res.data?.dataset_scope === 'string', `scope=${res.data?.dataset_scope}`);
  ok('actions total', actions?.total === 9, `total=${actions?.total}`);
  ok('all seven categories', ['boq_missing_price', 'boq_missing_qty', 'progress_unverified',
    'submittal_overdue', 'po_overdue', 'ncr_overdue', 'failed_inspection_no_ncr']
    .every((key) => byKey[key]), `groups=${groups.map((g) => g.key).join(',')}`);

  ok('BOQ missing price count independent of limit',
    byKey.boq_missing_price?.count === 3 && byKey.boq_missing_price.items.length === 2,
    `count=${byKey.boq_missing_price?.count} items=${byKey.boq_missing_price?.items.length}`);
  ok('BOQ missing price deep-link', byKey.boq_missing_price?.items[0]?.href?.includes(`/hq/construction?project=${PID}`)
    && byKey.boq_missing_price?.items[0]?.href?.includes('boq='));
  ok('BOQ missing qty', byKey.boq_missing_qty?.count === 1
    && byKey.boq_missing_qty?.items[0]?.href?.includes('boq='));
  ok('progress unverified deep-link', byKey.progress_unverified?.count === 1
    && byKey.progress_unverified?.items[0]?.href?.includes('entry='));
  ok('submittal overdue deep-link', byKey.submittal_overdue?.count === 1
    && byKey.submittal_overdue?.items[0]?.href?.includes(`/hq/submittals?project=${PID}`)
    && byKey.submittal_overdue?.items[0]?.href?.includes('submittal='));
  ok('PO overdue deep-link', byKey.po_overdue?.count === 1
    && byKey.po_overdue?.items[0]?.href?.includes(`/hq/procurement?project=${PID}`)
    && byKey.po_overdue?.items[0]?.href?.includes('po='));
  ok('NCR overdue deep-link', byKey.ncr_overdue?.count === 1
    && byKey.ncr_overdue?.items[0]?.href?.includes(`/hq/quality?project=${PID}`)
    && byKey.ncr_overdue?.items[0]?.href?.includes('ncr='));
  ok('failed inspection without NCR', byKey.failed_inspection_no_ncr?.count === 1
    && byKey.failed_inspection_no_ncr?.items[0]?.href?.includes('inspection='));
  ok('every group links to its screen', groups.every((g) => g.href?.includes(`project=${PID}`)));
  ok('every item has a due date or explicit null', groups.every((g) => g.items.every((i) => i.due_date === null || /^\d{4}-\d{2}-\d{2}$/.test(i.due_date))));

  // Dự án sạch: không có nhóm nào, total 0.
  const clean = await api(T, '/api/projects', {
    method: 'POST',
    body: JSON.stringify({ code: `DQ-CLEAN-${stamp}`, name_vi: 'Data quality clean' }),
  });
  const CLEAN_PID = clean.data?.id;
  if (CLEAN_PID) {
    try {
      const empty = await api(T, `/api/projects/${CLEAN_PID}/data-quality`);
      ok('clean project has no groups', empty.status === 200 && empty.data?.actions?.total === 0
        && empty.data?.actions?.groups?.length === 0, `total=${empty.data?.actions?.total}`);
    } finally {
      exec(`DELETE FROM project_members WHERE project_id = ${CLEAN_PID}`);
      exec(`DELETE FROM projects WHERE id = ${CLEAN_PID}`);
    }
  } else {
    ok('clean project created', false, JSON.stringify(clean.data).slice(0, 200));
  }

  // Không có quyền dự án → 404 (không phải 403, không lộ dự án tồn tại).
  const siteLogin = await api(null, '/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'site@hbg.com', password: 'admin123' }),
  });
  if (siteLogin.data?.token) {
    exec(`DELETE FROM project_members WHERE project_id = ${PID}
          AND user_id = (SELECT id FROM users WHERE email = 'site@hbg.com' LIMIT 1)`);
    const denied = await api(siteLogin.data.token, `/api/projects/${PID}/data-quality`);
    ok('non-member gets 404', denied.status === 404, `status=${denied.status}`);
  } else {
    ok('site account available for access check', false, 'login failed');
  }
  const missing = await api(T, '/api/projects/999999999/data-quality');
  ok('missing project gets 404', missing.status === 404, `status=${missing.status}`);
} finally {
  cleanup();
}

console.log(fail ? `\n${fail} FAILURE(S)` : '\nALL PASS');
process.exit(fail ? 1 : 0);
