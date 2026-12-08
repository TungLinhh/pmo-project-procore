import '../tools/require-test-target.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { seedScenario } from '../tools/guided-scenario.mjs';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { scratch } from './support/scratch.mjs';

const db = await scratch({ prefix: 'guided_ui_step7', port: 3520, fixture: true });
const base = 'http://127.0.0.1:3520';
const web = 'http://127.0.0.1:3521';
const red = process.argv.includes('--red');
const captureOnly = process.argv.includes('--capture-only');
const report = { status: 'FAIL', apiFailures: [], browserErrors: [], screenshots: [], mobileOverflow: {}, observedWrites: [] };
let allowBusinessWrites = false;
let vite;
let browser;

try {
  await seedScenario(db.db);
  await db.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  vite = spawn(process.execPath, [resolve('node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '3521', '--strictPort'], {
    cwd: resolve('frontend'), env: { ...process.env, VITE_API_PROXY_TARGET: base }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  // Không nuốt log của Vite: cổng bận/cấu hình sai phải đọc được.
  let viteLog = '';
  vite.stdout.on('data', (d) => { viteLog += d; });
  vite.stderr.on('data', (d) => { viteLog += d; });
  let ready = false;
  for (let i = 0; i < 200; i++) {
    try { if ((await fetch(`${web}/login`)).ok) { ready = true; break; } } catch {}
    if (vite.exitCode != null) throw Error(`Vite exited before becoming ready: ${viteLog.slice(-2000)}`);
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
  }
  assert(ready, `isolated Vite server is ready${ready ? '' : `: ${viteLog.slice(-2000)}`}`);
  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  });
  const session = await login.json();
  assert(session.token, 'scratch admin is available');
  const project = (await db.db.query("SELECT id FROM projects WHERE code='TEST-GUIDED'")).rows[0];
  assert(project?.id, 'synthetic guided project exists');

  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(({ token, user }) => {
    localStorage.setItem('pmo_token', token);
    localStorage.setItem('pmo_user', JSON.stringify(user));
    if (!localStorage.getItem('pmo_lang')) localStorage.setItem('pmo_lang', 'vi');
    window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
  }, { token: session.token, user: session.user });
  const page = await context.newPage();
  page.on('pageerror', (error) => report.browserErrors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') report.browserErrors.push(`console: ${message.text()}`); });
  page.on('response', (response) => { if (response.url().includes('/api/') && response.status() >= 400) report.apiFailures.push(`${response.status()} ${response.url()}`); });
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'GET' || request.method() === 'HEAD') return route.continue();
    if (url.pathname === '/api/stream/ticket' || url.pathname === '/api/me/locale' || allowBusinessWrites) return route.continue();
    report.observedWrites.push(`${request.method()} ${url.pathname}`);
    return route.abort('blockedbyclient');
  });

  const roots = ['artifacts/ui/v2-before/planning', 'artifacts/ui/v2-after/planning'];
  for (const root of roots) mkdirSync(root, { recursive: true });
  const routes = [
    ['plan', `/hq/plan-change?project=${project.id}`, '[data-testid="plan-change"]'],
    ['suspension', `/hq/suspensions?project=${project.id}`, '[data-testid="suspensions-screen"]'],
    ['approval', `/hq/approval?project=${project.id}`, '.page-header'],
  ];
  const capture = async (locale, width, label = new URL(page.url()).pathname.split('/').pop()) => {
    const viewport = width === 1440 ? { width: 1440, height: 900 } : { width: 390, height: 844 };
    await page.setViewportSize(viewport);
    const closeDrawer = page.locator('.drawer-close');
    if (width === 390) {
      if (await closeDrawer.isVisible().catch(() => false)) await closeDrawer.evaluate((element) => element.click());
      await page.waitForFunction(() => !document.querySelector('.shell-sidebar')?.classList.contains('open'), { timeout: 3000 });
      await page.waitForTimeout(250);
    } else await page.waitForTimeout(120);
    if (width === 390) report.mobileOverflow[`${label}-${locale}`] = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    const root = red || captureOnly ? 'v2-before' : 'v2-after';
    const name = `${label}-${locale}-${width}x${viewport.height}.png`;
    const path = `${root === 'v2-before' ? roots[0] : roots[1]}/${name}`;
    report.screenshots.push(path);
    await page.screenshot({ path });
  };
  await page.goto(`${web}/login`, { waitUntil: 'domcontentloaded' });
  for (const locale of ['vi', 'en']) {
    await page.evaluate((lang) => localStorage.setItem('pmo_lang', lang), locale);
    for (const [name, path, selector] of routes) {
      await page.goto(`${web}${path}`, { waitUntil: 'domcontentloaded' });
      await page.locator(selector).waitFor({ timeout: 10000 });
      assert.equal(await page.locator('html').getAttribute('lang'), locale, `the ${locale.toUpperCase()} capture uses its requested locale`);
      for (const width of [1440, 390]) {
        await capture(locale, width, name);
        if (width === 1440) await page.evaluate(() => window.scrollTo(0, 0));
      }
      report[`${name}-${locale}-title`] = await page.locator('h1').first().innerText().catch(() => '');
    }
  }
  if (captureOnly) report.status = 'CAPTURE_ONLY';
  else {
    report.redAssertion = 'the planner uses a gated wizard, CEO/Admin approvals are grouped by set, and resume reviews all four pillars';
    await page.evaluate(() => { localStorage.setItem('pmo_lang', 'vi'); });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.goto(`${web}/hq/plan-change?project=${project.id}`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('planner-step-panel').waitFor();
    assert.equal(await page.locator('[data-testid="planner-step-panel"]').count(), 1, 'only the current planner step is displayed');
    assert.equal(await page.locator('[data-testid="planner-step-panel"] [data-testid="planner-submit"]').count(), 1, 'input fields live inside the current step');
    assert.equal(await page.getByTestId('planner-activity').inputValue(), '', 'activity input is never prefilled with a sample ID');
    assert.equal(await page.getByTestId('planner-days').inputValue(), '', 'delay days are never prefilled');
    assert.equal(await page.getByTestId('planner-reason').inputValue(), '', 'reason is never prefilled with test text');
    assert.equal(await page.locator('[data-testid="planner-compare-step"]').count(), 0, 'the compare step remains closed until valid inputs are submitted');

    await page.goto(`${web}/hq/plan-change?project=${project.id}&step=decision`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('planner-decision-step').waitFor();
    assert.equal(await page.getByRole('button', { name: 'Trước', exact: true }).count(), 0, 'an empty draft list has no previous-page control');
    assert.equal(await page.getByRole('button', { name: 'Tiếp', exact: true }).count(), 0, 'an empty draft list has no next-page control');

    allowBusinessWrites = true;
    const firstActivity = (await db.db.query('SELECT id, zone_id, plan_start_date::text AS start_date FROM construction_schedule_items WHERE project_id=$1 ORDER BY id LIMIT 1', [project.id])).rows[0];
    assert(firstActivity?.id, 'the synthetic project has a schedule item for the scenario');
    await page.goto(`${web}/hq/plan-change?project=${project.id}`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('planner-activity').fill(String(firstActivity.id));
    await page.getByTestId('planner-days').fill('21');
    await page.getByTestId('planner-reason').fill('SYNTHETIC rain delay review');
    const createResponse = page.waitForResponse((response) => response.url().endsWith('/decision-sets') && response.request().method() === 'POST');
    await page.getByTestId('planner-submit').click();
    const created = await createResponse;
    assert.equal(created.status(), 201, `option set was calculated in scratch: ${await created.text()}`);
    const set = await created.json();
    assert(set.drafts.length >= 3, `TEST-GUIDED produces at least three feasible alternatives: ${JSON.stringify(set.unavailable)}`);
    report.createdSet = { id: set.id, project_id: project.id, draft_count: set.drafts.length, db_rows: (await db.db.query('SELECT count(*)::int AS n FROM planner_drafts WHERE decision_set_id=$1 AND status=\'DRAFT\'', [set.id])).rows[0].n };
    const queueProbe = await fetch(`${base}/api/planner/approval-queue?limit=25&offset=0`, { headers: { Authorization: `Bearer ${session.token}` } });
    report.queueProbe = { status: queueProbe.status, total: queueProbe.headers.get('X-Total-Count'), rows: (await queueProbe.json()).map((row) => ({ id: row.id, project_id: row.project_id, drafts: row.drafts?.length })) };
    await page.getByTestId('planner-compare-step').waitFor();
    assert.equal(await page.getByTestId('decision-alternative').count(), set.drafts.length, 'comparison shows every feasible stored alternative');
    assert.equal(await page.locator('.decision-alternative .recommendation-badge').count(), 1, 'the highest-ranked option has one recommendation marker');
    await capture('vi', 1440, 'plan-options');
    await capture('vi', 390, 'plan-options');
    const costValues = await page.locator('.decision-differences').innerText().catch(() => '');
    assert(!/0\s*(₫|VND|\$)/.test(costValues), 'unknown costs are not rendered as zero');

    await page.getByTestId('planner-choose-ACCEPT_DELAY').click();
    await page.getByTestId('planner-review-step').waitFor();
    assert.equal(await page.getByTestId('planner-approve').isDisabled(), true, 'CEO/Admin approval requires a reason');
    await page.getByTestId('planner-approval-reason').fill('SYNTHETIC review only');
    assert.equal(await page.getByTestId('planner-approve').isDisabled(), false, 'a reason enables the approval action');
    await capture('vi', 1440, 'plan-review');
    await capture('vi', 390, 'plan-review');
    await page.goto(`${web}/hq/approval?project=${project.id}&tab=planner`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('planner-approval-queue').waitFor();
    await page.getByTestId('approval-decision-set').first().waitFor({ timeout: 10000 });
    assert.equal(await page.getByTestId('approval-decision-set').count(), 1, 'the central queue groups pending drafts by their decision set');
    assert.equal(await page.getByTestId('approval-decision-set').locator('h3').first().innerText().then((value) => value.includes('TEST-GUIDED')), true, 'the grouped item carries its project identity');
    await page.getByTestId(`approval-open-set-${set.id}`).click();
    await page.getByTestId('approval-set-review').waitFor();
    assert.equal(await page.getByTestId('decision-alternative').count(), set.drafts.length, 'the approval center shows the whole option set together');
    await capture('vi', 1440, 'approval-planner');
    await capture('vi', 390, 'approval-planner');
    assert(set.drafts.some((item) => item.result.option === 'RESEQUENCE'), 'the synthetic project has an explicitly approved overlap alternative');
    await page.getByTestId('planner-choose-RESEQUENCE').click();
    await page.getByTestId('approval-choice').waitFor();
    assert.equal(await page.getByTestId('approval-apply-choice').isDisabled(), true, 'self approval stays disabled without a reason');
    await page.getByTestId('approval-decision-reason').fill('SYNTHETIC self approval reason');
    const approvalResponse = page.waitForResponse((response) => response.url().endsWith('/approve') && response.request().method() === 'POST');
    await page.getByTestId('approval-apply-choice').click();
    await page.getByTestId('confirm-accept').click();
    const applied = await approvalResponse;
    assert.equal(applied.status(), 200, `selected option applies with one approval transaction: ${await applied.text()}`);
    const finalSet = await (await applied.json());
    assert.equal(finalSet.drafts.filter((item) => item.status === 'APPROVED').length, 1, 'one option was approved');
    assert.equal(finalSet.drafts.filter((item) => item.status === 'SUPERSEDED').length, set.drafts.length - 1, 'unselected drafts are marked superseded');
    const secondDecision = await fetch(`${base}/api/projects/${project.id}/decision-sets/${set.id}/approve`, {
      method: 'POST', headers: { Authorization: `Bearer ${session.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ draft_id: set.drafts[1].id, reason: 'SYNTHETIC second approval must fail' }),
    });
    assert.equal(secondDecision.status, 409, 'a second approval for the same set is rejected');

    await page.goto(`${web}/hq/suspensions?project=${project.id}`, { waitUntil: 'domcontentloaded' });
    await page.getByTestId('hold-scope-step').waitFor();
    assert.equal(await page.getByTestId('planner-step-panel').getAttribute('data-step'), 'scope', 'a new hold starts with scope');
    assert.equal(await page.getByTestId('hold-reason').count(), 0, 'reason step is not visible before scope is valid');
    await page.locator('[data-testid="hold-scope-step"] select').selectOption('zone');
    await page.getByTestId('hold-scope-ids').fill(String(firstActivity.zone_id));
    await page.getByTestId('hold-scope-next').click();
    await page.getByTestId('hold-reason-step').waitFor();
    assert.equal(await page.getByTestId('planner-step-panel').getAttribute('data-step'), 'reason', 'the hold reason is a separate step');
    await page.getByTestId('hold-reason').fill('SYNTHETIC scoped pause review');
    const startDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    await page.getByTestId('hold-start').fill(startDate);
    const holdResponse = page.waitForResponse((response) => response.url().endsWith('/suspensions') && response.request().method() === 'POST');
    await page.getByTestId('hold-create').click();
    const hold = await (await holdResponse).json();
    assert.equal(await page.getByTestId('planner-step-panel').getAttribute('data-step'), 'preview', 'creating the hold produces a separate frozen-scope preview');
    await page.getByTestId('hold-preview-next').click();
    assert.equal(await page.getByTestId('planner-step-panel').getAttribute('data-step'), 'confirm', 'approval is the final hold step');
    await page.getByTestId('hold-decision-reason').fill('SYNTHETIC hold self approval');
    const holdApproval = page.waitForResponse((response) => response.url().endsWith('/approve') && response.request().method() === 'POST');
    await page.getByTestId('hold-approve').click();
    assert.equal((await holdApproval).status(), 200, 'the hold is approved only after the final confirmation step');
    await page.getByTestId('resume-review').click();
    await page.getByTestId('resume-checklist').waitFor();
    assert.equal(await page.locator('.resume-pillar-card').count(), 4, 'resume review groups current evidence under all four pillars');
    await capture('vi', 1440, 'resume-review');
    await capture('vi', 390, 'resume-review');
    assert.equal(await page.getByTestId('resume-submit').isDisabled(), true, 'resume options remain closed until date, capacity, and reason are supplied');
    const resumeDate = new Date(Date.parse(firstActivity.start_date) + 30 * 86400000).toISOString().slice(0, 10);
    await page.getByTestId('resume-date').fill(resumeDate);
    await page.getByTestId('resume-days').fill('20');
    await page.getByTestId('resume-reason').fill('SYNTHETIC resume review');
    const resumeResponse = page.waitForResponse((response) => response.url().endsWith('/resume-decision-set') && response.request().method() === 'POST');
    await page.getByTestId('resume-submit').click();
    const resumeSet = await (await resumeResponse).json();
    report.resumeSet = { drafts: resumeSet.drafts?.length, unavailable: resumeSet.unavailable };
    assert(resumeSet.drafts.length >= 2, 'resume produces only feasible options based on recorded reference rates');
    await page.getByTestId('resume-options-step').waitFor();
    await page.getByTestId(`planner-choose-${resumeSet.drafts[0].result.option}`).click();
    await page.getByTestId('resume-approval-step').waitFor();
    assert.equal(await page.getByTestId('resume-approve').isDisabled(), true, 'resume approval requires a reason');
    await page.getByTestId('resume-decision-reason').fill('SYNTHETIC resume self approval');
    await capture('vi', 1440, 'resume-approval');
    await capture('vi', 390, 'resume-approval');
    const languageSwitch = page.getByRole('button', { name: 'EN', exact: true });
    if (await languageSwitch.count()) await languageSwitch.click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    await capture('en', 1440, 'resume-approval');
    await capture('en', 390, 'resume-approval');

    report.status = 'PASS';
  }
  assert.deepEqual(report.apiFailures, [], 'page navigation does not return API errors');
  assert.deepEqual(report.browserErrors, [], 'page navigation does not log browser errors');
  assert.deepEqual(report.observedWrites, [], 'page navigation does not write business data');
  assert(Object.values(report.mobileOverflow).every((value) => value === false), 'all captured mobile pages fit the viewport width');
  console.log(JSON.stringify(report));
} catch (error) {
  report.failure = error.message;
  console.log(JSON.stringify(report));
  throw error;
} finally {
  await browser?.close();
  if (vite && vite.exitCode === null) { vite.kill('SIGTERM'); await once(vite, 'exit'); }
  await db.close();
  mkdirSync('artifacts/ui/step7', { recursive: true });
  writeFileSync(`artifacts/ui/step7/planner-workspace-${captureOnly ? 'capture' : red ? 'red' : 'green'}.json`, JSON.stringify(report, null, 2));
}
