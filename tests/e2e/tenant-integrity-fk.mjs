import '../tools/require-test-target.mjs';
// T58: FK ghép `(id, tenant_id)` cho vòng workers ↔ teams.
//
// Hai FK đơn cột (`workers.team_id → teams(id)`, `teams.lead_worker_id → workers(id)`)
// không biết tenant, nên SQL/import/seed có thể nối chéo tenant dù route đã trả 404.
// Bài này dựng hai tenant thật trên scratch DB và chứng minh ở tầng DB:
//   a. gán `workers.team_id` cho team của tenant khác bị từ chối (23503/23514)
//   b. gán `teams.lead_worker_id` cho worker của tenant khác bị từ chối
//   c. gán trong cùng tenant vẫn commit được
//   d. team và worker tham chiếu vòng nhau trong MỘT transaction vẫn commit được
//      (chứng minh DEFERRABLE INITIALLY DEFERRED) + phép thử âm tính: cùng chuỗi
//      với `SET CONSTRAINTS ... IMMEDIATE` bị chặn ngay.
//
// Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T58 -- node tests/e2e/tenant-integrity-fk.mjs
import { scratch } from './support/scratch.mjs';
import { cleanupOnExit } from './lib-cleanup.mjs';
import { adminPsql } from '../tools/env.mjs';

const PORT = 3539;
const TAG = `T58-${Date.now()}`;
const LIKE = `${TAG}%`;

const s = await scratch({ port: PORT, prefix: 'tenant_integrity_fk' });

let pass = 0, fail = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`);
  if (cond) pass++; else fail++;
};

// Dọn an toàn khi bài chết giữa chừng: exit handler của lib-cleanup đăng ký TRƯỚC
// listener drop DB, mà exit chạy theo thứ tự đăng ký. Vì vậy đường chạy bình thường
// chỉ đóng pool trong `finally`, còn database được drop ở exit (sau khi đã dọn dòng).
// Nếu gọi `s.close()` thì nó drop DB trước, và cleanup exit sẽ kêu "database does
// not exist" — tiếng ồn giả, không phải lỗi thật.
cleanupOnExit([], {
  label: 'tenant-integrity-fk',
  db: s.url,
  extra: [
    `UPDATE workers SET team_id = NULL WHERE full_name LIKE '${LIKE}';`,
    `UPDATE teams SET lead_worker_id = NULL WHERE name LIKE '${LIKE}';`,
    `DELETE FROM teams WHERE name LIKE '${LIKE}';`,
    `DELETE FROM workers WHERE full_name LIKE '${LIKE}';`,
    `DELETE FROM audit_log WHERE tenant_id IN (SELECT id FROM tenants WHERE code LIKE '${LIKE}');`,
    `DELETE FROM tenants WHERE code LIKE '${LIKE}';`,
  ],
});
process.on('exit', () => {
  try {
    adminPsql(`DROP DATABASE IF EXISTS "${s.name}" WITH (FORCE)`);
  } catch (e) {
    console.error(`[tenant-integrity-fk] không drop được scratch db ${s.name}: ${e.message}`);
  }
});

// Bốn phép đếm toàn cục của bất biến "không tham chiếu chéo tenant, không mồ côi".
const integrity = async () => (await s.db.query(`
  SELECT
    (SELECT count(*)::int FROM workers w JOIN teams t ON t.id = w.team_id
      WHERE w.tenant_id <> t.tenant_id) AS worker_team_cross,
    (SELECT count(*)::int FROM teams t JOIN workers w ON w.id = t.lead_worker_id
      WHERE t.tenant_id <> w.tenant_id) AS team_lead_cross,
    (SELECT count(*)::int FROM workers w
      WHERE w.team_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM teams t WHERE t.id = w.team_id)) AS worker_team_orphan,
    (SELECT count(*)::int FROM teams t
      WHERE t.lead_worker_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM workers w WHERE w.id = t.lead_worker_id)) AS team_lead_orphan
`)).rows[0];
const cleanCounts = (c) => c.worker_team_cross === 0 && c.team_lead_cross === 0
  && c.worker_team_orphan === 0 && c.team_lead_orphan === 0;

// Một câu ghi vi phạm FK ghép phải đỏ. Vì ràng buộc là DEFERRED, lỗi có thể nổi ở
// COMMIT chứ không ở câu lệnh — bắt cả hai chỗ.
async function expectFkRejected(sql, params, label) {
  const client = await s.db.connect();
  let code = null, detail = '';
  try {
    await client.query('BEGIN');
    try {
      await client.query(sql, params);
      await client.query('COMMIT');
    } catch (e) {
      code = e.code;
      detail = e.detail || e.message;
      await client.query('ROLLBACK').catch(() => {});
    }
  } finally {
    client.release();
  }
  ok(code === '23503' || code === '23514',
    `${label} bị DB từ chối (code=${code}${detail ? `, ${String(detail).slice(0, 100)}` : ''})`);
  return code;
}

try {
  // ---- ràng buộc có mặt, đúng hình dạng, và thật sự deferrable ----
  const cons = (await s.db.query(`
    SELECT conname, condeferrable, condeferred, confdeltype, pg_get_constraintdef(oid) AS def
      FROM pg_constraint
     WHERE conname IN ('workers_team_tenant_fk', 'teams_lead_worker_tenant_fk')
     ORDER BY conname
  `)).rows;
  const byName = Object.fromEntries(cons.map((c) => [c.conname, c]));
  for (const [name, cols] of [
    ['workers_team_tenant_fk', '(team_id, tenant_id)'],
    ['teams_lead_worker_tenant_fk', '(lead_worker_id, tenant_id)'],
  ]) {
    const c = byName[name];
    ok(!!c, `${name} tồn tại`);
    if (c) {
      ok(c.condeferrable === true && c.condeferred === true,
        `${name} DEFERRABLE INITIALLY DEFERRED (deferrable=${c.condeferrable}, deferred=${c.condeferred})`);
      ok(c.confdeltype === 'a', `${name} ON DELETE NO ACTION (confdeltype=${c.confdeltype})`);
      ok(c.def.includes(cols), `${name} ghép đúng cột (${c.def})`);
    }
  }
  const uq = (await s.db.query(`
    SELECT indexname FROM pg_indexes
     WHERE indexname IN ('workers_id_tenant_uq', 'teams_id_tenant_uq') ORDER BY indexname
  `)).rows.map((r) => r.indexname);
  ok(uq.length === 2, `có unique index (id, tenant_id) cho cả hai bảng (${uq.join(', ') || 'thiếu'})`);

  const before = await integrity();
  ok(cleanCounts(before), `scratch sạch trước khi dựng dữ liệu (${JSON.stringify(before)})`);

  // ---- dữ liệu thật: hai tenant, mỗi tenant một team + một worker ----
  const tenantA = (await s.db.query('SELECT id FROM tenants ORDER BY id LIMIT 1')).rows[0].id;
  const tenantB = (await s.db.query(
    'INSERT INTO tenants (code, name) VALUES ($1, $2) RETURNING id',
    [`${TAG}-OTHER`, 'T58 tenant khác'],
  )).rows[0].id;
  const mkTeam = async (tenant, name) => (await s.db.query(
    'INSERT INTO teams (tenant_id, name) VALUES ($1, $2) RETURNING id', [tenant, name],
  )).rows[0].id;
  const mkWorker = async (tenant, name) => (await s.db.query(
    'INSERT INTO workers (tenant_id, full_name) VALUES ($1, $2) RETURNING id', [tenant, name],
  )).rows[0].id;

  const teamA = await mkTeam(tenantA, `${TAG}-TEAM-A`);
  const teamB = await mkTeam(tenantB, `${TAG}-TEAM-B`);
  const workerA = await mkWorker(tenantA, `${TAG}-WORKER-A`);
  const workerB = await mkWorker(tenantB, `${TAG}-WORKER-B`);

  // (a) và (b): tham chiếu chéo tenant bị DB từ chối.
  await expectFkRejected('UPDATE workers SET team_id = $1 WHERE id = $2',
    [teamB, workerA], 'a) workers.team_id = team của tenant khác');
  await expectFkRejected('UPDATE teams SET lead_worker_id = $1 WHERE id = $2',
    [workerB, teamA], 'b) teams.lead_worker_id = worker của tenant khác');

  // (c): cùng tenant thì thành công thật.
  {
    const client = await s.db.connect();
    try {
      await client.query('BEGIN');
      await client.query('UPDATE workers SET team_id = $1 WHERE id = $2', [teamA, workerA]);
      await client.query('UPDATE teams SET lead_worker_id = $1 WHERE id = $2', [workerA, teamA]);
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    const stored = (await s.db.query(
      'SELECT w.team_id, t.lead_worker_id FROM workers w, teams t WHERE w.id = $1 AND t.id = $2',
      [workerA, teamA],
    )).rows[0];
    ok(stored?.team_id === teamA && stored?.lead_worker_id === workerA,
      `c) cùng tenant lưu được (team_id=${stored?.team_id}, lead_worker_id=${stored?.lead_worker_id})`);
  }

  // (d): vòng tham chiếu trong MỘT transaction. team trỏ tới worker chưa tồn tại;
  // nếu ràng buộc kiểm ngay thì câu INSERT team đỏ 23503.
  const reserved = (await s.db.query(
    "SELECT nextval(pg_get_serial_sequence('workers','id'))::int AS id",
  )).rows[0].id;
  {
    const client = await s.db.connect();
    let committed = false, err = null, cycTeam = null;
    try {
      await client.query('BEGIN');
      cycTeam = (await client.query(
        'INSERT INTO teams (tenant_id, name, lead_worker_id) VALUES ($1, $2, $3) RETURNING id',
        [tenantA, `${TAG}-CYCLE-TEAM`, reserved],
      )).rows[0].id;
      await client.query('INSERT INTO workers (id, tenant_id, full_name) VALUES ($1, $2, $3)',
        [reserved, tenantA, `${TAG}-CYCLE-WORKER`]);
      await client.query('UPDATE workers SET team_id = $1 WHERE id = $2', [cycTeam, reserved]);
      await client.query('COMMIT');
      committed = true;
    } catch (e) {
      err = e;
      await client.query('ROLLBACK').catch(() => {});
    } finally {
      client.release();
    }
    ok(committed, `d) vòng tham chiếu team↔worker commit được nhờ deferred${err ? ` (${err.code}: ${String(err.message).slice(0, 100)})` : ''}`);
    const cyc = await s.db.query(
      `SELECT t.id AS team, t.lead_worker_id, w.team_id
         FROM teams t JOIN workers w ON w.id = t.lead_worker_id
        WHERE t.id = $1 AND w.id = $2`, [cycTeam, reserved],
    );
    ok(cyc.rowCount === 1 && cyc.rows[0].lead_worker_id === reserved && cyc.rows[0].team_id === cycTeam,
      'd) cả hai chiều của vòng đã lưu đúng');
  }

  // Phép thử âm tính: cùng chuỗi nhưng kiểm ngay thì phải đỏ ở câu INSERT team.
  // Chứng minh (d) xanh là NHỜ deferral, không phải vì không có ràng buộc.
  {
    const reserved2 = (await s.db.query(
      "SELECT nextval(pg_get_serial_sequence('workers','id'))::int AS id",
    )).rows[0].id;
    const client = await s.db.connect();
    let code = null;
    try {
      await client.query('BEGIN');
      await client.query('SET CONSTRAINTS workers_team_tenant_fk, teams_lead_worker_tenant_fk IMMEDIATE');
      await client.query(
        'INSERT INTO teams (tenant_id, name, lead_worker_id) VALUES ($1, $2, $3)',
        [tenantA, `${TAG}-IMMEDIATE-TEAM`, reserved2],
      );
    } catch (e) {
      code = e.code;
    } finally {
      await client.query('ROLLBACK').catch(() => {});
      client.release();
    }
    ok(code === '23503', `phép thử âm tính: SET CONSTRAINTS IMMEDIATE chặn ngay (code=${code})`);
  }

  // ---- dọn tường minh rồi đếm toàn cục ----
  await s.db.query('UPDATE workers SET team_id = NULL WHERE full_name LIKE $1', [LIKE]);
  await s.db.query('UPDATE teams SET lead_worker_id = NULL WHERE name LIKE $1', [LIKE]);
  await s.db.query('DELETE FROM teams WHERE name LIKE $1', [LIKE]);
  await s.db.query('DELETE FROM workers WHERE full_name LIKE $1', [LIKE]);
  await s.db.query('DELETE FROM tenants WHERE code LIKE $1', [LIKE]);
  const left = (await s.db.query(`
    SELECT (SELECT count(*)::int FROM workers WHERE full_name LIKE $1) AS workers,
           (SELECT count(*)::int FROM teams WHERE name LIKE $1) AS teams,
           (SELECT count(*)::int FROM tenants WHERE code LIKE $1) AS tenants
  `, [LIKE])).rows[0];
  ok(left.workers === 0 && left.teams === 0 && left.tenants === 0,
    `đã dọn hết dòng của bài (${JSON.stringify(left)})`);
  const after = await integrity();
  ok(cleanCounts(after), `không còn tham chiếu chéo tenant/mồ côi sau bài (${JSON.stringify(after)})`);
} finally {
  await s.db.end();
}

console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exitCode = fail ? 1 : 0;
