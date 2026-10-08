# Operations console and OpenRouter implementation

Implemented 2026-10-07. React, Express, PostgreSQL, upload URLs, approval authority, audit transactions, and tenant permission boundaries remain the product foundation.

## What changed

- The HQ shell provides persistent project scope, clearer navigation, next actions, keyboard access, and responsive layouts. Field pages share project scope. Workspace changes reset obsolete answers, dialogs, and proposals.
- The browser transport coordinates refresh within and across tabs, retries authenticated downloads and multipart uploads, and preserves offline edits on retryable failures. Forced password changes use the temporary login token explicitly.
- Core operational screens distinguish loading and failed reads from empty data. Retries recover without showing failed requests as zero KPIs. AI errors retain retrieved sources and a request identifier.
- Backend syntax checks recursively cover all source files. Requests have server-generated identifiers. AI telemetry records attempts, generation identifiers, cost when supplied by the provider, and request identifiers.
- OpenRouter routes must be present in the current public catalog. Free-only policy is enabled by default and rejects nonzero or unverified pricing. The demo uses Nemotron Ultra for primary chat, Nemotron 3.5 Lightning for fallback, and Nemotron Embed for 2,048-dimensional embeddings.
- Chat has one retry controller, at most three attempts, and a maximum 90-second inference budget. It reserves time for fallback, respects Retry-After, stops on terminal quota errors, and handles response-body timeouts and HTTP-200 error bodies. Embeddings must match input count, indexes, dimensions, and finite values.
- Admission is persisted across API processes: two concurrent inference groups and twelve admissions per minute per tenant by default. A question normally uses separate embedding and chat admissions. Expired slots recover without holding a database connection during inference.
- Backfills have a persisted 120-second lease, progress counters, conflict responses, and expired-lease recovery. Configuration changes and final index readiness share a transaction lock. Bulk indexing paces the internal tenant limit; provider quota failures remain explicit. Vector results from a changed model are rejected.

## Configuration and operation

Keep `OPENROUTER_API_KEY` in the backend environment. The local managed service uses the ignored `deploy/single-machine/pmo.env`, with file permissions 600. Keys are never sent to the frontend or stored in provider configuration rows. Rotate keys disclosed in chat or other shared channels.

Optional settings are documented in `.env.example`: `AI_FREE_ONLY`, `AI_TOTAL_BUDGET_MS`, `AI_REASONING_TIMEOUT_MS`, `AI_TENANT_CONCURRENCY`, and `AI_TENANT_REQUESTS_PER_MINUTE`.

The AI configuration screen offers current free models, connection checks, index status, and a backfill action. Backfills can take several minutes for larger corpora. Ready means the last backfill completed; business edits can require another backfill. Provider errors and quotas should be resolved or retried explicitly rather than counted as successful inference.

Migration `9999aw_ai_operations.sql` is rank 50. Existing migrations were not edited. The new admission table has tenant RLS and backup-role read permission. Local activation used a database backup, migration-only execution (no password reseed), and a service restart; `/api/ready` and authenticated index-status checks returned 200. Production mode has mock inference disabled and the configured key present.

## Verification evidence

- Full isolated-database regression: final assessment **145 PASS, 3 SKIP**. The three skipped suites require real inference. The raw run contains one interrupted browser walkthrough; its separate fixed-build rerun passed **28/28** checks. Raw results and reruns are retained rather than rewriting the original failure.
- Final focused AI assistant and admission/lease tests passed after the last backend edits, including the configuration/backfill race.
- Desktop/mobile browser checks passed on the restarted local service: operational routes, project context, retry recovery, preserved AI sources, language switching, viewport fit, and no page errors.
- Real OpenRouter primary chat and embeddings succeeded. A model-generated answer cited a self-cleaning synthetic issue fixture; embeddings had 2,048 dimensions and recorded cost was zero. A separate real fallback check returned `OK` from Lightning and recorded zero cost.
- The final combined live acceptance on the updated backend passed: primary chat, model-cited retrieval, 2,048-dimensional embeddings, and the forced unavailable-primary → live Lightning fallback. The fixture was removed afterward.
- An intermediate live run encountered provider failures and a slow response. This is retained as failure evidence; successful calls do not establish continuous availability of free upstream models. Timeout classification was corrected and covered by a response-body abort regression.
- Production build and recursive backend syntax checks passed. Frontend lint exits successfully with **78 warnings**; this work does not claim a warning-free frontend. The existing large main/BIM bundle warnings remain.
- Schema audit reported zero unique route/lib issues. Error-body, translation-key, module-scope translation, and secrets checks passed. Refresh/realtime security checks passed in the full regression suite.

Detailed evidence and screenshots are under the ignored `test-results/operations/` directory. No real business approval, payment, procurement, or hiring was performed by the live inference fixtures. The full eight-question live SRS evaluation was not run in this implementation acceptance.
