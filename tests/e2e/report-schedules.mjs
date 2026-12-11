import '../tools/require-test-target.mjs';
// Lịch snapshot điều hành (Batch E): CRUD theo dự án + job tới hạn chụp
// snapshot và thông báo người đặt lịch; chạy lại cùng ngày không gửi đôi.
import { api, loginAs, ok, summary, psql } from './lib.mjs';
import { cleanupRowsOnExit } from './lib-cleanup.mjs';
import { getDb, closeDb } from '../../backend/src/db/index.js';
import { runReportSchedules } from '../../backend/src/routes/jobs.js';

const stamp = Date.now();
const CODE = `RPTS-${stamp}`;
cleanupRowsOnExit([
  ['notifications', `project_id IN (SELECT id FROM projects WHERE code = '${CODE}')`],
  ['report_schedules', `project_id IN (SELECT id FROM projects WHERE code = '${CODE}')`],
  ['projects', `code = '${CODE}'`],
]);

const T = await loginAs('admin@hbg.com');
ok(!!T, 'admin login');
const proj = await api('/api/projects', { method: 'POST', headers: { Authorization: `Bearer ${T}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: CODE, name_vi: 'Report schedule test' }) });
const PID = proj.data?.id;
ok(!!PID, `tạo dự án thử (id=${PID})`);

const vnNow = () => {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Ho_Chi_Minh', weekday: 'short', hour: '2-digit', hour12: false }).formatToParts(new Date());
  const DAYMAP = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  return { weekday: DAYMAP[parts.find((p) => p.type === 'weekday').value], hour: Number(parts.find((p) => p.type === 'hour').value) % 24 };
};
const { weekday, hour } = vnNow();

const bad = await api(`/api/projects/${PID}/report-schedules`, { method: 'POST', headers: { Authorization: `Bearer ${T}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ weekday: 9, hour: 8 }) });
ok(bad.status === 422, `weekday ngoài 1..7 -> 422 (got ${bad.status})`);

const created = await api(`/api/projects/${PID}/report-schedules`, { method: 'POST', headers: { Authorization: `Bearer ${T}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ weekday, hour }) });
ok(created.status === 201 && created.data?.weekday === weekday && created.data?.hour === hour, `đặt lịch snapshot (HTTP ${created.status})`);

const got = await api(`/api/projects/${PID}/report-schedules`, { headers: { Authorization: `Bearer ${T}` } });
ok(got.status === 200 && got.data?.id, 'GET lịch vừa đặt');

const first = await runReportSchedules();
ok(first.sent >= 1, `job tới hạn chụp snapshot (sent=${first.sent} due=${first.due} failures=${first.failures.join('; ')})`);
const snapCount = Number(psql(`SELECT count(*) FROM project_history_snapshots WHERE project_id = ${PID}`));
ok(snapCount >= 1, `snapshot đã ghi (${snapCount})`);
const notifCount = Number(psql(`SELECT count(*) FROM notifications WHERE project_id = ${PID} AND resource_type = 'report_schedule'`));
ok(notifCount >= 1, `thông báo tới người đặt lịch (${notifCount})`);

const second = await runReportSchedules();
const snapCount2 = Number(psql(`SELECT count(*) FROM project_history_snapshots WHERE project_id = ${PID} AND reason LIKE 'REPORT_SCHEDULE:%'`));
ok(second.sent === 0 && snapCount2 === snapCount, `chạy lại cùng ngày không gửi đôi (sent=${second.sent} snapshots=${snapCount2})`);

const del = await api(`/api/projects/${PID}/report-schedules`, { method: 'DELETE', headers: { Authorization: `Bearer ${T}` } });
ok(del.status === 200, `tắt lịch (HTTP ${del.status})`);
const gone = await api(`/api/projects/${PID}/report-schedules`, { headers: { Authorization: `Bearer ${T}` } });
ok(gone.status === 200 && gone.data === null, 'GET sau khi tắt -> null');

await closeDb();
summary();
