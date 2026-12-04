// T49 — Assistant ask layout. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T49 -- node tests/e2e/remediation-T49.mjs
import assert from 'node:assert/strict';
import pg from 'pg';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { askNowChips, askSamples } from '../../frontend/src/hq/ai-guidance.js';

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
const ui = readFileSync(join(ROOT, 'frontend/src/hq/Assistant.jsx'), 'utf8');

await check('3 chips B2 hỏi ngay một lần; một picker; không JSON thô', () => {
  const chips = askNowChips();
  assert.equal(chips.length, 3, `phải 3 chips, got ${chips.length}`);
  assert.deepEqual(chips.map((c) => c.text), ['Việc nào cần xử lý trước?', 'Trụ cột nào đang chậm?', 'Có phương án điều chỉnh nào?']);
  assert.ok(chips.every((c) => c.label && c.label.length > 0), 'thiếu nhãn bản địa');
  assert.ok(ui.includes('data-testid="assistant-ask-now"'), 'thiếu vùng chips');
  assert.ok(/setQuestion\(chip\.text\); ask\(chip\.text\)/.test(ui), 'chip phải set + hỏi một lần');
  assert.equal((ui.match(/useProjectSelection\(\)/g) || []).length, 1, 'phải một picker');
  assert.ok(!ui.includes('ProjectPicker'), 'không picker thứ hai');
  const renderZone = ui.slice(ui.indexOf('assistant-answer-body'));
  assert.ok(!renderZone.includes('JSON.stringify'), 'result không hiển thị JSON thô');
  assert.ok(ui.includes('assistant-compose') && ui.indexOf('assistant-compose') < ui.indexOf('assistant-result'), 'DOM: input trước result');
  assert.ok(askSamples().length >= 3, 'giữ nhóm mẫu theo dữ liệu thật');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');
const zone = (await owner.query('INSERT INTO zones (project_id, code, name_en) VALUES ($1,$2,$3) RETURNING id', [pid, `T49-${nonce.slice(0, 6)}`, 'T49 zone'])).rows[0].id;
await owner.query(`INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, plan_start_date, plan_end_date, progress_pct, status) VALUES ($1,$2,'T49','I',1,0,1,'T49 A','2026-01-05','2026-02-05',0.5,'IN_PROGRESS')`, [pid, zone]);
const issueId = (await owner.query(
  `INSERT INTO issues(tenant_id,project_id,title,status,severity,category)
   SELECT tenant_id,id,'T49 recorded issue','OPEN','MEDIUM','PROGRESS' FROM projects WHERE id=$1 RETURNING id`, [pid],
)).rows[0].id;
await owner.end();
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');
const ask = async (question) => {
  const r = await fetch(`${BASE}/api/ai/ask`, {
    method: 'POST', headers: { Authorization: `Bearer ${pm}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, project_id: pid, locale: 'vi', model_off: true }),
  });
  return { status: r.status, body: await r.json().catch(() => null) };
};

await check('3 chips mỗi câu một lần, metrics SQL đúng, citations đúng project', async () => {
  const expectedIntents = new Map([
    ['Việc nào cần xử lý trước?', 'gate_workflow'],
    ['Trụ cột nào đang chậm?', 'pillar_status'],
    ['Có phương án điều chỉnh nào?', 'unsupported'],
  ]);
  for (const chip of askNowChips()) {
    const { status, body } = await ask(chip.text);
    assert.equal(status, 200, `${chip.text}: got ${status} ${JSON.stringify(body).slice(0, 120)}`);
    assert.equal(body.provider, null, 'model_off không gọi provider');
    assert.equal(body.model, null, 'model_off không gọi model');
    assert.ok(Array.isArray(body.metrics), 'metrics phải giữ shape mảng');
    const expectedIntent = expectedIntents.get(chip.text);
    assert.equal(body.intent, expectedIntent, 'chip phải được phân tuyến theo hợp đồng câu hỏi');
    if (expectedIntent === 'gate_workflow') {
      assert.ok(body.citations?.length > 0 && body.structured_answer?.narratives?.length > 0, 'workflow phải có chứng cứ nghiệp vụ từ DB');
    } else if (expectedIntent === 'unsupported') {
      assert.equal(body.intent, 'unsupported');
      assert.equal(body.answer_source, 'deterministic');
      assert.deepEqual(body.metrics, [], 'câu chưa được hỗ trợ không được bịa số');
      assert.deepEqual(body.structured_answer?.claims, [], 'không được bịa phương án hoặc số liệu');
      assert.match(body.answer, /Không đủ dữ liệu/, 'phải nói rõ thiếu dữ liệu');
    } else {
      assert.ok(body.metrics.length > 0, `${chip.text}: thiếu metrics tính toán`);
    }
    for (const c of body.citations || []) {
      assert.equal(c.project_id, pid, `citation lọt project khác: ${JSON.stringify(c).slice(0, 120)}`);
    }
  }
  const numeric = await ask('Tình trạng dự án và vấn đề đang mở?');
  assert.equal(numeric.status, 200);
  const openIssues = numeric.body.metrics.find((metric) => metric.key === 'issues_open');
  assert.equal(openIssues?.value, 1, 'metric số phải khớp đúng một issue OPEN đã dựng');
  assert.ok(openIssues.source_records.some((source) => source.resource_type === 'issue' && source.resource_id === issueId), 'metric phải trỏ đúng dòng issue làm bằng chứng');
});

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't49-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel ask VI/EN desktop/mobile (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
