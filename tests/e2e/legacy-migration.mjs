import '../tools/require-test-target.mjs';
// Pha 9 — chuyển dữ liệu legacy sang v2, có kiểm đếm.
//
// Bài này dựng bốn nhóm dòng legacy tối thiểu (shop drawing, vật tư, hạng mục
// lịch, dòng khối lượng báo cáo ngày), rồi:
//   1. kiểm ánh xạ thuần (`scripts/lib/legacy-map.mjs`) — nhất là giá trị lạ
//      **không** bị đoán;
//   2. chạy `migrate-legacy-v2.mjs` dry-run và khẳng định tổng ba nhóm bằng
//      tổng số dòng đọc được, không dòng nào biến mất;
//   3. `--apply` thiếu `--backup` phải bị từ chối;
//   4. `--apply --backup` ghi đúng bản ghi v2; chạy lại chỉ báo `skipped`;
//   5. dọn sạch mọi dòng bài này tạo, kể cả khi thoát giữa đường.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { psqlQuery, apiBase } from '../tools/env.mjs';
import {
  mapBqlResponse, mapMaterialStatus, mapScheduleStatus, mapShopStatus,
} from '../../scripts/lib/legacy-map.mjs';

const BASE = apiBase();
const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const results = [];
const ok = (name, cond, detail = '') => {
  results.push({ name, ok: !!cond });
  console.log(`  ${cond ? '✅' : '❌'} ${name}${detail ? `: ${detail}` : ''}`);
};

// ── 1. Ánh xạ thuần ────────────────────────────────────────────────────────
ok('bql P/A → APPROVED', mapBqlResponse('P').value === 'APPROVED' && mapBqlResponse('A').value === 'APPROVED');
ok('bql C → APPROVED_WITH_COMMENTS', mapBqlResponse('C').value === 'APPROVED_WITH_COMMENTS');
ok('bql F/R → REJECTED', mapBqlResponse('F').value === 'REJECTED' && mapBqlResponse('R').value === 'REJECTED');
ok('bql lạ → unmapped kèm lý do', mapBqlResponse('X').value === null && /BQL_RESPONSE_X/.test(mapBqlResponse('X').reason));
ok('COMPLETED → DONE (không đoán sang trạng thái khác)', mapScheduleStatus('COMPLETED').value === 'DONE');
ok('trạng thái lịch lạ → unmapped', mapScheduleStatus('WHATEVER').value === null);
ok('trạng thái vật tư lạ → unmapped', mapMaterialStatus('WEIRD').value === null);
ok('trạng thái shop lạ → unmapped', mapShopStatus('WEIRD').value === null);

// ── Dựng dữ liệu legacy throwaway ──────────────────────────────────────────
const one = (sql) => psqlQuery(sql).trim();
const tenant = Number(one("SELECT tenant_id FROM users WHERE email = 'admin@hbg.com'"));
const adminId = Number(one("SELECT id FROM users WHERE email = 'admin@hbg.com'"));
if (!tenant || !adminId) { console.error('no admin user fixture'); process.exit(1); }

const projectCode = `LEGACY-MIG-${Date.now()}`;
psqlQuery(`INSERT INTO projects (tenant_id, code, name_vi) VALUES (${tenant}, '${projectCode}', 'Dự án chuyển dữ liệu')`);
const PID = Number(one(`SELECT id FROM projects WHERE code = '${projectCode}'`));
if (!Number.isInteger(PID) || PID <= 0) { console.error('project insert failed', PID); process.exit(1); }

const cleanup = () => {
  try {
    psqlQuery(`DELETE FROM approval_steps WHERE instance_id IN (SELECT id FROM approval_instances WHERE resource_type = 'submittal' AND resource_id IN (SELECT id FROM submittals WHERE project_id = ${PID}))`);
    psqlQuery(`DELETE FROM approval_instances WHERE resource_type = 'submittal' AND resource_id IN (SELECT id FROM submittals WHERE project_id = ${PID})`);
    psqlQuery(`DELETE FROM submittal_reviews WHERE revision_id IN (SELECT id FROM submittal_revisions WHERE submittal_id IN (SELECT id FROM submittals WHERE project_id = ${PID}))`);
    psqlQuery(`DELETE FROM submittal_revisions WHERE submittal_id IN (SELECT id FROM submittals WHERE project_id = ${PID})`);
    psqlQuery(`DELETE FROM submittals WHERE project_id = ${PID}`);
    psqlQuery(`DELETE FROM material_request_lines WHERE material_request_id IN (SELECT id FROM material_requests WHERE project_id = ${PID})`);
    psqlQuery(`DELETE FROM material_requests WHERE project_id = ${PID}`);
    psqlQuery(`DELETE FROM activities WHERE project_id = ${PID}`);
    psqlQuery(`UPDATE daily_work_items SET progress_entry_id = NULL WHERE daily_report_id IN (SELECT id FROM daily_reports WHERE project_id = ${PID})`);
    psqlQuery(`DELETE FROM progress_entries WHERE project_id = ${PID}`);
    psqlQuery(`DELETE FROM daily_work_items WHERE daily_report_id IN (SELECT id FROM daily_reports WHERE project_id = ${PID})`);
    psqlQuery(`DELETE FROM daily_reports WHERE project_id = ${PID}`);
    psqlQuery(`DELETE FROM boq_items WHERE project_id = ${PID}`);
    psqlQuery(`DELETE FROM shop_drawings WHERE project_id = ${PID}`);
    psqlQuery(`DELETE FROM materials WHERE project_id = ${PID}`);
    psqlQuery(`DELETE FROM construction_schedule_items WHERE project_id = ${PID}`);
    psqlQuery(`DELETE FROM zones WHERE project_id = ${PID}`);
    psqlQuery(`DELETE FROM project_members WHERE project_id = ${PID}`);
    psqlQuery(`DELETE FROM audit_log WHERE resource_type = 'projects' AND resource_id = ${PID}`);
    psqlQuery(`DELETE FROM projects WHERE id = ${PID}`);
    console.log(`cleanup: project ${PID} removed`);
  } catch (e) {
    console.error('cleanup failed:', e.message);
  }
};
process.on('exit', cleanup);

// Bảng legacy bắt buộc zone_id.
psqlQuery(`INSERT INTO zones (project_id, code, name_vi) VALUES (${PID}, 'LEG-Z', 'Khu vực chuyển dữ liệu')`);
const ZID = Number(one(`SELECT id FROM zones WHERE project_id = ${PID} AND code = 'LEG-Z'`));

// shop: 1 DRAFT, 1 APPROVED có 2 cấp (P + C) và 1 dòng mã phản hồi lạ.
psqlQuery(`INSERT INTO shop_drawings (project_id, zone_id, drawing_code, name_vi, status) VALUES
  (${PID}, ${ZID}, 'SD-DRAFT', 'Bản vẽ nháp', 'DRAFT'),
  (${PID}, ${ZID}, 'SD-APPROVED', 'Bản vẽ đã duyệt', 'APPROVED'),
  (${PID}, ${ZID}, 'SD-WEIRD', 'Bản vẽ mã lạ', 'APPROVED')`);
psqlQuery(`UPDATE shop_drawings SET bql_l1_response = 'P', bql_l1_date = '2024-01-10', bql_l1_comment = 'Đồng ý',
  bql_l2_response = 'C', bql_l2_date = '2024-01-12' WHERE project_id = ${PID} AND drawing_code = 'SD-APPROVED'`);
psqlQuery(`UPDATE shop_drawings SET bql_l1_response = 'Z' WHERE project_id = ${PID} AND drawing_code = 'SD-WEIRD'`);

// materials: 1 REQUESTED, 1 ACCEPTED (không PO).
psqlQuery(`INSERT INTO materials (project_id, zone_id, material_code, name_vi, procurement_status) VALUES
  (${PID}, ${ZID}, 'MAT-A', 'Vật tư A', 'REQUESTED'),
  (${PID}, ${ZID}, 'MAT-B', 'Vật tư B', 'ACCEPTED')`);

// schedule: 1 PENDING, 1 COMPLETED.
psqlQuery(`INSERT INTO construction_schedule_items (project_id, zone_id, name_vi, status, plan_start_date, plan_end_date) VALUES
  (${PID}, ${ZID}, 'Hạng mục chờ', 'PENDING', '2024-02-01', '2024-02-10'),
  (${PID}, ${ZID}, 'Hạng mục xong', 'COMPLETED', '2024-02-11', '2024-02-20')`);

// báo cáo ngày: 1 dòng có khối lượng + BOQ, 1 dòng thiếu khối lượng.
psqlQuery(`INSERT INTO boq_items (tenant_id, project_id, code, description_vi, unit, created_by)
   VALUES (${tenant}, ${PID}, 'BOQ-LEG-1', 'Công tác bê tông', 'm3', ${adminId})`);
const BOQ = Number(one(`SELECT id FROM boq_items WHERE project_id = ${PID} AND code = 'BOQ-LEG-1'`));
psqlQuery(`INSERT INTO daily_reports (project_id, report_date, status) VALUES (${PID}, '2024-03-01', 'APPROVED')`);
const DR = Number(one(`SELECT id FROM daily_reports WHERE project_id = ${PID} AND report_date = '2024-03-01'`));
if (!Number.isInteger(BOQ) || !Number.isInteger(DR)) { console.error('fixture insert failed', BOQ, DR); process.exit(1); }
psqlQuery(`INSERT INTO daily_work_items (daily_report_id, name_vi, quantity, boq_item_id) VALUES
  (${DR}, 'Đổ bê tông', 12.5, ${BOQ}),
  (${DR}, 'Dòng không khối lượng', NULL, ${BOQ})`);

// ── 2. Dry-run ─────────────────────────────────────────────────────────────
const runScript = (extra) => spawnSync(process.execPath, [join(ROOT, 'scripts/migrate-legacy-v2.mjs'), `--project=${PID}`, ...extra], {
  cwd: ROOT, env: process.env, encoding: 'utf8', timeout: 120000,
});
const dry = runScript([]);
ok('dry-run thoát 0', dry.status === 0, (dry.stderr || '').slice(-200));
const out = `${dry.stdout}\n${dry.stderr}`;
ok('báo cáo có đủ 4 nhóm nguồn',
  /submittals\s+total=3/.test(out)
  && /material_requests\s+total=2/.test(out)
  && /activities\s+total=2/.test(out)
  && /progress_entries\s+total=2/.test(out),
  out.split('\n').filter((l) => /total=/.test(l)).join(' | ').slice(0, 400));
ok('giá trị lạ rơi vào unmapped có lý do',
  /BQL_RESPONSE_Z=1/.test(out), out.split('\n').find((l) => /BQL_RESPONSE/.test(l)) || '');
ok('dòng báo cáo ngày thiếu khối lượng → NO_QUANTITY',
  /NO_QUANTITY=1/.test(out));
ok('dry-run không ghi gì', Number(one(`SELECT COUNT(*) FROM submittals WHERE project_id = ${PID}`)) === 0);

// ── 3. --apply bắt buộc backup ─────────────────────────────────────────────
const noBackup = runScript(['--apply']);
ok('--apply thiếu --backup bị từ chối', noBackup.status !== 0 && /--backup/.test(`${noBackup.stderr}${noBackup.stdout}`));

const dir = mkdtempSync(join(tmpdir(), 'pmo-mig-'));
const backup = join(dir, 'fake.dump');
writeFileSync(backup, 'backup placeholder for migration contract test\n');

// ── 4. Apply + idempotent ──────────────────────────────────────────────────
const applied = runScript(['--apply', `--backup=${backup}`]);
ok('apply với backup thoát 0', applied.status === 0, (applied.stderr || '').slice(-300));
ok('đã tạo 3 submittal v2', Number(one(`SELECT COUNT(*) FROM submittals WHERE project_id = ${PID}`)) === 3);
ok('submittal APPROVED giữ 2 cấp review',
  Number(one(`SELECT COUNT(*) FROM submittal_reviews v JOIN submittal_revisions r ON r.id = v.revision_id JOIN submittals s ON s.id = r.submittal_id WHERE s.project_id = ${PID} AND s.code = 'SD-APPROVED'`)) === 2);
ok('đã tạo 2 material request', Number(one(`SELECT COUNT(*) FROM material_requests WHERE project_id = ${PID}`)) === 2);
ok('đã tạo 2 hoạt động (COMPLETED → DONE)',
  Number(one(`SELECT COUNT(*) FROM activities WHERE project_id = ${PID}`)) === 2
  && Number(one(`SELECT COUNT(*) FROM activities WHERE project_id = ${PID} AND status = 'DONE'`)) === 1);
ok('chỉ dòng có khối lượng sinh progress entry',
  Number(one(`SELECT COUNT(*) FROM progress_entries WHERE project_id = ${PID}`)) === 1);
ok('dòng nguồn được gắn progress_entry_id',
  Number(one(`SELECT COUNT(*) FROM daily_work_items WHERE daily_report_id = ${DR} AND progress_entry_id IS NOT NULL`)) === 1);

const again = runScript(['--apply', `--backup=${backup}`]);
const againOut = `${again.stdout}\n${again.stderr}`;
ok('chạy lại không nhân đôi dữ liệu',
  again.status === 0
  && Number(one(`SELECT COUNT(*) FROM submittals WHERE project_id = ${PID}`)) === 3
  && Number(one(`SELECT COUNT(*) FROM material_requests WHERE project_id = ${PID}`)) === 2
  && Number(one(`SELECT COUNT(*) FROM activities WHERE project_id = ${PID}`)) === 2
  && Number(one(`SELECT COUNT(*) FROM progress_entries WHERE project_id = ${PID}`)) === 1,
  againOut.split('\n').filter((l) => /total=/.test(l)).join(' | ').slice(0, 300));
ok('chạy lại báo skipped, không migrated',
  /submittals\s+total=3\s+migrated=0\s+skipped=3/.test(againOut),
  againOut.split('\n').find((l) => /^submittals/.test(l)) || '');

const failed = results.filter((r) => !r.ok);
console.log(`\n=== Results: ${results.length - failed.length}/${results.length} PASS ===`);
if (failed.length) {
  console.error('FAILED:', failed.map((r) => r.name).join(', '));
  process.exit(1);
}
