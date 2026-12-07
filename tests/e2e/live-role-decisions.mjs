import { seedTestAccounts } from '../tools/fixture-data.mjs';
// Real free-provider output reviewed through UI. Synthetic cluster and in-app
// notifications only; no SMTP/Zalo credentials are passed to the server.
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import dotenv from 'dotenv';
import { chromium } from 'playwright';
import { scratch } from './support/scratch.mjs';
import { seedResumeProject } from './fixtures/phase4-project.mjs';
const output = process.argv.find(a => a.startsWith('--output='))?.slice(9) || 'artifacts/role-states/live-decisions';
mkdirSync(output, { recursive: true });
const receipt = { at: new Date().toISOString(), dataset: 'SYNTHETIC_SCRATCH', mode: 'real-free-provider', results: [], calls: [] };
let s, browser, context, page;
async function check(id, fn) {
  try { receipt.results.push({ id, status: 'PASS', ...await fn() }); }
  catch (e) { receipt.results.push({ id, status: e.providerBlocked ? 'BLOCKED' : 'FAIL', reason: e.message }); await page?.screenshot({ path: `${output}/${id}.png`, fullPage: true }).catch(() => {}); }
  console.log(JSON.stringify(receipt.results.at(-1)));
}
try {
  let key = process.env.OPENROUTER_API_KEY;
  for (const p of ['deploy/single-machine/pmo.env', 'backend/.env', '.env']) if (!key && existsSync(p)) key = dotenv.parse(readFileSync(p)).OPENROUTER_API_KEY;
  assert(key, 'Configured provider key required');
  s = await scratch({ port: 3517 });
  await seedTestAccounts(s.db);
  const fixture = await seedResumeProject(s.db), pid = fixture.project;
  await s.db.query('DELETE FROM ai_provider_configs WHERE tenant_id=1');
  for (const [model, priority] of [['nvidia/nemotron-3.5-lightning:free', 0]]) {
    await s.db.query("INSERT INTO ai_provider_configs(tenant_id,purpose,provider,model,api_key_env,priority) VALUES(1,'chat','openrouter',$1,'OPENROUTER_API_KEY',$2)", [model, priority]);
  }
  const users = (await s.db.query("SELECT id,email,role,is_ceo FROM users WHERE tenant_id=1 AND (role IN ('admin','pm') OR is_ceo) ORDER BY id")).rows;
  for (const user of users) await s.db.query('INSERT INTO project_members(project_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [pid, user.id]);
  for (const code of ['SYNTHETIC-LIVE-APPROVE', 'SYNTHETIC-LIVE-DISMISS']) {
    await s.db.query("INSERT INTO material_submittals(project_id,submittal_code,status,sla_days,sla_deadline,supervisor_approval_days) VALUES($1,$2,'SUBMITTED',7,CURRENT_DATE-2,3)", [pid, code]);
  }
  await s.start({ AI_MOCK: '0', AI_FREE_ONLY: '1', OPENROUTER_API_KEY: key, AI_JOB_WORKER_DISABLED: '1' });
  const sessions = new Map();
  for (const user of users) {
    const r = await fetch(`${s.base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: user.email, password: 'admin123' }) });
    const session = await r.json(); assert(session.token); sessions.set(user.is_ceo ? 'ceo' : user.role, session);
  }
  const request = async (role, path, status = 200) => {
    const r = await fetch(`${s.base}/api${path}`, { method: 'POST', headers: { Authorization: `Bearer ${sessions.get(role).token}`, 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(100000) });
    const data = await r.json(); assert.equal(r.status, status, JSON.stringify(data)); return data;
  };
  let drafts = [];
  await check('live-two-sla-drafts-remain-pending', async () => {
    await request('admin', '/jobs/ai-sla-watch');
    drafts = (await s.db.query("SELECT * FROM ai_drafts WHERE project_id=$1 AND kind='sla_nudge' ORDER BY id", [pid])).rows;
    if (drafts.length !== 2) throw Object.assign(Error(`Expected 2 real drafts, got ${drafts.length}`), { providerBlocked: true });
    for (const draft of drafts) { assert.equal(draft.status, 'pending'); assert(!draft.body.includes('[MOCK')); assert(draft.body.includes('SYNTHETIC-LIVE-')); assert(/2|hai/.test(draft.body)); }
    assert.equal((await s.db.query('SELECT count(*)::int n FROM notifications WHERE project_id=$1', [pid])).rows[0].n, 0);
    return { drafts: drafts.map(d => ({ id: d.id, title: d.title, body: d.body, model: d.payload.model })) };
  });
  if (drafts.length === 2) {
    browser = await chromium.launch();
    const visit = async role => {
      await context?.close(); context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await context.addInitScript(session => { localStorage.setItem('pmo_token', session.token); localStorage.setItem('pmo_user', JSON.stringify(session.user)); localStorage.setItem('pmo_lang', 'en'); }, sessions.get(role));
      page = await context.newPage(); page.setDefaultTimeout(8000);
      await page.goto(`${s.base}/hq/assistant?project=${pid}&tab=drafts`, { waitUntil: 'domcontentloaded' });
      await page.mouse.move(1000, 80);
      await page.waitForFunction(() => document.querySelector('.shell-sidebar')?.dataset.expanded === 'false');
      await page.getByTestId('assistant-panel-drafts').waitFor();
    };
    const count = async () => (await s.db.query('SELECT count(*)::int n FROM notifications WHERE project_id=$1', [pid])).rows[0].n;
    await check('pm-cannot-approve-real-generated-draft', async () => {
      await visit('pm'); await page.getByText(drafts[0].title, { exact: true }).waitFor();
      assert.equal(await page.getByTestId('assistant-draft-approve').count(), 0);
      await request('pm', `/ai/drafts/${drafts[0].id}/approve`, 403); assert.equal(await count(), 0);
    });
    await check('admin-real-draft-cancel-reason-approve-once', async () => {
      await visit('admin'); const row = page.locator('.section').filter({ hasText: drafts[0].title }).last();
      await row.getByTestId('assistant-draft-approve').click(); assert(await page.getByTestId('confirm-accept').isDisabled());
      await page.keyboard.press('Escape'); assert.equal(await count(), 0);
      await row.getByTestId('assistant-draft-approve').click(); await page.getByTestId('approval-reason').fill('Synthetic reviewed provider output');
      const approved = page.waitForResponse(r => r.url().endsWith(`/drafts/${drafts[0].id}/approve`));
      await page.getByTestId('confirm-accept').click(); assert.equal((await approved).status(), 200);
      assert.equal(await count(), 1); await request('admin', `/ai/drafts/${drafts[0].id}/approve`, 409); assert.equal(await count(), 1);
      const notification = (await s.db.query('SELECT title,body FROM notifications WHERE project_id=$1', [pid])).rows[0];
      assert(notification.body.includes('SYNTHETIC-LIVE-')); return { notifications_in_app: 1, external_channels: [] };
    });
    await check('ceo-real-draft-dismiss-no-notification', async () => {
      await visit('ceo'); const row = page.locator('.section').filter({ hasText: drafts[1].title }).last();
      await row.getByTestId('assistant-draft-dismiss').click();
      const dismissed = page.waitForResponse(r => r.url().endsWith(`/drafts/${drafts[1].id}/dismiss`));
      await page.getByTestId('confirm-accept').click(); assert.equal((await dismissed).status(), 200); assert.equal(await count(), 1);
      const states = (await s.db.query('SELECT status FROM ai_drafts WHERE id=ANY($1::int[]) ORDER BY id', [drafts.map(d => d.id)])).rows.map(d => d.status);
      assert.deepEqual(states, ['approved', 'dismissed']);
      assert((await s.db.query('SELECT status FROM material_submittals WHERE project_id=$1', [pid])).rows.every(r => r.status === 'SUBMITTED'));
      await page.screenshot({ path: `${output}/ceo-reviewed-real-drafts.png`, fullPage: true });
    });
  }
  receipt.calls = (await s.db.query('SELECT purpose,provider,model,status,error,generation_id,actual_cost_usd,request_id,latency_ms FROM ai_calls ORDER BY id')).rows;
} catch (e) { receipt.results.push({ id: 'setup', status: 'FAIL', reason: e.message }); }
finally {
  await browser?.close(); await s?.close();
  receipt.status = receipt.results.some(r => r.status === 'FAIL') ? 'FAIL' : receipt.results.some(r => r.status === 'BLOCKED') ? 'BLOCKED' : 'PASS';
  writeFileSync(`${output}/results.json`, JSON.stringify(receipt, null, 2));
  if (receipt.status !== 'PASS') process.exitCode = 1;
}
