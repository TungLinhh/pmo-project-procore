# Gate 2: deterministic recovery options and Checkpoint A

Status: **PASS**. Stop here. Step 3/storage/approval, Step 4/AI and later planner UI/migrations/deployment have not started. The owner must say go before Step 3.

## Files and sequence

Step 1 gate passed before recovery work began. Part 2A: new `backend/src/lib/schedule-planner/recovery.js`, `tests/e2e/phase3-recovery.mjs`, and `tests/e2e/fixtures/phase3-resources.mjs`. Part 2B: correction in `schedule-planner/source.js`, new `phase3-source.mjs`, runner isolation registration and `scripts/check-phase3-real-readonly.mjs` extensions. Contract and this gate record the result separately. No part adds an application route, model call, official mutation or migration.

Source read/quoted before use:

- `manpower-units.js:6`: labor units are `average_daily_workforce` and `worker_days`; equipment has separate units. Recovery outputs preserve that distinction.
- `work-item-productivity.js:7`: `if (value == null || value === '') return null;`; missing headcount/output is not zero. Inspected its recorded-output contract; no fallback/derivation from the 28 NULL legacy headcounts is used.
- `schedule_links` DDL defines existing FS/SS/FF links and nonnegative lag. Reused existing links and the Step 1 engine; overlap requires separately supplied approved permission, never deletion of links or guessing from an SS link.
- `project-metrics.js:53`: `CEO/Admin policy signature required`, then the policy transaction stores `req.user.id` as owner and audits it. Reused that existing calendar signature rather than demanding a new approval workflow.
- `project-metrics.js:33`: norm recording allows proposal authority OR PMO. Norm ownership/confidence therefore does not prove approval; no such approval field is invented in the DB.
- `project-history.js:10-12` supplies the COMPLETE/PARTIAL/UNKNOWN mapping for coverage; the read-only check uses the same mapping and tenant scope.

## Red before green

`node tests/e2e/phase3-recovery.mjs --red` before the new module existed: exit 1; all 20 initial tests FAIL with the missing `schedule-planner/recovery.js` import. Full initial receipt is `recovery-initial-red.json`.

After implementation, `node tests/e2e/phase3-recovery.mjs`: exit 0; all 20 PASS. A further regression caught comparison against the shortened candidate's baseline:

```text
{"test":"recovery-plan-compares-against-original-baseline","status":"FAIL","reason":"Expected values to be strictly equal:\n\n8 !== 10\n"}
```

Stopped, fixed the comparison to use the original baseline for all before/after activity and department impacts, then reran all 21 checks. Full red receipt: `recovery-extra-red.json`; green: `recovery-green.json`. Dates recovered still compare the candidate finish to the delayed finish; plan finish shift compares it to the original official baseline. No assertion was removed or loosened.

The signed-calendar source regression was written before correction:

```text
{"test":"reuse-ceo-admin-calendar-signature-without-certifying-norm-owner","status":"FAIL","reason":"Expected values to be strictly equal:\n+ actual - expected\n\n+ undefined\n- 'APPROVED'\n"}
```

Changed the read-only adapter to recognize the existing CEO/Admin-signed calendar policy. The same test now passes and also verifies that a recorded norm owner is not treated as norm approval. Receipts: `source-red.json`, `source-green.json`. The Step 1 adapter's earlier conservative calendar restriction is superseded by this verified reuse.

The expanded operator check initially hit `SyntaxError: missing ) after argument list` due to SQL literal quoting inside a JS string. It failed before connecting. Corrected to a template literal, ran `node --check scripts/check-phase3-real-readonly.mjs` with exit 0, then reran the same read-only check successfully. No test was skipped or weakened.

## Final focused checks on current code

Actual commands and output:

```text
node scripts/run-all-e2e.mjs --filter=phase3-empty-departments
Phase control suite isolates tests; shared/demo server is untouched.
✓ phase3-empty-departments.mjs 14s
TỔNG: 1 PASS · 0 FAIL · 3 bỏ qua/helper

node scripts/run-all-e2e.mjs --filter=phase3-engine
Phase control suite isolates tests; shared/demo server is untouched.
✓ phase3-engine.mjs 0s
TỔNG: 1 PASS · 0 FAIL · 3 bỏ qua/helper

node scripts/run-all-e2e.mjs --filter=phase3-recovery
Phase control suite isolates tests; shared/demo server is untouched.
✓ phase3-recovery.mjs 0s
TỔNG: 1 PASS · 0 FAIL · 3 bỏ qua/helper

node scripts/run-all-e2e.mjs --filter=phase3-source
Phase control suite isolates tests; shared/demo server is untouched.
✓ phase3-source.mjs 4s
TỔNG: 1 PASS · 0 FAIL · 3 bỏ qua/helper
```

The three skipped entries are the runner's pre-existing helper files, not omitted tests. Detailed assertion counts:

- empty departments: 3 PASS.
- engine: 18 PASS.
- recovery: 21 PASS.
- signed source: 1 PASS.

**43 / 43 focused assertions PASS** across four suites. Step 0 deployed activity check independently passed with 25/864 metadata rows and 30 expanded metrics. All fixture business writes were confined to scratch databases and cleaned up. Browser builds use temporary copies; deployed `frontend/dist` was not replaced.

`npm run lint --workspace=backend`, exit 0:

```text
> pmo-backend@0.3.0 lint
> node scripts/check-syntax.mjs
Checked syntax of 141 backend files
```

`npm run lint --workspace=frontend`, exit 0, warnings retained in `/tmp/pmo-phase3-frontend-lint.log`; no clean-warning claim. `node --check` for each new planner module and the real-data script: exit 0, no output. `git diff --check`: exit 0, no output. Local readiness after checks: `Local readiness: 200`. The nested planner modules were checked explicitly in addition to the backend command.

Implementation source SHA256: `5db14d013442c07dc305e18e36c8d79c14e13768b5cc6d9b161102932e0f430d`. Git HEAD `ab61e7e4dcc13de25f6cb5d150273657daa767c1` is the committed Phase 0–2 baseline; Phase 3 changes are uncommitted on branch `phase3`. Manifest: `checkpoint-a-code-version.json`. This is not a claim that the baseline commit alone identifies new Phase 3 code.

## Real local result and limitations

`node scripts/check-phase3-real-readonly.mjs`, exit 0:

```json
{
  "status": "PASS",
  "target": "REAL_LOCAL_READ_ONLY",
  "source_unchanged": true,
  "project_id": 1,
  "project_code": "BTE-WP4-HBC",
  "source_quality": {
    "schedule_items": 864,
    "missing_durations": 161,
    "department_mappings": 0,
    "norm_rows": 0,
    "calendar_policy_present": false,
    "calendar_reason": "approved calendar certification not recorded",
    "duration_semantics": "Legacy plan_duration_days interpreted as working-day counts; duration records are not independently certified",
    "package_reason": "No approved scope-phasing package definition loaded"
  },
  "planner_status": "UNAVAILABLE",
  "reason": "activity duration unavailable",
  "department_deadline_shifts": {
    "status": "UNAVAILABLE",
    "reason": "no activity-to-department mapping"
  },
  "available_recovery_options": 0
}
```

Every ADD_WORKERS/OVERTIME result is UNAVAILABLE and includes `/hq/manpower?project=1&tab=norms` plus explicit missing approved norm/quantity/current-workforce inputs. No duration or headcount was imputed. The snapshot fingerprint is unchanged within the enforced repeatable-read READ ONLY transaction, which ends in ROLLBACK. The request is labeled SYNTHETIC_READ_ONLY and never stored/applied. Raw rejection timing is not a successful 864-item CPM benchmark. Per-project declared coverage remains:

| Project | Items | Completeness |
| --- | ---: | --- |
| BTE-WP4-HBC | 864 | UNKNOWN |
| HBG-LVK-BCTH | 120 | UNKNOWN |
| HBG-MCR | 0 | UNKNOWN |

Full receipt: `real-readonly.json`. Missing inputs include 161 durations, all activity-to-department mappings, a signed local calendar, approved trade/unit norms and quantity/resource/capacity/window inputs, overtime productivity/hours, cost rates/currency, approved overlap permissions and phasing definitions. No certification owner or pilot was invented. The local department catalog has eight rows, four in each tenant; no rows were created. Dataset coverage is UNKNOWN, not certified full client data.

## Skipped and gated work

- Step 3 and later: SKIPPED pending the owner's Checkpoint A go.
- New migration/approval/storage/model call/planner UI/local deployment: SKIPPED by that boundary.
- Full Phase 0–3 release suite and successful 864-item performance/build gate: SKIPPED until Step 6. The current focused suites and temporary browser build are the checks actually run.
- Model/live evaluation: SKIPPED; Step 1/2 are deterministic and have no model dependency.
- Department mapping import: BACKLOG after Phase 3 in `docs/POST_PHASE3_BACKLOG.md`. CSV template, preview, validation and CEO/Admin approval are specified only, not implemented.

Checkpoint A reached. Stop and wait for go. Remaining input uncertainty prevents certified real-project recovery dates; the deterministic synthetic behavior is verified.
