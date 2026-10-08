# Product vision: AI PMO

Status: **PRODUCT DEFINITION APPROVED — owner accepted all 22 defaults with “yes to defaults”.** Review date: 2026-10-07 UTC. Approval confirms the product scope and default policies recorded in section 10. It does not authorize implementation, sign off individual datasets/formulas, supply missing operational values, or certify production readiness. See [GAP_ANALYSIS.md](GAP_ANALYSIS.md) for current-source evidence and limitations.

## 1. Product promise and first enterprise release

PMO is a construction management platform that connects engineering readiness, material readiness, execution, and money. Its AI explains the current position using traceable evidence and drafts changes for accountable people to decide. A useful answer must distinguish recorded actuals, approved plans, forecasts, and assumptions.

The first enterprise release should make one complete loop reliable: capture actuals → explain deviations → compare recovery options → approve a specific revision → apply it atomically → measure the result against preserved baselines. Existing project controls, daily capture, shop/material approvals, and payment records remain the foundation. Broad feature parity with Procore is outside this release.

The approved architectural direction retains React, Express, PostgreSQL, tenant RLS, and VI/EN. Prefer bounded modules and transactional decision records over a rewrite, microservices, or full event sourcing. Existing pure calculation libraries should own calculations; API boundaries own authorization and validation; the LLM owns wording and interpretation of user intent.

## 2. Four pillars — confirmed owner scope

The owner fixes the four pillars, in product order: **Construction progress, Shop Drawings, Materials, Payments**. Construction includes schedule, work items, daily reports, issues and manpower. Each pillar must have metrics, an attention queue, queryable history and AI-readable facts. Every feature must serve a pillar or one of the three AI capabilities. [pillars.js](../backend/src/lib/pillars.js) and [pillar-gates.js](../backend/src/lib/pillar-gates.js) represent these domains in a different display order. The optional coded QA dimension serves execution constraints; it does not establish a fifth owner-approved pillar.

| Confirmed pillar | Existing signals | Target enterprise measures | Definition or prerequisite |
| --- | --- | --- | --- |
| Engineering / Shop Drawings | Submitted/approved counts, approval levels, overdue items | Approved readiness against required-by dates; review backlog and age; first-pass acceptance; release rate | Count distinct deliverables and revisions consistently; separate submission, approval, and construction release |
| Materials | Approval and delivery status; physical samples; material gates | Approved procurement readiness; required-vs-arrival variance; overdue packages; accepted quantity vs required quantity | Separate material submittal, procurement package, delivery, and accepted consumption; retain units and work-item links |
| Construction / Execution | CPM, task progress, completion counts, manpower plans and productivity entries | Weighted actual vs planned completion; output per productive day; remaining quantity; critical-path/float changes; workforce vs plan; SPI when supported | Approved baseline weights, calendars, accepted quantities, productivity units, and labor/equipment availability |
| Commercial / Payments | Contracts, invoices, payment requests, paid values, receivables | Certified/accepted value vs invoiced and paid value; payment backlog/aging; cash inflow/outflow; commitments; CPI when supported | Distinguish valuation, invoice, cash, commitment, and accrued actual cost; do not use cash paid as actual cost |

Schedule is the cross-pillar coordination axis. QA/QC and safety constrain acceptable execution and are never traded away silently for a faster finish.

### Metric contracts

Every metric has a code, owner, unit, scope, formula version, source set, as-of time, baseline version, denominator, and data-quality state. The UI and AI must use the same typed deterministic calculation service. Every non-recorded value carries DERIVED / USER_ENTERED / ASSUMED provenance, evidence and a confidence indicator. Formula confirmation is separate from source provenance: verified implementation does not imply owner acceptance.

- Weighted completion = `sum(approved weight × accepted progress) / sum(approved weight)`. Planned completion uses the same weights and baseline at the same as-of date. Summary tasks must not double-count children.
- SPI = EV / PV, using an approved earned-value weighting method. CPI = EV / AC, using compatible accrued actual costs. Missing inputs or a zero denominator return unavailable with a reason, never an invented zero or a mislabeled task-count ratio.
- **Progression rate** is earned progress in percentage points of completion per working day and per week at project, department and activity levels. Compare changes using frozen approved weights and explicit working-day denominators. All three levels must meet the resume requirement. The owner-approved default uses versioned leaf-activity weights, explicit anomaly approval and the approved recovery horizon; actual weights and project calendars still need named owners and validated values.
- Physical productivity is a separate quantity-per-worker-day measure by compatible unit/trade. Derive it from reconciled historical work items/daily reports, with fallback to a manual norm table. Never sum incompatible quantities.
- Workforce measures distinguish people present, average daily people, worker-days, and worker-hours. Equipment uses machine-days or machine-hours separately. Current weekly headcount aggregation needs normalization before comparison with weekly plans.
- Backlog is the count of distinct records in specified actionable states, with due-date, age, as-of time, and full query scope. A retrieved sample or a paginated screen is never the denominator.
- Cash vs progress presents accepted/certified value, invoices, and cash as separate series. It does not imply earned-value accounting.
- On-time delivery must have an agreed treatment of unfinished work. The current OTD endpoint includes unfinished items still within deadline as on-time; it is not simply completed-on-time / completed.

## 3. Relevant Procore capability map

This is a scope comparison against the names of tools in the [official Procore project-level tool directory](https://support.procore.com/products/online/user-guide/project-level), not a claim of equivalent behavior or a plan to clone every tool. Status describes PMO source functionality. P0 means first-release acceptance; P1 means next or conditional on pilot needs; P2 means defer.

| Capability | PMO status | First-release decision |
| --- | --- | --- |
| Schedule | Partial: CPM, dependencies, baselines, compression and scenarios exist | P0: unify approved proposals, calendars, actualized remaining work, reproducible comparisons |
| Daily Log | Partial: reports, weather, manpower, photos and field sync exist | P0: dependable actual capture, review/correction rules and provenance |
| Issues / RFIs | Partial issues; formal RFI workflow missing; imported RFA register exists | P0 issue assignment, due dates, response and closure; P1 formal RFI unless pilot requires it |
| Submittals / Shop Drawings | Exists in core workflows; enterprise controls partial | P0 preserve shop approval chains, material revisions and physical sample controls; resolve chain inconsistency |
| Change Events / Orders | Missing formal commercial variation workflow | P1 minimal change register if pilot needs it; schedule proposals do not substitute for contractual change orders |
| Budget | Missing a dedicated cost-code budget/forecast ledger | P1 conditional; show CPI unavailable until approved cost data exists |
| Prime / Sub Contracts | Partial contract/vendor/invoice register | P0 existing contract controls; P1 prime/sub classification, schedule of values and variations |
| Payments | Exists in core records and approval/posting; enterprise coverage partial | P0 dependable valuation/request/payment traceability and replay protection; banking dispatch deferred |
| Manpower | Partial weekly plans, loading and productivity | P0 normalize units, capacity and approved rates for recovery planning |
| Inspections | Partial QA inspection workflow | P1 richer templates/evidence; retain current basic workflow |
| Meetings | Missing dedicated meeting/minute/action workflow | P2; use linked issues/actions initially |
| Drawings | Partial shop/as-built and BIM-adjacent functionality | P1 controlled drawing references if required; P2 full sheet viewer, revision comparison and markup |

The source-level evidence for each row is in the [existing capability map](GAP_ANALYSIS.md#2-existing-capability-map).

## 4. AI capability A: project Q&A

### Inputs and deterministic engine

Input is a question plus explicit tenant, permitted project(s), locale, date range, as-of date and selected baseline. Resolve ambiguous scope before giving an aggregate. A server-owned allowlist of typed metric tools supplies current numbers. The model must not generate executable SQL. Tools apply tenant/project/module permissions before aggregation and return a consistent data revision or snapshot boundary.

Retrieval supplies narrative facts from authorized issues, daily notes, reports, and other records. Narrative evidence carries record identity, revision and date. Retrieval freshness must be visible; a backfill completion timestamp alone does not prove every record is current.

### LLM role and output contract

The LLM interprets intent, selects allowed tools, explains their results, and summarizes narrative evidence. It cannot invent a total, calculate a new figure in prose without a tool result, or treat an excerpt as a project-wide statistic.

Proposed answer envelope fields:

| Field | Content |
| --- | --- |
| Identity/scope | answer ID, tenant/project scope, user, locale, question, as-of timestamp |
| Metrics | metric ID/code, typed value or unavailable, unit, numerator/denominator, formula version, baseline, source revision and tool parameters |
| Claims | answer text with explicit references to metric IDs for every figure and narrative evidence IDs for factual statements |
| Evidence | authorized record links, revisions, source dates, extraction/tool run IDs and query-definition hash |
| Limitations | missing data, stale sources, conflicting imports, excluded scope and unanswered questions |
| Execution | provider/model, attempt IDs, latency, fallback mode and token/cost telemetry when available |

Every model output must pass a strict JSON schema and claim validation. Invalid output is retried once, then falls back to a deterministic summary. Bound transport retries and output retries together. Label every answer source `model`, `deterministic`, or `mock`; mock output is never operational evidence. Derived differences and percentages are also tool results. Source links open the specific authorized record where possible.

### Approval and audit

Read-only answers need no business approval. Save the question, authorized scope, tool results or reproducible references, source revisions and answer so an authorized reviewer can reconstruct it. A follow-up request to change anything creates a separate proposal; asking a question never applies a change. Retention and external-model data eligibility require policy confirmation.

## 5. AI capability B: schedule change planner

### Inputs

A user supplies a target deadline or delay cause, affected work items, earliest/latest dates, and constraints. “Slab pour delayed three weeks by rain” requires clarification of calendar vs working days, affected activities, weather calendar, actual work already achieved and whether successor work can proceed. It must not automatically mean “move the whole project finish by 21 days.”

Load the approved baseline, current actuals/remaining quantities, FS/SS/FF links and lags, calendars, engineering/material release gates, department ownership, productivity norms, available crews/equipment, overtime limits, cost rates and contractual milestones. Unknown critical inputs produce NEEDS_INPUT or a clearly bounded sensitivity analysis.

### Deterministic engine

Recompute CPM, target-relative slack/float, critical paths, consumed float, milestone changes and downstream department required-by dates. Preserve completed work and actual dates. Resource, safety and release constraints must be checked in addition to the precedence graph.

Enumerate feasible options from additional crews/equipment, permitted overtime, explicitly approved resequencing, scope phasing, and accepting delay. Compare two or three materially different options when feasible; never fabricate three feasible choices. For each option compute dates, capacity, incremental cost, assumptions, resource bottlenecks, gate violations, and risks. Unknown cost remains unknown. More workers must not imply unlimited linear acceleration.

Department deadlines and KPIs derive from schedule items AND may be set manually. Preserve formula/source status and versioned manual overrides; never silently replace a manual target. Delay reasons remain free text with no cause taxonomy. KPI re-targets follow explicit dependencies and versioned KPI definitions. Show old target, proposed target, rationale and affected owner. The engine does not infer contractual authority from a department name.

### LLM role and output contract

The LLM turns intent into a validated request, explains tradeoffs, and drafts notices. It does not supply authoritative dates, resource quantities or costs.

Each proposed scenario contains: proposal ID and immutable revision; trigger/cause; source baseline; input fingerprint; engine/formula versions; constraints; options with task/date/dependency/resource/cost/KPI differences; feasibility and missing-input flags; critical-path and float comparison; selected option; drafted notices; requester; required approvals; expiry; and idempotency key plus request hash. All numeric option values originate in the engine.

### Approval and audit

Lifecycle: NEEDS_INPUT → DRAFT → SUBMITTED → APPROVED → APPLIED, with REJECTED, STALE, EXPIRED and SUPERSEDED outcomes. Approval binds the exact proposal revision and selected option hash. Material changes require a new revision and approval.

Only CEO/Admin approves. Approval and application are one atomic operation: lock the project/proposal, recheck authorization and source fingerprint, then commit the approval, schedule changes, a new official baseline, KPI target revisions, decision event and audit entries in one transaction. APPROVED and APPLIED describe steps of that successful operation, not unattended later application. AI may persist drafts but has no authority to mutate business state. If the reviewed inputs changed, mark stale and recompute for approval; do not silently apply a different preview. External notices remain drafts until separately authorized for dispatch.

An official deadline must remain unchanged while its change proposal is pending. Existing automatic deadline replanning does not yet meet that rule.

## 6. AI capability C: suspension and resume

### Lifecycle and suspension record

Proposed lifecycle: ACTIVE → SUSPEND_PENDING → SUSPENDED → RESUMING → ACTIVE; CLOSED is a separate terminal state. Suspension must cover a whole project, zone or package, using explicit scope membership and cross-scope dependencies. Requesting suspension does not freeze work before the authorized effective time.

The approved suspension record contains reason, scope, effective date/time, expected duration or next review date, requester, approver, conditions for restart, continuing obligations and source decision. Freeze an immutable snapshot of progress/accepted quantities, approved schedule/CPM/calendar, KPI definitions/results, open issues/approvals, manpower/equipment, shop drawings, materials/reservations, contracts and payment position. Suspensions may last weeks to years; snapshots, source revisions and decisions remain queryable throughout.

“Frozen” means preserved planning evidence. Safety reports, actual observations, payments and other agreed obligations may continue, with timestamps and audit. Only explicitly authorized obligations continue; no automatic contract/payment action occurs. Overlapping scopes remain suspended until all applicable approved holds are released. Detailed project emergency authority and permitted plan edits must be recorded before use.

### Resume inputs and calculations

Resume begins with a four-pillar review: construction readiness, drawing validity, material reservations/condition/availability, contracts and payment position must be evaluated against current evidence, not automatically carried forward. No automatic contract/payment action occurs. Resume also requires actual restart readiness, remaining accepted quantities by work item/trade, outstanding releases/issues, available days, approved productivity, worker/equipment availability, demobilization/remobilization duration and cost, ramp-up curves, overtime limits and revised milestones.

The owner approved a configurable trailing **four-calendar-week** pre-suspension window using approved working calendars. Exclusions are limited to explicit owner-approved errors/exception periods; low production is never silently trimmed. Preserve included/excluded observations and reasons. Reference and required earned-progress rates are measured per working day/week at project, department and activity levels; each comparable level must satisfy required rate >= reference rate. A project average cannot hide department/activity shortfalls. Preserve scope/weights for comparison. Compare working-day and weekly required rates over the approved recovery horizon at all three levels, showing ramp-up separately; steady-state-only compliance is not approved. Keep comparable frozen weights/scope; disclose new/completed or otherwise non-comparable activities and require approved norms or a decision where no valid reference exists. Specific anomaly decisions, minimum evidence and the actual recovery horizon remain project-level inputs, not invented constants. Derive physical productivity separately from reconciled history; fallback manual norms carry ASSUMED or USER_ENTERED provenance and confidence.

For quantity Q and productivity p in quantity per worker-day, required capacity satisfies `sum(day workforce × p × ramp efficiency) >= remaining Q`. With constant workforce, the preliminary requirement is `ceil(remaining Q / (p × sum(day efficiencies)))`. Extra workforce is the positive difference between required and available workforce. This calculation is per compatible activity/trade, not a sum of unrelated quantities.

Equipment capacity is calculated independently using machine-hours or machine-days. The schedule must satisfy coupled crew, equipment, workfront, material and precedence bottlenecks. Mobilization consumes time and money and may occur in parallel only where explicitly feasible. The engine checks whether the requested rate and deadline are achievable; it must not claim success merely because a formula returns a headcount.

### LLM, output, approval and audit

The LLM explains the suspension impact, requests missing inputs and drafts restart instructions. Output is a resume proposal containing suspension/snapshot IDs, reference-rate evidence, remaining quantities, phased workforce/equipment plan, mobilization/ramp assumptions, CPM changes, costs/risks, KPI revisions and feasibility status.

Only CEO/Admin approves the exact plan, applying the decision and audit atomically. Application creates a new baseline and KPI versions while preserving the suspension snapshot and earlier baselines. RESUMING records ramp-up actuals; transition to ACTIVE uses agreed readiness criteria. If maintaining the pre-suspension rate is infeasible, block the default path and request a documented exception. Never label a lower-rate plan compliant without that decision.

## 7. Data and decision model

Existing schedule scenarios, official baseline tables, KPI target history, AI drafts, audit log and work items are reusable starting points. They require a consistent proposal contract rather than another unrelated draft subsystem.

| Proposed record | Required information and invariants |
| --- | --- |
| Project event / decision journal | Tenant/project, event ID, aggregate ID/version, event type, actor/role, effective and recorded times, correlation, source record revision, proposal/decision/baseline references, reason and payload version. Append events for every issue/report creation and revision, schedule change, suspension and approval. Unique event/revision keys prevent duplicate decisions |
| Baseline version | Immutable snapshot of schedule, dependencies, calendars, actual/remaining quantities, resources/rates and linked department KPI versions; content hash, previous version and source decision. A separate current pointer may change. Deleting live records must not erase historical snapshot evidence |
| Proposal revision and options | Immutable normalized inputs, complete fingerprint, request hash/idempotency key, engine version, alternatives and differences, selected option and expiry; mutable lifecycle pointer with explicit transition events |
| Approval decision | Exact proposal revision/hash, approver authority and policy version, decision/reason/time; CEO/Admin-only decision; self-approval records author, approver, self_approved=true and a required reason |
| Suspension and resume | Approved scope, effective dates, conditions, frozen snapshot, linked resume proposals, mobilization/ramp plan and lifecycle history |
| Department KPI definition/version | Department/owner, formula, direction, unit, weighting, period/calendar, source and applicability. Targets and actual calculation results retain history and baseline/decision links |
| Productivity/capacity evidence | Work item, unit, trade, labor/equipment distinction, measured quantity, time denominator, sample window, approved norm/version, constraints and source provenance |
| Answer provenance / transactional outbox | Authorized metric runs and evidence revisions for answers; durable post-commit delivery records for notifications/integrations, with replay keys |

Keep business writes, journal events and the existing audit mechanism in the same PostgreSQL transaction. The current in-memory SSE event bus cannot serve as the durable journal. Enforce insert-only history privileges. Issues, daily logs, schedule changes, suspensions, approvals and baselines have permanent append-only history in the same transaction as each change and are never deleted. Corrections append compensating events; retention and cascades cannot erase business evidence. Operational AI telemetry retention is separate. Backups and privileged maintenance must preserve this invariant. This is a transactional journal alongside relational state, not a proposal to rebuild all state by replaying events.

The input fingerprint must cover relevant task/dependency/calendar revisions, lifecycle state, quantities, productivity/capacity rates, KPI definitions, and approval policy. Tenant scope, module permissions and data minimization apply to source retrieval, tools, proposals and history. Background jobs require explicit tenant scope.

## 8. Non-goals and risks

- Across all three AI capabilities, typed deterministic services compute every number. Model output uses strict JSON validation, one invalid-output retry, then deterministic fallback, with `model` / `deterministic` / `mock` labeling. Every factual claim has record/metric evidence; estimated values have provenance and confidence. These are target invariants, not claims that all current routes already comply.
- No autonomous application of plans, KPI changes, suspension/resume or payments. Draft notices do not authorize sending messages.
- No complete Procore clone, payroll, general ledger, autonomous procurement, banking integration, or certified resource optimizer in this first release.
- No claim that count-based completion is earned value, cash is accrued cost, imported RFA rows are formal RFIs, or existing tests prove enterprise acceptance.
- The owner requires free OpenRouter chat and embedding models only, with no paid or self-hosted fallback. Availability and upstream quotas can change; [OpenRouter limits](https://openrouter.ai/docs/api_reference/limits) are separate from application controls. Current local admission defaults are not a provider capacity guarantee. Deterministic reports and manual planning must remain usable during quota/provider failures.
- Hallucination and prompt injection require server-owned tools, claim validation, evidence scoping and no model-held write authority. Text sanitization alone is insufficient.
- Excel imports can have ambiguous separators/dates, duplicates, missing file evidence and inconsistent quantities. Retain lineage, quarantine uncertain records, reconcile against approved sources and preserve signed corrections. Existing unsigned data decisions remain unsigned.
- Permission checks must compose role, project membership, module access, feature entitlement, decision limits and separation of duties. The owner permits CEO/Admin-only AI approval. Delegated PM/PMO approval is outside the current target; unknown impact cannot bypass approval.
- Live provider validation, representative customer data, concurrency/replay/staleness checks, RLS isolation, VI/EN browser review and operational recovery evidence are required before enterprise acceptance. This documentation phase performs none of those runtime certifications.

## 9. Owner roadmap and working rules

**Current phase: product definition and gap analysis completed; all 22 defaults accepted. Phase 1 implementation has not started.** Owner roadmap:

1. Metrics and Q&A tools.
2. Event log, baselines and snapshots.
3. Schedule Change Planner.
4. Suspension and Resume.
5. Dashboard and pillar-relevant Procore-gap closure.
6. Hardening.

Before each phase post files to touch, migration plan, test plan and new questions. Report PASS / FAIL / SKIPPED / BLOCKED honestly afterward. Tests run on a scratch database, never the demo DB. New checksum-tracked migrations must include tenant RLS and `pmo_backup` grants; never edit existing migrations. Preserve upload contracts, audit atomicity and the permission matrix. Keep VI/EN UI and documentation synchronized. Secrets remain in backend environment files, never chat/logs/tracked files.

Today the data comes from one client, but every new table/query must retain tenant scoping and RLS, with no hardcoded tenant/project assumptions. Unknown large volume requires pagination, indexing, background jobs and tenant-safe caching, measured on representative data. Existing unsigned data decisions remain unsigned. This documentation phase does not authorize implementation or set a delivery estimate.

Acceptance must cover reconciled figures and sources; strict JSON and one retry then deterministic fallback; model/deterministic/mock labels; assumption provenance/confidence; exact CEO/Admin approved atomic application; stale/replay/concurrency checks; permanent history; scoped long suspension, four-pillar resume review and rate compliance at all three levels; tenant isolation and VI/EN flows.

## 10. Approved defaults and decision record

The attachment settles four pillars, three AI capabilities, CEO/Admin approval, free OpenRouter-only policy, append-only history, scoped suspension and the roadmap. The owner subsequently answered **“yes to defaults”**, approving all 22 defaults below without exceptions. Earlier inconsistent defaults are superseded. The original questions and accepted defaults are retained for traceability; they are no longer awaiting a general answer. Where a default requires a named owner, a measured value or a separately approved policy, that concrete input is still outstanding. No implementation starts in this phase.

### Product

1. Who is the primary operator and pilot owner? **Approved default:** contractor PMO coordinating departments, with named construction/commercial reviewers.
2. Which formal RFI, budget/change-order or controlled-drawing gaps are essential initially? **Approved default:** add only modules needed by a documented pillar/pilot workflow.
3. How are packages identified and related to zones/work items? **Approved default:** stable explicit membership, cross-zone packages allowed, cross-scope dependencies visible; overlapping holds require release of all applicable holds under decision 14.

### Data

4. Who signs the source matrix and unsigned data decisions? **Approved default:** named department owners; preserve import lineage and reconcile conflicts.
5. How are earned-progress weights and department ownership defined? **Approved default:** approved versioned leaf-activity weights, no summary double-counting; absent weights remain ASSUMED pending sign-off.
6. What is sufficient evidence for derived productivity? **Approved default:** compatible accepted quantities and worker-days from reconciled history, with an owner-approved minimum sample; otherwise tagged manual norms.
7. What confidential data may reach OpenRouter? **Approved default:** minimum authorized excerpts; exclude personal/contact/secrets; confidential commercial narrative needs explicit policy.

### Business rules

8. Confirm the pending progression-rate window? **Approved default:** configurable four calendar weeks before suspension, with approved working-day calendars and preserved exclusions.
9. Which anomalies may be excluded and who approves? **Approved default:** explicit owner-approved errors/exception periods only; no silent trimming of low production.
10. What resume horizon establishes compliance, including ramp-up? **Approved default:** working-day/weekly required rates over the approved recovery horizon at all three levels, showing ramp-up separately; bind the comparison to the specific approved horizon before claiming compliance.
11. How are completed/new activities, changed scope, zero rates and missing history compared? **Approved default:** frozen comparable weights/scope; disclose non-comparability and require approved norms or decisions instead of invented reference rates.
12. What timezone, shifts, workweek and delay units apply? **Approved default:** Asia/Ho_Chi_Minh with approved project calendars; clarify calendar vs working weeks in free text.
13. What happens if rate, deadline and capacity are incompatible? **Approved default:** report infeasible and require owner disposition; no automatic relaxation.
14. What continues in suspended scope, and how do overlapping suspensions interact? **Approved default:** safety/evidence and explicitly authorized obligations continue; no contract/payment automation; all applicable holds must be released.
15. How do manual KPI targets and derived ones interact? **Approved default:** versioned explicit overrides with reason/owner; AI proposes changes, never silently overwrites; sign off formulas and gates individually.

### AI/model policy

16. What latency and Q&A provenance retention apply? **Approved default:** bounded visible generation, one invalid-output retry then deterministic fallback; permanent business history is independent of answer/telemetry retention.
17. Which confidence labels should users see? **Approved default:** evidence-backed High/Medium/Low with reasons and source tags; no unexplained model-generated confidence scores.

### Users/roles

18. Which roles may draft? **Approved default:** assigned PM/PMO and department staff within module/project scope; field-only users receive no commercial disclosure. CEO/Admin alone approves/applies.
19. May CEO/Admin self-approve authored drafts, and what scope limits apply? **Superseded by the owner’s Phase 0 instruction:** CEO/Admin self-approval is allowed. Store author, approver, self_approved=true and a required reason in the same audit transaction; show them in the audit log UI.
20. Who authorizes sending notices? **Approved default:** CEO/Admin reviews recipients/content separately; drafting never sends.

### Delivery

21. Which projects/reviewers/volume validate the pilot? **Approved default:** two approved projects including a long/scoped suspension, reconciled Excel evidence and measured concurrency/dataset targets; no invented SLA.
22. What hosting, SSO/ERP, staffing and deadline are required? **Approved default:** preserve demo, define a hardened enterprise environment, and estimate the owner's six phases after answers; integrations only where they serve the agreed scope.

### Operational inputs still to collect

These are execution inputs under accepted policies, not a request to approve the same defaults again:

- Named pilot projects, department data owners, construction/commercial reviewers and notice approvers.
- Validated source matrix, Excel reconciliation decisions, leaf weights, department/package membership and project calendars.
- Minimum productivity sample, approved fallback norms, specific anomaly exclusions and recovery horizon.
- Concrete external-data policy, Q&A provenance retention period and generation latency budget.
- Deployment/integration requirements, representative volume/concurrency targets, staffing and delivery dates.
- Individual formula/gate and dataset sign-offs; approval of the policy does not sign the historical data decisions automatically.


Phase 0 implementation and scratch-only regression evidence are recorded in [PHASE0_CONTROL_REPORT.md](PHASE0_CONTROL_REPORT.md). Phase 1 metrics/Q&A and later planner work are not included in that closure.

Phase 1 metrics/Q&A, the manual norm screen, scratch regressions and remaining operational inputs are recorded in [PHASE1_IMPLEMENTATION_REPORT.md](PHASE1_IMPLEMENTATION_REPORT.md). Mock acceptance passes; live model evaluation is BLOCKED by provider timeouts. Phase 2 remains unstarted. This checkpoint does not sign missing client weights, calendars or norms.

The [2026-10-08 checkpoint](PHASE1_LIVE_DIAGNOSTICS_AND_DEPLOYMENT.md) records timeout fixes, four verified live model answers before an upstream rate limit, and successful Phase 0/1 local deployment and smoke. Full live acceptance remains BLOCKED. The [Phase 2 plan](PHASE2_PLAN.md) covers event history, baseline versions and snapshots and awaits the owner's “go.”

## Phase 2 review checkpoint — 2026-10-08

Append-only source/decision history, immutable baselines, versioned four-pillar snapshots, retained cited answers, and VI/EN history reads are implemented and tested on scratch databases. The dashboard performance prerequisite and resumable evaluation runner are complete. Final current-source live answers validated 32/32 after one resumed retry; first pass was 31/32 with one timeout. No Phase 2 migration is deployed and Phase 3 has not started. See [Phase 2 implementation report](PHASE2_IMPLEMENTATION_REPORT.md) for the regression matrix, measured timings, coverage limits, and remaining inputs.
