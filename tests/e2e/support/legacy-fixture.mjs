import { scratch } from './scratch.mjs';
import { seedTestAccounts, seedTestProject } from '../../tools/fixture-data.mjs';

// Small, owned legacy data for API contracts, independent of marker ids.
export async function legacyFixture({ port, start = true } = {}) {
  const s = await scratch({ port, prefix: 'legacy_contract' });
  try {
    await seedTestAccounts(s.db);
    const { projectId } = await seedTestProject(s.db, { itemCount: 6, drawingCount: 4, materialCount: 4 });
    const project = (await s.db.query('SELECT tenant_id FROM projects WHERE id=$1', [projectId])).rows[0];
    const zoneId = (await s.db.query('SELECT id FROM zones WHERE project_id=$1 ORDER BY id LIMIT 1', [projectId])).rows[0].id;
    const users = (await s.db.query('SELECT id,email,tenant_id FROM users WHERE tenant_id=$1', [project.tenant_id])).rows;
    await s.db.query(
      'INSERT INTO project_members(project_id,user_id) SELECT $1,id FROM users WHERE tenant_id=$2 ON CONFLICT DO NOTHING',
      [projectId, project.tenant_id],
    );
    if (start) await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
    return { s, projectId, zoneId, users, tenantId: project.tenant_id };
  } catch (error) {
    await s.close();
    throw error;
  }
}
