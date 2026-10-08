# Phase 5 gate report

Completed 2026-10-08. Phase 5 is locally activated; continue to Phase 6 without another approval checkpoint.

| Item | Result | Commit |
|---|---|---|
| P5.1 mapping template, validation, draft approval, history | PASS | a495be9 |
| P5.2 gap export and governed upload corrections | PASS | 1e06829 |
| P5.3 lazy executive dashboard and cached digest | PASS | 9979775 |
| P5.4 supported pillar aging and need-date limitation | PASS | b040c85 |
| P5.5 phone capture; existing offline queue unchanged | PASS | 4ef3a69 |

Regression red and green receipts are in `artifacts/phase5/`. All 37 gate entries passed, including Phase 0–5 regressions, both lints and build. The runner uses substring filters: mapping/quality/resume umbrella filters included their related checks, which were repeated by their individual entries. An exact selection option is planned for the final gate. No check was weakened.

The full gate source hash was `8995d01bab6aa1c5d06977a72d53e1c998173749c66aa943aa094c873fbb1838`. After that pass, an additional upload regression exposed a stale quantity gap after approval. It failed, was fixed to recognize explicitly approved input quantity/unit, and passed alone. The full suite was not repeated. Operator scripts and that targeted fix comprise the source delta; the deployed source hash is `15b1d589b8ca82c77f33bc9b913f0f85ca453cad7b4cdd46360efc0012752d7c`. The exact manifests and supplemental red/green receipt are retained.

## Local activation

Backup `/home/vutun/pmo_project_procore/data/backups/pmo-before-phase5-20261008122349374.dump`: 21577661 bytes; SHA-256 `e84cd2c6f6b79be209789d7b66081996b13f99b2f7eaf337bcc4281c95a95dc3`. Restored row hashes matched; migration rehearsal and API checks passed on the restored copy. Migration `9999be_data_readiness.sql` then applied locally. Existing table contents matched their pre-migration hashes. RLS, FORCE RLS and backup grants checked. API readiness returned 200.

Smoke passed login, dashboard, Assistant, norms, history/four-pillar snapshot, planner, suspension and readiness screens, authorized-project coverage and logout. Dashboard cold/warm navigation: 959/418 ms; initial metrics payload: 9,998 bytes for 864 activities. Assistant returned a verified model answer in 11,086 ms. These are local measurements, not a scale benchmark.

## Behavior and remaining data limits

Mapping preview creates only a draft, validates recorded activity and department codes, rejects duplicates and unknown classification, and preserves existing weights. Approval rechecks source fingerprint in the audited CEO/Admin transaction; self approval requires a reason. Preview rows and recent drafts are paginated. No departments or mappings were created locally.

Gap export includes missing durations, weights, departments, quantities, units and NULL attendance. Select `data_quality` in the existing upload wizard to stage corrections. Remove read-only attendance rows before import; NULL-headcount writes are rejected. Supplied corrections require CEO/Admin approval; supplied weights are signed by that approval. Duration repairs create a baseline version and leave recorded dates unchanged; suspension guards still apply.

Executive cards retain metric provenance/confidence. Attention, timeline, digest and scope holds load on expansion. Digest starts in computed-only mode, with an explicit option to enable the free model; quota fallback is labeled and briefly cached per tenant/user/source revision. Shop backlog aging requires actual submission dates. Material need-date comparison is UNAVAILABLE because expected delivery is not a recorded need date. Payment versus progress uses the existing deterministic service.

The 28 NULL-headcount rows remain unchanged. No calendars, weights, norms, departments, mappings, owners or pilots were invented. Current dataset coverage remains UNKNOWN across all three authorized projects. The historical Phase 0 reconciliation (5 unambiguous, 0 ambiguous, 28 unconvertible) covers a DEMO_SNAPSHOT, not certified full client data; current plan reconciliation is separately reported. Field issue capture uses the existing API; the offline queue implementation was not changed.

No Phase 6 acceptance or scale claim is made here.

## Follow-up discovered during H1 preparation

The evaluation-only selector's red run exposed two existing data-quality regressions in the post-gate quantity fix. Both failures are retained in `artifacts/phase6/eval-selector.log` and the Phase 1 selector receipt. The fix now preserves the established work-item quality rules and synchronizes explicitly approved quantity/unit corrections into both the activity input and its linked work item in the same approval transaction. Readiness fingerprints and locks now also cover the work items used for classification and import validation. The correction upload regression and exactly the two failed quality regressions passed after that fix. This follow-up is included in final Phase 6 acceptance; no between-gate local deployment was performed.
