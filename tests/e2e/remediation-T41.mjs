// T41 — Settings navigation. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T41 -- node tests/e2e/remediation-T41.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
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
const settings = readFileSync(join(ROOT, 'frontend/src/governance/Settings.jsx'), 'utf8');
const pages = readFileSync(join(ROOT, 'frontend/src/governance/settings-pages.js'), 'utf8');
const css = readFileSync(join(ROOT, 'frontend/src/styles/global.css'), 'utf8');
const vi = readFileSync(join(ROOT, 'frontend/src/i18n/vi.js'), 'utf8');
const en = readFileSync(join(ROOT, 'frontend/src/i18n/en.js'), 'utf8');

check('14 URLs: 9 primary + 4 system + editor; old aliases đủ', () => {
  const paths = [...pages.matchAll(/path: '([^']+)'/g)].map((m) => m[1]);
  for (const p of ['ai-models', 'work-calendar', 'productivity', 'approval-rules', 'users', 'catalogs', 'notifications', 'audit', 'system']) {
    assert.ok(pages.includes(`'${p}'`), `thiếu primary ${p}`);
  }
  for (const p of ['system/security', 'system/backups', 'system/operations', 'system/privacy']) {
    assert.ok(paths.includes(p), `thiếu system ${p}`);
  }
  assert.ok(paths.includes('catalogs/edit'), 'thiếu editor');
  for (const old of ['ai-config', 'health-config', 'approval-chains', 'master-data', 'master-data/edit', 'notifications', 'audit', 'ops', 'security', 'data-security', 'backups']) {
    assert.ok(pages.includes(`'${old}'`), `thiếu old alias ${old}`);
  }
  for (const p of paths) {
    assert.ok(settings.includes(`'${p}':`) || settings.includes(`${p}: `) || settings.includes(`'${p}'`), `PAGE_COMPONENTS thiếu ${p}`);
  }
});

check('một H1 (PageShell), embedded không H1 trùng', () => {
  assert.equal((settings.match(/<PageShell title=/g) || []).length, 1, 'phải một PageShell title');
  assert.ok(!settings.includes('<h1'), 'Settings không H1 riêng');
  const gov = join(ROOT, 'frontend/src/governance');
  const bad = [];
  for (const f of readdirSync(gov).filter((f) => f.endsWith('.jsx'))) {
    const src = readFileSync(join(gov, f), 'utf8');
    if (/<h1[\s>]/.test(src)) bad.push(f);
  }
  const hq = readFileSync(join(ROOT, 'frontend/src/hq/NotificationCenter.jsx'), 'utf8');
  if (/<h1[\s>]/.test(hq)) bad.push('hq/NotificationCenter.jsx');
  assert.deepEqual(bad, [], `embedded H1 trùng: ${bad}`);
});

check('VI/EN titles exact cho 14 sections', () => {
  const keys = new Set([...pages.matchAll(/(labelKey|titleKey|descriptionKey): '([^']+)'/g)].map((m) => m[2]));
  assert.ok(keys.size >= 20, `ít keys: ${keys.size}`);
  for (const k of keys) {
    const viM = vi.match(new RegExp(`['"]${k}['"]\\s*:\\s*['"]([^'"]*)['"]`));
    const enM = en.match(new RegExp(`['"]${k}['"]\\s*:\\s*['"]([^'"]*)['"]`));
    assert.ok(viM && viM[1].length > 0, `VI thiếu ${k}`);
    assert.ok(enM && enM[1].length > 0, `EN thiếu ${k}`);
  }
});

check('mobile compact selector, không menu 220px trước content', () => {
  assert.ok(settings.includes('data-testid="settings-section-select"'), 'thiếu select mobile');
  assert.ok(settings.includes('mobileOptions'), 'select phải đủ primary + system');
  assert.ok(/max-width:\s*700px[\s\S]{0,600}\.settings-layout > aside\.settings-menu[\s\S]{0,80}display:\s*none/.test(css), 'mobile phải ẩn aside menu');
  assert.ok(/\.settings-section-select\s*\{\s*display:\s*none/.test(css), 'desktop phải ẩn select');
});

const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;

await check('vai trò ẩn backend vẫn 403; admin 200', async () => {
  const site = await login('site@hbg.com');
  const r = await fetch(`${BASE}/api/admin/users`, { headers: { Authorization: `Bearer ${site}` } });
  assert.equal(r.status, 403, `site users phải 403, got ${r.status}`);
  const admin = await login('admin@hbg.com');
  const a = await fetch(`${BASE}/api/admin/users`, { headers: { Authorization: `Bearer ${admin}` } });
  assert.equal(a.status, 200, `admin users phải 200, got ${a.status}`);
  assert.ok(Array.isArray(await a.json()), 'users phải mảng');
});

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't41-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel 390 sections + drawer (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
