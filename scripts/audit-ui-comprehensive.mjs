#!/usr/bin/env node
// Comprehensive visual, layout, button, a11y & BackNav Playwright audit.
// Run on an isolated scratch DB (never against live :3000):
//   node scripts/with-test-db.mjs --task UR1 --ui -- node scripts/audit-ui-comprehensive.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';

const BASE = process.env.BASE_URL;
if (!BASE || /:3000(\/|$)/.test(BASE)) {
  console.error('Refusing: BASE_URL must point to an isolated scratch server (via with-test-db.mjs --ui).');
  process.exit(2);
}

const OUT_DIR = process.env.AUDIT_OUT || join(process.cwd(), 'artifacts', 'ui-audit-after');
mkdirSync(OUT_DIR, { recursive: true });

async function loginAdmin() {
  const email = process.env.ADMIN_EMAIL || 'admin@hbg.com';
  const password = process.env.ADMIN_INITIAL_PASSWORD || 'admin123';
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`Admin login failed: HTTP ${res.status} ${await res.text()}`);
  return res.json();
}

async function getFirstProjectId(token) {
  const res = await fetch(`${BASE}/api/projects`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const rows = await res.json();
  return Array.isArray(rows) && rows[0] ? rows[0].id : null;
}

const HQ_ROUTES = (pid) => {
  const q = pid ? `?project=${pid}` : '';
  return [
    { key: 'hq-home', path: `/hq${q}`, shot: true },
    { key: 'hq-command', path: `/hq/command${q}`, shot: true },
    { key: 'hq-attention', path: `/hq/attention${q}`, shot: false },
    { key: 'hq-issues', path: `/hq/issues${q}`, shot: false },
    { key: 'hq-submittals', path: `/hq/submittals${q}`, shot: true },
    { key: 'hq-rfis', path: `/hq/rfis${q}`, shot: false },
    { key: 'hq-correspondences', path: `/hq/correspondences${q}`, shot: false },
    { key: 'hq-procurement', path: `/hq/procurement${q}`, shot: false },
    { key: 'hq-construction', path: `/hq/construction${q}`, shot: true },
    { key: 'hq-daily-report', path: `/hq/daily-report${q}`, shot: false },
    { key: 'hq-manpower', path: `/hq/manpower${q}`, shot: false },
    { key: 'hq-quality', path: `/hq/quality${q}`, shot: false },
    { key: 'hq-qa-legacy', path: `/hq/qa${q}`, shot: true },
    { key: 'hq-progress', path: `/hq/progress${q}`, shot: false },
    { key: 'hq-payment', path: `/hq/payment${q}`, shot: true },
    { key: 'hq-assistant', path: `/hq/assistant${q}`, shot: false },
    { key: 'hq-plan-change', path: `/hq/plan-change${q}`, shot: false },
    { key: 'hq-suspensions', path: `/hq/suspensions${q}`, shot: false },
    { key: 'hq-approval', path: `/hq/approval${q}`, shot: false },
    { key: 'hq-data', path: `/hq/data${q}`, shot: true },
    { key: 'hq-uploads', path: `/hq/uploads${q}`, shot: false },
    { key: 'hq-explorer', path: `/hq/explorer${q}`, shot: false },
    { key: 'hq-data-readiness', path: `/hq/data-readiness${q}`, shot: false },
    { key: 'hq-otd', path: `/hq/otd${q}`, shot: true },
    { key: 'hq-project-ov', path: pid ? `/hq/projects/${pid}` : `/hq/data/tables/projects`, shot: true },
    { key: 'hq-settings-ai', path: `/hq/settings/ai-models${q}`, shot: false },
    { key: 'hq-settings-audit', path: `/hq/settings/audit${q}`, shot: false },
    { key: 'hq-settings-catalogs', path: `/hq/settings/catalogs${q}`, shot: false },
    { key: 'hq-settings-system', path: `/hq/settings/system${q}`, shot: false },
    { key: 'field-home', path: `/field${q}`, shot: true },
    { key: 'field-daily', path: `/field/daily-report${q}`, shot: false },
    { key: 'field-issue', path: `/field/issue${q}`, shot: false },
  ];
};

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900, takeShots: true },
  { name: 'laptop', width: 1280, height: 720, takeShots: false },
  { name: 'mobile', width: 390, height: 844, takeShots: true },
];

async function inspectPage(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const overflowX = document.documentElement.scrollWidth > vw + 2;

    const badHrefs = [...document.querySelectorAll('a[href="#"]')].map((a) => a.textContent?.trim() || 'a#');

    const visibleBtns = [...document.querySelectorAll('button, a.btn, [role="button"]')].filter((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
    });

    const tinyBtns = visibleBtns
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width < 18 || r.height < 18;
      })
      .map((el) => ({
        tag: el.tagName,
        text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30),
        w: Math.round(el.getBoundingClientRect().width),
        h: Math.round(el.getBoundingClientRect().height),
      }));

    // Check sibling overlap inside headers / filter bars / tab strips.
    const overlaps = [];
    for (const container of document.querySelectorAll('.shell-header, .page-header-right, .action-row-wrap')) {
      const cr = container.getBoundingClientRect();
      if (cr.width === 0 || cr.height === 0) continue;
      const kids = [...container.querySelectorAll(':scope > button, :scope > a, :scope > .btn')].filter((k) => {
        const r = k.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      for (let i = 0; i < kids.length; i++) {
        for (let j = i + 1; j < kids.length; j++) {
          const a = kids[i].getBoundingClientRect();
          const b = kids[j].getBoundingClientRect();
          const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (ox > 4 && oy > 4) {
            overlaps.push({
              container: container.className,
              a: (kids[i].textContent || kids[i].getAttribute('aria-label') || '').trim().slice(0, 24),
              b: (kids[j].textContent || kids[j].getAttribute('aria-label') || '').trim().slice(0, 24),
            });
          }
        }
      }
    }

    const shellHeader = document.querySelector('.shell-header');
    const tabs = document.querySelector('.workspace-tabs');
    const pageHeader = document.querySelector('.shell-content .page-header');
    const chromeHeight = Math.round(
      (shellHeader?.getBoundingClientRect().height || 0)
      + (tabs?.getBoundingClientRect().height || 0)
      + (pageHeader?.getBoundingClientRect().height || 0),
    );

    const legacyLinks = [...document.querySelectorAll('a[href]')]
      .map((a) => a.getAttribute('href') || '')
      .filter((h) => /^\/hq\/(shop|materials)(\?|$)/.test(h));

    const headerRect = shellHeader?.getBoundingClientRect();
    const headerHeight = headerRect ? Math.round(headerRect.height) : 0;

    return {
      vw,
      vh,
      overflowX,
      scrollWidth: document.documentElement.scrollWidth,
      badHrefs,
      tinyBtns,
      overlaps,
      chromeHeight,
      headerHeight,
      legacyLinks,
      btnCount: visibleBtns.length,
    };
  });
}

async function main() {
  const login = await loginAdmin();
  const projectId = await getFirstProjectId(login.token);
  console.log(`[audit] BASE=${BASE} projectId=${projectId ?? 'none'}`);

  const browser = await chromium.launch();
  const report = { base: BASE, projectId, checks: [], backNav: [], themeCheck: null, consoleErrors: [], pageErrors: [], apiErrors: [] };

  try {
    for (const vp of VIEWPORTS) {
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      await context.addInitScript((auth) => {
        localStorage.setItem('pmo_token', auth.token);
        localStorage.setItem('pmo_user', JSON.stringify(auth.user));
        localStorage.setItem('pmo_lang', 'vi');
        localStorage.setItem('pmo_theme', 'light');
        window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
      }, login);
      const page = await context.newPage();

      const curConsole = [];
      const curPageErr = [];
      const curApiErr = [];
      let curRoute = '';

      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          const txt = msg.text();
          if (!/favicon|EventSource|ERR_CONNECTION_REFUSED/i.test(txt)) {
            curConsole.push({ route: curRoute, vp: vp.name, text: txt.slice(0, 200) });
          }
        }
      });
      page.on('pageerror', (err) => {
        curPageErr.push({ route: curRoute, vp: vp.name, text: String(err.message || err).slice(0, 200) });
      });
      page.on('response', (res) => {
        if (res.status() >= 400 && res.url().includes('/api/')) {
          // Ignore intentional 403/404 checks if any feature flag disabled (e.g. bim)
          curApiErr.push({ route: curRoute, vp: vp.name, status: res.status(), url: res.url().replace(BASE, '') });
        }
      });

      for (const r of HQ_ROUTES(projectId)) {
        curRoute = r.path;
        await page.goto(`${BASE}${r.path}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.mouse.move(Math.min(720, vp.width - 10), Math.min(400, vp.height - 10));
        await page.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {});
        await page.waitForTimeout(350);
        try {
          await page.evaluate(() => document.fonts.ready);
        } catch {}

        const metrics = await inspectPage(page);
        const passed = !metrics.overflowX
          && metrics.badHrefs.length === 0
          && metrics.overlaps.length === 0
          && metrics.legacyLinks.length === 0;

        report.checks.push({ key: r.key, vp: vp.name, path: r.path, passed, ...metrics });

        if (vp.takeShots && r.shot) {
          await page.screenshot({ path: join(OUT_DIR, `${r.key}-${vp.name}.png`), fullPage: false });
        }
      }

      report.consoleErrors.push(...curConsole);
      report.pageErrors.push(...curPageErr);
      report.apiErrors.push(...curApiErr);
      await context.close();
    }

    // Back-Navigation end-to-end verification (cross-workspace + deep-link + field deep-link)
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      await ctx.addInitScript((auth) => {
        localStorage.setItem('pmo_token', auth.token);
        localStorage.setItem('pmo_user', JSON.stringify(auth.user));
        localStorage.setItem('pmo_lang', 'vi');
        sessionStorage.removeItem('pmo_nav_history_v1');
        window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
      }, login);
      const page = await ctx.newPage();
      const q = projectId ? `?project=${projectId}` : '';

      // 1. Cross-workspace stack back
      await page.goto(`${BASE}/hq${q}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('[data-testid="workspace-nav-item"]', { timeout: 10000 });
      await page.click('[data-testid="workspace-nav-item"][data-workspace-id="shop"]');
      await page.waitForURL(/\/hq\/submittals/);
      await page.click('[data-testid="workspace-nav-item"][data-workspace-id="payment"]');
      await page.waitForURL(/\/hq\/payment/);
      await page.waitForSelector('[data-testid="shell-back-button"]');
      await page.click('[data-testid="shell-back-button"]');
      await page.waitForURL(/\/hq\/submittals/);
      const backToSubmittalsOk = page.url().includes('/hq/submittals') && (!projectId || page.url().includes(`project=${projectId}`));
      report.backNav.push({ name: 'cross-workspace back payment -> submittals preserves project', ok: backToSubmittalsOk, url: page.url() });

      await page.click('[data-testid="shell-back-button"]');
      await page.waitForURL(/\/hq(\?|$)/);
      report.backNav.push({ name: 'cross-workspace back submittals -> hq home', ok: /\/hq(\?|$)/.test(new URL(page.url()).pathname + (new URL(page.url()).search ? '?' : '')), url: page.url() });

      // 2. Direct deep-link IssueDetail fallback stays inside app
      const deepCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      await deepCtx.addInitScript((auth) => {
        localStorage.setItem('pmo_token', auth.token);
        localStorage.setItem('pmo_user', JSON.stringify(auth.user));
        localStorage.setItem('pmo_lang', 'vi');
        window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
      }, login);
      const deepPage = await deepCtx.newPage();
      await deepPage.goto(`${BASE}/hq/issues/item?item=999999`, { waitUntil: 'domcontentloaded' });
      await deepPage.waitForSelector('[data-testid="issue-back-button"]', { timeout: 10000 });
      await deepPage.click('[data-testid="issue-back-button"]');
      await deepPage.waitForURL(/\/hq\/issues/);
      report.backNav.push({ name: 'deep-link issue-detail back stays in app (/hq/issues)', ok: deepPage.url().includes('/hq/issues'), url: deepPage.url() });

      // 3. Direct deep-link Field back stays inside app (fresh context so history is empty!)
      const fieldDeepCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      await fieldDeepCtx.addInitScript((auth) => {
        localStorage.setItem('pmo_token', auth.token);
        localStorage.setItem('pmo_user', JSON.stringify(auth.user));
        localStorage.setItem('pmo_lang', 'vi');
        window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
      }, login);
      const fieldDeepPage = await fieldDeepCtx.newPage();
      await fieldDeepPage.goto(`${BASE}/field/daily-report${q}`, { waitUntil: 'domcontentloaded' });
      await fieldDeepPage.waitForSelector('[data-testid="field-back-button"]', { timeout: 10000 });
      await fieldDeepPage.click('[data-testid="field-back-button"]');
      await fieldDeepPage.waitForFunction(() => /^\/field\/?$/.test(window.location.pathname), { timeout: 10000 });
      report.backNav.push({ name: 'deep-link field/daily-report back stays in app (/field)', ok: /^\/field\/?$/.test(new URL(fieldDeepPage.url()).pathname), url: fieldDeepPage.url() });
      await fieldDeepCtx.close();

      // 4. Dark mode screenshot check on home & payment
      await page.goto(`${BASE}/hq${q}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.theme-toggle', { timeout: 10000 });
      await page.mouse.move(720, 400);
      await page.click('.theme-toggle');
      await page.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {});
      await page.waitForTimeout(350);
      const isDark = await page.evaluate(() => document.body.classList.contains('theme-dark'));
      await page.screenshot({ path: join(OUT_DIR, 'hq-home-dark-laptop.png'), fullPage: false });
      report.themeCheck = { darkToggleOk: isDark };

      await deepCtx.close();
      await ctx.close();
    }
  } finally {
    await browser.close();
  }

  writeFileSync(join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2));

  const failedChecks = report.checks.filter((c) => !c.passed);
  const failedBack = report.backNav.filter((b) => !b.ok);
  const totalTiny = report.checks.reduce((s, c) => s + c.tinyBtns.length, 0);
  const laptopChecks = report.checks.filter((c) => c.vp === 'laptop');
  const maxChrome = Math.max(0, ...laptopChecks.map((c) => c.chromeHeight));
  const avgHeaderDesktop = Math.round(
    report.checks.filter((c) => c.vp === 'desktop' && c.headerHeight > 0).reduce((s, c, _, arr) => s + c.headerHeight / arr.length, 0),
  );

  console.log(`\n=== COMPREHENSIVE UI AUDIT SUMMARY ===`);
  console.log(`Routes × Viewports: ${report.checks.length} (${failedChecks.length} failed)`);
  console.log(`Back-Nav checks: ${report.backNav.length} (${failedBack.length} failed)`);
  console.log(`Dark mode toggle: ${report.themeCheck?.darkToggleOk ? 'PASS' : 'FAIL'}`);
  console.log(`Console errors: ${report.consoleErrors.length}`);
  console.log(`Page errors: ${report.pageErrors.length}`);
  console.log(`API errors (>=400): ${report.apiErrors.length}`);
  console.log(`Tiny buttons (<18px): ${totalTiny}`);
  console.log(`Avg desktop HQ header height: ${avgHeaderDesktop}px`);
  console.log(`Max laptop (1280x720) top chrome height: ${maxChrome}px`);
  console.log(`Artifacts saved to: ${OUT_DIR}`);

  if (failedChecks.length) {
    console.log('\n--- FAILED CHECKS ---');
    for (const c of failedChecks) {
      console.log(`FAIL ${c.key} [${c.vp}]: overflow=${c.overflowX}(${c.scrollWidth}/${c.vw}) badHrefs=${c.badHrefs.length} overlaps=${JSON.stringify(c.overlaps)} legacyLinks=${JSON.stringify(c.legacyLinks)}`);
    }
  }
  if (failedBack.length) {
    console.log('\n--- FAILED BACK-NAV ---');
    for (const b of failedBack) console.log(`FAIL ${b.name}: ${b.url}`);
  }
  if (report.consoleErrors.length) console.log('\n--- CONSOLE ERRORS ---', JSON.stringify(report.consoleErrors.slice(0, 10), null, 2));
  if (report.pageErrors.length) console.log('\n--- PAGE ERRORS ---', JSON.stringify(report.pageErrors.slice(0, 10), null, 2));
  if (report.apiErrors.length) console.log('\n--- API ERRORS ---', JSON.stringify(report.apiErrors.slice(0, 15), null, 2));

  const exitFail = failedChecks.length > 0 || failedBack.length > 0 || !report.themeCheck?.darkToggleOk || report.pageErrors.length > 0;
  process.exit(exitFail ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
