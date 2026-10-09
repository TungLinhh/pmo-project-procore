// T17 — ngôn ngữ của lời giải thích đã tính. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T17 -- node tests/e2e/remediation-T17.mjs
// Backend: template song ngữ trực tiếp từ explainPlanner (modelOff, không model).
// UI: assertion tĩnh (chọn template theo locale; model giữ nguồn + nhãn).
// Drawer/pixel: UNVERIFIED ở T17 (cần --ui serve build mới + chụp drawer riêng).
import assert from 'node:assert/strict';
import pg from 'pg';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { explainPlanner } from '../../backend/src/lib/schedule-planner/explain.js';

let pass = 0, fail = 0;
const check = async (name, fn) => {
  try {
    await fn();
    pass++;
    console.log(`PASS — ${name}`);
  } catch (e) {
    fail++;
    console.log(`FAIL — ${name}: ${String(e.message).split('\n')[0]}`);
  }
};
const input = () => ({
  result: {
    plan: { status: 'FEASIBLE', reason: 'ok', before: { finish_date: '2026-12-01' }, after: { finish_date: '2026-12-20' }, finish_shift: { working_days: 14 }, department_deadline_shifts: { rows: [] }, assumptions: [] },
    options: [
      { type: 'ACCEPT_DELAY', status: 'AVAILABLE' },
      { type: 'RESEQUENCE', status: 'AVAILABLE' },
      { type: 'OVERLAP', status: 'UNAVAILABLE' },
    ],
  },
  tenantId: 1, modelOff: true,
});
const VI = 'Kết quả tính từ dữ liệu cần phê duyệt. Dữ liệu còn thiếu không khả dụng.';
const EN = 'Computed plan requires human review. Missing inputs remain unavailable.';

await check('template song ngữ deterministic, không gọi model', async () => {
  const en = await explainPlanner({ ...input(), locale: 'en' });
  const vi = await explainPlanner({ ...input(), locale: 'vi' });
  assert.equal(en.answer_source, 'deterministic');
  assert.equal(en.attempts, 0, 'không được gọi model để dịch/soạn');
  assert.equal(en.provider, null);
  assert.equal(en.explanation.rationale_en, EN);
  assert.equal(en.explanation.rationale_vi, VI);
  assert.equal(vi.explanation.rationale_en, EN);
  assert.equal(vi.explanation.rationale_vi, VI);
});
await check('đổi locale: ranking/figures giữ nguyên, VI không còn EN template', async () => {
  const en = await explainPlanner({ ...input(), locale: 'en' });
  const vi = await explainPlanner({ ...input(), locale: 'vi' });
  assert.deepEqual(vi.explanation.option_ranking, en.explanation.option_ranking);
  assert.deepEqual(vi.explanation.option_ranking, ['ACCEPT_DELAY', 'RESEQUENCE']);
  assert.ok(!vi.explanation.rationale_vi.includes('Computed plan'), 'VI lẫn EN template');
  assert.ok(!en.explanation.rationale_en.includes('Kết quả tính'), 'EN lẫn VI template');
  assert.equal(en.explanation.rationale, EN, 'rationale legacy giữ theo locale nguồn');
  assert.equal(vi.explanation.rationale, VI);
});
await check('model tắt: official SQL không đổi (không ghi gì)', async () => {
  const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const before = JSON.stringify((await owner.query('SELECT id, code, end_date::text d FROM projects ORDER BY id')).rows);
  await explainPlanner({ ...input(), locale: 'vi' });
  const after = JSON.stringify((await owner.query('SELECT id, code, end_date::text d FROM projects ORDER BY id')).rows);
  await owner.end();
  assert.equal(after, before);
});

const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const planSrc = readFileSync(join(ROOT, 'frontend/src/hq/PlanChange.jsx'), 'utf8');
await check('PlanChange chọn template theo locale; model giữ nguồn', () => {
  assert.ok(/rationale_vi[\s\S]{0,120}rationale_en|rationale_en[\s\S]{0,120}rationale_vi/.test(planSrc), 'chưa chọn template theo locale');
  assert.ok(planSrc.includes('getLang()'), 'chưa đọc locale hiện tại');
  assert.ok(/answer_source === 'model'[\s\S]{0,200}inner\.rationale/.test(planSrc), 'model phải giữ text nguồn');
  assert.ok(!planSrc.includes('explanation.explanation?.rationale}</p>'), 'còn hiển thị rationale đơn ngữ trực tiếp');
});
await check('Suspensions/DecisionSetPanel không hiển thị rationale đơn ngữ (ngoài phạm vi)', () => {
  const susp = readFileSync(join(ROOT, 'frontend/src/hq/Suspensions.jsx'), 'utf8');
  const panel = readFileSync(join(ROOT, 'frontend/src/components/DecisionSetPanel.jsx'), 'utf8');
  assert.ok(!susp.includes('explanation?.rationale') && !susp.includes('explanation.explanation'), 'Suspensions có chỗ hiển thị rationale cần sửa');
  assert.ok(!panel.includes('explanation?.rationale') && !panel.includes('explanation.explanation'), 'Panel có chỗ hiển thị rationale cần sửa');
});
await check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't17-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — drawer/content pixel VI/EN (cần --ui: chụp nội dung khi drawer đóng + drawer riêng, không tính ảnh bị che)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
