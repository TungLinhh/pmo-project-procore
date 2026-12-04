import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { scratch } from './support/scratch.mjs';
import { seedTestAccounts } from '../tools/fixture-data.mjs';

const serverPort = 3492;
const s = await scratch({ prefix: 'ui_foundation', port: serverPort });
const base = `http://127.0.0.1:${serverPort}`;
let result;
let browser;

try {
  await seedTestAccounts(s.db);
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  const loginResponse = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'ceo@hbg.com', password: 'admin123' }),
  });
  const login = await loginResponse.json();
  assert(login.token, 'scratch administrator login must succeed');

  const projectId = (await s.db.query(
    "INSERT INTO projects(tenant_id,code,name_vi) VALUES(1,'SYNTHETIC-UI-FOUNDATION','Synthetic UI test') RETURNING id",
  )).rows[0].id;
  const draftsResponse = await fetch(`${base}/api/projects/${projectId}/planner-drafts?limit=25&offset=0`, {
    headers: { Authorization: `Bearer ${login.token}` },
  });
  const drafts = await draftsResponse.json();
  assert.equal(draftsResponse.status, 200, JSON.stringify(drafts));
  assert.deepEqual(drafts, []);
  assert.equal(draftsResponse.headers.get('x-total-count'), '0');

  await s.db.query("DELETE FROM schema_migrations WHERE filename='9999bh_planner_decision_sets.sql'");
  const readinessResponse = await fetch(`${base}/api/ready`);
  const readiness = await readinessResponse.json();
  assert.equal(readinessResponse.status, 503, JSON.stringify(readiness));
  assert.equal(readiness.status, 'migration_pending');
  assert.equal(readiness.code, 'DATABASE_MIGRATIONS_PENDING');
  assert.deepEqual(readiness.migrations.pending, ['9999bh_planner_decision_sets.sql']);
  browser = await chromium.launch();
  const context = await browser.newContext();
  await context.addInitScript(({ token, user }) => {
    localStorage.setItem('pmo_token', token);
    localStorage.setItem('pmo_user', JSON.stringify(user));
    localStorage.setItem('pmo_lang', 'vi');
    window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
  }, { token: login.token, user: login.user });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    if (request.method() === 'GET' || request.method() === 'HEAD') return route.continue();
    if (new URL(request.url()).pathname === '/api/stream/ticket') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ticket":"test-only"}' });
    }
    return route.abort('blockedbyclient');
  });
  await page.goto(`${base}/hq/plan-change?project=${projectId}`, { waitUntil: 'domcontentloaded' });
  const notice = page.getByTestId('db-migration-notice');
  await notice.waitFor({ timeout: 10_000 });
  const noticeText = await notice.innerText();
  assert(noticeText.includes('Cần cập nhật cơ sở dữ liệu'), noticeText);
  assert(noticeText.includes('Mã yêu cầu'), noticeText);
  assert.equal(pageErrors.length, 0, pageErrors.join(' | '));
  result = { status: 'PASS', draftsStatus: draftsResponse.status, emptyTotal: Number(draftsResponse.headers.get('x-total-count')), readinessStatus: readinessResponse.status, pending: readiness.migrations.pending, noticeVisible: true, requestIdVisible: true };
  console.log(JSON.stringify(result));
} finally {
  await browser?.close();
  await s.close();
  mkdirSync('artifacts/ui/step0', { recursive: true });
  writeFileSync(`artifacts/ui/step0/foundation-${process.argv.includes('--red') ? 'red' : 'green'}.json`, JSON.stringify(result || { status: 'FAIL' }, null, 2));
}
