// T33 — materials workspace. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T33 -- node tests/e2e/remediation-T33.mjs
import assert from 'node:assert/strict';
import pg from 'pg';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
const ui = readFileSync(join(ROOT, 'frontend/src/hq/Materials.jsx'), 'utf8');

check('chart theo status (không từ đầu tên); paging + KPI server', () => {
  assert.ok(!ui.includes('byCat') && !ui.includes('split(/\\s+/)'), 'còn pie từ đầu tên');
  assert.ok(ui.includes('/materials/summary'), 'KPI phải từ summary server');
  for (const k of ['mat-kpi-delivered', 'mat-kpi-await', 'mat-kpi-late', 'mat-kpi-total']) {
    assert.ok(ui.includes(k), `thiếu KPI ${k}`);
  }
  assert.ok(ui.includes('mat-status-chart') && ui.includes('by_status'), 'thiếu chart status');
  assert.ok(ui.includes('/hq/data/tables/materials'), 'thiếu Data link');
  assert.ok(ui.includes('mat-advance-modal') && ui.includes('mat-advance-cancel'), 'mất modal T09');
});
check('tiến độ chưa biết hiện — + lý do, không 0', () => {
  assert.ok(ui.includes("m.progress_pct == null ? '—'"), 'null phải —');
  assert.ok(ui.includes('unknown_progress_reason'), 'thiếu lý do unknown');
});

const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const zone = (await owner.query('INSERT INTO zones (project_id, code, name_en) VALUES ($1,$2,$3) RETURNING id', [pid, `T33-${nonce.slice(0, 6)}`, 'T33 zone'])).rows[0].id;
const tag = `T33-${nonce.slice(0, 6).toUpperCase()}`;
// 601 = 100 REQ + 100 PREP + 100 APPR + 100 PO + 50 PROD + 50 TRAN + 50 DELIV + 51 ACCEPT.
// Tên đều bắt đầu "Vật tư T33" (pie-từ-đầu sẽ gộp 1 nhóm — chart status phải 8).
await owner.query(
  `INSERT INTO materials (project_id, zone_id, material_code, name_vi, procurement_status, progress_pct, expected_delivery_at, delivered_at)
   SELECT $1,$2,'${tag}-' || gs, 'Vật tư T33 nhóm ' || ((gs % 7) + 1),
     CASE WHEN gs <= 100 THEN 'REQUESTED' WHEN gs <= 200 THEN 'MSB_PREPARING' WHEN gs <= 300 THEN 'MSB_APPROVED'
          WHEN gs <= 400 THEN 'PO_ISSUED' WHEN gs <= 450 THEN 'PRODUCTION' WHEN gs <= 500 THEN 'IN_TRANSIT'
          WHEN gs <= 550 THEN 'DELIVERED' ELSE 'ACCEPTED' END,
     CASE WHEN gs % 24 = 0 THEN NULL ELSE 0.5 END,
     (CASE WHEN gs % 20 = 0 THEN NULL WHEN gs <= 330 THEN $3 ELSE $4 END)::date,
     (CASE WHEN gs > 500 THEN $3 ELSE NULL END)::date
   FROM generate_series(1,601) gs`,
  [pid, zone, day(-10), day(30)],
);
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');
const api = async (token, method, path, body) => {
  const r = await fetch(`${BASE}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, total: Number(r.headers.get('x-total-count')), data: await r.json().catch(() => null) };
};

await check('601 rows đếm đủ; status SUM 601; tên đổi không đổi nhóm', async () => {
  const s = await api(pm, 'GET', `/api/materials/summary?project_id=${pid}`);
  assert.equal(s.status, 200, `summary: got ${s.status}`);
  assert.equal(s.data.total, 601, `total phải 601, got ${s.data.total}`);
  const sum = s.data.by_status.reduce((n, r) => n + r.n, 0);
  assert.equal(sum, 601, `SUM status phải 601, got ${sum}`);
  assert.equal(s.data.by_status.length, 8, `phải 8 nhóm status, got ${s.data.by_status.length}`);
  assert.equal(s.data.delivered, 101, `delivered phải 101, got ${s.data.delivered}`);
  assert.equal(s.data.await_acceptance, 50, `await phải 50, got ${s.data.await_acceptance}`);
  await owner.query(`UPDATE materials SET name_vi = 'ĐỔI TÊN HOÀN TOÀN KHÁC ' || id WHERE project_id = $1`, [pid]);
  const s2 = await api(pm, 'GET', `/api/materials/summary?project_id=${pid}`);
  assert.deepEqual(s2.data.by_status, s.data.by_status, 'đổi tên không được đổi nhóm chart');
});
await check('late/missing/unknown có lý do; paging 20 + filter/sort', async () => {
  const s = await api(pm, 'GET', `/api/materials/summary?project_id=${pid}`);
  assert.ok(s.data.late > 0, 'phải có late');
  const lateOracle = Number((await owner.query(
    'SELECT count(*)::int n FROM materials WHERE project_id = $1 AND expected_delivery_at < CURRENT_DATE AND delivered_at IS NULL AND expected_delivery_at IS NOT NULL', [pid])).rows[0].n);
  assert.equal(s.data.late, lateOracle, `late phải ${lateOracle}, got ${s.data.late}`);
  assert.ok(s.data.missing_dates > 0, 'phải có missing_dates');
  assert.ok(s.data.unknown_progress > 0 && s.data.unknown_progress_reason, 'unknown phải có lý do');
  const p = await api(pm, 'GET', `/api/materials?project_id=${pid}&limit=20&offset=0`);
  assert.equal(p.total, 601, `total phải 601, got ${p.total}`);
  assert.equal(p.data.length, 20, `phải 20 dòng, got ${p.data.length}`);
  const f = await api(pm, 'GET', `/api/materials?project_id=${pid}&status=ACCEPTED&limit=100`);
  assert.equal(f.total, 51, `filter ACCEPTED phải 51, got ${f.total}`);
  assert.ok(f.data.every((r) => r.procurement_status === 'ACCEPTED'), 'filter lọt status khác');
});
await check('T10 thiếu PO/result vẫn chặn', async () => {
  const one = (await owner.query("SELECT id, procurement_status FROM materials WHERE project_id = $1 AND procurement_status = 'MSB_APPROVED' ORDER BY id LIMIT 1", [pid])).rows[0];
  const bad = await api(pm, 'POST', `/api/materials/${one.id}/lifecycle`, { to_status: 'PO_ISSUED', expected_status: 'MSB_APPROVED' });
  assert.equal(bad.status, 422, `thiếu PO phải 422, got ${bad.status}`);
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't33-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel materials VI/EN (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
