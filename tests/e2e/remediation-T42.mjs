// T42 — AI config effective free/key. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T42 -- node tests/e2e/remediation-T42.mjs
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
const ui = readFileSync(join(ROOT, 'frontend/src/governance/AiConfig.jsx'), 'utf8');
const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const seededLegacy = (await owner.query(`INSERT INTO ai_provider_configs(tenant_id,purpose,provider,model,api_key_env,priority)
  SELECT id,'chat','openrouter','nvidia/synthetic-legacy','SYNTHETIC_UNUSED_KEY',99 FROM tenants WHERE code='hbg' RETURNING id`)).rows[0].id;

check('thứ tự hiệu lực + lịch sử tuyến cũ riêng, không xóa', () => {
  assert.ok(ui.includes('data-testid="effective-order"'), 'thiếu effective order');
  assert.ok(ui.includes('data-testid="legacy-routes"'), 'thiếu legacy riêng');
  assert.ok(ui.includes('effective_order') && ui.includes('legacy_routes'), 'chưa đọc contract backend');
  assert.ok(!/DELETE FROM ai_provider_configs/.test(ui), 'UI không được xóa tuyến');
});

const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const admin = await login('admin@hbg.com');
const site = await login('site@hbg.com');
const get = async (token, path, opts = {}) => {
  const r = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${token}` }, ...opts });
  return { status: r.status, body: await r.json().catch(() => null) };
};

await check('thứ tự Nemotron 3.5 Lightning khớp API; nvidia legacy', async () => {
  const c = await get(admin, '/api/ai/config');
  assert.equal(c.status, 200, `config: got ${c.status}`);
  assert.deepEqual(c.body.preferred_free_models, ['nvidia/nemotron-3.5-lightning:free'], `thứ tự sai: ${JSON.stringify(c.body.preferred_free_models)}`);
  const configured = c.body.configs.some(row => row.enabled && row.purpose === 'chat' && row.provider === 'openrouter' && row.model === c.body.preferred_free_models[0]);
  assert.deepEqual(c.body.effective_order, configured ? c.body.preferred_free_models : [], 'effective chỉ gồm tuyến đã cấu hình; không tự tạo tuyến');
  const legacy = (c.body.legacy_routes || []).map((r) => r.model);
  assert.ok(legacy.some((m) => m.includes('nvidia')), `nvidia seed phải legacy, got ${legacy}`);
  assert.ok((c.body.legacy_routes || []).every((r) => r.legacy_reason), 'legacy phải có lý do');
});

await check('key nhập không bao giờ trả lại (GET/PUT/log/usage)', async () => {
  const FAKE = `sk-or-v1-${'T'.repeat(40)}`;
  const put = await fetch(`${BASE}/api/ai/credential`, {
    method: 'PUT', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: FAKE, reason: 'T42 probe' }),
  });
  assert.ok([200, 503].includes(put.status), `PUT credential: got ${put.status}`);
  if (put.status === 200) {
    const body = await put.json();
    assert.ok(!JSON.stringify(body).includes('sk-or-v1'), 'PUT trả lại key!');
    assert.equal(body.configured, true);
    assert.equal(body.source, 'tenant');
    const g = await get(admin, '/api/ai/credential');
    assert.ok(!JSON.stringify(g.body).includes('sk-or-v1'), 'GET trả lại key!');
    const u = await get(admin, '/api/ai/usage');
    assert.ok(!JSON.stringify(u.body).includes('sk-or-v1'), 'usage rò key!');
  } else {
    console.log('    (DATA_ENC_KEY thiếu → 503 đúng hợp đồng, bỏ qua phần key)');
  }
});

await check('site bị chặn config; model catalog tĩnh', async () => {
  const c = await get(site, '/api/ai/config');
  assert.equal(c.status, 403, `site config phải 403, got ${c.status}`);
  const m = await get(admin, '/api/ai/models?purpose=chat');
  assert.equal(m.status, 200);
  assert.ok(Array.isArray(m.body.models) && m.body.models.length > 0, 'thiếu catalog tĩnh');
  assert.ok(m.body.models.every((x) => x.id && !x.api_key && !x.key), 'catalog rò key!');
});

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't42-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel key trống sau tải + screenshot (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
await owner.query('DELETE FROM ai_provider_configs WHERE id=$1', [seededLegacy]);
await owner.end();
process.exit(fail ? 1 : 0);
