# Phase 4 gate

Phase 4 is implemented and deployed locally. Phase 5 follows without another approval checkpoint, as authorized.

| Item | Result | Evidence |
| --- | --- | --- |
| P4.1 lifecycle/schema | PASS | `e959dea`; scoped/project holds, frozen membership, RLS and backup grants. |
| P4.2 suspend | PASS | `6bba25e`; privileged approval, fingerprint, four-pillar snapshot, trailing four-calendar-week rates and transactional history/audit. Missing signed calendar, approved weights or approved endpoint observations stays unavailable. |
| P4.3 current review | PASS | `1ccca76`; current construction/issues, drawings/revisions, materials, contracts/payments compared with frozen evidence. Nothing automatically carried forward. Reservation and condition evidence remains unavailable. |
| P4.4 resume | PASS | `69c9d08`; certified norm/capacity inputs; remaining quantities; three-level rate checks; remobilization/ramp-up; infeasibility; draft re-baseline through planner approval. Additional gate regression fixed explicitly bound KPI period versioning while preserving numeric targets. |
| P4.5 explanation | PASS | `e97e343`; strict JSON/figure validation, retry, model-off bilingual fallback. |
| P4.6 wizard | PASS | `6167ef5`; scratch browser suspend → review → multi-year resume → approve → visible history. |
| Full phase gate | PASS | One full Phase 0–4 pass, 225 assertion groups, lint/build; one additional KPI compatibility regression red then green. No full-suite repeat. |
| Backup/rehearsal/deployment | PASS | Both new migrations `9999bc`, `9999bd` applied locally after restore-tested backup and rehearsal. |
| Local smoke | PASS | Login, dashboard, validated Assistant answer, norms, history, plan and suspension screens, coverage, logout. |
| Real resume recommendations | BLOCKED | Client calendar, weights/history, mappings and certified quantities/resources are missing. No imputation or fabricated owners. |

Final tested source SHA-256: `8729775aa0f6a059e6c1672dde24c5af774adcbf8e3a68943367d90e732107c0`. The gate commit is recorded in `artifacts/progress.log`.

## Evidence and corrections

`artifacts/phase4/` contains red/green step receipts, `full-pass-before-kpi-check.json`, final regression/version manifests, deployment and smoke receipts. The supplemental KPI check also reads a schema-version-1 frozen snapshot after a later table schema change and across a synthetic 2020–2030 suspension/resume gap.

A concurrent scratch initialization hit PostgreSQL's cluster-wide role update conflict. Only the interrupted check was rerun, sequentially. Subsequent database suites run sequentially. A fingerprint initially included the draft's own bookkeeping; the failing integration check led to tracking official hold state instead. A supplemental KPI check caught an unchanged target period version; only that check was rerun after fixing bound period shifts. The original full pass and post-pass source changes are retained, rather than claiming that the full suite ran twice.

The first deployment rehearsal stopped because adding `projects.lifecycle_state` changed whole-row JSON hashes. The corrected check preserves every legacy project field and separately asserts that the new column is ACTIVE. The initial failed receipt is retained. The local migration happened only after the successful restored-copy rehearsal.

## Local operation

Backup: `/home/vutun/pmo_project_procore/data/backups/pmo-before-phase4-20261008064358655.dump`; 21,543,881 bytes; SHA-256 `a9efd056bceba57157058f4ebd080ea6db5ee373e4c6814a78da388530132d67`. Restore-tested; rehearsal database dropped; readiness confirmed.

Dashboard cold/warm: 895 / 385 ms, summary 8,478 bytes. Assistant produced a validated model answer in 2,591 ms during smoke; this is a smoke observation, not a new 32-question evaluation. No synthetic hold, resource, department or mapping was created locally. The 28 NULL-headcount records remain untouched. All three authorized projects remain completeness UNKNOWN; certification owners and pilots remain unset.

Scoped holds leave the project ACTIVE. Whole-project holds set SUSPENDED; a pending resume sets RESUMING. A covered hold may be released only when all its activities remain held elsewhere. The last hold requires a governed resume plan. Held-scope date changes are guarded at the database boundary; factual progress/safety/evidence logging remains possible. Contracts/payments receive no automatic state changes.

Certified resource inputs are versioned, tenant-scoped and immutable after CEO/Admin approval. The existing norm table alone does not certify a norm. Headcount is unavailable without the approved resource/norm relationship and explicit current workforce, capacity, remobilization and ramp-up inputs. Equipment is separate and unavailable without certified evidence.

## Remaining limits

- Current material reservation/condition certification is not present in the source model; review explicitly shows UNAVAILABLE.
- Recovery crossing an unrelated successor or unsupported external dependency boundary is infeasible/unavailable and requires a separate approved plan; unrelated schedules are not silently moved.
- Approval uses source-table locks against legacy writers; large-scale concurrency remains Phase 6 work.
- Free-model numbers are checked, but prose still needs human review. Notices are never sent.
- The existing UI provides project-level resume rate summary and a link to the detailed plan; full computed resource/rate evidence is retained in immutable history.

No new business questions: the user's accepted defaults remain in force. Continue Phase 5.
