// T48 — Operations/backups settings. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T48 -- node tests/e2e/remediation-T48.mjs
import assert from 'node:assert/strict';
import net from 'node:net';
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
const ops = readFileSync(join(ROOT, 'frontend/src/governance/Ops.jsx'), 'utf8');
const backup = readFileSync(join(ROOT, 'frontend/src/governance/Backup.jsx'), 'utf8');

check('mở trang không chạy job; ghi sau nút tường minh', () => {
  const mount = ops.slice(ops.indexOf('useEffect(() => {'), ops.indexOf('}, []);'));
  assert.ok(!/method:\s*'(POST|PUT|PATCH|DELETE)'/.test(mount), 'mount có ghi');
  assert.ok(backup.includes('useConfirm') && backup.includes('bk.confirm_msg'), 'backup tay phải confirm');
  const codeOnly = backup.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.ok(!/\b(?:api|request)\(\s*['"][^'"]*restore/i.test(codeOnly), 'không gọi API restore từ trang sao lưu');
  assert.ok(!/onClick=\{[^}]*restore/i.test(codeOnly), 'không có nút restore chưa được hỗ trợ');
});

check('không nhận đã verify khi chưa có; lỗi có mã yêu cầu', () => {
  assert.ok(backup.includes('backup-restore-unverified'), 'thiếu trạng thái chưa-verify');
  assert.ok(backup.includes("t('bak.restore_unverified')"), 'trạng thái unverified dùng nhãn dịch');
  for (const locale of ['vi', 'en']) {
    assert.match(readFileSync(join(ROOT, `frontend/src/i18n/${locale}.js`), 'utf8'), /['"]bak\.restore_unverified['"]\s*:\s*['"][^'"]+['"]/, `${locale} thiếu nhãn unverified`);
  }
  assert.ok(backup.includes('e.requestId'), 'lỗi phải kèm mã yêu cầu');
});

const login = async (email, base = BASE) => (await (await fetch(`${base}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const admin = await login('admin@hbg.com');
const H = (t) => ({ Authorization: `Bearer ${t}` });

await check('backup tường minh chỉ chạy khi bấm; audit có ghi', async () => {
  const before = await (await fetch(`${BASE}/api/admin/backups`, { headers: H(admin) })).json();
  const n0 = (before.backups || []).length;
  const run = await fetch(`${BASE}/api/admin/backups/run`, { method: 'POST', headers: H(admin) });
  assert.ok([201, 503].includes(run.status), `run: got ${run.status}`);
  if (run.status === 201) {
    const after = await (await fetch(`${BASE}/api/admin/backups`, { headers: H(admin) })).json();
    assert.equal((after.backups || []).length, n0 + 1, 'backup phải ghi đúng thư mục của mình');
    assert.ok((after.backups[0].file || '').startsWith('pmo-'), 'tên file đúng quy ước');
  } else {
    assert.ok(run.headers.get('x-request-id'), '503 phải có mã yêu cầu');
  }
});

await check('thiếu binary → 503 + mã yêu cầu, 0 file rác', async () => {
  const { scratch } = await import('./support/scratch.mjs');
  const port = await new Promise((resolve, reject) => {
    const tryOne = () => {
      const p = 34940 + Math.floor(Math.random() * 400);
      const s = net.connect({ host: '127.0.0.1', port: p }, () => { s.destroy(); tryOne(); });
      s.on('error', () => resolve(p));
      s.setTimeout(1500, () => { s.destroy(); resolve(p); });
    };
    setTimeout(() => reject(new Error('no port')), 15000);
    tryOne();
  });
  const s = await scratch({ port, prefix: 't48_nobin' });
  await s.start({ PGBIN: '/nonexistent-pgbin-xyz' });
  try {
    const adm = await login('admin@hbg.com', s.base);
    const before = await (await fetch(`${s.base}/api/admin/backups`, { headers: H(adm) })).json();
    const r = await fetch(`${s.base}/api/admin/backups/run`, { method: 'POST', headers: H(adm) });
    assert.equal(r.status, 503, `thiếu binary phải 503, got ${r.status}`);
    assert.ok(r.headers.get('x-request-id'), 'thiếu X-Request-ID');
    assert.ok(/pg_dump not found/i.test(JSON.stringify(await r.json())), 'phải nêu nguyên nhân pg_dump');
    const after = await (await fetch(`${s.base}/api/admin/backups`, { headers: H(adm) })).json();
    assert.equal((after.backups || []).length, (before.backups || []).length, '503 không được để file rác');
  } finally {
    await s.close();
  }
});
await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't48-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — pixel ops/backup VI/EN (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
