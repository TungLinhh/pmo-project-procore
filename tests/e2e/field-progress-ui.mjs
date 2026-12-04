import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { scratch } from './support/scratch.mjs';

const s = await scratch({ prefix: 'field_progress_ui', port: 3533, fixture: true });
let browser;
try {
  await s.start({ AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  const login = await (await fetch(`${s.base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
  })).json();
  assert(login.token);
  const projectId = (await s.db.query("SELECT id FROM projects WHERE code='TEST-PROJECT'")).rows[0].id;
  const items = (await s.db.query(`SELECT c.*, z.code AS zone_code FROM construction_schedule_items c
    JOIN zones z ON z.id=c.zone_id WHERE c.project_id=$1 ORDER BY c.id`, [projectId])).rows;
  const first = items[0], other = items.find(item => item.zone_id !== first.zone_id);
  assert(first && other, 'the fixture contains two zones');
  browser = await chromium.launch();
  const context = await browser.newContext();
  await context.addInitScript(session => {
    localStorage.setItem('pmo_token', session.token);
    localStorage.setItem('pmo_user', JSON.stringify(session.user));
    window.EventSource = class { addEventListener() {} removeEventListener() {} close() {} };
  }, login);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/stream/ticket', route => route.fulfill({ json: { ticket: 'scratch-only' } }));
  const open = async () => {
    await page.goto(`${s.base}/field/daily-progress?project=${projectId}`);
    await page.getByTestId('field-progress-zone').selectOption(first.zone_code);
    await page.getByTestId('field-progress-item').selectOption(String(first.id));
  };
  await open();
  await page.getByTestId('field-progress-zone').selectOption(other.zone_code);
  assert(await page.getByTestId('field-progress-save').isDisabled(), 'changing zone clears the previous item');
  assert.equal(await page.getByTestId('field-progress-item').inputValue(), '');
  await page.getByTestId('field-progress-zone').selectOption(first.zone_code);
  await page.getByTestId('field-progress-item').selectOption(String(first.id));
  await page.getByTestId('field-progress-value').fill('150');
  await page.getByTestId('field-progress-save').click();
  assert.equal(await page.getByTestId('field-progress-value').inputValue(), '150', 'out-of-range input is retained for correction');
  assert(page.url().includes('/field/daily-progress'), 'invalid input does not navigate away');
  await page.getByTestId('field-progress-value').fill('1');
  await page.getByTestId('field-progress-note').fill('One percent online audit note');
  const saved = page.waitForResponse(response => response.request().method() === 'PATCH'
    && new URL(response.url()).pathname.endsWith(`/construction-schedule/${first.id}`));
  await page.getByTestId('field-progress-save').click();
  assert.equal((await saved).status(), 200);
  await page.waitForURL('**/field/home');
  assert.equal(Number((await s.db.query('SELECT progress_pct FROM construction_schedule_items WHERE id=$1', [first.id])).rows[0].progress_pct),
    0.01, '1 percent is stored as 0.01 instead of 100 percent');
  assert((await s.db.query("SELECT 1 FROM audit_log WHERE resource_type='schedule_item' AND resource_id=$1 AND note=$2",
    [first.id, 'One percent online audit note'])).rowCount > 0, 'online note reaches the audit log');

  await open();
  await page.getByTestId('field-progress-value').fill('40');
  await page.getByTestId('field-progress-note').fill('Forty percent offline audit note');
  await context.setOffline(true);
  await page.evaluate(() => {
    window.auditStorageSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('pmo_outbox_v1:')) throw new DOMException('Storage quota exceeded', 'QuotaExceededError');
      return window.auditStorageSetItem.call(this, key, value);
    };
  });
  await page.getByTestId('field-progress-save').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="field-progress-save"]')?.disabled === false);
  assert(page.url().includes('/field/daily-progress'), 'failed local storage keeps the field form open');
  assert.equal(await page.getByTestId('field-progress-value').inputValue(), '40');
  assert.equal(await page.getByTestId('field-progress-note').inputValue(), 'Forty percent offline audit note');
  assert.equal(await page.evaluate(() => {
    const user = JSON.parse(localStorage.getItem('pmo_user'));
    return Object.keys(localStorage).filter(key => key.startsWith(`pmo_outbox_v1:${user.tenant_id}:${user.id}:`)).length;
  }), 0,
    'quota error is not presented as a saved entry');
  await page.evaluate(() => { Storage.prototype.setItem = window.auditStorageSetItem; });
  await page.getByTestId('field-progress-save').click();
  await page.waitForURL('**/field/home');
  const queued = await page.evaluate(() => {
    const user = JSON.parse(localStorage.getItem('pmo_user'));
    return Object.keys(localStorage).filter(key => key.startsWith(`pmo_outbox_v1:${user.tenant_id}:${user.id}:`))
      .map(key => JSON.parse(localStorage.getItem(key)));
  });
  assert.equal(queued.length, 1, 'offline save is stored locally');
  assert.equal(queued[0].resource_json.progress_pct, 0.4, 'offline payload uses the same fraction as online');
  assert.equal(queued[0].resource_json.note, 'Forty percent offline audit note');
  await context.setOffline(false);
  await page.waitForFunction(() => {
    const user = JSON.parse(localStorage.getItem('pmo_user'));
    return Object.keys(localStorage).filter(key => key.startsWith(`pmo_outbox_v1:${user.tenant_id}:${user.id}:`)).length === 0;
  });
  const queue = (await s.db.query('SELECT * FROM offline_sync_queue WHERE client_id=$1', [queued[0].client_id])).rows[0];
  assert.equal(queue?.status, 'PENDING', 'reconnect accepts the queued payload');
  assert.equal(queue.resource_json.progress_pct, 0.4);
  const response = await fetch(`${s.base}/api/sync/resolve`, {
    method: 'POST', headers: { Authorization: `Bearer ${login.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ queue_id: queue.id, winner: 'CLIENT' }),
  });
  assert.equal(response.status, 200, await response.text());
  assert.equal(Number((await s.db.query('SELECT progress_pct FROM construction_schedule_items WHERE id=$1', [first.id])).rows[0].progress_pct),
    0.4, 'offline value reaches the schedule after conflict resolution');
  assert((await s.db.query("SELECT 1 FROM audit_log WHERE action='SYNC_APPLY' AND resource_type='construction_schedule_item' AND resource_id=$1 AND note=$2",
    [first.id, 'Forty percent offline audit note'])).rowCount > 0, 'offline note reaches the audit log after resolution');
  assert.deepEqual(errors, [], 'no browser runtime errors');
  console.log('PASS: field zone selection, 1% online, note audit, offline 40%, reconnect and apply');
} finally {
  await browser?.close();
  await s.close();
}
