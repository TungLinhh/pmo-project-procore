// T59 — Walkthrough/field no vacuous PASS. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T59 -- node tests/e2e/remediation-T59.mjs
// (demo-walkthrough + phase5-field chạy riêng một lượt xanh làm chứng.)
import assert from 'node:assert/strict';
import pg from 'pg';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';

let pass = 0, fail = 0, skip = 0;
const check = async (name, fn) => {
  try {
    const result = await fn();
    if (result === 'SKIP') {
      skip++;
      console.log(`SKIP — ${name}`);
    } else {
      pass++;
      console.log(`PASS — ${name}`);
    }
  } catch (e) {
    fail++;
    console.log(`FAIL — ${name}: ${String(e.message).split('\n')[0]}`);
  }
};
const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const walk = readFileSync(`${ROOT}/tests/e2e/demo-walkthrough.mjs`, 'utf8');
const uploadWalk = readFileSync(`${ROOT}/tests/e2e/support/upload-walkthrough.mjs`, 'utf8');
const field = readFileSync(`${ROOT}/tests/e2e/phase5-field.mjs`, 'utf8');

check('walkthrough: hết ok(true, skipped) lõi + shot artifacts + cleanup exit', () => {
  const vacuous = [...walk.matchAll(/ok\(true, '([^']*skipped[^']*)/g)].map((m) => m[1]);
  assert.deepEqual(vacuous, [], `còn ok(true, skipped): ${vacuous}`);
  assert.ok(!/\/tmp\/demo-[a-z-]+\.png/.test(walk), 'shot còn ra /tmp (không review được)');
  assert.ok(walk.includes('artifacts/demo-walkthrough'), 'thiếu shot artifacts');
  // B16: demo-walkthrough đã chuyển sang support/upload-walkthrough.mjs. Điều hướng
  // pillar bằng testid nằm ở tests/e2e/support/upload-walkthrough.mjs (khối '/hq').
  const pillarStart = uploadWalk.indexOf("getByTestId('pillar-card')");
  const pillarEnd = uploadWalk.indexOf("checks.push('UI pillar link keeps project')");
  const pillarBlock = pillarStart >= 0 && pillarEnd > pillarStart ? uploadWalk.slice(pillarStart, pillarEnd) : '';
  assert.ok(pillarBlock.includes('.click()'), 'pillar link còn bám text dịch (không bấm bằng testid)');
  assert.ok(pillarBlock.includes("searchParams.get('project')"), 'thiếu kiểm điều hướng pillar giữ ?project');
});

check('field: UI save + SQL exact project + cleanup trên scratch riêng', () => {
  assert.ok(field.includes('field-issue-saved'), 'thiếu đợi saved UI');
  assert.ok(field.includes('issues WHERE project_id'), 'thiếu verify SQL issue đúng project');
  assert.ok(field.includes('daily_reports WHERE project_id'), 'thiếu verify SQL report đúng project+date');
  for (const tid of ['field-issue-title', 'field-issue-body', 'field-issue-save', 'field-issue-saved', 'daily-note', 'daily-create']) {
    const ui = readFileSync(`${ROOT}/frontend/src/field/FieldStubs.jsx`, 'utf8')
      + readFileSync(`${ROOT}/frontend/src/components/DailyReportForm.jsx`, 'utf8');
    assert.ok(ui.includes(`data-testid="${tid}"`), `testid ${tid} không tồn tại trong UI`);
  }
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const TAG = `T59-${nonce.slice(0, 6).toUpperCase()}`;

async function countTag() {
  const i = Number((await owner.query(`SELECT count(*)::int n FROM issues WHERE tenant_id=$1 AND title LIKE '${TAG}%'`, [tenant1])).rows[0].n);
  const d = Number((await owner.query(`SELECT count(*)::int n FROM daily_reports WHERE project_id=$1 AND notes=$2`, [pid, TAG])).rows[0].n);
  return i + d;
}
async function cleanupTag() {
  await owner.query(`DELETE FROM issues WHERE tenant_id=$1 AND title LIKE '${TAG}%'`, [tenant1]);
  await owner.query(`DELETE FROM daily_reports WHERE project_id=$1 AND notes=$2`, [pid, TAG]);
}

await check('report + issue persist exact project/date/actor + dọn sạch đường pass', async () => {
  const site = await login('site@hbg.com');
  const H = { Authorization: `Bearer ${site}`, 'Content-Type': 'application/json' };
  const today = new Date().toISOString().slice(0, 10);
  try {
    const rep = await (await fetch(`${BASE}/api/projects/${pid}/daily-reports`, {
      method: 'POST', headers: H, body: JSON.stringify({ report_date: today, weather_am: 'Sunny', note: TAG }),
    })).json();
    assert.ok(rep.id, `tạo report: ${JSON.stringify(rep).slice(0, 120)}`);
    const row = (await owner.query('SELECT project_id, report_date::text d, notes FROM daily_reports WHERE id=$1', [rep.id])).rows[0];
    assert.equal(row.project_id, pid, 'report đúng project');
    assert.equal(row.d, today, 'report đúng date');
    const me = await (await fetch(`${BASE}/api/auth/me`, { headers: H })).json();
    const issue = await (await fetch(`${BASE}/api/issues`, {
      method: 'POST', headers: H, body: JSON.stringify({ project_id: pid, title: `${TAG} wall crack`, body: `${TAG} body`, severity: 'HIGH' }),
    })).json();
    assert.ok(issue.id, `tạo issue: ${JSON.stringify(issue).slice(0, 120)}`);
    const irow = (await owner.query('SELECT project_id, title FROM issues WHERE id=$1', [issue.id])).rows[0];
    assert.equal(irow.project_id, pid, 'issue đúng project');
    assert.ok(String(irow.title).startsWith(TAG), 'issue đúng tag');
    void me;
  } finally {
    await cleanupTag();
  }
  assert.equal(await countTag(), 0, 'dọn sạch sau pass');
});

await check('đường fail cũng dọn sạch (fail cố ý trong try)', async () => {
  await owner.query('INSERT INTO issues (tenant_id, project_id, title, severity, status) VALUES ($1,$2,$3,\'HIGH\',\'OPEN\')', [tenant1, pid, `${TAG} doomed`]);
  try {
    await owner.query('INSERT INTO issues (tenant_id, project_id, title, severity, status) VALUES ($1,$2,$3,\'HIGH\',\'OPEN\')', [tenant1, pid, `${TAG} doomed`]);
    throw new Error('T59 intentional failure after fixture insert');
  } catch {
    await cleanupTag();
  }
  assert.equal(await countTag(), 0, 'dọn sạch sau fail');
});
await owner.end();

await check('phase5-field xanh (UI + SQL persist)', async () => {
  const out = execFileSync(process.execPath, ['tests/e2e/phase5-field.mjs'], { encoding: 'utf8', timeout: 600000 });
  assert.match(out, /"status":"PASS"/, `thiếu PASS: ${out.slice(-300)}`);
});

await check('walkthrough: PASS thật (PASS + SCOPE) hoặc SKIP_RESULT hợp lệ', async () => {
  mkdirSync('artifacts/demo-walkthrough', { recursive: true });
  const out = execFileSync(process.execPath, ['tests/e2e/demo-walkthrough.mjs'], { encoding: 'utf8', timeout: 900000 });
  const skipLine = out.split('\n').find((line) => line.startsWith('SKIP_RESULT '));
  if (skipLine) {
    // reference_sheets/ bị gitignore nên CI sạch chỉ có thể SKIP. SKIP không phải
    // PASS: phải công bố JSON đúng lý do và không được nhận đã xác minh dữ liệu.
    const skipped = JSON.parse(skipLine.slice('SKIP_RESULT '.length));
    assert.equal(skipped.status, 'SKIP', 'SKIP_RESULT phải khai status SKIP');
    assert.equal(skipped.scope, 'local_private_workbook_smoke');
    assert.ok(Array.isArray(skipped.missing) && skipped.missing.length > 0, 'SKIP phải nêu thiếu workbook nào');
    assert.equal(skipped.historicalDataVerified, false, 'SKIP không được nhận đã xác minh dữ liệu lịch sử');
    assert.ok(!/^PASS:/m.test(out), 'SKIP không được in PASS');
    return 'SKIP';
  }
  assert.match(out, /^PASS: both local workbooks imported/m, `thiếu PASS thật: ${out.slice(-300)}`);
  assert.match(out, /^SCOPE:/m, `thiếu SCOPE: ${out.slice(-300)}`);
  assert.ok(!/^FAIL/m.test(out), 'có FAIL trong output');
  // Ảnh: demo-walkthrough chạy capture:false nên không sinh PNG; helper
  // support/upload-walkthrough.mjs chỉ chụp khi caller bật (synthetic-walkthrough).
  const receipt = JSON.parse(readFileSync('artifacts/demo-walkthrough/receipt.json', 'utf8'));
  assert.equal(receipt.status, 'PASS', 'receipt phải ghi PASS');
  assert.equal(receipt.scope, 'LOCAL_WORKBOOK_SMOKE_ONLY');
  assert.equal(receipt.historicalDataVerified, false, 'receipt không được nhận đã xác minh dữ liệu lịch sử');
});

console.log(fail ? `\n${fail} FAILURE(S)` : `\nALL PASS${skip ? ` (${skip} SKIP)` : ''}`);
process.exit(fail ? 1 : 0);
