# PMO readiness and risk review

Review date: 2026-10-09 (Asia/Ho_Chi_Minh). Engineering verification and local activation are separate from real-client acceptance. No pilot has been named and no new business input or certification has been received. This report does not certify production readiness.

## Client decision and data boundary

The client answered the bundled request: no source data is available, defaults are accepted, and reuse of the existing exposed OpenRouter credential is authorized. This authorizes the live test; it does not prove key rotation, approve a calendar or weight, identify an owner, or certify project completeness. Missing inputs remain UNAVAILABLE. Owners remain OWNER_REQUIRED. CPI remains unavailable. No department, activity mapping, attendance, norm, client signature or operational demonstration approval was created.

## Current project evidence

The read-only audit covers all three projects authorized to the local tenant administrator. These are the local snapshot, not a certified full-client dataset. Counts are per schedule row; a missing duration means plan_duration_days IS NULL, with nonpositive durations counted separately. Zero schedule rows do not mean a complete project.

| Project | ID | Completeness | Schedule rows | NULL duration | Nonpositive duration | Missing signed weights | Missing department / quantity / unit / trade |
| --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| BTE-WP4-HBC | 1 | UNKNOWN | 864 | 161 | 0 | 864 | 864 each |
| HBG-LVK-BCTH | 3 | UNKNOWN | 120 | 107 | 0 | 120 | 120 each |
| HBG-MCR | 17 | UNKNOWN | 0 | 0 | 0 | 0 | No schedule data |

BTE-WP4-HBC is the largest by current schedule-row count. Its 161 missing durations are verified, all on TASK records. Across the snapshot, 268 durations are missing. Existing work-item links are present; unknown leaf classifications are zero under the export's explicit TASK/GROUP definition. All projects have zero manual norm versions, zero approved daily reports and no signed metric policy. Certification owners remain unset. These findings are current evidence, not a restatement of historical Excel assumptions.

There are 8 department rows and zero activity-to-department metric mappings. The 28 NULL-headcount records remain unavailable; their protected content hash is `30b374c83427f769dc440639c4aad90144bef270c55bfbee262555e9b212ee91`. Historical Phase 0 reconciliation is 5 unambiguous / 0 ambiguous / 28 unconvertible, covering DEMO_SNAPSHOT only. It is not full-client reconciliation.

The private correction package is `data/backups/readiness/`: one gaps CSV and identifier inventory per project, plus `CORRECTIONS_README.md`. It contains existing IDs/codes, formats, validation rules and the supported stage → preview → validate → draft → CEO/Admin approve route. No client correction rows were supplied, staged or applied; rejected/ambiguous/duplicate counts are therefore not an import result. Unresolved gaps are the counts above. Before/after counts must remain identical until authorized source-backed corrections arrive.

Trade-only, mapping-only and leaf-classification-only gaps are now included in export. Work-item remapping is not accepted by the quality-correction CSV; identifier columns are read-only. Effective-dated shifts, material construction-need dates and reservation/condition certification remain capability gaps. They cannot be filled by guessing client data.

The fresh static permission inventory lists 133 candidate writes, including intentionally tenant-scoped CEO/Admin credential configuration. This is a review list, not evidence that all 133 routes bypass mounted middleware or authorization.

## Engineering changes and proof

Implementation commit: `675b4b8112957a3c3e324306049e62f2a3a4efa5`.
Exact application/test/script source SHA-256: `9a66f2eaedc8384b6ceb0ee1060eda94c5343589c8617a94bc862d75808355ed` (674 files; see the code-version manifests).

| Verified defect | Red evidence | Green evidence / resulting behavior |
| --- | --- | --- |
| Requested model order did not include DOTS ahead of Liquid | model-priority-red.log | model-priority-green.log; Inkling → Ling → DOTS → Liquid, with current free-catalog verification |
| Model-off allowed embedding calls | model-off-red.log | model-off-green.log; chat and embedding reject MODEL_OFF before provider work |
| Gap export dropped sole trade/mapping/classification gaps | gap-export-red.log | gap-export-green.log; gaps and source identifiers retained |
| Calendar/weight signatures lacked fresh-source and self-approval controls | policy-initial-red.json, weight-signature-red.json | policy-green.json; CEO/Admin, fingerprint, stale 409, required reason, author/approver/self_approved audit, rollback on audit failure |

All evidence paths above are under `artifacts/readiness/`. Regressions used scratch databases. The policy preflight is GET `/api/projects/:id/metric-policy`; a reviewed signature supplies its fingerprint and reason. This is a privileged human signature, not model approval. Existing planner/resource/change proposals remain drafts until their approval transaction. The initial control fixes needed no migration. The later UI/key configuration extension adds one new checksum-tracked migration, `9999bg_tenant_ai_credentials.sql`; it creates an encrypted tenant credential table with tenant RLS/FORCE, actor scope validation and backup grants. It does not copy the exposed environment key or alter business data.

## Credential status and secure owner action

Rotation: BLOCKED, account owner required. Old-key revocation: UNCONFIRMED. Existing-key live reuse: explicitly authorized by the client, with unresolved credential risk. No account-management connection is available. The application uses the existing configuration; no replacement-use claim is made.

The audit found no tracked credential match. The existing key occurs in private `deploy/single-machine/pmo.env`, mode 0600. Values, headers and prompt text are excluded from evidence. A private fingerprint baseline allows a future replacement comparison without exporting the credential. Git history was not rewritten.

The account owner should open [OpenRouter key settings](https://openrouter.ai/settings/keys), revoke/delete the exposed key, create a replacement with appropriate limits, and enter it locally as `OPENROUTER_API_KEY` in the private service configuration using a secure editor. Keep the file mode 0600; never paste the replacement into chat, a shell command argument or a tracked file. Restart the service after saving it. Confirm deletion in the account, then run the read-only credential audit and a validated free-model call. A changed local fingerprint alone does not prove old-key revocation. See [OpenRouter key management documentation](https://openrouter.ai/docs/guides/overview/auth/management-api-keys).

## Free-model diagnosis

The current public catalog lists zero pricing for Inkling, DOTS and Liquid. Ling is absent, so it is skipped rather than sent to a paid or unverified route. The requested preference order is retained for when a candidate becomes eligible.

| Candidate | Minimal probe | Realistic probe | Interpretation |
| --- | --- | --- | --- |
| thinkingmachines/inkling-small:free | 403, 559 ms | 403, 233 ms | Account entitlement restriction; no bypass |
| inclusionai/ling-3.0-flash-sante:free | Not called | Not called | Absent from current catalog |
| dots-studio/dots-3-note-preview:free | Valid JSON, 8,333 ms | Valid JSON, 29,421 ms | Transport JSON success does not establish PMO figure/citation correctness |
| liquid/lfm-2.5-2.6b:free | Valid JSON, 1,459 ms | Invalid JSON, 23,487 ms | Fast minimal response; realistic artifact invalid |

The direct realistic diagnostic prompt is 5,038 characters (1,260 estimated tokens; actual provider input 1,460 DOTS / 1,430 Liquid). DOTS used 1,564 reasoning tokens of 2,069 completion tokens; Liquid used 1,299 of 1,794. Recorded cost is zero. These diagnostic calls bypass tenant admission to isolate provider behavior. The application JSON path disables optional reasoning; the first measured evaluation request was only 2,753 characters / 689 estimated tokens. Prompt size does not support an oversized-prompt diagnosis.

Application Q&A has a 20-second total budget (hard cap 30 seconds), a 15-second default nonreasoning provider timeout and a 90-second generic AI total setting. Q&A uses the smaller budget. JSON transport allocates at most 70% of remaining time to a nonfinal candidate, leaving limited fallback time. Tenant admission defaults to 12 requests/minute and 2 concurrent requests. The live runner spaces questions and backs off after rate limits. The first run nevertheless reached 21 actual provider attempts in a rolling minute because fallback/repair expands each question; this is an application-side contribution to rate limits. The [OpenRouter rate-limit guidance](https://openrouter.zendesk.com/hc/en-us/articles/39501163636379-OpenRouter-Rate-Limits-What-You-Need-to-Know) publishes 20 free requests/minute. Question pacing is not a global provider-attempt quota guarantee, particularly with other callers. Upstream entitlement, absence, free quota and realistic latency contribute; application budget allocation can also exhaust the fallback window. Do not describe every timeout as upstream-only. Counts-only prompt profiling and per-call telemetry distinguish these causes; HTTP 200 is not a validated answer.

## Final verification and local activation

The client added navigation, API-key entry, visual AI answers, plan selection/review and a source ZIP with three documents while the first gate was running. The first gate therefore remains a baseline receipt. Its 199 entries were 191 PASS, 2 FAIL, 3 SKIP and 3 helpers. The failures were test-contract/timing defects: a history cache test still expected 5-second expiry after the documented 30-second cache change; the materials Retry browser assertion ran before the React effect/request completed. The corrected tests verify the 30-second boundary and wait for the successful recovery response and hidden error. The original failures are retained.

The UI/key extension is commit `1dc81c6ec3c8493bb027737078fec3f6058bde2c`, exact source SHA-256 `4d4376588b12687d795bb5a9d6d51f263a38d4d697bfc1c14e7f6c3bd566417f` (680 source/test/script files). Final full-suite and fresh-live manifests refer to that version. Dirty flags reflect generated evidence/docs; application source is committed.

New UX regressions show the old missing credential endpoint (404), missing Settings hub, hidden-only examples and missing planner workflow failing first. Green tests cover encrypted write-only storage, no secret in responses/audit, tenant isolation, PM denial, backup grants, decrypt failure, rollback on audit failure, shared Settings, VI/EN examples, visible metrics/fallback, desktop/phone layouts, draft-only option selection and cancelable review. The option-comparison test uses explicitly synthetic UI transport fixtures; the separate planner browser regression actually approves a scratch draft and verifies official date/history. No operational project approval was performed.

The final scratch sweep recorded 193 PASS, 1 FAIL, 3 optional live SKIP and 3 helpers. The sole failure was the browser test's blanket no-alert assertion with no encryption master configured: the new screen correctly warned that encryption was required. The affected operations UI rerun with a synthetic master passed. Effective runnable result: **194 PASS after affected rerun**. The raw failing receipt is retained, not relabeled. Schema audit, lint and build passed.

Two independent fresh live runs are recorded in `artifacts/readiness/live-run-inventory.json`: readiness-fresh-live on 675b4b8 produced **10/32 model answers**, 22 deterministic fallbacks (14 timeouts, 7 unverified figures, 1 schema failure); readiness-final-live on 1dc81c6 produced **17/32 model answers**, 15 deterministic fallbacks (4 timeouts, 9 unverified figures, 2 schema failures). The first had 26 background answer-job calls and a maximum 21 actual provider attempts/minute. The final isolated run disabled that worker, recorded zero background calls, maximum 19 attempts/minute, 33 question attempts and one recovered rate-limit retry. Prompts were 1,898–7,005 characters; they were not oversized. Final validated answers: DOTS 7 (median 5,899 ms), Liquid 9 (12,547 ms), additional eligible APodex 1 (18,392 ms). All checked figures/citations matched scratch SQL; invalid model responses were rejected before deterministic fallback. Recorded provider cost was zero. Complete live-model coverage remains **BLOCKED**, not PASS. Historical 26/32, 32/32 and cumulative 29/32 are separate receipts explained in PHASE2_REVIEW_CLOSURE.md; they are not added to either fresh run.

Final delivered source is commit `5e99b7be12cd5642e2b8ad4dd1a4d9fe6f4a071e`, source SHA-256 `b7f8e8bb574229c72229382d79b83a385872064dbed2a3b395ed1ca1f02e2228`. Full sweep and fresh32 were on 1dc81c6; later bootstrap/package and UI/config-metadata changes received targeted verification. Q&A, metrics, provider, planner and approval engine code did not change. The visible preference order regression failed against old code and then all eight UX checks passed; operations UI and build/lint also passed. A new-cluster setup defect (missing backup role) failed first, then the isolated clean installation passed all 73 migrations, demo load and API readiness. Bootstrap creates a NOLOGIN backup role without inventing a password; operators must separately configure backup authentication. Evidence is under `artifacts/readiness/final/` and acceptance.json retains the exact version distinction.

Local migration 9999bg was rehearsed on a restored copy, then applied only after a restore-tested backup. A further backup before the final API restart verified all 92 public tables' counts and content hashes (`post-visual-backup.json`). Private dumps and screenshots are excluded from delivery. Local smoke results and actual timings are in `local-smoke.json`; no business fixtures or approvals were created. This is local functional evidence, not client pilot acceptance.

| Work item | Status | Limit |
| --- | --- | --- |
| Scratch regression gate | PASS after affected rerun | 194 runnable checks; 3 optional live checks SKIPPED |
| Latest UX/config changes | PASS | Eight UX checks, operations browser, lint/build |
| Fresh live model coverage | BLOCKED | 17/32 validated, 15 safe deterministic fallbacks |
| Local migration and backup restoration | PASS | Restored-copy rehearsal; local only |
| Client pilot UAT | BLOCKED | No named pilots, owners or certified inputs supplied |
| Exposed-key revocation | BLOCKED | Existing-key reuse authorized; revocation unconfirmed |
| Off-machine backup/recovery ownership | BLOCKED | No owner, location or drill evidence |


## Risk register

Every owner below is OWNER_REQUIRED until explicitly named by the client. PASS on a fixed defect does not satisfy its missing-data dependency.

### R01 — Authenticated provider use / production activation

- Severity / type / status: CRITICAL / credential / BLOCKED.
- Evidence: Client reports exposed key; credential-audit.json finds one key only in mode-0600 private config, no tracked matches. User explicitly authorizes reuse; rotation/revocation unconfirmed.
- Remediation: Account owner revokes exposed key, creates replacement, enters it through secure local config; verify changed fingerprint and application use. Never paste it in chat.
- Dependency: Authorized OpenRouter account owner
- Owner: OWNER_REQUIRED.
- Acceptance: Old key deletion confirmed by account evidence; replacement differs from sealed baseline; app validates a free model using replacement; no secret exposures.

### R02 — SPI, calendar shifts and resume reference periods

- Severity / type / status: HIGH / missing_data / BLOCKED.
- Evidence: current-data.json: all 3 projects have no metric policy; 984 schedule rows have no signed weights.
- Remediation: Supply signed weekdays/holidays/effective dates, leaf weights, basis and approval evidence; human signatures require fresh fingerprint/reason.
- Dependency: Client calendar/weight approver
- Owner: OWNER_REQUIRED.
- Acceptance: All in-scope leaves classified and weighted; approved calendar recorded; independent SPI/progress calculations match source values.

### R03 — Remaining quantities, workforce and trade recommendations

- Severity / type / status: HIGH / missing_data / BLOCKED.
- Evidence: 984 rows lack quantity/unit/trade and department mapping; 268 durations missing, including 161 in largest project.
- Remediation: Supply supported corrections, stage/preview/validate, draft then CEO/Admin approve. Reconcile each supplied row and preserve baseline/history.
- Dependency: Client source files and authorized decision maker
- Owner: OWNER_REQUIRED.
- Acceptance: Zero unresolved required gaps in named pilot scope; every supplied row reconciled; rejected/duplicate/ambiguous rows reported; retry creates no duplicate change.

### R04 — Pre-suspension progress rates at project/department/activity levels

- Severity / type / status: HIGH / missing_data / BLOCKED.
- Evidence: No approved daily reports in any of the 3 authorized projects.
- Remediation: Supply sufficient approved observations covering trailing four calendar weeks and approved exclusions.
- Dependency: Client-approved observations, calendars and weights
- Owner: OWNER_REQUIRED.
- Acceptance: Endpoint coverage exists at all 3 levels; SQL/hand arithmetic matches reference rate; resume rate >= reference without imputation.

### R05 — Headcount, equipment and feasible recovery options

- Severity / type / status: HIGH / missing_data_and_capability / BLOCKED.
- Evidence: Zero manual norms in all 3 projects; no supplied certified workforce/equipment, ramp-up or remobilization evidence. Normal planner source also leaves phasing packages empty and norms uncertified; its approved overlap/phasing/resource ingestion is a capability gap. Resume has a separate resource-certification path.
- Remediation: Record sourced norms with real owners, then certify norm/capacity through planner-resource draft approval.
- Dependency: Verified client norms/capacity and CEO/Admin
- Owner: OWNER_REQUIRED.
- Acceptance: Norm arithmetic and capacity limits independently checked; no recommendation for missing inputs; equipment and labor separately evidenced.

### R06 — CPI / payment-versus-earned-progress certification

- Severity / type / status: HIGH / missing_data_and_capability / BLOCKED.
- Evidence: Actual-cost ledger unavailable; payments are cash movement. Signed weights missing.
- Remediation: Keep CPI unavailable. If requested, obtain actual-cost ledger/allocation rules and implement only the required governed ingestion/calculation path.
- Dependency: Client cost decision and source records
- Owner: OWNER_REQUIRED.
- Acceptance: CPI remains unavailable until actual costs and allocation are verified; earned value and actual cost reconcile independently.

### R07 — Material/drawing readiness at resume

- Severity / type / status: HIGH / missing_capability_and_data / BLOCKED.
- Evidence: Current material model lacks explicit construction need date and reservation/condition certification. No client validity decisions supplied.
- Remediation: Keep review items unavailable. Define source-backed fields/workflow from supplied evidence, then regression-test the specific gap.
- Dependency: Client resume evidence and responsible owner
- Owner: OWNER_REQUIRED.
- Acceptance: Each resume checklist item has current source/version/decision; no automatic carry-forward; material need date differs explicitly from forecast arrival.

### R08 — Real-project UAT and coverage certification

- Severity / type / status: HIGH / client_acceptance / BLOCKED.
- Evidence: All 3 authorized projects report UNKNOWN with certification_owner_id=null; no pilots or owners named.
- Remediation: Name two pilots and owners, authorize source data, rehearse one real pilot on a restored copy, then conduct guided acceptance.
- Dependency: Client pilot and certification owners
- Owner: OWNER_REQUIRED.
- Acceptance: Named owner validates four pillars, delay/approval/stale reject, holds/resume and infeasible case with independent arithmetic and recorded decisions.

### R09 — Correction of wrong/missing activity-to-work-item links

- Severity / type / status: MEDIUM / missing_capability / BLOCKED.
- Evidence: Quality CSV accepts duration/weight/quantity/unit/trade/department, not work-item remapping; current local links are present.
- Remediation: Keep read-only identifier inventory separate; design a governed remapping change only for supplied link corrections.
- Dependency: Client identifies erroneous mappings
- Owner: OWNER_REQUIRED.
- Acceptance: No silently ignored remapping; target work item belongs to same project/tenant; stale rejection, audit/history and idempotent retry verified.

### R10 — Role scope on legacy writes

- Severity / type / status: HIGH / policy_and_permissions / BLOCKED.
- Evidence: DATA_DECISIONS_REQUIRED.md contains unsigned role/source policies; fresh unmatrixed-writes.txt is a static candidate list, not proof that every listed route lacks upstream guards.
- Remediation: Review listed routes against mounted middleware and signed role matrix. Preserve current business rules until client chooses disputed policies.
- Dependency: Client permission-policy owner
- Owner: OWNER_REQUIRED.
- Acceptance: Every relevant write has explicit project/tenant scope and documented role intent; negative tests prove 404 cross-project and 403 unauthorized role.

### R11 — Verified live Q&A / user latency

- Severity / type / status: HIGH / provider_availability / BLOCKED.
- Evidence: Public catalog omits Ling. Inkling returns entitlement 403. DOTS realistic probe 29.4s with reasoning; 20s Q&A budget; Liquid realistic probe produced invalid JSON.
- Remediation: Use requested free order with catalog verification, strict JSON/figures/citations, bounded latency, retry/fallback and paced queue. No entitlement bypass.
- Dependency: Upstream free availability and quota
- Owner: OWNER_REQUIRED.
- Acceptance: Fresh final-code 32-question report distinguishes validated model answers from fallbacks/errors; no paid/model-mock answers counted.

### R12 — Disaster recovery

- Severity / type / status: HIGH / operations / BLOCKED.
- Evidence: Local restore-tested backups exist; client has no off-machine owner/location/drill evidence.
- Remediation: Assign backup owner, retention/location/access and run an off-machine recovery drill.
- Dependency: Client operations owner and approved storage
- Owner: OWNER_REQUIRED.
- Acceptance: Restore from off-machine copy into isolated DB; verify contents, application readiness and recovery time; record owner/location and access controls.

### R13 — Enterprise acceptance and approval responsiveness

- Severity / type / status: MEDIUM / scale_and_concurrency / BLOCKED.
- Evidence: Earlier scale evidence is synthetic 3x5001 activities; local projects have 864/120/0. Planner/policy signature uses broad source-table locks.
- Remediation: Retain cold/warm labels; measure realistic multi-tenant approval contention and full-client data after receipt.
- Dependency: Representative client dataset and concurrency targets
- Owner: OWNER_REQUIRED.
- Acceptance: Measured cold/warm dashboard and planner meet agreed thresholds; concurrent tenants cannot leak data or silently overwrite sources.

### R14 — Public or production exposure

- Severity / type / status: HIGH / operations / BLOCKED.
- Evidence: Local demo supports known admin123 login; local smoke is not production UAT.
- Remediation: Before production, client rotates demo account credentials, reviews MFA/session access and confirms production settings.
- Dependency: Named account/operations owner
- Owner: OWNER_REQUIRED.
- Acceptance: No default credentials in production; model mock off, strong JWT, verified free routing, readiness/backup/recovery checks pass.

### R15 — Canonical Excel/source reconciliation

- Severity / type / status: MEDIUM / source_governance / BLOCKED.
- Evidence: DATA_DECISIONS_REQUIRED.md is historical and includes source grain, duplicates, advisory approvals and conflicting sources; it is not fresh full-client certification.
- Remediation: Client chooses canonical source/version and duplicate/grain policies. Reconcile received files without inventing approvals.
- Dependency: Client source authority
- Owner: OWNER_REQUIRED.
- Acceptance: Each imported record has file/version/row provenance; all mismatches and advisory differences explained and signed.

### R16 — Attendance and derived productivity

- Severity / type / status: MEDIUM / protected_missing_data / PASS.
- Evidence: 28 NULL-headcount rows hash matches historical protected invariant; historical Phase0 reconciliation 5/0/28 covers DEMO_SNAPSHOT only.
- Remediation: Leave NULL rows unavailable and point to manual norm table. Never impute or create attendance to pass UAT.
- Dependency: Explicit separately authorized corrections, if ever supplied
- Owner: OWNER_REQUIRED.
- Acceptance: All 28 rows unchanged; unavailable recommendations remain visible; current vs historical reconciliation scopes distinguished.

### R17 — Calendar and weight signatures

- Severity / type / status: HIGH / defect_fixed / PASS.
- Evidence: policy-initial-red.json and weight-signature-red.json fail old behavior; policy-green.json passes fresh fingerprint, required reason, audit identity and rollback checks.
- Remediation: Use GET metric-policy preflight and reviewed human signature with fingerprint/reason; retain CEO/Admin restriction.
- Dependency: Client inputs still required
- Owner: OWNER_REQUIRED.
- Acceptance: Missing fingerprint/reason rejected, stale 409, audit contains author/approver/self_approved/reason, audit failure rolls back.

### R18 — Gap export completeness

- Severity / type / status: MEDIUM / defect_fixed / PASS.
- Evidence: gap-export-red.log fails old missing trade/mapping/classification behavior; green passes.
- Remediation: Export all required gaps and existing identifiers; never silently correct business data.
- Dependency: None for engineering; client supplies corrections
- Owner: OWNER_REQUIRED.
- Acceptance: Trade/mapping/classification-only gaps appear; IDs preserved; headcount read-only.

### R19 — Model-off security and fallback

- Severity / type / status: HIGH / defect_fixed / PASS.
- Evidence: model-off-red.log shows embeddings still executed in mock scratch despite model off; model-off-green.log passes both paths.
- Remediation: Block chat and embeddings before provider/DB use when AI_MODEL_OFF=1.
- Dependency: None
- Owner: OWNER_REQUIRED.
- Acceptance: Both calls reject MODEL_OFF and deterministic Q&A stays available.

### R20 — Recovery of encrypted tenant API keys

- Severity / type / status: HIGH / credential_operations / BLOCKED.
- Evidence: Tenant keys are encrypted under DATA_ENC_KEY outside PostgreSQL; scratch tests verify isolation, decryption failure and rollback. Local DB backup cannot recover a lost master key by itself.
- Remediation: Back up the master key separately in authorized secret storage and verify joint recovery.
- Dependency: Named operations owner and approved secret storage.
- Owner: OWNER_REQUIRED.
- Acceptance: Off-machine DB and master-key recovery permits tenant-key decryption without exposing any value; wrong/missing master key remains an explicit failure.

## Delivery package

`delivery/PMO_HANDOVER_2026-10-09/` contains `PMO_PROJECT.zip`, three Vietnamese documents and `PACKAGE_VERIFICATION.json` with ZIP SHA-256 and entry checks. The ZIP includes source, lockfiles, migrations, existing demo seed, tests and public evidence. It excludes secrets, runtime DB/backups/uploads, node_modules and generated build output. Rebuild with `python3 scripts/package-handover.py`. Verify the receipt before transfer. Documents are also under `docs/delivery/`.

A source package is not an off-machine backup or production acceptance. The client still needs to select data/owners and conduct guided acceptance. Counts-only/regression JSON evidence is included; private correction files and real local screenshots remain under ignored `data/backups/`.

## Explicit next actions

The client must name two pilot projects and responsible/certification owners; supply authorized calendars, leaf weights/classifications, corrections/mappings, norms with owners, certified workforce/equipment, remobilization/ramp-up and approved progress observations. Supply actual costs only if CPI is required; otherwise it stays unavailable. Supply material need/reservation/condition and drawing-validity evidence for resume review. Identify the off-machine backup owner/location and recovery drill. The OpenRouter account owner must complete rotation and confirm old-key revocation.

Once these inputs exist, reconcile every supplied row, stage supported corrections and prepare drafts, then obtain actual CEO/Admin review. Rehearse a named pilot on a restored copy before guided four-pillar, delay, stale-fingerprint, scoped-hold/resume and infeasible-case acceptance. Compare arithmetic independently with the named client owner. Do not approve demo changes in the operational project as a substitute for that acceptance.

## Final local and package measurements

Final local smoke: **12/12 PASS**, including visible model preference order, empty write-only key entry and retained cited Assistant answer. [{'ms': 179.302868, 'bytes': 9998, 'cache': 'MISS', 'kind': 'fresh_API'}, {'ms': 65.30096000000003, 'bytes': 9998, 'cache': 'HIT', 'kind': 'warm_API'}] (milliseconds; forced-fresh API is not OS cold-disk timing). Source ZIP was independently extracted, installed with npm ci and built successfully. Vite retains a large-chunk warning; no build failure. Final ZIP checksum and entry verification are outside the archive in PACKAGE_VERIFICATION.json to avoid a circular checksum.
