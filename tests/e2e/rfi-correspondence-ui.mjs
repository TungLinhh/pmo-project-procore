import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { scratch } from './support/scratch.mjs';

// UI RFI + sổ bản vẽ + sổ văn bản: tạo RFI → mở → trả lời → đóng; tạo tờ bản
// vẽ → tạo revision → phát hành; tạo thư đã gửi → xác nhận nhận → trả lời →
// huỷ → mở bản in. Chạy trên scratch DB có fixture tổng hợp (mẫu submittals-ui).
const s = await scratch({ prefix: 'rfi_corr_ui', port: 3561, fixture: true });
const base = 'http://127.0.0.1:3561';
const result = { status: 'FAIL', pageErrors: [], apiFailures: [], writesOnLoad: [] };
const gate = { allowWrites: false };
let browser;
const stamp = Date.now();

try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  const session = await (await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  })).json();
  assert(session.token, 'scratch admin login succeeds');
  const project = (await s.db.query("SELECT id FROM projects WHERE code='TEST-PROJECT'")).rows[0];
  assert(project?.id, 'fixture project exists');

  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(({ token, user }) => {
    localStorage.setItem('pmo_token', token);
    localStorage.setItem('pmo_user', JSON.stringify(user));
    localStorage.setItem('pmo_lang', 'vi');
    window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
  }, { token: session.token, user: session.user });
  const page = await context.newPage();
  page.on('pageerror', (error) => result.pageErrors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') result.pageErrors.push(`console: ${message.text()}`); });
  page.on('response', (response) => { if (response.url().includes('/api/') && response.status() >= 400) result.apiFailures.push(`${response.status()} ${response.url()}`); });
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'GET' || request.method() === 'HEAD') return route.continue();
    if (url.pathname === '/api/stream/ticket') return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ticket":"scratch-only"}' });
    if (url.pathname === '/api/me/locale') return route.continue();
    if (gate.allowWrites) return route.continue();
    result.writesOnLoad.push(`${request.method()} ${url.pathname}`);
    return route.abort('blockedbyclient');
  });

  // ── RFI: tạo → mở → trả lời → đóng ─────────────────────────────────────────
  await page.goto(`${base}/hq/rfis?project=${project.id}`);
  await page.getByTestId('rfi-new').waitFor();
  gate.allowWrites = true;
  await page.getByTestId('rfi-new').click();
  const rfiTitle = `RFI kiểm thử giao diện ${stamp}`;
  await page.getByTestId('rfi-title').fill(rfiTitle);
  await page.getByTestId('rfi-question').fill('Cần làm rõ cao độ sàn tầng 1 trước khi đổ bê tông?');
  await page.getByTestId('rfi-save').click();
  await page.getByTestId('rfis-table').waitFor();
  await page.getByText(rfiTitle, { exact: true }).waitFor();
  assert.equal(await page.locator('[data-testid="rfi-row"]').count(), 1, 'new RFI appears in the list');

  await page.locator('[data-testid="rfi-row"]').first().getByTestId('rfi-open').click();
  await page.getByTestId('rfi-detail').waitFor();
  assert.equal(await page.getByTestId('rfi-to-answer').count(), 0, 'answer is not offered while the RFI is still a draft');
  await page.getByTestId('rfi-to-open').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="rfi-detail"]')?.textContent.includes('Đang mở'));

  const answerText = `Trả lời kiểm thử ${stamp}`;
  await page.getByTestId('rfi-to-answer').click();
  await page.getByTestId('rfi-answer-text').fill(answerText);
  await page.getByTestId('rfi-answer-save').click();
  await page.waitForFunction((text) => document.querySelector('[data-testid="rfi-detail"]')?.textContent.includes(text), answerText);
  assert.ok((await page.getByTestId('rfi-detail').textContent()).includes('Đã trả lời'), 'detail shows the answered status');

  await page.getByTestId('rfi-to-close').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="rfi-detail"]')?.textContent.includes('Đã đóng'));
  await page.getByTestId('rfi-detail').getByRole('button', { name: 'Đóng', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="rfi-detail"]'));

  // ── Sổ bản vẽ: tạo tờ → tạo revision → phát hành ──────────────────────────
  await page.getByTestId('drawings-tab').click();
  await page.getByTestId('drawing-new').waitFor();
  await page.getByTestId('drawing-new').click();
  const drawingCode = `DWG-UI-${stamp}`;
  await page.getByTestId('drawing-code').fill(drawingCode);
  await page.getByTestId('drawing-title').fill('Tờ bản vẽ kiểm thử giao diện');
  await page.getByTestId('drawing-save').click();
  await page.getByTestId('drawing-sheets-table').waitFor();
  await page.getByText(drawingCode, { exact: true }).waitFor();

  await page.locator('[data-testid="drawing-sheet-row"]').first().getByTestId('drawing-open').click();
  await page.getByTestId('drawing-detail').waitFor();
  await page.getByTestId('drawing-rev-label').fill('Phát hành lần 1');
  await page.getByTestId('drawing-change-note').fill('Phát hành lần đầu');
  await page.getByTestId('drawing-add-revision').click();
  await page.locator('[data-testid="drawing-revision-row"]').first().waitFor();
  assert.ok((await page.getByTestId('drawing-detail').textContent()).includes('Bản nháp'), 'new revision starts as draft');
  await page.getByTestId('drawing-issue-revision').first().click();
  await page.waitForFunction(() => document.querySelector('[data-testid="drawing-detail"]')?.textContent.includes('Đã phát hành'));
  await page.getByTestId('drawing-detail').getByRole('button', { name: 'Đóng', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('[data-testid="drawing-detail"]'));

  // ── Sổ văn bản: tạo thư đã gửi → xác nhận → trả lời → huỷ → in ────────────
  await page.goto(`${base}/hq/correspondences?project=${project.id}`);
  await page.getByTestId('correspondence-new').waitFor();
  await page.getByTestId('correspondence-new').click();
  const subject = `Thư kiểm thử giao diện ${stamp}`;
  await page.getByTestId('correspondence-subject').fill(subject);
  await page.getByTestId('correspondence-body').fill('Nội dung thư kiểm thử giao diện.');
  await page.getByTestId('correspondence-counterparty-org').fill('Đơn vị kiểm thử');
  await page.getByTestId('correspondence-sent-at').fill('2026-12-10T09:00');
  await page.getByTestId('correspondence-save').click();
  await page.getByTestId('correspondences-table').waitFor();
  await page.getByText(subject, { exact: true }).waitFor();
  assert.equal(await page.locator('[data-testid="correspondence-row"]').count(), 1, 'new letter appears in the list');

  await page.locator('[data-testid="correspondence-row"]').first().getByTestId('correspondence-open').click();
  await page.getByTestId('correspondence-detail').waitFor();
  assert.ok((await page.getByTestId('correspondence-detail').textContent()).includes('Đã gửi'), 'letter with a sent date starts as Sent');

  await page.getByTestId('correspondence-ack').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="correspondence-detail"]')?.textContent.includes('Đã xác nhận nhận'));

  await page.getByTestId('correspondence-reply-open').click();
  await page.getByTestId('correspondence-reply-body').fill(`Thư trả lời kiểm thử ${stamp}`);
  await page.getByTestId('correspondence-reply-sent-at').fill('2026-12-10T10:00');
  await page.getByTestId('correspondence-reply-save').click();
  await page.locator('[data-testid="correspondence-reply-row"]').first().waitFor();
  assert.equal(await page.locator('[data-testid="correspondence-reply-row"]').count(), 1, 'reply appears in the thread');

  // Bản in qua blob có Authorization: cửa sổ mới phải chứa tiêu đề thư.
  const [popup] = await Promise.all([
    context.waitForEvent('page'),
    page.getByTestId('correspondence-print').click(),
  ]);
  await popup.waitForFunction((text) => document.body?.textContent?.includes(text), subject, { timeout: 10_000 });
  await popup.close();

  await page.getByTestId('correspondence-void-open').click();
  await page.getByTestId('correspondence-void-reason').fill('Huỷ thư kiểm thử sau khi đã trả lời');
  await page.getByTestId('correspondence-void-save').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="correspondence-detail"]')?.textContent.includes('Đã huỷ'));

  // ── Chốt ở DB ──────────────────────────────────────────────────────────────
  const rfi = (await s.db.query('SELECT status, answer FROM rfis WHERE title_vi=$1', [rfiTitle])).rows[0];
  assert.equal(rfi?.status, 'CLOSED', 'database RFI status is CLOSED');
  assert.equal(rfi?.answer, answerText, 'database RFI answer is stored');

  const revision = (await s.db.query(
    `SELECT r.status FROM drawing_revisions r JOIN drawing_sheets s ON s.id = r.sheet_id WHERE s.code = $1`,
    [drawingCode],
  )).rows[0];
  assert.equal(revision?.status, 'ISSUED', 'database drawing revision is ISSUED');

  const letter = (await s.db.query('SELECT id, status FROM correspondences WHERE subject=$1', [subject])).rows[0];
  assert.equal(letter?.status, 'VOID', 'database letter status is VOID');
  const replyCount = (await s.db.query('SELECT count(*)::int AS n FROM correspondences WHERE parent_id=$1', [letter.id])).rows[0].n;
  assert.equal(replyCount, 1, 'database holds exactly one reply');

  assert.deepEqual(result.apiFailures, [], `no API failures: ${result.apiFailures.join(' | ')}`);
  assert.deepEqual(result.pageErrors, [], `no browser errors: ${result.pageErrors.join(' | ')}`);
  assert.deepEqual(result.writesOnLoad, [], `page load performs no business writes: ${result.writesOnLoad.join(' | ')}`);
  result.status = 'PASS';
  console.log(JSON.stringify(result));
} catch (error) {
  result.failure = error.message;
  console.log(JSON.stringify(result));
  throw error;
} finally {
  await browser?.close();
  await s.close();
  mkdirSync('artifacts/ui/step1', { recursive: true });
  writeFileSync('artifacts/ui/step1/rfi-correspondence-ui.json', JSON.stringify(result, null, 2));
}
