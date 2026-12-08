import '../tools/require-test-target.mjs';
// BIM viewer boot e2e (Wave D5): lazy chunk split (three/web-ifc OUT of main),
// viewer route boots on the fixture model without page errors, graceful empty
// state (fixture has metadata, geometry optional), Small plan gated.
// Run: node tests/e2e/bim-viewer.mjs (needs BASE_URL scratch server + built dist;
// `with-test-db --ui` builds the dist into FRONTEND_DIST_DIR)
import { existsSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import pg from 'pg';
import { seedSecondTenant, seedTestProject } from '../tools/fixture-data.mjs';

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); if (!cond) failures++; };
const BASE = process.env.BASE_URL;

// Dist: harness `--ui` builds vào FRONTEND_DIST_DIR; chạy tay dùng frontend/dist.
const DIST = process.env.FRONTEND_DIST_DIR || fileURLToPath(new URL('../../frontend/dist', import.meta.url));
const assetsDir = join(DIST, 'assets');
if (!existsSync(assetsDir)) {
  console.error(`bim-viewer: thiếu ${assetsDir} — cần \`npm run build --workspace=frontend\` (hoặc chạy dưới \`with-test-db --ui\`)`);
  process.exit(2);
}

// Dọn mọi thứ seedSecondTenant tạo cho tenant PILOT (không đụng fixture HBG).
async function cleanupSecondTenant(pool) {
  const t = (await pool.query("SELECT id FROM tenants WHERE code = 'PILOT'")).rows[0];
  if (!t) return;
  const projects = (await pool.query('SELECT id FROM projects WHERE tenant_id = $1', [t.id])).rows.map((r) => r.id);
  if (projects.length) {
    await pool.query('DELETE FROM zones WHERE project_id = ANY($1::int[])', [projects]);
    await pool.query('DELETE FROM project_members WHERE project_id = ANY($1::int[])', [projects]);
  }
  await pool.query('DELETE FROM project_members WHERE user_id IN (SELECT id FROM users WHERE tenant_id = $1)', [t.id]);
  await pool.query('DELETE FROM audit_log WHERE tenant_id = $1', [t.id]);
  await pool.query('DELETE FROM users WHERE tenant_id = $1', [t.id]);
  await pool.query('DELETE FROM projects WHERE tenant_id = $1', [t.id]);
  await pool.query('DELETE FROM departments WHERE tenant_id = $1', [t.id]);
  await pool.query('DELETE FROM tenants WHERE id = $1', [t.id]);
}

// 1. Build manifest: 3D deps isolated in their own chunk.
{
  const assets = readdirSync(assetsDir);
  const viewer = assets.filter((f) => f.startsWith('BimViewer-') && f.endsWith('.js'));
  const main = assets.filter((f) => f.startsWith('index-') && f.endsWith('.js'));
  ok(viewer.length === 1, `viewer chunk exists (${viewer.join(',')})`);
  const mainSrc = main.length ? readFileSync(join(assetsDir, main[0]), 'utf8') : '';
  ok(main.length === 1 && !mainSrc.includes('StreamAllMeshes') && !mainSrc.includes('OrbitControls'), 'main bundle has no 3D code');
  const wasm = assets.filter((f) => f.endsWith('.wasm'));
  ok(wasm.length >= 1, `wasm emitted (${wasm.join(',')})`);
  const viewerSrc = viewer.length ? readFileSync(join(assetsDir, viewer[0]), 'utf8') : '';
  ok(viewerSrc.includes('StreamAllMeshes'), 'viewer chunk carries geometry path');
}

const { chromium } = await import('playwright');
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const browser = await chromium.launch();
let uploadedId = null;
try {
  // Tự dựng dữ liệu: dự án HBG có zone + tenant PILOT (plan small) + admin.
  const { projectId } = await seedTestProject(pool);
  const pilot = await seedSecondTenant(pool);
  const loginAs = async (page, email) => {
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    await page.fill('input[type=email]', email);
    await page.fill('input[type=password]', 'admin123');
    await page.click('button[type=submit]');
    await page.waitForTimeout(2500);
  };
  // 2. Enterprise: upload fixture via node fetch (deterministic), open viewer.
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await loginAs(page, 'admin@hbg.com');
  const token = await page.evaluate(() => localStorage.getItem('pmo_token'));
  const fd = new FormData();
  fd.append('file', new Blob([readFileSync(new URL('../fixtures/pilot-tower.ifc', import.meta.url))]), 'boot-test.ifc');
  const up = await fetch(BASE + `/api/projects/${projectId}/bim/models`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd,
  }).then(r => r.json());
  uploadedId = up.id;
  ok(up.id > 0, `fixture uploaded (got ${up.id})`);
  await page.goto(`${BASE}/hq/bim/${up.id}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(6000);
  const html = await page.content();
  ok(html.includes('bim-canvas'), 'viewer canvas mounted');
  ok(!html.includes('Lỗi:'), 'no viewer error banner');
  const m = html.match(/(\d+) meshes/);
  ok(m && Number(m[1]) >= 1, `real geometry rendered (${m ? m[0] : 'none'})`);
  ok(errs.length === 0, `zero page errors (got ${JSON.stringify(errs).slice(0, 200)})`);
  // 3. Small plan: viewer link hidden (nav flag) — direct URL still backend-gated.
  const page2 = await browser.newPage();
  await loginAs(page2, pilot.adminEmail);
  const r = await page2.evaluate(async () => {
    const t = localStorage.getItem('pmo_token');
    const headers = { Authorization: `Bearer ${t}` };
    const projects = await fetch('/api/projects', { headers }).then(response => response.json());
    const pilotProject = Array.isArray(projects) ? projects.find(project => project.code === 'PILOT-001') : null;
    if (!pilotProject) return { status: 0, error: `PILOT-001 is not visible to its tenant admin (${JSON.stringify(projects).slice(0, 120)})` };
    const response = await fetch(`/api/projects/${pilotProject.id}/bim-models`, { headers });
    return { status: response.status, projectId: pilotProject.id };
  });
  ok(r.status === 403, `small bim list for tenant project #${r.projectId ?? '?'} → 403 (got ${r.status}${r.error ? `, ${r.error}` : ''})`);
} finally {
  // Cleanup: BIM row + staged file + audit, rồi tenant PILOT.
  if (uploadedId != null) {
    const row = await pool.query('SELECT storage_key FROM file_uploads WHERE id = $1', [uploadedId]).then((r) => r.rows[0]).catch(() => null);
    await pool.query('DELETE FROM file_uploads WHERE id = $1', [uploadedId]).catch(() => {});
    if (row?.storage_key) {
      const { getFilePath } = await import('../../backend/src/lib/storage.js');
      try { unlinkSync(getFilePath(row.storage_key)); } catch {}
    }
    await pool.query("DELETE FROM audit_log WHERE resource_type = 'bim_model' AND resource_id = $1", [uploadedId]).catch(() => {});
  }
  await cleanupSecondTenant(pool).catch((e) => console.error(`cleanup PILOT lỗi: ${e.message}`));
  // Đếm toàn cục sau dọn, không tin "đã xoá" mà không đo.
  const pilotLeft = await pool.query("SELECT count(*)::int AS n FROM tenants WHERE code = 'PILOT'").then((r) => r.rows[0].n).catch(() => -1);
  if (pilotLeft !== 0) { console.log(`FAIL — tenant PILOT còn sót sau dọn (${pilotLeft})`); failures++; }
  const uploadsLeft = uploadedId != null
    ? await pool.query('SELECT count(*)::int AS n FROM file_uploads WHERE id = $1', [uploadedId]).then((r) => r.rows[0].n).catch(() => -1)
    : 0;
  if (uploadsLeft !== 0) { console.log(`FAIL — file_uploads còn sót sau dọn (${uploadsLeft})`); failures++; }
  await pool.end().catch(() => {});
  await browser.close();
}
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
