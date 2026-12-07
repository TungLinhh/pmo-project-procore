import { seedTestAccounts } from '../tools/fixture-data.mjs';
// Opt-in live embedding + SLA draft generation, using synthetic scratch data only.
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import dotenv from 'dotenv';
import { scratch } from './support/scratch.mjs';
import { seedResumeProject } from './fixtures/phase4-project.mjs';
const output = process.argv.find(arg => arg.startsWith('--output='))?.slice(9) || 'artifacts/role-workflows/live-components.json';
const receipt = { at: new Date().toISOString(), dataset: 'SYNTHETIC_SCRATCH', results: [], calls: [] };
let s;
const check = async (id, fn) => {
  try { const details = await fn(); receipt.results.push({ id, status: 'PASS', ...details }); }
  catch (e) { receipt.results.push({ id, status: e.providerBlocked ? 'BLOCKED' : 'FAIL', reason: e.message }); }
  console.log(JSON.stringify(receipt.results.at(-1)));
};
try {
  let key = process.env.OPENROUTER_API_KEY;
  for (const path of ['deploy/single-machine/pmo.env', 'backend/.env', '.env']) if (!key && existsSync(path)) key = dotenv.parse(readFileSync(path)).OPENROUTER_API_KEY;
  assert(key, 'Configured provider key is required');
  s = await scratch({ port: 3516 });
  await seedTestAccounts(s.db);
  const fixture = await seedResumeProject(s.db);
  await s.db.query("DELETE FROM ai_provider_configs WHERE tenant_id=1");
  for (const [purpose, model, priority] of [['chat', 'nvidia/nemotron-3.5-lightning:free', 0], ['embed', 'nvidia/nemotron-3.5-embed-1b:free', 0]]) {
    await s.db.query("INSERT INTO ai_provider_configs(tenant_id,purpose,provider,model,api_key_env,priority) VALUES(1,$1,'openrouter',$2,'OPENROUTER_API_KEY',$3)", [purpose, model, priority]);
  }
  const submittal = (await s.db.query("INSERT INTO material_submittals(project_id,submittal_code,status,sla_days,sla_deadline,supervisor_approval_days,supervisor_deadline) VALUES($1,'SYNTHETIC-LIVE-SLA','SUBMITTED',7,CURRENT_DATE-2,3,CURRENT_DATE-1) RETURNING id", [fixture.project])).rows[0].id;
  await s.start({ AI_MOCK: '0', AI_FREE_ONLY: '1', OPENROUTER_API_KEY: key, AI_JOB_WORKER_DISABLED: '1' });
  const login = await (await fetch(`${s.base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }) })).json();
  assert(login.token);
  const request = async (path, method = 'GET') => {
    const response = await fetch(`${s.base}/api${path}`, { method, headers: { Authorization: `Bearer ${login.token}`, 'Content-Type': 'application/json' }, ...(method === 'POST' ? { body: '{}' } : {}), signal: AbortSignal.timeout(100000) });
    const body = await response.json();
    if (!response.ok) throw Object.assign(Error(`${response.status} ${JSON.stringify(body)}`), { providerBlocked: response.status >= 500 || response.status === 429 });
    return body;
  };
  const config = await request('/ai/config'); assert.equal(config.mock, false); assert.equal(config.free_only, true);
  await check('live-embedding-backfill', async () => {
    const result = await request('/ai/backfill', 'POST');
    const stored = (await s.db.query('SELECT count(*)::int n, min(vector_dims(embedding)) min_dims, max(vector_dims(embedding)) max_dims FROM ai_embeddings WHERE tenant_id=1')).rows[0];
    assert(result.embedded > 0 && stored.n > 0, JSON.stringify(result));
    assert.equal(stored.min_dims, 2048); assert.equal(stored.max_dims, 2048);
    return { model: result.model, embedded: stored.n, dimensions: 2048 };
  });
  await check('live-sla-draft-no-business-action', async () => {
    const before = (await s.db.query('SELECT count(*)::int n FROM notifications WHERE project_id=$1', [fixture.project])).rows[0].n;
    const result = await request('/jobs/ai-sla-watch', 'POST');
    if (!result.drafted_count) throw Object.assign(Error(`Provider produced no SLA draft: ${JSON.stringify(result)}`), { providerBlocked: true });
    const draft = (await s.db.query("SELECT id,status,body FROM ai_drafts WHERE kind='sla_nudge' AND payload->>'submittal_id'=$1 ORDER BY id DESC LIMIT 1", [String(submittal)])).rows[0];
    assert(draft && draft.body.length > 10 && !draft.body.includes('[MOCK ANSWER'));
    assert.equal(draft.status, 'pending');
    assert.equal((await s.db.query('SELECT status FROM material_submittals WHERE id=$1', [submittal])).rows[0].status, 'SUBMITTED');
    assert.equal((await s.db.query('SELECT count(*)::int n FROM notifications WHERE project_id=$1', [fixture.project])).rows[0].n, before);
    return { draft_id: draft.id, status_after_generation: draft.status, text: draft.body, notifications_sent: 0 };
  });
  receipt.calls = (await s.db.query('SELECT purpose,provider,model,status,error,generation_id,actual_cost_usd,request_id,latency_ms FROM ai_calls ORDER BY id')).rows;
} catch (e) { receipt.results.push({ id: 'setup', status: 'FAIL', reason: e.message }); }
finally {
  await s?.close();
  receipt.status = receipt.results.some(row => row.status === 'FAIL') ? 'FAIL' : receipt.results.some(row => row.status === 'BLOCKED') ? 'BLOCKED' : 'PASS';
  mkdirSync('artifacts/role-workflows', { recursive: true }); writeFileSync(output, JSON.stringify(receipt, null, 2));
  if (receipt.status !== 'PASS') process.exitCode = 1;
}
