import { seedTestAccounts } from '../tests/tools/fixture-data.mjs';
// Opt-in real provider execution with a fully synthetic project and no external
// notification credentials. Provider failures stay visible in a separate ledger.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import dotenv from 'dotenv';
import { resolveTestTarget } from '../tests/tools/test-target.mjs';
import { scratch } from '../tests/e2e/support/scratch.mjs';
import { seedResumeProject } from '../tests/e2e/fixtures/phase4-project.mjs';
resolveTestTarget(process.env);
const file = process.argv.find(a => a.startsWith('--file='))?.slice(7);
assert(['ai-live-openrouter.mjs', 'demo-real-ai.mjs', 'ai-srs-evaluation.mjs'].includes(file));
const output = process.argv.find(a => a.startsWith('--output='))?.slice(9); assert(output); mkdirSync(output, { recursive: true });
let key = process.env.OPENROUTER_API_KEY, s;
for (const p of ['deploy/single-machine/pmo.env', 'backend/.env', '.env']) if (!key && existsSync(p)) key = dotenv.parse(readFileSync(p)).OPENROUTER_API_KEY;
assert(key, 'Configured real provider key required');
try {
  s = await scratch({ port: 3530 });
  await seedTestAccounts(s.db);
  const { project } = await seedResumeProject(s.db);
  if(file === 'ai-srs-evaluation.mjs') {
    const zone=(await s.db.query('SELECT min(id) id FROM zones')).rows[0].id;
    await s.db.query("INSERT INTO issues(tenant_id,project_id,title,body,severity,status) VALUES(1,$1,'Synthetic safety hold','An toàn hạng mục: Site cần kiểm tra giàn giáo trước khi tiếp tục thi công.','HIGH','OPEN')",[project]);
    await s.db.query("INSERT INTO shop_drawings(project_id,zone_id,drawing_code,name_vi,status,rejected_reason) VALUES($1,$2,'SYNTHETIC-SHOP','Synthetic slab','REJECTED','Thiếu chi tiết liên kết')",[project,zone]);
    const material=(await s.db.query("INSERT INTO materials(project_id,zone_id,material_code,name_vi) VALUES($1,$2,'SYNTHETIC-MAT','Synthetic steel') RETURNING id",[project,zone])).rows[0].id;
    await s.db.query("INSERT INTO material_submittals(project_id,material_id,submittal_code,status) VALUES($1,$2,'SYNTHETIC-MSB','SUBMITTED')",[project,material]);
    const contract=(await s.db.query("INSERT INTO contracts(project_id,contract_no,total_value) VALUES($1,'SYNTHETIC-CONTRACT',10000) RETURNING id",[project])).rows[0].id;
    const invoice=(await s.db.query("INSERT INTO invoices(contract_id,invoice_no,amount) VALUES($1,'SYNTHETIC-INVOICE',1000) RETURNING id",[contract])).rows[0].id;
    await s.db.query("INSERT INTO payment_requests(invoice_id,request_no,amount,retention_amount,status,retention_status) VALUES($1,'SYNTHETIC-PAYMENT',1000,100,'APPROVED','PENDING')",[invoice]);
  }
  for (const u of (await s.db.query('SELECT id FROM users WHERE tenant_id=1')).rows) await s.db.query('INSERT INTO project_members(project_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [project, u.id]);
  await s.db.query('DELETE FROM ai_provider_configs WHERE tenant_id=1');
  for (const [purpose, model, priority] of [['chat', 'nvidia/nemotron-3.5-lightning:free', 0], ['embed', 'nvidia/nemotron-3.5-embed-1b:free', 0]]) await s.db.query("INSERT INTO ai_provider_configs(tenant_id,purpose,provider,model,api_key_env,priority) VALUES(1,$1,'openrouter',$2,'OPENROUTER_API_KEY',$3)", [purpose, model, priority]);
  const extra = { AI_MOCK: '0', AI_FREE_ONLY: '1', OPENROUTER_API_KEY: key, AI_JOB_WORKER_DISABLED: '1' };
  await s.start(extra);
  const child = spawn(process.execPath, [`tests/e2e/${file}`], { env: { ...s.env, ...extra, AI_LIVE_PROJECT_ID: String(project), AI_LIVE_OUTPUT: `${output}/${file}.answer.json`, AI_EVAL_PROJECT_ID: String(project), AI_EVAL_OUTPUT: `${output}/${file}.receipt.json`, DEMO_NO_SPAWN: '1' }, stdio: 'inherit' });
  process.exitCode = await new Promise(resolve => child.once('close', code => resolve(code ?? 1)));
  const calls = (await s.db.query('SELECT purpose,provider,model,status,error,generation_id,actual_cost_usd,latency_ms FROM ai_calls ORDER BY id')).rows;
  writeFileSync(`${output}/${file}.provider-ledger.json`, JSON.stringify({ dataset: 'SYNTHETIC_SCRATCH', calls }, null, 2));
} finally { await s?.close(); }
