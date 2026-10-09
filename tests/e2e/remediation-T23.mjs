// T23 — dashboard weekly block. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T23 -- node tests/e2e/remediation-T23.mjs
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
const dash = readFileSync(join(ROOT, 'frontend/src/components/ExecutiveDashboard.jsx'), 'utf8');
const vi = readFileSync(join(ROOT, 'frontend/src/i18n/vi.js'), 'utf8');
const en = readFileSync(join(ROOT, 'frontend/src/i18n/en.js'), 'utf8');

check('đúng một weekly + một toggle tính toán bên trong', () => {
  assert.equal((dash.match(/data-testid="dashboard-weekly"/g) || []).length, 1, 'phải một weekly');
  assert.equal((dash.match(/data-testid="dashboard-model-off"/g) || []).length, 1, 'phải một toggle');
  const weekly = dash.slice(dash.indexOf('data-testid="dashboard-weekly"'));
  assert.ok(weekly.includes('data-testid="dashboard-model-off"'), 'toggle phải BÊN TRONG weekly');
  assert.ok((dash.match(/data-testid="executive-digest"/g) || []).length, 1, 'phải một digest');
});
check('source/time + computed hiển thị, bullets từ content', () => {
  assert.ok(dash.includes('data-testid="digest-source"'), 'thiếu dòng source');
  assert.ok(dash.includes('answer.as_of'), 'thiếu thời điểm as-of (source/time)');
  assert.ok(dash.includes('dashboard.computed_source'), 'thiếu nguồn Computed');
  assert.ok(dash.includes('data-testid="digest-bullets"'), 'thiếu 3 bullets');
  assert.ok(!dash.includes("structured_answer?.summary || t('dashboard.digest_description')"), 'còn placeholder chung thay bullets');
});
check('3 chips B2 hỏi ngay kèm project', () => {
  assert.ok(dash.includes("'ask_attention_first', 'ask_pillar_behind', 'ask_adjust_options'"), 'chip phải đúng 3 câu B2');
  for (const k of ['ask_attention_first', 'ask_pillar_behind', 'ask_adjust_options']) {
    assert.ok(vi.includes(`"dashboard.${k}"`) && en.includes(`"dashboard.${k}"`), `i18n thiếu ${k}`);
  }
  assert.ok(dash.includes('/hq/assistant?project=${projectId}&question='), 'chip phải kèm project + câu hỏi');
  assert.ok(vi.includes('Việc nào cần xử lý trước?') && en.includes('What needs attention first?'), 'sai wording B2');
});
check('model_off=1 đi cùng request digest', () => {
  assert.ok(dash.includes("model_off=${modelOff ? '1' : '0'}"), 'thiếu cờ model_off theo toggle');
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

await check('model-off: deterministic, không gọi model, có metrics', async () => {
  const r = await fetch(`${BASE}/api/projects/${pid}/executive/digest?locale=en&model_off=1`, { headers: { Authorization: `Bearer ${pm}` } });
  assert.equal(r.status, 200, `digest: got ${r.status}`);
  const body = await r.json();
  assert.equal(body.answer_source, 'deterministic', `phải deterministic, got ${body.answer_source}`);
  assert.equal(body.provider, null, 'model_off không được gọi provider');
  assert.equal(body.model, null, 'model_off không được gọi model');
  assert.equal(body.fallback_reason, 'MODEL_OFF', 'thiếu lý do MODEL_OFF hiển thị');
  assert.ok(Array.isArray(body.metrics), 'thiếu metrics tính toán');
  assert.ok(body.as_of, 'thiếu as_of cho dòng source/time');
});
await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't23-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel weekly VI/EN desktop/mobile (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
