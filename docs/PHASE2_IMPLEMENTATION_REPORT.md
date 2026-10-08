# Phase 2 implementation and review evidence

2026-10-08, Asia/Ho_Chi_Minh. **Historical pre-deployment checkpoint.** The later review closure, final source hash, payload measurements and local activation evidence are recorded in [PHASE2_REVIEW_CLOSURE.md](PHASE2_REVIEW_CLOSURE.md). Phase 3 has not started.

Phase 2 adds append-only source/decision history, immutable baseline versions, four-pillar snapshots, retained cited answers, and a VI/EN history panel. Missing business inputs remain unavailable or explicitly assumed. Certification owners remain unset.

## Acceptance results

| Item | Result | Evidence and limits |
| --- | --- | --- |
| Dashboard prerequisite: profile and improve before history work | PASS | Original fixes were measured before history implementation; final measurement below includes history. Same 864-activity demo snapshot, scratch DB. |
| Source/decision capture, actor, correlation, import/COPY, rollback | PASS | 31 history regression groups, including raw SQL and COPY, child-parent resolution, exclusions, and transaction rollback. |
| Four pillars, source revisions, versioned snapshots, completeness | PASS | Immutable snapshots include construction, shop drawings, materials, and payments; all authorized projects are covered by the coverage API. |
| Old snapshot after later schema change | PASS | Saved version-1 payload/hash survives added source and snapshot-table columns. Reader does not recalculate it. |
| Immutable baseline authority and restore as a new version | PASS | Changing the mutable legacy baseline copy cannot change restored values; archive mutation is rejected. |
| Tenant isolation, permissions, populated backup/restore | PASS | App-role cross-tenant reads blocked; restricted roles cannot read all-pillar financial history; actual pmo_backup dump restores counts and hashes. |
| Existing dashboard/audit history UI, VI/EN, pagination | PASS | Browser test reads snapshot and switches language; history is lazy and API pagination is bounded. |
| Throttled, resumable evaluation runner | PASS | Four regressions cover rate limits, resume, changed-oracle rejection, unverified results, and stale-runner recovery. |
| Live answer validation | PASS 32/32 after resume | First pass: 31/32 and one AI_TIMEOUT with validated fallback. Actual resume retries only case 08 and validates it. |
| Phase 0 focused full regression set | PASS 30/30 | Includes authority, self-approval, stale fingerprint, compression, planner control, manpower and five legacy suites. |
| Phase 1 focused full regression set | PASS 59/59 | Includes 32 mock SQL-oracle questions, UI, unavailable/provenance rules, CPM, work-item and AI transport suites. |
| Build and lint | PASS | Frontend build and both workspace lint commands succeed. Frontend hook warnings and build chunk-size warning remain; lint is not warning-free. |
| Deployment, production/client-data tests, full repository suite | SKIPPED | Deployment awaits review. Tests used scratch DBs only. This report does not claim all repository e2e suites were run. |

[Machine-readable results](../artifacts/phase2/evidence-report.json), [complete red/green matrix](../artifacts/phase2/regression-matrix.md), [history contract](PHASE2_HISTORY_CONTRACT.md).

## Dashboard measurements

The previous 32.7s smoke duration included additional reads/screenshots. The comparable benchmark starts navigation and stops when deterministic dashboard metrics become visible. Each run uses the realistic 864-activity demo snapshot on a scratch database; it is not full client data or a production percentile benchmark.

| Measurement | Before | Final Phase 2 |
| --- | ---: | ---: |
| Dashboard visible | 18,586 ms | 1,686 ms |
| Median of three metrics API reads | 5,985 ms | 682 ms |
| First metrics response | 6,223 ms | 1,141 ms |
| Serialized metrics response | 114,951,078 bytes | 21,535,552 bytes |
| Collapsed metrics DOM descendants | 348,748 | 164 |

Visible time improved **90.9%** in these point measurements. The final run was performed without other regression suites running. Earlier isolated verification before history was 3,202 ms. Timing varies; these are measured samples, not a p95 claim.

The largest SQL query was the existing work-item join with COUNT(DISTINCT) across drawings, materials, and requests: 143.5 ms in the saved before profile, 438.0 ms in the final profile. Final history-change and source-revision queries were below 50 ms. The original multi-second bottleneck was dominated by repeated evidence serialization and rendering, not a query requiring a speculative index.

Changes: a bounded five-second UI metrics cache keyed by tenant/project/user/visible modules/date/source generation; fresh bypass; permission checks before reads; lazy activity/department/evidence panels; and removal of project-wide financial or change citations from unrelated activity metrics. AI/approval fingerprints remain fresh. Source generation uses count plus max revision so out-of-order commits invalidate cached reads. New history lookup indexes belong to the history migration.

[Before profile](../artifacts/phase2/dashboard-before.json), [final profile](../artifacts/phase2/dashboard-final.json), [before SQL timings](../artifacts/phase2/before-queries.jsonl), [final SQL timings](../artifacts/phase2/final-queries.jsonl). The 21.5 MB response remains a scaling risk; paging activity metrics is a later improvement, not a claimed fix here.

## Red then green

**42 new regression groups** have failing old-behavior evidence and passing fixed-behavior evidence: dashboard 4, history 31, upgrade/backup 3, runner 4. The matrix names every group.

The original saved Phase 1 source produced the dashboard, first 30 history, upgrade, and runner red results before fixes. The rerunnable `scripts/prove-phase2-citation-regression.mjs` check for the last history regression reproduces the immediately preceding implementation's unscoped activity-change citations by reverting that exact expression in an isolated source copy. It fails there and passes with scoped citations; the other 30 groups still pass in that controlled run. This additional proof is stored separately, rather than relabeling earlier evidence.

[Original history red](../artifacts/phase2/history-before.json), [citation-expression red](../artifacts/phase2/history-citation-before.json), [history green](../artifacts/phase2/history-after.json), [upgrade green](../artifacts/phase2/upgrade-after.json), [runner green](../artifacts/phase2/live-runner-after.json). Fixture/setup errors encountered during development are not counted as regression proofs.

## Live evaluation

The **final Phase 2 source** validated **32 of 32** VI/EN model answers against independent scratch SQL values and citation checks, after one resumed retry. First pass was **31/32**: case 08 timed out at 20,015 ms and returned a numerically/citation-valid deterministic fallback. It did not count as a model pass. On resume, only case 08 was attempted; it produced a validated model answer in 6,062 ms. The other 31 saved results stayed unchanged. There were **33 question attempts** across the two runs.

Both history questions matched **86 source changes** from the revised SQL oracle. NULL headcount recommendations remained unavailable and passed both VI/EN questions. The final live harness also passed digest cache/invalidation, dashboard, manual-norm and Assistant checks: **55 PASS, 1 SKIPPED**. The skipped department/activity live-scope check is covered by the full mock set.

| Model serving validated answers | Validated answers | Median end-to-end answer time | Observed range |
| --- | ---: | ---: | ---: |
| liquid/lfm-2.5-2.6b:free | 30 | 4,518 ms | 1,584–12,058 ms |
| nvidia/nemotron-3.5-lightning:free | 2 | 7,756 ms | 5,930–9,582 ms |

These times include routing/fallback and validation, not isolated provider latency. A successful resumed score does not erase the first-pass timeout or guarantee future free-tier availability.

The runner spaces logical requests by at least 15s, uses a 65s rate-limit cooldown (or a longer supplied delay), persists each attempt and next eligible time atomically, and resumes validated cases without repeating them. Lock ownership prevents parallel runners; dead owner locks can be recovered. A changed fixture/oracle requires a new state path. Tenant admission limits, model fallback and strict answer validation stay enabled; native model tool calling is not required.

[Final score](../artifacts/phase2/live-pass-rate.json), [first current-source pass](../artifacts/phase2/first-current-live-pass-rate.json), [resumable state](../artifacts/phase2/live-current-state.json), [first-run log](../artifacts/phase2/live-current.log), [resume log](../artifacts/phase2/live-resume-current.log). The evidence report asserts the same oracle signature and unchanged validated results, with exactly one resumed case.

For historical comparison, the earlier pre-history run validated **26/32**, with six timeouts and one recovered rate limit. Its surrounding harness had stale UI-cache failures, fixed and verified by the final focused suites. Those artifacts are preserved under `prehistory-*`; they are not the final live gate. Earlier timeout wall times reached 22,901 ms despite the nominal 20s budget, so free-model latency tails remain a risk.

## Migration and data coverage

One new checksum migration, `backend/drizzle/9999az_phase2_history.sql`, is registered at rank 53. Applied Phase 0/1 migrations were not edited. The upgrade harness builds a pre-history schema fixture from current source with only the new migration excluded, imports the demo, then applies the migration atomically without reseeding. It tests populated backup/restore and starts the upgraded scratch API.

| Project in upgrade fixture | Completeness | Certification owner |
| --- | --- | --- |
| 1 / BTE-WP4-HBC | PARTIAL — DEMO_SNAPSHOT | Unset |
| 2 / EMPTY-HISTORY | UNKNOWN — synthetic empty project | Unset |

[Per-project coverage data](../artifacts/phase2/completeness-after.json). This covers the demo snapshot plus a synthetic project, **not full client data**. Runtime coverage lists all projects authorized for the caller. FULL_CLIENT declarations map to COMPLETE; this declaration is separate from data-quality certification. No pilot projects or certification owners were invented.

The 28 NULL-headcount legacy records remain unavailable. No productivity or headcount imputation was added. Manual trade norms remain the source for recommendations when observations are insufficient. Existing reconciliation counts and dataset coverage remain in the Phase 1 data-quality report. Signed weights, calendars, quantities, units, department mappings, and norms are still required where missing.

## Reproduce the checks

Use the existing runner; each named phase suite provisions and removes its own scratch databases:

```sh
node scripts/run-all-e2e.mjs --filter=phase2-history
node scripts/run-all-e2e.mjs --filter=phase2-upgrade
node scripts/run-all-e2e.mjs --filter=phase2-dashboard
node scripts/run-all-e2e.mjs --filter=phase2-live-runner
PHASE0_LEGACY=1 node scripts/run-all-e2e.mjs --filter=phase0-controls
PHASE1_LEGACY=1 node scripts/run-all-e2e.mjs --filter=phase1-metrics
node scripts/run-phase1-live-resumable.mjs
node scripts/report-phase2-evidence.mjs
```

The report compares saved before/final files. Original before-source files were isolated temporary copies; saved JSON evidence persists. A fresh dashboard runner writes `dashboard-after.json`; the reviewed final profile is `dashboard-final.json`. Live state is oracle-bound: set `PHASE1_EVAL_STATE=artifacts/phase2/live-current-state.json` to resume the reviewed run. Retain that state and select a new path for a changed fixture. Live execution requires configured provider credentials and can incur free-tier rate limits. No command here deploys migration to the local business database.

## Remaining risks and inputs before Phase 3

- The full client dataset has not been certified or measured. Missing past history cannot be reconstructed from current rows.
- Append-only evidence increases storage. Retention/legal policy is not implemented; owners can still disable database triggers.
- Large metrics payloads and free-model timeout tails remain observable scaling limits.
- Existing KPI targets are not a signed, complete per-department target catalog. Department ownership and retarget rules need actual approved data before planner proposals can be meaningful.

No new business policy was guessed. Before a planner can produce actionable options, these inputs remain open:

1. Which signed project calendars and activity/department weights should the planner use? Default: unavailable/ASSUMED until provided, never silently approved.
2. Which manual norms, quantities, units, workforce/equipment capacities, overtime rules, and cost inputs are approved? Default: use only recorded, approved inputs; mark unsupported recovery cost/headcount unavailable.
3. Which department KPI targets and dependencies are signed? Default: draft only supported shifts and identify missing targets explicitly.
4. Which two projects should be the pilot? Default remains all authorized projects for coverage; pilot selection can follow later as agreed. Certification owners stay unset until named.

Phase 2 deployment awaits review. Phase 3 implementation requires a separate “go.”
