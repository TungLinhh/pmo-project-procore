# PMO AI platform handover

> Cập nhật 04/12/2026: cấu hình hiện hành chỉ dùng Nemotron 3.5 Lightning và Nemotron 3.5 Embed 1B qua OpenRouter, không có fallback sang model khác. Các kết quả và model khác bên dưới là lịch sử. Xem `AUDIT_HANDOVER_2026-12-04.md` và `delivery/3_ENVIRONMENT_SETUP.md` để dùng bản bàn giao mới.

Latest readiness/delivery review: 2026-10-09 (Vietnam business date). See [READINESS_RISK_REVIEW.md](READINESS_RISK_REVIEW.md) for current evidence and limitations. Effective scratch gate: 194 runnable PASS after the affected browser rerun, with three optional live tests SKIPPED. Latest independent fresh live evaluation: **17/32 validated model answers; 15 deterministic fallbacks**, complete model coverage BLOCKED. Historical 29/32 was cumulative and is not the fresh result.

Delivered source: `5e99b7be12cd5642e2b8ad4dd1a4d9fe6f4a071e`; full sweep/fresh32 tested `1dc81c6`, later setup/UI/config metadata changes received targeted tests. Local migration and restore verification passed; local smoke is recorded in `artifacts/readiness/final/local-smoke.json`. Client-data UAT, named owners, key revocation and off-machine recovery remain unconfirmed. Source ZIP and three Vietnamese documents are under `delivery/PMO_HANDOVER_2026-10-09/`; runtime secrets and private data are excluded.

Earlier H6 results below are historical evidence, not a replacement for this review.

## Operations runbook

Run commands from the repository root. Private configuration stays in `deploy/single-machine/pmo.env`; never commit keys, dumps, uploads or real-data screenshots.

1. Check safe deployment settings: `node scripts/check-deployment-config.mjs`. Production startup also checks a strong JWT secret, mock disabled, free-only routing and an OpenRouter key (or explicit `AI_MODEL_OFF=1`). This checks configuration, not provider availability. Every real model call separately verifies current catalog pricing is zero.
2. Quiesce writers before backup: `systemctl --user stop pmo-watchdog.timer pmo-watchdog.service pmo-api.service`. Keep PostgreSQL running.
3. Create and verify a backup in one command: `node scripts/backup-restore.mjs`. It uses the backup role, records SHA-256 and size, restores to a new disposable database, compares every public table's row count and content hash, then drops only that verification database. Source rows are never restored over. A failed restore/check is FAIL, not a successful backup claim. Keep the dump private under `data/backups/` and copy it to approved off-machine storage.
4. Run new checksum migrations on a restored copy before local activation. Never edit an applied SQL file. New tables need tenant policies and backup table/sequence grants.
5. Build with `npm run build`; start with `systemctl --user start pmo-api.service pmo-watchdog.timer`. Verify `curl -fsS http://127.0.0.1:3000/api/ready`. Process status and `/api/health` alone do not prove DB readiness.
6. Smoke login, dashboard, Assistant, manual norms, history, planner, suspensions and readiness. Keep operational smoke separate from synthetic business fixtures.
7. Recovery: preserve the failing build/config and dump; restore into a new DB using `pg_restore --exit-on-error`, verify it, then explicitly select that DB in private service configuration and restart. Do not overwrite the original DB blindly. The one-command verification script deliberately never performs destructive in-place recovery.

AI queue retries are leased and bounded: 3 attempts, 65-second rate backoff, 15-minute expiry, up to 100 pending jobs per tenant and 20 per user. The worker rechecks current access and permissions. Computed answers remain visible while waiting. `node scripts/run-ai-answer-jobs-once.mjs` performs one operator-triggered worker tick; the API normally dispatches every five seconds. Model-off answers never depend on provider availability.

Use `node scripts/run-phase6-live.mjs` for scratch-only live evaluation. State is resumable; use a new `PHASE1_EVAL_STATE` path for a genuinely new run rather than counting cached prior results. Results distinguish verified model answers from deterministic fallbacks. Use `node scripts/probe-free-models.mjs` with `PMO_PROBE_MODELS` for paced minimal/realistic synthetic diagnostic calls.

Full acceptance uses `scripts/verify-phase6-final.mjs`; individual failed checks can be rerun with `scripts/run-all-e2e.mjs --exact=<name>` against an explicitly configured scratch API/database. Never run business tests against the local client DB.

## Delivered behavior

Four-pillar metrics have deterministic formulas, scope, timestamps, source evidence, formula versions, provenance and confidence. Missing denominators and missing business inputs are unavailable. Project summaries are small; activities, departments, evidence, history and draft lists load on demand. Q&A routes VI/EN intents deterministically; models explain validated metric results and narrative evidence. Invalid JSON/figures/citations trigger one repair with a different configured free model, then a labeled computed answer. Cited answers and their figures are retained.

Schedule and KPI changes remain drafts until CEO/Admin approval rechecks the source fingerprint and writes official changes, baseline history and audit together. Self approval records author, approver, a required reason and `self_approved=true`, visible in audit history.

Suspensions support project, zone and explicit activity package scopes. Approval freezes membership, a versioned four-pillar snapshot with source revisions, and reference rates where signed inputs and approved observations exist. Overlapping holds remain enforced; unrelated scoped work and evidence/safety reporting stay available. Resume review compares current facts with the frozen snapshot, then prepares a governed draft re-baseline. Certified quantity/norm/capacity inputs drive workforce arithmetic; remobilization and ramp-up remain explicit. Missing or infeasible inputs never cause a relaxed rate target or fabricated recommendation.

Department mapping CSV import and data-quality corrections use preview, validation and CEO/Admin approval. The existing upload contract is retained. NULL attendance cannot be corrected by this import. Executive cards, attention, weekly digest, timeline and hold summaries use existing components and VI/EN labels. Phone daily reporting and issue capture preserve the existing offline queue.

## Client inputs still required

- Signed working calendars, holidays, approved leaf classifications and activity weights, and sufficient approved progress observations.
- Verified activity-to-work-item links, quantities, units and trades; department mappings supplied through the governed CSV flow. No local department or mapping was created.
- Manual productivity norms with trade, unit, output per worker-day, source, confidence and owner; certified workforce/equipment capacity, remobilization and ramp-up inputs.
- Actual-cost ledger and allocation if CPI is required. Payments are cash movement, not actual cost.
- Explicit material need dates, reservation/condition evidence and drawing validity/revision decisions where resume review requires them.
- Certification owners remain unset as instructed. Two pilots are still unnamed; coverage includes all authorized projects and states COMPLETE / PARTIAL / UNKNOWN.

The 28 NULL-headcount records remain unavailable and unchanged. They are not imputed. The Phase 0 reconciliation covers a DEMO_SNAPSHOT: 5 unambiguous, 0 ambiguous and 28 unconvertible legacy records. The current manpower-plan reconciliation is separately reported; neither is evidence of full client-data coverage.

## Limits

Free-provider entitlement, rate limits, timeouts and malformed answers remain possible. Published benchmarks do not establish construction-domain correctness. The deployment verifies zero catalog pricing at call time and never switches to a paid model. Synthetic scale and tenant tests prove tested behavior, not production client-data completeness. Existing legacy endpoints and full metric diagnostic output can still be large; normal dashboard paths use scoped calculation and pagination. No RFIs, budgets or change orders were added.


## Final acceptance and commits

| Item | Status | Commit / evidence |
| --- | --- | --- |
| P4.1 lifecycle and suspension storage | PASS | e959dea |
| P4.2 scoped suspend approval and frozen rates | PASS | 6bba25e |
| P4.3 current four-pillar resume review | PASS | 1ccca76 |
| P4.4 certified resource arithmetic and draft resume baseline | PASS | 69c9d08; gate KPI version correction |
| P4.5 validated bilingual explanations | PASS | e97e343 |
| P4.6 suspend/resume/history UI | PASS | 6167ef5 |
| Phase 4 gate and local activation | PASS | 7385d70; PHASE4_REPORT.md |
| P5.1 governed department CSV import | PASS | a495be9 |
| P5.2 quality export and governed corrections | PASS | 1e06829; quantity synchronization follow-up 5d61b05 |
| P5.3 executive dashboard and digest | PASS | 9979775 |
| P5.4 supported pillar aging/status | PASS | b040c85; unsupported material need comparison remains unavailable |
| P5.5 phone capture and existing offline behavior | PASS | 4ef3a69 |
| Phase 5 gate and local activation | PASS | c11eedc; PHASE5_REPORT.md |
| H1 resumable runner | PASS | a412ebe; invalid-artifact repair dc4e953; measured free fallback 6f754e1 |
| H1 complete live model coverage | BLOCKED | 29/32 cumulative; three AI_TIMEOUT fallbacks; live-reconciliation.json |
| H2 tenant/user caches and durable rate-limit queue | PASS | 1b594fb; new migration 9999bf |
| H3 scale targets | PASS | 0b39651; final performance correction 4aa61a0 |
| H4 new-table/endpoint tenant isolation | PASS | d6817a4; synthetic second tenant and deliberate scratch RLS-negative control |
| H5 operations, config and secrets | PASS | ac174d3; final post-commit secrets scan passed |
| H6 full sweep, corrections, backup, rehearsal, deployment and smoke | PASS | source 4aa61a0; final-acceptance.json |
| Three optional legacy live suites | SKIPPED | ai-live-openrouter, ai-srs-evaluation, demo-real-ai; dedicated H1 evaluation ran separately |

There are no unresolved functional FAIL items. Free-model coverage is not counted as a functional PASS.

Final implementation commit: `4aa61a05ec15e8397935ff4e8a0a757f6f357a98`. Exact source SHA-256: `6e8259924ef79899449af6f50ebeceadbd2927bfdfd0e899c60853b4c4600ff4`. The later handover commit changes documentation/evidence only.

The full sweep ran once at `9e035763c9eecd17b2ad98ca38652e8ddf77fe0e` / source `1684e1f4c0c5201b063342c9f32461dbc6507622e7f5c4d13dd9fdef9983afd2`: 161 PASS, 27 FAIL, 3 SKIPPED and 3 helpers. Targeted corrections recover all 27 failures, yielding 188 passing original runnable suites. Two added pure regressions also pass. Phase 1 metrics, Phase 2 payload/evidence and dashboard, and the Q&A cache were rerun after the source corrections. The original full-sweep failure receipt is retained; this is not a claim of a second all-green full run on final code.

Fixture-dependent legacy tests used a fresh scratch restore of the verified local demo backup, preserving their golden numeric assertions. Other follow-ups used synthetic scratch fixtures. The original full-sweep failures also exposed invalid admin-role defaults, an external BASE_URL overriding suite-owned APIs, outdated project/approval contracts, translated UI selectors, and baseline cleanup dependencies. The demo-date check previously hardcoded local read-only SELECTs; it now uses scratch connection settings. No local business writes resulted from that defect. The schema audit excluded SQL syntax/functions/derived aliases while retaining a negative control for an actual missing known-table column. Late matching issues now survive narrative relevance selection before the bounded prompt limit.

## Measured performance and local activation

Synthetic scale: three projects with 5,001 activities each (15,003 total), 30,006 observations. Before the final correction, the full sweep measured first-project cold dashboard API 2,783 ms and browser navigation 3,689 ms, both over target. Query instrumentation then measured fingerprint serialization at 465–634 ms and change-event reads up to 309 ms. The fix hashes immutable change-event IDs/content hashes instead of repeatedly serializing their metadata, returns observation dates as text, and keeps a bounded 30-second tenant/user/permission/source-revision dashboard cache. Draft bookkeeping does not invalidate unchanged metrics. AI and approval source reads stay fresh. No new index migration was needed.

Final same-fixture measurement: cold dashboard APIs **1,590 / 1,632 / 1,238 ms**, planners **1,406 / 1,578 / 1,304 ms**, model-off Q&A **1,360 / 1,503 / 1,198 ms**. Dashboard summaries are **9,700 bytes**. Browser navigation is **795 ms**, using the revision-checked cache after earlier API reads; it is not a cold browser claim. Targets remain dashboard <2 seconds and planner <3 seconds. Full-scope diagnostics can still be expensive; normal summaries and detail sections calculate only their requested scopes. An earlier unscoped scale attempt did not complete, so it provides no valid before-latency ratio.

Final local backup: `data/backups/pmo-before-phase6-20261008134454506.dump`, **21,587,498 bytes**, SHA-256 `840e318724d96ccbd6617b66042396054600bade940bc6d5113c47fafc719bac`. It was restored and every public table content/count verified. Pending migration was rehearsed on that restored copy with API smoke before local application. Only `9999bf_ai_answer_jobs.sql` was newly applied at this gate; prior Phase 4/5 migrations were already deployed. No seed or password reset was run. `/api/ready` returned 200.

All **11 local smoke checks PASS**: readiness, login, dashboard, Assistant/evidence, norms, history/four-pillar snapshot, planner, suspension, readiness/executive, all-authorized-project coverage and logout. Local dashboard navigation is **1,650 ms cold / 1,067 ms warm**, summary **9,998 bytes**, 864 activities. The Assistant produced a validated model answer in **9,408 ms** and retained the cited metrics. History loaded in **2,632 ms**; norms in **817 ms**. These are demo-snapshot measurements, not certified full-client scale. All three authorized project coverage statuses remain UNKNOWN; owners remain unset. Final post-smoke invariant checks confirm all 28 NULL-headcount rows are byte-for-byte unchanged, departments remain 8 and mappings remain 0.

## Free-model evidence

Priority is Inkling, Ling, then the measured Liquid free fallback, followed by eligible configured free routes. Every real call verifies current zero pricing. Inkling minimal and realistic probes returned HTTP 403 entitlement restrictions; it is not bypassed or counted as available. Ling's minimal probe took 1,188 ms and realistic probe 23,002 ms, illustrating why published throughput cannot replace task latency or correctness checks.

Three Phase 6 evaluation receipts are preserved in `artifacts/phase6/live-reconciliation.json` with code versions: original baseline 29/32 validated and three timeouts; preferred-model first pass 24/32 with seven invalid artifacts and one timeout; retry of only those eight failed questions recovered five. Cumulative preferred results are 29/32: Ling supplied 26 validated answers (median 2,482 ms), Liquid three (median 12,881 ms including repair/fallback). Remaining questions are VI weekly digest, four-pillar status and earned-progress percentage, all AI_TIMEOUT. Their deterministic fallbacks passed numeric/citation checks. This cumulative result spans versions and is not a fresh single-pass final-code result. Published benchmark rankings were not verified as construction-domain accuracy.

No further approval questions block this implementation. Client inputs listed above remain necessary before meaningful certified recovery recommendations. Backup storage is currently local; off-machine retention and full-client UAT remain operational work outside this local acceptance.

Evidence: `artifacts/phase6/final-acceptance.json`, `suite-reconciliation.json`, `full-sweep-acceptance.json`, `scale-final-red.json`, `scale-green.json`, `schema-followup.json`, `deployment.json`, `local-smoke.json`, and `local-post-invariants.json`. Private dumps and real-data browser screenshots remain ignored under `data/backups/`.
