import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { scratch } from './support/scratch.mjs';

const s = await scratch({ port: 3493, prefix: 'field_readonly', fixture: true });
const base = 'http://127.0.0.1:3493';
let browser;
let report = { status: 'FAIL', writeAttempts: 0, apiFailures: 0 };

try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  const loginResponse = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  });
  const login = await loginResponse.json();
  assert(login.token, 'scratch administrator login must succeed');
  const projectsResponse = await fetch(`${base}/api/projects`, { headers: { Authorization: `Bearer ${login.token}` } });
  const projects = await projectsResponse.json();
  const project = projects[0];
  assert(project?.id, 'scratch project must be available');

  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(({ token, user }) => {
    localStorage.setItem('pmo_token', token);
    localStorage.setItem('pmo_user', JSON.stringify(user));
    localStorage.setItem('pmo_lang', 'vi');
    window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
  }, { token: login.token, user: login.user });
  const page = await context.newPage();
  const writes = [];
  const failures = [];
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    if (request.method() === 'GET' || request.method() === 'HEAD') return route.continue();
    const url = new URL(request.url());
    if (url.pathname === '/api/stream/ticket') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ticket":"test-only"}' });
    }
    writes.push({ method: request.method(), path: url.pathname });
    return route.abort('blockedbyclient');
  });
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) failures.push({ status: response.status(), path: new URL(response.url()).pathname });
  });
  for (const route of ['field/manpower', 'field/issue', 'field/daily-report']) {
    await page.goto(`${base}/${route}?project=${project.id}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(500);
  }
  report = { status: 'IN_PROGRESS', writeAttempts: writes.length, apiFailures: failures.length, writes, failures };
  assert.deepEqual(writes, [], `Opening field pages attempted a write: ${JSON.stringify(writes)}`);
  assert.deepEqual(failures, [], `Opening field pages returned API failures: ${JSON.stringify(failures)}`);
  report.status = 'PASS';
} catch (error) {
  report = { ...report, status: 'FAIL', error: error.message };
  throw error;
} finally {
  await browser?.close();
  await s.close();
  mkdirSync('artifacts/ui/step0', { recursive: true });
  writeFileSync(`artifacts/ui/step0/field-readonly-${process.argv.includes('--red') ? 'red' : 'green'}.json`, JSON.stringify(report, null, 2));
}
