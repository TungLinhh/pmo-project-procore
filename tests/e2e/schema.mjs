import '../tools/require-test-target.mjs';
// PG Schema deep verify (env-driven: PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE/PSQL_BIN)
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { psqlQuery } from '../tools/env.mjs';
const run = (sql) => psqlQuery(sql, { tuplesOnly: false });
const issues = [];
const log = [];

function check(name, ok, detail) { log.push({ name, ok, detail }); console.log(`  ${ok ? '✅' : '❌'} ${name}: ${detail}`); if (!ok) issues.push(name); }

// 1. All tables exist
const tables = run("SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY table_name").trim();
const required = ['users', 'projects', 'zones', 'wbs', 'work_items', 'shop_drawings', 'materials', 'material_submittals', 'submittals', 'submittal_revisions', 'submittal_reviews', 'submittal_transmittals', 'boq_items', 'activities', 'progress_entries', 'contracts', 'invoices', 'payment_requests', 'payment_request_items', 'payments', 'schedule_baselines', 'schedule_baseline_items', 'kpi_targets', 'audit_log', 'notifications', 'issues', 'directives', 'vendors', 'subcontractors', 'suppliers', 'workers', 'teams', 'rfa_log', 'daily_reports', 'manpower_plans', 'qa_inspections', 'attention_digest_runs', 'approval_instances', 'approval_steps'];
const missing = required.filter(t => !tables.includes(t));
check('Required tables', missing.length === 0, `${missing.length === 0 ? 'all present' : 'missing: ' + missing.join(',')}`);

// 2. Audit log columns
const auditCols = run("SELECT column_name FROM information_schema.columns WHERE table_name='audit_log' ORDER BY ordinal_position").trim();
const auditReq = ['id', 'action', 'resource_type', 'resource_id', 'context', 'field_changes', 'actor_role', 'created_at', 'user_name'];
const auditMissing = auditReq.filter(c => !auditCols.includes(c));
check('audit_log columns', auditMissing.length === 0, auditMissing.length === 0 ? 'all present' : 'missing: ' + auditMissing.join(','));

// 3. Audit log indexes
const auditIdx = run("SELECT indexname FROM pg_indexes WHERE tablename='audit_log'").trim();
check('audit_log indexes', auditIdx.includes('audit_project_idx') && auditIdx.includes('audit_action_idx'), 'audit_project_idx + audit_action_idx');

// 4. Material submittal columns (SLA)
const msCols = run("SELECT column_name FROM information_schema.columns WHERE table_name='material_submittals' ORDER BY ordinal_position").trim();
const msReq = ['supervisor_approval_days', 'supervisor_deadline', 'sla_deadline', 'sla_days', 'revision_number', 'physical_sample_status', 'physical_sample_received_at'];
const msMissing = msReq.filter(c => !msCols.includes(c));
check('material_submittals SLA cols', msMissing.length === 0, msMissing.length === 0 ? 'all present' : 'missing: ' + msMissing.join(','));

// 5. Projects columns (close)
const projCols = run("SELECT column_name FROM information_schema.columns WHERE table_name='projects' ORDER BY ordinal_position").trim();
const projReq = ['status', 'closed_at', 'closed_by', 'close_reason', 'closed_revoked_at', 'closed_revoked_by'];
const projMissing = projReq.filter(c => !projCols.includes(c));
check('projects close cols', projMissing.length === 0, projMissing.length === 0 ? 'all present' : 'missing: ' + projMissing.join(','));

// 6. Users columns (notification prefs)
const userCols = run("SELECT column_name FROM information_schema.columns WHERE table_name='users' ORDER BY ordinal_position").trim();
const userReq = ['notify_email', 'notify_zalo', 'zalo_user_id'];
const userMissing = userReq.filter(c => !userCols.includes(c));
check('users notification cols', userMissing.length === 0, userMissing.length === 0 ? 'all present' : 'missing: ' + userMissing.join(','));

// 7. KPI versioning columns
const kpiCols = run("SELECT column_name FROM information_schema.columns WHERE table_name='kpi_targets' ORDER BY ordinal_position").trim();
const kpiReq = ['version', 'effective_from', 'effective_to', 'kpi_code'];
const kpiMissing = kpiReq.filter(c => !kpiCols.includes(c));
check('kpi_targets versioning', kpiMissing.length === 0, kpiMissing.length === 0 ? 'all present' : 'missing: ' + kpiMissing.join(','));

// 8. Schedule baseline versioning
const sbCols = run("SELECT column_name FROM information_schema.columns WHERE table_name='schedule_baselines' ORDER BY ordinal_position").trim();
const sbReq = ['version', 'content_hash', 'is_current', 'source_scenario_id'];
const sbMissing = sbReq.filter(c => !sbCols.includes(c));
check('schedule_baselines version', sbMissing.length === 0, sbMissing.length === 0 ? 'present' : 'missing');

// 9. Enums (workflow_status has PAID)
const enumList = run("SELECT enumlabel FROM pg_enum WHERE enumtypid = 'workflow_status'::regtype ORDER BY enumsortorder").trim();
const enumReq = ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'PAID'];
const enumMissing = enumReq.filter(e => !enumList.includes(e));
check('workflow_status enum', enumMissing.length === 0, enumMissing.length === 0 ? 'all values present' : 'missing: ' + enumMissing.join(','));

// 10. master_status has CLOSED
const masterList = run("SELECT enumlabel FROM pg_enum WHERE enumtypid = 'master_status'::regtype ORDER BY enumsortorder").trim();
check('master_status has CLOSED', masterList.includes('CLOSED'), 'present');

// 11. Lifecycle, equipment and digest columns
const shopCols = run("SELECT column_name FROM information_schema.columns WHERE table_name='shop_drawings'").trim();
const prCols = run("SELECT column_name FROM information_schema.columns WHERE table_name='payment_requests'").trim();
const manpowerCols = run("SELECT column_name FROM information_schema.columns WHERE table_name='daily_manpower'").trim();
const workItemCols = run("SELECT column_name FROM information_schema.columns WHERE table_name='work_items'").trim();
const materialCols = run("SELECT column_name FROM information_schema.columns WHERE table_name='materials'").trim();
const baselineItemCols = run("SELECT column_name FROM information_schema.columns WHERE table_name='schedule_baseline_items'").trim();
const tailReq = {
  shop_drawings: ['as_built_status', 'as_built_at', 'as_built_by'],
  payment_requests: ['retention_status', 'retention_due_date', 'retention_released_amount', 'retention_released_at'],
  daily_manpower: ['kind', 'work_item_id'],
  work_items: ['zone_id', 'item_type', 'source_schedule_item_id', 'updated_at'],
  materials: ['procurement_status', 'po_number', 'delivered_at', 'accepted_at', 'work_item_id'],
  schedule_baseline_items: ['baseline_id', 'schedule_item_id', 'plan_start_date', 'plan_end_date', 'plan_duration_days'],
};
const tailMissing = [
  ...tailReq.shop_drawings.filter((c) => !shopCols.includes(c)).map((c) => `shop_drawings.${c}`),
  ...tailReq.payment_requests.filter((c) => !prCols.includes(c)).map((c) => `payment_requests.${c}`),
  ...tailReq.daily_manpower.filter((c) => !manpowerCols.includes(c)).map((c) => `daily_manpower.${c}`),
  ...tailReq.work_items.filter((c) => !workItemCols.includes(c)).map((c) => `work_items.${c}`),
  ...tailReq.materials.filter((c) => !materialCols.includes(c)).map((c) => `materials.${c}`),
  ...tailReq.schedule_baseline_items.filter((c) => !baselineItemCols.includes(c)).map((c) => `schedule_baseline_items.${c}`),
];
check('Lifecycle tail columns', tailMissing.length === 0, tailMissing.length === 0 ? 'all present' : 'missing: ' + tailMissing.join(','));

// 12. Foreign keys
const fkCount = run("SELECT COUNT(*) FROM information_schema.table_constraints WHERE constraint_type='FOREIGN KEY' AND table_schema='public'").trim().split('\n')[2].trim();
check('FK constraints', parseInt(fkCount) >= 20, `${fkCount} FKs`);

// 12. Indexes count
const idxCount = run("SELECT COUNT(*) FROM pg_indexes WHERE schemaname='public'").trim().split('\n')[2].trim();
check('Indexes', parseInt(idxCount) >= 50, `${idxCount} indexes`);

// 13. Audit log accepts a row. A clean install has zero audit rows — that is
// correct now that no demo seed writes entries; what matters is the table is
// writable and addressable.
const auditProbe = psqlQuery(
  `WITH ins AS (
     INSERT INTO audit_log (tenant_id, user_id, user_name, action, resource_type, resource_id)
     SELECT t.id, u.id, 'schema-probe', 'SCHEMA_PROBE', 'schema', 0
       FROM tenants t
       JOIN LATERAL (SELECT id FROM users WHERE tenant_id = t.id ORDER BY id LIMIT 1) u ON true
      ORDER BY t.id LIMIT 1
     RETURNING id
   )
   SELECT id FROM ins`,
);
check('audit_log writable', /^\d+$/.test(auditProbe), `probe id=${auditProbe}`);
if (/^\d+$/.test(auditProbe)) psqlQuery(`DELETE FROM audit_log WHERE id = ${Number(auditProbe)}`);

// 14. Sequences aligned
const seqs = run("SELECT sequence_name FROM information_schema.sequences WHERE sequence_schema='public'").trim();
check('Sequences', seqs.split('\n').length > 20, `${seqs.split('\n').length} sequences`);

// 15. Every current Drizzle migration is recorded in the checksum ledger.
const migrationDir = join(fileURLToPath(new URL('../../backend/drizzle/', import.meta.url)));
const migrationFiles = readdirSync(migrationDir).filter((name) => name.endsWith('.sql'));
const tracked = new Set(psqlQuery('SELECT filename FROM schema_migrations').split('\n').filter(Boolean));
const missingMigrations = migrationFiles.filter((name) => !tracked.has(name));
const migCount = psqlQuery('SELECT COUNT(*) FROM schema_migrations');
check(
  'Migrations tracked',
  missingMigrations.length === 0 && Number(migCount) >= migrationFiles.length,
  `${migCount} ledger rows; ${migrationFiles.length} current files${missingMigrations.length ? `; missing: ${missingMigrations.join(',')}` : ''}`,
);

// 16. Submittal v2: đủ bảng, RLS bật + force, quyền app/backup, unique bản sửa/cấp duyệt.
const submittalTables = ['submittals', 'submittal_revisions', 'submittal_reviews', 'submittal_transmittals'];
const presentSubmittal = psqlQuery(
  `SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name = ANY(ARRAY[${submittalTables.map((t) => `'${t}'`).join(',')}])`,
).split('\n').filter(Boolean);
check('submittal v2 tables', presentSubmittal.length === submittalTables.length,
  presentSubmittal.length === submittalTables.length ? 'all present' : `missing: ${submittalTables.filter((t) => !presentSubmittal.includes(t)).join(',')}`);

const rlsRows = psqlQuery(
  `SELECT relname || ':' || relrowsecurity || ':' || relforcerowsecurity FROM pg_class WHERE relname = ANY(ARRAY[${submittalTables.map((t) => `'${t}'`).join(',')}])`,
).split('\n').filter(Boolean);
check('submittal v2 RLS forced', rlsRows.length === submittalTables.length && rlsRows.every((row) => row.endsWith(':true:true')),
  rlsRows.join(' '));

const appGrants = psqlQuery(
  `SELECT table_name FROM information_schema.role_table_grants
    WHERE grantee='pmo_app' AND privilege_type='DELETE'
      AND table_name = ANY(ARRAY[${submittalTables.map((t) => `'${t}'`).join(',')}])`,
).split('\n').filter(Boolean);
check('submittal v2 app grants', appGrants.length === submittalTables.length,
  appGrants.length === submittalTables.length ? 'DELETE on all four' : `missing DELETE: ${submittalTables.filter((t) => !appGrants.includes(t)).join(',')}`);

const backupGrant = psqlQuery(
  "SELECT COUNT(*) FROM information_schema.role_table_grants WHERE grantee='pmo_backup' AND privilege_type='SELECT' AND table_name='submittals'",
);
check('submittal v2 backup grant', Number(backupGrant) === 1, `pmo_backup SELECT rows=${backupGrant}`);

const uqIndexes = psqlQuery(
  "SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND tablename IN ('submittal_revisions','submittal_reviews')",
).split('\n');
check('submittal v2 unique indexes',
  uqIndexes.some((d) => /UNIQUE.*\(submittal_id, revision_no\)/.test(d)) && uqIndexes.some((d) => /UNIQUE.*\(revision_id, level\)/.test(d)),
  'revision (submittal_id, revision_no) + review (revision_id, level)');

// 17. Thi công v2: BOQ/hoạt động/khối lượng, RLS, quyền và ràng buộc số.
const constructionTables = ['boq_items', 'activities', 'progress_entries'];
const constructionRls = psqlQuery(
  `SELECT relname || ':' || relrowsecurity || ':' || relforcerowsecurity FROM pg_class
    WHERE relname = ANY(ARRAY[${constructionTables.map((t) => `'${t}'`).join(',')}])`,
).split('\n').filter(Boolean);
check('construction v2 RLS forced',
  constructionRls.length === constructionTables.length && constructionRls.every((row) => row.endsWith(':true:true')),
  constructionRls.join(' '));

const constructionBackup = psqlQuery(
  `SELECT COUNT(*) FROM information_schema.role_table_grants
    WHERE grantee='pmo_backup' AND privilege_type='SELECT'
      AND table_name = ANY(ARRAY[${constructionTables.map((t) => `'${t}'`).join(',')}])`,
);
check('construction v2 backup grants', Number(constructionBackup) === constructionTables.length, `pmo_backup SELECT rows=${constructionBackup}`);

const constructionUq = psqlQuery(
  "SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND tablename IN ('boq_items','activities')",
).split('\n');
check('construction v2 unique codes',
  constructionUq.filter((d) => /UNIQUE.*\(project_id, code\)/.test(d)).length === 2,
  'boq_items + activities unique (project_id, code)');

const qtyCheck = psqlQuery(
  "SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'progress_entries'::regclass AND contype='c'",
).split('\n').filter(Boolean);
check('construction qty must be positive', qtyCheck.some((d) => /qty > \(?0\)?/.test(d)), qtyCheck.join(' | ').slice(0, 160));

// 18. Mua hàng & kho: MR/PO/GRN/tồn kho, RLS, quyền, view và ràng buộc.
const procurementTables = ['warehouses', 'material_requests', 'material_request_lines',
  'purchase_orders', 'purchase_order_lines', 'goods_receipts', 'goods_receipt_lines',
  'inventory_transactions'];
const procurementMissing = procurementTables.filter((t) => !tables.includes(t));
check('procurement tables', procurementMissing.length === 0,
  procurementMissing.length === 0 ? 'all present' : `missing: ${procurementMissing.join(',')}`);

const stockView = psqlQuery(
  "SELECT COALESCE((SELECT option_value FROM pg_options_to_table(c.reloptions) WHERE option_name='security_invoker'), '') FROM pg_class c WHERE c.relname='stock_balances'",
).trim();
check('stock_balances view security_invoker', stockView === 'true', `security_invoker=${stockView || '(missing)'}`);

const procurementRls = psqlQuery(
  `SELECT relname || ':' || relrowsecurity || ':' || relforcerowsecurity FROM pg_class
    WHERE relname = ANY(ARRAY[${procurementTables.map((t) => `'${t}'`).join(',')}])`,
).split('\n').filter(Boolean);
check('procurement RLS forced',
  procurementRls.length === procurementTables.length && procurementRls.every((row) => row.endsWith(':true:true')),
  procurementRls.join(' '));

const procurementBackup = psqlQuery(
  `SELECT COUNT(*) FROM information_schema.role_table_grants
    WHERE grantee='pmo_backup' AND privilege_type='SELECT'
      AND table_name = ANY(ARRAY[${procurementTables.map((t) => `'${t}'`).join(',')}, 'stock_balances'])`,
);
check('procurement backup grants', Number(procurementBackup) === procurementTables.length + 1,
  `pmo_backup SELECT rows=${procurementBackup}`);

const procurementUq = psqlQuery(
  "SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND tablename IN ('material_requests','purchase_orders','goods_receipts')",
).split('\n');
check('procurement document codes unique per project',
  procurementUq.filter((d) => /UNIQUE.*\(project_id, code\)/.test(d)).length === 3,
  'MR + PO + GRN unique (project_id, code)');

const procurementQty = psqlQuery(
  "SELECT conrelid::regclass::text || ':' || pg_get_constraintdef(oid) FROM pg_constraint WHERE contype='c' AND conrelid::regclass::text IN ('material_request_lines','purchase_order_lines','goods_receipt_lines','inventory_transactions')",
).split('\n').filter(Boolean);
check('procurement quantity constraints',
  procurementQty.some((d) => /material_request_lines:.*qty > \(?0\)?/.test(d))
  && procurementQty.some((d) => /purchase_order_lines:.*qty > \(?0\)?/.test(d))
  && procurementQty.some((d) => /inventory_transactions:.*qty_delta <> \(?0\)?/.test(d)),
  procurementQty.join(' | ').slice(0, 220));

// 19. QA/QC & AT/VS: checklist, NCR, sự cố, RLS, quyền và trigger cùng tenant.
const qualityTables = ['qa_inspection_items', 'ncrs', 'ncr_actions', 'hse_incidents', 'hse_actions'];
const qualityMissing = qualityTables.filter((t) => !tables.includes(t));
check('quality tables', qualityMissing.length === 0,
  qualityMissing.length === 0 ? 'all present' : `missing: ${qualityMissing.join(',')}`);

const qualityRls = psqlQuery(
  `SELECT relname || ':' || relrowsecurity || ':' || relforcerowsecurity FROM pg_class
    WHERE relname = ANY(ARRAY[${qualityTables.map((t) => `'${t}'`).join(',')}])`,
).split('\n').filter(Boolean);
check('quality RLS forced',
  qualityRls.length === qualityTables.length && qualityRls.every((row) => row.endsWith(':true:true')),
  qualityRls.join(' '));

const qualityBackup = psqlQuery(
  `SELECT COUNT(*) FROM information_schema.role_table_grants
    WHERE grantee='pmo_backup' AND privilege_type='SELECT'
      AND table_name = ANY(ARRAY[${qualityTables.map((t) => `'${t}'`).join(',')}])`,
);
check('quality backup grants', Number(qualityBackup) === qualityTables.length, `pmo_backup SELECT rows=${qualityBackup}`);

const qualityUq = psqlQuery(
  "SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND tablename IN ('ncrs','hse_incidents')",
).split('\n');
check('NCR + incident codes unique per project',
  qualityUq.filter((d) => /UNIQUE.*\(project_id, code\)/.test(d)).length === 2,
  'ncrs + hse_incidents unique (project_id, code)');

const qualityChecks = psqlQuery(
  "SELECT conrelid::regclass::text || ':' || pg_get_constraintdef(oid) FROM pg_constraint WHERE contype='c' AND conrelid::regclass::text IN ('ncrs','ncr_actions','hse_incidents','hse_actions','qa_inspection_items')",
).split('\n').filter(Boolean);
check('quality status/severity constraints',
  qualityChecks.some((d) => /ncrs:.*MINOR/.test(d))
  && qualityChecks.some((d) => /hse_incidents:.*lost_days >= 0/.test(d))
  && qualityChecks.some((d) => /qa_inspection_items:.*PASS/.test(d)),
  qualityChecks.join(' | ').slice(0, 220));

const qualityTriggers = psqlQuery(
  "SELECT relname || ':' || tgname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE NOT t.tgisinternal AND c.relname IN ('qa_inspection_items','ncr_actions','hse_actions') AND tgname = 'tenant_guard'",
).split('\n').filter(Boolean);
check('quality child tenant guards', qualityTriggers.length === 3, qualityTriggers.join(' '));

// 20. Nhập liệu hiện trường: dòng khối lượng gắn BOQ/progress entry, khoá dòng
// con theo báo cáo, và cột vòng đời báo cáo ngày.
const fieldCols = psqlQuery(
  `SELECT table_name || '.' || column_name FROM information_schema.columns
    WHERE table_schema='public' AND (
      (table_name='daily_work_items' AND column_name IN ('boq_item_id','activity_id','progress_entry_id','quantity','unit'))
      OR (table_name='daily_reports' AND column_name IN ('submitted_by','approved_by','approved_at','rejection_reason','voided_by','voided_at','void_reason','updated_at'))
    )`,
).split('\n').filter(Boolean);
check('field input columns', fieldCols.length === 13, `${fieldCols.length} columns: ${fieldCols.join(' ').slice(0, 220)}`);

const fieldUq = psqlQuery(
  "SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='daily_work_items' AND indexname='daily_work_items_progress_entry_uq'",
);
check('one progress entry per daily work item', /UNIQUE.*progress_entry_id/.test(fieldUq), fieldUq.slice(0, 180));

const fieldTriggers = psqlQuery(
  "SELECT tgname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE NOT t.tgisinternal AND c.relname='daily_work_items' AND tgname='daily_work_item_project_guard'",
);
check('daily work item project guard trigger', fieldTriggers.trim() === 'daily_work_item_project_guard', fieldTriggers.trim());

const fieldBackup = psqlQuery(
  "SELECT COUNT(*) FROM information_schema.role_table_grants WHERE grantee='pmo_backup' AND privilege_type='SELECT' AND table_name IN ('daily_reports','daily_work_items')",
);
check('field input backup grants', Number(fieldBackup) === 2, `pmo_backup SELECT rows=${fieldBackup}`);

// 21. Engine phê duyệt dùng chung: một instance mở cho mỗi bản ghi, một bước
// cho mỗi cấp, RLS + tenant guard, quyền đọc cho pmo_backup.
const approvalOpenUq = psqlQuery(
  "SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='approval_instances' AND indexname='approval_instances_open_uq'",
);
check('một instance PENDING cho mỗi bản ghi', /UNIQUE.*status = 'PENDING'/.test(approvalOpenUq), approvalOpenUq.slice(0, 180));

const approvalStepUq = psqlQuery(
  "SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='approval_steps' AND indexname LIKE '%instance_id%level%' LIMIT 1",
);
check('một quyết định cho mỗi cấp', /UNIQUE.*instance_id.*level/.test(approvalStepUq), approvalStepUq.slice(0, 160));

const approvalRls = psqlQuery(
  "SELECT relname FROM pg_class WHERE relname IN ('approval_instances','approval_steps') AND relrowsecurity AND relforcerowsecurity ORDER BY relname",
).split('\n').filter(Boolean);
check('approval RLS bật + force', approvalRls.length === 2, approvalRls.join(' '));

const approvalGuard = psqlQuery(
  "SELECT tgname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE NOT t.tgisinternal AND c.relname='approval_steps' AND tgname='tenant_guard'",
);
check('approval step tenant guard', approvalGuard.trim() === 'tenant_guard', approvalGuard.trim());

const approvalBackup = psqlQuery(
  "SELECT COUNT(*) FROM information_schema.role_table_grants WHERE grantee='pmo_backup' AND privilege_type='SELECT' AND table_name IN ('approval_instances','approval_steps')",
);
check('approval backup grants', Number(approvalBackup) === 2, `pmo_backup SELECT rows=${approvalBackup}`);

const approvalClosedChk = psqlQuery(
  "SELECT conname FROM pg_constraint WHERE conname='approval_instances_closed_chk'",
);
check('instance đóng phải có thời điểm đóng', approvalClosedChk.trim() === 'approval_instances_closed_chk', approvalClosedChk.trim());

// 22. Đợt P0 cc–ci + hardening ck: legal_regime, external accounts, RFI/sổ
// bản vẽ, ball-in-court, EVM khoá kỳ, correspondence, ai_decisions.
const p0Tables = ['rfis', 'drawing_sheets', 'drawing_revisions', 'project_period_closes', 'correspondences', 'correspondence_files', 'ai_decisions'];
const p0Rls = psqlQuery(
  `SELECT relname FROM pg_class WHERE relname IN (${p0Tables.map((t) => `'${t}'`).join(',')}) AND relrowsecurity AND relforcerowsecurity ORDER BY relname`,
).split('\n').filter(Boolean);
check('P0 tables RLS bật + force (7)', p0Rls.length === 7, p0Rls.join(' '));

const p0Backup = psqlQuery(
  `SELECT COUNT(*) FROM information_schema.role_table_grants WHERE grantee='pmo_backup' AND privilege_type='SELECT' AND table_name IN (${p0Tables.map((t) => `'${t}'`).join(',')})`,
);
check('P0 tables backup grants (7)', Number(p0Backup) === 7, `pmo_backup SELECT rows=${p0Backup}`);

const oneIssued = psqlQuery(
  "SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND tablename='drawing_revisions' AND indexname='drawing_revisions_one_issued_uq'",
);
check('tối đa một bản ISSUED mỗi tờ bản vẽ', /UNIQUE.*status = 'ISSUED'/.test(oneIssued), oneIssued.slice(0, 160));

const holderCols = psqlQuery(
  "SELECT count(*) FROM information_schema.columns WHERE table_name='submittals' AND column_name IN ('current_holder_id','current_holder_role','holder_since','due_at','tvgs_escalated_at')",
);
check('submittals có cột ball-in-court + tvgs riêng', Number(holderCols) === 5, `cols=${holderCols}`);

const aiDecWrite = psqlQuery(
  "SELECT COUNT(*) FROM information_schema.role_table_grants WHERE grantee='pmo_app' AND table_name='ai_decisions' AND privilege_type IN ('UPDATE','DELETE')",
);
check('ai_decisions append-only với pmo_app', Number(aiDecWrite) === 0, `write grants=${aiDecWrite}`);

const auditTrg = psqlQuery(
  "SELECT COUNT(*) FROM pg_trigger WHERE tgname IN ('audit_log_immutable_trg','audit_log_no_truncate_trg') AND tgrelid = 'public.audit_log'::regclass",
);
check('audit_log immutable triggers (9999cv)', Number(auditTrg) === 2, `triggers=${auditTrg}`);

console.log(`\n=== Schema verify: ${log.filter(l => l.ok).length}/${log.length} PASS ===\n`);
if (issues.length) {
  console.log('FAILED:', issues);
  process.exit(1);
}
