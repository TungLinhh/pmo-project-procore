import '../tools/require-test-target.mjs';
// Dashboard pillar fallback: khi chỉ số đầu null nhưng dữ liệu phụ có thật,
// thẻ phải trình chiếu số thật (tiền đã chi, đường cong) + viz + deep link,
// không để ô "trống" to. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task DASH -- node tests/e2e/dashboard-pillar-fallback.mjs
import assert from 'node:assert/strict';
import pg from 'pg';
import { chromium } from 'playwright';

const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const TAG = `DASHFB-${nonce.slice(0, 6).toUpperCase()}`;
let pass = 0, fail = 0;
const results = [];
const ok = (cond, msg, extra = '') => {
  results.push(cond);
  if (cond) pass++; else fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}${extra ? ' ' + String(extra).slice(0, 160) : ''}`);
};

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const login = await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
})).json();
const pid = (await (await fetch(`${BASE}/api/projects`, {
  method: 'POST', headers: { Authorization: `Bearer ${login.token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ code: `${TAG}-P` }),
})).json()).id;

const M = (key, value, unit, provenance = 'DERIVED', reason = 'x') => ({ key, value, unit, provenance, unavailable_reason: reason });
const stubMetrics = {
  as_of: new Date().toISOString(), since: '2026-01-01', formula_version: 'stub', fingerprint: 'stub',
  dashboard: {
    shop: { available: true, total: 205, statuses: [{ status: 'DRAFT', count: 200 }, { status: 'REJECTED', count: 5 }] },
    materials: { available: true, total: 203, arrived: 0, overdue: 0, unknown: 203, waiting: 0 },
  },
  project: { metrics: [
    M('earned_progress_pct', null, '%'), M('planned_progress_pct', null, '%'),
    M('delay_days', null, 'days'), M('spi', null, 'ratio'),
    M('schedule_completed_count', 88, 'count'), M('schedule_total_count', 864, 'count'),
    M('issues_open', 0, 'count'),
    M('shop_approval_backlog', 0, 'count'), M('materials_overdue', 0, 'count'),
    M('payment_paid_amount', 10391349540, 'VND', 'RECORDED'),
    M('payment_contract_value', null, 'VND', 'RECORDED'),
    M('payment_cash_pct', null, '%'), M('payment_cash_vs_progress_pp', null, 'pp'),
    M('payment_overdue_count', 78, 'count'),
  ] },
};
const stubAttention = {
  project_id: 0, total: 5,
  groups: [{ key: 'schedule', count: 5, items: [] }],
};
const stubCurves = {
  construction: {
    planned: { labels: ['2026-11-01', '2026-12-01'], values: [100, 200] },
    actual: { labels: ['2026-11-01', '2026-12-01'], values: [90, 180] },
  },
  unit: { construction: 'count' },
};

const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript((j) => {
    localStorage.setItem('pmo_token', j.token);
    localStorage.setItem('pmo_user', JSON.stringify(j.user));
    localStorage.setItem('pmo_lang', 'vi');
  }, login);
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message.slice(0, 120)));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource.*40[134]/.test(m.text())) errs.push(m.text().slice(0, 120)); });
  await page.route('**/api/projects/*/metrics*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stubMetrics) }));
  await page.route('**/api/projects/*/s-curves*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stubCurves) }));
  await page.route('**/jobs/attention*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stubAttention) }));
  await page.goto(`${BASE}/hq?project=${pid}`, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {});
  await page.waitForTimeout(2500);

  ok(await page.getByTestId('pillar-card').count() === 4, 'đủ 4 thẻ trụ cột');
  const conHead = await page.locator('[data-pillar="construction"] [data-testid="pillar-primary-value"]').innerText().catch(() => '');
  ok(/88\s*\/\s*864/.test(conHead), 'construction headline đếm hoàn thành/tổng thay ô trống', conHead.slice(0, 40));
  ok((await page.locator('[data-pillar="construction"] .dashboard-pillar-heading .badge').innerText().catch(() => '')) === 'Có việc quá hạn', 'construction badge trễ theo hàng đợi');
  const conLink = await page.locator('[data-pillar="construction"] .dashboard-measure a').first().getAttribute('href').catch(() => '');
  ok(conLink?.includes(`?project=${pid}`) && conLink?.includes('group=schedule'), 'construction deep-link tới hàng đợi quá hạn', conLink);
  const matHead = await page.locator('[data-pillar="materials"] [data-testid="pillar-primary-value"]').innerText().catch(() => '');
  ok(/203/.test(matHead), 'materials headline số thiếu ngày giao (như bảng cũ)', matHead.slice(0, 40));
  ok(await page.getByTestId('shop-draft-hint').count() === 0, 'mixed DRAFT/REJECTED drawings are not described as all drafts');
  ok((await page.locator('[data-pillar="payments"] .dashboard-pillar-heading .badge').innerText().catch(() => '')) === 'Có việc quá hạn', 'payments badge trễ (78 quá hạn, không Chưa-có-dữ-liệu)');
  const payHead = await page.locator('[data-pillar="payments"] [data-testid="pillar-primary-value"]').innerText().catch(() => '');
  ok(/10\.391/.test(payHead), 'payment headline fallback tiền đã chi (không ô trống)', payHead.slice(0, 60));
  ok(await page.getByTestId('payment-progress-fallback').count() === 1, 'payment có khối fallback thay biểu đồ chết');
  const fbText = await page.getByTestId('payment-progress-fallback').innerText().catch(() => '');
  ok(/78/.test(fbText) && /10\.391/.test(fbText), 'fallback hiện đã chi + 78 quá hạn', fbText.slice(0, 100));
  const note = await page.locator('[data-pillar="construction"] .dashboard-curve-note').innerText().catch(() => '');
  ok(/180/.test(note), 'construction có dòng chú thích đường cong khi earned null', note.slice(0, 80));
  ok((await page.locator('[data-pillar="materials"] .dashboard-pillar-heading .badge').innerText().catch(() => '')) === 'Cần theo dõi', 'materials cảnh báo khi thiếu ngày giao');
  const hrefs = await page.locator('[data-pillar="payments"] .dashboard-pillar-source a').first().getAttribute('href').catch(() => '');
  ok(hrefs?.includes(`?project=${pid}`), 'deep link giữ project', hrefs);
  const svgTitles = await page.locator('[data-testid="s-curve"] title').count();
  ok(svgTitles >= 1, 'S-curve có tooltip hover');
  stubMetrics.dashboard.shop.statuses = [{ status: 'DRAFT', count: 205 }];
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByTestId('shop-draft-hint').waitFor();
  ok((await page.getByTestId('shop-draft-hint').innerText()).includes('205'), 'all-draft hint uses the actual complete draft total');
  ok(errs.length === 0, 'zero page/console errors', errs.slice(0, 2).join('|'));
  await ctx.close();
} finally {
  await browser.close();
  await owner.query('DELETE FROM projects WHERE id = $1', [pid]);
  const left = await owner.query('SELECT COUNT(*)::int n FROM projects WHERE code LIKE $1', [`${TAG}%`]);
  ok(left.rows[0].n === 0, `cleanup fixture tag (còn ${left.rows[0].n})`);
  await owner.end();
}

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
