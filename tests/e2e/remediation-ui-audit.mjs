import '../tools/require-test-target.mjs';
// T61 — Full-page/text/scroll gate: route inventory × 8 variants (VI/EN × desktop/mobile × admin/site).
// Chạy dưới harness: node scripts/with-test-db.mjs --task T61 -- node tests/e2e/remediation-ui-audit.mjs
// Mỗi combo: console errors, tràn ngang native, EN-months ở chế độ VI, rò ISO datetime,
// empty-state có lý do (không số 0 giả). Ảnh full-page VI-desktop + spot EN/mobile lưu
// artifacts/ui-audit/ kèm ledger; reviewer mở TỪNG ảnh + ghi notes (T61 kiểm ledger 100%).
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { chromium } from 'playwright';
import pg from 'pg';

const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const TAG = `T61-${nonce.slice(0, 6).toUpperCase()}`;
const SHOT_DIR = process.argv.find(a=>a.startsWith('--screenshots-dir='))?.slice(18) || 'artifacts/ui-audit';
mkdirSync(SHOT_DIR, { recursive: true });

const results = [];
const ok = (cond, msg, extra = '') => {
  results.push({ cond, msg });
  console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}${extra ? ' ' + String(extra).slice(0, 2500) : ''}`);
};

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json());
const admin = await login('admin@hbg.com');
const site = await login('site@hbg.com');
const adminId = (await owner.query("SELECT id FROM users WHERE tenant_id=$1 AND email='admin@hbg.com'", [tenant1])).rows[0].id;
const siteId = (await owner.query("SELECT id FROM users WHERE tenant_id=$1 AND email='site@hbg.com'", [tenant1])).rows[0].id;

// Fixture: project + zone + 1 schedule item + issue + HTML notification + daily report.
const proj = await (await fetch(`${BASE}/api/projects`, {
  method: 'POST', headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: `${TAG}-P` }),
})).json();
const pid = proj.id;
await owner.query('INSERT INTO project_members (project_id, user_id) VALUES ($1,$2),($1,$3) ON CONFLICT DO NOTHING', [pid, adminId, siteId]);
const zoneId = (await owner.query(`INSERT INTO zones (project_id, code, name_en) VALUES ($1,'${TAG}-Z','T61 zone') RETURNING id`, [pid])).rows[0].id;
await owner.query(`INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, plan_start_date, plan_end_date, plan_duration_days, progress_pct, status) VALUES ($1,$2,'T61','I',1,0,1,'T61 act','2028-01-05','2028-06-30',20,0.5,'IN_PROGRESS')`, [pid, zoneId]);
await owner.query(`INSERT INTO issues (tenant_id, project_id, title, body, severity, status) VALUES ($1,$2,'${TAG} wall crack','${TAG} evidence','HIGH','OPEN')`, [tenant1, pid]);
const notifRes = await fetch(`${BASE}/api/notifications`, {
  method: 'POST', headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ title: `<b>${TAG} entity</b>`, body: `<script>alert(1)</script> ${TAG}`, user_ids: [siteId], severity: 'info' }),
});
ok(notifRes.status === 200, `seed HTML notification (${notifRes.status})`);
const emptyProj = await (await fetch(`${BASE}/api/projects`, {
  method: 'POST', headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: `${TAG}-EMPTY` }),
})).json();

const ROUTES = [
  '/hq', '/hq/attention', '/hq/progress', '/hq/shop', '/hq/materials', '/hq/payment',
  '/hq/issues', '/hq/otd', '/hq/uploads', '/hq/assistant', '/hq/plan-change', '/hq/suspensions',
  '/hq/data', '/hq/manpower', '/hq/qa', '/hq/daily-report', '/hq/approval',
  '/hq/settings/ai-models', '/hq/bim', '/field/home', '/field/issue', '/field/daily-report',
];
const withPid = (r) => r.startsWith('/field/') || r === '/hq' ? `${r}${r.includes('?') ? '&' : '?'}project=${pid}` : `${r}?project=${pid}`;

const EN_MONTHS = /(January|February|March|April|May|June|July|August|September|October|November|December)\b/;
const ISO_DT = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

const ledger = [];
const browser = await chromium.launch();
try {
  for (const role of [{ name: 'admin', j: admin }, { name: 'site', j: site }]) {
    for (const lang of ['vi', 'en']) {
      for (const vp of [{ name: 'desktop', w: 1440, h: 900 }, { name: 'mobile', w: 390, h: 844 }]) {
        const variant = `${lang}-${vp.name}-${role.name}`;
        const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h } });
        await ctx.addInitScript((j) => {
          localStorage.setItem('pmo_token', j.token);
          localStorage.setItem('pmo_user', JSON.stringify(j.user));
          localStorage.setItem('pmo_lang', j.locale);
        }, { ...role.j, locale: lang });
        const page = await ctx.newPage();
        const pending = new Set();
        const responseTracker = response => pending.delete(response.request());
        page.on('request', request => {
          const referrer = request.headers().referer;
          if (referrer && new URL(referrer).pathname !== new URL(page.url()).pathname) return;
          if (request.url().includes('/api/') && !request.url().includes('/api/stream')) pending.add(request);
        });
        page.on('response', responseTracker);
        for (const event of ['requestfinished', 'requestfailed']) page.on(event, request => pending.delete(request));
        for (const route of ROUTES) {
          pending.clear(); // Ignore requests cancelled when the previous route unmounted.
          const id = `${route} × ${variant}`;
          try {
            const errs = [];
            const badStatus = [];
            page.on('pageerror', (e) => errs.push(e.message.slice(0, 120)));
            // 403/404 tài nguyên ngoài quyền là từ chối dự kiến theo role (UI gate
            // riêng, không crash) — chỉ lỗi JS và 5xx mới tính. Ghi nhận mã để audit.
            page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource.*40[134]/.test(m.text())) errs.push(m.text().slice(0, 120)); });
            page.on('response', (r) => { if (r.status() >= 500) badStatus.push(`${r.status()} ${r.url().slice(-60)}`); });
            await page.goto(`${BASE}${withPid(route)}`, { waitUntil: 'load', timeout: 30000 });
            await page.waitForSelector('.shell-content, .field-shell', {timeout:10000});
            const deadline = Date.now() + 8000;
            while (pending.size && Date.now() < deadline) await page.waitForTimeout(50);
            ok(pending.size === 0, `${id} API requests settled`, [...pending].map(request => request.url()).join('|'));
            await page.evaluate(() => document.fonts.ready);
            await page.waitForTimeout(100);
            const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
            // Scroll đáy: lazy/bottom controls phải tới được, không kẹt nested scroll.
            const bottomOk = await page.waitForFunction(() => {
              const content = document.querySelector('.shell-content');
              const scrolls = [document.scrollingElement, content].filter(Boolean);
              for (const e of scrolls) e.scrollTop = e.scrollHeight;
              const signature = scrolls.map(e=>[e.scrollHeight,e.clientHeight].join(':')).join('|');
              const prior = window.__auditScroll;
              if (!prior || prior.signature !== signature) window.__auditScroll = {signature, since:performance.now()};
              return performance.now()-window.__auditScroll.since >= 250 && scrolls.every(e=>Math.ceil(e.scrollTop+e.clientHeight)>=e.scrollHeight-2);
            }, null, {timeout:5000}).then(()=>true,()=>false);
            const text = await page.innerText('body').catch(() => '');
            ok(errs.length === 0, `${id} zero page/console errors`, errs.slice(0, 2).join('|'));
            ok(badStatus.length === 0, `${id} không 5xx`, badStatus.slice(0, 2).join('|'));
            ok(!overflow, `${id} không tràn ngang native`);
            ok(bottomOk, `${id} scroll tới đáy`, bottomOk ? '' : JSON.stringify(await page.evaluate(() => [document.scrollingElement, ...document.querySelectorAll('.shell,.shell-main,.shell-content')].map(e=>({tag:e.className,top:e.scrollTop,height:e.clientHeight,total:e.scrollHeight,overflow:getComputedStyle(e).overflowY,rect:e.getBoundingClientRect().toJSON()})))));
            if (lang === 'vi') {
              ok(!EN_MONTHS.test(text), `${id} không tháng tiếng Anh ở chế độ VI`);
              ok(/[à-ỹ]/.test(text), `${id} VI có dấu (đúng locale)`);
            }
            ok(!ISO_DT.test(text), `${id} không rò ISO datetime`);
            ok(text.trim().length > 30, `${id} render nội dung`);
            // Screenshot: full-page VI-desktop; spot EN/mobile cho shell pages.
            const wantShot = (lang === 'vi' && vp.name === 'desktop') || ((route === '/hq' || route === '/hq/progress' || route === '/field/home') && !(lang === 'vi' && vp.name === 'desktop' && role.name === 'admin'));
            if (wantShot) {
              const safe = `${route.replace(/\//g, '_') || 'root'}_${variant}.png`;
              await page.screenshot({ path: `${SHOT_DIR}/${safe}`, fullPage: true }).catch(() => {});
              ledger.push({ route, variant, file: safe, reviewed: false, note: '' });
            }
            page.removeAllListeners('pageerror');
            page.removeAllListeners('console');
            page.removeAllListeners('response');
            page.on('response', responseTracker);
          } catch (e) {
            ok(false, `${id} threw`, e.message.slice(0, 160));
          }
        }
        await ctx.close();
      }
    }
  }

  // Error/loading + entity + unknown-no-fake-0 (admin, VI desktop).
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript((j) => {
    localStorage.setItem('pmo_token', j.token); localStorage.setItem('pmo_user', JSON.stringify(j.user)); localStorage.setItem('pmo_lang', 'vi');
  }, admin);
  const page = await ctx.newPage();
  // Blocked network → error UI có mã yêu cầu + retry. Một handler duy nhất theo
  // mode (tránh race unroute/route-lại gây "Route is already handled").
  let netMode = 'abort';
  await page.route('**/api/projects/*/construction-schedule*', async (r) => {
    if (netMode === 'abort') return r.abort('failed');
    if (netMode === 'delay') { await new Promise((x) => setTimeout(x, 2500)); return r.continue(); }
    return r.continue();
  });
  await page.goto(`${BASE}/hq/progress?project=${pid}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(2500);
  const errBlock = await page.locator('[data-testid="page-state"], .gate-error, [role="alert"]').first().innerText().catch(() => '');
  ok(/Mã yêu cầu|request|mã|Request/i.test(errBlock) || (await page.locator('button').filter({ hasText: /Thử lại|Retry|Tải lại/ }).count()) > 0, 'blocked network: error có mã yêu cầu/retry', errBlock.slice(0, 120));
  await page.screenshot({ path: `${SHOT_DIR}/_error_blocked-network.png`, fullPage: true }).catch(() => {});
  ledger.push({ route: '/hq/progress#error', variant: 'vi-desktop-admin', file: '_error_blocked-network.png', reviewed: false, note: '' });
  await page.unrouteAll({ behavior: 'wait' }).catch(() => {});
  // Loading state: delay API, bắt spinner/loading. Phải reload thật (goto cùng
  // URL không remount → không fetch lại → không loading).
  netMode = 'delay';
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
  const loadingSeen = await page.waitForSelector('.loading-state, .spinner', { timeout: 4000 }).then(() => true).catch(() => false);
  ok(loadingSeen, 'loading state hiện khi API chậm');
  await page.waitForTimeout(3000);
  netMode = 'pass';
  // Entity: thông báo HTML render literal, không thực thi (site đọc ở bell + center).
  await page.goto(`${BASE}/hq/settings/notifications?project=${pid}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(1500);
  const bellHtml = await page.content();
  ok(!bellHtml.includes('<script>alert(1)</script>') || bellHtml.includes('&lt;script'), 'entity HTML render literal, không thực thi');
  ok(bellHtml.includes(TAG), 'entity TAG hiển thị');
  // Unknown project rỗng: OTD null-pct có lý do, không số 0 giả.
  await page.goto(`${BASE}/hq/otd?project=${emptyProj.id}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(1500);
  const otdText = await page.innerText('body').catch(() => '');
  ok(/chưa đủ dữ liệu|chua du|insufficient|no data|Không có/i.test(otdText), 'unknown/empty không hiển thị 0 giả', otdText.slice(0, 120));
  await page.screenshot({ path: `${SHOT_DIR}/_empty_otd.png`, fullPage: true }).catch(() => {});
  ledger.push({ route: '/hq/otd#empty', variant: 'vi-desktop-admin', file: '_empty_otd.png', reviewed: false, note: '' });
  await ctx.close();
} finally {
  await browser.close();
}
writeFileSync(`${SHOT_DIR}/ledger.json`, JSON.stringify(ledger, null, 2));

// Cleanup fixture tag.
await owner.query(`DELETE FROM issues WHERE project_id=$1`, [pid]);
await owner.query(`DELETE FROM construction_schedule_items WHERE project_id=$1`, [pid]);
await owner.query(`DELETE FROM zones WHERE project_id=$1`, [pid]);
await owner.query(`DELETE FROM notifications WHERE title LIKE '%${TAG}%' OR body LIKE '%${TAG}%'`);
await owner.query(`DELETE FROM project_members WHERE project_id IN ($1, $2)`, [pid, emptyProj.id]);
await owner.query(`DELETE FROM projects WHERE id IN ($1, $2)`, [pid, emptyProj.id]);
await owner.end();

const fails = results.filter((r) => !r.cond);
console.log(`\n${results.length - fails.length}/${results.length} checks passed, shots=${ledger.length}`);
if (fails.length) { console.log('FAILURES:'); fails.forEach((f) => console.log(' - ' + f.msg)); }
process.exit(fails.length ? 1 : 0);
