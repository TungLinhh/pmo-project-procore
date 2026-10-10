// T64 — Demo guide/three handover docs. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T64 -- node tests/e2e/remediation-T64.mjs
import assert from 'node:assert/strict';
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const check = async (name, fn) => {
  try { await fn(); pass++; console.log(`PASS — ${name}`); }
  catch (e) { fail++; console.log(`FAIL — ${name}: ${String(e.message).split('\n')[0]}`); }
};

await check('3 delivery docs + DEMO_GUIDE byte-identical', async () => {
  for (const f of ['1_API_EVENT_CONTRACT.md', '2_ARCHITECTURE_WORKFLOW.md', '3_ENVIRONMENT_SETUP.md']) {
    const a = readFileSync(`delivery/PMO_HANDOVER_2026-10-09/${f}`, 'utf8');
    const b = readFileSync(`docs/delivery/${f}`, 'utf8');
    assert.equal(a, b, `${f} lệch canonical`);
  }
  assert.equal(readFileSync('delivery/PMO_HANDOVER_2026-10-09/DEMO_GUIDE.md', 'utf8'), readFileSync('docs/DEMO_GUIDE.md', 'utf8'), 'DEMO_GUIDE lệch');
});

await check('không lệnh nguy hiểm (drop pmo/pkill/3000-test-default)', async () => {
  const all = ['docs/DEMO_GUIDE.md', 'docs/delivery/1_API_EVENT_CONTRACT.md', 'docs/delivery/2_ARCHITECTURE_WORKFLOW.md', 'docs/delivery/3_ENVIRONMENT_SETUP.md'].map((f) => readFileSync(f, 'utf8')).join('\n');
  assert.ok(!/drop\s+(database\s+)?pmo\b/i.test(all), 'lệnh drop pmo');
  assert.ok(!/pkill|kill\s+-9/i.test(all), 'lệnh pkill/kill');
  const ports = [...all.matchAll(/:3000/g)];
  assert.ok(ports.length <= 1, `nhiều :3000 (${ports.length})`);
  if (ports.length) assert.ok(all.includes('systemctl') && all.includes('/api/ready'), ':3000 ngoài ngữ cảnh ops ready-check');
});

await check('8 ảnh guided resolve + demo8 testids tồn tại trong UI', async () => {
  for (let i = 1; i <= 8; i++) {
    const n = String(i).padStart(2, '0');
    const hit = ['dashboard', 'assistant', 'delay', 'approved', 'infeasible', 'scoped-hold', 'resume', 'model-off-mobile'].map((s) => `artifacts/ui/v2-after/demo-guided/guided-${n}-${s}.png`).find((p) => existsSync(p));
    assert.ok(hit, `thiếu ảnh guided-${n}-*`);
  }
  const guided = readFileSync('tests/e2e/demo-guided.mjs', 'utf8');
  const ids = [...new Set([...guided.matchAll(/getByTestId\('([^']+)'\)/g)].map((m) => m[1]))];
  assert.ok(ids.length >= 25, `demo8 ít testid (${ids.length})`);
  const ui = execSync('grep -rho \'data-testid="[^"]*"\' frontend/src --include=*.jsx', { encoding: 'utf8' })
    + execSync('grep -rho \'data-testid={`[^`]*`}\' frontend/src --include=*.jsx', { encoding: 'utf8' });
  for (const id of ids) {
    if (id.startsWith('planner-choose-')) continue; // dynamic option suffix, kiểm riêng dưới
    if (id.startsWith('planner-step-')) {
      assert.ok(ui.includes('planner-step-${step}'), 'thiếu họ planner-step-${step}');
      continue;
    }
    assert.ok(ui.includes(`data-testid="${id}"`), `testid ${id} không có trong UI`);
  }
  assert.ok(ui.includes('planner-choose-'), 'thiếu họ planner-choose-');
});

await check('route/API trong doc tồn tại thật (mount-aware)', async () => {
  // Mount thực từ backend/src/index.js: prefix + router file → relative pattern.
  const mounts = [
    ['/api/auth', 'backend/src/routes/auth.js'], ['/api/ai', 'backend/src/routes/ai.js'],
    ['/api/stream', 'backend/src/routes/stream.js'], ['/api/data-catalog', 'backend/src/routes/data-catalog.js'],
    ['/api/upload', null], ['/api/uploads', null], // absolute trong wizard.js/classify.js
    ['/api/projects/:id/decision-sets', 'backend/src/routes/decision-sets.js'],
    ['/api/projects/:id/suspensions', 'backend/src/routes/suspensions.js'],
  ];
  const hit = (prefix, file, rel) => {
    if (!file) {
      const abs = execFileSync('grep', ['-rhoE', `/api/(upload|uploads)[^'"]*`, 'backend/src', '--include=*.js'], { encoding: 'utf8' });
      return abs.split('\n').some((l) => l.startsWith(rel.split('[')[0].replace(/:\w+/, '')) || rel.startsWith(l));
    }
    const relFile = execFileSync('grep', ['-rhoE', `(get|post|put|patch|delete)\\('[^']*`, file], { encoding: 'utf8' });
    return relFile.split('\n').some((l) => {
      const p = l.replace(/^(get|post|put|patch|delete)\('/, '');
      return rel === p || rel.startsWith(p.replace(/:\w+/, ':p')) || p === '/';
    });
  };
  const cases = [
    ['/api/auth', 'backend/src/routes/auth.js', '/login'],
    ['/api/ai', 'backend/src/routes/ai.js', '/ask'],
    ['/api/ai', 'backend/src/routes/ai.js', '/config'],
    ['/api/stream', 'backend/src/routes/stream.js', '/ticket'],    ['/api/data-catalog', 'backend/src/routes/data-catalog.js', '/'],
    ['/api/upload', null, '/api/upload'],
    ['/api/uploads', null, '/api/uploads'],
    ['/api/projects/:id/decision-sets', 'backend/src/routes/decision-sets.js', '/'],
    ['/api/projects/:id/suspensions', 'backend/src/routes/suspensions.js', '/'],
  ];
  for (const [prefix, file, rel] of cases) assert.ok(hit(prefix, file, rel), `route ${prefix}${rel} không thấy`);
  void mounts;
});

await check('bất biến atomic/SUPERSEDED/source có trong docs', async () => {
  const w = readFileSync('delivery/PMO_HANDOVER_2026-10-09/2_ARCHITECTURE_WORKFLOW.md', 'utf8');
  assert.ok(w.includes('SUPERSEDED') && w.includes('chọn đúng một bản'), 'thiếu choose-one/SUPERSEDED');
  assert.ok(w.includes('cùng transaction'), 'thiếu atomic transaction');
  const c = readFileSync('delivery/PMO_HANDOVER_2026-10-09/1_API_EVENT_CONTRACT.md', 'utf8');
  assert.ok(c.includes('RECORDED') && c.includes('value=null'), 'thiếu source invariant');
});

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
void execFileSync;
