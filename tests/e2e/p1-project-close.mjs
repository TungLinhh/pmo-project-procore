import '../tools/require-test-target.mjs';
// P1-3: project close/revoke-close round-trip works (columns exist, guard passes for CEO).
// Run: DATABASE_URL=postgresql://pmo_user:pmo_dev_pwd@127.0.0.1:5433/pmo node tests/e2e/p1-project-close.mjs
import { freePort, waitForServerOrDump } from './lib.mjs';
import { spawn } from 'node:child_process';
import { cleanupProjectsOnExit } from './lib-cleanup.mjs';

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); if (!cond) failures++; };
const DB = process.env.DATABASE_URL || 'postgresql://pmo_user:pmo_dev_pwd@127.0.0.1:5433/pmo';
const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}`;
const srv = spawn('node', ['backend/src/index.js'], { env: { ...process.env, DATABASE_URL: DB, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
await waitForServerOrDump(BASE, srv);


// Dọn dự án thử nghiệm nếu bài dừng giữa chừng — xem `lib-cleanup.mjs`.
cleanupProjectsOnExit(['P1-CLOSE-%'], { label: 'p1-project-close' });
try {
  const loginAs = async (email) => fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'admin123' }) }).then(r => r.json()).then(j => j.token);
  const ceoT = await loginAs('ceo@hbg.com');
  const siteT = await loginAs('site@hbg.com');
  const H = (t) => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${t}` });
  const post = (t, p, b) => fetch(BASE + p, { method: 'POST', headers: H(t), body: JSON.stringify(b) }).then(async r => ({ s: r.status, j: await r.json() }));

  const adminT = await loginAs('admin@hbg.com');
  const proj = await post(adminT, '/api/projects', { code: `P1-CLOSE-${Date.now()}` });

  const denied = await post(siteT, `/api/projects/${proj.j.id}/close`, { reason: 'x' });
  ok(denied.s === 404, `site (non-member) gets 404, no leak (got ${denied.s})`);
  // member but wrong role → informative 403 (existence already known to members)
  const memberDenied = await post(siteT, '/api/projects/1/close', { reason: 'x' });
  ok(memberDenied.s === 403, `site member denied close with 403 (got ${memberDenied.s})`);

  const closed = await post(ceoT, `/api/projects/${proj.j.id}/close`, { reason: 'test close' });
  ok(closed.s === 200 && closed.j.status === 'CLOSED', `close works (got ${closed.s}/${closed.j.status})`);

  const double = await post(ceoT, `/api/projects/${proj.j.id}/close`, { reason: 'again' });
  ok(double.s === 409, `double close → 409 (got ${double.s})`);

  const revoked = await post(ceoT, `/api/projects/${proj.j.id}/revoke-close`, {});
  ok(revoked.s === 200 && revoked.j.status !== 'CLOSED', `revoke-close works (got ${revoked.s}/${revoked.j.status})`);

  // ── Chốt nghĩa vụ treo khi đóng (pause-resume): còn PR quá hạn -> 409,
  // force không lý do -> 422, force có lý do -> đóng, mở lại nguyên trạng.
  const contract = await post(adminT, `/api/projects/${proj.j.id}/contracts`, { contract_no: `HD-P1C-${Date.now()}`, signed_date: '2026-06-01', total_value: 100000000 });
  const invoice = await post(adminT, `/api/contracts/${contract.j.id}/invoices`, { invoice_no: `INV-P1C-${Date.now()}`, invoice_date: '2026-06-02', amount: 10000000 });
  const pr = await post(adminT, `/api/invoices/${invoice.j.id}/payment-requests`, { request_no: `PR-P1C-${Date.now()}`, request_date: '2026-06-03', amount: 1000000, due_date: '2026-06-10' });
  ok(pr.s === 200, `tạo PR quá hạn cho ca đóng dự án (status=${pr.s})`);
  const blocked = await post(ceoT, `/api/projects/${proj.j.id}/close`, { reason: 'đóng thử' });
  ok(blocked.s === 409 && blocked.j.code === 'OPEN_OBLIGATIONS',
    `đóng khi còn PR quá hạn -> 409 OPEN_OBLIGATIONS (got ${blocked.s}/${blocked.j.code})`);
  const forceNoReason = await post(ceoT, `/api/projects/${proj.j.id}/close`, { force: true });
  ok(forceNoReason.s === 422, `force không lý do -> 422 (got ${forceNoReason.s})`);
  const forced = await post(ceoT, `/api/projects/${proj.j.id}/close`, { force: true, reason: 'tạm dừng thi công chờ mặt bằng' });
  ok(forced.s === 200 && forced.j.status === 'CLOSED', `force có lý do -> đóng (got ${forced.s}/${forced.j.status})`);
  const reopened2 = await post(ceoT, `/api/projects/${proj.j.id}/revoke-close`, {});
  ok(reopened2.s === 200 && reopened2.j.status === 'ACTIVE', `mở lại sau force-close (got ${reopened2.s}/${reopened2.j.status})`);

  const { getDb } = await import('../../backend/src/db/index.js');
  const db = getDb();
  await db.prepare('DELETE FROM payment_requests WHERE invoice_id IN (SELECT i.id FROM invoices i JOIN contracts c ON c.id = i.contract_id WHERE c.project_id = ?)').runAsync(proj.j.id);
  await db.prepare('DELETE FROM invoices WHERE contract_id IN (SELECT id FROM contracts WHERE project_id = ?)').runAsync(proj.j.id);
  await db.prepare('DELETE FROM contracts WHERE project_id = ?').runAsync(proj.j.id);
  await db.prepare('DELETE FROM projects WHERE id = ?').runAsync(proj.j.id);
} finally {
  srv.kill('SIGTERM');
  await new Promise(r => setTimeout(r, 1000));
}
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
