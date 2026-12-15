import '../tools/require-test-target.mjs';
// End-to-end investor/competition pitch showcase verification:
// Seeds PITCH-2026 + generates the 6-file pitch demo pack into a temp dir,
// drives Playwright & APIs through CommandCenter ZoneMap, QA/RFI screens,
// Foundry schema profiler + Primavera XLSX/CSV/Batch ZIP ingest, Issue + AI Q&A,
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
  // 1. Seed PITCH-2026 & generate isolated 6-file pack
  execFileSync('node', ['scripts/pitch-demo-setup.mjs', '--force', TMP_PACK], {
    env: { ...process.env },
    stdio: 'pipe',
  });
  ok(true, 'pitch-demo-setup.mjs --force seeded PITCH-2026 and generated 6 pack files');

  const ceoTok = await loginAs('ceo@hbg.com');
  const pmTok = await loginAs('pm@hbg.com');
  const adminTok = await loginAs('admin@hbg.com');
  ok(!!ceoTok && !!pmTok && !!adminTok, 'logged in as ceo@hbg.com, pm@hbg.com, and admin@hbg.com');

  const projs = await api('/api/projects', { headers: auth(ceoTok) });
  const list = Array.isArray(projs.data) ? projs.data : projs.data?.rows || [];
  const pitch = list.find((p) => p.code === 'PITCH-2026');
  ok(!!pitch?.id, `PITCH-2026 present in /api/projects (id=${pitch?.id})`);
  const PID = pitch.id;

  // 2. Playwright UI check on Control Center, CommandCenter ZoneMap, Quality, RFIs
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
  await page.waitForTimeout(1200);

  await page.goto(`${BASE}/hq`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const hqHasPitch = await page.evaluate(() => /PITCH-2026|Saigon Horizon/i.test(document.body.innerText));
  ok(hqHasPitch, 'Control Center (/hq) surfaces PITCH-2026');

  await page.goto(`${BASE}/hq/command?project=${PID}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
  const pitchRow = page.locator('tr', { hasText: 'PITCH-2026' }).first();
  if (await pitchRow.count()) {
    await pitchRow.click();
    await page.waitForTimeout(800);
  }
  const matBangBtn = page.locator('button', { hasText: /Mặt bằng/i }).first();
  if (await matBangBtn.count()) {
    await matBangBtn.click();
    await page.waitForTimeout(1000);
  }
  const polygons = await page.locator('svg polygon').count();
  ok(polygons === 4, `CommandCenter ZoneMap renders 4 clickable polygons for PITCH-2026 (got ${polygons})`);

  await page.goto(`${BASE}/hq/quality?project=${PID}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const qaVisible = await page.evaluate(() => /SH-QA-001/i.test(document.body.innerText));
  ok(qaVisible, '/hq/quality shows SH-QA-001 on PITCH-2026');

  await page.goto(`${BASE}/hq/rfis?project=${PID}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const rfiVisible = await page.evaluate(() => /SH-RFI-001/i.test(document.body.innerText));
  ok(rfiVisible, '/hq/rfis shows SH-RFI-001 on PITCH-2026');

  ok(pageErrs.length === 0 && api5xx.length === 0, `0 JS/API errors during UI walk (page=${pageErrs.length}, api5xx=${api5xx.length})`);

  // 3. Live Multi-Format Ingest Pipeline using generated pack files (PM/Admin role has write permission)
  async function stageFile(filename, mime, filePath) {
    const fd = new FormData();
    fd.append('file', new Blob([readFileSync(filePath)], { type: mime }), filename);
    const r = await fetch(`${BASE}/api/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}` },
      body: fd,
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  }

  // 3a) English Primavera XLSX -> Foundry profiler -> construction_schedule commit
  const xlsxPath = join(TMP_PACK, '01_Tien_do_Primavera_SaigonHorizon.xlsx');
  const up1 = await stageFile('01_Tien_do_Primavera_SaigonHorizon.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xlsxPath);
  ok(up1.status === 201 && up1.body?.upload_id, `stage Primavera XLSX (HTTP ${up1.status})`);
  const prof1 = await api(`/api/upload/${up1.body.upload_id}/profile`, { headers: auth(adminTok) });
  ok(
    prof1.status === 200 && prof1.data?.suggested_doc_type?.doc_type === 'construction_schedule',
    `Foundry profiler suggests construction_schedule (got ${prof1.data?.suggested_doc_type?.doc_type})`,
  );
  const cfg1 = await api(`/api/upload/${up1.body.upload_id}/configure`, {
    method: 'POST',
    headers: auth(adminTok),
    body: JSON.stringify({ project_id: PID, doc_type: 'construction_schedule' }),
  });
  ok(cfg1.status === 200 && cfg1.data?.total_rows === 4, `configure Primavera XLSX parses 4 rows (got ${cfg1.data?.total_rows})`);
  const cmt1 = await api(`/api/upload/${up1.body.upload_id}/commit`, {
    method: 'POST',
    headers: auth(adminTok),
    body: JSON.stringify({}),
  });
  ok(cmt1.status === 200 && cmt1.data?.status === 'SUCCESS' && cmt1.data?.ok === 4, `commit Primavera XLSX ok=4 (${cmt1.status}/${cmt1.data?.ok})`);

  // 3b) Headerless-STT CSV -> work_management commit -> row lineage readback
  const csvPath = join(TMP_PACK, '04_Theo_doi_Vat_tu_Khong_STT.csv');
  const up2 = await stageFile('04_Theo_doi_Vat_tu_Khong_STT.csv', 'text/csv', csvPath);
  ok(up2.status === 201 && up2.body?.upload_id, `stage CSV without STT (HTTP ${up2.status})`);
  const cfg2 = await api(`/api/upload/${up2.body.upload_id}/configure`, {
    method: 'POST',
    headers: auth(adminTok),
    body: JSON.stringify({ project_id: PID, doc_type: 'work_management' }),
  });
  ok(cfg2.status === 200 && cfg2.data?.total_rows === 4, `configure CSV parses 4 rows (got ${cfg2.data?.total_rows})`);
  const cmt2 = await api(`/api/upload/${up2.body.upload_id}/commit`, {
    method: 'POST',
    headers: auth(adminTok),
    body: JSON.stringify({}),
  });
  ok(cmt2.status === 200 && cmt2.data?.status === 'SUCCESS' && cmt2.data?.ok === 4, `commit CSV ok=4 (${cmt2.status}/${cmt2.data?.ok})`);
  const rows2 = await api(`/api/uploads/${up2.body.upload_id}/rows`, { headers: auth(adminTok) });
  const r2List = Array.isArray(rows2.data) ? rows2.data : rows2.data?.rows || [];
  ok(r2List.length === 4 && r2List.some((r) => r.col_1 === 'SH-CSV-01'), `CSV row lineage readable (n=${r2List.length})`);

  // 3c) Mixed Batch ZIP -> 2 XLSX staged, 1 PDF SKIPPED_FORMAT
  const zipPath = join(TMP_PACK, '06_Bo_ho_so_Batch_Upload.zip');
  const fdZip = new FormData();
  fdZip.append('file', new Blob([readFileSync(zipPath)], { type: 'application/zip' }), '06_Bo_ho_so_Batch_Upload.zip');
  const batchRes = await fetch(`${BASE}/api/upload/batch`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminTok}` },
    body: fdZip,
  }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
  ok(
    batchRes.status === 202 && batchRes.body?.total === 3 && batchRes.body?.staged === 2 && batchRes.body?.skipped === 1,
    `batch ZIP routes 2 xlsx STAGED + 1 pdf SKIPPED_FORMAT (${batchRes.status} total=${batchRes.body?.total} staged=${batchRes.body?.staged} skipped=${batchRes.body?.skipped})`,
  );

  // 4. Create new Issue + AI Ask grounded diagnosis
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

  const ask = await api('/api/ai/ask', {
    method: 'POST',
    headers: auth(ceoTok),
    body: JSON.stringify({ project_id: PID, question: 'Dự án đang chậm ở đâu và vì sao?', model_off: true }),
  });
  ok(
    ask.status === 200 && /\[#/.test(ask.data?.answer || ''),
    `AI deterministic Q&A returns grounded citations (HTTP ${ask.status})`,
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
