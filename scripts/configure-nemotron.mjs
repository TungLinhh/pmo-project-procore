#!/usr/bin/env node
// Explicit operational configuration, with a read-only default. No inference.
import { readFileSync, writeFileSync } from 'node:fs';
import dotenv from 'dotenv';
import pg from 'pg';
import { CHAT_MODEL, EMBED_MODEL } from '../backend/src/lib/ai/model-preference.js';
import { resolveTestTarget } from '../tests/tools/test-target.mjs';
const args = process.argv.slice(2);
const option = name => args.find(arg => arg.startsWith(`${name}=`))?.slice(name.length + 1);
const envFile = option('--env-file');
if (envFile) {
  if (process.env.TEST_NONCE || process.env.NODE_ENV === 'test') throw Error('Scratch tests cannot load an operational env file');
  const values = dotenv.parse(readFileSync(envFile));
  for (const [key, value] of Object.entries(values)) process.env[key] = value;
  if (!process.env.DATABASE_URL) {
    const { DB_HOST: host, DB_PORT: port, DB_NAME: name, DB_USER: user, DB_PASSWORD: password } = values;
    if (![host, port, name, user].every(Boolean)) throw Error('Explicit database host/port/name/user required');
    const url = new URL('postgresql://localhost');
    url.hostname = host; url.port = port; url.pathname = `/${name}`;
    url.username = user; url.password = password || '';
    process.env.DATABASE_URL = url.toString();
  }
}
if (process.env.TEST_NONCE || process.env.NODE_ENV === 'test') resolveTestTarget(process.env);
await import('./lib/require-operation-target.mjs');
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const write = args.includes('--write');
const tenantCode = option('--tenant');
if (write && !tenantCode) throw Error('--write requires an explicit --tenant=CODE');
try {
  const tenants = (await db.query('SELECT id,code FROM tenants WHERE ($1::text IS NULL OR code=$1) ORDER BY id', [tenantCode || null])).rows;
  if (!tenants.length) throw Error('No matching tenant');
  const report = { mode: write ? 'apply' : 'preview', tenants: [], models: { chat: CHAT_MODEL, embed: EMBED_MODEL } };
  for (const tenant of tenants) {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(70102,$1)', [tenant.id]);
      const before = (await client.query('SELECT purpose,provider,model,priority,enabled FROM ai_provider_configs WHERE tenant_id=$1 ORDER BY purpose,priority,id', [tenant.id])).rows;
      const expected = [{ purpose: 'chat', model: CHAT_MODEL }, { purpose: 'embed', model: EMBED_MODEL }];
      const active = before.filter(row => row.enabled);
      const changed = active.length !== 2 || expected.some(row => !active.some(old => old.purpose === row.purpose && old.model === row.model && old.provider === 'openrouter' && old.priority === 0));
      if (write && changed) {
        await client.query('UPDATE ai_provider_configs SET enabled=false WHERE tenant_id=$1', [tenant.id]);
        for (const row of expected) await client.query(
          `INSERT INTO ai_provider_configs(tenant_id,purpose,provider,model,api_key_env,priority,enabled)
           VALUES($1,$2,'openrouter',$3,'OPENROUTER_API_KEY',0,true)
           ON CONFLICT(tenant_id,purpose,provider,model) DO UPDATE SET enabled=true,priority=0,api_key_env='OPENROUTER_API_KEY'`,
          [tenant.id, row.purpose, row.model]);
        if (!active.some(row => row.purpose === 'embed' && row.provider === 'openrouter' && row.model === EMBED_MODEL)) await client.query(
          `INSERT INTO ai_index_state(tenant_id,embed_model,stale,updated_at) VALUES($1,$2,true,now())
           ON CONFLICT(tenant_id,embed_model) DO UPDATE SET stale=true,updated_at=now()`, [tenant.id, EMBED_MODEL]);
        await client.query(
          `INSERT INTO audit_log(tenant_id,user_name,action,resource_type,resource_id,actor_role,note,before,after)
           VALUES($1,'Operator request','CONFIG','ai_config',$1,'system',$2,$3::jsonb,$4::jsonb)`,
          [tenant.id, 'User-requested Nemotron-only configuration', JSON.stringify(before), JSON.stringify(expected)]);
      }
      await client.query('COMMIT');
      report.tenants.push({ ...tenant, changed, applied: write && changed, before });
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  }
  if (option('--output')) writeFileSync(option('--output'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
} finally { await db.end(); }
