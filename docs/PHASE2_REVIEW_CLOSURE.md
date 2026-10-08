# Phase 2 review closure

2026-10-08. Phase 3 remains a plan awaiting approval. This report supersedes the deployment/performance checkpoint in the original Phase 2 implementation report; earlier receipts remain historical evidence.

## Live-evaluation reconciliation

All retained 32-question runs are listed below. Times use Asia/Ho_Chi_Minh. For the first three, the retained scratch database creation time is the closest recorded run timestamp, not an exact per-question start. Earlier runs did not retain a full source hash; NOT_RECORDED is a traceability gap, not a reconstructed version.

| Run | Date (Asia/Ho_Chi_Minh) | Code version | Validated /32 | Fallbacks | Unattempted | Failure causes |
| --- | --- | --- | ---: | ---: | ---: | --- |
| P1-initial | 2026-10-08 06:34:34 | NOT_RECORDED | 0 | 1 | 31 | ["AI_TIMEOUT"] |
| P1-diagnostic-rerun | 2026-10-08 07:26:19 | NOT_RECORDED | 3 | 1 | 28 | ["AI_TIMEOUT"] |
| P1-diagnostic-final | 2026-10-08 07:32:26 | NOT_RECORDED | 4 | 1 | 27 | ["AI_RATE_LIMITED"] |
| P2-prehistory | 2026-10-08 07:48:00 | NOT_RECORDED | 26 | 6 | 0 | {"AI_TIMEOUT":6} |
| P2-history-first | 2026-10-08 11:18:41 | partial SHA256 889ec38b73bbe26045552843d360c8b71703eb6eb788f95d14623bd4a247de54 | 31 | 1 | 0 | {"AI_TIMEOUT":1} |
| P2-history-resume | 2026-10-08 11:27:16 | partial SHA256 889ec38b73bbe26045552843d360c8b71703eb6eb788f95d14623bd4a247de54 | 32 | 0 | 0 | {} |

The partial hash covers the five files in `artifacts/phase2/live-current-manifest.json`, not the complete code tree. The inventory records original artifact paths and version limits in `artifacts/phase2-review/live-run-inventory.json`.

26/32 and 32/32 describe different checkpoints. The pre-history run had six timeout fallbacks and one additional rate-limited request that succeeded on retry (33 attempts). The later history-aware run used an updated SQL oracle containing source-event history: 31 answers validated on the first pass, one timed out. Resume retried only case 08 and preserved the other 31 validated results under the same oracle signature, producing 32/32 cumulatively from 33 requests. This is not a fresh 32-question all-success run. Upstream variability and fixture changes prevent attributing the difference solely to a code improvement.

Separate diagnostics are not evaluation runs: the 07:22:38 probe produced 7 ANSWER / 3 BLOCKED across 10 calls; the 07:23:44 prompt ablation produced 2 ANSWER / 2 BLOCKED across four calls. Duplicate/alias artifacts are not additional runs. A pre-question setup abort has no retained timestamp/hash and scored zero questions. The accepted live run predates the payload/fingerprint/backup fixes in this review; no new live-provider run is claimed under the final source hash.

## Payload and measured performance

The deterministic metrics service remains shared by UI and AI. The dashboard now receives a compact summary and loads project details, department/activity metadata, individual scope metrics, data-quality rows and source evidence on demand. Lists/evidence are paged (25 default, 100 maximum). Values, provenance/confidence, formula and source counts remain available. Fingerprint-bound evidence rejects stale inputs with 409; work items, departments and holidays now invalidate the metric cache. Full diagnostic metrics remain explicitly available.

Paired measurements use the same 864-activity demo snapshot in scratch databases, without competing tests:

| Measure | Before | After |
| --- | ---: | ---: |
| Initial metrics body | 21,535,552 bytes | 8,478 bytes |
| API cold | 1,096 ms | 452 ms |
| API warm samples | 723 / 743 ms | 69 / 68 ms |
| Browser visible metrics | 1,497 ms | 335 ms |

Initial bytes fell 99.96%; visible load fell 77.64%. These are measured samples, not an SLA. Evidence: `artifacts/phase2/dashboard-payload-{before,after}.json` and `artifacts/phase2-review/profile-{before,after}.log`. The old-behavior regression body was 21,558,774 bytes in its independently created fixture; it is not the paired benchmark body.

## Red then green and final regression gate

The five new payload regressions each failed on the saved pre-change source and passed after the fix: bounded/deferred summary, bounded activity/quality pages, evidence equality and stale-version rejection, calendar fingerprint invalidation, and actual browser lazy loading/pagination. Receipts: `payload-before.json` / `payload-after.json`.

A real backup attempt exposed missing SELECT privileges for the Phase 1 sequences. The new backup-grants regression failed on old migration behavior and passed after new checksum-tracked `9999ba_backup_sequences.sql` (rank 54). It changes privileges only; no business rows, tables or RLS policies change. The applied Phase 0/1/2 migration files were not edited. The failed initial dump is not a valid backup. Receipts: `backup-grants-before.json` / `backup-grants-after.json`, `deployment-initial.json`.

The final pass also caught a teardown race: `pg.Pool.end()` completed before idle socket shutdown, allowing DROP DATABASE WITH (FORCE) to terminate a still-closing client. The upgrade assertions passed but the process failed. The scratch helper now awaits the client end events before dropping the database. The diagnostic failed before and exited successfully after; final suite results count process exit as well as assertions. Receipts: `upgrade-diagnostic.log`, `upgrade-diagnostic-fixed.log`, `regressions-before-teardown-fix.json`.

The final sequential gate is **PASS: 140 groups in 9 suites**, with the source manifest unchanged before/after. Git HEAD is `7bd1e1f715b59998ed49230c6f629efe4b32c873`; the working tree contains uncommitted changes, so HEAD alone does not identify tested code. The implementation/test/operator source SHA256 is `c9d6648df33b0a897d5ce375e03758f07268f309907040fc4f41f68c3114c63b` (569 files; manifest in `final-code-version.json`; generated artifacts, builds, private configuration and docs are excluded). No commit or push was performed.

| Suite | Groups | Result |
| --- | ---: | --- |
| phase0-controls | 30 | PASS |
| phase1-metrics | 59 | PASS |
| phase1-live-routing | 3 | PASS |
| phase2-history | 31 | PASS |
| phase2-upgrade | 3 | PASS |
| phase2-dashboard | 4 | PASS |
| phase2-live-runner | 4 | PASS |
| phase2-payload | 5 | PASS |
| phase2-backup-grants | 1 | PASS |

Receipt: `artifacts/phase2-review/final-regressions.json`. The mock Q&A tests validate current-source deterministic values/schema/citations/fallbacks; they do not claim a new live-provider pass. Backend and frontend lint exited successfully (frontend warnings retained in the log); the browser suites rebuild the frontend.

## Restore-tested backup and local deployment

**PASS**. The API/watchdog were quiesced before backup; PostgreSQL remained running. A permission-only preflight repaired SELECT on `activity_metric_inputs_id_seq` and `manual_productivity_norms_id_seq`. The preflight initially hit PostgreSQL predicate reordering on a non-sequence; a MATERIALIZED sequence list fixes the cause, and the final full gate was rerun afterward. No business data changed in the preflight.

Backup: `/home/vutun/pmo_project_procore/data/backups/pmo-before-phase2-20261008051824797.dump`, 19,654,292 bytes, SHA256 `5b97f659381e7e596466d2114867a04a66eca5b6116dce4c762242d525eaf9e5`. This is the successful restore-tested backup; the earlier zero-byte failed dump is invalid.

The actual dump was restored into `pmo_phase2_restore_20261008051824797`. Every pre-existing public table matched row count and a sorted-content SHA256 before migration. The restored-copy migration and API login/metrics/norm/history/snapshot rehearsal passed. Local deployment then applied only `9999az_phase2_history.sql` and `9999ba_backup_sequences.sql` (65 existing migrations skipped). Every pre-existing table except the intentionally extended migration ledger retained the same count/content hash. New history tables have FORCE RLS and backup SELECT grants. All four projects received four-pillar, integrity-checked snapshots, with completeness UNKNOWN and certification owners unset. The 28 NULL headcounts remain NULL.

The restored scratch database was dropped. Local API readiness returned 200 and the watchdog timer was restarted. Receipts: `deployment.json`, `migration-restored-copy.log`, `migration-local.log`, `rehearsal-server.log`. No demo seeds or business fixtures were loaded locally.

## Real local browser smoke

**PASS: 8/8 checks** on the deployed local database, with no business fixtures or norm writes. The selected project contains 864 activities and is declared UNKNOWN, not certified full-client data. Three authorized projects appear in coverage (including closed-project access checks); a fourth stored project is outside this user’s returned project scope. Migration snapshots cover all four stored projects. No coverage or certification claim was invented.

| Check | Result | Observed time / behavior |
| --- | --- | --- |
| Readiness | PASS | `/api/ready` 200 |
| Login | PASS | 275 ms; three authorized projects |
| Dashboard | PASS | 942 ms cold / 350 ms warm navigation to visible metrics; 8,478-byte summary |
| Assistant / retained cited answer | PASS (fallback) | 17,696 ms; AI_TIMEOUT; validated deterministic answer, inline fallback and retained evidence verified |
| Manual norms | PASS | 353 ms including VI/EN check; zero recorded norm versions, no values invented |
| History / immutable snapshot | PASS | 2,344 ms including dashboard navigation and snapshot expansion; four pillars, version 1, UNKNOWN, owner unset |
| Authorized project coverage | PASS | Every authorized project reported UNKNOWN, owner unset |
| Logout | PASS | API 200 |

The Assistant smoke is **BLOCKED for a model-generated answer** due to AI_TIMEOUT; it is a PASS for validated fallback behavior. It does not supersede the historical cumulative live evaluation. A fresh 32-question live run on this final hash was **SKIPPED**, because this review requested reconciliation rather than another provider evaluation. Quota/latency remains a provider availability risk.

Current local manpower reconciliation is 1 unambiguous / 0 ambiguous / 0 unconvertible plan record; the report separately labels the Phase 0 reference as DEMO_SNAPSHOT. That reference must not be represented as the full client dataset. The migration independently verified that all 28 NULL daily headcounts remain NULL. Missing productivity/headcount inputs and the empty norm table remain unavailable.

Receipts: `artifacts/phase2-review/local-smoke.json` / `local-smoke.log`. Screenshots and actual database backups are private under ignored `data/backups/`; they are not committed. Final checks after smoke: API, DB and watchdog timer active; readiness 200; source SHA unchanged; `git diff --check` passed.

## Remaining limits and Phase 3 gate

- Historical full code versions cannot be recovered from the retained evaluation artifacts. Later runs identify only a partial manifest. This is an explicitly unresolved traceability limit.
- The accepted live 32/32 result is cumulative, predates this final review hash, and does not establish continuous free-provider availability. The real local Assistant smoke used a correct deterministic timeout fallback.
- UNKNOWN local coverage, unsigned/missing business inputs, zero manual norm versions and 28 missing headcounts prevent certified staffing/recovery calculations. Owners remain unset.
- Full source evidence and four-pillar snapshots still cost storage and deferred read time. Pagination removes the initial 21.5 MB response; it does not remove evidence or establish a long-run storage/retention policy.
- The source working tree is uncommitted. The manifest identifies the tested implementation; HEAD alone does not. No deployment beyond this authorized local instance occurred.

The [Phase 3 plan](PHASE3_PLAN.md) lists proposed files, new checksum migration `9999bb_phase3_schedule_planner.sql` (tentative rank 55), scratch red/green tests, and five questions with defaults. It reuses governed scenario/approval/history flows and deterministic CPM, quantities and approved norms; the model only explains/drafts notices. No Phase 3 implementation or migration was created. Wait for the owner's “go.”
