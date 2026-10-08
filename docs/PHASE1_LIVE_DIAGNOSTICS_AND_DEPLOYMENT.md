# Phase 1 live diagnostics and local deployment

Checkpoint: 2026-10-08 UTC. Phase 2 has not started. This report supplements the historical [Phase 1 acceptance report](PHASE1_IMPLEMENTATION_REPORT.md).

## Results

| Item | Result | Evidence |
| --- | --- | --- |
| Timeout diagnosis and targeted fixes | PASS | Minimal/realistic probes, reasoning/JSON ablations, three old-code failures followed by three passes |
| Full live evaluation | **BLOCKED** | Four validated model answers; question five hit upstream `AI_RATE_LIMITED`; remaining 27 questions were not attempted |
| Existing Phase 0 regressions | PASS | 30/30 groups, scratch database, including legacy suites |
| Existing Phase 1 regressions and mock evaluation | PASS | 59/59 groups, including 32 SQL-oracle VI/EN questions and three legacy suites |
| Transport, build, backend syntax, whitespace checks | PASS | Saved logs in `artifacts/phase1-diagnostics/` |
| Backup, restore verification, migration rehearsal and local deployment | PASS | Full custom-format backup restored to scratch; exact table row-count comparison; both migrations applied atomically |
| Local login, dashboard, Assistant and manual norms browser smoke | PASS | Local Assistant returned a model answer; no business fixtures or norm writes |
| Remaining live-only coverage | BLOCKED / SKIPPED | 28 questions blocked; live digest-cache check and old-code-only migration assertion skipped. Mock cache regression passed |

## Cause and measured alternatives

The realistic probe used the exact captured production weekly-digest prompt on a **synthetic scratch dataset**, with eight metric claims and one narrative record. It contained 5,038 characters: approximately 1,260 tokens by characters/4, and **1,430–1,593 input tokens** according to completed provider responses. This is well below the tested models' context limits. There is no evidence that prompt size caused the timeouts. Failed calls have no authoritative token usage; estimates are labeled accordingly.

Calls were serialized and paced at no more than ten starts/minute. Direct diagnostics deliberately bypassed application admission to isolate upstream behavior. The application evaluation used its normal admission controls. No `AI_TENANT_LIMIT` rejection caused either rerun to stop.

| Free OpenRouter model | Minimal latency / input tokens | Realistic latency / input tokens | Realistic output validation |
| --- | --- | --- | --- |
| `nvidia/nemotron-3.5-lightning:free` | 6.133 s / 28 | Timeout, observed 47.736 s / unavailable | No completed answer; optional reasoning disabled: **13.212 s / 1,593, valid** |
| `nvidia/nemotron-3-ultra-550b-a55b:free` | 5.340 s / 28 | 32.041 s / 1,593 | Valid, but exceeds the application's 20-second Q&A budget |
| `liquid/lfm-2.5-2.6b:free` | 2.722 s / 27 | 11.461 s / 1,430 | Markdown-fenced JSON rejected; supported JSON mode: **8.203 s / 1,430, valid** |
| `inclusionai/ling-3.0-flash-sante:free` | 0.893 s / 33 | 11.257 s / 1,541 | Markdown-fenced JSON rejected; optional-reasoning-disabled retry received HTTP 429 in 0.374 s |
| `google/gemma-4-26b-a4b-it:free` | HTTP 429 in 0.326 s / unavailable | HTTP 429 in 0.448 s / unavailable | BLOCKED upstream |
| `thinkingmachines/inkling-small:free` | Not measured | HTTP 403 in 0.111 s / unavailable | BLOCKED by upstream harness entitlement |

Minimal calls requested only `{"ok":true}` with a 128-token output cap. Lightning used 126 of its 128 completion tokens for reasoning and did not return valid JSON. Realistic probes allowed 4,096 completion tokens to separate output truncation from latency. Ultra spent 614 tokens on reasoning; Liquid and Ling spent 1,099 and 1,269 respectively. The ablation retained mandatory reasoning for Liquid and disabled only optional reasoning for Lightning. All successful realistic responses were replayed through the **production schema, exact metric-value and citation validator**, rather than counted from HTTP status alone.

Realistic response headers arrived in 0.491–0.810 seconds, including Lightning's incomplete response. The delay was after headers, consistent with upstream inference/body delivery; the available telemetry cannot distinguish provider queueing from generation time. The direct probe timeout was configured for 45 seconds; cancellation was observed at 47.736 seconds. Production Q&A has its own enforced total deadline.

Application settings contributed: the old routing policy split the 20-second budget across two primary attempts and a fallback, giving a slow primary roughly 6–7 seconds per attempt. The generic transport's longer ceiling did not override that outer deadline. The route's outer 30-second timeout was not the first limiting deadline. Realistic provider times of 11–32 seconds, and longer tails, exceeded those allocations. Upstream 429 responses are a separate availability problem. These measurements are individual observations, not latency percentiles or a promise of free-model capacity.

OpenRouter documents that reasoning consumes completion tokens and may be mandatory; it also documents upstream free-model quotas independently of our admission limits. See [reasoning tokens](https://openrouter.ai/docs/guides/best-practices/reasoning-tokens) and [API limits](https://openrouter.ai/docs/api_reference/limits).

## Changes and regression evidence

- `backend/src/lib/ai/transport.js`: metric Q&A tries each candidate once, reserving a fallback and allocating 70% of remaining time to the first candidate. Generic retry behavior stays unchanged.
- `backend/src/lib/ai/providers.js`: metric JSON requests disable optional reasoning and use JSON mode only when the catalog advertises support. Mandatory reasoning remains enabled. Generic calls retain their existing options.
- `backend/src/lib/ai/metric-qa.js`: numeric questions omit unrelated narrative excerpts; causes and weekly digests retain relevant narratives, and change questions retain audit events. JSON fences remain invalid. Numeric/citation validation is unchanged.
- Total Q&A latency remains bounded at the existing 20 seconds by default; tenant admission remains 12/minute and two concurrent requests by default. No quota or latency ceiling was raised. No native tool calling was added.

`tests/e2e/phase1-live-routing.mjs` exercised the saved pre-fix Phase 1 source in `/tmp/pmo-phase1-live-before`, then the current source:

| Regression | Old behavior | Fixed behavior |
| --- | --- | --- |
| Preserve fallback opportunity | FAIL: primary called twice | PASS: primary then fallback, first allocation 13–14 seconds |
| Provider request options | FAIL: actual request enabled `effort: low` for optional reasoning | PASS: optional disabled, mandatory retained, JSON only if supported, generic unchanged |
| Numeric prompt scope | FAIL: unrelated daily note sent | PASS: narrative list empty for numeric-only question |

Artifacts: `routing-before.json`, `routing-after.json`, `probes.json`, `ablations.json`, `probe-validation.json`, `live-summary.json`, and the associated logs under `artifacts/phase1-diagnostics/`. Provider keys were never written to artifacts. Diagnostics used synthetic prompts only.

## Live acceptance

The final run used Liquid followed by Lightning, both catalog-verified free routes. Questions one through four returned **model** answers with matching SQL-oracle values and valid citations in **5.935, 6.641, 4.569 and 5.236 seconds**. Question five received `AI_RATE_LIMITED` and correctly returned a cited deterministic fallback in 0.376 seconds. The remaining 27 questions were marked unattempted/blocked to avoid consuming more quota. The complete run has **26 PASS, 28 BLOCKED, 2 SKIPPED, 0 FAIL** across 56 groups, but the 32-question **live evaluation remains BLOCKED**. Deterministic fallback is not a live-model pass.

An earlier rerun validated three model answers before a 20.001-second timeout. Together the runs show that the routing fixes produce valid model answers, while upstream capacity and long latency tails still prevent full live acceptance. They do not prove all intents live. Local deployment did not replace the tenant's configured model order; the smoke used its existing configuration.

Detailed final evidence: `artifacts/phase1/live-final.json`; earlier attempt: `artifacts/phase1/live-rerun.json`.

## Local database deployment and smoke

Backup: `data/backups/pmo-before-phase01-20261008003038845.dump`, **19,628,385 bytes**, 1,104 archive entries, SHA-256 `ee87bb504fc53822069b382f509912c2c1bc0a275286768554affe3f025c12ab`.

The API and watchdog were paused before backup. An initial preflight encountered a database shutdown and stopped before creating a backup or changing tables; starting the database through systemd and verifying SQL connectivity resolved it. The successful backup was restored to a new scratch database, and every public table's row count matched the quiesced source. Migration rehearsal preserved existing business row counts. Scratch was dropped afterward.

`backend/scripts/migrate-only.mjs` applied the two checksum-tracked migrations, `9999ax_phase0_controls.sql` and `9999ay_phase1_metrics.sql`, under one transaction and advisory lock, first on the restored scratch copy and then locally. It deliberately does not run demo seeds, reset passwords or rebase dates. Ledger output: two applied, 63 skipped, 65 ordered migration files. Backup SELECT grants were verified for the affected manpower table and all three new Phase 1 tables. Existing business table counts were unchanged.

The local database contained four projects, 990 activities and 33 daily-manpower rows before migration. **All 28 NULL-headcount rows remain NULL.** The earlier 5/0/28 reconciliation is explicitly the demo snapshot, not a certification of full client data. The local smoke selected project 1, whose project-scoped report counted 1 unambiguous / 0 ambiguous / 0 unconvertible rows and marked current dataset coverage `UNKNOWN`. That scoped count does not erase the 28 NULL rows elsewhere in the database. Client-data completeness still requires owner confirmation.

Browser smoke passed login, dashboard metrics/provenance, Assistant answer/source, and manual norm screen including VI labels. CPI and headcount recommendations remained unavailable; the norm table contained no versions, and smoke created none. Assistant produced a model response in 3.127 seconds. The dashboard check, including metrics/data-quality reads and screenshot, took **32.744 seconds** for 864 activities: functional PASS, with a remaining performance concern requiring profiling before an enterprise latency claim. This is not an isolated metrics-query benchmark.

Local browser screenshots stay in ignored `data/backups/phase01-smoke/`; they are not public evidence fixtures. Login/logout and Q&A create their normal session/audit/telemetry records; no business data was fabricated. The API, database and watchdog timer were restored to active; `/api/ready` returned HTTP 200 with database `ok` after maintenance.

Deployment evidence: `artifacts/phase1-diagnostics/deployment.json`, migration logs, `smoke.json` and `smoke.log`. Restore verification compared row counts; it is not a claim of a field-by-field post-migration reconciliation.

## Repeatable checks

```sh
node tests/e2e/phase1-live-routing.mjs --root=/tmp/pmo-phase1-live-before --label=before
node tests/e2e/phase1-live-routing.mjs --label=after
PHASE0_LEGACY=1 node scripts/run-all-e2e.mjs --filter=phase0-controls
PHASE1_LEGACY=1 node scripts/run-all-e2e.mjs --filter=phase1-metrics
PHASE1_CAPTURE_PROMPT=1 node tests/e2e/phase1-metrics.mjs --label=diagnostic-fixture
node scripts/diagnose-phase1-live.mjs
node scripts/diagnose-phase1-live.mjs --ablate
PHASE1_PORT=3362 node tests/e2e/phase1-metrics.mjs --live --label=live-final
node scripts/report-phase1-live-diagnostics.mjs
```

The first command intentionally fails against the saved pre-fix source. Test suites create/drop their own scratch databases. Live commands require available upstream quota and may exit blocked. Deployment and local smoke scripts are explicit operator actions, separate from regression suites; do not include them in ordinary test runs.

Next gate: review [PHASE2_PLAN.md](PHASE2_PLAN.md) and wait for the owner's “go.”
