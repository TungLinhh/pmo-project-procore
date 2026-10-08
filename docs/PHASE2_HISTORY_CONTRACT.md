# Phase 2 history contract

Status: implemented for review; migration has run on scratch databases only. Phase 3 is excluded.

## Storage and ownership

`backend/drizzle/9999az_phase2_history.sql` adds five tenant-scoped tables. `project_history_events` stores append-only source revisions and audit decisions. `project_history_snapshots` stores immutable, schema-tagged four-pillar payloads. `project_history_heads` stores the mutable current snapshot reference. `baseline_history_versions` archives baseline content. `qa_answer_evidence` keeps cited answers, metric figures, citations, source revisions, formula version, and as-of time.

All five tables enforce RLS using the repository's tenant helper policy. The app reads history through its non-owner pool. Trigger functions write source history; snapshot functions validate tenant/project scope. `pmo_backup` has explicit SELECT grants, including sequence access. Populated backup and restore are tested using the actual backup role.

## Source revisions and decisions

Database row triggers capture API, import, COPY, sync, and direct SQL writes in the source transaction. Application-only capture would miss owner/import writers; independent asynchronous capture would break approval atomicity. The chosen design combines database source capture with existing transactional application audit decisions.

The allowlist covers projects; schedule items and dependencies; work items; baseline items; metric policies and inputs; KPI targets; scenarios and AI drafts; daily-report parents and child work, manpower, material, safety, acceptance, information, recommendation, and photo metadata; manpower plans and productivity norms; issues; shop drawings; materials and submittals; contracts, invoices, payment requests and their items, and payments. Calendar and department changes receive project-scoped revisions. Source TRUNCATE is rejected because it bypasses row capture.

Each event identifies tenant, project, table, source key, operation, previous revision, before/after values, content hash, actor, request correlation, transaction, and recorded time. Authenticated writes set actor and correlation GUCs on the same connection. Direct legacy writes with no verified actor are UNKNOWN; migration bootstrap does not invent an author. IDs identify revisions; transaction commit order can differ from ID order. Dashboard cache generation therefore uses both event count and maximum ID.

Business fields use explicit allowlists. New source columns do not enter history automatically. Credentials, contact details, storage paths, photo filenames/binaries, model prompts, and raw model responses are excluded. Business notes and required approval reasons remain evidence; operators must avoid putting unrelated personal data in them. Cited rendered/structured answers and the actual figures used are retained, as requested. The original question is excluded.

## Approval and snapshots

Existing CEO/Admin authority, fingerprint checks, required self-approval reason, and audit controls remain in force. Approval audit inserts create a snapshot in the same transaction as official writes. A failure rolls back business data, audit, source events, and snapshot together. Manual snapshot capture also requires CEO/Admin and a reason; it records a technical review and does not approve a draft.

A project advisory transaction lock allocates versions and updates its head. Snapshot payloads include construction, shop drawings, materials, and payments. Every source record has a revision ID, source key, schema version, and hash. Calendar, department, KPI, issue, and manpower evidence supports construction. Archived baseline references are included. The source set and completeness declaration come from one MVCC read. Snapshot records preserve unavailable/missing values; they do not impute headcount or certify assumptions.

Existing rows become BOOTSTRAP revisions with UNKNOWN actors. These prove state observed at migration, not an invented sequence of past events. A new snapshot includes only the latest visible source revision and excludes deleted source records. Older snapshots keep their original content. History has no source/project cascade that deletes the evidence.

## Baseline restore and schema compatibility

`baseline-history.js` archives baseline items once with a hash. Restore reads that immutable archive, checks the expected live fingerprint, changes the official schedule through the existing controlled path, and appends a new baseline version. It never reactivates or rewrites an archived baseline. Historical baselines without item evidence return unavailable/422. Legacy mutable baseline copies are not the restore authority.

`project-snapshots.js` verifies stored hashes and reads schema versions 1 and 2 without recalculating old payloads under current formulas. Unsupported versions return 422; integrity failures return 409. Version 2 is a reader compatibility reservation, not a newly emitted schema. A regression saves a version-1 snapshot, changes source/snapshot table schemas, and reads the saved payload unchanged. Future breaking payload changes must add a versioned reader and fixture before deployment.

## Reads, completeness, and retained answers

`/api/projects/:id/history`, `/snapshots`, `/snapshots/:id`, and `/answer-evidence/:id` require project access and all relevant pillar/audit read permissions. Partial-role users cannot read financial records through snapshots. History uses `readPage()` and snapshot lists return metadata, not full payloads. The dashboard and audit screen fetch history only when opened; VI/EN labels use the existing design system.

`GET /api/project-history/coverage` reports every authorized project. FULL_CLIENT declarations map to COMPLETE, DEMO_SNAPSHOT/PARTIAL_CLIENT to PARTIAL, and missing/UNKNOWN declarations to UNKNOWN. COMPLETE describes declared dataset coverage; it does not certify weights, norms, history, or business correctness. Certification owners remain unset.

Q&A metrics bind source revisions within the metrics read transaction. Saved evidence keeps those revisions even if sources change later. “What changed” counts source events and excludes BOOTSTRAP and audit copies, so a source change plus its audit decision is not counted twice. Answer evidence is append-only; identical request/content hashes converge on one record.

## Operational limits

Append-only history increases storage and snapshot costs. Retention does not delete these tables. A future retention/legal policy needs explicit approval. Database owners can disable triggers and remain an operational trust boundary. The upgrade test verifies current demo state and a synthetic empty project; it cannot establish full client completeness or recover missing historical evidence.
