// V2 submittals: search is server-side and pagination keeps the server total.
// Replaces `shop-filter.mjs`, which drove the retired `/hq/shop` screen and the
// 410 `/api/projects/:id/shop-drawings` route.
import assert from 'node:assert/strict';
import pg from 'pg';
import { chromium } from 'playwright';
import { resolveTestTarget } from '../tools/test-target.mjs';
const target = resolveTestTarget(process.env);
assert(!['5432', '5433'].includes(target.port), 'scratch cluster required');
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
let browser, pid;
try {
  const login = await (await fetch(`${target.httpBase}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  })).json();
  assert(login.token);
  const adminId = (await db.query("SELECT id FROM users WHERE email = 'admin@hbg.com'")).rows[0].id;
  pid = (await db.query("INSERT INTO projects(tenant_id,code,name_vi) VALUES(1,$1,'Synthetic submittal search') RETURNING id",
    [`SUBFILTER-${process.env.TEST_NONCE}`])).rows[0].id;
  await db.query(
    `INSERT INTO submittals(tenant_id,project_id,type,code,title_vi,status,created_by)
     SELECT 1,$1,'SHOP_DRAWING','SYNTHETIC-'||n,'Synthetic drawing '||n,'DRAFT',$2 FROM generate_series(1,45) n`,
    [pid, adminId],
  );

  browser = await chromium.launch();
  const page = await browser.newPage();
  await page.addInitScript(session => {
    localStorage.setItem('pmo_token', session.token);
    localStorage.setItem('pmo_user', JSON.stringify(session.user));
    localStorage.setItem('pmo_lang', 'en');
  }, login);
  await page.goto(`${target.httpBase}/hq/submittals?project=${pid}`, { waitUntil: 'domcontentloaded' });
  const table = page.locator('[data-testid=submittals-table] tbody tr');
  await table.first().waitFor();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=submittals-table] tbody tr').length === 20);

  // Paginated list must ask the server for one page, not the whole project.
  const listRequests = [];
  page.on('request', req => {
    const url = new URL(req.url());
    if (url.pathname === `/api/projects/${pid}/submittals`) listRequests.push(url.search);
  });

  const searchInput = page.locator('section.toolbar input').first();
  const filtered = page.waitForResponse(res => {
    const url = new URL(res.url());
    return url.pathname === `/api/projects/${pid}/submittals` && url.searchParams.get('search') === 'SYNTHETIC-4';
  });
  await searchInput.fill('SYNTHETIC-4');
  assert.equal((await filtered).status(), 200);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=submittals-table] tbody tr').length === 7);
  const rows = await table.allTextContents();
  assert.equal(rows.length, 7);
  assert(rows.every(row => row.includes('SYNTHETIC-4')), 'Search results only contain matches');
  const searchCall = listRequests.find(qs => qs.includes('search=SYNTHETIC-4'));
  assert(searchCall, 'Search must go to the server, not filter in memory');
  assert(/limit=20/.test(searchCall), `Search keeps the page size, got ${searchCall}`);

  const cleared = page.waitForResponse(res => {
    const url = new URL(res.url());
    return url.pathname === `/api/projects/${pid}/submittals` && !url.searchParams.has('search');
  });
  await searchInput.fill('');
  await cleared;
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=submittals-table] tbody tr').length === 20);
  const pager = await page.locator('nav.pagination').innerText();
  assert(/1\s*\/\s*3/.test(pager), `Pagination keeps the full server total (45 rows), got ${pager}`);
  console.log('PASS — server-side search on submittals v2 and page count from the full total');
} finally {
  await browser?.close();
  if (pid) {
    await db.query('DELETE FROM submittals WHERE project_id=$1', [pid]);
    await db.query('DELETE FROM projects WHERE id=$1', [pid]);
  }
  await db.end();
}
