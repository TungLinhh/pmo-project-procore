// T47 — System/security/privacy settings. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T47 -- node tests/e2e/remediation-T47.mjs
import assert from 'node:assert/strict';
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
const sys = readFileSync(join(ROOT, 'frontend/src/governance/SystemOverview.jsx'), 'utf8');
const sec = readFileSync(join(ROOT, 'frontend/src/governance/Security.jsx'), 'utf8');
const ds = readFileSync(join(ROOT, 'frontend/src/governance/DataSecurity.jsx'), 'utf8');

check('tải trang chỉ GET; ghi sau xác nhận tường minh', () => {
  for (const [label, src] of [['system', sys], ['security', sec], ['datasecurity', ds]]) {
    assert.ok(!/method:\s*'(POST|PUT|PATCH|DELETE)'/.test(src), `${label} tải trang có ghi trực tiếp`);
  }
  assert.ok(sys.includes("fetch('/api/ready'"), 'system phải đọc readiness');
  assert.ok(sec.includes('useConfirm') && ds.includes('useConfirm'), 'xóa/ghi nguy hiểm phải confirm');
  assert.ok(ds.includes("type=\"password\"") && ds.includes("setInlineSecret('')"), 'secret nhập masked + xóa sau lưu');
});

check('degraded có lý do riêng; 503 hiện guidance server', () => {
  assert.match(sys, /degraded\s*\?\s*t\('settings\.system_degraded'\)/, 'degraded phải có nhãn riêng từ i18n');
  for (const locale of ['vi', 'en']) {
    const messages = readFileSync(join(ROOT, `frontend/src/i18n/${locale}.js`), 'utf8');
    assert.match(messages, /['"]settings\.system_degraded['"]\s*:\s*['"][^'"]+['"]/, `${locale} thiếu nhãn degraded`);
    assert.match(messages, /['"]settings\.system_degraded_desc['"]\s*:\s*['"][^'"]+['"]/, `${locale} thiếu lý do degraded`);
  }
  assert.ok(sys.includes('latency_ms'), 'degraded phải nêu latency');
  assert.ok(sys.includes('data.guidance || data.db?.error'), 'phải hiện guidance server khi 503');
  assert.ok(sys.includes('opsui.request_id'), 'phải hiện mã yêu cầu');
});

const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const admin = await login('admin@hbg.com');
const outsider = await login(`admin2-${nonce}@test.local`);
const H = (t) => ({ Authorization: `Bearer ${t}` });

await check('health 200 (không chạm DB) + ready 200 + degraded-shape', async () => {
  const h = await fetch(`${BASE}/api/health`);
  assert.equal(h.status, 200, `health: got ${h.status}`);
  const r = await fetch(`${BASE}/api/ready`);
  assert.equal(r.status, 200, `ready: got ${r.status}`);
  const body = await r.json();
  assert.ok(['ok', 'degraded'].includes(body.status), `status lạ: ${body.status}`);
  assert.equal(body.db?.ok, true);
  assert.ok(Number.isFinite(body.db?.latency_ms), 'thiếu latency_ms cho lý do degraded');
});

await check('secret che kín trên mọi endpoint trạng thái', async () => {
  const paths = ['/api/admin/sso', '/api/admin/security-status', '/api/admin/dsr', '/api/me/privacy', '/api/ai/credential'];
  for (const p of paths) {
    const r = await fetch(`${BASE}${p}`, { headers: H(admin) });
    assert.ok([200, 404].includes(r.status), `${p}: got ${r.status}`);
    if (r.status !== 200) continue;
    const text = JSON.stringify(await r.json());
    // Giá trị bí mật (không phải tên cột trong inventory mã hóa đã công bố).
    for (const leak of ['"client_secret":', '"encrypted_key":', '"otp_secret":', '"mfa_secret":', '"password_hash":', 'sk-or-v1', 'otpauth://']) {
      assert.ok(!text.includes(leak), `${p} rò ${leak}`);
    }
  }
});

await check('tenant2 không đọc được dữ liệu tenant1', async () => {
  const users = await (await fetch(`${BASE}/api/admin/users`, { headers: H(outsider) })).json();
  assert.ok(Array.isArray(users), 'users phải mảng');
  assert.ok(!users.some((u) => String(u.email).includes('@hbg.com')), 'rò user tenant1');
  const priv = await fetch(`${BASE}/api/me/privacy`, { headers: H(outsider) });
  assert.equal(priv.status, 200);
  assert.ok(!(JSON.stringify(await priv.json()).includes('@hbg.com')), 'privacy lẫn tenant');
});
await check('site bị chặn SSO/security trạng thái', async () => {
  const site = await login('site@hbg.com');
  const r = await fetch(`${BASE}/api/admin/security-status`, { headers: H(site) });
  assert.equal(r.status, 403, `site security-status phải 403, got ${r.status}`);
});

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't47-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel system/security VI/EN (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
