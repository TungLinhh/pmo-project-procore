// PMO Backend — Express server (refactored Phase 1+2)
// Mount routers (tách theo domain) thay vì viết 73 endpoint inline.
//  - lib/auth.js: requireAuth, requireRole, session management
//  - lib/with-audit.js: transaction wrapper cho business + audit
//  - lib/tx.js: BEGIN/COMMIT/ROLLBACK
//  - routes/: 11 file router (auth, projects, issues, audit, kpi, kpi-targets, shop,
//            material-submittals, payment, notifications, directives, materials,
//            daily, sync, dashboard, master-data, business-process, upload, me)

const isProductionAtBoot = process.env.NODE_ENV === 'production';
await import('dotenv/config');
import {assertDeploymentConfig} from './lib/deployment-checks.js';
if (isProductionAtBoot) assertDeploymentConfig();
import { randomUUID } from 'node:crypto';
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { getDb, closeDb } from './db/index.js';
import { installAsyncSafetyNet, wrapRouterStack } from './lib/async-handler.js';
import { errorBody } from './lib/error-body.js';

// P0-2 safety net FIRST: patches Router.METHOD/use so any bare async handler
// rejection flows to the Express error handler instead of hanging.
installAsyncSafetyNet();
import { registerWizardRoutes } from './routes/wizard.js';

import authRouter from './routes/auth.js';
import ssoRouter from './routes/sso.js';
import meRouter from './routes/me.js';
import privacyRouter from './routes/privacy.js';
import projectsRouter from './routes/projects.js';
import issuesRouter from './routes/issues.js';
import auditRouter from './routes/audit.js';
import kpiRouter from './routes/kpi.js';
import kpiTargetsRouter from './routes/kpi-targets.js';
import shopRouter from './routes/shop.js';
import materialSubmittalsRouter from './routes/material-submittals.js';
import submittalsRouter, { projectSubmittalsRouter } from './routes/submittals.js';
import {
  projectRfisRouter, rfiResourceRouter, projectDrawingSheetsRouter,
  drawingSheetResourceRouter, drawingRevisionResourceRouter,
} from './routes/rfis.js';
import { projectCorrespondencesRouter, correspondenceResourceRouter } from './routes/correspondence.js';
import { projectLegalTemplatesRouter, legalTemplatesRouter } from './routes/legal-templates.js';
import entitiesRouter from './routes/entities.js';
import lineageRouter from './routes/lineage.js';
import { projectReportSchedulesRouter } from './routes/report-schedules.js';
import { projectConstructionRouter, boqRouter, activityRouter, progressEntryRouter } from './routes/progress.js';
import {
  projectProcurementRouter,
  mrRouter as materialRequestProcurementRouter,
  poRouter as purchaseOrderProcurementRouter,
  grnRouter as goodsReceiptProcurementRouter,
  warehouseRouter as procurementWarehouseRouter,
} from './routes/procurement.js';
import paymentRouter from './routes/payment.js';
import notificationsRouter from './routes/notifications.js';
import directivesRouter from './routes/directives.js';
import materialsRouter from './routes/materials.js';
import dailyRouter from './routes/daily.js';
import syncRouter from './routes/sync.js';
import dashboardRouter from './routes/dashboard.js';
import masterDataRouter from './routes/master-data.js';
import businessProcessRouter from './routes/business-process.js';
import uploadRouter from './routes/upload.js';
import batchRouter from './routes/batch.js';
import classifyRouter from './routes/classify.js';
import otdRouter from './routes/otd.js';
import jobsRouter from './routes/jobs.js';
import approvalChainsRouter from './routes/approval-chains.js';
import adminRouter from './routes/admin.js';
import scheduleLinksRouter from './routes/schedule-links.js';
import scheduleCompressRouter from './routes/schedule-compress.js';
import pillarScenariosRouter from './routes/pillar-scenarios.js';
import workItemsRouter from './routes/work-items.js';
import holidaysRouter from './routes/holidays.js';
import aiRouter from './routes/ai.js';
import aiAssistantRouter from './routes/ai-assistant.js';
import projectHistoryRouter,{coverageRouter} from './routes/project-history.js';
import aiAnswerJobsRouter from './routes/ai-answer-jobs.js';
import {startAnswerJobWorker} from './lib/ai/answer-jobs.js';
import executiveRouter from './routes/executive.js';
import dataReadinessRouter from './routes/data-readiness.js';
import dataCatalogRouter from './routes/data-catalog.js';
import plannerResourcesRouter from './routes/planner-resources.js';
import suspensionsRouter from './routes/suspensions.js';
import plannerDraftsRouter from './routes/planner-drafts.js';
import decisionSetsRouter from './routes/decision-sets.js';
import plannerApprovalQueueRouter from './routes/planner-approval-queue.js';
import projectMetricsRouter from './routes/project-metrics.js';
import bimRouter from './routes/bim.js';
import exportRouter from './routes/export.js';
import erpRouter from './routes/erp.js';
import streamRouter from './routes/stream.js';
import qaRouter from './routes/qa.js';
import { projectQualityRouter, qualityRouter } from './routes/quality.js';
import { evaluateProductionEnv } from './lib/production-readiness.js';

// Production readiness. The full checklist stays behind
// PRODUCTION_ENFORCE_READINESS until the remaining red items are closed (see
// docs/PRODUCTION_GAP_MAP_VI.md), but the two DB-role checks are never optional
// in production: an owner/superuser request pool silently disables RLS, and a
// weak app password is a known credential. Missing DB variables already throw
// when db/index.js builds the URLs.
if (isProductionAtBoot) {
  const enforceAll = process.env.PRODUCTION_ENFORCE_READINESS === '1';
  const mustPass = new Set(['app_db_user', 'app_db_password', 'data_key']);
  const failed = evaluateProductionEnv()
    .filter((check) => !check.ok && (enforceAll || mustPass.has(check.id)));
  if (failed.length) {
    throw new Error(`Production readiness failed: ${failed.map((check) => `${check.id} (${check.detail})`).join(', ')}`);
  }
}

const app = express();
const PORT = process.env.PORT || 3000;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// CORS: dev keeps the permissive default so the Vite proxy / local tooling
// keeps working. Production must name its origins explicitly — bare `cors()`
// answers every origin with `Access-Control-Allow-Origin: *`, which lets any
// site read unauthenticated responses (health, upload review, ...).
// Single-port production serves the SPA itself, so it needs no CORS at all.
const corsOrigins = String(process.env.CORS_ORIGIN || '')
  .split(',').map((value) => value.trim()).filter(Boolean);
if (isProductionAtBoot && corsOrigins.length === 0) {
  app.use(cors({ origin: false }));
} else if (corsOrigins.length > 0) {
  app.use(cors({ origin: corsOrigins, credentials: false }));
} else {
  app.use(cors());
}
// Server-generated IDs avoid trusting arbitrary header content in logs.
app.use((req, res, next) => {
  req.requestId = randomUUID();
  res.setHeader('X-Request-ID', req.requestId);
  next();
});
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Only trust the exact configured proxy depth. `true` lets clients forge
// X-Forwarded-For and bypass IP-based login/export limits.
const trustProxy = String(process.env.TRUST_PROXY || '').trim();
if (trustProxy === 'true') app.set('trust proxy', 1);
else if (/^\d+$/.test(trustProxy)) app.set('trust proxy', Number(trustProxy));

// Task 10 (SRS NFR Bao mat: ma hoa khi TRUYEN TAI): headers toi thieu, khong
// CSP (pha inline <style> cua App.jsx). HSTS chi khi dang https (sau proxy),
// tranh khoa localhost http. TLS ket thuc o reverse proxy — xem DOCKER.md.
app.use((req, res, next) => {
  const proto = req.headers['x-forwarded-proto'] || (req.secure ? 'https' : 'http');
  if (proto === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  next();
});

// ============ Health ============
// Two endpoints, because a probe that cannot fail is worse than no probe:
//   /api/health  liveness  — the process is up; never touches the DB
//   /api/ready   readiness — the DB answers and the pool is not exhausted.
// The old single endpoint returned a hardcoded `ok`, so a dead database still
// looked healthy and nothing restarted or paged anyone.
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime_s: Math.round(process.uptime()),
    authenticated: false,
    user: null,
  });
});

app.get('/api/ready', async (req, res) => {
  const started = Date.now();
  try {
    const { getDb } = await import('./db/index.js');
    const { inspectMigrationStatus } = await import('./db/migration-status.js');
    const db = getDb();
    await db.prepare('SELECT 1 AS ok').getAsync();
    const latencyMs = Date.now() - started;
    const migrations = await inspectMigrationStatus(db);
    if (migrations.drift.length || migrations.pending.length) {
      const drifted = migrations.drift.length > 0;
      return res.status(503).json({
        status: drifted ? 'migration_drift' : 'migration_pending',
        code: drifted ? 'DATABASE_MIGRATION_DRIFT' : 'DATABASE_MIGRATIONS_PENDING',
        db: { ok: true, latency_ms: latencyMs },
        migrations,
        guidance: 'Run the approved database migration procedure, then check readiness again.',
        request_id: req.requestId,
        timestamp: new Date().toISOString(),
      });
    }
    // Degraded, not failed, once the DB answers but slowly: alerting on a slow
    // database is more useful than restarting a process that is working.
    res.json({
      status: latencyMs > 2000 ? 'degraded' : 'ok',
      db: { ok: true, latency_ms: latencyMs },
      timestamp: new Date().toISOString(),
    });
  } catch (e) {
    res.status(503).json({
      status: 'unavailable',
      db: { ok: false, error: String(e?.message || e).slice(0, 200) },
      timestamp: new Date().toISOString(),
    });
  }
});

// ============ Mount routers ============
// Order matters: more-specific mounts phải mount TRƯỚC more-general.
// /api/projects/:id/kpi-targets phải trước /api/projects
// /api/stream FIRST of all: bare `app.use('/api', …)` routers run requireAuth
// (header-only) on every subpath, which would 401 the query-token SSE handshake
// before streamRouter is ever reached (Wave D3 lesson).
app.use('/api/stream', streamRouter);                       // SSE realtime (Wave D3)
app.use('/api/auth/sso', ssoRouter);                      // SSO OIDC IdP ngoai (task 10, JSON-only)
app.use('/api/auth', authRouter);
app.use('/api/me', privacyRouter);                        // PDPL self-service (task 10, truoc meRouter)
app.use('/api/me', meRouter);
app.use('/api/projects/:id/kpi-targets', kpiRouter);          // /api/projects/:id/kpi-targets (GET list, POST, GET history)
app.use('/api/projects/:id/construction', projectConstructionRouter); // thi công v2 (BOQ/hoạt động/khối lượng đã duyệt)
app.use('/api/boq-items', boqRouter);
app.use('/api/activities', activityRouter);
app.use('/api/progress-entries', progressEntryRouter);
app.use('/api', workItemsRouter);                              // canonical WBS/work-item links
app.use('/api/projects/:id/procurement', projectProcurementRouter); // mua hàng & kho v2 (MR→PO→GRN→tồn)
app.use('/api/material-requests', materialRequestProcurementRouter);
app.use('/api/purchase-orders', purchaseOrderProcurementRouter);
app.use('/api/goods-receipts', goodsReceiptProcurementRouter);
app.use('/api/warehouses', procurementWarehouseRouter);
app.use('/api/projects/:id/quality', projectQualityRouter); // checklist + NCR + AT/VS
app.use('/api/projects', projectsRouter);                      // includes /:id/issues POST etc.
app.use('/api/kpi-targets', kpiTargetsRouter);                // PUT /api/kpi-targets/:id
app.use('/api/issues', issuesRouter);
app.use('/api/audit', auditRouter);
app.use('/api/projects/:id/submittals', projectSubmittalsRouter); // submittals v2 (project-scoped)
app.use('/api/submittals', submittalsRouter);                      // submittals v2 (resource-scoped)
app.use('/api/projects/:id/rfis', projectRfisRouter);              // RFI (P0-3, project-scoped)
app.use('/api/rfis', rfiResourceRouter);                           // RFI (P0-3, resource-scoped)
app.use('/api/projects/:id/drawing-sheets', projectDrawingSheetsRouter); // sổ bản vẽ (P0-3)
app.use('/api/drawing-sheets', drawingSheetResourceRouter);        // sổ bản vẽ (P0-3, resource)
app.use('/api/drawing-revisions', drawingRevisionResourceRouter);  // revision bản vẽ (P0-3)
app.use('/api/projects/:id/correspondences', projectCorrespondencesRouter); // sổ văn bản (P0-6)
app.use('/api/correspondences', correspondenceResourceRouter);     // sổ văn bản (P0-6, resource)
app.use('/api/projects/:id/legal-template', projectLegalTemplatesRouter); // mẫu biểu áp dụng cho dự án (P0-1)
app.use('/api/legal-templates', legalTemplatesRouter);              // bộ mẫu biểu theo version (P0-1)
app.use('/api/entities', entitiesRouter);                             // Object Explorer-lite: registry thực thể theo tenant (showcase)
app.use('/api/lineage', lineageRouter);                               // truy vết file->dòng->bản ghi->audit (showcase)
app.use('/api/projects/:id/report-schedules', projectReportSchedulesRouter); // lịch snapshot điều hành (Batch E)
app.use('/api/shop-drawings', shopRouter);
app.use('/api/material-submittals', materialSubmittalsRouter);
app.use('/api', paymentRouter);                                // /api/projects/:id/contracts (POST), /api/contracts/:id/invoices, /api/invoices/:id/payment-requests, /api/payment-requests/:id
app.use('/api/notifications', notificationsRouter);
app.use('/api/directives', directivesRouter);
app.use('/api/materials', materialsRouter);                    // POST /api/materials (under /api/projects/:id/materials for list)
app.use('/api', dailyRouter);                                  // /api/projects/:id/daily-reports, /api/daily-reports/:id/full, /api/daily-reports/:id/photos, /api/manpower/rollup
app.use('/api/sync', syncRouter);
app.use('/api/dashboard', dashboardRouter);
app.use('/api/master-data', masterDataRouter);
app.use('/api/business-process', businessProcessRouter);
app.use('/api/projects/:id/otd', otdRouter);                  // OTD KPI calculation
app.use('/api/jobs', jobsRouter);                      // background jobs (TVGS escalation)
app.use('/api/approval-chains', approvalChainsRouter);  // chain config (Wave 2)
app.use('/api/admin', adminRouter);                     // user list + department assign
app.use('/api', scheduleLinksRouter);                   // schedule dependency links (v0.6.0)
app.use('/api', scheduleCompressRouter);                // compression preview/apply/rollback (v0.6.0)
app.use('/api', pillarScenariosRouter);                  // pillar what-if CTL-01→06 (GĐ2, SRS 4.2)
app.use('/api', qaRouter);                                 // QA/QC extension pillar
app.use('/api', holidaysRouter);                        // site holidays global+tenant (v0.6.1)
app.use('/api/ai', aiRouter);                               // AI config + usage (v0.7.0)
app.use('/api/projects/:id/ai-answer-jobs', aiAnswerJobsRouter);
app.use('/api/projects/:id/executive', executiveRouter);
app.use('/api/projects/:id/data-readiness', dataReadinessRouter);
app.use('/api/data-catalog', dataCatalogRouter);
app.use('/api/projects/:id/planner-resources', plannerResourcesRouter);
app.use('/api/projects/:id/suspensions', suspensionsRouter);
app.use('/api/projects/:id/planner-drafts', plannerDraftsRouter);
app.use('/api/projects/:id/decision-sets', decisionSetsRouter);
app.use('/api/planner/approval-queue', plannerApprovalQueueRouter);
app.use('/api/projects/:id', projectMetricsRouter);
app.use('/api/projects/:id', projectHistoryRouter);
app.use('/api/project-history', coverageRouter);
app.use('/api/ai', aiAssistantRouter);                      // AI ask + drafts (v0.7.0)
app.use('/api', bimRouter);                                 // BIM library (v0.9.0)
app.use('/api/export', exportRouter);                       // AP ledger export (v0.9.0)
app.use('/api/erp', erpRouter);                             // ERP profiles + push log (v0.9.0)
// Upload pipeline mounts (P3-12 canonical table — READ BEFORE ADDING ALIASES).
// Frontend usage is split across both prefixes BY DESIGN, so both mounts stay:
//   singular /api/upload  → writes: POST / (file), POST /batch (zip),
//                           POST /classify, POST /:id/crosscheck,
//                           wizard POST /:id/configure|preview|commit
//   plural /api/uploads   → reads:  GET / (list), GET /review, GET /:id,
//                           GET /:id/rows, GET /:id/download
// The cross twins (POST /uploads, GET /upload, POST /uploads/classify, …)
// are served by the same handlers — intentionally kept (no 301: redirecting
// multipart POST bodies risks resend bugs for 50MB uploads; removal would
// churn 4+ frontend files for zero behavior gain). Wire NEW endpoints under
// the canonical prefix above.
// ORDER MATTERS (P3-12 fix): static subpaths (/review, /batch, /classify)
// must win over uploadRouter's greedy GET /:id — the old order let
// GET /api/upload/review fall into /:id with id='review' (400). Specific
// routers mount first on BOTH prefixes. The wizard routes are also mounted
// before uploadRouter so /doc-types is not parsed as an integer upload id.
registerWizardRoutes(app);
app.use('/api/upload', classifyRouter); // POST /api/upload/classify, GET /api/upload/review
app.use('/api/upload', batchRouter); // POST /api/upload/batch (zip intake)
app.use('/api/upload', uploadRouter);
app.use('/api/uploads', classifyRouter); // GET /api/uploads/review (+alias POST /classify)
app.use('/api/uploads', uploadRouter);                         // GET list

app.use('/api', qualityRouter);                             // NCR / sự cố / checklist theo id
// P0-2: unknown /api/* must be JSON 404, never the SPA HTML (the old
// app.get('*') fallback swallowed missing API routes and SSE errors).
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// ============ Error handler (before SPA fallback so /api JSON errors survive) ============
// Client-safe error body — shared with routes that answer 5xx directly
// (see lib/error-body.js).
app.use((err, req, res, next) => {
  console.error('[error]', {
    requestId: req.requestId,
    method: req.method,
    url: req.originalUrl,
    status: err.status || 500,
    code: err.code || null,
    message: err.message,
    stack: err.stack,
  });
  if (res.headersSent) return next(err);
  // Multer rejects oversized/too-many uploads with its own error codes and no
  // `status`, so an Excel file over the 50MB limit answered 500 "Internal
  // error" — the user was told to retry something that can never succeed.
  // Translate to the real reason and the right status.
  if (err?.code === 'LIMIT_FILE_SIZE') {
    // Multer không mang `limit` trong lỗi (MulterError chỉ có code+field), nên
    // bản cũ đọc `err.limit` ra undefined và in "NaNMB". Route gắn giới hạn THẬT
    // vào `err.limit` tại chỗ cấu hình multer (routes/upload.js); không biết thì
    // nói chung, không bịa số.
    const limit = Number(err.limit);
    const error = Number.isFinite(limit) && limit > 0
      ? `File vượt quá giới hạn ${Math.round(limit / 1024 / 1024)}MB`
      : 'File vượt quá giới hạn kích thước cho phép';
    return res.status(413).json({ error, code: err.code });
  }
  if (err?.code === 'LIMIT_FILE_COUNT' || err?.code === 'LIMIT_UNEXPECTED_FILE') {
    return res.status(400).json({ error: `Upload không hợp lệ (${err.code})`, code: err.code });
  }
  res.status(err.status || 500).json(errorBody(err));
});

// ============ Serve frontend (Vite build) ============
const frontendDist = process.env.FRONTEND_DIST_DIR
  ? path.resolve(process.env.FRONTEND_DIST_DIR)
  : path.join(__dirname, '../../frontend/dist');
// Nén gzip asset tĩnh có hash (JS/CSS/SVG/WASM). Trước đây main JS 1.4MB đi
// nguyên khối không nén. Chỉ áp cho `/assets/` để không đụng API/SSE.
const COMPRESSIBLE_ASSET = /^\/assets\/[\w.-]+\.(?:js|css|svg|json|wasm)$/;
app.use((req, res, next) => {
  if ((req.method !== 'GET' && req.method !== 'HEAD') || !/\bgzip\b/.test(req.headers['accept-encoding'] || '')) return next();
  if (!COMPRESSIBLE_ASSET.test(req.path)) return next();
  const filePath = path.join(frontendDist, req.path);
  if (!filePath.startsWith(frontendDist + path.sep)) return next();
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) return next();
    res.type(path.extname(filePath).slice(1));
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    if (req.method === 'HEAD') return res.end();
    const gz = zlib.createGzip();
    fs.createReadStream(filePath).on('error', next).pipe(gz).on('error', next).pipe(res);
  });
});
app.use(express.static(frontendDist, {
  index: false,
  setHeaders(res, filePath) {
    const rel = path.relative(frontendDist, filePath).split(path.sep).join('/');
    // Asset có hash: cache vĩnh viễn; index/asset không hash: luôn kiểm lại.
    res.setHeader('Cache-Control', rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
  },
}));
app.get('*', (req, res) => {
  // Asset thiếu phải là 404, không được trả index.html 200 (trình duyệt sẽ
  // nhận HTML thay vì JS/CSS rồi báo lỗi khó hiểu).
  if (req.path.startsWith('/assets/') || /\.[A-Za-z0-9]{1,8}$/.test(req.path)) {
    return res.status(404).type('text/plain').send('Not found');
  }
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(frontendDist, 'index.html'));
});

// Final safety: any error escaping past static/fallback still becomes JSON.
app.use((err, req, res, next) => {
  console.error('[error:late]', {
    requestId: req.requestId,
    method: req.method,
    url: req.originalUrl,
    status: err.status || 500,
    code: err.code || null,
    message: err.message,
    stack: err.stack,
  });
  if (res.headersSent) return next(err);
  res.status(err.status || 500).json(errorBody(err));
});

// Traverse the mounted application rather than maintaining a list that can
// omit newly added routers. Static imports registered before the patch above.
wrapRouterStack(app._router);
const server = app.listen(PORT, () => {
  startAnswerJobWorker();
  console.log(`🚀 PMO Backend running on http://localhost:${PORT}`);
  console.log(`   API: http://localhost:${PORT}/api/health`);
});

// Track sockets so graceful shutdown can destroy lingering keep-alive/half-open
// connections instead of hanging forever inside server.close().
const sockets = new Set();
server.on('connection', (s) => {
  sockets.add(s);
  s.on('close', () => sockets.delete(s));
});

function gracefulShutdown(signal) {
  console.log(`${signal} received, shutting down...`);
  const force = setTimeout(() => { console.error('Shutdown timed out, forcing exit'); process.exit(1); }, 10_000);
  // server.close() waits for open connections (keep-alive, half-open) — give
  // in-flight requests 2s, then destroy lingering sockets so exit is guaranteed.
  const destroyLingering = setTimeout(() => {
    for (const s of sockets) s.destroy();
  }, 2000);
  server.close(() => {
    clearTimeout(destroyLingering);
    closeDb().then(() => process.exit(0));
  });
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
