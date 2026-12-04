import '../tools/require-test-target.mjs';
// Demo dry-run smoke test: replays the live walkthrough in a real browser.
// Login → /upload bulk zip → /hq/uploads classify+confirm+commit → every tab.
// Run: BASE_URL=http://localhost:3000 BTE_DATA_DIR=... node tests/e2e/demo-walkthrough.mjs
import { chromium } from 'playwright';
import { execSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { apiBase, psqlQuery } from '../tools/env.mjs';

const BASE = apiBase();
const root = fileURLToPath(new URL('../..', import.meta.url));
const BTE = process.env.BTE_DATA_DIR || join(root, 'reference_sheets/2019.04.28 HBG-HBC-BCTT');
// The client workbook is not committed (repo is public). Skip instead of
// throwing at import time when a clean checkout runs the whole suite.
if (!existsSync(BTE)) {
  console.log(`SKIP demo-walkthrough: missing ${BTE}`);
  process.exit(0);
}
const results = [];
const ok = (cond, msg, extra = '') => { results.push({ cond, msg }); console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}${extra ? ' ' + extra : ''}`); };

// demo zip: 2 real files with REAL folder names (spaced, like the site template)
execSync(`python3 << 'PYEOF'
# -*- coding: utf-8 -*-
import zipfile
D = ${JSON.stringify(BTE)}
# T59: zip input tạm (/tmp) legit — chỉ ẢNH bằng chứng mới bắt buộc vào artifacts.
z = zipfile.ZipFile('/tmp/demo-walk.zip', 'w', zipfile.ZIP_DEFLATED)
z.write(D + '/TIẾN ĐỘ SHOP/Shop KID.xlsx', 'PK/TIẾN ĐỘ SHOP/Shop KID.xlsx')
z.write(D + '/TIẾN ĐỘ THI CÔNG/TĐ KID.xlsx', 'PK/TIẾN ĐỘ THI CÔNG/TĐ KID.xlsx')
z.close()
print('demo zip ready')
PYEOF`);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
// reset walkthrough fixtures so every run replays the full flow
// Reset walkthrough fixtures qua guard tường minh (execFile argv, không shell;
// DATABASE_URL→pmo là từ chối trước khi ghi).
try {
  psqlQuery("UPDATE file_uploads SET status='STAGED', project_id=NULL, zone_id=NULL, skip_reason=NULL WHERE relative_path LIKE 'PK/%';");
} catch { /* DB may be unreachable in pure-frontend runs */ }
const consoleErrors = [];
const pageErrors = [];
const reqFailed = [];
page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 160)); });
page.on('pageerror', e => pageErrors.push(e.message.slice(0, 160)));
page.on('requestfailed', r => { const u = r.url(); if (u.startsWith(BASE) || u.startsWith('/')) reqFailed.push(u.slice(0, 120)); });
// T59: ảnh vào artifacts (xem + review được), không /tmp.
mkdirSync('artifacts/demo-walkthrough', { recursive: true });
const shot = (n) => page.screenshot({ path: `artifacts/demo-walkthrough/${n}.png` }).catch(() => {});

try {
  // 1. login via UI
  await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.fill('input[type="email"]', 'admin@hbg.com');
  await page.fill('input[type="password"]', 'admin123');
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/hq|\/field/, { timeout: 15000 });
  ok(page.url().includes('/hq'), 'login lands on /hq', page.url());

  // 2. bulk zip upload through the wizard UI
  await page.goto(BASE + '/upload', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(1500);
  await page.getByTestId('upload-bulk-mode').click();
  const zipInput = page.locator('input[type="file"]').first();
  await zipInput.setInputFiles('/tmp/demo-walk.zip');
  // bulk onDone navigates to the review queue — either the summary or the
  // navigation proves staging worked; the review queue asserts the rows.
  await page.waitForURL(/\/hq\/uploads/, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(3000);
  if (!page.url().includes('/hq/uploads')) {
    const bulkText = await page.content();
    ok(/staged/i.test(bulkText), 'zip batch staged via UI');
  } else ok(true, 'zip batch staged via UI (landed on review queue)');
  await shot('upload');

  // 3. review queue: classify + confirm + commit one file via UI
  await page.goto(BASE + '/hq/uploads', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(1500);
  // Bám `data-testid`, không bám nhãn hiển thị: nhãn được dịch VI/EN nên bám nhãn là
  // bài kiểm đỏ mỗi lần dịch (đo 2026-09-28: `text=Classify staged` hết tồn tại sau
  // khi nhãn sang tiếng Việt, bài dừng ở bước 3/3 với `page.click` timeout 30s).
  await page.click('[data-testid="classify-staged"]');
  await page.waitForTimeout(8000);
  // classified rows leave the default Needs-review filter — view All to see guesses
  await page.selectOption('[data-testid="review-filter"]', 'all');
  await page.waitForTimeout(1500);
  let reviewText = await page.content();
  ok(/shop_drawing|construction_schedule/i.test(reviewText), 'classify guesses visible in review queue');
  await shot('review');
  // confirm first Confirm button if present (classified rows live under All)
  await page.selectOption('select', 'all').catch(() => {});
  await page.waitForTimeout(1500);
  const confirmBtn = page.locator('[data-testid="confirm-upload"]').first();
  if (await confirmBtn.count()) {
    await confirmBtn.click();
    await page.waitForTimeout(1000);
    // the confirm form (not the top filter select): the select offering '-- project --'
    // pick BTE explicitly — the demo project with real data
    const projSelect = page.locator('select', { hasText: '-- project --' });
    if (await projSelect.count()) {
      const bteValue = await projSelect.first().evaluate(sel =>
        Array.from(sel.options).find(o => o.text.includes('TEST-PROJECT'))?.value || '');
      if (bteValue) await projSelect.first().selectOption(bteValue);
      else await projSelect.first().selectOption({ index: 1 });
      // Ô này thuộc form confirm của **ReviewQueue** (không phải UploadWizard), và
      // vẫn là ô tự do — dùng `testid` để không bám nhãn.
      await page.fill('[data-testid="confirm-doc-type"]', 'shop_drawing');
      await page.click('[data-testid="confirm-configure"]');
      await page.waitForTimeout(10000);
      const toastText = await page.content();
      const toastMatch = toastText.match(/(Thiếu|Lỗi|Configure lỗi|failed|error)[^<]{0,120}/i);
      if (toastMatch) console.log('  configure toast/note:', toastMatch[0].slice(0, 140));
      // configure reloads the queue: the row must leave STAGED for CONFIGURED
      await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
      await page.waitForTimeout(3000);
      const after = await page.content();
      ok(/CONFIGURED/.test(after), 'confirm→configure works via UI (row now CONFIGURED)');
      // Nút commit song ngữ (VI 'Ghi vào' / EN 'Commit') — bám một thứ là đỏ oan.
      const commitBtn = page.getByRole('button', { name: /Commit|Ghi vào/ }).first();
      if (await commitBtn.count()) {
        await commitBtn.click();
        try {
          await page.waitForFunction(() => document.body.innerText.includes('SUCCESS') || document.body.innerText.includes('PARTIAL'), { timeout: 20000 });
          ok(true, 'commit works via UI');
        } catch {
          ok(false, 'commit works via UI (no SUCCESS/PARTIAL badge appeared)');
        }
      } else ok(false, 'commit button missing after CONFIGURED (required step)');
    } else ok(false, 'no project select in confirm form (required step)');
  } else ok(false, 'no Confirm buttons for staged file (required step)');

  // 4. every demo tab: load, errors, NaN/blank scan
  const tabs = [
    ['control-center', '/hq'],
    ['progress', '/hq/progress?project=1'],
    ['shop', '/hq/shop?project=1'],
    ['materials', '/hq/materials?project=1'],
    ['payment', '/hq/payment?project=1'],
    ['otd', '/hq/otd?project=1'],
    ['uploads', '/hq/uploads'],
  ];
  for (const [name, path] of tabs) {
    const ce0 = consoleErrors.length, pe0 = pageErrors.length, rf0 = reqFailed.length;
    await page.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(4000);
    const html = await page.content();
    const text = await page.innerText('body').catch(() => '');
    const whiteScreen = text.trim().length < 50;
    const hasNaN = /\bNaN\b/.test(text) || /\bNaN%/.test(html);
    const rawCents = /\d{9,}(₫|VND|\s*đ)/.test(text);
    const newCE = consoleErrors.slice(ce0), newPE = pageErrors.slice(pe0), newRF = reqFailed.slice(rf0);
    ok(!whiteScreen, `tab ${name} renders content`, `chars=${text.trim().length}`);
    ok(!hasNaN, `tab ${name} has no NaN`);
    ok(newPE.length === 0, `tab ${name} zero page errors`, newPE.slice(0, 2).join('|'));
    if (newCE.length) console.log(`  note [${name}] console errors: ${newCE.slice(0, 2).join(' | ').slice(0, 200)}`);
    if (newRF.length) console.log(`  note [${name}] failed requests: ${newRF.slice(0, 3).join(' | ').slice(0, 250)}`);
    if (rawCents) console.log(`  note [${name}] possible raw-cents figure`);
    await shot(`tab-${name}`);
  }

  // 5. selection persistence: a control-center pillar card keeps ?project?
  // + progress row opens the extracted-data drill-down (not a fake issue)
  // T59: seed mandatory controls — drill cần ít nhất 1 dòng schedule thật.
  const seedToken = (await (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }) })).json()).token;
  const seedCode = `XWALK-${Date.now()}`;
  const seedPid = (await (await fetch(BASE + '/api/projects', { method: 'POST', headers: { Authorization: `Bearer ${seedToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: seedCode }) })).json()).id;
  psqlQuery(`INSERT INTO zones (project_id, code, name_en) VALUES (${seedPid}, 'XW', 'Walk');`);
  const seedZone = Number(psqlQuery(`SELECT id FROM zones WHERE project_id=${seedPid} AND code='XW';`).split('\n')[0]);
  psqlQuery(`INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, plan_start_date, plan_end_date, progress_pct, status) VALUES (${seedPid}, ${seedZone}, 'XW', 'I', 1, 0, 1, 'Walkthrough drill seed', '2028-01-05', '2028-06-30', 0.5, 'IN_PROGRESS');`);
  try {
  await page.goto(BASE + `/hq/progress?project=${seedPid}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(4000);
  // Select the interactive activity row, independent of auxiliary table order.
  await page.locator('table tbody tr[style*="cursor: pointer"]').first().click();
  try {
    await page.waitForSelector('.modal-backdrop', { timeout: 8000, state: 'visible' });
    const box = await page.locator('.modal-backdrop .modal').boundingBox();
    ok(box && box.y < 600, 'progress drill-down modal opens on screen');
    await page.screenshot({ path: 'artifacts/demo-walkthrough/drill.png' }).catch(() => {});
    await page.keyboard.press('Escape').catch(() => {});
    await page.locator('.modal-backdrop').click({ position: { x: 10, y: 10 }, timeout: 5000 }).catch(() => {});
  } catch {
    ok(false, 'progress drill-down modal opens on screen');
  }
  } finally {
    psqlQuery(`DELETE FROM construction_schedule_items WHERE project_id=${seedPid}; DELETE FROM zones WHERE project_id=${seedPid}; DELETE FROM projects WHERE id=${seedPid};`);
  }
  // Dashboard cần project để hiện pillar cards — dùng project 1 (seed luôn có).
  await page.goto(BASE + '/hq?project=1', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(3000);
  const pillar = page.locator('[data-testid="pillar-card"] a').first();
  if (await pillar.count()) {
    await pillar.click();
    await page.waitForTimeout(2500);
    ok(/[?&]project=\d+/.test(page.url()), 'pillar navigation keeps ?project=', page.url());
  } else ok(false, 'no pillar card links on dashboard (required step)');
} catch (e) {
  ok(false, 'walkthrough threw: ' + e.message.slice(0, 200));
}

await browser.close();
const fails = results.filter(r => !r.cond);
console.log(`\n${results.length - fails.length}/${results.length} checks passed`);
if (fails.length) { console.log('FAILURES:'); fails.forEach(f => console.log(' - ' + f.msg)); }
process.exit(fails.length ? 1 : 0);
