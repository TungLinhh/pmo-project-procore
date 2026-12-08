// T37 — Data hub. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T37 -- node tests/e2e/remediation-T37.mjs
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
const ui = readFileSync(join(ROOT, 'frontend/src/hq/DataCatalog.jsx'), 'utf8');

check('card hiện 0 đã xác nhận, chỉ unknown mới no_data', () => {
  assert.ok(!ui.includes('record.total > 0'), 'còn giấu total 0');
  assert.ok(ui.includes('available ? formatApiNumber(record.total)'), 'phải hiện số khi available');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const zone = (await owner.query('INSERT INTO zones (project_id, code, name_en) VALUES ($1,$2,$3) RETURNING id', [pid, `T37-${nonce.slice(0, 6)}`, 'T37 zone'])).rows[0].id;
const tag = `T37-${nonce.slice(0, 6).toUpperCase()}`;
await owner.query(`INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, plan_start_date, plan_end_date, progress_pct, status) VALUES ($1,$2,'T37','I',1,0,1,'${tag} A','2026-01-05','2026-02-05',1,'DONE'), ($1,$2,'T37','I',1,0,2,'${tag} B','2026-01-05','2026-02-05',0.5,'IN_PROGRESS')`, [pid, zone]);
await owner.query(`INSERT INTO work_items (project_id, zone_id, code, name_vi, item_type, unit, planned_qty) VALUES ($1,$2,'${tag}-W1','T37 w1','TASK','m3',10)`, [pid, zone]);
const adminId = (await owner.query("SELECT id FROM users WHERE tenant_id = $1 AND email = 'admin@hbg.com'", [tenant1])).rows[0].id;
// B16: dataset `shop-drawings`/`materials` đổi thành `submittals`/`material-requests`
// (backend/src/routes/data-catalog.js:69,78) ⇒ seed đúng bảng v2 để card/header
// vẫn đối chiếu với SQL trực tiếp, không xanh rỗng.
await owner.query(`INSERT INTO submittals (tenant_id, project_id, zone_id, type, code, title_vi, status, created_by) VALUES ($1,$2,$3,'SHOP_DRAWING',$4,'T37 s1','SUBMITTED',$5)`, [tenant1, pid, zone, `${tag}-S1`, adminId]);
await owner.query(`INSERT INTO material_requests (tenant_id, project_id, zone_id, code, note, status, created_by) VALUES ($1,$2,$3,$4,'T37 m1','SUBMITTED',$5)`, [tenant1, pid, zone, `${tag}-M1`, adminId]);
const contract = (await owner.query('INSERT INTO contracts (project_id, contract_no) VALUES ($1,$2) RETURNING id', [pid, `${tag}-C1`])).rows[0].id;
const invoice = (await owner.query('INSERT INTO invoices (contract_id, invoice_no) VALUES ($1,$2) RETURNING id', [contract, `${tag}-I1`])).rows[0].id;
await owner.query("INSERT INTO payment_requests (invoice_id, request_no, amount, status) VALUES ($1,$2,100,'PENDING')", [invoice, `${tag}-R1`]);
const rep = (await owner.query('INSERT INTO daily_reports (project_id, report_date) VALUES ($1,$2) RETURNING id', [pid, '2026-10-08'])).rows[0].id;
await owner.query("INSERT INTO daily_manpower (daily_report_id, role_code, headcount, kind) VALUES ($1,'Tho',10,'labor'), ($1,'Phu',NULL,'labor')", [rep]);
await owner.query("INSERT INTO departments (tenant_id, code, name_vi) VALUES ($1,$2,'T37 dept') ON CONFLICT DO NOTHING", [tenant1, `${tag}-D1`]);
await owner.query('INSERT INTO file_uploads (tenant_id, project_id, original_filename, expected_doc_type, status) VALUES ($1,$2,$3,$4,$5), ($1,$2,$3,$4,$5)', [tenant1, pid, `${tag}.xlsx`, 'schedule', 'SUCCESS']);
await owner.query('INSERT INTO file_uploads (tenant_id, project_id, original_filename, expected_doc_type, status) VALUES ($1,$2,$3,$4,$5)', [tenant1, pid, `${tag}.ifc`, 'bim_model', 'SUCCESS']);

const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');
const site = await login('site@hbg.com');
const outsider = await login(`admin2-${nonce}@test.local`);
const get = async (token, path) => {
  const r = await fetch(`${BASE}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: r.status, total: r.headers.get('x-total-count'), body: await r.json().catch(() => null) };
};

await check('13 cards totals === SQL trực tiếp === header bảng', async () => {
  const s = await get(pm, `/api/data-catalog?project_id=${pid}`);
  assert.equal(s.status, 200, `summary: got ${s.status}`);
  assert.equal(s.body.datasets.length, 13, `phải 13 datasets, got ${s.body.datasets.length}`);
  const byId = Object.fromEntries(s.body.datasets.map((d) => [d.id, d]));
  const sqlCount = async (sql, params = [pid]) => Number((await owner.query(sql, params)).rows[0].n);
  const expected = {
    schedule: await sqlCount('SELECT count(*)::int n FROM construction_schedule_items WHERE project_id = $1'),
    'work-items': await sqlCount('SELECT count(*)::int n FROM work_items WHERE project_id = $1'),
    submittals: await sqlCount('SELECT count(*)::int n FROM submittals WHERE project_id = $1'),
    'material-requests': await sqlCount('SELECT count(*)::int n FROM material_requests WHERE project_id = $1'),
    payments: await sqlCount('SELECT count(*)::int n FROM payment_requests pr JOIN invoices i ON i.id = pr.invoice_id JOIN contracts c ON c.id = i.contract_id WHERE c.project_id = $1'),
    manpower: await sqlCount('SELECT count(*)::int n FROM daily_manpower dm JOIN daily_reports dr ON dr.id = dm.daily_report_id WHERE dr.project_id = $1'),
    'daily-reports': await sqlCount('SELECT count(*)::int n FROM daily_reports WHERE project_id = $1'),
    uploads: await sqlCount("SELECT count(*)::int n FROM file_uploads WHERE project_id = $1 AND expected_doc_type IS DISTINCT FROM 'bim_model'"),
    'bim-models': await sqlCount("SELECT count(*)::int n FROM file_uploads WHERE project_id = $1 AND expected_doc_type = 'bim_model'"),
  };
  for (const [id, n] of Object.entries(expected)) {
    assert.equal(byId[id].total, n, `${id}: card ${byId[id].total} ≠ SQL ${n}`);
    const t = await get(pm, `/api/data-catalog/tables/${id}?project_id=${pid}`);
    assert.equal(t.status, 200, `${id} table: got ${t.status}`);
    assert.equal(Number(t.total), n, `${id}: header ${t.total} ≠ SQL ${n}`);
  }
  assert.equal(byId.projects.total, 1, 'project-scoped catalog must contain the selected project exactly once');
  const projectsTable = await get(pm, `/api/data-catalog/tables/projects?project_id=${pid}`);
  assert.equal(Number(projectsTable.total), byId.projects.total, 'project card matches its table header');
  assert.ok(byId.departments.total >= 1, 'departments card phải đếm được');
  const q = await get(pm, `/api/data-catalog/tables/data-quality?project_id=${pid}`);
  assert.equal(Number(q.total), byId['data-quality'].total, 'data-quality card phải = header bảng gaps');
});

await check('vai trò ẩn không rò totals; tenant khác 404', async () => {
  const s = await get(site, `/api/data-catalog?project_id=${pid}`);
  assert.equal(s.status, 200, `site can read the scoped catalog summary, got ${s.status}`);
  assert.equal(s.body.datasets.find(d => d.id === 'payments')?.total, null, 'payment total stays hidden');
  assert.equal(s.body.datasets.find(d => d.id === 'departments')?.total, null, 'department total stays hidden');
  const p = await get(site, `/api/data-catalog/tables/payments?project_id=${pid}`);
  assert.equal(p.status, 403, `site payments phải 403, got ${p.status}`);
  const x = await get(outsider, `/api/data-catalog/tables/schedule?project_id=${pid}`);
  assert.equal(x.status, 404, `tenant khác phải 404, got ${x.status}`);
  const xs = await get(outsider, `/api/data-catalog?project_id=${pid}`);
  assert.equal(xs.status, 404, `tenant khác summary phải 404, got ${xs.status}`);
});

await check('empty: total 0 + as-of unknown; lỗi không 0', async () => {
  const marker2 = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST2-NONCE-${nonce}`])).rows[0].id;
  const t2 = await login(`admin2-${nonce}@test.local`);
  const s = await get(t2, `/api/data-catalog?project_id=${marker2}`);
  assert.equal(s.status, 200);
  const projectScoped = new Set(['schedule', 'work-items', 'submittals', 'material-requests', 'payments', 'manpower', 'daily-reports', 'department-mappings', 'data-quality', 'uploads', 'bim-models']);
  for (const d of s.body.datasets) {
    if (d.available && projectScoped.has(d.id)) {
      assert.equal(d.total, 0, `${d.id} empty phải total 0`);
      assert.equal(d.last_record, null, `${d.id} empty phải last_record null`);
    }
  }
  const bad = await fetch(`${BASE}/api/data-catalog/tables/nope?project_id=1`, { headers: { Authorization: `Bearer ${pm}` } });
  // Middleware fail-closed 403 (no rule) tới trước 404 của route — cả hai đều
  // đúng, miễn JSON không SPA.
  assert.ok([403, 404].includes(bad.status), `dataset lạ phải từ chối, got ${bad.status}`);
  assert.ok((bad.headers.get('content-type') || '').includes('json'), 'phải JSON');
  const noauth = await get(null, `/api/data-catalog?project_id=${pid}`);
  assert.equal(noauth.status, 401, `thiếu auth phải 401, got ${noauth.status}`);
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't37-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel hub VI/EN desktop/mobile (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
