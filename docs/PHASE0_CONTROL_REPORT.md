# Phase 0 control report

Phase 0 only. Phase 1 metrics/Q&A and Phase 2 planning are not implemented by this change. The owner’s latest instruction permits CEO/Admin self-approval with a mandatory reason and supersedes product default 19.

## Implemented controls

| Item | Status | Result |
| --- | --- | --- |
| 0a: draft before official change | PASS | Project date PATCH creates DRAFT, including date clearing and empty schedules. Approval applies the saved schedule/date changes after fingerprint revalidation, with audit in the same transaction. |
| 0b: single decision policy | PASS | Schedule, pillar and AI inbox/progress decisions use CEO/Admin authority. PM/PMO delegation is disabled. Self-approval requires a trimmed reason and records author, approver, self_approved and reason. |
| 0c: manpower units | PASS | Explicit daily averages and worker-days; equipment stays separate. Missing units/calendars and invalid or duplicate actuals remain unavailable. |
| Audit UI | PASS | Author, approver, self-approval and reason are visible in VI and EN. Browser evidence also checks unavailable manpower summaries. |
| Migration deployment to development/production | SKIPPED | Migration was applied only to disposable scratch databases. Existing business data was not converted. |
| Phase 1 / Phase 2 | SKIPPED | Not started; this report is the Phase 0 checkpoint. |

The control code is in [proposal-approval.js](../backend/src/lib/proposal-approval.js), [schedule-proposal.js](../backend/src/lib/schedule-proposal.js), [with-audit.js](../backend/src/lib/with-audit.js), [projects.js](../backend/src/routes/projects.js), [schedule-compress.js](../backend/src/routes/schedule-compress.js), [pillar-scenarios.js](../backend/src/routes/pillar-scenarios.js), [ai-assistant.js](../backend/src/routes/ai-assistant.js), [manpower-units.js](../backend/src/lib/manpower-units.js) and [manpower-plan.js](../backend/src/lib/manpower-plan.js).

Fingerprint inputs include official project dates, schedule rows, dependency rows, tenant/global holidays and the calculation date. Changed inputs yield 409; approval does not recalculate a different scenario. Project/scenario/activity locks serialize approvals. Fault injection confirms an audit failure rolls back the business change. Concurrent approval confirms one mutation and one APPLY audit record. Approval notifications follow the committed decision.

## Migration and existing data

[9999ax_phase0_controls.sql](../backend/drizzle/9999ax_phase0_controls.sql) is a new checksum-tracked migration, ranked 51 after the existing AI operations migration. No applied migration was edited.

It adds tenant ownership, explicit planned units and working-day coverage to manpower plans; backfills tenant ownership from projects; enforces tenant consistency and labor/equipment unit compatibility; enables direct tenant RLS using the established unset-tenant helper; grants backup SELECT privileges; and allows nullable scenario deadlines for date-clearing proposals. Legacy quantities remain unchanged, with NULL unit/calendar when unknown. Daily actuals retain their existing report/project tenant lineage.

A read-only, tenant-scoped snapshot was taken at **2026-10-07T22:42:02.029Z**, before migration of that database. The report uses only recorded inputs; it does not infer a five/six/seven-day calendar.

| Legacy source | Unambiguous | Ambiguous | Unconvertible | Total |
| --- | ---: | ---: | ---: | ---: |
| Weekly manpower plans | 0 | 0 | 0 | 0 |
| Daily labor attendance | 5 | 0 | 28 | 33 |
| **Total** | **5** | **0** | **28** | **33** |

All 28 unconvertible records have NULL headcounts. They require correction from approved source records; they are not zero workers. There are no equipment or weekly-plan records in this snapshot. The five unambiguous records establish daily attendance/worker-days; they do not establish attendance on unreported days.

Detailed row IDs, original quantities and classification reasons: [manpower-reconciliation.json](../artifacts/phase0/manpower-reconciliation.json). Replaying the captured snapshot produces an identical report. Raw snapshot/report artifacts are local evidence and should not be published with private business data.

Regenerate a read-only report with an explicitly configured database connection:

```sh
node scripts/reconcile-manpower-units.mjs --tenant=1 --snapshot=/tmp/manpower-snapshot.json --output=/tmp/manpower-report.json
node scripts/reconcile-manpower-units.mjs --input=/tmp/manpower-snapshot.json --output=/tmp/manpower-report-replay.json
```

For an explicit weekly plan: average daily workforce × declared working days = worker-days. Worker-day input is divided by declared working days to recover the daily average. Equipment uses equipment-days. Actual averages divide valid attendance totals by observed report days only. Conflicting calendars cannot yield an invented combined average. Unknown inputs return null/Unavailable in the API/UI. The loading ratio compares daily averages, not weekly worker-days against a daily headcount.

## Regression evidence

The pre-fix source was preserved at `/tmp/pmo-phase0-before` before implementation. The same [phase0-controls.mjs](../tests/e2e/phase0-controls.mjs) harness booted it against a fresh scratch database and old built frontend. **22 new control regressions failed on old behavior**. Three existing protections already passed; they are retained checks, not claimed as newly reproduced defects.

| Regression | Old behavior | Fixed behavior |
| --- | --- | --- |
| `deadline-draft-only` | FAIL | PASS |
| `authority-helper-no-delegation` | FAIL | PASS |
| `stale-compression-rejected` | FAIL | PASS |
| `self-approval-reason-required` | FAIL | PASS |
| `self-approval-audit-fields` | FAIL | PASS |
| `manpower-normalized-units` | FAIL | PASS |
| `ambiguous-plan-not-converted` | FAIL | PASS |
| `new-plan-explicit-units` | FAIL | PASS |
| `audit-ui-decision-visible` | FAIL | PASS |
| `deadline-approval-applies-atomically` | FAIL | PASS |
| `stale-dependency-rejected` | FAIL | PASS |
| `stale-holiday-rejected` | FAIL | PASS |
| `audit-failure-rolls-back-business` | PASS | PASS |
| `pm-pmo-api-cannot-approve` | PASS | PASS |
| `concurrent-approval-writes-once` | PASS | PASS |
| `progress-self-approval-reason-required` | FAIL | PASS |
| `generic-progress-approval-cannot-bypass-apply` | FAIL | PASS |
| `pillar-self-approval-reason-required` | FAIL | PASS |
| `pillar-approved-plan-still-applies` | FAIL | PASS |
| `pillar-calendar-staleness-rejected` | FAIL | PASS |
| `different-approver-audit-fields` | FAIL | PASS |
| `date-proposal-with-empty-schedule` | FAIL | PASS |
| `missing-working-calendar-not-converted` | FAIL | PASS |
| `duplicate-actuals-are-ambiguous` | FAIL | PASS |
| `new-plan-tenant-isolation-and-backup-grants` | FAIL | PASS |

Evidence: [old results](../artifacts/phase0/before-full.json), [fixed full results](../artifacts/phase0/after.json), [runner log](../artifacts/phase0/runner.log), [English audit UI](../artifacts/phase0/after-audit-en.png), [Vietnamese audit UI](../artifacts/phase0/after-audit-vi.png), [manpower UI](../artifacts/phase0/after-manpower-en.png).

**Final result: 30/30 PASS** (25 targeted checks plus five related legacy suites). The complete Phase 0 regression set includes: pillar-authority, manpower-plan, pillar-sim, schedule-compress and deadline-replan. The legacy suites also run inside the disposable database with their own fixture tenants/users. Approval fixtures supply reasons; pillar fixtures regenerate previews after changing dependencies/baselines instead of approving stale results. The pillar boolean assertion helper now rejects false conditions.

Reproduce the full set through the existing e2e runner:

```sh
PHASE0_LEGACY=1 node scripts/run-all-e2e.mjs --filter=phase0-controls
```

After the final run, a cluster-level query confirmed **zero remaining Phase 0 scratch databases**. The Phase 0 filter bypasses the shared/demo server and cleanup sweep. Its harness creates a random `pmo_phase0_*` database, initializes migrations, grants app privileges, runs tests with a non-owner app role, then drops the scratch database in finally. The existing runner discovers this test normally. This is the full Phase 0 set, not a claim that the repository’s entire e2e suite ran.

Backend syntax/lint, frontend lint and the frontend production build pass. Frontend lint reports existing warnings; the build reports its existing bundle-size warning. No live model calls are needed for these control tests; AI_MOCK is explicit. No provider-quality/live-Q&A result is claimed.

## Remaining risks and decisions

- Before deploying, back up the target database and apply the new migration through the checksum runner. Old drafts without the new fingerprint must be previewed again; they cannot be approved unchanged.
- Fingerprints are conservative: even an unrelated tenant holiday edit or a new calculation date invalidates a preview. This favors re-review over silently applying changed calculations.
- This phase does not sign historical Excel assumptions, activity weights, productivity or working calendars. Existing planner estimates do not become approved staffing/cost inputs through this control change.
- Assign a data owner to correct the 28 NULL headcounts and sign any legacy plan units/calendars. The absence of ambiguous weekly plans in this snapshot does not establish that future imports have valid units.
- Phase 1 still needs deterministic metrics, numeric answer validation, data-quality reporting and mock/live evaluation. Phase 2 still needs confirmed signed calendars, weights, productivity, recovery/cost/ramp-up policies and lifecycle decisions before planner implementation.
