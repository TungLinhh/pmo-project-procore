// Search must be debounced, remain server-paginated, and preserve project KPIs.
import assert from 'node:assert/strict';
import pg from 'pg';
import { chromium } from 'playwright';
import { resolveTestTarget } from '../tools/test-target.mjs';
const target = resolveTestTarget(process.env);
assert(!['5432', '5433'].includes(target.port), 'scratch cluster required');
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
let browser, pid;
try {
  const login = await (await fetch(`${target.httpBase}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }) })).json();
  assert(login.token);
  pid = (await db.query("INSERT INTO projects(tenant_id,code,name_vi) VALUES(1,$1,'Synthetic search fixture') RETURNING id", [`SEARCH-${process.env.TEST_NONCE}`])).rows[0].id;
  const zone = (await db.query("INSERT INTO zones(project_id,code) VALUES($1,'SYNTHETIC-Z') RETURNING id", [pid])).rows[0].id;
  await db.query("INSERT INTO shop_drawings(project_id,zone_id,drawing_code,name_vi,status) SELECT $1,$2,'SYNTHETIC-'||n,'Synthetic drawing '||n,'DRAFT' FROM generate_series(1,45)n", [pid, zone]);
  browser = await chromium.launch();
  const page = await browser.newPage();
  await page.addInitScript(session => { localStorage.setItem('pmo_token', session.token); localStorage.setItem('pmo_user', JSON.stringify(session.user)); localStorage.setItem('pmo_lang', 'en'); }, login);
  await page.goto(`${target.httpBase}/hq/shop?project=${pid}`, { waitUntil: 'domcontentloaded' });
  await page.locator('tbody tr').first().waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid="shop-kpi-approved"]')?.textContent.trim() === '0');
  const before = await page.getByTestId('shop-kpis').innerText();
  let requests = 0;
  page.on('request', req => { if (new URL(req.url()).pathname.includes('/shop-drawings')) requests++; });
  const response = page.waitForResponse(res => new URL(res.url()).pathname === '/api/shop-drawings' && new URL(res.url()).searchParams.get('search') === 'SYNTHETIC-4');
  await page.getByTestId('shop-search').pressSequentially('SYNTHETIC-4', { delay: 30 });
  await response;
  await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 7);
  assert(requests <= 2, `typing sends at most one list and one summary request, got ${requests}`);
  const rows = await page.locator('tbody tr').allTextContents();
  assert(rows.every(row => row.includes('SYNTHETIC-4')));
  assert.equal(await page.getByTestId('shop-kpis').innerText(), before, 'project KPIs stay project-wide when searching');
  const cleared = page.waitForResponse(res => new URL(res.url()).pathname === '/api/shop-drawings' && !new URL(res.url()).searchParams.has('search'));
  await page.getByTestId('shop-search').fill(''); await cleared;
  await page.waitForFunction(() => document.querySelectorAll('tbody tr').length === 20);
  assert((await page.locator('.table-pagination-count').innerText()).includes('45'), 'pagination retains the full server total');
  console.log('PASS — debounced server search, exact matches, full-project KPIs and paginated totals');
} finally {
  await browser?.close();
  if (pid) { await db.query('DELETE FROM shop_drawings WHERE project_id=$1', [pid]); await db.query('DELETE FROM zones WHERE project_id=$1', [pid]); await db.query('DELETE FROM projects WHERE id=$1', [pid]); }
  await db.end();
}
