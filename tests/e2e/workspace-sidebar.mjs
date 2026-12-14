import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { scratch } from './support/scratch.mjs';
import { seedTestAccounts } from '../tools/fixture-data.mjs';

const serverPort = 3493;
const s = await scratch({ prefix: 'workspace_sidebar', port: serverPort });
const base = `http://127.0.0.1:${serverPort}`;
let browser;
let result = { status: 'FAIL' };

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
    "INSERT INTO projects(tenant_id,code,name_vi) VALUES(1,'SYNTHETIC-WORKSPACE','Synthetic workspace') RETURNING id",
  )).rows[0].id;

  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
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
    if (request.method() === 'GET' || request.method() === 'HEAD') {
      const url = new URL(request.url());
      if (url.searchParams.get('limit') === '1' && url.pathname.includes('/issues')) {
        return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'X-Total-Count': '101' }, body: '[]' });
      }
      if (url.searchParams.get('limit') === '1' && ['/shop-drawings', '/material-submittals'].includes(url.pathname.replace('/api', ''))) {
        return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'X-Total-Count': '0' }, body: '[]' });
      }
      if (url.searchParams.get('limit') === '1' && url.pathname.includes('/payment-requests')) {
        return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'X-Total-Count': '0' }, body: '[]' });
      }
      return route.continue();
    }
    if (new URL(request.url()).pathname === '/api/stream/ticket') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ticket":"test-only"}' });
    }
    return route.abort('blockedbyclient');
  });

  await page.goto(`${base}/hq?project=${projectId}`, { waitUntil: 'domcontentloaded' });
  const navItems = page.getByTestId('workspace-nav-item');
  await page.locator('[data-workspace-id=decisions]').waitFor();
  assert.equal(await navItems.count(), 11, 'sidebar must contain eleven CEO-visible workspaces');
  assert.equal(await page.locator('.group-toggle').count(), 0, 'workspace sidebar must not have group headings');
  const sidebarNav = page.locator('.shell-menu');
  const navFits = await sidebarNav.evaluate((node) => node.scrollHeight <= node.clientHeight + 1);
  assert(navFits, 'all desktop workspaces must fit without a sidebar scrollbar');
  assert.equal(await page.getByTestId('workspace-tabs').count(), 0, 'control center has no secondary tabs');
  const alertWorkspace = navItems.filter({ hasText: /Cảnh báo|Alerts/ });
  await alertWorkspace.getByTestId('workspace-nav-badge').waitFor();
  assert.equal(await alertWorkspace.getByTestId('workspace-nav-badge').innerText(), '99+');
  assert((await alertWorkspace.locator('svg').count()) > 0, 'badge must not replace its icon');
  assert.equal(await navItems.filter({ hasText: /Kế hoạch & Quyết định|Plans & Decisions/ }).getByTestId('workspace-nav-badge').count(), 0, 'a zero approval count should not look like an alert');

  await alertWorkspace.click();
  const alertTabs = page.getByTestId('workspace-tabs');
  await alertTabs.waitFor();
  await alertTabs.getByRole('link', { name: /Sự cố|Incidents/ }).click();
  assert.match(page.url(), /\/hq\/issues/);
  await alertWorkspace.click();
  assert.match(page.url(), /\/hq\/issues/, 'workspace should reopen its most recently used tab');

  await page.getByRole('button', { name: 'EN', exact: true }).click();
  assert.deepEqual(await page.getByTestId('workspace-breadcrumb').locator('span').allInnerTexts(), ['Alerts & Incidents', 'Incidents']);
  assert.equal(await alertWorkspace.locator('.workspace-nav-label').innerText(), 'Alerts & Incidents');
  await page.getByRole('button', { name: 'VI', exact: true }).click();
  assert.equal(await alertWorkspace.locator('.workspace-nav-label').innerText(), 'Cảnh báo & Sự cố');

  await page.getByRole('button', { name: /Mở rộng thanh bên|Expand sidebar/ }).click();
  assert.equal(await navItems.count(), 11, 'pinned-expanded mode must keep all workspace links');
  await page.getByRole('button', { name: /Thu gọn thanh bên|Collapse sidebar/ }).click();
  assert.equal(await navItems.count(), 11, 'rail mode must keep all workspace links');
  assert((await navItems.first().locator('svg').count()) > 0, 'rail mode must preserve workspace icons');
  mkdirSync('artifacts/ui/v2-after/detail', { recursive: true });
  await page.screenshot({ path: 'artifacts/ui/v2-after/detail/workspace-rail-1440x900.png' });
  assert(pageErrors.length === 0, pageErrors.join(' | '));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: /Mở menu|Open menu/ }).click();
  const drawer = page.locator('.shell-sidebar.open');
  await drawer.waitFor();
  await page.waitForFunction(() => {
    const panel = document.querySelector('.shell-sidebar.open');
    return panel && Math.abs(panel.getBoundingClientRect().left) < 0.5;
  });
  assert.equal(await navItems.count(), 11, 'mobile drawer must expose all workspaces');
  const drawerMetrics = await drawer.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    return { width: rect.width, left: rect.left, zIndex: getComputedStyle(node).zIndex };
  });
  assert(drawerMetrics.width >= 250 && Math.abs(drawerMetrics.left) < 0.5, JSON.stringify(drawerMetrics));
  const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert.equal(mobileOverflow, false, 'workspace shell must not overflow horizontally on mobile');
  await page.screenshot({ path: 'artifacts/ui/v2-after/detail/workspace-drawer-390x844.png' });
  result = { status: 'PASS', workspaces: 11, tabsDeepLink: true, lastTabRestored: true, badgeOver99: true, localeSwitch: true, desktopNavFits: navFits, mobileDrawer: drawerMetrics, mobileOverflow: false, pageErrors };
  console.log(JSON.stringify(result));
} finally {
  await browser?.close();
  await s.close();
  mkdirSync('artifacts/ui/step1', { recursive: true });
  const suffix = process.argv.includes('--red') ? 'red' : 'green';
  writeFileSync(`artifacts/ui/step1/workspace-sidebar-${suffix}.json`, JSON.stringify(result, null, 2));
}
