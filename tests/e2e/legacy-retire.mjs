import '../tools/require-test-target.mjs';
// Pha 9 — route/UI legacy đã nghỉ hưu.
//
// Khẳng định hai chiều:
//   1. Đường cũ trả **410 Gone** kèm `code: GONE` và `replacement`/`Location`
//      trỏ đúng API v2 — client cũ không tưởng dữ liệu biến mất.
//   2. Đường mới thật sự phục vụ (tạo + đọc được), nên 410 không phải lối cụt.
//   3. Không còn file UI legacy và route SPA cũ chuyển hướng, không render màn cũ.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { psqlQuery, apiBase } from '../tools/env.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const BASE = apiBase();
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, ok: !!cond });
  console.log(`  ${cond ? '✅' : '❌'} ${name}${detail ? `: ${detail}` : ''}`);
};

async function api(token, path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(opts.headers || {}) },
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text.slice(0, 300); }
  return { status: res.status, data, location: res.headers.get('location') };
}

const login = await api(null, '/api/auth/login', {
  method: 'POST',
  body: JSON.stringify({
    email: process.env.ADMIN_EMAIL || 'admin@hbg.com',
    password: process.env.ADMIN_PASSWORD || process.env.ADMIN_INITIAL_PASSWORD || 'admin123',
  }),
});
const T = login.data?.token;
if (!T) { console.error('login failed', login.status, login.data); process.exit(1); }
ok('login', login.status === 200 && !!T);

const pj = await api(T, '/api/projects', {
  method: 'POST',
  body: JSON.stringify({ code: `RETIRE-E2E-${Date.now()}`, name_vi: 'Dự án kiểm thử nghỉ hưu legacy' }),
});
const PID = pj.data?.id;
if (!PID) { console.error('project setup failed', pj.status, pj.data); process.exit(1); }
ok('setup throwaway project', pj.status === 201, `id=${PID}`);

process.on('exit', () => {
  try {
    psqlQuery(`DELETE FROM approval_steps WHERE instance_id IN (SELECT id FROM approval_instances WHERE resource_type = 'submittal' AND resource_id IN (SELECT id FROM submittals WHERE project_id = ${PID}))`);
    psqlQuery(`DELETE FROM approval_instances WHERE resource_type = 'submittal' AND resource_id IN (SELECT id FROM submittals WHERE project_id = ${PID})`);
    psqlQuery(`DELETE FROM submittal_reviews WHERE revision_id IN (SELECT id FROM submittal_revisions WHERE submittal_id IN (SELECT id FROM submittals WHERE project_id = ${PID}))`);
    psqlQuery(`DELETE FROM submittal_revisions WHERE submittal_id IN (SELECT id FROM submittals WHERE project_id = ${PID})`);
    psqlQuery(`DELETE FROM submittals WHERE project_id = ${PID}`);
    psqlQuery(`DELETE FROM material_request_lines WHERE material_request_id IN (SELECT id FROM material_requests WHERE project_id = ${PID})`);
    psqlQuery(`DELETE FROM material_requests WHERE project_id = ${PID}`);
    psqlQuery(`DELETE FROM audit_log WHERE context::text LIKE '%"project_id":${PID}%'`);
    psqlQuery(`DELETE FROM audit_log WHERE resource_type = 'projects' AND resource_id = ${PID}`);
    psqlQuery(`DELETE FROM project_members WHERE project_id = ${PID}`);
    psqlQuery(`DELETE FROM projects WHERE id = ${PID}`);
    console.log(`cleanup: project ${PID} removed`);
  } catch (e) {
    console.error('cleanup failed:', e.message);
  }
});

// ── 1. Route legacy trả 410 + đường thay thế ─────────────────────────────────
const gone = async (name, path, opts, expectedReplacement) => {
  const r = await api(T, path, opts);
  const replacement = r.data?.replacement;
  ok(
    name,
    r.status === 410 && r.data?.code === 'GONE' && replacement === expectedReplacement && r.location === expectedReplacement,
    `status=${r.status} code=${r.data?.code} replacement=${replacement} location=${r.location}`,
  );
};

await gone('GET project shop-drawings → 410',
  `/api/projects/${PID}/shop-drawings`, undefined, `/api/projects/${PID}/submittals`);
await gone('GET project materials → 410',
  `/api/projects/${PID}/materials`, undefined, `/api/projects/${PID}/material-requests`);
await gone('GET project material-submittals → 410',
  `/api/projects/${PID}/material-submittals`, undefined, `/api/projects/${PID}/submittals`);
await gone('GET material-submittals/overdue → 410',
  `/api/projects/${PID}/material-submittals/overdue`, undefined, `/api/projects/${PID}/submittals`);
await gone('GET material-submittals/pending-supervisor → 410',
  `/api/projects/${PID}/material-submittals/pending-supervisor`, undefined, `/api/projects/${PID}/submittals`);
await gone('GET material-breakdown → 410',
  `/api/projects/${PID}/material-breakdown`, undefined, `/api/projects/${PID}/procurement/summary`);
await gone('PATCH construction-schedule progress_pct → 410',
  `/api/projects/${PID}/construction-schedule/1`, { method: 'PATCH', body: JSON.stringify({ progress_pct: 0.5 }) },
  `/api/projects/${PID}/construction/progress-entries`);
await gone('POST /api/shop-drawings → 410',
  '/api/shop-drawings', { method: 'POST', body: JSON.stringify({ project_id: PID }) }, `/api/projects/${PID}/submittals`);
await gone('POST /api/material-submittals → 410',
  '/api/material-submittals', { method: 'POST', body: JSON.stringify({ project_id: PID }) }, `/api/projects/${PID}/submittals`);
await gone('POST /api/materials → 410',
  '/api/materials', { method: 'POST', body: JSON.stringify({ project_id: PID }) }, `/api/projects/${PID}/material-requests`);

// ── 2. Đường mới phục vụ thật ────────────────────────────────────────────────
const sub = await api(T, `/api/projects/${PID}/submittals`, {
  method: 'POST',
  body: JSON.stringify({ code: `SUB-RET-${Date.now()}`, type: 'SHOP_DRAWING', title_vi: 'Bản vẽ thay thế' }),
});
ok('POST submittals v2 → 201', sub.status === 201 && sub.data?.id, `id=${sub.data?.id}`);
const subList = await api(T, `/api/projects/${PID}/submittals?limit=10`);
ok('GET submittals v2 → 200', subList.status === 200 && Array.isArray(subList.data) && subList.data.length === 1, `rows=${subList.data?.length}`);

const mr = await api(T, `/api/projects/${PID}/procurement/material-requests`, {
  method: 'POST',
  body: JSON.stringify({
    code: `MR-RET-${Date.now()}`,
    lines: [{ material_code: 'THEP-D10', name_vi: 'Thép D10', unit: 'kg', qty: 10 }],
  }),
});
ok('POST material-requests v2 → 201', mr.status === 201 && mr.data?.id, `id=${mr.data?.id}`);
const mrList = await api(T, `/api/projects/${PID}/procurement/material-requests?limit=10`);
ok('GET material-requests v2 → 200', mrList.status === 200 && Array.isArray(mrList.data) && mrList.data.length === 1, `rows=${mrList.data?.length}`);

// ── 3. UI legacy đã xoá, SPA chuyển hướng ───────────────────────────────────
for (const rel of [
  'frontend/src/hq/ShopList.jsx',
  'frontend/src/hq/Materials.jsx',
  'frontend/src/field/DailyProgress.jsx',
  'frontend/src/components/SubmittalHistory.jsx',
]) {
  ok(`xoá ${rel}`, !existsSync(`${ROOT}/${rel}`));
}

const app = readFileSync(`${ROOT}/frontend/src/App.jsx`, 'utf8');
ok('SPA /hq/shop → /hq/submittals (giữ query)',
  /path="shop" element=\{<LegacyRedirect to="\/hq\/submittals" \/>\}/.test(app));
ok('SPA /hq/materials → /hq/procurement (giữ query)',
  /path="materials" element=\{<LegacyRedirect to="\/hq\/procurement" \/>\}/.test(app));
ok('SPA /field/daily-progress → /field/daily-report (giữ query)',
  /path="daily-progress" element=\{<LegacyRedirect to="\/field\/daily-report" \/>\}/.test(app));

const apiSrc = readFileSync(`${ROOT}/frontend/src/api/index.js`, 'utf8');
ok('client không còn shopApi/materials legacy',
  !/export const shopApi/.test(apiSrc) && !/export const materials\b/.test(apiSrc) && !/\/material-submittals/.test(apiSrc));

// ── 4. Dataset legacy đã thay bằng v2 ────────────────────────────────────────
const catalog = await api(T, `/api/data-catalog?project_id=${PID}`);
const ids = (catalog.data?.datasets || []).map((d) => d.id);
ok('data catalog có submittals + material-requests',
  ids.includes('submittals') && ids.includes('material-requests'));
ok('data catalog bỏ shop-drawings + materials legacy',
  !ids.includes('shop-drawings') && !ids.includes('materials'));

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} PASS`);
if (failed.length) {
  console.error('FAILED:', failed.map((r) => r.name).join(', '));
  process.exit(1);
}
