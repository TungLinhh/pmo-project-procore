import '../tools/require-test-target.mjs';
// UI cho panel "Chất lượng dữ liệu" (Pha 10) trên trình duyệt thật.
//
// Bài API đã có riêng (`data-quality.mjs`, `uat-phase10.mjs`). Bài này CHỈ kiểm
// giao diện: panel có render, đủ 7 hàng nhóm, số đếm khớp API, deep-link mang
// đúng dự án và bấm vào đi đúng route, trạng thái sạch, và VI/EN đổi nhãn thật
// (không bị đóng băng ở cấp module). Bám `data-testid` + `href`, không bám nhãn.
//
// Chạy (harness dựng DB + build frontend + server):
//   node scripts/with-test-db.mjs --task T95 --ui -- node tests/e2e/data-quality-ui.mjs
import { chromium } from 'playwright';
import { psqlQuery, apiBase } from '../tools/env.mjs';

const BASE = apiBase();
let pass = 0;
let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`  PASS — ${name}${detail ? `: ${detail}` : ''}`); }
  else { fail += 1; console.log(`  FAIL — ${name}${detail ? `: got ${detail}` : ''}`); }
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
const PROJECT_CODE = `DQUI-${stamp}`;
const CLEAN_CODE = `DQUI-CLEAN-${stamp}`;
const VENDOR_CODE = `DQUI-V-${stamp}`;

let PID = null;
let CLEAN_PID = null;
let cleaned = false;

const cleanupProject = (id) => `
DELETE FROM ncr_actions WHERE ncr_id IN (SELECT id FROM ncrs WHERE project_id = ${id});
DELETE FROM ncrs WHERE project_id = ${id};
DELETE FROM goods_receipt_lines WHERE goods_receipt_id IN (SELECT id FROM goods_receipts WHERE project_id = ${id});
DELETE FROM goods_receipts WHERE project_id = ${id};
DELETE FROM purchase_order_lines WHERE purchase_order_id IN (SELECT id FROM purchase_orders WHERE project_id = ${id});
DELETE FROM purchase_orders WHERE project_id = ${id};
DELETE FROM material_request_lines WHERE material_request_id IN (SELECT id FROM material_requests WHERE project_id = ${id});
DELETE FROM material_requests WHERE project_id = ${id};
DELETE FROM submittal_reviews WHERE revision_id IN (SELECT r.id FROM submittal_revisions r JOIN submittals s ON s.id = r.submittal_id WHERE s.project_id = ${id});
DELETE FROM submittal_revisions WHERE submittal_id IN (SELECT id FROM submittals WHERE project_id = ${id});
DELETE FROM submittals WHERE project_id = ${id};
DELETE FROM daily_work_items WHERE daily_report_id IN (SELECT id FROM daily_reports WHERE project_id = ${id});
DELETE FROM daily_materials WHERE daily_report_id IN (SELECT id FROM daily_reports WHERE project_id = ${id});
DELETE FROM daily_manpower WHERE daily_report_id IN (SELECT id FROM daily_reports WHERE project_id = ${id});
DELETE FROM daily_reports WHERE project_id = ${id};
DELETE FROM progress_entries WHERE project_id = ${id};
DELETE FROM boq_items WHERE project_id = ${id};
DELETE FROM qa_inspections WHERE project_id = ${id};
DELETE FROM project_members WHERE project_id = ${id};
DELETE FROM zones WHERE project_id = ${id};
DELETE FROM projects WHERE id = ${id};
`;

const cleanup = (label = 'data-quality-ui') => {
  if (cleaned || (!PID && !CLEAN_PID)) return;
  cleaned = true;
  try {
    if (PID) exec(cleanupProject(PID));
    if (CLEAN_PID) exec(cleanupProject(CLEAN_PID));
    exec(`DELETE FROM vendors WHERE code = '${VENDOR_CODE}'`);
  } catch (e) { console.error(`[cleanup:${label}] ${e.message}`); }
};
process.on('exit', () => cleanup('exit'));

let browser;
try {
  // -------------------------------------------------------------------------
  section('Dựng dữ liệu');
  // -------------------------------------------------------------------------
  const login = await post(null, '/api/auth/login', { email: 'admin@hbg.com', password: 'admin123' });
  const TOKEN = login.data?.token || null;
  const USER = login.data?.user || null;
  ok('đăng nhập admin', !!TOKEN, `status=${login.status}`);

  const created = TOKEN
    ? await post(TOKEN, '/api/projects', { code: PROJECT_CODE, name_vi: 'UI chất lượng dữ liệu' })
    : { status: 0, data: null };
  PID = created.data?.id || null;
  ok('tạo dự án có dữ liệu', !!PID, `status=${created.status} id=${PID}`);

  const clean = TOKEN
    ? await post(TOKEN, '/api/projects', { code: CLEAN_CODE, name_vi: 'UI chất lượng dữ liệu (sạch)' })
    : { status: 0, data: null };
  CLEAN_PID = clean.data?.id || null;
  ok('tạo dự án sạch', !!CLEAN_PID, `status=${clean.status} id=${CLEAN_PID}`);

  if (PID) {
    const tenantId = one('SELECT tenant_id FROM projects WHERE id = ' + PID);
    const adminId = one(`SELECT id FROM users WHERE tenant_id = ${tenantId} AND email = 'admin@hbg.com'`);
    exec(`INSERT INTO zones (project_id, code, name_en) VALUES (${PID}, 'DQUI-Z1', 'UI zone')`);
    const zoneId = Number(one(`SELECT id FROM zones WHERE project_id = ${PID} AND code = 'DQUI-Z1'`));
    // BOQ: 2 thiếu đơn giá + 1 thiếu khối lượng.
    exec(`INSERT INTO boq_items (tenant_id, project_id, code, description_vi, contract_qty, unit_rate, created_by)
          SELECT p.tenant_id, p.id, 'DQUI-BOQ-P' || g, 'UI thieu don gia ' || g, 10, NULL, ${adminId}
            FROM projects p, generate_series(1, 2) g WHERE p.id = ${PID}`);
    exec(`INSERT INTO boq_items (tenant_id, project_id, code, description_vi, contract_qty, unit_rate, created_by)
          SELECT p.tenant_id, p.id, 'DQUI-BOQ-Q1', 'UI thieu khoi luong', NULL, 5, ${adminId}
            FROM projects p WHERE p.id = ${PID}`);
    exec(`INSERT INTO progress_entries (tenant_id, project_id, boq_item_id, entry_date, qty, status, created_by)
          SELECT p.tenant_id, p.id, b.id, CURRENT_DATE - 2, 1, 'DRAFT', ${adminId}
            FROM projects p JOIN boq_items b ON b.project_id = p.id AND b.code = 'DQUI-BOQ-P1'
           WHERE p.id = ${PID}`);
    exec(`INSERT INTO submittals (tenant_id, project_id, type, code, title_vi, status, submitted_at, created_by)
          SELECT p.tenant_id, p.id, 'SHOP_DRAWING', 'DQUI-SUB-1', 'UI ho so tre', 'SUBMITTED', now() - interval '20 days', ${adminId}
            FROM projects p WHERE p.id = ${PID}`);
    exec(`INSERT INTO vendors (tenant_id, code, name, status)
          SELECT tenant_id, '${VENDOR_CODE}', 'UI Vendor', 'ACTIVE' FROM projects WHERE id = ${PID}`);
    exec(`INSERT INTO purchase_orders (tenant_id, project_id, vendor_id, code, order_date, expected_date, status, created_by)
          SELECT p.tenant_id, p.id, (SELECT id FROM vendors WHERE code = '${VENDOR_CODE}' AND tenant_id = p.tenant_id),
                 'DQUI-PO-1', CURRENT_DATE - 10, CURRENT_DATE - 5, 'ISSUED', ${adminId}
            FROM projects p WHERE p.id = ${PID}`);
    exec(`INSERT INTO purchase_order_lines (tenant_id, purchase_order_id, material_code, name_vi, qty)
          SELECT p.tenant_id, po.id, 'DQUI-M1', 'UI vat tu tre', 3
            FROM projects p JOIN purchase_orders po ON po.project_id = p.id AND po.code = 'DQUI-PO-1'
           WHERE p.id = ${PID}`);
    exec(`INSERT INTO ncrs (tenant_id, project_id, code, title_vi, status, due_date, created_by)
          SELECT p.tenant_id, p.id, 'DQUI-NCR-1', 'UI NCR tre', 'OPEN', CURRENT_DATE - 4, ${adminId}
            FROM projects p WHERE p.id = ${PID}`);
    exec(`INSERT INTO qa_inspections (tenant_id, project_id, zone_id, code, title_vi, status, inspected_at, created_by)
          SELECT p.tenant_id, p.id, ${zoneId}, 'DQUI-QA-1', 'UI nghiem thu hong', 'FAILED', CURRENT_DATE - 1, ${adminId}
            FROM projects p WHERE p.id = ${PID}`);
    ok('seed đủ dữ liệu 7 nhóm', true);
  }

  // Kỳ vọng lấy từ API, không chép tay số đếm.
  const apiDq = PID ? await api(TOKEN, `/api/projects/${PID}/data-quality?limit=3`) : { status: 0, data: null };
  const expectedGroups = apiDq.data?.actions?.groups || [];
  const expectedByKey = Object.fromEntries(expectedGroups.map((g) => [g.key, g]));
  ok('API có đủ 7 nhóm (tiền đề)', expectedGroups.length === 7, `groups=${expectedGroups.map((g) => g.key).join(',')}`);

  // -------------------------------------------------------------------------
  section('Panel trên trình duyệt');
  // -------------------------------------------------------------------------
  browser = await chromium.launch();
  const context = await browser.newContext();
  const consoleErrors = [];
  const page = await context.newPage();
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
  if (TOKEN) {
    await context.addInitScript((session) => {
      localStorage.setItem('pmo_token', session.token);
      localStorage.setItem('pmo_user', JSON.stringify(session.user));
      localStorage.setItem('pmo_lang', 'vi');
    }, { token: TOKEN, user: USER });
  }

  const visit = async (id) => {
    await page.goto(`${BASE}/hq/projects/${id}`);
    await page.getByTestId('data-quality-panel').waitFor({ timeout: 20000 });
  };

  if (PID) {
    await visit(PID);
    ok('panel chất lượng dữ liệu hiện', await page.getByTestId('data-quality-panel').isVisible());
    await page.getByTestId('dq-group').first().waitFor();
    const rows = page.getByTestId('dq-group');
    const rowCount = await rows.count();
    ok('render đủ 7 hàng nhóm', rowCount === 7, `${rowCount} hàng`);
    ok('không hiện trạng thái rỗng khi có việc', (await page.getByTestId('dq-empty').count()) === 0);

    // Số đếm trên từng hàng khớp API.
    const domCounts = {};
    for (let i = 0; i < rowCount; i += 1) {
      const row = rows.nth(i);
      domCounts[await row.getAttribute('data-key')] = Number((await row.locator('.badge').first().innerText()).trim());
    }
    for (const key of Object.keys(expectedByKey)) {
      ok(`số đếm ${key} khớp API`, domCounts[key] === expectedByKey[key].count,
        `DOM=${domCounts[key]} API=${expectedByKey[key].count}`);
    }

    // href đúng màn + đúng dự án, rồi bấm thật và kiểm URL.
    for (const group of expectedGroups) {
      const expectedPath = group.href.split('?')[0];
      const link = page.locator(`[data-testid="dq-group"][data-key="${group.key}"] a`).first();
      const href = await link.getAttribute('href');
      const url = new URL(href, BASE);
      ok(`${group.key} href đúng màn + dự án`, url.pathname === expectedPath && url.searchParams.get('project') === String(PID),
        `href=${href}`);
      // Sidebar mở rộng khi rê chuột vào và che link; đưa chuột ra vùng nội dung
      // rồi chờ nó thu lại trước khi bấm thật.
      await page.mouse.move(1000, 300);
      await page.waitForFunction(() => !document.querySelector('aside.shell-sidebar')?.classList.contains('hovering'));
      await link.click();
      await page.waitForURL((u) => new URL(u).pathname === expectedPath, { timeout: 20000 });
      const after = new URL(page.url());
      ok(`${group.key} bấm vào điều hướng đúng`, after.pathname === expectedPath && after.searchParams.get('project') === String(PID),
        `url=${after.pathname}?${after.searchParams.toString()}`);
      await page.goto(`${BASE}/hq/projects/${PID}`);
      await page.getByTestId('data-quality-panel').waitFor({ timeout: 20000 });
    }

    // Đổi ngôn ngữ: nhãn phải đổi, đổi qua lại vẫn đổi (không đóng băng).
    const panelTitle = () => page.locator('[data-testid="data-quality-panel"] .section-title').innerText();
    const groupLabel = () => page.locator('[data-testid="dq-group"][data-key="boq_missing_price"] a strong').innerText();
    const toggle = page.locator('.shell-header-right button').filter({ hasText: /^(EN|VI)$/ });
    const viTitle = await panelTitle();
    const viLabel = await groupLabel();
    ok('mặc định VI', (await page.evaluate(() => document.documentElement.lang)) === 'vi');
    await toggle.click();
    await page.waitForFunction(([titleSel, oldTitle, labelSel, oldLabel]) => (
      document.querySelector(titleSel)?.textContent !== oldTitle
      && document.querySelector(labelSel)?.textContent !== oldLabel
    ), [
      '[data-testid="data-quality-panel"] .section-title', viTitle,
      '[data-testid="dq-group"][data-key="boq_missing_price"] a strong', viLabel,
    ]);
    const enTitle = await panelTitle();
    const enLabel = await groupLabel();
    ok('EN đổi nhãn panel (không đóng băng)', enTitle !== viTitle && enLabel !== viLabel, `VI="${viLabel}" EN="${enLabel}"`);
    ok('EN đổi document lang', (await page.evaluate(() => document.documentElement.lang)) === 'en');
    await toggle.click();
    await page.waitForFunction(([titleSel, oldTitle, labelSel, oldLabel]) => (
      document.querySelector(titleSel)?.textContent !== oldTitle
      && document.querySelector(labelSel)?.textContent !== oldLabel
    ), [
      '[data-testid="data-quality-panel"] .section-title', enTitle,
      '[data-testid="dq-group"][data-key="boq_missing_price"] a strong', enLabel,
    ]);
    ok('quay lại VI đổi nhãn tiếp', (await panelTitle()) === viTitle && (await groupLabel()) === viLabel,
      `title="${await panelTitle()}" label="${await groupLabel()}"`);

    // Dự án sạch: không có nhóm, hiện trạng thái rỗng (bám testid).
    await page.goto(`${BASE}/hq/projects/${CLEAN_PID}`);
    await page.getByTestId('data-quality-panel').waitFor({ timeout: 20000 });
    ok('dự án sạch hiện trạng thái không có vấn đề', await page.getByTestId('dq-empty').isVisible());
    ok('dự án sạch không có hàng nhóm', (await page.getByTestId('dq-group').count()) === 0);
  }

  ok('không có lỗi console trong lúc render', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' | '));
} catch (e) {
  ok('không có lỗi ngoài dự kiến', false, e.message);
} finally {
  cleanup('finally');
  await browser?.close();
}

// ---------------------------------------------------------------------------
section('Đếm toàn cục sau khi dọn (chỉ đọc, cùng kênh owner)');
// ---------------------------------------------------------------------------
// Đếm theo tiền tố dấu vết của bài để bắt rác của chính lần này lẫn lần trước.
const residueRows = exec(`
  SELECT 'projects', count(*) FROM projects WHERE code LIKE 'DQUI-%'
  UNION ALL SELECT 'zones', count(*) FROM zones WHERE code = 'DQUI-Z1'
  UNION ALL SELECT 'boq_items', count(*) FROM boq_items WHERE code LIKE 'DQUI-BOQ-%'
  UNION ALL SELECT 'progress_entries', count(*) FROM progress_entries pe JOIN boq_items b ON b.id = pe.boq_item_id WHERE b.code LIKE 'DQUI-BOQ-%'
  UNION ALL SELECT 'submittals', count(*) FROM submittals WHERE code LIKE 'DQUI-SUB-%'
  UNION ALL SELECT 'purchase_orders', count(*) FROM purchase_orders WHERE code LIKE 'DQUI-PO-%'
  UNION ALL SELECT 'vendors', count(*) FROM vendors WHERE code LIKE 'DQUI-V-%'
  UNION ALL SELECT 'ncrs', count(*) FROM ncrs WHERE code LIKE 'DQUI-NCR-%'
  UNION ALL SELECT 'qa_inspections', count(*) FROM qa_inspections WHERE code LIKE 'DQUI-QA-%'
`);
const residue = Object.fromEntries(residueRows.split('\n').filter(Boolean).map((line) => {
  const i = line.indexOf('|');
  return [line.slice(0, i), Number(line.slice(i + 1))];
}));
const leftover = Object.entries(residue).filter(([, n]) => n > 0).map(([k, n]) => `${k}=${n}`).join(', ');
ok('không còn rác sau khi dọn (đếm toàn cục)', leftover === '',
  leftover || Object.keys(residue).map((k) => `${k}=0`).join(', '));

console.log(`\n${fail ? `${fail} FAILURE(S)` : 'ALL PASS'} — ${pass} pass, ${fail} fail`);
console.log('UI xanh KHÔNG thay thế đánh giá nghiệp vụ bằng mắt của người dùng.');
process.exitCode = fail ? 1 : 0;
