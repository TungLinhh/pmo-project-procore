# Gate 0: housekeeping

Result: **BLOCKED**. No Step 1 work started. No deployment, migration, business-data write or AI call performed.

## Files and branches

- Existing Phase 0–2 work was committed on the exact requested branch `phase0-2-complete`: `ab61e7e4dcc13de25f6cb5d150273657daa767c1`.
- Commit message: `Complete governed AI PMO Phases 0–2 with metrics, history and verified local activation`.
- Commit output: `265 files changed, 42318 insertions(+), 1313 deletions(-)`.
- Created `phase3` directly from that commit. All new Step 0 files are on this branch.
- New Step 0 files: `scripts/check-phase3-housekeeping.mjs`, `artifacts/phase3/housekeeping-dashboard.json`, this report. Historical snapshot commit necessarily contains more than five existing files; no broad Phase 3 implementation was made.

## Source inspected before use

- `frontend/src/components/MetricsPanel.jsx:39`: `<RemoteSection ... title={t('metrics.all_metrics')} path={path('project')}>`.
- `frontend/src/components/MetricsPanel.jsx:40`: `<RemoteSection ... title={t('metrics.departments')} path={path('departments')}>`.
- `frontend/src/components/MetricsPanel.jsx:41`: `<RemoteSection ... data-testid="metric-activities" ... path={path('activities')}>`.
- `scripts/smoke-phase2-local.mjs:12`: existing browser login uses email/password inputs, `/hq`, and the existing `pmo_token` session key. Reused that flow without changing auth.
- `backend/src/lib/metrics/presentation.js:15`: `case 'departments':return page(bundle.departments.map(({scope,name})=>({scope,name})));`.
- `backend/src/lib/metrics/calculate.js:146`: department scopes use `leaves.map(r=>activityInputs.get(r.id)?.department_id).filter(Boolean)`.
- `backend/src/lib/metrics/service.js:32`: `SELECT * FROM activity_metric_inputs WHERE project_id=$1 AND tenant_id=$2 ORDER BY id`.

## Commands and actual output

`git status --short` showed the existing Phase 0–2 dirty tree before staging. `git branch --show-current` returned `main`; neither requested branch existed.

`git switch -c phase0-2-complete`

```text
Switched to a new branch 'phase0-2-complete'
```

`git add -A`; `node tests/e2e/secrets-hygiene.mjs`

```text
PASS — no tracked file contains a credential prefix
PASS — .gitignore ignores .env
PASS — git ignores backend/.env (nested env files are covered)
PASS — .dockerignore blocks **/.env
PASS — .dockerignore names backend/.env explicitly
PASS — .dockerignore covers *.pem
PASS — .dockerignore covers *.key
PASS — .dockerignore covers *.p12
PASS — db/index.js skips dotenv auto-load in production
PASS — db/index.js refuses to guess a database connection in production
PASS — AI provider config references an env name, not a secret value
PASS — readiness reports state, not secret values
PASS — no .env file is tracked by git

ALL PASS
```

`git diff --cached --check`: exit 0, no output. Staged-file search for private env/key/dump/upload/log paths returned no matches, exit 1 as expected for `rg`. No key/backup/env file was staged.

`git commit -m "Complete governed AI PMO Phases 0–2 with metrics, history and verified local activation"`

```text
[phase0-2-complete ab61e7e] Complete governed AI PMO Phases 0–2 with metrics, history and verified local activation
265 files changed, 42318 insertions(+), 1313 deletions(-)
```

`git switch -c phase3`; `git log -1 --format='%H %s'`

```text
Switched to a new branch 'phase3'
ab61e7e4dcc13de25f6cb5d150273657daa767c1 Complete governed AI PMO Phases 0–2 with metrics, history and verified local activation
```

`node scripts/check-phase3-housekeeping.mjs`: exit 1. Actual deployed browser interaction, not an API-only or scratch substitute.

```text
{"check":"local-readiness","status":"PASS"}
{"check":"login","status":"PASS"}
{"check":"project-section","status":"PASS","project_id":1,"metrics":29,"recorded_or_derived_values":16,"unavailable":13}
{"check":"department-section","status":"FAIL","error":"No department rows returned"}
No department rows returned
{"check":"logout","status":"PASS"}
```

Read-only diagnosis:

`psql -h /tmp -p 5433 -U "$USER" -d pmo -v ON_ERROR_STOP=1 -c "SELECT project_id,count(*) AS activity_inputs,count(department_id) AS department_mappings FROM activity_metric_inputs GROUP BY project_id ORDER BY project_id" -c "SELECT project_id,count(*) AS schedule_items FROM construction_schedule_items GROUP BY project_id ORDER BY project_id"`

```text
 project_id | activity_inputs | department_mappings
------------+-----------------+---------------------
(0 rows)

 project_id | schedule_items
------------+----------------
          1 |            864
          3 |            120
          4 |              6
(3 rows)
```

## Failure, correction boundary and skipped checks

Department loading reached the API successfully, but no activity-to-department input records exist anywhere in the local database. The deterministic service intentionally builds department scopes only from those mappings. This is a missing business input, not evidence of a failed lazy request. The assertion was not removed or relaxed. Assignments cannot be guessed, and scratch mappings cannot prove deployed local data exists.

- 0.1 commit: PASS.
- 0.2 branch creation: PASS.
- 0.3 project section: PASS.
- 0.3 department section: FAIL for required data display; gate BLOCKED on missing approved mappings.
- 0.3 activity section: SKIPPED because the preceding check failed and the owner explicitly required stop-on-failure. The script retains the activity assertion for the rerun.
- Step 1 and later: SKIPPED, gate not passed; Step 0 also explicitly requires a stop/report.
- Full security suites that mutate a DB were not run here; secret hygiene is the relevant non-mutating commit check. No push occurred.

Resolution needed: provide approved activity-to-department mappings and authorize their controlled local entry, or explicitly accept the empty department section as an unavailable-data limitation for Step 0. Do not fabricate mappings, rewrite official data, deploy a UI change, or silently count an empty section as PASS. Once resolved, rerun the same unweakened browser check, or record the owner's explicit gate exception, before Step 1.

## Owner-cleared limitation and follow-up

The owner explicitly accepted the empty department section as an unavailable-data limitation, requested a visible VI/EN message plus regression, and authorized the activity check independently. That acceptance supersedes the earlier stop on missing mappings, without inventing any mappings.

`node scripts/check-phase3-housekeeping.mjs --activity-only` returned:

```text
{"check":"local-readiness","status":"PASS"}
{"check":"login","status":"PASS"}
{"check":"activity-section","status":"PASS","activity_rows":25,"total":864,"expanded_metrics":30}
{"check":"logout","status":"PASS"}
```

`psql -h /tmp -p 5433 -U "$USER" -d pmo -v ON_ERROR_STOP=1 -c 'SELECT count(*) AS department_rows FROM departments' -c 'SELECT tenant_id,count(*) AS department_rows FROM departments GROUP BY tenant_id ORDER BY tenant_id'` returned:

```text
 department_rows
-----------------
               8
(1 row)

 tenant_id | department_rows
-----------+-----------------
         1 |               4
         2 |               4
(2 rows)
```

No departments or mappings were created locally. The independent activity check resolves its earlier SKIPPED status to PASS. The old department data-presence assertion remains unchanged in the full historical check; its limitation was accepted explicitly, not silently weakened.

The new UI regression builds in a temporary copy and runs against a scratch DB. It does not replace the deployed `frontend/dist` or restart local services. Old-source output after correcting a test-only locale reload selector:

```text
{"test":"empty-department-message-en","status":"FAIL"}
{"test":"empty-department-message-vi","status":"FAIL"}
{"test":"mapped-department-still-visible","status":"PASS"}
```

The initial test also had a mapped-case selector error: its page reload resets locale to English, but that selector expected Vietnamese. Corrected the selector before rerunning the old UI; both missing-message regressions remained red. No assertion was weakened. Detailed red results are in `empty-departments-red.json`.

Step 0 follow-up changed files: `MetricsPanel.jsx`, `i18n/en.js`, `i18n/vi.js`, `phase3-empty-departments.mjs`, and existing e2e runner isolation registration. A second small part adds the `--activity-only` check and evidence plus the requested `docs/POST_PHASE3_BACKLOG.md` entry. The mapping import remains unimplemented.

Green command: `node scripts/run-all-e2e.mjs --filter=phase3-empty-departments`, exit 0:

```text
Phase control suite isolates tests; shared/demo server is untouched.
✓ phase3-empty-departments.mjs 22s
TỔNG: 1 PASS · 0 FAIL · 3 bỏ qua/helper
```

All three detailed assertions PASS in `empty-departments-green.json`: English message, Vietnamese message, mapped-department visibility. The three skipped entries are existing runner helpers, not omitted assertions.

Final Step 0 status: **PASS WITH OWNER-ACCEPTED DATA LIMITATION**. The department message is implemented and browser-tested in scratch only, pending authorized deployment. Deployed project/activity sections PASS; empty mapped-department data remains unavailable. No deployment or official business writes. Step 1 may now start under the explicit owner gate clearance.
