// Read-only desktop/mobile route capture for the operations and demo databases.
// Browser mutations are fulfilled locally and never reach either API.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import dotenv from 'dotenv';
import pg from 'pg';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { scratch } from '../tests/e2e/support/scratch.mjs';

const surface = process.argv.find((arg) => arg.startsWith('--surface='))?.slice(10) || 'demo';
if (!['ops', 'demo'].includes(surface)) throw new Error('--surface must be ops or demo');
const phase = process.argv.find((arg) => arg.startsWith('--phase='))?.slice(8) || 'before';
if (!['before', 'after'].includes(phase)) throw new Error('--phase must be before or after');
const dimensions = [{ name: '1440x900', width: 1440, height: 900 }, { name: '390x844', width: 390, height: 844 }];
const output = resolve(`artifacts/ui/v2-${phase}/${surface}`);
mkdirSync(output, { recursive: true });

const privateConfig = dotenv.parse(await import('node:fs').then(({ readFileSync }) => readFileSync('deploy/single-machine/pmo.env')));
const opsUrl = privateConfig.DATABASE_URL || `postgresql://${privateConfig.DB_USER || 'pmo_user'}:${privateConfig.DB_PASSWORD || 'pmo_dev_pwd'}@${privateConfig.DB_HOST || '127.0.0.1'}:${privateConfig.DB_PORT || 5433}/${privateConfig.DB_NAME || 'pmo'}`;
let testDb;
let apiBase;
let db;
try {
  if (surface === 'demo') {
    testDb = await scratch({ demo: true, port: 3386, prefix: 'ui_capture_demo' });
    await testDb.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1', JWT_SECRET: privateConfig.JWT_SECRET || 'dev-only-change-me' });
    apiBase = 'http://127.0.0.1:3386';
    db = testDb.db;
  } else {
    apiBase = 'http://127.0.0.1:3000';
    const readiness = await fetch(`${apiBase}/api/ready`);
    if (!readiness.ok) throw new Error(`Operational API is not ready (${readiness.status})`);
    db = new pg.Client({ connectionString: opsUrl });
    await db.connect();
    await db.query('BEGIN READ ONLY');
  }

  const project = (await db.query("SELECT id,tenant_id FROM projects WHERE code='BTE-WP4-HBC' ORDER BY id LIMIT 1")).rows[0];
  if (!project) throw new Error('BTE-WP4-HBC is missing from the selected database');
  const user = (await db.query('SELECT id,tenant_id,role,is_ceo,token_version FROM users WHERE is_ceo=true AND tenant_id=$1 ORDER BY id LIMIT 1', [project.tenant_id])).rows[0];
  if (!user) throw new Error('CEO test identity is missing from the selected database');
  const report = {
    surface,
    database: surface === 'ops' ? 'pmo (read-only)' : 'temporary demo scratch',
    routeCount: 0,
    readOnly: true,
    viewports: dimensions.map(({ name }) => name),
    routes: [],
  };
  const paths = [
    ['/login', '/login'], ['/sso-callback', '/sso/callback'], ['/upload', '/upload'], ['/field-login', '/field/login'],
    ['/hq', `/hq?project=${project.id}`], ['/hq-data-readiness', `/hq/data-readiness?project=${project.id}`],
    ['/hq-suspensions', `/hq/suspensions?project=${project.id}`], ['/hq-plan-change', `/hq/plan-change?project=${project.id}`],
    ['/hq-projects', `/hq/projects?project=${project.id}`], ['/hq-project-overview', `/hq/projects/${project.id}?project=${project.id}`],
    ['/hq-progress', `/hq/progress?project=${project.id}`], ['/hq-shop', `/hq/shop?project=${project.id}`],
    ['/hq-materials', `/hq/materials?project=${project.id}`], ['/hq-manpower', `/hq/manpower?project=${project.id}`],
    ['/hq-qa', `/hq/qa?project=${project.id}`], ['/hq-payment', `/hq/payment?project=${project.id}`],
    ['/hq-issues', `/hq/issues?project=${project.id}`], ['/hq-attention', `/hq/attention?project=${project.id}`],
    ['/hq-issue-detail', `/hq/issues/item?project=${project.id}`], ['/hq-uploads', `/hq/uploads?project=${project.id}`],
    ['/hq-notifications', `/hq/notifications?project=${project.id}`], ['/hq-master-data', `/hq/master-data?project=${project.id}`],
    ['/hq-master-data-edit', `/hq/master-data/edit?project=${project.id}`], ['/hq-approval', `/hq/approval?project=${project.id}`],
    ['/hq-approval-chains', `/hq/approval-chains?project=${project.id}`], ['/hq-health-config', `/hq/health-config?project=${project.id}`],
    ['/hq-ops', `/hq/ops?project=${project.id}`], ['/hq-security', `/hq/security?project=${project.id}`],
    ['/hq-data-security', `/hq/data-security?project=${project.id}`], ['/hq-backups', `/hq/backups?project=${project.id}`],
    ['/hq-assistant', `/hq/assistant?project=${project.id}`], ['/hq-bim', `/hq/bim?project=${project.id}`],
    ['/hq-settings', `/hq/settings?project=${project.id}`], ['/hq-ai-config', `/hq/ai-config?project=${project.id}`],
    ['/hq-audit', `/hq/audit?project=${project.id}`], ['/hq-otd', `/hq/otd?project=${project.id}`],
    ['/field', `/field?project=${project.id}`], ['/field-home', `/field/home?project=${project.id}`],
    ['/field-wbs', `/field/wbs?project=${project.id}`], ['/field-daily-progress', `/field/daily-progress?project=${project.id}`],
    ['/field-daily-report', `/field/daily-report?project=${project.id}`], ['/field-material', `/field/material?project=${project.id}`],
    ['/field-manpower', `/field/manpower?project=${project.id}`], ['/field-issue', `/field/issue?project=${project.id}`],
    ['/field-sync', `/field/sync?project=${project.id}`],
  ];
  const model = (await db.query("SELECT id FROM file_uploads WHERE project_id=$1 AND expected_doc_type='bim_model' ORDER BY id LIMIT 1", [project.id])).rows[0];
  const reportRow = (await db.query('SELECT id FROM daily_reports WHERE project_id=$1 ORDER BY id LIMIT 1', [project.id])).rows[0];
  if (model) paths.push(['/hq-bim-viewer', `/hq/bim/${model.id}?project=${project.id}`]);
  if (reportRow) paths.push(['/field-review', `/field/review/${reportRow.id}?project=${project.id}`]);
  report.routeCount = paths.length;

  const token = jwt.sign({
    sub: user.id, tenant_id: user.tenant_id, role: user.role,
    is_ceo: user.is_ceo, v: user.token_version ?? 0, jti: randomUUID(),
  }, privateConfig.JWT_SECRET || 'dev-only-change-me', { expiresIn: '30m' });
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(({ accessToken, sessionUser }) => {
      localStorage.setItem('pmo_token', accessToken);
      localStorage.setItem('pmo_user', JSON.stringify(sessionUser));
      localStorage.setItem('pmo_lang', 'vi');
      window.EventSource = class CaptureEventSource {
        static CONNECTING = 0;
        static OPEN = 1;
        static CLOSED = 2;
        constructor() { this.readyState = CaptureEventSource.OPEN; }
        addEventListener() {}
        removeEventListener() {}
        close() { this.readyState = CaptureEventSource.CLOSED; }
      };
    }, { accessToken: token, sessionUser: { id: user.id, tenant_id: user.tenant_id, role: user.role, is_ceo: user.is_ceo, full_name: 'CEO' } });
    const page = await context.newPage();
    let activeResult = null;
    page.on('pageerror', (error) => { if (activeResult) activeResult.pageErrors.push(error.message); });
    page.on('console', (message) => {
      if (activeResult && ['error', 'warning'].includes(message.type())) activeResult.consoleErrors.push(message.text().slice(0, 300));
    });
    page.on('response', (response) => {
      if (activeResult && response.url().includes('/api/') && response.status() >= 400) {
        const url = new URL(response.url());
        activeResult.apiErrors.push({ status: response.status(), path: url.pathname, requestId: response.headers()['x-request-id'] || null });
      }
    });
    await page.route('**/api/**', async (route) => {
      const request = route.request();
      if (['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return route.continue();
      const requestUrl = new URL(request.url());
      if (requestUrl.pathname === '/api/stream/ticket') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ticket: 'capture-only' }) });
      }
      if (requestUrl.pathname === '/api/stream') {
        return route.fulfill({ status: 200, contentType: 'text/event-stream', body: ': capture-only\n\n' });
      }
      activeResult?.writeAttempts.push({ method: request.method(), path: requestUrl.pathname });
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });

    for (const [name, path] of paths) {
      const routeResult = { name, path, pageErrors: [], consoleErrors: [], apiErrors: [], writeAttempts: [], screenshots: [] };
      activeResult = routeResult;
      for (const viewport of dimensions) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        const absolute = new URL(path, apiBase).toString();
        try {
          await page.goto(absolute, { waitUntil: 'commit', timeout: 10_000 });
          await page.waitForTimeout(600);
        } catch (error) {
          routeResult.pageErrors.push(`navigation: ${error.message}`);
        }
        const slug = name.replaceAll('/', '-').replace(/[^a-z0-9-]/gi, '-');
        const screenshot = `${slug}-${viewport.name}.png`;
        await page.screenshot({ path: resolve(output, screenshot), animations: 'disabled', timeout: 10_000 }).catch((error) => routeResult.pageErrors.push(`screenshot: ${error.message}`));
        routeResult.screenshots.push(screenshot);
        routeResult.finalUrl = page.url();
        routeResult.heading = await page.evaluate(() => document.querySelector('h1')?.textContent || null).catch(() => null);
        routeResult.horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth).catch(() => false);
      }
      report.routes.push(routeResult);
      console.log(`${name}: ${routeResult.apiErrors.length} API errors, ${routeResult.consoleErrors.length} console warnings/errors`);
    }
    activeResult = null;
    await context.close();
  } finally {
    await browser.close();
  }
  writeFileSync(resolve(output, 'route-errors.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    surface,
    routeCount: report.routeCount,
    screenshotCount: report.routes.reduce((n, route) => n + route.screenshots.length, 0),
    errors: report.routes.filter((route) => route.apiErrors.length || route.pageErrors.length || route.consoleErrors.length).length,
    blockedBusinessWrites: report.routes.reduce((n, route) => n + route.writeAttempts.length, 0),
  }, null, 2));
} finally {
  if (db && surface === 'ops') {
    await db.query('ROLLBACK').catch(() => {});
    await db.end().catch(() => {});
  }
  if (testDb) await testDb.close();
}
