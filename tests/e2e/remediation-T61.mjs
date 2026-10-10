// T61 — Full-page/text/scroll gate. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T61 -- node tests/e2e/remediation-T61.mjs
// Gate: static text đủ key + audit browser xanh + ledger đủ route×variant +
// reviewer đã mở TỪNG ảnh (review-notes.json, 100% mới qua).
import assert from 'node:assert/strict';
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

let pass = 0, fail = 0;
const check = async (name, fn) => {
  try { await fn(); pass++; console.log(`PASS — ${name}`); }
  catch (e) { fail++; console.log(`FAIL — ${name}: ${String(e.message).split('\n')[0]}`); }
};

await check('static text: 1781 keys vi+en đủ', async () => {
  const out = execFileSync(process.execPath, ['scripts/check-ui-text.mjs'], { encoding: 'utf8', timeout: 120000 });
  assert.match(out, /^OK keys=\d+/, `scanner chưa OK: ${out.slice(0, 200)}`);
});

await check('browser audit xanh (route×8 + error/loading/entity/empty)', async () => {
  const out = execFileSync(process.execPath, ['tests/e2e/remediation-ui-audit.mjs'], { encoding: 'utf8', timeout: 3000000 });
  assert.ok(!/^FAIL /m.test(out), `có FAIL: ${out.split('\n').filter((l) => l.startsWith('FAIL')).slice(0, 3).join(' | ').slice(0, 400)}`);
  assert.match(out, /checks passed/, 'thiếu tổng kết audit');
});

await check('ledger đủ coverage + review 100% từng ảnh', async () => {
  const ledger = JSON.parse(readFileSync('artifacts/ui-audit/ledger.json', 'utf8'));
  assert.ok(ledger.length >= 20, `ledger thiếu ảnh (got ${ledger.length})`);
  const notesPath = 'artifacts/ui-audit/review-notes.json';
  assert.ok(existsSync(notesPath), 'thiếu review-notes.json (reviewer chưa mở ảnh)');
  const notes = JSON.parse(readFileSync(notesPath, 'utf8'));
  const missing = ledger.filter((e) => !(typeof notes[e.file] === 'string' && notes[e.file].trim().length > 10));
  assert.deepEqual(missing.map((e) => e.file), [], `ảnh chưa review/note: ${missing.map((e) => e.file).slice(0, 5).join(', ')}`);
  // Mọi file trong ledger phải tồn tại thật (không ledger ma).
  const ghosts = ledger.filter((e) => !existsSync(`artifacts/ui-audit/${e.file}`));
  assert.deepEqual(ghosts.map((e) => e.file), [], `ledger ma: ${ghosts.map((e) => e.file).join(', ')}`);
  void execSync;
  void readdirSync;
});

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
