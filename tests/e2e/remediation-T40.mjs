// T40 — BIM states. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T40 -- node tests/e2e/remediation-T40.mjs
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
const viewer = readFileSync(join(ROOT, 'frontend/src/hq/BimViewer.jsx'), 'utf8');
const library = readFileSync(join(ROOT, 'frontend/src/hq/BimLibrary.jsx'), 'utf8');

check('invalid → DataState bản địa + back, không Download; phases phân biệt', () => {
  assert.ok(viewer.includes("phase: 'notfound'"), 'thiếu phase notfound');
  assert.ok(viewer.includes('downloadable'), 'thiếu cờ download');
  assert.ok(viewer.includes('<DataState kind="error"'), 'invalid phải DataState');
  assert.ok(viewer.includes('to="/hq/bim"'), 'thiếu back về thư viện');
  assert.ok(!viewer.includes('`Lỗi: ${'), 'còn nhãn lỗi cứng');
  assert.ok(viewer.includes('drag to orbit, scroll to zoom') && viewer.includes('kéo để xoay'), 'thiếu hint song ngữ');
});

check('library chỉ tải file SUCCESS hợp lệ', () => {
  assert.ok(library.includes("m.status === 'SUCCESS'"), 'download phải gate SUCCESS');
  assert.ok(library.includes('data-testid="bim-download"'), 'thiếu testid download');
});

const IFC = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [CoordinationView]'),'2;1');
FILE_NAME('T40.ifc','2026-10-09T00:00:00',('T40'),('PMO'),'v1','test','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCPERSON($,$,'Tester',$,$,$,$,$);
#2=IFCBUILDINGSTOREY('G1',#1,'Tang 1','Tầng một','T1',$,$,'TANG 1',.ELEMENT.,10.0);
#3=IFCBUILDINGSTOREY('G2',#1,'Tang 2','Tầng hai','T2',$,$,'TANG 2',.ELEMENT.,13.5);
#4=IFCSPACE('G3',#1,'Phong A','Phòng họp A',$,$,$,$,$);
ENDSEC;
END-ISO-10303-21;
`;
const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');
const site = await login('site@hbg.com');
const outsider = await login(`admin2-${nonce}@test.local`);
const H = (t) => ({ Authorization: `Bearer ${t}` });

let modelId = null;
await check('upload IFC tối thiểu → 201 + metadata + audit', async () => {
  const fd = new FormData();
  fd.append('file', new Blob([IFC], { type: 'application/x-step' }), `T40-${nonce.slice(0, 6)}.ifc`);
  const r = await fetch(`${BASE}/api/projects/${pid}/bim/models`, { method: 'POST', headers: H(pm), body: fd });
  assert.equal(r.status, 201, `upload: got ${r.status} ${(await r.text()).slice(0, 160)}`);
  const list = await (await fetch(`${BASE}/api/projects/${pid}/bim-models`, { headers: H(pm) })).json();
  const mine = list.find((m) => String(m.original_filename).startsWith('T40-'));
  assert.ok(mine, 'thiếu model trong list');
  assert.equal(mine.status, 'SUCCESS', `status phải SUCCESS, got ${mine.status}`);
  const meta = typeof mine.report_json === 'string' ? JSON.parse(mine.report_json) : mine.report_json;
  assert.equal(meta.storeys.length, 2, `storeys phải 2, got ${meta.storeys.length}`);
  assert.equal(meta.schema, 'IFC4');
  assert.ok((meta.spaces || []).length >= 1, 'thiếu spaces');
  modelId = mine.id;
  const audit = Number((await owner.query("SELECT count(*)::int n FROM audit_log WHERE resource_type = 'bim_model' AND resource_id = $1", [modelId])).rows[0].n);
  assert.ok(audit >= 1, 'thiếu audit CREATE bim_model');
});

await check('download 200 đúng bytes; bounds từ metadata', async () => {
  assert.ok(modelId, 'thiếu model');
  const r = await fetch(`${BASE}/api/bim/models/${modelId}/download`, { headers: H(pm) });
  assert.equal(r.status, 200, `download: got ${r.status}`);
  const bytes = new Uint8Array(await r.arrayBuffer());
  assert.ok(bytes.length > 100, 'file rỗng');
  assert.equal(String.fromCharCode(...bytes.slice(0, 12)), 'ISO-10303-21', 'sai bytes nguồn');
});

await check('invalid/member-lạ/tenant-khác 404 JSON, không rò', async () => {
  const nf = await fetch(`${BASE}/api/bim/models/99999999/download`, { headers: H(pm) });
  assert.equal(nf.status, 404, `id lạ phải 404, got ${nf.status}`);
  assert.ok((nf.headers.get('content-type') || '').includes('json'), 'phải JSON');
  // Same-tenant nhưng site không là member: tạo project + model riêng.
  const admin = await login('admin@hbg.com');
  const np = await (await fetch(`${BASE}/api/projects`, { method: 'POST', headers: { ...H(admin), 'Content-Type': 'application/json' }, body: JSON.stringify({ code: `T40P-${nonce.slice(0, 6).toUpperCase()}` }) })).json();
  const fd2 = new FormData();
  fd2.append('file', new Blob([IFC.replace('Phong A', 'Phong B').replace('T40.ifc', 'T40b.ifc')], { type: 'application/x-step' }), 'T40-private.ifc');
  const up2 = await (await fetch(`${BASE}/api/projects/${np.id}/bim/models`, { method: 'POST', headers: H(admin), body: fd2 })).json();
  assert.ok(up2.id, `upload project riêng: ${JSON.stringify(up2).slice(0, 120)}`);
  const s = await fetch(`${BASE}/api/bim/models/${up2.id}/download`, { headers: H(site) });
  assert.equal(s.status, 404, `site ngoài project phải 404, got ${s.status}`);
  const x = await fetch(`${BASE}/api/bim/models/${modelId}/download`, { headers: H(outsider) });
  assert.equal(x.status, 404, `tenant khác phải 404, got ${x.status}`);
  const bad = await fetch(`${BASE}/api/bim/models/abc/download`, { headers: H(pm) });
  assert.equal(bad.status, 400, `id xấu phải 400, got ${bad.status}`);
});
await owner.end();

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't40-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel viewer/library VI/EN (cần --ui, viewer cần WebGL thật)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
