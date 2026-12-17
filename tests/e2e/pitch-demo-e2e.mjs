import '../tools/require-test-target.mjs';
// End-to-end investor/competition pitch showcase verification:
// Seeds PITCH-2026 + clean PITCH-LIVE + 7-file multi-format pitch pack,
// drives Playwright through UploadWizard (Schema Profile + Step 4 Lineage + Pillar Links),
// AI Assistant (source_files + clickable citation ObjectDrawer + Lineage),
// CommandCenter ZoneMap, QA/RFI screens, full 0->4/4 pillar upload pipeline on PITCH-LIVE,
// and 4-eyes CTL-02 simulation apply -> rollback on an isolated scratch DB.
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { api, auth, loginAs, ok, summary } from './lib.mjs';
import { apiBase } from '../tools/env.mjs';

const BASE = apiBase();
const TMP_PACK = `/tmp/pitch-demo-pack-${Date.now()}`;
let browser = null;

try {
  // 1. Seed PITCH-2026 + PITCH-LIVE & generate isolated 7-file pack
  execFileSync('node', ['scripts/pitch-demo-setup.mjs', '--force', TMP_PACK], {
    env: { ...process.env },
    stdio: 'pipe',
  });
  ok(true, 'pitch-demo-setup.mjs --force seeded PITCH-2026 + PITCH-LIVE and generated 7 pack files');

  const ceoTok = await loginAs('ceo@hbg.com');
  const pmTok = await loginAs('pm@hbg.com');
  const pmoTok = await loginAs('pmo@hbg.com');
  const adminTok = await loginAs('admin@hbg.com');
  const techTok = await loginAs('technical@hbg.com');
  const procTok = await loginAs('procurement@hbg.com');
  const acctTok = await loginAs('accounting@hbg.com');
  const siteTok = await loginAs('site@hbg.com');
  ok(
    !!(ceoTok && pmTok && pmoTok && adminTok && techTok && procTok && acctTok && siteTok),
    'all 8 role accounts (ceo, pm, pmo, admin, technical, procurement, accounting, site) logged in',
  );

  const projs = await api('/api/projects', { headers: auth(ceoTok) });
  const list = Array.isArray(projs.data) ? projs.data : projs.data?.rows || [];
  const pitch = list.find((p) => p.code === 'PITCH-2026');
  const live = list.find((p) => p.code === 'PITCH-LIVE');
  ok(!!pitch?.id && !!live?.id, `PITCH-2026 (id=${pitch?.id}) and PITCH-LIVE (id=${live?.id}) present`);
  const PID = pitch.id;
  const LIVE_ID = live.id;

  // Verify PITCH-LIVE starts completely clean (0 rows across 4 pillars)
  const liveInitMetrics = await api(`/api/projects/${LIVE_ID}/metrics`, { headers: auth(ceoTok) });
  ok(
    liveInitMetrics.status === 200
      && (liveInitMetrics.data?.dashboard?.shop?.total || 0) === 0
      && (liveInitMetrics.data?.dashboard?.materials?.total || 0) === 0,
    `PITCH-LIVE starts empty before upload pipeline (shop=0, mat=0)`,
  );

  // 2. Playwright UI check: CEO CommandCenter/QA/RFI + AI Assistant Provenance + Admin UploadWizard
  browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const pageErrs = [];
  const api5xx = [];
  page.on('pageerror', (e) => pageErrs.push(e.message));
  page.on('response', (res) => {
    if (res.url().includes('/api/') && res.status() >= 500) {
      api5xx.push(`${res.status()} ${res.url()}`);
    }
  });

  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.fill('input[type="email"], input[type="text"]', 'ceo@hbg.com');
  await page.fill('input[type="password"]', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(1000);

  await page.goto(`${BASE}/hq`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  const hqHasPitch = await page.evaluate(() => /PITCH-2026|Saigon Horizon/i.test(document.body.innerText));
  ok(hqHasPitch, 'Control Center (/hq) surfaces PITCH-2026');

  await page.goto(`${BASE}/hq/command?project=${PID}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  const pitchRow = page.locator('tr', { hasText: 'PITCH-2026' }).first();
  if (await pitchRow.count()) {
    await pitchRow.click();
    await page.waitForTimeout(600);
  }
  const matBangBtn = page.locator('button', { hasText: /Mặt bằng/i }).first();
  if (await matBangBtn.count()) {
    await matBangBtn.click();
    await page.waitForTimeout(800);
  }
  const polygons = await page.locator('svg polygon').count();
  ok(polygons === 4, `CommandCenter ZoneMap renders 4 clickable polygons for PITCH-2026 (got ${polygons})`);

  await page.goto(`${BASE}/hq/quality?project=${PID}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  ok(await page.evaluate(() => /SH-QA-001/i.test(document.body.innerText)), '/hq/quality shows SH-QA-001');

  await page.goto(`${BASE}/hq/rfis?project=${PID}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  ok(await page.evaluate(() => /SH-RFI-001/i.test(document.body.innerText)), '/hq/rfis shows SH-RFI-001');

  // 2b) AI Assistant UI provenance check (source_files + clickable citation -> ObjectDrawer -> Lineage)
  await page.goto(`${BASE}/hq/assistant?project=${PID}`, { waitUntil: 'networkidle' });
  await page.locator('[data-testid="ai-question"]').waitFor();
  await page.locator('[data-testid="ai-model-off"]').check();
  await page.fill('[data-testid="ai-question"]', 'Dự án đang chậm ở đâu và vì sao?');
  await page.click('[data-testid="ai-ask"]');
  await page.locator('[data-testid="assistant-source-files"]').waitFor({ timeout: 10000 });
  const sourcePillsCount = await page.locator('[data-testid="assistant-source-files"] .source-file-pill').count();
  ok(sourcePillsCount >= 1, `/hq/assistant renders Verified Source Files card (pills=${sourcePillsCount})`);

  const firstCitBtn = page.locator('[data-testid="assistant-citation-btn"]').first();
  if (await firstCitBtn.count()) {
    await firstCitBtn.click();
    await page.locator('[data-testid="object-drawer"]').waitFor({ timeout: 8000 });
    await page.locator('[data-testid="object-drawer-lineage"]').waitFor({ timeout: 8000 });
    await page.locator('[data-testid="object-drawer-lineage"] [data-testid="lineage-view"]').waitFor({ timeout: 8000 });
    ok(true, 'clicking AI citation opens ObjectDrawer with Lineage graph');
    await page.click('[data-testid="object-drawer-close"]');
  } else {
    ok(false, 'expected at least 1 clickable assistant-citation-btn');
  }

  // Verify CEO never sees pillar-upload-btn on any of the 4 pillar pages
  for (const pillarPath of ['/hq/submittals', '/hq/procurement', '/hq/construction', '/hq/payment']) {
    await page.goto(`${BASE}${pillarPath}?project=${PID}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    const btnCount = await page.locator('[data-testid="pillar-upload-btn"]').count();
    ok(btnCount === 0, `CEO sees 0 pillar-upload-btn on ${pillarPath} (got ${btnCount})`);
  }

  // Verify Technical sees pillar-upload-btn on /hq/submittals
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.fill('input[type="email"], input[type="text"]', 'technical@hbg.com');
  await page.fill('input[type="password"]', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(800);
  await page.goto(`${BASE}/hq/submittals?project=${LIVE_ID}`, { waitUntil: 'networkidle' });
  await page.locator('[data-testid="pillar-upload-btn"]').waitFor({ timeout: 8000 });
  ok(true, 'TECHNICAL sees pillar-upload-btn on /hq/submittals');

  // Verify Procurement sees pillar-upload-btn on /hq/procurement
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.fill('input[type="email"], input[type="text"]', 'procurement@hbg.com');
  await page.fill('input[type="password"]', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(800);
  await page.goto(`${BASE}/hq/procurement?project=${LIVE_ID}`, { waitUntil: 'networkidle' });
  await page.locator('[data-testid="pillar-upload-btn"]').waitFor({ timeout: 8000 });
  ok(true, 'PROCUREMENT sees pillar-upload-btn on /hq/procurement');

  // Verify Accounting sees pillar-upload-btn on /hq/payment
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.fill('input[type="email"], input[type="text"]', 'accounting@hbg.com');
  await page.fill('input[type="password"]', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(800);
  await page.goto(`${BASE}/hq/payment?project=${LIVE_ID}`, { waitUntil: 'networkidle' });
  await page.locator('[data-testid="pillar-upload-btn"]').waitFor({ timeout: 8000 });
  ok(true, 'ACCOUNTING sees pillar-upload-btn on /hq/payment');

  // Verify Site navigates to /field/daily-report cleanly
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.fill('input[type="email"], input[type="text"]', 'site@hbg.com');
  await page.fill('input[type="password"]', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(800);
  await page.goto(`${BASE}/field/daily-report?project=${PID}`, { waitUntil: 'networkidle' });
  ok(page.url().includes('/field/daily-report'), `SITE opens /field/daily-report cleanly (${page.url()})`);

  // 2c) Admin Playwright UI UploadWizard check on PITCH-LIVE (03_Tien_do_Primavera_SaigonHorizon.xlsx)
  await page.evaluate(({ tok }) => {
    localStorage.setItem('pmo_token', tok);
  }, { tok: adminTok });
  // Reload as admin via login form so localStorage user matches admin
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await page.fill('input[type="email"], input[type="text"]', 'admin@hbg.com');
  await page.fill('input[type="password"]', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(1000);

  await page.goto(`${BASE}/hq/uploads?project=${LIVE_ID}`, { waitUntil: 'networkidle' });
  await page.locator('[data-testid="review-open-upload"]').waitFor();
  await page.click('[data-testid="review-open-upload"]');
  await page.locator('[data-testid="wizard-file-input"]').setInputFiles(join(TMP_PACK, '03_Tien_do_Primavera_SaigonHorizon.xlsx'));
  await page.click('[data-testid="wizard-upload"]');
  await page.locator('[data-testid="wizard-project-select"]').waitFor();
  await page.locator('[data-testid="wizard-content-suggestion"]').waitFor({ timeout: 8000 });
  await page.selectOption('[data-testid="wizard-project-select"]', String(LIVE_ID));
  await page.selectOption('[data-testid="doc-type-select"]', 'construction_schedule');
  await page.click('[data-testid="wizard-configure"]');
  await page.locator('[data-testid="wizard-schema-profile"]').waitFor({ timeout: 8000 });
  await page.click('[data-testid="wizard-commit"]');
  await page.locator('[data-testid="wizard-commit-lineage"]').waitFor({ timeout: 10000 });
  await page.locator('[data-testid="wizard-pillar-links"]').waitFor({ timeout: 10000 });
  ok(true, 'UploadWizard UI renders Schema Profile -> Step 4 Lineage graph -> Updated Pillar Links');
  await page.click('.wizard-footer .btn-primary');

  ok(pageErrs.length === 0 && api5xx.length === 0, `0 JS/API errors during UI walk (page=${pageErrs.length}, api5xx=${api5xx.length})`);

  // 3. Complete 8-role 4-Pillar API Ingest Pipeline into PITCH-LIVE
  const fdCeo = new FormData();
  fdCeo.append('file', new Blob([readFileSync(join(TMP_PACK, '01_Shopdrawing_ThapA_BoSung.xlsx'))], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'ceo-blocked.xlsx');
  const ceoUpRes = await fetch(`${BASE}/api/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ceoTok}` },
    body: fdCeo,
  });
  ok(ceoUpRes.status === 403, `CEO cannot POST /api/upload directly (HTTP ${ceoUpRes.status})`);

  async function stageAndCommit(token, filename, mime, filePath, docType, targetProjectId) {
    const fd = new FormData();
    fd.append('file', new Blob([readFileSync(filePath)], { type: mime }), filename);
    const up = await fetch(`${BASE}/api/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: fd,
    }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
    if (up.status !== 201 || !up.body?.upload_id) {
      throw new Error(`stage ${filename} failed: HTTP ${up.status} ${JSON.stringify(up.body)}`);
    }
    const uploadId = up.body.upload_id;
    const prof = await api(`/api/upload/${uploadId}/profile`, { headers: auth(token) });
    const cfg = await api(`/api/upload/${uploadId}/configure`, {
      method: 'POST',
      headers: auth(token),
      body: JSON.stringify({ project_id: targetProjectId, doc_type: docType }),
    });
    if (cfg.status !== 200) throw new Error(`configure ${filename} failed: HTTP ${cfg.status} ${JSON.stringify(cfg.data)}`);
    const cmt = await api(`/api/upload/${uploadId}/commit`, {
      method: 'POST',
      headers: auth(token),
      body: JSON.stringify({}),
    });
    if (cmt.status !== 200 || cmt.data?.status !== 'SUCCESS') {
      throw new Error(`commit ${filename} failed: HTTP ${cmt.status} ${JSON.stringify(cmt.data)}`);
    }
    const linSelf = await api(`/api/lineage/by-upload/${uploadId}`, { headers: auth(token) });
    if (linSelf.status !== 200 || !(linSelf.data?.nodes?.length >= 2)) {
      throw new Error(`lineage/by-upload for uploader failed: HTTP ${linSelf.status}`);
    }
    return { uploadId, profile: prof.data, configure: cfg.data, commit: cmt.data, lineage: linSelf.data };
  }

  const xlsxMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const rShop = await stageAndCommit(techTok, '01_Shopdrawing_ThapA_BoSung.xlsx', xlsxMime, join(TMP_PACK, '01_Shopdrawing_ThapA_BoSung.xlsx'), 'shop_drawing', LIVE_ID);
  ok(rShop.commit.ok === 3, `TECHNICAL commits Pillar 1 shop_drawing + lineage ok=3 (${rShop.commit.ok})`);

  const rMat = await stageAndCommit(procTok, '02_Vat_tu_Cung_ung_BoSung.xlsx', xlsxMime, join(TMP_PACK, '02_Vat_tu_Cung_ung_BoSung.xlsx'), 'material_supply', LIVE_ID);
  ok(rMat.commit.ok === 3, `PROCUREMENT commits Pillar 2 material_supply + lineage ok=3 (${rMat.commit.ok})`);

  const rSpAp = await stageAndCommit(acctTok, '04_Thanh_toan_NCC_AP_SaigonHorizon.xlsx', xlsxMime, join(TMP_PACK, '04_Thanh_toan_NCC_AP_SaigonHorizon.xlsx'), 'supplier_payment', LIVE_ID);
  ok(rSpAp.commit.ok === 3, `ACCOUNTING commits Pillar 4 AP supplier_payment + lineage ok=3 (${rSpAp.commit.ok})`);

  const rAr = await stageAndCommit(pmoTok, '05_Cong_no_CDT_AR_SaigonHorizon.xlsx', xlsxMime, join(TMP_PACK, '05_Cong_no_CDT_AR_SaigonHorizon.xlsx'), 'payment_ar', LIVE_ID);
  ok(rAr.commit.ok === 6, `PMO commits Pillar 4 AR payment_ar + lineage ok=6 (${rAr.commit.ok})`);

  const rCsv = await stageAndCommit(pmTok, '06_Theo_doi_Vat_tu_Khong_STT.csv', 'text/csv', join(TMP_PACK, '06_Theo_doi_Vat_tu_Khong_STT.csv'), 'work_management', LIVE_ID);
  ok(rCsv.commit.ok === 4, `PM commits CSV without STT + lineage ok=4 (${rCsv.commit.ok})`);

  // Verify lineage graph & file download permissions
  const linShop = await api(`/api/lineage/by-upload/${rShop.uploadId}`, { headers: auth(ceoTok) });
  ok(linShop.status === 200 && (linShop.data?.nodes?.length || 0) >= 3, `CEO reads lineage/by-upload graph nodes (${linShop.data?.nodes?.length})`);
  const dlRes = await fetch(`${BASE}/api/uploads/${rMat.uploadId}/download`, { headers: auth(ceoTok) });
  ok(dlRes.status === 200 && (await dlRes.arrayBuffer()).byteLength > 100, `CEO downloads uploaded workbook bytes (HTTP ${dlRes.status})`);
  const sitePayDl = await fetch(`${BASE}/api/uploads/${rSpAp.uploadId}/download`, { headers: auth(siteTok) });
  ok(sitePayDl.status === 404, `SITE is blocked (404 non-disclosure) from payment workbook download (HTTP ${sitePayDl.status})`);
  const sitePayApi = await api(`/api/projects/${LIVE_ID}/payment-requests`, { headers: auth(siteTok) });
  ok(sitePayApi.status === 403, `SITE is blocked 403 from payment API (HTTP ${sitePayApi.status})`);

  // Verify CSV rows readable
  const csvRows = await api(`/api/uploads/${rCsv.uploadId}/rows`, { headers: auth(adminTok) });
  const rList = Array.isArray(csvRows.data) ? csvRows.data : csvRows.data?.rows || [];
  ok(rList.length === 4 && rList.some((r) => r.col_1 === 'SH-CSV-01'), `CSV row lineage readable (n=${rList.length})`);

  // Verify mirrored DRAFT Material Request & imported PENDING Payment Requests on PITCH-LIVE
  const liveMrs = await api(`/api/projects/${LIVE_ID}/procurement/material-requests`, { headers: auth(ceoTok) });
  const mrRows = Array.isArray(liveMrs.data) ? liveMrs.data : liveMrs.data?.rows || [];
  ok(mrRows.some((m) => m.code === `MR-IMP-${rMat.uploadId}` && m.status === 'DRAFT'), `material_supply mirrored DRAFT MR-IMP-${rMat.uploadId}`);

  const livePrs = await api(`/api/projects/${LIVE_ID}/payment-requests`, { headers: auth(ceoTok) });
  const prRows = Array.isArray(livePrs.data) ? livePrs.data : livePrs.data?.rows || [];
  ok(prRows.length === 3 && prRows.every((p) => p.status === 'PENDING'), `supplier_payment created 3 PENDING payment requests (got ${prRows.length})`);

  // Verify PITCH-LIVE metrics now reflect ALL 4 PILLARS!
  const liveFinalMetrics = await api(`/api/projects/${LIVE_ID}/metrics`, { headers: auth(ceoTok) });
  const liveDash = liveFinalMetrics.data?.dashboard || {};
  const liveMetricMap = Object.fromEntries((liveFinalMetrics.data?.project?.metrics || []).map((m) => [m.key, m]));
  ok(
    liveDash.shop?.total === 3
      && liveDash.materials?.total === 3
      && liveMetricMap.schedule_total_count?.value === 4
      && Number(liveMetricMap.payment_overdue_count?.value || 0) >= 1,
    `PITCH-LIVE metrics reflect all 4 pillars live (shop=${liveDash.shop?.total}, mat=${liveDash.materials?.total}, sched=${liveMetricMap.schedule_total_count?.value}, payOverdue=${liveMetricMap.payment_overdue_count?.value})`,
  );

  // Batch ZIP
  const fdZip = new FormData();
  fdZip.append('file', new Blob([readFileSync(join(TMP_PACK, '07_Bo_ho_so_Batch_Upload.zip'))], { type: 'application/zip' }), '07_Bo_ho_so_Batch_Upload.zip');
  const batchRes = await fetch(`${BASE}/api/upload/batch`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminTok}` },
    body: fdZip,
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  ok(
    batchRes.status === 202 && batchRes.body?.total === 3 && batchRes.body?.staged === 2 && batchRes.body?.skipped === 1,
    `batch ZIP routes 2 xlsx STAGED + 1 pdf SKIPPED_FORMAT (${batchRes.status} total=${batchRes.body?.total} staged=${batchRes.body?.staged} skipped=${batchRes.body?.skipped})`,
  );

  // 4. Create new Issue + AI Ask grounded citations + source_files on PITCH-2026 & PITCH-LIVE
  const issCreate = await api('/api/issues', {
    method: 'POST',
    headers: auth(pmTok),
    body: JSON.stringify({
      project_id: PID,
      title: 'Pitch Live Issue: Thiếu van cân bằng DN150 tầng 12 Tháp A',
      severity: 'HIGH',
      category: 'Vật tư & Cung ứng',
      body: 'Cần xác nhận ETA van từ nhà cung cấp trước khi thử áp.',
    }),
  });
  ok((issCreate.status === 200 || issCreate.status === 201) && issCreate.data?.id, `created live pitch issue (HTTP ${issCreate.status})`);

  const askPitch = await api('/api/ai/ask', {
    method: 'POST',
    headers: auth(ceoTok),
    body: JSON.stringify({ project_id: PID, question: 'Dự án đang chậm ở đâu và vì sao?', model_off: true }),
  });
  ok(
    askPitch.status === 200
      && /\[#/.test(askPitch.data?.answer || '')
      && Array.isArray(askPitch.data?.source_files)
      && askPitch.data.source_files.length >= 1,
    `AI Q&A on PITCH-2026 returns citations + source_files (files=${askPitch.data?.source_files?.length})`,
  );

  const askLive = await api('/api/ai/ask', {
    method: 'POST',
    headers: auth(ceoTok),
    body: JSON.stringify({ project_id: LIVE_ID, question: 'Tình trạng bản vẽ, vật tư và thanh toán hiện tại ra sao?', model_off: true }),
  });
  ok(
    askLive.status === 200
      && Array.isArray(askLive.data?.source_files)
      && askLive.data.source_files.length >= 1,
    `AI Q&A on PITCH-LIVE traces back to freshly uploaded source_files (files=${askLive.data?.source_files?.length})`,
  );

  // 5. Schedule Compression + 4-eyes CTL-02 Simulate -> PM 403 -> CEO Apply -> Rollback
  const targetDate = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const comp = await api(`/api/projects/${PID}/schedule-compress/preview`, {
    method: 'POST',
    headers: auth(pmTok),
    body: JSON.stringify({ target_end_date: targetDate, name: 'Pitch Target Compression' }),
  });
  ok(comp.status === 201 && comp.data?.days_saved > 0, `schedule-compress saves >0 days (got ${comp.data?.days_saved})`);

  const sim = await api(`/api/projects/${PID}/pillar-scenarios/simulate`, {
    method: 'POST',
    headers: auth(pmTok),
    body: JSON.stringify({ type: 'CTL-02', name: 'Pitch E2E Speed-up', params: { cut_days: 7 } }),
  });
  ok(sim.status === 201 && sim.data?.status === 'DRAFT', `PM simulates CTL-02 DRAFT (id=${sim.data?.id})`);
  const scId = sim.data.id;

  const selfApply = await api(`/api/pillar-scenarios/${scId}/apply`, {
    method: 'POST',
    headers: auth(pmTok),
    body: JSON.stringify({}),
  });
  ok(selfApply.status === 403, `PM cannot self-approve CTL-02 (got ${selfApply.status})`);

  const ceoApply = await api(`/api/pillar-scenarios/${scId}/apply`, {
    method: 'POST',
    headers: auth(ceoTok),
    body: JSON.stringify({ note: 'CEO approved in pitch demo' }),
  });
  ok(ceoApply.status === 200, `CEO approves/applies CTL-02 (got ${ceoApply.status})`);

  const ceoRollback = await api(`/api/pillar-scenarios/${scId}/rollback`, {
    method: 'POST',
    headers: auth(ceoTok),
    body: JSON.stringify({ reason: 'Restore pitch baseline' }),
  });
  ok(ceoRollback.status === 200, `CEO rolls back CTL-02 cleanly (got ${ceoRollback.status})`);

  summary();
} finally {
  if (browser) await browser.close().catch(() => {});
  rmSync(TMP_PACK, { recursive: true, force: true });
  try {
    execFileSync('node', ['scripts/pitch-demo-setup.mjs', '--clean'], {
      env: { ...process.env },
      stdio: 'pipe',
    });
  } catch {
    // Scratch DB cleanup handled by with-test-db drop.
  }
}
