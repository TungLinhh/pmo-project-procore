// T25 — transfer old reports before removal. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T25 -- node tests/e2e/remediation-T25.mjs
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
const cc = readFileSync(join(ROOT, 'frontend/src/hq/ControlCenter.jsx'), 'utf8');
const ov = readFileSync(join(ROOT, 'frontend/src/hq/ProjectOverview.jsx'), 'utf8');
const dash = readFileSync(join(ROOT, 'frontend/src/components/ExecutiveDashboard.jsx'), 'utf8');

check('mọi report cũ có nhà mới (cùng API/output/quyền)', () => {
  assert.ok(ov.includes('exportApi.projectReport(id)'), 'thiếu xlsx project-report ở Overview');
  assert.ok(ov.includes('exportApi.projectPrintReport(id,'), 'thiếu print HTML ở Overview');
  assert.ok(ov.includes('data-testid="project-reports"'), 'thiếu panel gộp collapsed');
  assert.ok(ov.includes('project-report-xlsx') && ov.includes('project-report-print'), 'thiếu nút report');
});
check('ControlCenter sạch report cũ, giữ điều khiển + nhập liệu', () => {
  assert.ok(!cc.includes('doExport') && !cc.includes('doPrintReport'), 'còn hàm report cũ');
  assert.ok(!cc.includes('exportApi.projectReport') && !cc.includes('exportApi.projectPrintReport'), 'còn gọi export cũ');
  assert.ok(cc.includes('btn_control_layer') && cc.includes('btn_excel'), 'mất nút điều khiển/nhập liệu');
});
check('dashboard dưới thẻ đúng 4 khối, không khối cũ ẩn', () => {
  for (const id of ['dashboard-priority', 'dashboard-progress', 'dashboard-weekly', 'dashboard-decisions']) {
    assert.ok(dash.includes(`data-testid="${id}"`), `thiếu khối ${id}`);
  }
  assert.ok(!dash.includes('dashboard-history-grid'), 'còn grid cũ');
});

const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
await owner.end();
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');

await check('export xlsx/print giữ nguyên hợp đồng + quyền', async () => {
  const x = await fetch(`${BASE}/api/export/project-report.xlsx?project_id=${pid}`, { headers: { Authorization: `Bearer ${pm}` } });
  assert.equal(x.status, 200, `xlsx: got ${x.status}`);
  assert.ok((x.headers.get('content-type') || '').includes('sheet') || (x.headers.get('content-type') || '').includes('excel') || (x.headers.get('content-disposition') || '').includes('.xlsx'), 'xlsx sai content');
  assert.ok(Number(x.headers.get('content-length') || '1') > 0, 'xlsx rỗng');
  const h = await fetch(`${BASE}/api/export/project-report.html?project_id=${pid}&lang=vi&print=0`, { headers: { Authorization: `Bearer ${pm}` } });
  assert.equal(h.status, 200, `print: got ${h.status}`);
  assert.ok((await h.text()).includes('<'), 'print phải HTML');
});
await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't25-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel panel reports + dashboard 4 khối (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
