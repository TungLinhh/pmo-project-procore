import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { resolveTestTarget } from '../../tools/test-target.mjs';
import { seedTestAccounts } from '../../tools/fixture-data.mjs';
import { cleanupProjectsOnExit } from '../lib-cleanup.mjs';

export async function progressProposalFixture() {
  resolveTestTarget(process.env);
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const code = `AI-PROGRESS-${randomUUID()}`;
  cleanupProjectsOnExit([code]);
  try {
    await seedTestAccounts(pool);
    const tenant = (await pool.query('SELECT tenant_id FROM users WHERE email=$1 ORDER BY id LIMIT 1', ['admin@hbg.com'])).rows[0].tenant_id;
    const projectId = (await pool.query(
      'INSERT INTO projects(tenant_id,code,name_vi) VALUES($1,$2,$3) RETURNING id', [tenant, code, 'Synthetic progress proposal'],
    )).rows[0].id;
    await pool.query(
      "INSERT INTO project_members(project_id,user_id) SELECT $1,id FROM users WHERE tenant_id=$2 AND email IN ('pm@hbg.com','ceo@hbg.com')", [projectId, tenant],
    );
    const zone = (await pool.query("INSERT INTO zones(project_id,code) VALUES($1,'SYN') RETURNING id", [projectId])).rows[0].id;
    const workItemId = (await pool.query(
      "INSERT INTO work_items(project_id,code,name_vi,progress_pct) VALUES($1,'AI-PROGRESS-TARGET','Synthetic target',0.6) RETURNING id", [projectId],
    )).rows[0].id;
    await pool.query(
      `INSERT INTO construction_schedule_items(project_id,zone_id,work_item_id,name_vi,progress_pct,plan_duration_days)
       VALUES($1,$2,$3,'Synthetic target activity',0.6,10)`, [projectId, zone, workItemId],
    );
    return { projectId, workItemId, async close() {
      try {
        await pool.query('DELETE FROM construction_schedule_items WHERE project_id=$1', [projectId]);
        await pool.query('DELETE FROM work_items WHERE project_id=$1', [projectId]);
        await pool.query('DELETE FROM zones WHERE project_id=$1', [projectId]);
        await pool.query('DELETE FROM project_members WHERE project_id=$1', [projectId]);
        await pool.query('DELETE FROM projects WHERE id=$1', [projectId]);
      } finally { await pool.end(); }
    } };
  } catch (error) {
    await pool.end();
    throw error;
  }
}
