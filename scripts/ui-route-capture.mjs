// Read-only desktop/mobile route capture for the operations and demo databases.
// Browser mutations are fulfilled locally and never reach either API.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import dotenv from 'dotenv';
import pg from 'pg';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { scratch } from '../tests/e2e/support/scratch.mjs';
import { DATASETS } from '../frontend/src/hq/data-catalog-definitions.js';
import { SETTINGS_PAGES } from '../frontend/src/governance/settings-pages.js';

const surface = process.argv.find((arg) => arg.startsWith('--surface='))?.slice(10) || 'demo';
if (!['ops', 'demo'].includes(surface)) throw new Error('--surface must be ops or demo');
const phase = process.argv.find((arg) => arg.startsWith('--phase='))?.slice(8) || 'before';
if (!['before', 'after'].includes(phase)) throw new Error('--phase must be before or after');
const dimensions = [{ name: '1440x900', width: 1440, height: 900 }, { name: '390x844', width: 390, height: 844 }];
const outputArg = process.argv.find((arg) => arg.startsWith('--output='))?.slice(9);
const output = resolve(outputArg || `artifacts/ui/v2-${phase}/${surface}`);
mkdirSync(output, { recursive: true });

const privateConfig = dotenv.parse(await import('node:fs').then(({ readFileSync }) => readFileSync('deploy/single-machine/pmo.env')));
const opsUrl = privateConfig.DATABASE_URL || `postgresql://${privateConfig.DB_USER || 'pmo_user'}:${privateConfig.DB_PASSWORD || 'pmo_dev_pwd'}@${privateConfig.DB_HOST || '127.0.0.1'}:${privateConfig.DB_PORT || 5433}/${privateConfig.DB_NAME || 'pmo'}`;
let testDb;
let apiBase;
let db;
let vite;
let viteLog = '';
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
  const frontendPort = surface === 'demo' ? 3387 : 3388;
  const webBase = `http://127.0.0.1:${frontendPort}`;
  vite = spawn(process.execPath, [resolve('node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(frontendPort), '--strictPort'], {
    cwd: resolve('frontend'), env: { ...process.env, VITE_API_PROXY_TARGET: apiBase }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  vite.stdout.on('data', (chunk) => { viteLog += chunk; });
  vite.stderr.on('data', (chunk) => { viteLog += chunk; });
  let webReady = false;
  for (let attempt = 0; attempt < 200; attempt++) {
    try { if ((await fetch(`${webBase}/login`)).ok) { webReady = true; break; } } catch {}
    if (vite.exitCode != null) throw new Error(`Vite exited before serving the UI: ${viteLog}`);
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
  }
  if (!webReady) throw new Error(`Vite UI server did not become ready: ${viteLog}`);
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
    ['/hq', `/hq?project=${project.id}`], ['/hq-data', `/hq/data?project=${project.id}`], ['/hq-settings', `/hq/settings?project=${project.id}`],
    ['/hq-data-readiness', `/hq/data-readiness?project=${project.id}`],
    ['/hq-suspensions', `/hq/suspensions?project=${project.id}`], ['/hq-plan-change', `/hq/plan-change?project=${project.id}`],
    ['/hq-projects', `/hq/projects?project=${project.id}`], ['/hq-project-overview', `/hq/projects/${project.id}?project=${project.id}`],
    ['/hq-progress', `/hq/progress?project=${project.id}`], ['/hq-shop', `/hq/shop?project=${project.id}`],
    ['/hq-materials', `/hq/materials?project=${project.id}`], ['/hq-manpower', `/hq/manpower?project=${project.id}`],
    ['/hq-qa', `/hq/qa?project=${project.id}`], ['/hq-payment', `/hq/payment?project=${project.id}`],
    ['/hq-issues', `/hq/issues?project=${project.id}`], ['/hq-attention', `/hq/attention?project=${project.id}`],
    ['/hq-issue-detail', `/hq/issues/item?project=${project.id}`], ['/hq-uploads', `/hq/uploads?project=${project.id}`],
    ['/hq-notifications', `/hq/notifications?project=${project.id}`], ['/hq-master-data', `/hq/master-data?project=${project.id}`],
    ['/hq-master-data-edit', `/hq/master-data/edit?project=${project.id}`], ['/hq-approval', `/hq/approval?project=${project.id}&tab=business`],
    ['/hq-approval-planner', `/hq/approval?project=${project.id}&tab=planner`],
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
  for (const dataset of DATASETS) paths.push([`/data-${dataset.id}`, `/hq/data/tables/${dataset.id}?project=${project.id}`]);
  for (const page of SETTINGS_PAGES) paths.push([`/settings-${page.path.replaceAll('/', '-')}`, `/hq/settings/${page.path}?project=${project.id}`]);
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
    let activeResult = null;
    const locales = ['vi', 'en'];
    report.locales = locales;
    const technical = /\b(?:count|counts|routing|embedding|provenance)\b/i;
    const notificationLanguageLeak = /\[ESCALATE\]|\[CEO\]|\bsubmittals?\b|\/(?:hq|field)\//i;
    const englishDate = /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:day)?\b|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?:uary|ruary|ch|il|e|y|ust|tember|ober|ember)?\b/g;
    const htmlEntity = /&(?:amp|lt|gt|quot|apos|#39);/i;
    const routeArg = process.argv.find((arg) => arg.startsWith('--route='))?.slice(8);
    const onlyRoutes = routeArg ? new Set(routeArg.split(',').map((route) => route.trim())) : null;
    for (const locale of locales) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        locale: locale === 'vi' ? 'vi-VN' : 'en-US',
      });
      await context.addInitScript(({ accessToken, sessionUser, lang }) => {
        localStorage.setItem('pmo_token', accessToken);
        localStorage.setItem('pmo_user', JSON.stringify(sessionUser));
        if (!localStorage.getItem('pmo_lang')) localStorage.setItem('pmo_lang', lang);
        window.EventSource = class CaptureEventSource {
          static CONNECTING = 0;
          static OPEN = 1;
          static CLOSED = 2;
          constructor() { this.readyState = CaptureEventSource.OPEN; }
          addEventListener() {}
          removeEventListener() {}
          close() { this.readyState = CaptureEventSource.CLOSED; }
        };
      }, { accessToken: token, sessionUser: { id: user.id, tenant_id: user.tenant_id, role: user.role, is_ceo: user.is_ceo, full_name: 'CEO' }, lang: locale });
      const page = await context.newPage();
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
      for (const [name, path] of paths.filter(([routeName]) => !onlyRoutes || onlyRoutes.has(routeName))) {
        const routeResult = { name, path, locale, pageErrors: [], consoleErrors: [], apiErrors: [], writeAttempts: [], screenshots: [], textFindings: [], viewports: [] };
        activeResult = routeResult;
        for (const viewport of dimensions) {
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          const absolute = new URL(path, webBase).toString();
          try {
            await page.goto(absolute, { waitUntil: 'domcontentloaded', timeout: 10_000 });
            await page.waitForFunction(() => Boolean(document.getElementById('root')?.textContent.trim()), { timeout: 8_000 });
            await page.waitForLoadState('networkidle', { timeout: 4_000 }).catch(() => {});
          } catch (error) {
            routeResult.pageErrors.push(`navigation: ${error.message}`);
          }
          const slug = name.replaceAll('/', '-').replace(/[^a-z0-9-]/gi, '-');
          const screenshot = `${slug}-${locale}-${viewport.name}.png`;
          await page.screenshot({ path: resolve(output, screenshot), animations: 'disabled', timeout: 10_000 }).catch((error) => routeResult.pageErrors.push(`screenshot: ${error.message}`));
          routeResult.screenshots.push(screenshot);
          routeResult.finalUrl = page.url();
          const documentLanguage = await page.locator('html').getAttribute('lang').catch(() => null);
          const horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth).catch(() => false);
          routeResult.documentLanguage = documentLanguage;
          routeResult.heading = await page.evaluate(() => document.querySelector('h1')?.textContent || null).catch(() => null);
          routeResult.horizontalOverflow ||= horizontalOverflow;
          routeResult.viewports.push({ name: viewport.name, documentLanguage, horizontalOverflow });
          if (documentLanguage !== locale && !routeResult.textFindings.some((finding) => finding.startsWith('document lang'))) routeResult.textFindings.push(`document lang is ${documentLanguage || 'missing'}, expected ${locale}`);
          const pathname = new URL(page.url()).pathname;
          const inWorkspace = pathname === '/hq' || pathname.startsWith('/hq/') || pathname === '/field' || (pathname.startsWith('/field/') && pathname !== '/field/login');
          const projectPickerCount = await page.locator('.project-picker').count();
          routeResult.viewports.at(-1).projectPickerCount = projectPickerCount;
          if (inWorkspace && projectPickerCount !== 1) routeResult.textFindings.push(`workspace has ${projectPickerCount} project selectors; expected one in the top bar`);
          const visibleText = await page.locator('body').innerText().catch(() => '');
          if (htmlEntity.test(visibleText)) routeResult.textFindings.push('visible HTML entity remains encoded');
          const technicalMatch = visibleText.match(technical);
          if (technicalMatch) routeResult.textFindings.push(`visible technical term: ${technicalMatch[0].toLowerCase()}`);
          if (locale === 'vi' && ['/hq/notifications', '/hq/settings/notifications'].includes(pathname)) {
            const leakedNotificationText = visibleText.match(notificationLanguageLeak);
            if (leakedNotificationText) routeResult.textFindings.push(`notification text leaks internal or English label: ${leakedNotificationText[0]}`);
            const notificationRows = await page.locator('[data-testid="notification-row"]').evaluateAll((rows) => rows.map((row) => {
              const details = row.querySelector('[data-testid="notification-content-details"]');
              const fullText = row.querySelector('[data-testid="notification-full-content"]');
              return {
                hasBody: row.dataset.hasBody === 'true',
                hasOpenAction: Boolean(row.querySelector('[data-testid="notification-open"]')),
                detailsClosed: !details || !details.open,
                bodyPreserved: !row.dataset.hasBody || Boolean(fullText?.textContent.trim()),
              };
            }));
            if (notificationRows.some((row) => !row.hasOpenAction || !row.detailsClosed || !row.bodyPreserved)) routeResult.textFindings.push('notification action or expandable source content is missing');
            const details = page.locator('[data-testid="notification-content-details"]').first();
            if (await details.count()) {
              await details.locator('summary').click();
              const opens = await details.evaluate((element) => element.open);
              const containsText = Boolean((await details.innerText().catch(() => '')).trim());
              await details.locator('summary').click();
              const closes = !(await details.evaluate((element) => element.open));
              if (!opens || !containsText || !closes) routeResult.textFindings.push('notification content details do not expand and collapse');
            }
          }
          englishDate.lastIndex = 0;
          const dateMatches = locale === 'vi' ? [...visibleText.matchAll(englishDate)].map((match) => match[0]) : [];
          if (dateMatches.length) routeResult.textFindings.push(`English day or month token appears in Vietnamese mode: ${[...new Set(dateMatches)].join(', ')}`);
        }
        report.routes.push(routeResult);
        console.log(`${name} (${locale}): ${routeResult.apiErrors.length} API errors, ${routeResult.consoleErrors.length} console warnings/errors`);
      }
      activeResult = null;
      await context.close();
    }
  } finally {
    await browser.close();
  }
  const failures = report.routes.filter((route) => route.pageErrors.length || route.consoleErrors.length || route.apiErrors.length || route.writeAttempts.length || route.horizontalOverflow || route.textFindings.length);
  report.status = failures.length ? 'FAIL' : 'PASS';
  writeFileSync(resolve(output, 'route-errors.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    surface,
    routeCount: report.routeCount,
    localeRouteCount: report.routes.length,
    screenshotCount: report.routes.reduce((n, route) => n + route.screenshots.length, 0),
    errors: failures.length,
    failedRoutes: failures.map(({ name, locale, apiErrors, pageErrors, consoleErrors, writeAttempts, horizontalOverflow, textFindings }) => ({ name, locale, apiErrors, pageErrors, consoleErrors, writeAttempts, horizontalOverflow, textFindings })),
    blockedBusinessWrites: report.routes.reduce((n, route) => n + route.writeAttempts.length, 0),
    status: report.status,
  }, null, 2));
  if (report.status !== 'PASS') process.exitCode = 1;
} finally {
  if (vite && vite.exitCode === null && vite.signalCode === null) { vite.kill('SIGTERM'); await once(vite, 'exit'); }
  if (db && surface === 'ops') {
    await db.query('ROLLBACK').catch(() => {});
    await db.end().catch(() => {});
  }
  if (testDb) await testDb.close();
}
