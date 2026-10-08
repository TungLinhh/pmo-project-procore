# Phase 3 plan — Schedule Change Planner

**PLAN ONLY. Awaiting the owner's “go.”** Phase 3 implementation and its migration have not started. Phase 4 Suspension & Resume is excluded.

## Outcome and files to touch

A user selects an authorized project/activity scope and supplies a deadline or delay. A deterministic planner computes remaining CPM, critical path, consumed float, department deadline shifts, and supported KPI retargets. It offers two or three recovery options when evidence supports them. Missing norms, capacity, cost, calendars, or mappings remain unavailable. The LLM explains computed options and drafts notices; it cannot invent or apply dates, figures, dependencies, headcount, or KPI targets.

| Area | Planned files |
| --- | --- |
| Pure planner and request/output contracts | New `backend/src/lib/schedule-planner/{inputs,calculate,recovery,contract}.js`; JSDoc/schema validation, no TypeScript |
| Verified schedule/calendar and resource calculations | `backend/src/lib/cpm.js`, `deadline-replan.js`, `manpower-plan.js`, `work-item-productivity.js`; reuse existing functions where units/calendar semantics match; no duplicate CPM engine |
| Fingerprints, snapshots and approval | `backend/src/lib/schedule-proposal.js`, `proposal-approval.js`, `baseline.js`, `project-events.js`, `project-snapshots.js`; extend fingerprints to every planner input/version |
| Routes and existing scenario storage | New `backend/src/routes/schedule-planner.js`; mount in `backend/src/index.js`; integrate verified paths in `routes/schedule-compress.js`, `pillar-scenarios.js`, `projects.js`, and `ai-assistant.js` |
| Optional free-model explanation | New `backend/src/lib/ai/planner-explanation.js` and JSON schema; existing `transport.js`, `limits.js`, catalog and deterministic fallback |
| Existing UI | Small planner panel in existing project/Assistant/scenario review flows; `frontend/src/components/CompressPanel.jsx`, `frontend/src/hq/Assistant.jsx`, current governance review screen and `frontend/src/i18n/{vi,en}.js` |
| Schema, tests and docs | New `backend/drizzle/9999bb_phase3_schedule_planner.sql`, rank registration in `db/migrate.js`; new `tests/e2e/phase3-planner.mjs` plus existing runner; planner contract/report and guide updates |

These are proposed touch points. Before editing, trace actual callers and narrow changes; preserve existing compression and deadline-draft compatibility.

## Migration plan

One new checksum-tracked migration, tentatively rank 55. Never edit deployed Phase 0–2 SQL.

1. Reuse `schedule_scenarios` as the scenario lifecycle authority where its verified constraints fit. Add a schema-tagged planner input/result and links to reviewed source snapshot, immutable baseline version, and source fingerprint. Store options and per-activity/department changes as tenant/project-scoped child records, rather than a second competing approval lifecycle.
2. Add versioned department KPI definitions/targets and explicit overrides where existing project-level `kpi_targets` cannot represent them. Preserve formula, unit, direction, owner/sign-off status, effective period, prior version and approving decision. Do not backfill invented owners, weights, rates, costs, calendars or targets.
3. Add required unique/idempotency and lookup indexes from actual queries. Apply tenant_id, FORCE RLS/helper policies, explicit app grants and pmo_backup SELECT grants to each new table/sequence.
4. Extend history capture/allowlists through this new migration. Keep proposal, option selection, official application, immutable baseline/snapshot, KPI changes and approval audit in one transaction. Retain all four pillars and old snapshot readers.
5. Rehearse migration and populated backup/restore on scratch copies. Deployment is a separate review gate after Phase 3 acceptance.

The existing `schedule_baselines.source_scenario_id` references `pillar_scenarios`, not `schedule_scenarios`; verify and model the new planner decision link explicitly rather than inserting an incompatible ID.

## Deterministic flow and approval

- Resolve activity names against authorized records. Ambiguous names and “three weeks” without calendar/working-week meaning require a scope/unit choice. The model can suggest candidates; it cannot silently pick one.
- Freeze source revisions and use approved project calendars in Asia/Ho_Chi_Minh. Preserve completed actuals and approved dependency constraints. Calculate remaining durations/CPM, cycles, float, and department impacts with source/formula provenance.
- Compute extra average daily workforce and worker-days only from compatible remaining quantity, approved output per worker-day, and available working days. Keep equipment separate. The 28 NULL-headcount records remain unavailable; manual norms are the fallback when accepted observations are insufficient.
- Consider accept-delay, extra labor/overtime, constrained resequencing and explicitly defined scope phasing. Never remove precedence, change scope, assume overtime productivity, or invent cost/capacity to make an option feasible. Missing resource/cost/risk inputs are named; options cannot claim compliance when infeasible or uncomputed.
- KPI retargets preserve earned actuals and signed weights. Manual overrides retain reason/owner and cannot be silently overwritten. Department and activity impacts are visible before approval.
- Save DRAFT only. CEO/Admin selects an option and approves with the current fingerprint rechecked under a project lock. Self-approval requires author, approver, self_approved=true and a reason, visible in audit. Replay converges on one application. Stale inputs return 409 and require recomputation.
- Apply official schedule/deadline/KPI changes, append a new baseline and four-pillar snapshot, and record audit/history atomically. Rollback is a new compensating approved decision/version.
- Send only minimum authorized structured inputs to free OpenRouter models. Validate explanation JSON and every figure against engine output; retry invalid output once, then use deterministic rationale. Notice text remains a draft; no sending or contract/payment automation.

Proposed output includes `schema_version`, DRAFT/INFEASIBLE/NEEDS_INPUT status, scoped request, source snapshot/baseline/fingerprint, assumptions/missing inputs, options with before/after dates/critical path/float, workforce/worker-days/equipment/cost/risk evidence, department shifts, KPI target versions, and draft rationale/notices. Model/deterministic provenance remains explicit.

## Test plan

All tests use scratch databases and the existing runner. Capture old-behavior FAIL before fixed-behavior PASS for each new regression.

- SQL-oracle/hand-verified graphs: FS/SS/FF and lag, cycles, concurrent branches, near-critical paths, completed activities, empty graph, missing durations and missing calendars; calendar vs working weeks, holidays and Vietnam date boundaries.
- Delayed slab/deadline scenarios: critical and noncritical delay, float consumption, department propagation, KPI rate/target changes, preservation of actuals/manual overrides, explicit infeasibility.
- Recovery math: compatible quantities/units/trades, worker-days vs average daily workforce, manual norms, NULL headcounts, missing/zero denominators, capacity limits, separate equipment, approved overtime/rates, absent cost/risk inputs. No imputation or guessed business constants.
- Control boundaries: preview and explanation cannot change official rows; assigned drafting vs CEO/Admin approval; audited self-approval reason; stale schedule/link/calendar/norm/quantity/KPI/policy revisions; repeated/concurrent approvals and failure rollback.
- History and compatibility: baseline restore appends; all four pillars/source revisions retained; old snapshot/scenario schema read after upgrade; every new table has RLS/backup grants; populated restore succeeds.
- AI: strict JSON/number/citation checks, one repair retry, deterministic fallback, free-only catalog, tenant admission and latency budgets; throttled/resumable VI/EN live evaluation with N/total and causes. No paid fallback or native tool-calling requirement.
- UI: select scope/deadline/option, missing-data explanations, detailed impact/evidence, draft notices, approval and stale conflict, VI/EN; lazy/paged sections and measured realistic/local performance.
- Re-run full Phase 0–2 and Phase 3 sets on a recorded source hash; report PASS/FAIL/SKIPPED/BLOCKED. Do not deploy without review.

## Questions with defaults

The 22 approved policies remain accepted. These ask for concrete execution inputs or clarify delivery behavior:

1. **Which activities/delay and new deadline form the first acceptance example?** Default: a clearly labeled synthetic scratch graph and a three-week slab delay; client acceptance uses an explicitly selected activity and date, never a guessed name or delay unit.
2. **Which signed calendars, leaf weights, department mappings and KPI definitions/targets should be used?** Default: existing approved versions only; missing inputs remain ASSUMED/unavailable and certification owners remain unset. Policy approval does not sign data.
3. **Which manual norms, labor/equipment capacity, overtime productivity/rates, cost currency and recovery constraints are approved?** Default: recorded approved inputs only; unsupported workforce/cost options show unavailable. Equipment is separate; NULL headcounts are not imputed.
4. **If evidence supports fewer than two recovery options, may the review show the valid option(s) plus the exact missing inputs?** Default: yes; do not fabricate options or relax capacity/dependencies/deadlines automatically.
5. **Which two projects are the pilots?** Default: leave pilot selection pending as previously agreed; authorization/coverage remains all permitted projects. Do not invent reviewers or certification owners.

No Phase 3 implementation starts until the owner says “go.”
