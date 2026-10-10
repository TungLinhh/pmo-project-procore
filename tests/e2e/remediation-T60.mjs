// T60 — All API/button/link contracts. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T60 -- node tests/e2e/remediation-T60.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

let pass = 0, fail = 0;
const check = async (name, fn) => {
  try { await fn(); pass++; console.log(`PASS — ${name}`); }
  catch (e) { fail++; console.log(`FAIL — ${name}: ${String(e.message).split('\n')[0]}`); }
};

await check('static registry: 145 wrappers, 88 dynamic, 0 unparsed', async () => {
  const out = execFileSync(process.execPath, ['scripts/check-api-contracts.mjs', '--json'], { encoding: 'utf8', timeout: 120000 });
  const j = JSON.parse(out);
  assert.equal(j.unparsed.length, 0, `còn unparsed: ${JSON.stringify(j.unparsed).slice(0, 200)}`);
  assert.ok(j.total >= 140, `registry thiếu wrapper (got ${j.total})`);
  assert.ok(j.dynamic >= 80, `dynamic wrappers chưa resolve hết (got ${j.dynamic})`);
});

await check('live registry 4 vai × 2 tenants: ALL PASS, cleanup 0', async () => {
  const out = execFileSync(process.execPath, ['tests/e2e/remediation-route-actions.mjs'], { encoding: 'utf8', timeout: 600000 });
  assert.ok(!/^FAIL /m.test(out), `có FAIL: ${out.split('\n').filter((l) => l.startsWith('FAIL')).slice(0, 3).join(' | ').slice(0, 300)}`);
  assert.match(out, /ALL PASS/, 'thiếu ALL PASS');
  assert.match(out, /cleanup hết fixture tag \(còn 0\)/, 'cleanup chưa 0');
  // Mọi required action đều thực thi (không unexecuted): đếm PASS theo action id.
  const ids = new Set([...out.matchAll(/^PASS — ([a-z0-9.\-]+) /gm)].map((m) => m[1]));
  for (const required of ['issues.create', 'daily.create', 'decision-set.create', 'suspension.create', 'unknown.get', 'unknown.post', 'wizard.configure-missing', 'ai.ask']) {
    assert.ok(ids.has(required), `required action chưa thực thi: ${required}`);
  }
});

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
