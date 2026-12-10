// AI config + usage API (v0.7.0 §1). Admin/CEO only, Enterprise flag.
// Keys are NEVER returned — only presence booleans. Switching provider/model
// is a PUT here (effective immediately, no restart, no redeploy).
import { Router } from 'express';
import { validateRoute, freeOnly, modelCatalog, isMock } from '../lib/ai/catalog.js';
import { requireAuth, requireRole } from '../lib/auth.js';
import { permissionMiddleware } from '../lib/permission-middleware.js';
import { requireFeature } from '../lib/entitlements.js';
import { getDb } from '../db/index.js';
import { withAudit } from '../lib/with-audit.js';
import { CHAT_PROVIDERS } from '../lib/ai/providers.js';
import { PREFERRED_FREE_MODELS, isAllowedRoute, allowedModel } from '../lib/ai/model-preference.js';
import { credentialStatus } from '../lib/ai/credentials.js';
import { enc,encConfigured } from '../lib/crypto.js';
import { errorBody } from '../lib/error-body.js';

const router = Router({ mergeParams: true });
router.use(requireAuth);
router.use(permissionMiddleware);
// NOTE: NO router-wide requireRole here — this router shares the /api/ai mount
// with ai-assistant.js (/ask, /drafts), which PM/PMO/Site must reach. The old
// router-wide admin|ceo gate 403'd every non-CEO ask before the assistant
// router ever saw it. Admin/CEO-only routes below carry their own gate.
router.use(requireFeature('ai-assistant'));
const ADMIN_ONLY = [requireRole('admin', 'ceo')];

const VALID_PROVIDERS = ['openai', 'anthropic', 'google', 'openrouter'];
const DEFAULT_ENVS = { openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY', google: 'GOOGLE_API_KEY', openrouter: 'OPENROUTER_API_KEY' };
const ALLOWED_KEY_ENVS = new Set([
  ...Object.values(DEFAULT_ENVS),
  ...String(process.env.AI_ALLOWED_KEY_ENVS || '').split(',').map((value) => value.trim()).filter(Boolean),
]);
const validKeyEnv = (provider, value) => {
  const envName = value || DEFAULT_ENVS[provider];
  return ALLOWED_KEY_ENVS.has(envName);
};

async function present(rows,tenantId) {
  const credential=await credentialStatus(tenantId);
  return rows.map((r) => ({
    id: r.id, purpose: r.purpose, provider: r.provider, model: r.model,
    api_key_env: r.api_key_env, key_env_valid: ALLOWED_KEY_ENVS.has(r.api_key_env),
    key_present: r.provider==='openrouter' ? credential.configured : ALLOWED_KEY_ENVS.has(r.api_key_env) && !!process.env[r.api_key_env],
    priority: r.priority, enabled: !!r.enabled,
  }));
}

// Write-only credential boundary. Audit metadata deliberately excludes request bodies.
router.get('/credential', ...ADMIN_ONLY, async(req,res)=>{
 try{res.set('Cache-Control','no-store').json(await credentialStatus(req.user.tenant_id));}catch(e){res.status(e.status||500).json(errorBody(e));}
});
router.put('/credential', ...ADMIN_ONLY, async(req,res)=>{
 const key=req.body?.api_key,reason=req.body?.reason;
 if(typeof key!=='string'||!/^sk-or-v1-[A-Za-z0-9_-]{20,240}$/.test(key)||typeof reason!=='string'||!reason.trim()||reason.length>1000||reason.includes('sk-or-v1-'))return res.status(422).json({error:'OpenRouter key and change reason required'});
 if(!encConfigured())return res.status(503).json({error:'Configure DATA_ENC_KEY before storing credentials',code:'AI_KEY_ENCRYPTION_UNAVAILABLE'});
 try{
  const encrypted=enc(key);
  await withAudit(req,{action:'CONFIG',resourceType:'ai_credential',resourceId:req.user.tenant_id,after:{provider:'openrouter',configured:true},note:reason.trim()},client=>client.query(`INSERT INTO ai_provider_credentials(tenant_id,provider,encrypted_key,updated_by) VALUES($1,'openrouter',$2,$3) ON CONFLICT(tenant_id,provider) DO UPDATE SET encrypted_key=EXCLUDED.encrypted_key,updated_by=EXCLUDED.updated_by,updated_at=now()`,[req.user.tenant_id,encrypted,req.user.id]));
  res.set('Cache-Control','no-store').json(await credentialStatus(req.user.tenant_id));
 }catch(e){res.status(e.status||500).json(errorBody(e));}
});
router.delete('/credential', ...ADMIN_ONLY, async(req,res)=>{
 const reason=req.body?.reason;if(typeof reason!=='string'||!reason.trim()||reason.length>1000||reason.includes('sk-or-v1-'))return res.status(422).json({error:'Change reason required'});
 try{await withAudit(req,{action:'CONFIG',resourceType:'ai_credential',resourceId:req.user.tenant_id,after:{provider:'openrouter',tenant_key_removed:true},note:reason.trim()},client=>client.query("DELETE FROM ai_provider_credentials WHERE tenant_id=$1 AND provider='openrouter'",[req.user.tenant_id]));res.set('Cache-Control','no-store').json(await credentialStatus(req.user.tenant_id));}catch(e){res.status(e.status||500).json(errorBody(e));}
});

router.get('/config', ...ADMIN_ONLY, async (req, res) => {
  const db = getDb();
  const rows = await db.prepare(
    'SELECT * FROM ai_provider_configs WHERE tenant_id = ? ORDER BY purpose, priority, id'
  ).allAsync(req.user.tenant_id);
  const cap = await db.prepare('SELECT ai_monthly_cap_usd FROM tenants WHERE id = ?').getAsync(req.user.tenant_id);
  const presented = await present(rows,req.user.tenant_id);
  const effectiveOrder = rows.filter(r => r.purpose === 'chat' && r.enabled && isAllowedRoute(r)).map(r => r.model);
  const legacyRoutes = presented.filter(r => !isAllowedRoute(r))
    .map(r => ({ ...r, legacy_reason: 'excluded by Nemotron-only policy' }));
  res.json({ free_only: freeOnly(), preferred_free_models: freeOnly() ? PREFERRED_FREE_MODELS : [], effective_order: effectiveOrder, legacy_routes: legacyRoutes, configs: presented, monthly_cap_usd: Number(cap?.ai_monthly_cap_usd ?? 20), mock: process.env.AI_MOCK === '1' && process.env.NODE_ENV !== 'production' });
});

// PUT /api/ai/config { configs: [{purpose, provider, model, api_key_env?, priority?, enabled?}], monthly_cap_usd? }
// Replaces the tenant's routing table wholesale (validated, audited).
router.put('/config', ...ADMIN_ONLY, async (req, res) => {
  const db = getDb();
  const { configs, monthly_cap_usd } = req.body || {};
  if (!Array.isArray(configs) || !configs.length) return res.status(400).json({ error: 'configs[] required' });
  const seen = new Set();
  for (const c of configs) {
    if (!c || !['chat', 'embed'].includes(c.purpose)) return res.status(400).json({ error: 'purpose must be chat|embed' });
    if (!VALID_PROVIDERS.includes(c.provider)) return res.status(400).json({ error: `provider must be ${VALID_PROVIDERS.join('|')}` });
    if (!c.model || typeof c.model !== 'string' || c.model.length > 200) return res.status(400).json({ error: 'model required' });
    if (c.enabled !== false && !isAllowedRoute(c)) return res.status(400).json({ error: `Only ${allowedModel(c.purpose)} is allowed for ${c.purpose}`, code: 'AI_MODEL_NOT_ALLOWED' });
    if (c.purpose === 'embed' && c.provider === 'anthropic') {
      return res.status(400).json({ error: 'anthropic has no embeddings API — route embed to openai/google' });
    }
    if (!validKeyEnv(c.provider, c.api_key_env)) {
      return res.status(400).json({ error: `api_key_env is not allowed for ${c.provider}` });
    }
    if (c.priority !== undefined && (!Number.isInteger(c.priority) || c.priority < 0)) return res.status(400).json({ error: 'priority must be a nonnegative integer' });
    if (c.enabled !== undefined && typeof c.enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be boolean' });
    const key = `${c.purpose}:${c.provider}:${c.model}`;
    if (seen.has(key)) return res.status(400).json({ error: `duplicate provider route: ${key}` });
    seen.add(key);
  }
  if (!configs.some((c) => c.purpose === 'chat' && c.enabled !== false)) {
    return res.status(400).json({ error: 'at least one enabled chat route is required' });
  }
  if (!configs.some((c) => c.purpose === 'embed' && c.enabled !== false)) {
    return res.status(400).json({ error: 'at least one enabled embed route is required' });
  }
  if (monthly_cap_usd !== undefined && (!Number.isFinite(Number(monthly_cap_usd)) || Number(monthly_cap_usd) < 0)) {
    return res.status(400).json({ error: 'monthly_cap_usd must be >= 0' });
  }
  try {
    for (const c of configs.filter(c => c.enabled !== false)) await validateRoute(c);
    const out = await withAudit(req, {
      action: 'CONFIG', resourceType: 'ai_config', resourceId: req.user.tenant_id,
      after: { configs, monthly_cap_usd },
      note: `AI routing: ${configs.map((c) => `${c.purpose}→${c.provider}/${c.model}`).join(', ')}`,
    }, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock(70102, $1)', [req.user.tenant_id]);
      const oldEmbed = await client.query("SELECT model, provider FROM ai_provider_configs WHERE tenant_id = $1 AND purpose = 'embed' AND enabled ORDER BY priority, id LIMIT 1", [req.user.tenant_id]);
      await client.query('DELETE FROM ai_provider_configs WHERE tenant_id = $1', [req.user.tenant_id]);
      for (let i = 0; i < configs.length; i++) {
        const c = configs[i];
        await client.query(
          `INSERT INTO ai_provider_configs (tenant_id, purpose, provider, model, api_key_env, priority, enabled)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [req.user.tenant_id, c.purpose, c.provider, c.model,
           c.api_key_env || DEFAULT_ENVS[c.provider], c.priority ?? i, c.enabled !== false]
        );
      }
      if (monthly_cap_usd !== undefined) {
        await client.query('UPDATE tenants SET ai_monthly_cap_usd = $1 WHERE id = $2', [monthly_cap_usd, req.user.tenant_id]);
      }
      const activeEmbed = configs.map((c, i) => ({ ...c, rank: c.priority ?? i }))
        .filter(c => c.purpose === 'embed' && c.enabled !== false).sort((a, b) => a.rank - b.rank)[0];
      if (oldEmbed.rows[0]?.model !== activeEmbed.model || oldEmbed.rows[0]?.provider !== activeEmbed.provider) {
        await client.query(`INSERT INTO ai_index_state (tenant_id, embed_model, stale, updated_at)
          VALUES ($1, $2, true, now()) ON CONFLICT (tenant_id, embed_model)
          DO UPDATE SET stale = true, updated_at = now()`, [req.user.tenant_id, activeEmbed.model]);
      }
      return { ok: true, count: configs.length };
    });
    res.json(out);
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

// POST /api/ai/test {purpose} — 1-token live check (proves key + model work).
router.post('/test', ...ADMIN_ONLY, async (req, res) => {
  const { isTenantAiEnabled } = await import('../lib/ai/decisions.js');
  if (!(await isTenantAiEnabled(req.user.tenant_id))) return res.status(403).json({ error: 'AI_DISABLED', message: 'AI đã bị tắt cho đơn vị này bởi quản trị viên' });
  const { purpose = 'chat' } = req.body || {};
  if (!['chat', 'embed'].includes(purpose)) return res.status(400).json({ error: 'purpose must be chat|embed' });
  try {
    const { callChat, callEmbed } = await import('../lib/ai/providers.js');
    if (purpose === 'embed') {
      const r = await callEmbed(req.user.tenant_id, ['kiểm tra kết nối'], { requestId: req.requestId });
      return res.json({ ok: true, provider: r.provider, model: r.model, dims: r.vectors[0]?.length });
    }
    const r = await callChat(req.user.tenant_id, { system: 'Trả lời đúng một từ: OK', user: 'ping', maxTokens: 64, requestId: req.requestId });
    res.json({ ok: true, provider: r.provider, model: r.model, text: r.text.slice(0, 100) });
  } catch (e) {
    res.status(e.status || 500).json(errorBody(e));
  }
});

// GET /api/ai/usage — month-to-date spend + call counts (admin/CEO).
router.get('/usage', ...ADMIN_ONLY, async (req, res) => {
  const db = getDb();
  const rows = await db.prepare(
    `SELECT provider, model, purpose, COUNT(*)::int AS calls,
            COALESCE(SUM(tokens_in),0)::int AS tokens_in, COALESCE(SUM(tokens_out),0)::int AS tokens_out,
            COALESCE(SUM(est_cost_usd),0)::float AS est_cost_usd
     FROM ai_calls WHERE tenant_id = ? AND created_at >= date_trunc('month', now())
     GROUP BY provider, model, purpose ORDER BY est_cost_usd DESC`
  ).allAsync(req.user.tenant_id);
  const cap = await db.prepare('SELECT ai_monthly_cap_usd FROM tenants WHERE id = ?').getAsync(req.user.tenant_id);
  const spent = rows.reduce((s, r) => s + Number(r.est_cost_usd), 0);
  res.json({ rows, spent_usd: spent, cap_usd: Number(cap?.ai_monthly_cap_usd ?? 20) });
});

// Public catalog metadata; secrets and inference never pass through this endpoint.
router.get('/models', ...ADMIN_ONLY, async (req, res) => {
  const purpose = req.query.purpose || 'chat';
  if (!['chat', 'embed'].includes(purpose)) return res.status(400).json({ error: 'purpose must be chat|embed' });
  const rows = await modelCatalog(purpose);
  res.json({ free_only: freeOnly(), models: rows.filter(m => m.id === allowedModel(purpose) &&
    m.pricing && Object.hasOwn(m.pricing, 'prompt') &&
    Object.values(m.pricing).every(p => Number.isFinite(Number(p)) && Number(p) === 0))
    .map(m => ({ id: m.id, name: m.name, context_length: m.context_length, supported_parameters: m.supported_parameters || [] })) });
});
router.get('/index-status', ...ADMIN_ONLY, async (req, res) => {
  const rows = await getDb().prepare(`SELECT embed_model, stale, last_backfill_at, embedded_rows, total_rows,
    (backfill_owner IS NOT NULL AND backfill_expires_at > now()) AS running
    FROM ai_index_state WHERE tenant_id = ?`).allAsync(req.user.tenant_id);
  res.json({ rows, mock: isMock() });
});

export default router;
export { CHAT_PROVIDERS };
