# Gate 1: deterministic schedule engine

Status: **PASS**, before Step 2 begins. Real client computation is explicitly UNAVAILABLE pending input data; that is not a fabricated date result. No AI or business database writes occur in the engine.

## Small changes and source reuse

Part 1A, four source/test files: `backend/src/lib/schedule-planner/calculate.js`, `calendar.js`, `tests/e2e/fixtures/phase3-schedule.mjs`, `tests/e2e/phase3-engine.mjs`. Part 1B: `schedule-planner/source.js`, `scripts/check-phase3-real-readonly.mjs`, `docs/PHASE3_ENGINE_CONTRACT.md`, this gate. The runner's isolated filters were registered during Step 0; no new shared/demo server is started.

Read and quoted before use:
- `cpm.js:129`: `export function computeCpm(items, links)`; reused unchanged for graph/time math, including FS/SS/FF, cycle detection, ES/EF/LS/LF/float and critical items.
- `cpm.js:addWorkingDays`: `export function addWorkingDays(dateStr, n, gaps = [])`; reused for ISO date stepping under the explicit planner calendar.
- `schedule-compress.js:104-112`: `toEngineItems` calls `rowDurationDays` and computes locked/elapsed state. Inspected but not reused: its fallback one-day duration and progress-based elapsed estimate would invent unsupported inputs here.
- `schedule-compress.js:154-160`: `compressSchedule`, then `computeCpm`, then `mapToCalendar`. Reused the CPM authority, not the compression policy/default shortening or today's-date clamp. Step 1 must report an early target INFEASIBLE, not silently compress it.
- `9999ay_phase1_metrics.sql:15-27` defines `activity_metric_inputs` including explicit department mapping. Its manual norm table at lines 29-43 has owner/source/confidence but no approval state; none is invented.
- Inspected real `information_schema.columns` before loading schedule/link/metric input columns. `metrics/service.js:32,36` supplies existing tenant-scoped input/holiday query patterns.

## Commands and red/green output

`node tests/e2e/phase3-engine.mjs --red`, before implementation: exit 1, all 16 then-defined tests FAIL. Actual common output:

```text
{"test":"six-activity-hand-calculation","status":"FAIL","reason":"Cannot find module '/home/vutun/pmo_project_procore/backend/src/lib/schedule-planner/calculate.js' imported from /home/vutun/pmo_project_procore/tests/e2e/phase3-engine.mjs\n+ actual - expected\n\n+ 'undefined'\n- 'function'\n"}
```

Every initial test printed the same missing-module cause with its own name. Arithmetic is shown in fixture comments, before the engine was implemented. The initial JSON filename was later reused for the two added regressions; this gate retains the initial observed result rather than claiming the later file is the original red capture.

`node tests/e2e/phase3-engine.mjs` after initial implementation: 16 PASS, exit 0. Two additional tests then reproduced real edge-case defects before their fixes, saved in `engine-extra-red.json`:

```text
{"test":"uncomputable-dates-never-claim-available-department-shifts","status":"FAIL","reason":"Expected values to be strictly equal:\n+ actual - expected\n\n+ 'AVAILABLE'\n- 'UNAVAILABLE'\n"}
{"test":"recorded-actual-end-freezes-activity-even-with-stale-status","status":"FAIL","reason":"Expected values to be strictly equal:\n+ actual - expected\n\n+ 'FEASIBLE'\n- 'UNAVAILABLE'\n"}
```

Stopped before Step 2; fixed department availability propagation and treated recorded actual ends as completed even with stale status. Re-ran the complete test without removing or loosening assertions.

`node tests/e2e/phase3-engine.mjs`: all 18 tests PASS, exit 0; full results `engine-green.json`.

`node scripts/run-all-e2e.mjs --filter=phase3-engine`:

```text
Phase control suite isolates tests; shared/demo server is untouched.
✓ phase3-engine.mjs 0s
TỔNG: 1 PASS · 0 FAIL · 3 bỏ qua/helper
```

`node --check backend/src/lib/schedule-planner/{calculate,calendar,source}.js` was run as three separate commands: all exit 0, no output. The import/no-writes regression confirms engine imports are confined to the calendar module and existing CPM, with no AI/database/network/write path.

## Real-data read-only evidence

`node scripts/check-phase3-real-readonly.mjs`, exit 0:

```json
{"status":"PASS","target":"REAL_LOCAL_READ_ONLY","source_unchanged":true,"project_id":1,"project_code":"BTE-WP4-HBC","source_quality":{"schedule_items":864,"missing_durations":161,"department_mappings":0,"norm_rows":0,"calendar_policy_present":false},"planner_ms":1.0406749999999931,"planner_status":"UNAVAILABLE","reason":"activity duration unavailable","department_deadline_shifts":{"status":"UNAVAILABLE","reason":"no activity-to-department mapping"},"missing_inputs_count":161}
```

Full receipt `real-readonly.json` lists exact missing IDs, calendar ASSUMED metadata, source fingerprint and authorized-project counts. Repeatable-read READ ONLY is enforced, then rolled back. Read fingerprint unchanged within the same transaction; no business writes/AI requests. This is honest data-quality rejection timing, not the final successful 864-activity performance benchmark.

Nothing skipped from the 18 engine assertions. Browser/full Phase 0–2 reruns are reserved for their later/final gate, not claimed here. Local migration/deployment, any imputation and Step 3 storage are SKIPPED by phase boundary. Step 2 may begin.


Step 2 follow-up: the source-adapter calendar restriction above was corrected after a red/green scratch regression reused the existing CEO/Admin-signed metric policy. See gate-2.md. Norms still require separate approval evidence. `real-readonly.json` is updated by the Step 2 check; the Step 1 command output above remains its historical receipt.
