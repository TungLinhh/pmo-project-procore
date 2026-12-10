// T34 — payments workspace. Chạy dưới harness (server riêng qua scratch để mock ERP):
//   node scripts/with-test-db.mjs --task T34 -- node tests/e2e/remediation-T34.mjs
import assert from 'node:assert/strict';
import pg from 'pg';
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
const ui = readFileSync(join(ROOT, 'frontend/src/hq/Payment.jsx'), 'utf8');

check('ONE flat queue 20 dòng + detail gộp + subtabs giữ + Data link', () => {
  assert.ok(ui.includes('data-testid="pay-queue"'), 'thiếu flat queue');
  assert.ok(ui.includes('QUEUE_SIZE = 20') || ui.includes('QUEUE_SIZE=20'), 'queue phải 20 dòng');
  assert.ok(!ui.includes('visibleContracts'), 'còn cây contract/invoice cũ');
  assert.ok(ui.includes('pay-contract-detail'), 'thiếu detail gộp');
  assert.ok(ui.includes('openContractDetail() &&'), 'detail phải gộp một cái');
  assert.ok(ui.includes('ErpPanel') && ui.includes('sec_ledger') && ui.includes('sec_ar'), 'mất retention/ERP/ledger/AR');
  assert.ok(ui.includes('/hq/data/tables/payments'), 'thiếu Data link');
  assert.ok(ui.includes('pay-contract-open'), 'thiếu mở contract từ queue');
});
check('pie mẫu số thật từ summary, VND locale, không tràn', () => {
  assert.ok(ui.includes('pieBuckets') && ui.includes("sumB('paid')"), 'pie phải từ buckets summary');
  assert.ok(ui.includes('formatApiNumber'), 'VND phải locale');
  assert.ok((ui.match(/data-table-body/g) || []).length >= 2, 'bảng phải trong frame cuộn');
});

const { scratch } = await import('./support/scratch.mjs');
const freePort = () => new Promise((resolve, reject) => {
  const tryOne = () => {
    const p = 34920 + Math.floor(Math.random() * 600);
    const s = net.connect({ host: '127.0.0.1', port: p }, () => { s.destroy(); tryOne(); });
    s.on('error', () => resolve(p));
    s.setTimeout(1500, () => { s.destroy(); resolve(p); });
  };
  setTimeout(() => reject(new Error('no port')), 15000);
  tryOne();
});
const s = await scratch({ port: await freePort(), prefix: 't34_pay' });
// Server + DB scratch phải đóng dù khẳng định/seed ném: nếu không, tiến trình kế
// tiếp thấy cổng bận và DB rác còn nguyên.
try {
const { seedTestAccounts } = await import('../tools/fixture-data.mjs');
await seedTestAccounts(s.db);
const fixtureTenant = (await s.db.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const fixtureProject = (await s.db.query("INSERT INTO projects(tenant_id,code,name_vi) VALUES($1,'TEST-PROJECT','Synthetic payment workspace') RETURNING id", [fixtureTenant])).rows[0].id;
await s.db.query('INSERT INTO project_members(project_id,user_id) SELECT $1,id FROM users WHERE tenant_id=$2', [fixtureProject, fixtureTenant]);
await s.start({ ERP_SFTP_MOCK: '1', SFTP_T34_SECRET: 'mock-only-fake-value' });
const BASE = s.base;
const owner = s.db;
const tenant1 = (await owner.query("SELECT id FROM tenants WHERE code='hbg'")).rows[0].id;
const pid = (await owner.query("SELECT id FROM projects WHERE code = 'TEST-PROJECT'")).rows[0].id;
const tag = `T34-${Date.now().toString(36).toUpperCase()}`;
const contract = (await owner.query('INSERT INTO contracts (project_id, contract_no) VALUES ($1,$2) RETURNING id', [pid, `${tag}-C1`])).rows[0].id;
const invoice = (await owner.query('INSERT INTO invoices (contract_id, invoice_no) VALUES ($1,$2) RETURNING id', [contract, `${tag}-I1`])).rows[0].id;
for (let k = 0; k < 45; k++) {
  await owner.query('INSERT INTO payment_requests (invoice_id, request_no, amount, due_date, status) VALUES ($1,$2,$3,CURRENT_DATE + 30,\'PENDING\')', [invoice, `${tag}-R${k}`, (k + 1) * 1000000]);
}
for (const [no, amt] of [['P1', 100], ['P2', 200], ['P3', 300]]) {
  const pr = (await owner.query("INSERT INTO payment_requests (invoice_id, request_no, amount, due_date, status) VALUES ($1,$2,$3,CURRENT_DATE - 5,'APPROVED') RETURNING id", [invoice, `${tag}-${no}`, amt])).rows[0].id;
  await owner.query('INSERT INTO payments (project_id, payment_request_id, invoice_no, paid_amount, paid_at) VALUES ($1,$2,$3,$4,CURRENT_DATE)', [pid, pr, `${tag}-I1`, amt]);
}
const login = async (email) => (await (await fetch(`${BASE}/api/auth/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }),
})).json()).token;
const pm = await login('pm@hbg.com');
const admin = await login('admin@hbg.com');

await check('45 pending hiện đủ 45 qua các trang', async () => {
  let seen = 0;
  for (const offset of [0, 20, 40]) {
    const r = await fetch(`${BASE}/api/projects/${pid}/payment-requests?status=PENDING&limit=20&offset=${offset}`, { headers: { Authorization: `Bearer ${pm}` } });
    assert.equal(r.status, 200);
    assert.equal(Number(r.headers.get('x-total-count')), 45, 'total phải 45');
    seen += (await r.json()).length;
  }
  assert.equal(seen, 45, `cộng 3 trang phải 45, got ${seen}`);
});
await check('paid SQL amount/denominator đúng', async () => {
  const sql = (await owner.query('SELECT COALESCE(SUM(paid_amount),0)::float s, count(*)::int n FROM payments WHERE project_id = $1', [pid])).rows[0];
  assert.equal(sql.s, 600, `SQL sum phải 600, got ${sql.s}`);
  assert.equal(sql.n, 3, `denominator phải 3, got ${sql.n}`);
  const apiRows = await (await fetch(`${BASE}/api/projects/${pid}/payments?limit=100`, { headers: { Authorization: `Bearer ${pm}` } })).json();
  assert.equal(apiRows.reduce((n, p) => n + Number(p.paid_amount), 0), 600, 'API sum phải 600');
  assert.equal(apiRows.length, 3, 'API denominator phải 3');
});
await check('ERP cùng project, mock không chạm mạng', async () => {
  const prof = await (await fetch(`${BASE}/api/erp/profiles`, {
    method: 'POST', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: `${tag}-SFTP`, connector: 'sftp', sftp_host: 'invalid.local', sftp_user: 'u', secret_env: 'SFTP_T34_SECRET', remote_path: '/x' }),
  })).json();
  assert.ok(prof.id, `tạo profile: ${JSON.stringify(prof).slice(0, 160)}`);
  const push = await (await fetch(`${BASE}/api/jobs/erp-push`, {
    method: 'POST', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ profile_id: prof.id, project_id: pid }),
  })).json();
  assert.equal(push.mocked, true, `push phải mocked (không mạng): ${JSON.stringify(push).slice(0, 200)}`);
  const log = await (await fetch(`${BASE}/api/erp/push-log`, { headers: { Authorization: `Bearer ${admin}` } })).json();
  assert.ok(Array.isArray(log) && log.length > 0, 'thiếu push-log');
  const csv = await fetch(`${BASE}/api/export/ap-ledger.csv?project_id=${pid}`, { headers: { Authorization: `Bearer ${admin}` } });
  assert.equal(csv.status, 200, `csv cùng project: got ${csv.status}`);
});
} finally {
  await s.close();
}

await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't34-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});
console.log('UNVERIFIED — pixel payments VI/EN desktop/mobile (cần --ui)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
