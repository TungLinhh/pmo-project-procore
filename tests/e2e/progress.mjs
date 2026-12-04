import assert from 'node:assert/strict';
import { scratch } from './support/scratch.mjs';
import { seedTestAccounts } from '../tools/fixture-data.mjs';
import { computeProgress } from '../../backend/src/lib/progress.js';

// Thi công v2: BOQ → hoạt động → khối lượng VERIFIED → tiến độ.
// DB scratch riêng; không đụng dữ liệu vận hành.
const s = await scratch({ prefix: 'progress', port: 3517 });
const base = `http://127.0.0.1:3517`;
const checks = [];
const check = (name, ok, detail = '') => {
  checks.push({ name, ok, detail });
  console.log(`  ${ok ? '✅' : '❌'} ${name}${detail ? `: ${detail}` : ''}`);
};

let token = null;
async function api(as, path, opts = {}) {
  const res = await fetch(`${base}${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(as ? { Authorization: `Bearer ${as}` } : {}),
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text.slice(0, 300); }
  return { status: res.status, data, headers: res.headers };
}
async function login(email) {
  const r = await api(null, '/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password: 'admin123' }) });
  assert.equal(r.status, 200, `login ${email}: ${JSON.stringify(r.data)}`);
  return r.data.token;
}

try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  await seedTestAccounts(s.db);
  const admin = await login('admin@hbg.com');

  // ── Pure function: ba trường hợp biên không cần DB ───────────────────────
  const noItems = computeProgress([]);
  check('pure: no BOQ → unavailable', noItems.progress_pct === null && noItems.unavailable_reason === 'NO_BOQ_ITEMS');
  const duration = computeProgress([{ id: 1, code: 'A', contract_qty: 100, unit_rate: null, duration_days: 10, verified_qty: 5 }]);
  check('pure: duration basis', duration.progress_pct === 5 && duration.weight_basis === 'DURATION', JSON.stringify(duration));
  const mixed = computeProgress([
    { id: 1, code: 'A', contract_qty: 10, unit_rate: 100, duration_days: null, verified_qty: 1 },
    { id: 2, code: 'B', contract_qty: 10, unit_rate: null, duration_days: 5, verified_qty: 1 },
  ]);
  check('pure: mixed weights → unavailable', mixed.progress_pct === null && mixed.unavailable_reason === 'MIXED_OR_MISSING_WEIGHTS', JSON.stringify(mixed));

  // ── Project + users ──────────────────────────────────────────────────────
  const projectRes = await api(admin, '/api/projects', {
    method: 'POST', body: JSON.stringify({ code: `PROG-${Date.now()}`, name_vi: 'Dự án kiểm thử tiến độ' }),
  });
  assert.equal(projectRes.status, 201, JSON.stringify(projectRes.data));
  const pid = projectRes.data.id;
  const users = (await s.db.query("SELECT id, email FROM users WHERE email IN ('pm@hbg.com','site@hbg.com')")).rows;
  const pm = users.find((u) => u.email === 'pm@hbg.com');
  const site = users.find((u) => u.email === 'site@hbg.com');
  for (const user of [pm, site]) {
    const m = await api(admin, `/api/projects/${pid}/members`, { method: 'POST', body: JSON.stringify({ user_id: user.id }) });
    assert.ok([200, 201].includes(m.status), `add member ${user.email}: ${m.status}`);
  }
  const siteToken = await login('site@hbg.com');
  const pmToken = await login('pm@hbg.com');

  // ── BOQ + activity ───────────────────────────────────────────────────────
  const boq = async (body) => api(admin, `/api/projects/${pid}/construction/boq-items`, { method: 'POST', body: JSON.stringify(body) });
  const b1 = await boq({ code: 'B-1', description_vi: 'Bê tông móng', unit: 'm3', contract_qty: 100, unit_rate: 50 });
  const b2 = await boq({ code: 'B-2', description_vi: 'Cốt thép', unit: 'kg', contract_qty: 200, unit_rate: 25 });
  const b3 = await boq({ code: 'B-3', description_vi: 'Hạng mục thiếu khối lượng', unit: 'm2' });
  check('create BOQ items', b1.status === 201 && b2.status === 201 && b3.status === 201, `${b1.status}/${b2.status}/${b3.status}`);
  const dup = await boq({ code: 'B-1', contract_qty: 1, unit_rate: 1 });
  check('duplicate BOQ code → 409', dup.status === 409, String(dup.status));

  const act1 = await api(admin, `/api/projects/${pid}/construction/activities`, {
    method: 'POST', body: JSON.stringify({ code: 'A-1', name_vi: 'Đổ bê tông', boq_item_id: b1.data.id, duration_days: 10 }),
  });
  const act2 = await api(admin, `/api/projects/${pid}/construction/activities`, {
    method: 'POST', body: JSON.stringify({ code: 'A-2', name_vi: 'Lắp dựng cốt thép', boq_item_id: b2.data.id, planned_start: '2026-12-01', planned_end: '2026-12-05' }),
  });
  check('create activities', act1.status === 201 && act2.status === 201, `${act1.status}/${act2.status}`);
  check('activity derives duration from dates', act2.data.duration_days === 5, `duration=${act2.data.duration_days}`);

  // ── Nhập — trình — duyệt ─────────────────────────────────────────────────
  const entry = (body) => api(siteToken, `/api/projects/${pid}/construction/progress-entries`, { method: 'POST', body: JSON.stringify(body) });
  const e1 = await entry({ boq_item_id: b1.data.id, activity_id: act1.data.id, entry_date: '2026-12-01', qty: 40 });
  check('site creates DRAFT entry', e1.status === 201 && e1.data.status === 'DRAFT', `${e1.status} ${e1.data.status}`);
  const earlyVerify = await api(pmToken, `/api/progress-entries/${e1.data.id}/verify`, { method: 'POST' });
  check('verify DRAFT → 422', earlyVerify.status === 422, String(earlyVerify.status));
  const submitted = await api(siteToken, `/api/progress-entries/${e1.data.id}/submit`, { method: 'POST' });
  check('site submits', submitted.status === 200 && submitted.data.status === 'SUBMITTED', `${submitted.status} ${submitted.data.status}`);
  const siteVerify = await api(siteToken, `/api/progress-entries/${e1.data.id}/verify`, { method: 'POST' });
  check('site cannot verify (matrix approve)', siteVerify.status === 403, String(siteVerify.status));
  const pmVerify = await api(pmToken, `/api/progress-entries/${e1.data.id}/verify`, { method: 'POST' });
  check('PM verifies site entry', pmVerify.status === 200 && pmVerify.data.status === 'VERIFIED', `${pmVerify.status} ${pmVerify.data.status}`);

  // PM tự nhập rồi tự duyệt: bị chặn (four-eyes), trừ admin/CEO.
  const own = await api(pmToken, `/api/projects/${pid}/construction/progress-entries`, {
    method: 'POST', body: JSON.stringify({ boq_item_id: b2.data.id, entry_date: '2026-12-01', qty: 250 }),
  });
  await api(pmToken, `/api/progress-entries/${own.data.id}/submit`, { method: 'POST' });
  const selfVerify = await api(pmToken, `/api/progress-entries/${own.data.id}/verify`, { method: 'POST' });
  check('PM cannot self-verify', selfVerify.status === 403 && selfVerify.data.code === 'SELF_VERIFICATION_FORBIDDEN', `${selfVerify.status} ${selfVerify.data.code}`);

  let summary = await api(admin, `/api/projects/${pid}/construction/progress-summary`);
  check('summary before second approval', summary.status === 200 && summary.data.progress_pct === 20, `pct=${summary.data.progress_pct} basis=${summary.data.weight_basis}`);
  check('summary lists missing contract qty', summary.data.missing.some((m) => m.code === 'B-3' && m.reason === 'CONTRACT_QTY'), JSON.stringify(summary.data.missing));

  const adminVerify = await api(admin, `/api/progress-entries/${own.data.id}/verify`, { method: 'POST' });
  check('admin verifies PM entry', adminVerify.status === 200, String(adminVerify.status));
  summary = await api(admin, `/api/projects/${pid}/construction/progress-summary`);
  check('overrun capped at 100%', summary.data.progress_pct === 70 && summary.data.overruns.some((o) => o.code === 'B-2' && o.earned_pct === 125), `pct=${summary.data.progress_pct} overruns=${JSON.stringify(summary.data.overruns)}`);

  // ── Từ chối → sửa → nộp lại → duyệt ─────────────────────────────────────
  const e3 = await entry({ boq_item_id: b1.data.id, entry_date: '2026-12-02', qty: 10 });
  await api(siteToken, `/api/progress-entries/${e3.data.id}/submit`, { method: 'POST' });
  const rejected = await api(pmToken, `/api/progress-entries/${e3.data.id}/reject`, { method: 'POST', body: JSON.stringify({ reason: 'Sai khối lượng' }) });
  check('PM rejects with reason', rejected.status === 200 && rejected.data.status === 'REJECTED' && rejected.data.rejection_reason === 'Sai khối lượng', `${rejected.status} ${rejected.data.status}`);
  const lockedEdit = await api(siteToken, `/api/progress-entries/${e1.data.id}`, { method: 'PATCH', body: JSON.stringify({ qty: 99 }) });
  check('verified entry is locked', lockedEdit.status === 409 && lockedEdit.data.code === 'ENTRY_LOCKED', `${lockedEdit.status} ${lockedEdit.data.code}`);
  const fixed = await api(siteToken, `/api/progress-entries/${e3.data.id}`, { method: 'PATCH', body: JSON.stringify({ qty: 20 }) });
  check('site edits rejected entry', fixed.status === 200 && Number(fixed.data.qty) === 20, `${fixed.status} qty=${fixed.data.qty}`);
  await api(siteToken, `/api/progress-entries/${e3.data.id}/submit`, { method: 'POST' });
  const verifiedAgain = await api(pmToken, `/api/progress-entries/${e3.data.id}/verify`, { method: 'POST' });
  check('resubmitted entry verifies', verifiedAgain.status === 200, String(verifiedAgain.status));
  summary = await api(admin, `/api/projects/${pid}/construction/progress-summary`);
  check('verified quantity raises progress', summary.data.progress_pct === 80, `pct=${summary.data.progress_pct}`);

  // ── VOID giữ lịch sử, không xoá dòng ─────────────────────────────────────
  const voided = await api(admin, `/api/progress-entries/${e3.data.id}/void`, { method: 'POST' });
  check('void verified entry', voided.status === 200 && voided.data.status === 'VOIDED', `${voided.status} ${voided.data.status}`);
  summary = await api(admin, `/api/projects/${pid}/construction/progress-summary`);
  check('voided quantity leaves progress', summary.data.progress_pct === 70, `pct=${summary.data.progress_pct}`);

  // ── Cách ly dự án ────────────────────────────────────────────────────────
  const other = await api(admin, '/api/projects', {
    method: 'POST', body: JSON.stringify({ code: `PROG-X-${Date.now()}`, name_vi: 'Dự án khác' }),
  });
  const foreign = await api(admin, `/api/projects/${other.data.id}/construction/boq-items`, {
    method: 'POST', body: JSON.stringify({ code: 'X-1', contract_qty: 1, unit_rate: 1 }),
  });
  const cross = await entry({ boq_item_id: foreign.data.id, entry_date: '2026-12-03', qty: 1 });
  check('cross-project BOQ is 404', cross.status === 404, String(cross.status));

  // ── Danh sách có tổng số + lọc ───────────────────────────────────────────
  const list = await api(siteToken, `/api/projects/${pid}/construction/progress-entries?status=VERIFIED`);
  check('entry list filters + total header', list.status === 200 && list.data.length === 2 && Number(list.headers.get('X-Total-Count')) === 2, `${list.status} rows=${list.data.length} total=${list.headers.get('X-Total-Count')}`);

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n=== Progress/BOQ: ${checks.length - failed.length}/${checks.length} PASS ===\n`);
  if (failed.length) {
    console.log('FAILED:', failed.map((f) => f.name));
    process.exit(1);
  }
} finally {
  await s.close();
}
