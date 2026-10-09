// T18 — SourceBadge unknown. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T18 -- node tests/e2e/remediation-T18.mjs
// UI logic là assertion tĩnh trên source đã sửa (đỏ trên HEAD: fallback
// RECORDED, không có UNKNOWN) + i18n + build tmp. Pixel: UNVERIFIED (cần --ui).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let pass = 0, fail = 0;
const check = (name, fn) => {
  try {
    fn();
    pass++;
    console.log(`PASS — ${name}`);
  } catch (e) {
    fail++;
    console.log(`FAIL — ${name}: ${String(e.message).split('\n')[0]}`);
  }
};
const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const src = readFileSync(join(ROOT, 'frontend/src/components/SourceBadge.jsx'), 'utf8');
const vi = readFileSync(join(ROOT, 'frontend/src/i18n/vi.js'), 'utf8');
const en = readFileSync(join(ROOT, 'frontend/src/i18n/en.js'), 'utf8');

check('undefined/empty/unknown → UNKNOWN, never RECORDED', () => {
  assert.ok(src.includes("'UNKNOWN'"), 'thiếu chuẩn hoá UNKNOWN');
  assert.ok(!src.includes("t('metrics.source.RECORDED')"), 'còn fallback RECORDED trực tiếp');
  assert.ok(src.includes('metrics.source_unknown_detail'), 'UNKNOWN thiếu reason riêng');
});
check('UNKNOWN xám (không gán màu nguồn giả)', () => {
  assert.ok(src.includes('var(--c-surface-2)'), 'thiếu xám UNKNOWN');
  assert.ok(/code === 'UNKNOWN' \? \{/.test(src), 'xám phải theo code UNKNOWN');
});
check('đủ 5 nguồn + tooltip, demo marker giữ', () => {
  for (const k of ['RECORDED', 'DERIVED', 'ASSUMED', 'DEMO', 'UNKNOWN']) {
    assert.ok(src.includes(`${k}: 'metrics.source.${k}'`), `thiếu map ${k}`);
  }
  for (const [file, text, key, want] of [
    ['vi', vi, 'metrics.source.UNKNOWN', 'Chưa rõ nguồn'],
    ['en', en, 'metrics.source.UNKNOWN', 'Unknown source'],
    ['vi', vi, 'metrics.source_unknown_detail', 'không suy đoán'],
    ['en', en, 'metrics.source_unknown_detail', 'not inferred'],
    ['vi', vi, 'metrics.source.DEMO', 'Dữ liệu demo'],
    ['en', en, 'metrics.source.DEMO', 'Demo data'],
  ]) {
    assert.ok(text.includes(key) && text.includes(want), `${file} thiếu ${key}=${want}`);
  }
});
check('frontend build ra tmp xanh', () => {
  const out = mkdtempSync(join(tmpdir(), 't18-dist-'));
  execFileSync('npm', ['run', 'build', '--workspace=frontend', '--', '--outDir', out, '--emptyOutDir=false'], { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] });
  assert.ok(existsSync(join(out, 'index.html')), 'thiếu dist/index.html');
});

console.log('UNVERIFIED — badge pixel VI/EN (cần --ui serve build mới)');
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
