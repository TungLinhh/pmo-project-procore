import '../tools/require-test-target.mjs';
// QA/QC extension pillar: create, legal transitions, summary, cleanup.
import { spawn } from 'node:child_process';
import { cleanupProjectsOnExit } from './lib-cleanup.mjs';
import { freePort, waitForServerOrDump } from './lib.mjs';

let failures = 0;
const ok = (cond, detail) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${detail}`); if (!cond) failures++; };
const DB = process.env.DATABASE_URL || 'postgresql://pmo_user:pmo_dev_pwd@127.0.0.1:5433/pmo';
const PORT = await freePort();
const BASE = `http://127.0.0.1:${PORT}`;
const srv = spawn('node', ['backend/src/index.js'], { env: { ...process.env, DATABASE_URL: DB, PORT: String(PORT), NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'] });
await waitForServerOrDump(BASE, srv);


// Dọn dự án thử nghiệm nếu bài dừng giữa chừng — xem `lib-cleanup.mjs`.
cleanupProjectsOnExit(['QA%'], { label: 'qa-inspections' });
const ids = [];
async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  const r = await fetch(BASE + path, { ...opts, headers });
  const body = await r.json().catch(() => null);
  return { status: r.status, body };
}

try {
  const login = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }) });
  const token = login.body?.token;
  ok(!!token, 'admin login');
  const H = { Authorization: `Bearer ${token}` };
  const code = `QA-${Date.now()}`;
  const created = await api('/api/projects/1/qa-inspections', {
    method: 'POST', headers: H, body: JSON.stringify({ code, title_vi: 'Nghiệm thu tường tầng 1', inspector: 'QA E2E' }),
  });
  ok(created.status === 201 && created.body?.status === 'OPEN', `create OPEN (${created.status})`);
  ids.push(created.body?.id);

  const bad = await api(`/api/qa-inspections/${created.body.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ status: 'DRAFT' }) });
  ok(bad.status === 422, `illegal transition → 422 (${bad.status})`);
  const failed = await api(`/api/qa-inspections/${created.body.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ status: 'FAILED' }) });
  ok(failed.status === 200 && failed.body?.status === 'FAILED', 'OPEN → FAILED');
  const passed = await api(`/api/qa-inspections/${created.body.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ status: 'PASSED' }) });
  ok(passed.status === 200 && passed.body?.status === 'PASSED', 'FAILED → PASSED');
  const reopened = await api(`/api/qa-inspections/${created.body.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ status: 'OPEN' }) });
  ok(reopened.status === 200 && reopened.body?.status === 'OPEN', 'PASSED → OPEN');

  const summary = await api('/api/projects/1/control-summary', { headers: H });
  ok(summary.status === 200 && summary.body?.qa?.total >= 1, `control-summary includes QA (${summary.body?.qa?.total})`);

  // Biên vào: id/kiểu/ngày sai là lỗi người dùng (400/422), không phải 500.
  const badId = await api('/api/qa-inspections/abc', { method: 'PATCH', headers: H, body: JSON.stringify({ status: 'PASSED' }) });
  ok(badId.status === 400, `id không phải số → 400 (${badId.status})`);
  const badDate = await api('/api/projects/1/qa-inspections', {
    method: 'POST', headers: H,
    body: JSON.stringify({ code: `QA-BAD-${Date.now()}`, title_vi: 'Ngày sai', inspected_at: 'không-phải-ngày' }),
  });
  ok(badDate.status === 422, `inspected_at không hợp lệ → 422 (${badDate.status})`);
  const badDate2 = await api('/api/projects/1/qa-inspections', {
    method: 'POST', headers: H,
    body: JSON.stringify({ code: `QA-BAD2-${Date.now()}`, title_vi: 'Ngày không tồn tại', inspected_at: '2026-02-30' }),
  });
  ok(badDate2.status === 422, `inspected_at 2026-02-30 → 422 (${badDate2.status})`);
  const badZone = await api('/api/projects/1/qa-inspections', {
    method: 'POST', headers: H,
    body: JSON.stringify({ code: `QA-BADZ-${Date.now()}`, title_vi: 'Zone sai', zone_id: 'abc' }),
  });
  ok(badZone.status === 400, `zone_id sai kiểu → 400 (${badZone.status})`);

  const { getDb, closeDb } = await import('../../backend/src/db/index.js');
  const db = getDb();
  for (const id of ids.filter(Boolean)) {
    await db.prepare('DELETE FROM audit_log WHERE resource_type = ? AND resource_id = ?').runAsync('qa_inspection', id);
    // B1: nghiệm thu FAILED tự sinh NCR (FK không ON DELETE) — dọn con trước.
    await db.prepare('DELETE FROM ncr_actions WHERE ncr_id IN (SELECT id FROM ncrs WHERE inspection_id = ?)').runAsync(id);
    await db.prepare('DELETE FROM ncrs WHERE inspection_id = ?').runAsync(id);
    await db.prepare('DELETE FROM qa_inspections WHERE id = ?').runAsync(id);
  }
  await closeDb();
} catch (e) {
  failures++;
  console.log(`FAIL — ${e.message}`);
} finally {
  srv.kill('SIGTERM');
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
