# Phase 2 proposal — event history, baseline versions and snapshots

Status: **Approved and implemented for review; not deployed.** See [implementation report](PHASE2_IMPLEMENTATION_REPORT.md) and [history contract](PHASE2_HISTORY_CONTRACT.md). The accepted sequence is Phase 2 history/baselines/snapshots, Phase 3 Schedule Change Planner, Phase 4 Suspension & Resume. The [Phase 1 checkpoint](PHASE1_LIVE_DIAGNOSTICS_AND_DEPLOYMENT.md) records the remaining live-evaluation block and successful local deployment.

## Outcome and files

Capture source changes and approval decisions as append-only tenant-scoped history, with immutable baseline/snapshot versions. Expose history through existing audit/baseline screens and deterministic “what changed” queries. Preserve approval controls and unavailable/provenance rules.

Existing foundations: `backend/src/lib/with-audit.js` commits business and audit together; `tx.js` supplies transaction-local tenant context; `baseline.js` stores baseline items with mutable current/rollback flags; `proposal-approval.js` controls approval authority. Capture must also cover import/sync writers. Restoration will create a new version/decision rather than rewrite old history.

| Area | Proposed files |
| --- | --- |
| Schema | New `backend/drizzle/9999az_phase2_history.sql`; rank registration in `backend/src/db/migrate.js` |
| History / snapshots | New `backend/src/lib/project-events.js`, `project-snapshots.js`, `baseline-history.js`; update `tx.js`, `with-audit.js`, `baseline.js` |
| Approval integration | `lib/schedule-proposal.js`, `proposal-approval.js`; approval call sites in `routes/ai-assistant.js`, `schedule-compress.js`, `pillar-scenarios.js`, `projects.js` where transaction context/version references are needed |
| Source-write coverage | `routes/daily.js`, `issues.js`, and verified upload/sync writers needing actor/correlation context or repaired transaction boundaries; inventory source writers before editing them |
| Read API / metrics | New `backend/src/routes/project-history.js`; mount in `backend/src/index.js`; change-history reads in `backend/src/lib/metrics/` |
| Existing UI | `frontend/src/governance/AuditLog.jsx`, existing baseline entry points, a small history panel, `frontend/src/api/index.js`, `frontend/src/i18n/{vi,en}.js` |
| Evidence / docs | New `tests/e2e/phase2-history.mjs`; isolated runner filter; history contract/report and updates to vision, gap analysis and user guide |

Exact writer files will be narrowed from a schema/caller inventory. No new design system, planner, lifecycle implementation, recovery/headcount calculations or external notices.

## Migration plan

One **new checksum-tracked migration**; no applied SQL edits:

1. Add append-only project events and immutable snapshot/baseline versions, plus a separate mutable current-version reference. Include tenant/project, version/schema tag, recorded/effective times, source IDs, actor attribution, correlation/idempotency IDs and content hash. Decision events reference proposal, approval/audit and reviewed before/after versions.
2. Capture row changes transactionally at the database boundary: issues, daily-report parents/children, schedule/dependencies, KPI inputs/targets, manpower/norms and shop/material/payment/contract records needed by four-pillar snapshots. Explicit decision events add business intent/reasons. Correlate source events and decisions to avoid double counting. Allowlist business fields; exclude secrets and personal/contact data.
3. Set actor/correlation context before writes and preserve RLS context. Unattributed system/direct writes remain explicitly SYSTEM/UNKNOWN. Paginate permission-checked history reads; do not load every snapshot into the dashboard.
4. Enforce `tenant_id` and the repository's RLS helper policy. Reject immutable-history UPDATE/DELETE, including cascade/retention paths; avoid source/project deletion cascading into history. Grant `pmo_backup` SELECT explicitly and test populated tables.
5. Bootstrap current state/existing baselines as labeled migration snapshots with source IDs and hashes. Preserve verifiable audit references; do not fabricate missing historical events. Missing weights, calendars, headcounts and norms stay ASSUMED/unavailable. Restore appends a new version and compensating event.
6. Lock projects for version allocation/current-head changes. Keep official writes, CEO/Admin approval, fingerprint recheck, immutable snapshot and audit/events in **one transaction**. Self-approval retains author, approver, `self_approved=true` and required reason. Replays converge on one decision/version.

Rehearse upgrades, failure rollback and backup restore on scratch only. Phase 2 implementation does not deploy to local/client databases: post results before scheduling that deployment.

## Test plan

Every new regression must show old-source FAIL then fixed-source PASS on scratch databases through the existing runner:

- API/import/sync create/update/delete capture: tenant/project, before/after evidence, correlation, verified/unknown actor; trigger coverage for owner/system writes.
- Failure injection: business, approval, audit, journal and snapshot roll back together. Recheck authority, stale fingerprints and self-approval reason.
- Cross-tenant/project reads and history mutation/deletion, including parent cascades and retention paths.
- Replay/concurrent approvals and version allocation: no duplicate decisions, overwritten versions or split current heads.
- Hash/source-version integrity, immutable baseline content, restore-as-new-version, bootstrap labeling and unavailable inputs.
- Populated backup restore: verify history data, hashes and actual backup privileges.
- VI/EN history/deep links/pagination/provenance; historical “what changed” results checked against SQL.
- Full focused Phase 0/1 regressions and relevant baseline/audit/permissions suites. Report PASS / FAIL / SKIPPED / BLOCKED separately; live quota failures stay BLOCKED.

## New execution questions

The 22 approved product defaults remain accepted. These inputs have proposed defaults:

1. **Which project IDs are the pilot?** Default: bootstrap current state for all authorized tenant projects; retain UNKNOWN completeness; use project 1 for local read-only preview. Never label local data as full client data without confirmation.
2. **Who certifies sources/baselines per department?** Default: leave certification owner/sign-off unset until named; technical snapshots preserve unsigned inputs as ASSUMED/unavailable.
3. **Additional exclusions from permanent history?** Default: business-field allowlist and source/version references; exclude personal/contact data, credentials and model prompts/responses. External commercial narrative still requires its authorized policy.

Risks: missing past evidence cannot be recreated; all direct/import writers need coverage; snapshot costs need measurement; privileged database owners remain an operational trust boundary. Dashboard performance also needs profiling before enterprise latency acceptance.

**Phase 2 is implemented. Deployment awaits review; Phase 3 requires a separate “go.”**

## Accepted execution adjustments

All authorized projects receive coverage reporting; the two pilots can be named later. Certification owners remain unset. Cited answers and figures are retained while prompts/raw model responses and private contact/storage fields are excluded. Four-pillar snapshots carry source revisions, with an old-snapshot compatibility regression. Dashboard performance is profiled and improved first. Live evaluation is throttled and resumable, with a validated N/32 score. Every new regression has old-behavior red and fixed-behavior green evidence on scratch only. No deployment is included.
