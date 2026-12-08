// Outbox bền vững + helper id/ngày dùng chung ở frontend.
//
// Thuần Node, không DB, không server: đây là các module logic chạy được ngoài
// trình duyệt. Mục đích là khoá đúng các lỗi từng làm mất dữ liệu hiện trường:
//   - một entry JSON hỏng xoá cả hàng đợi,
//   - lỗi tạm thời (503/429/408/…) bị đánh DEAD vĩnh viễn,
//   - `daily.today` so ngày bằng cách cắt chuỗi ISO (sai ở múi giờ +07),
//   - `crypto.randomUUID` vắng mặt trên HTTP LAN làm thao tác chính chết.
//
// Chạy: node tests/e2e/outbox-retry.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let failures = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`PASS — ${name}`);
  } catch (error) {
    failures++;
    console.log(`FAIL — ${name}: ${String(error.message).split('\n')[0]}`);
  }
};

// ── Stub môi trường trình duyệt tối thiểu ────────────────────────────────────
const storage = new Map();
globalThis.localStorage = {
  get length() { return storage.size; },
  key: (index) => [...storage.keys()][index] ?? null,
  getItem: (key) => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => { storage.set(key, String(value)); },
  removeItem: (key) => { storage.delete(key); },
};
globalThis.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent() {} };
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: false } });

// ── 1. newId: luôn có id, kể cả khi không có secure context ─────────────────
const { newId } = await import('../../frontend/src/utils/id.js');
const realCrypto = globalThis.crypto;
const withCrypto = (value, fn) => {
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value });
  try { return fn(); } finally { Object.defineProperty(globalThis, 'crypto', { configurable: true, value: realCrypto }); }
};

await check('newId dùng randomUUID khi có', () => {
  assert.equal(withCrypto({ randomUUID: () => 'uuid-fixed' }, () => newId()), 'uuid-fixed');
});

await check('HTTP LAN (không randomUUID): fallback getRandomValues → UUID v4, khác nhau', () => {
  let counter = 0;
  const cryptoImpl = { getRandomValues: (bytes) => { for (let i = 0; i < bytes.length; i++) bytes[i] = (i + counter) & 0xff; counter++; return bytes; } };
  const [a, b] = withCrypto(cryptoImpl, () => [newId(), newId()]);
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(a, b);
});

await check('không có WebCrypto: fallback cuối cùng vẫn duy nhất', () => {
  const [a, b] = withCrypto({}, () => [newId(), newId()]);
  assert.match(a, /^tmp-/);
  assert.notEqual(a, b);
});

// ── 2. Ngày lịch ở múi giờ người xem, không phải UTC ──────────────────────────
const originalTz = process.env.TZ;
process.env.TZ = 'Asia/Ho_Chi_Minh';
const { localDay, todayLocal } = await import('../../frontend/src/utils/datetime.js');

await check('localDay: báo cáo ngày 08 ở +07 không bị đọc thành 07', () => {
  // Nửa đêm 2026-12-08 tại +07 = 2026-12-07T17:00Z.
  assert.equal(localDay('2026-12-07T17:00:00.000Z'), '2026-12-08');
  // Chuỗi chỉ có ngày vẫn là ngày lịch, không bị đổi.
  assert.equal(localDay('2026-12-08'), '2026-12-08');
  assert.equal(localDay(null), '');
});
process.env.TZ = originalTz;

// ── 3. `daily.today` thật sự tìm thấy báo cáo của hôm nay ────────────────────
// Nạp api/index.js thật qua data URL; chỉ thay import tương đối (data URL không
// có base) bằng URL file tuyệt đối và stub i18n.
const datetimeUrl = new URL('../../frontend/src/utils/datetime.js', import.meta.url).href;
const apiSource = readFileSync(new URL('../../frontend/src/api/index.js', import.meta.url), 'utf8')
  .replace("import { localDay, todayLocal } from '../utils/datetime.js';", `import { localDay, todayLocal } from '${datetimeUrl}';`)
  .replace("import { t } from '../i18n/index.js';", 'const t = (key) => key;');
const api = await import(`data:text/javascript;base64,${Buffer.from(apiSource).toString('base64')}#daily-today`);

await check('daily.today khớp ngày lịch của report_date ở +07', async () => {
  process.env.TZ = 'Asia/Ho_Chi_Minh';
  try {
    const today = todayLocal();
    const [year, month, day] = today.split('-').map(Number);
    const iso = new Date(year, month - 1, day).toISOString(); // nửa đêm local → ISO UTC
    assert.notEqual(iso.slice(0, 10), today, 'tiền đề: ở +07 chuỗi ISO lùi một ngày');
    globalThis.fetch = async () => Response.json([{ id: 7, report_date: iso }, { id: 8, report_date: '2000-01-01' }]);
    const found = await api.daily.today(1);
    assert.equal(found?.id, 7);
  } finally {
    process.env.TZ = originalTz;
  }
});

// ── 4. Outbox: một entry hỏng, retry có giới hạn, sống lại được ─────────────
globalThis.testSeq = 0;
const outboxSource = readFileSync(new URL('../../frontend/src/field/outbox.js', import.meta.url), 'utf8')
  .replace("import { authorizedFetch, getUser } from '../api/index.js';",
    'const authorizedFetch = (...args) => globalThis.testAuthorizedFetch(...args); const getUser = (...args) => globalThis.testGetUser(...args);')
  .replace("import { t } from '../i18n/index.js';", 'const t = (key) => key;')
  .replace("import { newId } from '../utils/id.js';", 'const newId = () => `test-id-${++globalThis.testSeq}`;');
const outbox = await import(`data:text/javascript;base64,${Buffer.from(outboxSource).toString('base64')}#outbox`);

globalThis.testGetUser = () => ({ id: 1, tenant_id: 1 });
const QUEUE = 'pmo_outbox_v1:1:1:';
const clearQueue = () => { for (const key of [...storage.keys()]) if (key.startsWith('pmo_outbox_v1:')) storage.delete(key); };
let nextResponse = () => ({ status: 200, body: { ok: true } });
globalThis.testAuthorizedFetch = async () => {
  const { status, body } = nextResponse();
  if (status >= 400) {
    const error = new Error(body?.error || `HTTP ${status}`);
    error.status = status;
    error.response = body;
    throw error;
  }
  return { json: async () => body };
};
const enqueue = (notes = 'offline work') => outbox.enqueue({ resource_type: 'daily_report', resource_json: { notes } });

await check('JSON hỏng chỉ mất đúng entry hỏng, giữ entry tốt và log lý do', () => {
  clearQueue();
  const entry = (id, ts) => JSON.stringify({ client_id: id, client_timestamp: ts, status: 'queued', resource_type: 'daily_report', resource_json: {} });
  storage.set(`${QUEUE}good-1`, entry('good-1', '2026-12-04T00:00:00.001Z'));
  storage.set(`${QUEUE}broken`, '{"client_id":');
  storage.set(`${QUEUE}good-2`, entry('good-2', '2026-12-04T00:00:00.002Z'));
  const errors = [];
  const originalError = console.error;
  console.error = (...args) => errors.push(args.join(' '));
  let loaded;
  try { loaded = outbox.loadOutbox(); } finally { console.error = originalError; }
  assert.deepEqual(loaded.map((item) => item.client_id), ['good-1', 'good-2']);
  assert.equal(storage.has(`${QUEUE}broken`), false, 'entry hỏng bị loại');
  assert.equal(storage.has(`${QUEUE}good-1`) && storage.has(`${QUEUE}good-2`), true, 'entry tốt còn nguyên');
  assert.ok(errors.some((line) => line.includes('broken')), `có log lý do: ${errors.join(' | ')}`);
  clearQueue();
});

await check('lỗi tạm thời 503 → queued + backoff, không DEAD', async () => {
  clearQueue();
  enqueue();
  nextResponse = () => ({ status: 503, body: { error: 'busy' } });
  const [result] = await outbox.flush({ force: true });
  assert.equal(result.retry, true);
  assert.equal(result.status, 'queued');
  const [stored] = outbox.loadOutbox();
  assert.equal(stored.status, 'queued');
  assert.equal(stored.attempts, 1);
  assert.ok(stored.next_attempt_at, 'có mốc backoff');
  assert.equal(stored.dead_kind, null);
  clearQueue();
});

await check('thử lại thành công thì xoá entry', async () => {
  clearQueue();
  enqueue();
  nextResponse = () => ({ status: 429, body: { error: 'slow down' } });
  await outbox.flush({ force: true });
  assert.equal(outbox.loadOutbox().length, 1);
  nextResponse = () => ({ status: 200, body: { ok: true } });
  const [result] = await outbox.flush({ force: true });
  assert.equal(result.ok, true);
  assert.equal(outbox.loadOutbox().length, 0);
});

await check('DEAD chỉ sau ngưỡng, và retryDead() đưa lại hàng đợi', async () => {
  clearQueue();
  enqueue();
  nextResponse = () => ({ status: 503, body: { error: 'busy' } });
  for (let attempt = 1; attempt <= 5; attempt++) {
    const [result] = await outbox.flush({ force: true });
    assert.equal(result.retry, attempt < 5, `lần ${attempt}`);
  }
  const [dead] = outbox.loadOutbox();
  assert.equal(dead.status, 'dead');
  assert.equal(dead.attempts, 5);
  assert.equal(dead.dead_kind, 'attempts');
  assert.equal(outbox.retryDead(), 1);
  const [revived] = outbox.loadOutbox();
  assert.equal(revived.status, 'queued');
  assert.equal(revived.attempts, 0);
  nextResponse = () => ({ status: 200, body: { ok: true } });
  await outbox.flush({ force: true });
  assert.equal(outbox.loadOutbox().length, 0);
});

await check('lỗi validation 422 → DEAD nhưng vẫn sống lại được', async () => {
  clearQueue();
  enqueue();
  nextResponse = () => ({ status: 422, body: { error: 'invalid' } });
  const [result] = await outbox.flush({ force: true });
  assert.equal(result.retry, false);
  const [dead] = outbox.loadOutbox();
  assert.equal(dead.status, 'dead');
  assert.equal(dead.dead_kind, 'validation');
  assert.equal(outbox.retryDead(), 1);
  assert.equal(outbox.loadOutbox()[0].status, 'queued');
  clearQueue();
});

if (failures) {
  console.log(`FAILED — ${failures} phép kiểm đỏ`);
  process.exit(1);
}
console.log('PASS — outbox retry, JSON hỏng, newId fallback, ngày local');
