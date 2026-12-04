import '../tests/tools/require-test-target.mjs';
// Read-only UI inventory. Uses the local service identity, never logs its token.
// Run against a Vite frontend: BASE_URL=http://127.0.0.1:5181 node scripts/review-product-sections.mjs
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import dotenv from 'dotenv';
import pg from 'pg';
import jwt from 'jsonwebtoken';
import { chromium } from 'playwright';
import { DATASETS } from '../frontend/src/hq/data-catalog-definitions.js';
import { SETTINGS_PAGES } from '../frontend/src/governance/settings-pages.js';

const base = process.env.BASE_URL || 'http://127.0.0.1:5181';
const output = resolve(process.env.REVIEW_OUTPUT || 'artifacts/product-sections');
mkdirSync(output, { recursive: true });
const config = process.env;
const db = new pg.Client({ connectionString: config.DATABASE_URL || `postgresql://${config.DB_USER || 'pmo_user'}:${config.DB_PASSWORD || 'pmo_dev_pwd'}@${config.DB_HOST || '127.0.0.1'}:${config.DB_PORT || 5433}/${config.DB_NAME || 'pmo'}` });
const report = { generatedAt: new Date().toISOString(), base, scope: 'Read-only local UI; business writes and model calls blocked; no mutation acceptance.', checks: [], routes: [], blockedOperations: [] };
let browser;
try {
  await db.connect();
  await db.query('BEGIN READ ONLY');
  const project = (await db.query("SELECT id, tenant_id FROM projects WHERE code='TEST-PROJECT' ORDER BY id LIMIT 1")).rows[0];
  if (!project) throw new Error('Review project is missing');
  const user = (await db.query("SELECT id, tenant_id, role, is_ceo, token_version FROM users WHERE role='admin' AND tenant_id=$1 ORDER BY id LIMIT 1", [project.tenant_id])).rows[0];
  if (!user) throw new Error('Local admin identity is missing');
  user.full_name = 'Local UI review';
  const token = jwt.sign({ sub: user.id, tenant_id: user.tenant_id, role: user.role, is_ceo: user.is_ceo, v: user.token_version ?? 0, jti: randomUUID() }, config.JWT_SECRET || 'dev-only-change-me', { expiresIn: '30m' });
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(({ token, user }) => {
    localStorage.setItem('pmo_token', token);
    localStorage.setItem('pmo_user', JSON.stringify(user));
    localStorage.setItem('pmo_lang', 'vi');
    // SSE requires a write to mint a ticket. Disable only this transport in the review.
    window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
  }, { token, user });
  const page = await context.newPage();
  let current;
  page.on('pageerror', error => current?.errors.push(error.message));
  page.on('response', response => {
    if (response.url().includes('/api/') && response.status() >= 400) current?.apiErrors.push({ path: new URL(response.url()).pathname, status: response.status() });
  });
  await page.route('**/api/**', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === '/api/stream/ticket') return route.fulfill({ status: 200, json: { ticket: 'review-transport-disabled' } });
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method()) || /\/digest$/.test(url.pathname) && url.searchParams.get('model_off') !== '1') {
      report.blockedOperations.push({ method: request.method(), path: url.pathname });
      current?.blocked.push({ method: request.method(), path: url.pathname });
      return route.fulfill({ status: 409, json: { error: 'Read-only product review: operation blocked' } });
    }
    return route.continue();
  });
  const check = (name, pass, actual) => report.checks.push({ name, pass: Boolean(pass), actual });
  const visit = async path => {
    await page.goto(`${base}${path}${path.includes('?') ? '&' : '?'}project=${project.id}`, { waitUntil: 'domcontentloaded' });
    await page.locator('.shell-content, .field-content, .field-shell').first().waitFor({ timeout: 15000 });
    // Let API-driven panels settle, without waiting for long-lived SSE.
    await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
  };
  await visit('/hq');
  await page.mouse.move(1000, 200);
  await page.waitForTimeout(400);
  const avatar = page.locator('.shell-avatar');
  const before = process.env.REVIEW_BASELINE === '1';
  await page.screenshot({ path: `${output}/sidebar-collapsed.png` });
  check('collapsed avatar hidden', !await avatar.isVisible());
  await page.locator('[data-testid="sidebar-pin"]').click();
  await page.mouse.move(1000, 200);
  await page.waitForTimeout(400);
  check('pinned avatar visible', await avatar.isVisible());
  await page.screenshot({ path: `${output}/sidebar-expanded.png` });
  if (!before) {
    await page.locator('[data-testid="sidebar-pin"]').click();
    await page.mouse.move(1000, 200);
    await page.waitForTimeout(400);
    check('unpin hides avatar', !await avatar.isVisible());
    await page.locator('.shell-sidebar').hover();
    await page.waitForTimeout(400);
    check('hover expansion shows avatar', await avatar.isVisible());
    await page.keyboard.press('Escape');
    await page.waitForTimeout(350);
    check('Escape hides avatar', !await avatar.isVisible());
    await page.mouse.move(1000, 200);
    await page.locator('#workspace-content').focus();
    await page.waitForTimeout(300);
    await page.locator('[data-testid="sidebar-pin"]').focus();
    await avatar.waitFor({ state: 'visible' });
    check('keyboard expansion shows avatar', await avatar.isVisible());
    await page.locator('#workspace-content').focus();
    await page.waitForTimeout(600);
    check('focus leaves sidebar and avatar hides', !await avatar.isVisible());
    await page.setViewportSize({ width: 1440, height: 500 });
    await page.locator('[data-workspace-id="settings"]').scrollIntoViewIfNeeded();
    const settingsRect = await page.locator('[data-workspace-id="settings"]').boundingBox();
    check('short viewport can reach settings', settingsRect?.y >= 0 && settingsRect?.y + settingsRect?.height <= 500, settingsRect);
    await page.locator('[data-workspace-id="decisions"]').scrollIntoViewIfNeeded();
    const lastRect = await page.locator('[data-workspace-id="decisions"]').boundingBox();
    check('short viewport can scroll to last workflow', lastRect?.y >= 0 && lastRect?.y + lastRect?.height <= 500, lastRect);
  }
  const routes = ['/hq', '/hq/attention', '/hq/issues', '/hq/progress', '/hq/manpower', '/hq/daily-report', '/hq/qa', '/hq/shop', '/hq/materials', '/hq/payment', '/hq/assistant', '/hq/plan-change', '/hq/suspensions', '/hq/approval', '/hq/data', '/hq/data-readiness', '/hq/uploads', '/hq/bim', '/hq/otd', ...DATASETS.map(d => `/hq/data/tables/${d.id}`), ...SETTINGS_PAGES.filter(p => p.path !== 'catalogs/edit').map(p => `/hq/settings/${p.path}`), '/field/home', '/field/daily-progress', '/field/daily-report', '/field/material', '/field/manpower', '/field/issue', '/field/sync'];
  const selected = process.env.REVIEW_ROUTES?.split(',');
  for (const path of routes.filter(path => !selected || selected.includes(path))) {
    current = { path, errors: [], apiErrors: [], blocked: [], views: [] };
    report.routes.push(current);
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await visit(path);
      const inventory = await page.evaluate(() => {
        const root = document.querySelector('.workflow-frame, .field-content') || document.querySelector('main') || document.body;
        const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
        const name = el => (el.getAttribute('aria-label') || el.getAttribute('title') || (el.labels ? [...el.labels].map(label => label.innerText).join(' ') : '') || el.innerText || el.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ').slice(0, 180);
        const elements = [...root.querySelectorAll('button, a, input, select, textarea, summary')].filter(visible).map(el => ({ tag: el.tagName.toLowerCase(), name: name(el), type: el.getAttribute('type'), testId: el.dataset.testid, href: el.getAttribute('href'), disabled: el.disabled || false }));
        const sections = [...root.querySelectorAll('section, form, .section, .card, .field-card, .form-step, .otd-filters, .otd-summary, .otd-section, .data-table, details, .filter-bar, .stat-strip, .kpi-strip, [role="tabpanel"]')].filter(visible).map(el => ({ title: el.getAttribute('aria-label') || name(el.querySelector('h1,h2,h3,summary,.section-title,.data-table-header') || el).slice(0, 100), className: el.className, testId: el.dataset.testid, controls: [...el.querySelectorAll('button,a,input,select,textarea,summary')].filter(visible).map(control => ({ tag: control.tagName.toLowerCase(), name: name(control), testId: control.dataset.testid })), rows: el.querySelectorAll('tbody tr').length, open: el.tagName === 'DETAILS' ? el.open : undefined }));
        return { headings: [...root.querySelectorAll('h1,h2,h3,.section-title')].filter(visible).map(name), sections, elements, documentOverflow: document.documentElement.scrollWidth > innerWidth, activeWorkspaces: [...document.querySelectorAll('[data-workspace-id].active')].map(el => el.dataset.workspaceId), projectPickers: document.querySelectorAll('.project-picker').length };
      });
      current.views.push({ width, height, ...inventory });
      check(`${path} ${width}: no document overflow`, !inventory.documentOverflow);
      if (path.startsWith('/hq')) check(`${path} ${width}: one active workspace`, inventory.activeWorkspaces.length === 1, inventory.activeWorkspaces);
      const slug = path.replaceAll('/', '_');
      await page.screenshot({ path: `${output}/${slug}-${width}.png`, fullPage: true });
      if (!before && path === '/hq/progress') {
        const tools = page.locator('[data-testid="schedule-tools"]');
        check(`progress ${width}: schedule tools start collapsed`, !await tools.evaluate(el => el.open));
        await tools.locator(':scope > summary').click();
        check(`progress ${width}: schedule inputs remain accessible`, await tools.locator('input[type="date"]').first().isVisible() && await tools.locator('input[list="dep-activity-ids"]').count() === 2);
        await tools.locator(':scope > summary').click();
        check(`progress ${width}: tools collapse again`, !await tools.evaluate(el => el.open));
      }
      if (!before && ['/hq/shop', '/hq/materials'].includes(path)) {
        const chart = page.locator(path === '/hq/shop' ? '[data-testid="shop-status-donut"] svg' : '[data-testid="mat-status-chart"] svg').first();
        if (await chart.count()) {
          const bounds = await chart.locator('path').evaluateAll(paths => paths.map(p => { const b = p.getBBox(); return { width: b.width, height: b.height }; }));
          check(`${path} ${width}: status chart has visible area`, bounds.some(b => b.width > 30 && b.height > 30), bounds);
        }
        const code = page.locator('.data-table td code').first();
        if (await code.count()) check(`${path} ${width}: identifier stays on one line`, await code.evaluate(el => getComputedStyle(el).whiteSpace === 'nowrap'));
      }
      if (!before && path === '/hq/payment') {
        const details = page.locator('[data-testid="pay-receivables"]');
        if (await details.count()) {
          check(`payment ${width}: supporting AR starts collapsed`, !await details.evaluate(el => el.open));
          const rows = await details.locator('tbody tr').count();
          await details.locator('summary').click();
          check(`payment ${width}: AR tables preserved on expand`, rows > 0 && await details.locator('tbody tr').first().isVisible());
          check(`payment ${width}: AR filter preserved`, await details.locator('select').isVisible());
          await details.locator('summary').click();
          check(`payment ${width}: AR collapses again`, !await details.evaluate(el => el.open));
        }
      }
      // Inspect local tab states without submitting a form or running an AI call.
      const tabs = page.locator('.workflow-frame [role="tab"]');
      current.tabStates ||= [];
      for (let index = 0; index < await tabs.count(); index++) {
        const tab = tabs.nth(index);
        if (!await tab.isVisible()) continue;
        const name = await tab.innerText();
        await tab.click();
        // Router state can commit after click resolves, while the old document
        // is still network-idle. Wait for the actual selected state first.
        await page.waitForFunction(index => document.querySelectorAll('.workflow-frame [role="tab"]')[index]?.getAttribute('aria-selected') === 'true', index, { timeout: 5000 }).catch(() => {});
        await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
        const controls = await page.locator('.workflow-frame button, .workflow-frame input, .workflow-frame select, .workflow-frame textarea').evaluateAll(elements => elements.filter(el => el.getClientRects().length).map(el => ({ tag: el.tagName.toLowerCase(), name: el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || '', testId: el.dataset.testid })));
        current.tabStates.push({ width, name, selected: await tab.getAttribute('aria-selected'), controls });
        check(`${path} ${width}: tab selects ${index}`, await tab.getAttribute('aria-selected') === 'true');
      }
    }
    console.log(`${path}: ${current.views.reduce((n, v) => n + v.sections.length, 0)} section snapshots, ${current.errors.length} JS errors, ${current.apiErrors.length} API errors`);
  }
  if (!before) {
    current = null;
    await page.setViewportSize({ width: 1440, height: 900 });
    await visit('/hq/progress');
    const log = page.locator('[data-testid="workspace-tab"][href*="daily-report"]');
    await log.click();
    check('daily log retains HQ and project', new URL(page.url()).pathname === '/hq/daily-report' && new URL(page.url()).searchParams.get('project') === String(project.id), page.url());
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.shell-hamburger').click();
    await page.waitForFunction(() => {
      const r = document.querySelector('.shell-sidebar.open')?.getBoundingClientRect();
      return r && Math.abs(r.x) < 1;
    });
    check('mobile drawer shows avatar', await avatar.isVisible());
    const drawerRect = await page.locator('.shell-sidebar').boundingBox();
    check('mobile drawer stays inside viewport', drawerRect?.x >= 0 && drawerRect?.x + drawerRect?.width <= 391, drawerRect);
    check('mobile close button available', await page.locator('.drawer-close').isVisible());
    await page.screenshot({ path: `${output}/sidebar-mobile.png` });
    await page.keyboard.press('Escape');
    check('mobile Escape closes drawer', !await page.locator('.shell-sidebar').evaluate(el => el.classList.contains('open')));
    await page.setViewportSize({ width: 1440, height: 900 });
    await visit('/hq/settings/system/security');
    const toggle = page.locator('.shell-header-right button').filter({ hasText: /^EN$/ });
    await toggle.click();
    check('language switches to EN', await page.locator('.shell-header-right button').filter({ hasText: /^VI$/ }).count() === 1);
    await page.locator('.theme-toggle').click();
    check('dark theme enabled', await page.locator('body').evaluate(el => el.classList.contains('theme-dark')));
    await page.screenshot({ path: `${output}/settings-dark-en.png` });
  }
} catch (error) {
  report.fatal = error.message;
  process.exitCode = 1;
} finally {
  await browser?.close();
  await db.query('ROLLBACK').catch(() => {});
  await db.end();
  report.status = report.fatal || !report.routes.length || report.checks.some(c => !c.pass) || report.routes.some(r => r.errors.length || r.apiErrors.length || r.blocked.length) ? 'FAIL' : 'PASS';
  writeFileSync(`${output}/review.json`, JSON.stringify(report, null, 2));
  const clean = text => String(text || '').replaceAll('|', '/').replaceAll('\n', ' ');
  const lines = ['# Kiểm kê section và element', '', `Thời điểm UTC: ${report.generatedAt}`, '', report.scope, '', 'Ảnh ghi trạng thái mặc định. JSON có thêm trạng thái tab. Nút ghi dữ liệu chỉ được kiểm kê, chưa được nghiệm thu nghiệp vụ.', ''];
  for (const route of report.routes) {
    lines.push(`## ${route.path}`, '');
    for (const view of route.views) {
      lines.push(`### ${view.width} × ${view.height}`, '', '| Section | Element nhìn thấy | Dòng dữ liệu trong DOM |', '| --- | --- | --- |');
      for (const section of view.sections) lines.push(`| ${clean(section.title || section.className)} | ${section.controls.map(c => `${c.tag}: ${clean(c.name || c.testId)}`).join('; ')} | ${section.rows} |`);
      lines.push('', 'Element toàn màn, gồm các nút ngoài section:', '', ...view.elements.map(e => `- ${e.tag}: ${clean(e.name || e.testId || e.type)}${e.disabled ? ' [disabled]' : ''}`), '');
    }
  }
  writeFileSync(`${output}/inventory.md`, lines.join('\n'));
  console.log(JSON.stringify({ status: report.status, fatal: report.fatal, routes: report.routes.length, checks: report.checks.length, failures: report.checks.filter(c => !c.pass) }, null, 2));
  if (report.status !== 'PASS') process.exitCode = 1;
}
