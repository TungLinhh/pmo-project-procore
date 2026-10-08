# Phase 1 — metrics, Q&A and manual norms

Historical acceptance report. The later [live diagnosis and local deployment checkpoint](PHASE1_LIVE_DIAGNOSTICS_AND_DEPLOYMENT.md) records subsequent changes, deployment and smoke. Full live acceptance remains BLOCKED.

Phase 1 is implemented in the working tree. Validation uses disposable PostgreSQL databases and synthetic fixtures only. The development/demo database was not migrated or used for these tests. Phase 2 has not started. Live-model acceptance remains **BLOCKED**.

## Acceptance results

| Item | Status | Evidence and limits |
| --- | --- | --- |
| Shared deterministic metrics | PASS | Project, department and activity formulas, JSDoc result types and runtime evidence validation; signed leaf weights, working-day/week rates, SPI, delays/CPM, issues, shop backlog, materials and cash versus progress. Missing inputs return unavailable. CPI remains unavailable without actual cost. |
| Strict numerical Q&A | PASS | Deterministic VI/EN intent router; metric claims and citations checked against results; strict JSON schema; one invalid-output retry; deterministic fallback; source labels. Repaired output clears the fallback label. |
| Required intents | PASS | Delayed items, reported causes, changes since a date, pillar status and weekly digest; 16 English and 16 Vietnamese SQL-oracle questions. |
| Free-model and operational controls | PASS | Verified zero-priced OpenRouter routes only, no native tool-calling dependency, existing tenant admission, bounded generation and cache invalidation by tenant/user/scope/data. Timeout and quota fallback regressions pass. |
| Mock evaluation | PASS | 32/32 SQL-oracle questions: correct numbers and valid citations. These are explicitly mock answers, not evidence of model quality. |
| Live evaluation | BLOCKED | Both configured free models timed out. Zero verified model answers. The first question returned a correct, cited deterministic fallback; the remaining 31 questions were marked BLOCKED without further provider calls. No quota failure was observed. |
| Existing dashboard and Assistant UI | PASS | Metrics, source records, formula/as-of, provenance/confidence, answer source, manual norm link and inline fallback. VI/EN browser checks pass. The outage presentation check uses a labeled synthetic browser response; backend fallback is independently tested. |
| Data quality and manual norms | PASS | Missing weights, work-item mappings, quantities, units and department; historical Phase 0 reconciliation distinguished from current query counts; audited, concurrent-safe norm versions with owner/source/confidence. |
| Phase 0 regression set | PASS | 30/30 again, including all five related legacy suites; approval and manpower protections retained. |
| Related existing Phase 1 suites | PASS | Work-item/material/productivity, CPM and AI transport suites run under the scratch harness. |
| Backend syntax / frontend lint / build | PASS | Frontend lint emits existing warnings; build emits the bundle-size warning. Neither warning is treated as a failed test. |
| Full repository e2e suite | SKIPPED | Focused Phase 0/1 sets were run. This report does not claim that every repository test ran. |
| Demo/production migration and deployment | SKIPPED | Only disposable scratch databases received the new migration. |
| Phase 2 | SKIPPED | Explicitly outside this authorization. |

No unresolved FAIL remains in the focused mock regression set. BLOCKED live evaluation is an unmet acceptance gate, not a pass.

## Red before green

The preserved completed Phase 0 tree is `/tmp/pmo-phase1-before`. The same Phase 1 harness runs against that source and its old frontend build. **All 56 new regression groups fail there and pass after the change.** Three existing suites add passing regression protection; they are not claimed as newly reproduced failures. The resulting Phase 1 mock run is **59/59 PASS**.

The complete per-regression comparison is [regression-matrix.md](../artifacts/phase1/regression-matrix.md). Raw results: [before.json](../artifacts/phase1/before.json), [after.json](../artifacts/phase1/after.json), [live.json](../artifacts/phase1/live.json). Evaluation scores and provider-attempt telemetry: [evaluation-summary.json](../artifacts/phase1/evaluation-summary.json). Runner logs: [Phase 1](../artifacts/phase1/runner.log), [Phase 0](../artifacts/phase1/phase0-regression.log).

Final cluster inspection found zero remaining Phase 0 or Phase 1 scratch databases: [scratch-cleanup.json](../artifacts/phase1/scratch-cleanup.json). The runner filters bypass the shared/demo server and its cleanup sweep.

```sh
# Red proof; expected nonzero exit.
node tests/e2e/phase1-metrics.mjs --root=/tmp/pmo-phase1-before --label=before
# Complete focused mock set, through the existing runner.
PHASE1_LEGACY=1 node scripts/run-all-e2e.mjs --filter=phase1-metrics
# Retained approval/manpower controls, also scratch-only.
PHASE0_LEGACY=1 node scripts/run-all-e2e.mjs --filter=phase0-controls
# Authorized live evaluation; BLOCKED exits 2, FAIL exits 1.
PHASE1_PORT=3362 node tests/e2e/phase1-metrics.mjs --live --label=live
node scripts/report-phase1-evidence.mjs
```

The SQL oracle is [phase1-metric-oracle.sql](../tests/e2e/fixtures/phase1-metric-oracle.sql). It reads synthetic source rows directly and does not call JavaScript metrics. Fixture weights, quantities, cash amounts and the seven-day evaluation calendar are synthetic test inputs, not client defaults. Oracle tolerances account for existing REAL progress-column precision. Zero counts in a known queried collection are valid; missing measurements or a zero calculation denominator are unavailable.

## Data coverage and missing attendance

The historical Phase 0 capture contains **33 labor records: 5 unambiguous, 0 ambiguous, 28 unconvertible**. All 28 unconvertible headcounts are NULL. That capture covers the **repository demo snapshot only**, not full client data. Captured at `2026-10-07T22:42:02.029Z`; the embedded reference is aggregate counts only.

The report separately calculates current authorized project reconciliation from queried rows. Dataset coverage defaults to UNKNOWN; CEO/Admin may explicitly declare DEMO_SNAPSHOT, PARTIAL_CLIENT or FULL_CLIENT with a note. A declaration is not independent proof that a full client import is complete. The evaluation fixture also has 5/0/28 counts deliberately; it does not establish current real-project totals.

NULL attendance remains NULL, including newly saved productivity entries. There is no headcount imputation or automatic productivity recommendation. Productivity and headcount advice stay unavailable and point to **Manpower → Manual productivity norms**, `/hq/manpower?project=<id>&tab=norms`. Recording a norm does not create a headcount plan or apply an official schedule change.

## Components and migration

- Shared calculation and read transaction: [calculate.js](../backend/src/lib/metrics/calculate.js), [service.js](../backend/src/lib/metrics/service.js).
- Project APIs and audited norm/policy/weight writes: [project-metrics.js](../backend/src/routes/project-metrics.js).
- Deterministic intents, evidence validation, fallback and digest cache: [metric-qa.js](../backend/src/lib/ai/metric-qa.js), [JSON schema](../backend/src/lib/ai/metric-answer.schema.json). The existing provider adapter owns catalog validation, admission and telemetry.
- Existing screens: [MetricsPanel.jsx](../frontend/src/components/MetricsPanel.jsx), [ManualNorms.jsx](../frontend/src/components/ManualNorms.jsx), dashboard, Manpower and Assistant, with VI/EN keys.
- New checksum-tracked migration: [9999ay_phase1_metrics.sql](../backend/drizzle/9999ay_phase1_metrics.sql), ordered rank 52. It adds project metric policy, explicit activity metric inputs and versioned manual norms, with tenant IDs, parent guards, RLS, app privileges and `pmo_backup` SELECT grants. It permits NULL productivity measurements and removes fabricated-zero defaults. No business weights, calendars or norms are seeded. Existing historical zero measurements are not reinterpreted without evidence.

CEO/Admin alone signs metric weights/calendar/baseline policy. Assigned PMO may record norms. Owners must belong to the same tenant/project or hold CEO/Admin authority. Norm writes and audit commit together, with serialized version allocation. Metrics and Q&A remain read-only. Department/activity cash metrics are unavailable until financial allocation exists; unattributable narrative records are excluded from scoped Q&A.

## Formula boundaries and remaining risks

Earned progress is the signed/explicit leaf-weighted average of current schedule progress. Explicit unsigned weights are ASSUMED; absent weights are unavailable. Planned progress uses a CEO/Admin-approved linear curve on a selected applied/current baseline and an explicit working calendar. SPI is earned/planned only with signed weights and nonzero planned progress. Rates require an observation on the starting date; older observations are not carried forward as invented endpoints. Weekly rate is daily observed rate times the declared working weekdays, not a guaranteed future forecast. Business dates use the approved Asia/Ho_Chi_Minh timezone.

CPM consumes recorded durations and links and labels graph completeness ASSUMED. Its float units are schedule-duration days, not a newly certified shift calendar. Cash/progress is descriptive; payments cannot establish CPI or accrued actual cost. Change history covers recorded, authorized audit events, not an immutable complete historical reconstruction. Historical all-pillar snapshots are unavailable and rejected explicitly.

Generation has a default total 20-second budget, at most one schema repair, and the HTTP Q&A signal ends at 30 seconds. The metric snapshot checks a 10-second read deadline and each SQL statement has a 3-second timeout; connection acquisition uses the existing pool timeout. Aborted or blocked provider output is never cached as a successful live answer. Model prose cannot introduce numeric figures; source excerpts with unresolved textual numbers are omitted. Validation is deliberately conservative and can increase fallback frequency.

Live quality is unmeasured because of timeouts. Full-client volumes/concurrency, production backup/restore, and the external narrative-data disclosure policy still need pilot evidence. The source-reference lists can grow on large schedules; the focused fixture is not a production-scale performance claim. Pattern validation is not a complete factual verifier for nonnumeric model prose. Manual norm provenance/confidence are owner declarations and need business review.

## Inputs needed before Phase 2

These request concrete execution inputs under the already accepted 22 defaults; they do not reopen those decisions.

1. Which pilot projects and named data owners supply the full-client import and certify its coverage? Until supplied, retain UNKNOWN/demo-only coverage.
2. Which signed leaf weights, department/work-item mappings, quantities/units and project working calendars should be loaded? Missing values remain unavailable.
3. Who owns each trade norm, and what source evidence establishes output per worker-day? The 28 NULL attendance records require source correction; norms do not fill those records.
4. What approved recovery horizon, shift/overtime limits, equipment availability, mobilization/ramp-up and actual cost sources will the planner use? No invented capacity, cost or rates.
5. Which reviewers approve baseline/event/suspension retention and source-revision policies, and which authorized excerpts may reach free OpenRouter providers? Permanent business history must remain separate from model telemetry retention.
6. Confirm Phase 2 start only after reviewing this checkpoint and disposing of the BLOCKED live-model acceptance gate. No Phase 2 code is included.
