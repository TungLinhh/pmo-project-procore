// T56 — Restore visible source/model order tests. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T56 -- node tests/e2e/remediation-T56.mjs
// (phase5-dashboard + readiness-ux chạy riêng vì nặng: build+browser; T56 khóa
// assertions ở đây + API trực tiếp, hai suite kia chạy một lượt xanh làm chứng.)
import assert from 'node:assert/strict';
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
const phase5 = readFileSync(`${ROOT}/tests/e2e/phase5-dashboard.mjs`, 'utf8');
const readiness = readFileSync(`${ROOT}/tests/e2e/readiness-ux.mjs`, 'utf8');

check('phase5: source VI/EN nhìn thấy + DOM order + dataset invariant', () => {
  assert.ok(phase5.includes('source-badge'), 'thiếu assert badge nhìn thấy');
  assert.ok(phase5.includes('isVisible'), 'badge ẩn phải fail (visibility)');
  assert.ok(phase5.includes('deepEqual(domOrder'), 'DOM xáo trộn phải fail dù API đúng');
  assert.ok(phase5.includes('dataset invariant') || phase5.includes('dataset-invariant'), 'thiếu dataset invariant');
  assert.ok(phase5.includes('viBadges') && phase5.includes('enBadges'), 'thiếu đối chiếu nhãn VI/EN');
});

check('readiness: order UI = API + kỹ thuật trong details + model_off xanh', () => {
  assert.ok(readiness.includes('effective-order'), 'thiếu assert thứ tự hiệu lực');
  assert.ok(readiness.includes('preferred_free_models'), 'thiếu đối chiếu API order');
  assert.ok(readiness.includes(':free'), 'thiếu kiểm ID kỹ thuật nằm trong details');
  assert.ok(readiness.includes('model_off'), 'thiếu model tắt vẫn xanh');
});

const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;

await check('API order Nemotron 3.5 Lightning = effective_order', async () => {
  const admin = await login('admin@hbg.com');
  const c = await (await fetch(`${BASE}/api/ai/config`, { headers: { Authorization: `Bearer ${admin}` } })).json();
  assert.deepEqual(c.preferred_free_models, ['nvidia/nemotron-3.5-lightning:free']);
  const configured = c.configs.some(row => row.enabled && row.purpose === 'chat' && row.provider === 'openrouter' && row.model === c.preferred_free_models[0]);
  assert.deepEqual(c.effective_order, configured ? c.preferred_free_models : [], 'API không tự tạo tuyến khi chưa cấu hình');
});

await check('model_off hỏi vẫn xanh, metrics suy ra, không provider', async () => {
  const pm = await login('pm@hbg.com');
  const pid = (await (await fetch(`${BASE}/api/projects`, { headers: { Authorization: `Bearer ${pm}` } })).json())[0]?.id;
  assert.ok(pid, 'thiếu project');
  const r = await fetch(`${BASE}/api/ai/ask`, {
    method: 'POST', headers: { Authorization: `Bearer ${pm}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'Tiến độ dự án thế nào?', project_id: pid, locale: 'vi', model_off: true }),
  });
  assert.equal(r.status, 200, `model_off phải 200, got ${r.status}`);
  const body = await r.json();
  assert.equal(body.provider, null, 'model_off không gọi provider');
  assert.ok(Array.isArray(body.metrics) && body.metrics.length > 0, 'thiếu metrics suy ra');
});

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
