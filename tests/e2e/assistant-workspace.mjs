import '../tools/require-test-target.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { scratch } from './support/scratch.mjs';

const scratchDb = await scratch({ prefix: 'assistant_workspace', port: 3510, fixture: true });
const base = 'http://127.0.0.1:3510';
const webBase = 'http://127.0.0.1:3511';
const red = process.argv.includes('--red');
const captureBeforeOnly = process.argv.includes('--capture-before-only');
const captureAfterOnly = process.argv.includes('--capture-after-only');
const captureOnly = captureBeforeOnly || captureAfterOnly;
const result = { status: 'FAIL', apiFailures: [], pageErrors: [], loadWrites: [], screenshots: [], observations: {} };
let browser;
let viteServer;

try {
  await scratchDb.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  viteServer = spawn(process.execPath, [resolve('node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '3511', '--strictPort'], {
    cwd: resolve('frontend'), env: { ...process.env, VITE_API_PROXY_TARGET: base }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  // Không nuốt log của Vite: cổng bận/cấu hình sai phải đọc được, không chỉ "exited".
  let viteLog = '';
  viteServer.stdout.on('data', (d) => { viteLog += d; });
  viteServer.stderr.on('data', (d) => { viteLog += d; });
  let webReady = false;
  for (let attempt = 0; attempt < 200; attempt++) {
    try { if ((await fetch(`${webBase}/login`)).ok) { webReady = true; break; } } catch {}
    if (viteServer.exitCode != null) throw Error(`Vite dev server exited before becoming ready: ${viteLog.slice(-2000)}`);
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
  }
  assert(webReady, `Vite dev server is ready and proxies API calls to the scratch database${webReady ? '' : `: ${viteLog.slice(-2000)}`}`);
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  });
  const session = await login.json();
  assert(session.token, 'scratch admin session is available');
  const project = (await scratchDb.db.query("SELECT id FROM projects WHERE code='TEST-PROJECT'")).rows[0];
  assert(project?.id, 'fixture project exists in scratch database');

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
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) result.apiFailures.push(`${response.status()} ${response.url()}`);
  });
  let allowAsk = false;
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'GET' || request.method() === 'HEAD') return route.continue();
    if (url.pathname === '/api/stream/ticket') return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ticket":"scratch-only"}' });
    if (url.pathname === '/api/me/locale') return route.continue();
    if (url.pathname === '/api/ai/ask' && allowAsk) return route.continue();
    result.loadWrites.push(`${request.method()} ${url.pathname}`);
    return route.abort('blockedbyclient');
  });

  const capture = async (tab, locale, width) => {
    const viewport = width === 1440 ? { width: 1440, height: 900 } : { width: 390, height: 844 };
    await page.setViewportSize(viewport);
    await page.waitForTimeout(160);
    if (width === 390) {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
      result.observations[`${tab}-${locale}-overflow`] = overflow;
    }
    const visualRoot = red || captureBeforeOnly ? 'v2-before' : 'v2-after';
    const path = `artifacts/ui/${visualRoot}/assistant/${tab}-${locale}-${width}x${viewport.height}.png`;
    mkdirSync('artifacts/ui/v2-before/assistant', { recursive: true });
    mkdirSync('artifacts/ui/v2-after/assistant', { recursive: true });
    result.screenshots.push(path);
    await page.screenshot({ path });
  };

  await page.goto(`${webBase}/login`, { waitUntil: 'domcontentloaded' });
  for (const locale of ['vi', 'en']) {
    await page.goto(`${webBase}/hq/assistant?project=${project.id}`, { waitUntil: 'domcontentloaded' });
    await page.locator('.shell-content h1').waitFor();
    const languageSwitch = page.getByRole('button', { name: locale === 'vi' ? 'VI' : 'EN', exact: true });
    if (await languageSwitch.count()) {
      await languageSwitch.click();
      await page.waitForFunction((lang) => document.documentElement.lang === lang, locale);
    }
    await page.waitForTimeout(250);
    await capture('ask', locale, 1440);
    await capture('ask', locale, 390);

    const clickTab = async (name, legacyPattern) => {
      const modern = page.locator(`[data-testid="assistant-tab"][data-tab="${name}"]`);
      if (await modern.count()) await modern.click();
      else await page.getByRole('button', { name: legacyPattern }).first().click();
      if (await modern.count()) await page.waitForFunction((tab) => new URL(location.href).searchParams.get('tab') === tab, name);
      await page.waitForTimeout(180);
    };
    await clickTab('drafts', locale === 'vi' ? /Đề xuất/ : /Proposals/);
    await capture('proposals', locale, 1440);
    await capture('proposals', locale, 390);
    await clickTab('progress', locale === 'vi' ? /Cập nhật tiến độ/ : /Update progress/);
    await capture('progress', locale, 1440);
    await capture('progress', locale, 390);
  }

  if (captureOnly) {
    result.status = 'CAPTURE_ONLY';
  } else if (red) {
    result.observations.redAssertion = 'expected the redesigned two-pane Ask workspace and described tabs';
    assert.equal(await page.locator('.project-picker').count(), 1, 'only the shared top-bar project selector is present');
    assert.equal(await page.locator('[data-testid="assistant-tab"]').count(), 3, 'all three assistant tabs have descriptions');
  } else {
    await page.evaluate((lang) => localStorage.setItem('pmo_lang', lang), 'vi');
    await page.goto(`${webBase}/hq/assistant?project=${project.id}`, { waitUntil: 'domcontentloaded' });
    await page.locator('[data-testid="assistant-tabs"]').waitFor();
    assert.equal(await page.locator('.project-picker').count(), 1, 'project selection stays in the shared header');
    assert.equal(await page.locator('[data-testid="assistant-tab"]').count(), 3, 'all three workflows have a tab');
    assert.equal(await page.locator('[data-testid="assistant-tab-description"]').count(), 3, 'each workflow has a one-line description');
    assert.equal(await page.locator('[data-testid="assistant-two-pane"]').count(), 1, 'Ask uses a question-and-result workspace');
    assert.equal(await page.locator('[data-testid="assistant-example-hint"]').count(), 1, 'sample instruction appears once');
    assert.equal(await page.locator('.assistant-compose .ai-guide-toggle').count(), 0, 'the duplicate ask guide is removed');
    assert.equal(await page.locator('.assistant-compose .ai-guide-label').count(), 0, 'sample instruction is not repeated by each group');
    assert.equal(await page.locator('[data-testid="assistant-result-empty"]').count(), 1, 'empty answer uses a clear result state');
    assert.equal(await page.getByTestId('assistant-sample').count(), 9, 'all existing example questions remain available');
    assert.match(await page.locator('[data-testid="assistant-tab-description"]').allInnerTexts().then((rows) => rows.join(' ')), /Trả lời|xem xét|chờ|kế hoạch|dự thảo/i);

    allowAsk = true;
    const askResponse = page.waitForResponse((response) => response.url().endsWith('/api/ai/ask') && response.request().method() === 'POST');
    await page.getByTestId('assistant-examples').getByRole('button').first().click();
    const response = await askResponse;
    assert.equal(response.status(), 200, 'clicking a sample asks immediately on the scratch demo database');
    const answer = await response.json();
    assert.equal(answer.answer_source, 'deterministic', 'model-off answers come from the computation path');
    await page.getByTestId('assistant-result').waitFor();
    assert.equal(await page.getByTestId('assistant-result-source').count(), 1, 'result shows its source in the shared badge style');
    const technicalDetails = page.locator('[data-testid="assistant-technical-details"]');
    assert.equal(await technicalDetails.count(), Number(Boolean(answer.provider || answer.warning || answer.code || answer.fallback_reason || answer.latency_ms != null)), 'technical details appear only when there is detail to show');
    if (await technicalDetails.count()) assert.equal(await technicalDetails.evaluate((details) => details.open), false, 'technical details stay collapsed by default');
    const answerText = await page.locator('.shell-content').innerText();
    assert(!/(?:^|\W)(count|routing|embedding|provenance)(?:\W|$)/i.test(answerText), 'technical labels stay out of the visible assistant workspace');
    assert.deepEqual(result.apiFailures, [], `no API failures: ${result.apiFailures.join(' | ')}`);
    assert.deepEqual(result.pageErrors, [], `no browser errors: ${result.pageErrors.join(' | ')}`);
    assert.deepEqual(result.loadWrites, [], `loading and browsing tabs make no business writes: ${result.loadWrites.join(' | ')}`);
    assert(Object.values(result.observations).every((overflow) => overflow === false), 'all three tabs fit the 390px viewport');
    result.status = 'PASS';
  }
  console.log(JSON.stringify(result));
} catch (error) {
  result.failure = error.message;
  console.log(JSON.stringify(result));
  throw error;
} finally {
  await browser?.close();
  if (viteServer && viteServer.exitCode === null) {
    viteServer.kill('SIGTERM');
    await once(viteServer, 'exit');
  }
  await scratchDb.close();
  mkdirSync('artifacts/ui/step6', { recursive: true });
  const evidenceName = captureOnly ? (captureBeforeOnly ? 'before-capture' : 'after-capture') : red ? 'red' : 'green';
  writeFileSync(`artifacts/ui/step6/assistant-${evidenceName}.json`, JSON.stringify(result, null, 2));
}
