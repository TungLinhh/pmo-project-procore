import { createHash } from 'node:crypto';
import { localDateStr } from './dates.js';

const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
const rows = async (db, sql, args) => db.query ? (await db.query(sql, args)).rows : db.prepare(sql).allAsync(...args);

// Capture all inputs that can change the reviewed dates, including graph and holidays.
export async function proposalFingerprint(db, projectId, tenantId) {
  const project = await rows(db, 'SELECT id, start_date::text, end_date::text FROM projects WHERE id=$1 AND tenant_id=$2', [projectId, tenantId]);
  if (!project.length) throw Object.assign(new Error('Project not found'), { status: 404 });
  const schedule = await rows(db, 'SELECT to_jsonb(s) AS data FROM construction_schedule_items s WHERE project_id=$1 ORDER BY id', [projectId]);
  const links = await rows(db, 'SELECT to_jsonb(l) AS data FROM schedule_links l WHERE project_id=$1 ORDER BY id', [projectId]);
  const holidays = await rows(db, 'SELECT to_jsonb(h) AS data FROM site_holidays h WHERE tenant_id IS NULL OR tenant_id=$1 ORDER BY id', [tenantId]);
  return createHash('sha256').update(JSON.stringify(stable({ project, schedule, links, holidays, anchor: localDateStr() }))).digest('hex');
}

export async function requireFreshProposal(db, scenario, tenantId) {
  const expected = scenario.result?.source_fingerprint;
  if (!expected || expected !== await proposalFingerprint(db, scenario.project_id, tenantId)) {
    throw Object.assign(new Error('Proposal is stale; preview again before approval'), { status: 409 });
  }
}
