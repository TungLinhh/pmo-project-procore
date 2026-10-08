# Phase 1 metrics and Q&A contract

The dashboard and Assistant call `getProjectMetrics({tenantId, projectId, asOf, since, visibleModules})`. One repeatable-read snapshot supplies a pure calculation module. JSDoc discriminated unions define available/unavailable results in this JavaScript repository. Every metric includes scope, as_of, formula_version, source_records, provenance and confidence reasons. Null means unavailable, never a guessed zero.

The project, departments and leaf activities share the same formulas. Missing weights block earned progress. Explicit unsigned weights produce ASSUMED results. Planned progress and SPI require a selected official baseline, a declared working calendar and an explicitly approved linear working-day curve. No default calendar or productivity is supplied. Daily progress observations provide changes over a declared period; absent endpoints block rates. Payments are not an actual-cost ledger, so they cannot establish CPI.

The HTTP boundary checks project access and module permissions before requesting metrics. Department attribution uses explicit activity inputs and canonical work-item mappings. Unmapped records remain visible in project data quality, never silently assigned to a department.

The Q&A router deterministically selects delay, causes, changes, pillar status or weekly digest in VI/EN. Numerical questions select metric IDs, not retrieved text. SQL retrieval supplies only issues, daily-report notes and scoped audit events. The model returns strict JSON according to the checked-in schema. Its claims must equal the selected metric values and cite allowed records. Numeric prose is forbidden; the renderer inserts validated values and citations. Invalid output gets one repair attempt within one total deadline, then a deterministic summary. The answer source is model, deterministic or mock. Existing free-model validation, tenant admission and telemetry remain in the provider adapter. Digest cache keys include tenant, user/permissions, project, scope and current data fingerprint.

Manual norms are project/tenant scoped, versioned, audited records with trade, unit, output per worker-day, source tag, confidence and owner. They do not authorize schedule or headcount changes. Missing/null attendance is never imputed; unavailable derived productivity and headcount advice link to the norm screen. Only CEO/Admin can sign metric policy/weights. Assigned PMO may record manual norms; permissions and owner scope are checked at the API boundary.

The alternatives were duplicated UI/AI calculations and model-directed tools. They lose because formulas would drift and free models need not support native tool calling. The chosen service owns calculations and evidence; models only write the validated explanation.

The 28 NULL headcounts in Phase 0 belong to a captured demo snapshot. A report must distinguish that historical reference from freshly queried project counts. UNKNOWN is the default dataset coverage; full client coverage requires an explicit owner declaration.

Tests create disposable databases, seed synthetic facts and compute expected values independently in SQL. Every new regression is first run against the preserved Phase 0 tree. The evaluation includes at least 30 VI/EN questions, mock and live runs. Quota or missing live credentials are BLOCKED, never PASS. Phase 2 is excluded.

Current implementation/evidence: [PHASE1_IMPLEMENTATION_REPORT.md](PHASE1_IMPLEMENTATION_REPORT.md). Business dates use the accepted Asia/Ho_Chi_Minh policy. Rate windows require an exact starting-date observation and an explicit working calendar. Per-activity/department narrative evidence is limited to attributable activity records. The default generation budget is 20 seconds, shared across the initial output and one schema repair; the HTTP Q&A signal is bounded at 30 seconds.


## Phase 2 review: bounded dashboard representation

`GET /api/projects/:id/metrics` now returns a compact summary. The deterministic service remains the common numeric authority for UI and Q&A. `section=project` returns all project metrics; `activities` and `departments` return paged scope metadata, followed by `activity&activity_id=` or `department&department_id=` when a scope is opened. `quality` is paged. The default page size is 25 and the maximum is 100, using `readPage()`.

Each presented metric retains its value, provenance, confidence, formula, scope and as-of time, plus the first source reference, `source_record_count`, and an `evidence_url`. Evidence pages require the original metrics fingerprint; changed inputs return 409 so the UI refreshes rather than combining revisions. Work items, holidays and departments participate in that fingerprint. The dashboard fetches sections and evidence on expansion and shows errors/retry inline. `section=full` is an explicit diagnostic representation, not the dashboard default; AI receives the deterministic service output directly. The existing `/data-quality` contract remains available.

The paired 864-activity scratch benchmark reduced the initial metrics body from 21,535,552 to 8,478 bytes. Full evidence is deferred, not deleted. See `PHASE2_REVIEW_CLOSURE.md` for timings, final source hash and local activation evidence.
