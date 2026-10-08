# PMO AI platform handover

Status: final acceptance in progress. This document is completed after H6; intermediate results are not final acceptance.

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
