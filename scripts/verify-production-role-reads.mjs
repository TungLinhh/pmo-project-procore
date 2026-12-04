import '../tests/tools/require-test-target.mjs';
// Read-only verification of the managed local service. Never executes business writes.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import dotenv from 'dotenv';
import pg from 'pg';
import jwt from 'jsonwebtoken';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const base = process.env.BASE_URL;
const output = process.argv.find(arg => arg.startsWith('--output='))?.slice(9) || 'artifacts/role-workflows/production';
const extended = process.argv.includes('--extended');
mkdirSync(output, { recursive: true });
const config = process.env;
const db = new pg.Client({ connectionString: config.DATABASE_URL || `postgresql://${config.DB_USER || 'pmo_user'}:${config.DB_PASSWORD || 'pmo_dev_pwd'}@${config.DB_HOST || '127.0.0.1'}:${config.DB_PORT || 5433}/${config.DB_NAME || 'pmo'}` });
const checks = [];
let browser;
try {
  await db.connect(); await db.query('BEGIN READ ONLY');
  const project = (await db.query("SELECT id,tenant_id FROM projects WHERE code='TEST-PROJECT' ORDER BY id LIMIT 1")).rows[0];
  assert(project);
  browser = await chromium.launch();
  for (const role of (extended ? ['admin', 'ceo', 'site', 'pm', 'pmo', 'accounting'] : ['admin', 'ceo', 'site', 'pm'])) {
    const user = (await db.query("SELECT id,tenant_id,role,is_ceo,token_version,name AS full_name FROM users WHERE tenant_id=$1 AND (CASE WHEN $2='ceo' THEN is_ceo=true ELSE role::text=$2 AND is_ceo=false END) ORDER BY id LIMIT 1", [project.tenant_id, role])).rows[0];
    assert(user, `${role} account exists`);
    const token = jwt.sign({ sub: user.id, tenant_id: user.tenant_id, role: user.role, is_ceo: user.is_ceo, v: user.token_version ?? 0, jti: randomUUID() }, config.JWT_SECRET || 'dev-only-change-me', { expiresIn: '10m' });
    const headers = { Authorization: `Bearer ${token}` };
    if (role === 'ceo') {
      const response = await fetch(`${base}/api/me/permissions`, { headers }); const data = await response.json();
      assert.equal(response.status, 200); assert.equal(data.permissions.issue.write, false); assert.equal(data.permissions.material.write, false); assert.equal(data.permissions.control.apply, 'all');
      checks.push({ role, check: 'CEO keeps read/approval/control scope without admin data-entry privileges', status: 'PASS' });
      if (!extended) continue;
    }
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(({ token, user }) => { localStorage.setItem('pmo_token', token); localStorage.setItem('pmo_user', JSON.stringify(user)); localStorage.setItem('pmo_lang', 'vi'); window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} }; }, { token, user });
    const page = await context.newPage(); const errors = [], failures = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', response => { if (response.url().includes('/api/') && response.status() >= 400) failures.push({ status: response.status(), path: new URL(response.url()).pathname }); });
    await page.route('**/api/**', route => {
      const request = route.request();
      if (new URL(request.url()).pathname === '/api/stream/ticket') return route.fulfill({ status: 200, json: { ticket: 'read-only-disabled-stream' } });
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return route.abort('blockedbyclient');
      return route.continue();
    });
    const path = role === 'site' ? '/hq/data' : role === 'pm' ? '/hq/settings' : ['ceo', 'pmo'].includes(role) ? '/hq/settings/work-calendar' : role === 'accounting' ? '/hq/settings/catalogs' : '/hq';
    await page.goto(`${base}${path}?project=${project.id}`, { waitUntil: 'domcontentloaded' });
    await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
    await page.mouse.move(1000, 200);
    if (role === 'admin') {
      await page.waitForFunction(() => document.querySelectorAll('[data-testid="pillar-card"]').length === 4 && document.querySelector('.shell-sidebar')?.dataset.expanded === 'false');
      assert.equal(await page.locator('.shell-avatar').isVisible(), false);
      assert.equal(await page.getByTestId('dashboard-weekly').count(), 0);
      await page.screenshot({ path: `${output}/control-center-desktop.png` });
      await page.locator('.shell-content').evaluate(el => el.scrollTo(0, el.scrollHeight));
      await page.screenshot({ path: `${output}/control-center-lower.png` });
      await page.getByTestId('dashboard-more').locator(':scope > summary').click();
      await page.getByTestId('dashboard-weekly').waitFor();
      await page.getByTestId('dashboard-more').locator(':scope > summary').click();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForFunction(() => document.querySelector('.shell-sidebar')?.getBoundingClientRect().right <= 1);
      await page.locator('.shell-content').evaluate(el => el.scrollTo(0, el.scrollHeight));
      await page.getByTestId('dashboard-more').scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${output}/control-center-mobile-lower.png` });
    }
    if (role === 'site') {
      await page.getByTestId('data-hub').waitFor();
      const response = await fetch(`${base}/api/data-catalog?project_id=${project.id}`, { headers }); const data = await response.json();
      assert.equal(response.status, 200, JSON.stringify(data));
      for (const id of ['departments', 'payments']) { const dataset = data.datasets.find(item => item.id === id); assert.equal(dataset.available, false); assert.equal(dataset.total, null); }
      assert.equal(await page.locator('[data-workspace-id="decisions"]').count(), 0);
    }
    if (role === 'pm') assert.notEqual(new URL(page.url()).pathname, '/hq/settings/ai-models');
    if (['ceo', 'pmo'].includes(role)) {
      await page.getByTestId('holiday-refresh').waitFor();
      assert.equal(await page.getByTestId('holiday-name').count(), 0);
      assert.equal(await page.locator('.settings-page-content input[type=date]').count(), 0);
    }
    if (role === 'accounting') {
      await page.locator('.settings-page-content .data-table').waitFor();
      await page.screenshot({ path: `${output}/accounting-catalog.png`, fullPage: true });
      const headerActions = await page.locator('.settings-page-content .page-header-right button').allTextContents();
      assert(headerActions.every(text => ['Làm mới', 'Tải lại'].includes(text.trim())), JSON.stringify(headerActions));
      assert.equal(await page.locator('.settings-page-content tbody button').count(), 0, JSON.stringify(await page.locator('.settings-page-content tbody button').allTextContents()));
    }
    assert.equal(await page.locator('.workflow-frame [role="alert"]').count(), 0);
    assert.deepEqual(errors, []); assert.deepEqual(failures, []);
    checks.push({ role, check: path, status: 'PASS', writes: 'blocked', jsErrors: errors, apiErrors: failures });
    await context.close();
  }
} catch (error) { checks.push({ status: 'FAIL', reason: error.message }); }
finally {
  await browser?.close(); await db.query('ROLLBACK').catch(() => {}); await db.end();
  const receipt = { at: new Date().toISOString(), base, mode: 'read-only operational verification', checks, status: checks.some(check => check.status === 'FAIL') ? 'FAIL' : 'PASS' };
  writeFileSync(`${output}/receipt.json`, JSON.stringify(receipt, null, 2)); console.log(JSON.stringify(receipt));
  if (receipt.status !== 'PASS') process.exitCode = 1;
}
