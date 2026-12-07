import '../tools/require-test-target.mjs';
// UAT Pha 10 ở mức KỸ THUẬT — không thay UAT nghiệp vụ của người dùng.
//
// Bài này dựng một dự án riêng trên scratch DB rồi chứng minh bằng máy:
//   · 8 vai trò đăng nhập được (admin, CEO, PM, PMO, site, technical, procurement, accounting);
//   · panel "Chất lượng dữ liệu" trả đủ 7 nhóm, đúng deep-link từng nhóm;
//   · quyền đọc theo ma trận hiện hành: thành viên 200, người ngoài dự án 404;
//   · một luồng nghiệp vụ tối thiểu cho mỗi nhóm vai trò.
// Ký UAT và đánh giá nghiệp vụ vẫn phải làm tay.
//
// Chạy: node scripts/with-test-db.mjs --task T95U -- node tests/e2e/uat-phase10.mjs
import bcrypt from 'bcryptjs';
import { psqlQuery, apiBase } from '../tools/env.mjs';

const BASE = apiBase();
let pass = 0;
let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`  PASS — ${name}${detail ? `: ${detail}` : ''}`); }
  else { fail += 1; console.log(`  FAIL — ${name}${detail ? `: ${detail}` : ''}`); }
};
const section = (title) => console.log(`\n# ${title}`);

const exec = (sql) => psqlQuery(sql);
const one = (sql) => exec(sql).split('\n')[0];

async function api(token, path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(BASE + path, { ...opts, headers });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text.slice(0, 300); }
  return { status: res.status, data };
}

const post = (token, path, body) => api(token, path, { method: 'POST', body: JSON.stringify(body) });

const stamp = Date.now();
const PROJECT_CODE = `UAT-P10-${stamp}`;
const VENDOR_CODE = `UAT-V-${stamp}`;
const MR_CODE = `UAT-MR-${stamp}`;

// 8 vai trò UAT. `admin@hbg.com` do init.js tạo; 7 vai còn lại do fixture
// tổng hợp tạo (và bài này tự bảo đảm chúng tồn tại để chạy được cả trên DB
// chỉ có tenant + admin).
const PERSONAS = [
  ['admin', 'admin@hbg.com', 'admin', false],
  ['ceo', 'ceo@hbg.com', 'pmo', true],
  ['pm', 'pm@hbg.com', 'pm', false],
  ['pmo', 'pmo@hbg.com', 'pmo', false],
  ['site', 'site@hbg.com', 'site', false],
  ['technical', 'technical@hbg.com', 'technical', false],
  ['procurement', 'procurement@hbg.com', 'procurement', false],
  ['accounting', 'accounting@hbg.com', 'accounting', false],
];

let PID = null;
let cleaned = false;
// Chỉ những tài khoản do CHÍNH bài này tạo mới được xoá khi dọn; tài khoản
// fixture có sẵn của harness không phải rác của bài.
const createdEmails = [];
const cleanupSql = () => `
DELETE FROM ncr_actions WHERE ncr_id IN (SELECT id FROM ncrs WHERE project_id = ${PID});
DELETE FROM ncrs WHERE project_id = ${PID};
DELETE FROM goods_receipt_lines WHERE goods_receipt_id IN (SELECT id FROM goods_receipts WHERE project_id = ${PID});
DELETE FROM goods_receipts WHERE project_id = ${PID};
DELETE FROM purchase_order_lines WHERE purchase_order_id IN (SELECT id FROM purchase_orders WHERE project_id = ${PID});
DELETE FROM purchase_orders WHERE project_id = ${PID};
DELETE FROM material_request_lines WHERE material_request_id IN (SELECT id FROM material_requests WHERE project_id = ${PID});
DELETE FROM material_requests WHERE project_id = ${PID};
DELETE FROM submittal_reviews WHERE revision_id IN (SELECT r.id FROM submittal_revisions r JOIN submittals s ON s.id = r.submittal_id WHERE s.project_id = ${PID});
DELETE FROM submittal_revisions WHERE submittal_id IN (SELECT id FROM submittals WHERE project_id = ${PID});
DELETE FROM submittals WHERE project_id = ${PID};
DELETE FROM daily_work_items WHERE daily_report_id IN (SELECT id FROM daily_reports WHERE project_id = ${PID});
DELETE FROM daily_materials WHERE daily_report_id IN (SELECT id FROM daily_reports WHERE project_id = ${PID});
DELETE FROM daily_manpower WHERE daily_report_id IN (SELECT id FROM daily_reports WHERE project_id = ${PID});
DELETE FROM daily_reports WHERE project_id = ${PID};
DELETE FROM progress_entries WHERE project_id = ${PID};
DELETE FROM boq_items WHERE project_id = ${PID};
DELETE FROM qa_inspections WHERE project_id = ${PID};
DELETE FROM project_members WHERE project_id = ${PID};
DELETE FROM zones WHERE project_id = ${PID};
DELETE FROM vendors WHERE code = '${VENDOR_CODE}';
DELETE FROM projects WHERE id = ${PID};
`;
const cleanup = (label = 'uat-phase10') => {
  if (cleaned || (!PID && !createdEmails.length)) return;
  cleaned = true;
  try {
    if (PID) exec(cleanupSql());
    if (createdEmails.length) {
      exec(`DELETE FROM users WHERE tenant_id = (SELECT id FROM tenants ORDER BY id LIMIT 1)
            AND email IN (${createdEmails.map((e) => `'${e}'`).join(', ')})`);
    }
  } catch (e) { console.error(`[cleanup:${label}] ${e.message}`); }
};
process.on('exit', () => cleanup('exit'));

try {
  // ---------------------------------------------------------------------------
  section('Tài khoản 8 vai trò');
  // ---------------------------------------------------------------------------
  const hash = await bcrypt.hash('admin123', 10);
  const tenantId = one('SELECT id FROM tenants ORDER BY id LIMIT 1');
  ok('có tenant bootstrap', /^\d+$/.test(tenantId), `tenant=${tenantId}`);
  const adminExists = Number(one(`SELECT count(*) FROM users WHERE tenant_id = ${tenantId} AND email = 'admin@hbg.com'`));
  ok('có tài khoản admin bootstrap', adminExists === 1, `count=${adminExists}`);
  for (const [key, email, role, isCeo] of PERSONAS.slice(1)) {
    const n = Number(one(`SELECT count(*) FROM users WHERE tenant_id = ${tenantId} AND email = '${email}'`));
    if (!n) {
      exec(`INSERT INTO users (tenant_id, email, name, role, is_ceo, password_hash)
            VALUES (${tenantId}, '${email}', '${key} (uat)', '${role}', ${isCeo ? 1 : 0}, '${hash}')`);
      createdEmails.push(email);
    }
  }
  ok('đủ 8 tài khoản vai trò', PERSONAS.every(([, email]) =>
    Number(one(`SELECT count(*) FROM users WHERE tenant_id = ${tenantId} AND email = '${email}'`)) === 1));

  const tokens = {};
  for (const [key, email] of PERSONAS) {
    const login = await post(null, '/api/auth/login', { email, password: 'admin123' });
    tokens[key] = login.data?.token || null;
    ok(`đăng nhập ${key}`, !!tokens[key], `status=${login.status}${tokens[key] ? '' : ` body=${JSON.stringify(login.data).slice(0, 200)}`}`);
  }

  // ---------------------------------------------------------------------------
  section('Dự án sạch + zone + membership');
  // ---------------------------------------------------------------------------
  const created = tokens.admin
    ? await post(tokens.admin, '/api/projects', { code: PROJECT_CODE, name_vi: 'UAT Pha 10 (test)' })
    : { status: 0, data: null };
  PID = created.data?.id || null;
  ok('tạo dự án sạch', created.status === 200 || created.status === 201, `status=${created.status} id=${PID}${PID ? '' : ` body=${JSON.stringify(created.data).slice(0, 300)}`}`);

  if (PID) {
    const pmId = one(`SELECT id FROM users WHERE tenant_id = ${tenantId} AND email = 'pm@hbg.com'`);
    // PM thấy dự án qua `pm_user_id` (scope 'own'), không cần membership.
    exec(`UPDATE projects SET pm_user_id = ${pmId} WHERE id = ${PID}`);
    exec(`INSERT INTO zones (project_id, code, name_en) VALUES (${PID}, 'UAT-Z1', 'UAT Zone')`);
    const zoneId = Number(one(`SELECT id FROM zones WHERE project_id = ${PID} AND code = 'UAT-Z1'`));
    ok('có zone thuộc dự án', Number.isInteger(zoneId) && zoneId > 0, `zone=${zoneId}`);
    // PMO/site/technical/procurement là thành viên; accounting CỐ Ý chưa, để
    // khẳng định 404 của người ngoài dự án trước khi thêm.
    for (const email of ['pmo@hbg.com', 'site@hbg.com', 'technical@hbg.com', 'procurement@hbg.com']) {
      exec(`INSERT INTO project_members (project_id, user_id)
            SELECT ${PID}, id FROM users WHERE tenant_id = ${tenantId} AND email = '${email}'
            ON CONFLICT DO NOTHING`);
    }
  }

  // ---------------------------------------------------------------------------
  section('Dữ liệu đủ 7 nhóm chất lượng dữ liệu');
  // ---------------------------------------------------------------------------
  if (PID) {
    const adminId = one(`SELECT id FROM users WHERE tenant_id = ${tenantId} AND email = 'admin@hbg.com'`);
    const zoneId = Number(one(`SELECT id FROM zones WHERE project_id = ${PID} AND code = 'UAT-Z1'`));
    // BOQ: 2 dòng thiếu đơn giá, 1 dòng thiếu khối lượng.
    exec(`INSERT INTO boq_items (tenant_id, project_id, code, description_vi, contract_qty, unit_rate, created_by)
          SELECT p.tenant_id, p.id, 'UAT-BOQ-P' || g, 'UAT thieu don gia ' || g, 10, NULL, ${adminId}
            FROM projects p, generate_series(1, 2) g WHERE p.id = ${PID}`);
    exec(`INSERT INTO boq_items (tenant_id, project_id, code, description_vi, contract_qty, unit_rate, created_by)
          SELECT p.tenant_id, p.id, 'UAT-BOQ-Q1', 'UAT thieu khoi luong', NULL, 5, ${adminId}
            FROM projects p WHERE p.id = ${PID}`);
    // Khối lượng chờ duyệt.
    exec(`INSERT INTO progress_entries (tenant_id, project_id, boq_item_id, entry_date, qty, status, created_by)
          SELECT p.tenant_id, p.id, b.id, CURRENT_DATE - 2, 1, 'DRAFT', ${adminId}
            FROM projects p JOIN boq_items b ON b.project_id = p.id AND b.code = 'UAT-BOQ-P1'
           WHERE p.id = ${PID}`);
    // Hồ sơ đã trình quá mốc 14 ngày.
    exec(`INSERT INTO submittals (tenant_id, project_id, type, code, title_vi, status, submitted_at, created_by)
          SELECT p.tenant_id, p.id, 'SHOP_DRAWING', 'UAT-SUB-1', 'UAT ho so tre', 'SUBMITTED', now() - interval '20 days', ${adminId}
            FROM projects p WHERE p.id = ${PID}`);
    // PO đã phát hành, quá hạn giao, còn dòng chưa nhận.
    exec(`INSERT INTO vendors (tenant_id, code, name, status)
          SELECT tenant_id, '${VENDOR_CODE}', 'UAT Vendor', 'ACTIVE' FROM projects WHERE id = ${PID}`);
    exec(`INSERT INTO purchase_orders (tenant_id, project_id, vendor_id, code, order_date, expected_date, status, created_by)
          SELECT p.tenant_id, p.id, (SELECT id FROM vendors WHERE code = '${VENDOR_CODE}' AND tenant_id = p.tenant_id),
                 'UAT-PO-1', CURRENT_DATE - 10, CURRENT_DATE - 5, 'ISSUED', ${adminId}
            FROM projects p WHERE p.id = ${PID}`);
    exec(`INSERT INTO purchase_order_lines (tenant_id, purchase_order_id, material_code, name_vi, qty)
          SELECT p.tenant_id, po.id, 'UAT-M1', 'UAT vat tu tre', 3
            FROM projects p JOIN purchase_orders po ON po.project_id = p.id AND po.code = 'UAT-PO-1'
           WHERE p.id = ${PID}`);
    // NCR quá hạn + nghiệm thu FAILED chưa lập NCR.
    exec(`INSERT INTO ncrs (tenant_id, project_id, code, title_vi, status, due_date, created_by)
          SELECT p.tenant_id, p.id, 'UAT-NCR-1', 'UAT NCR tre', 'OPEN', CURRENT_DATE - 4, ${adminId}
            FROM projects p WHERE p.id = ${PID}`);
    exec(`INSERT INTO qa_inspections (tenant_id, project_id, zone_id, code, title_vi, status, inspected_at, created_by)
          SELECT p.tenant_id, p.id, ${zoneId}, 'UAT-QA-1', 'UAT nghiem thu hong', 'FAILED', CURRENT_DATE - 1, ${adminId}
            FROM projects p WHERE p.id = ${PID}`);
    ok('seed 7 nhóm xong', true);
  }

  // ---------------------------------------------------------------------------
  section('Panel chất lượng dữ liệu + quyền đọc');
  // ---------------------------------------------------------------------------
  const EXPECTED = {
    boq_missing_price: { screen: '/hq/construction', entity: 'boq=', count: 2 },
    boq_missing_qty: { screen: '/hq/construction', entity: 'boq=', count: 1 },
    progress_unverified: { screen: '/hq/construction', entity: 'entry=', count: 1 },
    submittal_overdue: { screen: '/hq/submittals', entity: 'submittal=', count: 1 },
    po_overdue: { screen: '/hq/procurement', entity: 'po=', count: 1 },
    ncr_overdue: { screen: '/hq/quality', entity: 'ncr=', count: 1 },
    failed_inspection_no_ncr: { screen: '/hq/quality', entity: 'inspection=', count: 1 },
  };
  const EXPECTED_TOTAL = Object.values(EXPECTED).reduce((sum, g) => sum + g.count, 0);

  let adminBody = null;
  if (PID) {
    const admin = await api(tokens.admin, `/api/projects/${PID}/data-quality`);
    adminBody = admin.data;
    ok('admin đọc data-quality 200', admin.status === 200, `status=${admin.status}`);
    const groups = Array.isArray(admin.data?.actions?.groups) ? admin.data.actions.groups : [];
    const byKey = Object.fromEntries(groups.map((g) => [g.key, g]));
    ok('admin thấy đủ 7 nhóm', Object.keys(EXPECTED).every((key) => byKey[key]), `groups=${groups.map((g) => g.key).join(',')}`);
    ok('tổng việc khớp dữ liệu dựng', admin.data?.actions?.total === EXPECTED_TOTAL, `total=${admin.data?.actions?.total} mong đợi=${EXPECTED_TOTAL}`);
    ok('giữ khối data_quality cũ', typeof admin.data?.dataset_scope === 'string', `scope=${admin.data?.dataset_scope}`);
    for (const [key, want] of Object.entries(EXPECTED)) {
      ok(`${key} count`, byKey[key]?.count === want.count, `count=${byKey[key]?.count}`);
    }

    const ceo = await api(tokens.ceo, `/api/projects/${PID}/data-quality`);
    ok('CEO đọc 200 và đủ 7 nhóm', ceo.status === 200 && ceo.data?.actions?.groups?.length === 7, `status=${ceo.status} groups=${ceo.data?.actions?.groups?.length}`);

    const pm = await api(tokens.pm, `/api/projects/${PID}/data-quality`);
    ok('PM thấy dự án mình (pm_user_id)', pm.status === 200, `status=${pm.status}`);

    // Người ngoài dự án: accounting chưa là thành viên → 404, không phải 403.
    const outsider = await api(tokens.accounting, `/api/projects/${PID}/data-quality`);
    ok('vai trò ngoài dự án nhận 404', outsider.status === 404, `status=${outsider.status}`);
    exec(`INSERT INTO project_members (project_id, user_id)
          SELECT ${PID}, id FROM users WHERE tenant_id = ${tenantId} AND email = 'accounting@hbg.com'
          ON CONFLICT DO NOTHING`);

    for (const key of ['pmo', 'site', 'technical', 'procurement', 'accounting']) {
      const res = await api(tokens[key], `/api/projects/${PID}/data-quality`);
      ok(`thành viên ${key} đọc 200`, res.status === 200, `status=${res.status}`);
    }

    // Deep-link từng nhóm + từng dòng.
    for (const [key, want] of Object.entries(EXPECTED)) {
      const group = byKey[key];
      ok(`${key} deep-link màn`, !!group && group.href.includes(want.screen) && group.href.includes(`project=${PID}`), group?.href);
      ok(`${key} deep-link dòng`, !!group && group.items.length > 0
        && group.items.every((i) => i.href.includes(want.screen) && i.href.includes(`project=${PID}`) && i.href.includes(want.entity)));
    }

    // `count` toàn dự án không phụ thuộc `?limit=`, `items` thì bị kẹp.
    const limited = await api(tokens.admin, `/api/projects/${PID}/data-quality?limit=1`);
    const limitedBoq = (limited.data?.actions?.groups || []).find((g) => g.key === 'boq_missing_price');
    ok('count độc lập limit, items bị kẹp', limitedBoq?.count === 2 && limitedBoq?.items?.length === 1,
      `count=${limitedBoq?.count} items=${limitedBoq?.items?.length}`);
  }

  // ---------------------------------------------------------------------------
  section('Luồng nghiệp vụ tối thiểu theo vai trò');
  // ---------------------------------------------------------------------------
  if (PID) {
    // PMO: màn "Cần xử lý".
    const attention = await api(tokens.pmo, `/api/jobs/attention?project_id=${PID}`);
    ok('PMO xem Cần xử lý', attention.status === 200 && attention.data?.project_id === PID
      && Array.isArray(attention.data?.groups), `status=${attention.status} groups=${attention.data?.groups?.length}`);

    // Site: tạo báo cáo ngày (ghi dấu vết để đếm toàn cục sau khi dọn).
    const daily = await post(tokens.site, `/api/projects/${PID}/daily-reports`, {
      report_date: new Date().toISOString().slice(0, 10),
      notes: `UAT-P10 ${stamp}`,
    });
    ok('site tạo báo cáo ngày', daily.status === 200 && daily.data?.id, `status=${daily.status} id=${daily.data?.id}`);

    // Procurement: tạo yêu cầu vật tư.
    const mr = await post(tokens.procurement, `/api/projects/${PID}/procurement/material-requests`, {
      code: MR_CODE,
      priority: 'NORMAL',
      lines: [{ material_code: 'UAT-M1', name_vi: 'UAT vat tu', unit: 'cai', qty: 2 }],
    });
    ok('procurement tạo MR', mr.status === 201 && mr.data?.code === MR_CODE, `status=${mr.status} code=${mr.data?.code}`);

    // Accounting: xem danh sách thanh toán của dự án.
    const payments = await api(tokens.accounting, `/api/projects/${PID}/payments`);
    ok('accounting xem thanh toán', payments.status === 200 && Array.isArray(payments.data), `status=${payments.status}`);

    // Technical: tạo hồ sơ submittal.
    const submittal = await post(tokens.technical, `/api/projects/${PID}/submittals`, {
      code: `UAT-SUB-${stamp}`,
      type: 'SHOP_DRAWING',
      title_vi: 'UAT ho so technical',
    });
    ok('technical tạo hồ sơ', submittal.status === 201 && submittal.data?.id, `status=${submittal.status} id=${submittal.data?.id}`);
  }
} catch (e) {
  ok('không có lỗi ngoài dự kiến', false, e.message);
} finally {
  cleanup('finally');
}

// ---------------------------------------------------------------------------
section('Đếm toàn cục sau khi dọn (chỉ đọc, cùng kênh owner)');
// ---------------------------------------------------------------------------
// Đếm theo TIỀN TỐ dấu vết của bài, không theo id cụ thể: bắt được rác của
// chính lần chạy này lẫn lần chạy trước trên cùng một DB. Dùng lại `psqlQuery`
// (kênh owner bài đang dùng) chứ không mở pool mới.
const residueRows = exec(`
  SELECT 'projects', count(*) FROM projects WHERE code LIKE 'UAT-P10-%'
  UNION ALL SELECT 'zones', count(*) FROM zones WHERE code = 'UAT-Z1'
  UNION ALL SELECT 'boq_items', count(*) FROM boq_items WHERE code LIKE 'UAT-BOQ-%'
  UNION ALL SELECT 'progress_entries', count(*) FROM progress_entries pe JOIN boq_items b ON b.id = pe.boq_item_id WHERE b.code LIKE 'UAT-BOQ-%'
  UNION ALL SELECT 'submittals', count(*) FROM submittals WHERE code LIKE 'UAT-SUB-%'
  UNION ALL SELECT 'purchase_orders', count(*) FROM purchase_orders WHERE code LIKE 'UAT-PO-%'
  UNION ALL SELECT 'vendors', count(*) FROM vendors WHERE code LIKE 'UAT-V-%'
  UNION ALL SELECT 'material_requests', count(*) FROM material_requests WHERE code LIKE 'UAT-MR-%'
  UNION ALL SELECT 'ncrs', count(*) FROM ncrs WHERE code LIKE 'UAT-NCR-%'
  UNION ALL SELECT 'qa_inspections', count(*) FROM qa_inspections WHERE code LIKE 'UAT-QA-%'
  UNION ALL SELECT 'daily_reports', count(*) FROM daily_reports WHERE notes LIKE 'UAT-P10 %'
`);
const residue = Object.fromEntries(residueRows.split('\n').filter(Boolean).map((line) => {
  const i = line.indexOf('|');
  return [line.slice(0, i), Number(line.slice(i + 1))];
}));
if (createdEmails.length) {
  residue.uat_users = Number(exec(`SELECT count(*) FROM users
    WHERE tenant_id = (SELECT id FROM tenants ORDER BY id LIMIT 1)
      AND email IN (${createdEmails.map((e) => `'${e}'`).join(', ')})`));
}
const leftover = Object.entries(residue).filter(([, n]) => n > 0).map(([k, n]) => `${k}=${n}`).join(', ');
ok('không còn rác sau khi dọn (đếm toàn cục)', leftover === '',
  leftover || Object.keys(residue).map((k) => `${k}=0`).join(', '));

console.log(`\n${fail ? `${fail} FAILURE(S)` : 'ALL PASS'} — ${pass} pass, ${fail} fail`);
console.log('UAT kỹ thuật KHÔNG thay thế UAT nghiệp vụ: ký checklist và đánh giá nghiệp vụ vẫn phải làm tay.');
process.exitCode = fail ? 1 : 0;
