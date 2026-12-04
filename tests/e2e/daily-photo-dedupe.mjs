import '../tools/require-test-target.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const stamp = randomUUID().replaceAll('-', '');
const trigger = `test_photo_${stamp}`;
let projectId;
let reports = [];
try {
  const admin = (await db.query("SELECT id,tenant_id,email FROM users WHERE role='admin' ORDER BY id LIMIT 1")).rows[0];
  const login = await fetch(`${process.env.BASE_URL}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: admin.email, password: 'admin123' }),
  });
  assert.equal(login.status, 200);
  const token = (await login.json()).token;
  projectId = (await db.query("INSERT INTO projects(tenant_id,code,name_vi) VALUES($1,$2,'Photo dedupe test') RETURNING id", [admin.tenant_id, `PHOTO-${stamp}`])).rows[0].id;
  reports = (await db.query(
    `INSERT INTO daily_reports(project_id,report_date,prepared_by,status)
     VALUES($1,'2026-01-01',$2,'DRAFT'),($1,'2026-01-02',$2,'DRAFT') RETURNING id`, [projectId, admin.id],
  )).rows.map(row => row.id);
  const bytes = `Synthetic photo ${stamp}`;
  const upload = async (report) => {
    const body = new FormData();
    body.append('photos', new Blob([bytes], { type: 'image/png' }), 'test-photo.png');
    const res = await fetch(`${process.env.BASE_URL}/api/daily-reports/${report}/photos`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}` }, body,
    });
    return { status: res.status, data: await res.json() };
  };
  const first = await upload(reports[0]);
  assert.equal(first.status, 200);
  const photoId = first.data.photos[0].id;
  const download = () => fetch(`${process.env.BASE_URL}/api/daily-reports/photos/${photoId}/download`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await download()).status, 200);
  await db.query(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.daily_report_id = ${Number(reports[1])} THEN RAISE EXCEPTION 'synthetic photo insert failure'; END IF;
      RETURN NEW;
    END $$`);
  await db.query(`CREATE TRIGGER ${trigger} BEFORE INSERT ON daily_photos FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
  assert.equal((await upload(reports[1])).status, 500);
  assert.equal((await db.query('SELECT count(*)::int n FROM daily_photos WHERE daily_report_id=$1', [reports[1]])).rows[0].n, 0);
  const original = await download();
  assert.equal(original.status, 200, 'a failed duplicate upload must preserve the photo referenced by another report');
  assert.equal(await original.text(), bytes);
  console.log('PASS a failed duplicate photo upload preserves existing referenced bytes');
} finally {
  await db.query(`DROP TRIGGER IF EXISTS ${trigger} ON daily_photos`);
  await db.query(`DROP FUNCTION IF EXISTS ${trigger}()`);
  if (projectId) {
    await db.query("DELETE FROM audit_log WHERE resource_type='daily_photo' AND context->>'daily_report_id' = ANY($1::text[])", [reports.map(String)]);
    await db.query('DELETE FROM daily_photos WHERE daily_report_id = ANY($1::bigint[])', [reports]);
    await db.query('DELETE FROM daily_reports WHERE project_id=$1', [projectId]);
    await db.query('DELETE FROM projects WHERE id=$1', [projectId]);
  }
  await db.end();
}
