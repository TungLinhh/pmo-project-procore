import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

// Actual UI -> API -> PostgreSQL walkthrough. Callers own their scratch target
// and distinguish synthetic inputs from local private workbooks in their receipt.
export async function runUploadWalkthrough({ base, db, projectId, zipFile, files, output, capture = true }) {
  mkdirSync(output, { recursive: true });
  const browser = await chromium.launch();
  const checks = [], uploaded = [], pageErrors = [], httpErrors = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('pageerror', e => pageErrors.push(e.message));
    page.on('response', r => { if (r.url().startsWith(base) && r.status() >= 500) httpErrors.push({ path: new URL(r.url()).pathname, status: r.status() }); });
    await page.goto(base + '/login');
    await page.locator('input[type=email]').fill('admin@hbg.com');
    await page.locator('input[type=password]').fill('admin123');
    await page.locator('button[type=submit]').click();
    await page.waitForURL(/\/hq/); checks.push('UI login');
    await page.goto(`${base}/upload?project=${projectId}`); await page.mouse.move(1300, 80);
    await page.getByTestId('upload-bulk-mode').click();
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/upload/batch' && r.request().method() === 'POST');
    await page.locator('input[type=file][multiple]').setInputFiles(zipFile);
    const staged = await response; assert.equal(staged.status(), 202);
    const batch = await staged.json(); assert.equal(batch.staged, files.length); assert.equal(batch.skipped, 0);
    assert.deepEqual(batch.files.map(row => row.relative_path).sort(), files.map(row => row.relativePath).sort());
    await page.waitForURL(/\/hq\/uploads/);
    const classified = page.waitForResponse(r => new URL(r.url()).pathname === '/api/upload/classify' && r.request().method() === 'POST');
    await page.getByTestId('classify-staged').click(); assert.equal((await classified).status(), 200);
    await page.getByTestId('review-filter').selectOption('all');
    checks.push('UI ZIP staging and classification');
    if (capture) await page.screenshot({ path: join(output, 'staged.png'), fullPage: true });
    const visibleSamples = {};
    for (const file of files) {
      const upload = batch.files.find(row => row.relative_path === file.relativePath);
      assert(Number.isInteger(upload.upload_id) && upload.upload_id > 0);
      const row = page.locator(`[data-testid=upload-review-row][data-upload-id="${upload.upload_id}"]`);
      await row.getByTestId('confirm-upload').click();
      await row.getByTestId('confirm-project').selectOption(String(projectId));
      await row.getByTestId('confirm-doc-type').fill(file.docType);
      const configured = page.waitForResponse(r => new URL(r.url()).pathname === `/api/upload/${upload.upload_id}/configure` && r.request().method() === 'POST');
      await row.getByTestId('confirm-configure').click();
      const config = await configured; assert.equal(config.status(), 200);
      const preview = await config.json(); assert(preview.total_rows > 0, 'Configure must parse actual data, not an empty SUCCESS');
      if (file.expectedRows != null) assert.equal(preview.total_rows, file.expectedRows);
      const sample = preview.sheets.flatMap(sheet => sheet.sample || [])[0]; assert(sample);
      visibleSamples[file.docType] = sample;
      await row.getByTestId('commit-upload').waitFor();
      const committed = page.waitForResponse(r => new URL(r.url()).pathname === `/api/upload/${upload.upload_id}/commit` && r.request().method() === 'POST');
      await row.getByTestId('commit-upload').click();
      const commit = await committed; assert.equal(commit.status(), 200);
      const result = await commit.json(); assert.equal(result.status, 'SUCCESS'); assert(result.ok > 0); assert.equal(result.errors, 0);
      if (file.expectedRows != null) assert.equal(result.ok, file.expectedRows);
      const stored = (await db.query('SELECT status,project_id,expected_doc_type,ok_rows,error_rows FROM file_uploads WHERE id=$1', [upload.upload_id])).rows[0];
      assert.equal(stored.status, 'SUCCESS'); assert.equal(stored.project_id, projectId); assert.equal(stored.expected_doc_type, file.docType);
      assert.equal(stored.ok_rows, result.ok); assert.equal(stored.error_rows, 0);
      const table = { shop_drawing: 'shop_drawings', construction_schedule: 'construction_schedule_items' }[file.docType]; assert(table);
      const count = (await db.query(`SELECT count(*)::int AS n FROM ${table} WHERE project_id=$1 AND upload_id=$2`, [projectId, upload.upload_id])).rows[0].n;
      assert(count > 0, 'Committed rows must belong to this upload and this project');
      if (file.expectedRows != null) assert.equal(count, file.expectedRows);
      uploaded.push({ upload_id: upload.upload_id, doc_type: file.docType, parsed_rows: preview.total_rows, committed_rows: result.ok, stored_rows: count });
      checks.push(`UI configure/preview/commit and PostgreSQL ${file.docType}`);
    }
    const uncovered = [];
    for (const route of ['/hq', '/hq/progress', '/hq/shop', '/hq/materials', '/hq/payment', '/hq/otd', '/hq/uploads']) {
      await page.goto(`${base}${route}?project=${projectId}`); await page.mouse.move(1300, 80);
      await page.getByRole('heading').first().waitFor();
      assert.equal(new URL(page.url()).searchParams.get('project'), String(projectId), 'Every page keeps the imported project');
      if (route === '/hq/progress') await page.getByRole('cell', { name: visibleSamples.construction_schedule.name_vi, exact: true }).first().waitFor();
      // /hq/shop đã nghỉ hưu → /hq/submittals (v2). Nạp file shop drawing vẫn ghi
      // bảng legacy `shop_drawings` (services/ingest/shop_drawing.js), màn v2 chỉ
      // thấy sau `scripts/migrate-legacy-v2.mjs`. Không được giả vờ đã thấy.
      if (route === '/hq/shop') {
        assert.equal(new URL(page.url()).pathname, '/hq/submittals', 'Legacy shop URL redirects to the v2 screen');
        const seen = await page.getByRole('cell', { name: visibleSamples.shop_drawing.drawing_code, exact: true }).count();
        if (seen === 0) uncovered.push({
          route: '/hq/shop', code: visibleSamples.shop_drawing.drawing_code,
          reason: 'import ghi vào bảng legacy shop_drawings; /hq/submittals (v2) cần scripts/migrate-legacy-v2.mjs',
        });
      }
      assert(!/\bNaN\b/.test(await page.locator('body').innerText()));
      checks.push('UI route ' + route);
      if (route === '/hq') {
        // B16: bấm link trong pillar-card bằng `data-testid`, không bám nhãn dịch
        // ("View Details →" / "Mở trụ cột →"). Điều hướng phải giữ ?project.
        const pillar = page.getByTestId('pillar-card').first().getByRole('link').first();
        await pillar.waitFor();
        await pillar.click();
        await page.waitForURL((url) => new URL(url).searchParams.get('project') === String(projectId));
        checks.push('UI pillar link keeps project');
      }
    }
    assert.deepEqual(pageErrors, []); assert.deepEqual(httpErrors, []);
    for (const row of uncovered) console.log(`UNCOVERED — ${row.route} ${row.code}: ${row.reason}`);
    return { checks, uploaded, uncovered, page_errors: pageErrors, http_5xx: httpErrors };
  } finally { await browser.close(); }
}
