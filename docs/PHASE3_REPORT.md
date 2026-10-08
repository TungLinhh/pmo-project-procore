# Phase 3 gate — 2026-10-08

Phase 3 is complete and deployed locally. Stop here; Phase 4 is not started.

## Results

| Item | Result | Evidence / limit |
| --- | --- | --- |
| S0–S2 carried forward | PASS | Committed as `af521ab`; not rerun between steps. Included once at S6. |
| S3 draft and approval | PASS | `eb8069f`; nine scratch checks. Draft creation leaves official dates unchanged. Approval uses the shared CEO/Admin policy, fingerprint recheck, baseline version, mapped department deadlines, explicitly bound KPI periods, history and audit in one transaction. Audit failure rolls back. Self-approval requires a reason and records author, approver and flag. |
| S4 explanation | PASS | `e1a4d30`; six regressions: valid, invented number/date, malformed JSON, timeout, model off. Invalid output retries once; bounded deterministic fallback. No notice is sent. |
| S4 single live call | PASS | One synthetic free OpenRouter completion: `nvidia/nemotron-3.5-lightning:free`, 11,572 ms, 237 prompt / 141 completion tokens, reported cost $0. JSON and figures validated. This is not a new 32-question evaluation. |
| S5 screen | PASS | `9e0f933`; scratch browser: draft → approve → dashboard loaded and official finish verified → approval history visible. Existing components; VI/EN labels and editable draft notices. Draft/activity lists are paged. |
| S6 regression gate | PASS | 16 phase suites, 199 assertion groups; backend lint, frontend lint and build passed. One historical-fixture failure was corrected and only that check rerun. |
| S6 performance | PASS | Complete, explicitly synthetic 864-activity chain: planner plus recovery 30.4 ms; target <3,000 ms. No real missing values were filled. |
| Backup / restore / rehearsal / local migration | PASS | Restore content hashes matched every pre-existing table. Rehearsed `9999bb_planner_drafts.sql` on restored copy, then applied locally. Existing business table hashes remained unchanged. New tables have tenant isolation, forced RLS and backup grants. |
| Local browser smoke | PASS | Ready, login, dashboard, Assistant with retained deterministic fallback, norms, four-pillar history, plan screen, authorized coverage and logout. |
| Real project calculation / headcount | BLOCKED | Missing inputs remain unavailable; no real schedule approval or synthetic business fixture was created locally. |
| Phase 4 implementation | SKIPPED | Awaiting the user's go. |

## Test and version evidence

Tested source SHA-256: `3859d340094269eefa51686e29e8ec9632089296803a349cdb4cf97ccd8056f7`.

The full pass began at application commit `9e0f933fee57cab6f002588671b50ef83af1cdb2`, with S6 scripts present. Its sole failure was the pre-history upgrade fixture: it removed `9999az` but retained the new dependent migration. The fixture now excludes all migrations at and after the history boundary. Its original bootstrap, restore and coverage assertions remain. Only this check was rerun; application source did not change after the full pass. The final source manifest includes that fixture correction. The final gate commit is recorded in `artifacts/progress.log`.

- `artifacts/phase3/final-regressions-initial.json`: original full pass, including the failure.
- `artifacts/phase3/final-regressions.json`: final results and the isolated correction.
- `artifacts/phase3/final-code-version.json`: file-level source hashes.
- `artifacts/phase3/drafts-{red,green}.json`, `explain-{red,green}.json`, `ui-{red,green}.json`: step evidence. The reused authority helper already passed before S3; newly introduced paths failed before implementation. An initial schedule-fixture column mistake was also corrected before the endpoint red run.
- `artifacts/phase3/explain-live.json`, `performance.json`, `deployment.json`, `local-smoke.json`: live, timing and operational receipts.

No full phase suite was repeated between steps. The Phase 2 upgrade fixture alone was rerun after its gate failure. Frontend lint exits successfully with warnings, including the Plan change reset effect; this is not a warning-free claim.

## Local deployment and timings

Restore-tested backup: `data/backups/pmo-before-phase3-20261008061017943.dump`, 21,516,846 bytes.

SHA-256: `1bc26286fc8514fd25cf61e3caa2221e0234ada48a18ef0054c2732cad0ed9f9`.

Real local dashboard navigation: **870 ms cold / 244 ms warm**; metrics summary **8,478 bytes**, 864 activities. Norm screen 322 ms; plan screen 156 ms; history snapshot 2,248 ms. Assistant smoke took 18,550 ms and returned a validated **deterministic fallback, AI_TIMEOUT**, with cited evidence retained. Its fallback behavior passed; this does not establish live Q&A provider availability or change the earlier live-evaluation acceptance status.

The restored rehearsal database was dropped. Local readiness was confirmed after deployment. No synthetic project, department, mapping, norm or draft was added to the local business data. Login/logout and the requested Q&A smoke create their normal session/audit/answer-evidence records.

## Inputs still missing

Current local verification: **8 departments**, **0 activity-to-department mappings**, **28 NULL headcounts**, **0 signed calendar policies**, **0 planner drafts**. No departments were created. BTE-WP4-HBC has **161 missing durations out of 864 activities**. Real department shifts return `UNAVAILABLE`, reason `no activity-to-department mapping`; the visible empty-state message is translated in VI and EN. Mapped department shifts are exercised by the synthetic engine fixtures.

The three authorized projects have completeness **UNKNOWN**: BTE-WP4-HBC, HBG-LVK-BCTH and HBG-MCR. Certification owners remain unset. Do not describe this as full client data. The Phase 0 reconciliation reference covers the **demo snapshot**; the current project's reconciliation reports 1 unambiguous, 0 ambiguous and 0 unconvertible plan records. The 28 NULL daily headcounts stay unavailable, without imputation.

Before real planning can apply: supply recorded durations, signed calendars and duration/end-boundary semantics, approved activity weights for earned-progress calculations, activity-to-department mappings, quantities/trades/units, certified norms, current workforce/capacity and approved mobilization/overtime/cost inputs. Productivity/headcount remain unavailable and link to the manual norm table. Norm ownership alone is not certification.

KPI numeric target values are preserved. Only target periods with an explicit approved `planner_kpi_bindings` relationship shift; unbound or locked periods stay unchanged and are reported unavailable. No KPI relationship is inferred from a name. The planner API accepts recovery choices, but current real source data supports no certified resource-based recovery option; the screen defaults to the computed delay plan and shows unavailable options.

## Remaining risks and limits

- Numeric/date validation proves source membership, not the semantic quality of model prose. The live explanation's wording still needs human review. Notices are drafts and are never dispatched.
- Approval uses table locks to serialize against existing writers that do not share the project lock. This prevents stale overwrites but can block unrelated project writes briefly. Larger concurrency testing belongs to Phase 6.
- The 864-item timing is a complete synthetic case. Real data returns unavailable; no real-data CPM speed or recovery feasibility is claimed.
- The manual norm table records norms; it does not itself certify them. Certified resource data remains a prerequisite for labor/overtime recommendations.
- Department mapping import remains backlog work for Phase 5: CSV template, preview, validation, CEO/Admin approval and history. It was not built here.

## Questions before Phase 4 — proposed defaults

1. **Scoped lifecycle:** keep project ACTIVE while only a zone/package is held; maintain hold state per explicit scope. Whole-project approval sets SUSPENDED. Overlapping holds block release until all are released. **Default: yes.**
2. **Scope membership:** freeze explicit activity membership when a suspension is approved; never infer package membership from names. Missing package definitions are UNAVAILABLE. **Default: yes.**
3. **Reference rates:** use the trailing four calendar weeks with the signed working calendar. No signed calendar, approved weights or usable history means UNAVAILABLE, with no invented reference rate. **Default: yes.**
4. **Evidence during a hold:** permit safety, issue and factual evidence logging; block official held-scope schedule changes except through the governed resume approval. No automatic contract/payment changes. **Default: yes.**
5. **Resume inputs:** require approved norm certification, remaining quantities, capacity, remobilization and ramp-up evidence. Missing inputs block a compliant headcount recommendation rather than relaxing the required rate. **Default: yes.**
6. **Owners and pilots:** keep certification owners unset and cover all authorized projects with completeness labels until the client supplies owners and names the two pilots. **Default: yes.**
