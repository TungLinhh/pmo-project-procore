import '../tools/require-test-target.mjs';
// P0-07: submittal v2 transition contract (to_status) + no double-JSON-stringify.
// B16: bài gốc gọi `/api/shop-drawings` (đã nghỉ hưu, 410). Bất biến giữ nguyên:
// bản vẽ shop thuộc dự án + zone, trình duyệt được, duyệt được, thân request là
// JSON đúng một lần, và frontend gửi đúng khoá `to_status`.
// Run: DATABASE_URL=postgresql://pmo_user:pmo_dev_pwd@127.0.0.1:5433/pmo node tests/e2e/p0-07-shop-contract.mjs
import { legacyFixture } from './support/legacy-fixture.mjs';
import { readFileSync } from 'node:fs';

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); if (!cond) failures++; };
const { s, projectId, zoneId } = await legacyFixture({ port: 3676 });
const BASE = s.base;


// Dọn dự án thử nghiệm nếu bài dừng giữa chừng — xem `lib-cleanup.mjs`.
try {
  const login = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }) });
  const { token } = await login.json();
  const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
  const post = (p, b) => fetch(BASE + p, { method: 'POST', headers: H, body: JSON.stringify(b) }).then(async r => ({ s: r.status, j: await r.json() }));
  const get = (p) => fetch(BASE + p, { headers: H }).then(async r => ({ s: r.status, j: await r.json() }));

  // zones for project 1
  const zones = await fetch(BASE + `/api/projects/${projectId}/zones`, { headers: H }).then(r => r.json());
  ok(zones.some(zone => zone.id === zoneId), 'zone belongs to the owned project');
  ok(zoneId, `zone available (id=${zoneId})`);

  // ── Tạo → trình → duyệt trên submittals v2 ────────────────────────────────
  const code = `P0-07-${Date.now()}`;
  const created = await post(`/api/projects/${projectId}/submittals`, { code, type: 'SHOP_DRAWING', zone_id: zoneId });
  ok(created.s === 201 && created.j.status === 'DRAFT' && created.j.current_revision_no === 0, `create → DRAFT/rev0 (got ${created.s}/${created.j.status}/${created.j.current_revision_no})`);
  const id = created.j.id;

  // B16: v2 chỉ nhận `to_status`. Hợp đồng legacy {new_status, reason} không còn
  // nghĩa ⇒ kiểm nó bị TỪ CHỐI thay vì xoá trắng khẳng định.
  const legacy = await post(`/api/submittals/${id}/transition`, { new_status: 'SUBMITTED', reason: 'old client' });
  ok(legacy.s === 422 && legacy.j.code === 'INVALID_TRANSITION', `legacy {new_status,reason} rejected (got ${legacy.s}/${legacy.j.code})`);

  // Trình duyệt phải có revision ≥ 1 (submittals.js:209-211).
  const noRev = await post(`/api/submittals/${id}/transition`, { to_status: 'SUBMITTED' });
  ok(noRev.s === 422 && noRev.j.code === 'REVISION_REQUIRED', `submit without revision → 422 REVISION_REQUIRED (got ${noRev.s}/${noRev.j.code})`);

  // B16: bước "transition → SUBMITTED" tách rời không còn tồn tại: tạo revision
  // đặt status = SUBMITTED trong cùng transaction (submittals.js:288-294).
  const rev = await post(`/api/submittals/${id}/revisions`, {});
  ok(rev.s === 201 && rev.j.revision_no === 1, `revision 1 created (got ${rev.s}/rev ${rev.j.revision_no})`);
  const submitted = await get(`/api/submittals/${id}`);
  ok(submitted.j.status === 'SUBMITTED' && submitted.j.current_revision_no === 1, `revision → SUBMITTED (got ${submitted.j.status}/rev ${submitted.j.current_revision_no})`);

  // Gói A: quyết định duyệt chỉ đi qua engine. `transition` không còn là đường
  // đặt APPROVED — phải trả 422 APPROVAL_REQUIRED. Đường duyệt đủ cấp được phủ
  // ở tests/e2e/submittals.mjs và approval-engine.mjs; ở đây kiểm hợp đồng API.
  const app = await post(`/api/submittals/${id}/transition`, { to_status: 'APPROVED' });
  ok(app.s === 422 && app.j.code === 'APPROVAL_REQUIRED', `transition to APPROVED blocked → 422 APPROVAL_REQUIRED (got ${app.s}/${app.j.code})`);
  const afterBlocked = await get(`/api/submittals/${id}`);
  ok(afterBlocked.j.status === 'SUBMITTED', `blocked transition left status unchanged (got ${afterBlocked.j.status})`);

  // daily.create fields survive (no double-stringify): weather_am must round-trip.
  // Use a throwaway project so the (project_id, report_date) unique key never collides on reruns.
  const tmpProj = await post('/api/projects', { code: `P0-07-D-${Date.now()}` });
  ok(tmpProj.s === 201, `throwaway project created (got ${tmpProj.s})`);
  const dr = await post(`/api/projects/${tmpProj.j.id}/daily-reports`, { report_date: '2026-09-06', weather_am: 'Nang nhe', weather_pm: 'Mua' });
  ok(dr.s === 200 && dr.j.weather_am === 'Nang nhe', `daily weather_am round-trips (got ${dr.j.weather_am})`);
  const mp = await post(`/api/daily-reports/${dr.j.id}/manpower`, { role_code: 'P0-07', headcount: 5 });
  // 201 Created, không phải 200: POST tạo dòng mới thì 201 là đúng (REST), và
  // server đã trả 201 từ lâu. Bài kiểm kỳ vọng 200 nên FAIL một cách vô nghĩa —
  // nó làm che mất việc còn lỗi thật trong file này.
  ok(mp.s === 201 && mp.j.headcount === 5, `manpower headcount round-trips (HTTP ${mp.s}, got ${mp.j?.headcount})`);

  // frontend source no longer pre-stringifies (static guard)
  const api = readFileSync('frontend/src/api/index.js', 'utf8');
  // B16: `shopApi` đã nghỉ hưu; hàm hiện tại là `submittals.transition`.
  ok(api.includes('to_status: toStatus') && api.includes('/submittals/${id}/transition'), 'submittals.transition sends to_status');
  ok(!api.includes('JSON.stringify(data)') && !api.includes('JSON.stringify({ reason })'), 'no pre-stringified bodies');

} finally {
  await s.close();
}
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
