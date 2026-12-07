// Run under with-test-db: seeds only the attested scratch target, then runs
// product suites. Live provider acceptance is separate and never a mock PASS.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, basename } from 'node:path';
import pg from 'pg';
import { resolveTestTarget } from '../tests/tools/test-target.mjs';
import { seedTestAccounts, seedTestProject } from '../tests/tools/fixture-data.mjs';
const target = resolveTestTarget(process.env);
if (['5432', '5433'].includes(target.port) || !process.env.TEST_NONCE) throw Error('Isolated harness required');
mkdirSync('artifacts/role-workflows', { recursive: true });
// Không nạp file seed demo: fixture test sinh bằng code trên scratch DB.
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
let fixture;
try {
  await seedTestAccounts(db);
  fixture = await seedTestProject(db);
  await db.query("UPDATE tenants SET plan='enterprise' WHERE id=(SELECT id FROM tenants ORDER BY id LIMIT 1)");
  // Legacy multi-tenant suites require a named Small-plan tenant. Keep the
  // harness's independent outsider tenant, and create this fixture separately.
  const pilot = (await db.query("INSERT INTO tenants(code,name,plan) VALUES('PILOT','Synthetic isolation tenant','small') RETURNING id")).rows[0].id;
  const user = (await db.query("INSERT INTO users(tenant_id,email,name,role,password_hash,must_change_password) SELECT $1,'admin@pilot.test','Synthetic pilot admin','admin',password_hash,false FROM users ORDER BY id LIMIT 1 RETURNING id", [pilot])).rows[0].id;
  const project = (await db.query("INSERT INTO projects(tenant_id,code,name_vi) VALUES($1,'PILOT-001','Synthetic pilot project') RETURNING id", [pilot])).rows[0].id;
  await db.query('INSERT INTO project_members(project_id,user_id) VALUES($1,$2)', [project, user]);
  await db.query("INSERT INTO zones(project_id,code) VALUES($1,'SYNTHETIC-PILOT')", [project]);
  await db.query("INSERT INTO departments(tenant_id,code,name_vi) VALUES($1,'SYNTHETIC-PILOT','Synthetic pilot department')", [pilot]);
  await db.query("INSERT INTO construction_schedule_items(project_id,zone_id,name_vi,plan_start_date,plan_end_date,plan_duration_days,progress_pct) SELECT $1,(SELECT min(id) FROM zones WHERE project_id=$1),'Synthetic pilot activity '||n,CURRENT_DATE+n,CURRENT_DATE+n+4,5,0 FROM generate_series(1,3) n", [project]);
  await db.query("INSERT INTO material_submittals(project_id,submittal_code,status,sla_days,supervisor_approval_days,supervisor_deadline) VALUES($1,'SYNTHETIC-MSB-CORPUS','DRAFT',7,3,CURRENT_DATE+7)",[fixture.projectId]);
} finally { await db.end(); }
const suites = [
  'api', 'payment-sla', 'shop-approval', 'schema', 'master-data-crud', 'approval-chains',
  'p2-authz-matrix', 'project-list-roles', 'cross-tenant-guard', 'auth-tenant', 'db-role',
  'payment-bulk', 'payment-ar', 'submittals-filter', 'work-items-materials', 'manpower-plan',
  'realtime', 'mfa', 'crypto', 'pdpl', 'sso', 'monitoring', 'retention', 'backup',
  'file-access', 'ingest-happy', 'upload-preview', 'wizard', 'daily-wizard-configure',
  'field-offline', 'field-site-actions', 'field-readonly-page-load', 'bim-intake', 'bim-viewer',
  'ai-assistant', 'ai-operations', 'ai-progress-proposals', 'ai-progress-concurrency',
  'assistant-workspace', 'alerts-incidents-workspace', 'data-catalog', 'settings-workspace',
  'dashboard-redesign', 'dashboard-pillar-fallback', 'dashboard-scope',
  'remediation-route-actions', 'phase3-ui', 'phase4-ui', 'phase5-field',
];
const rerun = process.argv.includes('--rerun');
const prior = process.argv.find(arg => arg.startsWith('--prior='))?.slice(8) || 'artifacts/role-workflows/offline-suite.json';
const report = process.argv.find(arg => arg.startsWith('--report='))?.slice(9) || `artifacts/role-workflows/${rerun ? 'offline-recheck' : 'offline-suite'}.json`;
const explicitSuites = process.argv.find(arg => arg.startsWith('--suites='))?.slice(9).split(',').filter(Boolean);
const all = process.argv.includes('--all');
const selected = explicitSuites || (rerun ? JSON.parse(readFileSync(prior)).filter(row => row.status === 'FAIL').map(row => row.file.replace(/\.mjs$/, '')) : suites);
if (!selected.length) throw Error('No failed suites selected');
const runnerArgs = [...(all ? [] : [`--exact=${selected.join(',')}`]), ...process.argv.filter(arg => arg.startsWith('--exclude=') || arg.startsWith('--timeout=') || arg.startsWith('--rerun-failed='))];
const child = spawn(process.execPath, ['scripts/run-all-e2e.mjs', ...runnerArgs], {
  env: { ...process.env, DEMO_ONLY: all ? '0' : '1', E2E_REPORT: report, E2E_LOG_DIR: `${dirname(report)}/${basename(report, '.json')}-logs` }, stdio: 'inherit',
});
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => child.kill(signal));
child.on('exit', (code) => { process.exitCode = code ?? 1; });
