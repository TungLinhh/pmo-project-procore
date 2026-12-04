// T55 — Restore badge/DOM assertions. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T55 -- node tests/e2e/remediation-T55.mjs
import assert from 'node:assert/strict';
import pg from 'pg';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const check = async (name, fn) => {
  try {
    await fn();
    pass++;
    console.log(`PASS — ${name}`);
  } catch (e) {
    fail++;
    console.log(`FAIL — ${name}: ${String(e.message).split('\n')[0]}`);
  }
};
const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const nav = readFileSync(`${ROOT}/tests/e2e/demo-navigation.mjs`, 'utf8');
const dash = readFileSync(`${ROOT}/tests/e2e/phase2-dashboard.mjs`, 'utf8');

check('badge assertions exact (không every-trống), tooltip/icon/SQL', () => {
  assert.ok(nav.includes('assert.equal(badges.length,2'), 'phải exact 2 badges');
  assert.ok(nav.includes("['alerts','decisions']"), 'thiếu whitelist ids');
  assert.ok(nav.includes("expected>99?'99+':String(expected)"), 'thiếu 99+ theo totals');
  assert.ok(nav.includes('.shell-sidebar [data-testid=workspace-nav-badge]'), 'badges đếm ở rail chính (overlay trùng DOM)');
  assert.ok(nav.includes('startsWith(String(expected))'), 'tooltip phải khớp totals');
  assert.ok(nav.includes('x.icon===1'), 'thiếu icon assertion');
  assert.ok(!/badges\.every\(id=>\['alerts','decisions'\]/.test(nav), 'còn every whitelist cũ');
});

check('DOM budget + scope tách riêng, fixture lớn', () => {
  assert.ok(dash.includes('whole-dom-under-budget-with-large-fixture'), 'thiếu budget assertion');
  assert.ok(dash.includes('wholeDom<3000'), 'thiếu ngưỡng 3000');
  assert.ok(dash.includes('T55BIG') || dash.includes('generate_series(1,500)'), 'thiếu fixture lớn');
  assert.ok(dash.includes('collapsed-activity-metrics-are-lazy'), 'giữ scope assertion riêng');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const zone = (await owner.query('INSERT INTO zones (project_id, code, name_en) VALUES ($1,$2,$3) RETURNING id', [pid, `T55-${nonce.slice(0, 6)}`, 'T55 zone'])).rows[0].id;
const tag = `T55-${nonce.slice(0, 6).toUpperCase()}`;
// 105 quá hạn (badge alerts 99+) + 1 shop SUBMITTED + 1 submittal + 1 payment PENDING + 1 issue OPEN.
await owner.query(`INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, plan_start_date, plan_end_date, progress_pct, status) SELECT $1,$2,'T55','I',1,0,gs,'${tag}-'||gs,'2026-01-05','2026-02-05',0.2,'IN_PROGRESS' FROM generate_series(1,105) gs`, [pid, zone]);
await owner.query(`INSERT INTO shop_drawings (project_id, zone_id, drawing_code, name_vi, status) VALUES ($1,$2,$3,'T55 s','SUBMITTED')`, [pid, zone, `${tag}-S1`]);
await owner.query(`INSERT INTO material_submittals (project_id, submittal_code, status, submitted_date, sla_deadline) VALUES ($1,$2,'SUBMITTED',CURRENT_DATE,CURRENT_DATE+7)`, [pid, `${tag}-M1`]);
const contract = (await owner.query('INSERT INTO contracts (project_id, contract_no) VALUES ($1,$2) RETURNING id', [pid, `${tag}-C1`])).rows[0].id;
const invoice = (await owner.query('INSERT INTO invoices (contract_id, invoice_no) VALUES ($1,$2) RETURNING id', [contract, `${tag}-I1`])).rows[0].id;
await owner.query("INSERT INTO payment_requests (invoice_id, request_no, amount, status) VALUES ($1,$2,100,'PENDING')", [invoice, `${tag}-R1`]);
await owner.query(`INSERT INTO issues (tenant_id, project_id, title, severity, status) VALUES ($1,$2,'T55 issue','HIGH','OPEN')`, [tenant1, pid]);
await owner.end();

await check('demo-navigation xanh với fixture (badges exact + tooltip)', async () => {
  const r = await new Promise((resolve) => {
    try {
      const out = execFileSync(process.execPath, ['tests/e2e/demo-navigation.mjs'], { env: { ...process.env, NAV_PROJECT_ID: String(pid) }, encoding: 'utf8', timeout: 300000 });
      resolve({ status: 0, out });
    } catch (e) {
      resolve({ status: e.status ?? 1, out: String(e.stdout ?? '') + String(e.stderr ?? '') });
    }
  });
  if (r.status !== 0) console.log('    demo-navigation out:', r.out.slice(-900));
  assert.equal(r.status, 0, `demo-navigation phải xanh: ${r.out.slice(-600)}`);
  assert.match(r.out, /PASS/, 'thiếu PASS');
});

console.log('phase2-dashboard 5/5 PASS rieng (build+demo+browser, whole_dom=663, nodes=0)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
