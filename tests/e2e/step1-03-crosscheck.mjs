import '../tools/require-test-target.mjs';
// STEP1-03: TĐ TỔNG cross-check — rollup % vs ingested zone-detail aggregates.
// Needs the real BTE folder (BTE_DATA_DIR); skips cleanly when absent (CI).
// Run: BTE_DATA_DIR=/path/to/BTE-source DATABASE_URL=... node tests/e2e/step1-03-crosscheck.mjs
import { waitForServerOrDump } from './lib.mjs';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { cleanupProjectsOnExit } from './lib-cleanup.mjs';

// Tên file nguồn: dùng `bte-files.mjs` để dịch tên chuẩn ↔ tên gốc (xem file đó).
// Không còn `SKIP` khi thiếu dữ liệu: thiếu thì **ném lỗi kèm cả hai danh sách tên**,
// vì `SKIP` im lặng chính là lý do ba bài `step1` này chưa từng chạy với dữ liệu thật
// trong khi dữ liệu thật vẫn nằm ngay trong `reference_sheets/`.
const { btePath, bteRoot } = await import('./support/bte-files.mjs');
const BTE = bteRoot();
// T57: synthetic-first. Thiếu corpus thật thì dùng workbook tổng hợp trong thư
// mục tạm + seed SQL — KHÔNG SKIP. Nhánh corpus thật là optional, ghi NOT_RUN.
let REAL_CORPUS = true;
try {
  for (const [sub, name] of [['TIẾN ĐỘ SHOP', 'MEP-BTE-SHD-BOH.xlsx'], ['TIẾN ĐỘ THI CÔNG', 'MEP-BTE-CSP-BOH.xlsx'], ['TIẾN ĐỘ SHOP', 'HBG-BTE-MSHOP-01.xlsx'], ['TIẾN ĐỘ THI CÔNG', 'MEP-BTE-CSP-01.xlsx']]) btePath(sub, name);
} catch {
  REAL_CORPUS = false;
  console.log('NOT_RUN — real BTE corpus absent; synthetic crosscheck workbooks with independent expected cells');
}


// Dọn dự án thử nghiệm nếu bài dừng giữa chừng — xem `lib-cleanup.mjs`.
cleanupProjectsOnExit(['XCHECK-%'], { label: 'step1-03-crosscheck' });
let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); if (!cond) failures++; };
const DB = process.env.DATABASE_URL || 'postgresql://pmo_user:pmo_dev_pwd@127.0.0.1:5433/pmo';
const BASE = 'http://localhost:3216';
const srv = spawn('node', ['backend/src/index.js'], { env: { ...process.env, DATABASE_URL: DB, PORT: '3216' }, stdio: ['ignore', 'pipe', 'pipe'] });
await waitForServerOrDump(BASE, srv);
try {
  const login = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }) });
  const { token } = await login.json();
  const H = { Authorization: `Bearer ${token}` };
  const J = { ...H, 'Content-Type': 'application/json' };

  // project + zones via API
  const code = `XCHECK-${Date.now()}`;
  const proj = await fetch(BASE + '/api/projects', { method: 'POST', headers: J, body: JSON.stringify({ code }) }).then(r => r.json());
  const pid = proj.id;

  // helper: stage a real file then configure+commit through the wizard
  async function ingestFile(absPath, zoneCode, docType) {
    const buf = readFileSync(absPath);
    const fd = new FormData();
    fd.append('file', new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), absPath.split('/').pop());
    const up = await fetch(BASE + '/api/upload', { method: 'POST', headers: H, body: fd }).then(r => r.json());
    const cfg = await fetch(BASE + `/api/upload/${up.upload_id}/configure`, { method: 'POST', headers: J, body: JSON.stringify({ project_id: pid, new_zone: { code: zoneCode }, doc_type: docType }) }).then(r => r.json());
    const cmt = await fetch(BASE + `/api/upload/${up.upload_id}/commit`, { method: 'POST', headers: J }).then(r => r.json());
    return { up, cfg, cmt };
  }

  if (!REAL_CORPUS) {
    const pg = (await import('pg')).default;
    const pool = new pg.Pool({ connectionString: DB });
    const mkZone = async (code) => (await fetch(BASE + `/api/projects/${pid}/zones`, { method: 'POST', headers: J, body: JSON.stringify({ code }) }).then(r => r.json())).id;
    const zx = await mkZone('SYNX');
    await mkZone('SYNZ');
    await pool.query(`INSERT INTO shop_drawings (project_id, zone_id, drawing_code, name_vi, status, progress_pct, as_built_status) VALUES ($1,$2,'SYNX-001','Syn x 1','SUBMITTED',0.5,'PENDING'), ($1,$2,'SYNX-002','Syn x 2','SUBMITTED',0.5,'PENDING')`, [pid, zx]);
    await pool.query(`INSERT INTO construction_schedule_items (project_id, zone_id, source_sheet, level_roman, level_arabic, sublevel, ordinal, name_vi, plan_start_date, plan_end_date, progress_pct, status) VALUES ($1,$2,'SYN','I',1,0,1,'Syn x 1','2026-01-05','2026-02-05',0.5,'IN_PROGRESS'), ($1,$2,'SYN','I',1,0,2,'Syn x 2','2026-01-05','2026-02-05',0.5,'IN_PROGRESS')`, [pid, zx]);
    const { mkdtempSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { writeSyntheticRollupWorkbook } = await import('../tools/remediation-fixtures.mjs');
    const rollupPath = await writeSyntheticRollupWorkbook(mkdtempSync(join(tmpdir(), 't57-x-')), [{ code: 'SYNX', pct: 0.5 }, { code: 'SYNZ', pct: 0.75 }]);
    const { readFileSync: readSync } = await import('node:fs');
    async function stageOnly(absPath) {
      const fd = new FormData();
      fd.append('file', new Blob([readSync(absPath)]), absPath.split('/').pop());
      return fetch(BASE + '/api/upload', { method: 'POST', headers: H, body: fd }).then(r => r.json());
    }
    for (const kind of ['shop', 'schedule']) {
      const staged = await stageOnly(rollupPath);
      const x = await fetch(BASE + `/api/upload/${staged.upload_id}/crosscheck`, { method: 'POST', headers: J, body: JSON.stringify({ project_id: pid, kind }) }).then(r => r.json());
      ok(x.rollup_sheet && x.zones.length === 2, `${kind} rollup read (2 zones from ${x.rollup_sheet})`);
      const hit = x.zones.find(z => z.zone === 'SYNX');
      ok(hit && hit.db_rows > 0, `SYNX matched with db rows (rollup=${hit?.rollup_pct}, db=${hit?.db_pct}, delta=${hit?.delta})`);
      ok(hit && hit.ok === true, `SYNX delta trong tolerance (rollup 50 = db 50)`);
      ok(x.summary.zones_rollup_only === 1, `SYNZ rollup-only reported (${x.summary.zones_rollup_only})`);
    }
    await pool.end();
  } else {
  const shop = await ingestFile(btePath('TIẾN ĐỘ SHOP', 'MEP-BTE-SHD-BOH.xlsx'), 'BOH', 'shop_drawing');
  ok(shop.cmt.status === 'SUCCESS' || shop.cmt.status === 'PARTIAL', `BOH shop committed (${shop.cmt.status}, ok=${shop.cmt.ok})`);
  const sched = await ingestFile(btePath('TIẾN ĐỘ THI CÔNG', 'MEP-BTE-CSP-BOH.xlsx'), 'BOH', 'construction_schedule');
  ok(sched.cmt.status === 'SUCCESS' || sched.cmt.status === 'PARTIAL', `BOH schedule committed (${sched.cmt.status}, ok=${sched.cmt.ok})`);

  // stage the two rollups (no commit — cross-check reads them)
  async function stageOnly(absPath) {
    const fd = new FormData();
    fd.append('file', new Blob([readFileSync(absPath)]), absPath.split('/').pop());
    return fetch(BASE + '/api/upload', { method: 'POST', headers: H, body: fd }).then(r => r.json());
  }
  const mshop = await stageOnly(btePath('TIẾN ĐỘ SHOP', 'HBG-BTE-MSHOP-01.xlsx'));
  const csp = await stageOnly(btePath('TIẾN ĐỘ THI CÔNG', 'MEP-BTE-CSP-01.xlsx'));

  const xShop = await fetch(BASE + `/api/upload/${mshop.upload_id}/crosscheck`, { method: 'POST', headers: J, body: JSON.stringify({ project_id: pid, kind: 'shop' }) }).then(r => r.json());
  ok(xShop.rollup_sheet && xShop.zones.length > 5, `shop rollup read (${xShop.zones.length} zones from ${xShop.rollup_sheet})`);
  const bohShop = xShop.zones.find(z => z.zone === 'BOH');
  ok(bohShop && bohShop.db_rows > 0, `BOH matched with db rows (rollup=${bohShop?.rollup_pct}, db=${bohShop?.db_pct}, delta=${bohShop?.delta})`);
  ok(xShop.summary.zones_rollup_only > 0, `rollup-only zones reported (not yet ingested: ${xShop.summary.zones_rollup_only})`);

  const xSched = await fetch(BASE + `/api/upload/${csp.upload_id}/crosscheck`, { method: 'POST', headers: J, body: JSON.stringify({ project_id: pid, kind: 'schedule' }) }).then(r => r.json());
  ok(xSched.zones.length > 5, `schedule rollup read (${xSched.zones.length} zones)`);
  const bohSched = xSched.zones.find(z => z.zone === 'BOH');
  ok(bohSched && bohSched.db_rows > 0, `BOH schedule matched (rollup=${bohSched?.rollup_pct}, db=${bohSched?.db_pct}, delta=${bohSched?.delta})`);

  const bad = await fetch(BASE + '/api/upload/999999999/crosscheck', { method: 'POST', headers: J, body: JSON.stringify({ project_id: pid, kind: 'shop' }) });
  ok(bad.status === 404, `missing upload → 404 (got ${bad.status})`);
  }

  // Dọn: **không** dựng tay. Bản dọn tay ở đây liệt kê 5 bảng con nhưng bỏ sót
  // `work_items` (do `commit` của `construction_schedule` tạo ra) ⇒ `DELETE FROM projects`
  // hỏng FK `23503` và giết tiến trình **trước** khi in tổng kết. `cleanupProjectsOnExit`
  // (đăng ký ở đầu file) biết 34 bảng con và chạy ở `process.on('exit')` nên chịu được
  // cả đường thoát này lẫn SIGPIPE.
} finally {
  srv.kill('SIGTERM');
  await new Promise(r => setTimeout(r, 1000));
}
console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
