// Migration runner with ledger — each drizzle/*.sql applies exactly once.
// Ledger table: schema_migrations(filename PK, checksum, applied_at).
//   - already applied + same checksum → skip
//   - already applied + different checksum → THROW (schema drift, fail loud)
//   - not applied → apply + record (apply failure is never recorded)
// New migration files are picked up automatically; explicit ordering only
// where FKs demand it (9999 issues before 9998 directives; tenant RLS 9999b/c
// AFTER every table exists — policies on missing tables fail fresh inits;
// 9999d schedule_links likewise needs construction_schedule_items + helpers;
// 9999e scenarios needs schedule_links + the same).
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export function orderedMigrationFiles(files) {
  const rank = (f) => (f === '9999_add_issues_table.sql' ? 1 : f === '9998_align_schema_with_routes.sql' ? 2 : f === '9999b_tenant_rls.sql' ? 3 : f === '9999c_fix_rls_hatch.sql' ? 4 : f === '9999d_schedule_links.sql' ? 5 : f === '9999e_schedule_scenarios.sql' ? 6 : f === '9999f_site_holidays.sql' ? 7 : f === '9999g_ai_foundation.sql' ? 8 : f === '9999h_app_role.sql' ? 9 : f === '9999i_password_flag.sql' ? 10 : f === '9999j_erp_push.sql' ? 11 : f === '9999k_nested_departments.sql' ? 12 : f === '9999l_erp_connectors.sql' ? 13 : f === '9999m_erp_nullable.sql' ? 14 : f === '9999n_openrouter_provider.sql' ? 15 : f === '9999o_embed_2048.sql' ? 16 : f === '9999p_pillar_gates.sql' ? 17 : f === '9999q_pillar_scenarios.sql' ? 18 : f === '9999r_health_thresholds.sql' ? 19 : f === '9999s_ctl01_scenario.sql' ? 20 : f === '9999t_manpower_plans.sql' ? 21 : f === '9999u_mfa.sql' ? 22 : f === '9999v_perf_indexes.sql' ? 23 : f === '9999w_task10_trust.sql' ? 24 : f === '9999x_task10_colwidth.sql' ? 25 : f === '9999y_sched_uq_levels.sql' ? 26 : f === '9999z_ctl02_scenario.sql' ? 27 : f === '9999aa_manpower_equipment.sql' ? 28 : f === '9999ab_pay_idempotency.sql' ? 29 : f === '9999ac_qa_inspections.sql' ? 30 : f === '9999ad_equipment_actuals.sql' ? 31 : f === '9999ae_attention_digest.sql' ? 32 : f === '9999af_lifecycle_tails.sql' ? 33 : f === '9999ag_file_upload_owner.sql' ? 34 : f === '9999ah_technical_role.sql' ? 35 : f === '9999ai_official_baselines.sql' ? 36 : f === '9999aj_work_items.sql' ? 37 : f === '9999ak_material_lifecycle.sql' ? 38 : f === '9999al_baseline_scenario_fk.sql' ? 39 : f === '9999am_space_bunny_fallback.sql' ? 40 : f === '9999an_work_item_productivity.sql' ? 41 : f === '9999ao_ai_embeddings_tenant_uq.sql' ? 42 : f === '9999ap_upsert_unique_indexes.sql' ? 43 : f === '9999aq_refresh_token_family.sql' ? 44 : f === '9999ar_refresh_family_index.sql' ? 45 : f === '9999as_rls_hatch_helpers.sql' ? 46 : f === '9999at_generic_sheets_upload.sql' ? 47 : f === '9999au_submittal_revision_uq.sql' ? 48 : f === '9999av_demo_date_rebase.sql' ? 49 : f === '9999aw_ai_operations.sql' ? 50 : f === '9999ax_phase0_controls.sql' ? 51 : f === '9999ay_phase1_metrics.sql' ? 52 : f === '9999az_phase2_history.sql' ? 53 : f === '9999ba_backup_sequences.sql' ? 54 : f === '9999bb_planner_drafts.sql' ? 55 : f === '9999bc_suspensions.sql' ? 56 : f === '9999bd_resume_resources.sql' ? 57 : f === '9999be_data_readiness.sql' ? 58 : f === '9999bf_ai_answer_jobs.sql' ? 59 : f === '9999bg_tenant_ai_credentials.sql' ? 60 : f === '9999bh_planner_decision_sets.sql' ? 61 : f === '9999bi_master_code_active_uq.sql' ? 62 : f === '9999bj_submittals_v2.sql' ? 63 : f === '9999bk_submittal_required_levels.sql' ? 64 : f === '9999bl_construction_progress.sql' ? 65 : f === '9999bm_drop_demo_date_rebase.sql' ? 66 : f === '9999bn_procurement.sql' ? 67 : f === '9999bo_quality_hse.sql' ? 68 : f === '9999bp_health_ncr_open.sql' ? 69 : f === '9999bq_field_input.sql' ? 70 : f === '9999br_approval_engine.sql' ? 71 : f === '9999bs_ncr_from_inspection.sql' ? 72 : f === '9999bt_approval_chain_fk.sql' ? 73 : f === '9999bu_db_hardening.sql' ? 74 : f === '9999bv_daily_reports_partial_uq.sql' ? 75 : f === '9999bw_submittal_escalation.sql' ? 76 : f === '9999bx_daily_reports_uq_null_safe.sql' ? 77 : f === '9999by_payments_paid_at_timestamptz.sql' ? 78 : f === '9999bz_workers_teams_tenant_fk.sql' ? 79 : f === '9999ca_daily_reports_status_not_null.sql' ? 80 : f === '9999cb_payments_idem_project_uq.sql' ? 81 : f === '9999cc_contract_legal_regime.sql' ? 82 : f === '9999cd_external_accounts.sql' ? 83 : f === '9999ce_rfi_drawing_register.sql' ? 84 : f === '9999cf_ball_in_court.sql' ? 85 : f === '9999cg_evm_period_close.sql' ? 86 : f === '9999ch_correspondence.sql' ? 87 : f === '9999ci_ai_decisions.sql' ? 88 : f === '9999cj_payment_created_by.sql' ? 89 : f === '9999ck_audit_hardening.sql' ? 90 : f === '9999cl_advance_cap.sql' ? 91 : f === '9999cm_rfi_void_reason.sql' ? 92 : f === '9999cn_contract_end_date.sql' ? 93 : f === '9999co_baseline_items_v2.sql' ? 94 : f === '9999cp_legal_templates.sql' ? 95 : f === '9999cq_zone_polygon.sql' ? 96 : f === '9999cr_fix_drawing_guard_legal_ck.sql' ? 97 : f === '9999cs_submittal_upload_fk_indexes.sql' ? 98 : f === '9999ct_report_schedules.sql' ? 99 : f === '9999cu_fk_indexes2.sql' ? 100 : f === '9999cv_audit_log_immutable.sql' ? 101 : 0);
  // A 9999xx mới mà quên thêm vào chuỗi rank sẽ rơi rank 0 và chạy TRƯỚC cả
  // migration nền 0000_* — lỗi thầm lặng nguy hiểm nhất. File 0000_* hợp lệ
  // rank 0; 9999_add_issues_table.sql và 9998_* có rank tường minh.
  const unranked = files.filter((f) => /^9999[a-z]{2}_/.test(f) && rank(f) === 0);
  if (unranked.length) {
    throw new Error(`Migration chưa có rank trong orderedMigrationFiles: ${unranked.join(', ')} — thêm rank tường minh (rank 0 sẽ chạy trước migration nền 0000_*)`);
  }
  return [...files].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
}

export function checksumOf(content) {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

// Repairs that must run BEFORE a migration is applied, keyed by filename.
// Only invoked when the file is NOT yet in the ledger (never on an already
// applied database, never during pre-ledger adoption), and each repair must be
// idempotent: a failed apply retries the repair on the next boot.
const PRE_MIGRATION_REPAIRS = {
  // 9999o widens embedding 1536 -> 2048. Postgres must cast every existing row
  // and the column is NOT NULL, so one old-dimension row aborts the ALTER with
  // "expected 2048 dimensions, not 1536" and boot dies. Embeddings are derived
  // data: lib/ai/retrieval.js re-embeds from source text and already deletes
  // rows of other models when backfilling, so dropping them is safe.
  '9999o_embed_2048.sql': async (db) => {
    const row = await db.prepare('SELECT count(*)::int AS n FROM ai_embeddings').getAsync();
    if (row?.n > 0) {
      await db.exec('DELETE FROM ai_embeddings');
      console.log(`  repair: deleted ${row.n} stale embedding(s) before 9999o (vector 1536 -> 2048)`);
    }
  },
};

// Canary cho adoption: một object đại diện cho migration CUỐI. Database trước
// ledger chỉ được adopt khi nó thật sự có schema của migration cuối; thiếu canary
// nghĩa là DB có thể cũ hơn danh sách file, và adopt sẽ ghi "đã chạy" cho
// migration chưa từng chạy. CẬP NHẬT khi thêm migration mới.
const ADOPTION_CANARY = {
  // Nhiều chứng nhân, không phải một: FK ghép của 9999bz, paid_at timestamptz
  // của 9999by, status NOT NULL của 9999ca VÀ index idempotency theo project của
  // 9999cb (migration cuối). Giữ paid_at vì `p3-ledger.mjs` mô phỏng "DB cũ hơn
  // danh sách file" bằng cách đổi ngược đúng kiểu cột đó rồi xoá ledger; canary
  // chỉ kiểm FK mới sẽ adopt nhầm DB đó. Thừa một điều kiện chỉ làm adoption
  // khắt khe hơn, không bao giờ đánh dấu nhầm file chưa chạy.
  sql: `SELECT 1 AS ok
        WHERE EXISTS (SELECT 1 FROM pg_constraint
                       WHERE conname = 'workers_team_tenant_fk' AND contype = 'f')
          AND EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'paid_at'
                         AND data_type = 'timestamp with time zone')
          AND EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema = 'public' AND table_name = 'daily_reports' AND column_name = 'status'
                         AND is_nullable = 'NO')
          AND EXISTS (SELECT 1 FROM pg_indexes
                       WHERE schemaname = 'public' AND tablename = 'payments'
                         AND indexname = 'payments_idem_project_uq')
          AND NOT EXISTS (SELECT 1 FROM pg_indexes
                       WHERE schemaname = 'public' AND tablename = 'payments'
                         AND indexname = 'payments_idem_uq')
          AND EXISTS (SELECT 1 FROM information_schema.tables
                       WHERE table_schema = 'public' AND table_name = 'drawing_sheets')
          AND EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema = 'public' AND table_name = 'submittals' AND column_name = 'current_holder_role')
          AND EXISTS (SELECT 1 FROM information_schema.tables
                       WHERE table_schema = 'public' AND table_name = 'project_period_closes')
          AND EXISTS (SELECT 1 FROM information_schema.tables
                       WHERE table_schema = 'public' AND table_name = 'correspondences')
          AND EXISTS (SELECT 1 FROM information_schema.tables
                       WHERE table_schema = 'public' AND table_name = 'ai_decisions')
          AND EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema = 'public' AND table_name = 'submittals' AND column_name = 'tvgs_escalated_at')
          AND EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema = 'public' AND table_name = 'contracts' AND column_name = 'legal_regime')
          AND EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'expires_at')
          AND EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema = 'public' AND table_name = 'payment_requests' AND column_name = 'kind')
          AND EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema = 'public' AND table_name = 'rfis' AND column_name = 'void_reason')
          AND EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema = 'public' AND table_name = 'contracts' AND column_name = 'end_date')
          AND EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema = 'public' AND table_name = 'schedule_baseline_items' AND column_name = 'item_source')
          AND EXISTS (SELECT 1 FROM information_schema.tables
                       WHERE table_schema = 'public' AND table_name = 'legal_templates')
          AND EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema = 'public' AND table_name = 'zones' AND column_name = 'polygon')
          AND EXISTS (SELECT 1 FROM pg_constraint
                       WHERE conname = 'legal_templates_active_opinion_ck')
          AND EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema = 'public' AND table_name = 'submittals' AND column_name = 'upload_id')
          AND EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'submittals_upload_idx')
          AND EXISTS (SELECT 1 FROM information_schema.tables
                       WHERE table_schema = 'public' AND table_name = 'report_schedules')
          AND EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = 'submittals_zone_idx')
          AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_log_immutable_trg')`,
  describe: 'workers_team_tenant_fk + payments.paid_at timestamptz + daily_reports.status NOT NULL + payments_idem_project_uq + contracts.legal_regime (9999cc) + users.expires_at (9999cd) + drawing_sheets (9999ce) + submittals.current_holder_role (9999cf) + project_period_closes (9999cg) + correspondences (9999ch) + ai_decisions (9999ci) + submittals.tvgs_escalated_at (9999ck) + payment_requests.kind (9999cl) + rfis.void_reason (9999cm) + contracts.end_date (9999cn_contract_end_date.sql) + schedule_baseline_items.item_source (9999co_baseline_items_v2.sql) + legal_templates (9999cp_legal_templates.sql) + zones.polygon (9999cq_zone_polygon.sql) + drawing guard/legal opinion ck (9999cr_fix_drawing_guard_legal_ck.sql) + submittal upload_id/FK indexes (9999cs_submittal_upload_fk_indexes.sql) + report_schedules (9999ct_report_schedules.sql) + FK indexes dot 2 (9999cu_fk_indexes2.sql) + immutable audit_log trigger (9999cv_audit_log_immutable.sql)',
};

// Cấp quyền đọc cho role sao lưu sau MỖI lượt migrate. `ALTER DEFAULT PRIVILEGES`
// không phủ object do role khác tạo (migration chạy bằng pmo_user, script cấp
// role thường chạy bằng user deploy), nên bảng mới sẽ không đọc được bởi pg_dump.
// Không có role thì bỏ qua; lỗi cấp quyền chỉ cảnh báo, không chặn boot (giống
// hành vi cũ ở init.js).
async function grantBackupRead(db) {
  try {
    const hasRole = await db.prepare(`SELECT 1 AS ok FROM pg_roles WHERE rolname = 'pmo_backup'`).getAsync();
    if (!hasRole?.ok) return false;
    await db.exec('GRANT SELECT ON ALL TABLES IN SCHEMA public TO pmo_backup');
    await db.exec('GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO pmo_backup');
    return true;
  } catch (e) {
    console.error(`⚠ cấp quyền pmo_backup thất bại (không chặn boot): ${e.message}`);
    return false;
  }
}

async function runMigrationsInner(db, drizzleDir, lockClient) {
  // pgvector (v0.7.0 AI layer) must exist before any migration referencing the
  // `vector` type. Installing an UNTRUSTED extension needs a superuser, so this
  // only ever succeeds for superusers (compose bootstrap, DBA shells) or on
  // databases inheriting template1 (which carries vector since the v0.7.0
  // provisioning). Everyone else gets a loud remediation error — never a
  // half-vector schema. Note: superusers BYPASS RLS even under FORCE, so the
  // app role must stay NON-superuser or all tenant isolation silently dies.
  try {
    await db.exec(`CREATE EXTENSION IF NOT EXISTS vector`);
    await db.exec(`CREATE EXTENSION IF NOT EXISTS pg_trgm`); // ERP vendor matching (trusted)
  } catch (e) {
    const has = await db.prepare(`SELECT 1 FROM pg_extension WHERE extname = 'vector'`).getAsync().catch(() => null);
    if (!has) {
      throw new Error(
        `pgvector extension missing and cannot install (needs superuser): install the pgvector package, then as a superuser run CREATE EXTENSION vector on this database (or into template1 for fresh DBs). Original: ${e.message}`
      );
    }
  }
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    filename TEXT PRIMARY KEY,
    checksum TEXT NOT NULL,
    applied_at TIMESTAMPTZ DEFAULT now() NOT NULL
  )`);
  const applied = new Map(
    (await db.prepare('SELECT filename, checksum FROM schema_migrations').allAsync())
      .map((r) => [r.filename, r.checksum])
  );
  const files = orderedMigrationFiles(readdirSync(drizzleDir).filter((f) => f.endsWith('.sql')));
  // Adoption: pre-ledger databases already have the schema but no ledger rows.
  // Record current files as applied WITHOUT re-running them (re-running would
  // crash on plain CREATE TABLE). From here on, checksums guard every boot.
  if (applied.size === 0) {
    const hasSchema = await db.prepare(
      `SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'tenants')`
    ).getAsync();
    if (hasSchema?.exists) {
      // Không ghi ledger mù: chỉ adopt khi canary của migration cuối có mặt,
      // hoặc người vận hành chủ động cho phép bằng ALLOW_LEDGER_ADOPTION=1.
      const canary = await db.prepare(ADOPTION_CANARY.sql).getAsync();
      if (!canary && process.env.ALLOW_LEDGER_ADOPTION !== '1') {
        throw new Error(
          `Từ chối adopt ledger: database đã có bảng 'tenants' nhưng thiếu canary ${ADOPTION_CANARY.describe}. `
          + `Adopt sẽ đánh dấu ${files.length} migration là đã chạy dù schema có thể cũ hơn — sai lệch vĩnh viễn. `
          + `Hãy chạy migration thật (trên bản sao lưu) trước; nếu đã chắc schema hiện tại là mới nhất, chạy lại với ALLOW_LEDGER_ADOPTION=1.`,
        );
      }
      // Adoption ghi ledger trong MỘT transaction: crash giữa chừng không
      // để lại ledger nửa vời (một phần file đã đánh dấu đã chạy).
      await lockClient.query('BEGIN');
      try {
        for (const f of files) {
          const sql = readFileSync(join(drizzleDir, f), 'utf8');
          await lockClient.query('INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)', [f, checksumOf(sql)]);
        }
        await lockClient.query('COMMIT');
      } catch (e) {
        await lockClient.query('ROLLBACK').catch(() => {});
        throw e;
      }
      console.log(`  Adopted ${files.length} pre-ledger migration(s) into the ledger${canary ? '' : ' (ALLOW_LEDGER_ADOPTION=1)'}`);
      await grantBackupRead(db);
      return { ran: 0, skipped: files.length, total: files.length };
    }
  }
  let ran = 0, skipped = 0;
  for (const f of files) {
    const sql = readFileSync(join(drizzleDir, f), 'utf8');
    // SQL has no // comments — a stray one fails at apply time with a cryptic
    // error. Fail here instead, naming the file and line (3 strikes in v0.9.0).
    const badLine = sql.split('\n').findIndex((l) => /^\s*\/\//.test(l));
    if (badLine >= 0) {
      throw new Error(`Bad SQL comment in ${f}:${badLine + 1} — use -- not //`);
    }
    const sum = checksumOf(sql);
    if (applied.has(f)) {
      if (applied.get(f) !== sum) {
        throw new Error(`Schema drift: ${f} changed since it was applied (checksum mismatch). Refusing to boot.`);
      }
      skipped++;
      continue;
    }
    // Unapplied file: run its repair first (no-op when there is nothing to fix).
    const repair = PRE_MIGRATION_REPAIRS[f];
    if (repair) await repair(db);
    // File + dòng ledger trong cùng transaction trên connection giữ khoá:
    // crash giữa chừng rollback cả hai, không còn cửa sổ "DDL đã chạy mà
    // ledger chưa ghi" (vòng 5 §11.13). Lỗi -> init abort như cũ.
    await lockClient.query('BEGIN');
    try {
      await lockClient.query(sql);
      await lockClient.query('INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)', [f, sum]);
      await lockClient.query('COMMIT');
    } catch (e) {
      await lockClient.query('ROLLBACK').catch(() => {});
      throw e;
    }
    console.log(`  Applied ${f}`);
    ran++;
  }
  await grantBackupRead(db);
  return { ran, skipped, total: files.length };
}

// Bọc migrate trong advisory lock cấp session: hai init chạy đồng thời (hai
// instance cùng boot một DB) không còn đua nhau áp cùng một file. Lock được
// giữ trên connection riêng suốt quá trình; unlock/release ở finally.
export async function runMigrations(db, drizzleDir) {
  const client = await db.getPool().connect();
  try {
    await client.query("SELECT pg_advisory_lock(hashtext('pmo_schema_migrations'))");
    return await runMigrationsInner(db, drizzleDir, client);
  } finally {
    await client.query("SELECT pg_advisory_unlock(hashtext('pmo_schema_migrations'))").catch(() => {});
    client.release();
  }
}
