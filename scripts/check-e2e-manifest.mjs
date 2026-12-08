#!/usr/bin/env node
// Chứng minh `tests/e2e/manifest.mjs` không bỏ sót bài nào và các nhóm không chồng nhau.
//
// Bài học: file mới trong tests/e2e từng **tự** lọt vào bộ chạy (readdir), nên một
// bài chưa ai khai vẫn được chạy mà không ai biết; ngược lại file bị xoá vẫn nằm
// trong danh sách chép tay. Manifest là nguồn duy nhất, script này là lưới bắt lệch.
//
//   node scripts/check-e2e-manifest.mjs              # kiểm thật trên đĩa
//   node scripts/check-e2e-manifest.mjs --self-test  # chứng minh phép kiểm có thể đỏ
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import * as manifest from '../tests/e2e/manifest.mjs';

const E2E = fileURLToPath(new URL('../tests/e2e/', import.meta.url));

const entryFile = (entry) => (typeof entry === 'string' ? entry : entry.file);

// Hàm thuần: nhận manifest (object các mảng) và danh sách file top-level trên đĩa,
// trả về mảng lỗi. Không đọc/ghi đĩa để `--self-test` dựng được ca âm tính.
export function validateManifest(m, diskFiles) {
  const problems = [];
  const disk = new Set(diskFiles);
  const groups = [
    'all', 'acceptance', 'helpers', 'skip', 'ci', 'release', 'releaseAiConditional',
    'runAlone', 'runLast', 'needsAI', 'ownHarness',
  ];
  const seen = new Map(); // group → Set(file)
  for (const group of groups) {
    const entries = (m[group] || []).map(entryFile);
    const set = new Set();
    for (const file of entries) {
      if (set.has(file)) problems.push(`mục trùng trong ${group}: ${file}`);
      set.add(file);
      if (!disk.has(file)) problems.push(`manifest còn mục đã bị xoá: ${file} (${group})`);
    }
    seen.set(group, set);
  }

  // Phân hoạch: mỗi file trên đĩa thuộc đúng một nhóm trong all|acceptance|helpers|skip.
  const partition = ['all', 'acceptance', 'helpers', 'skip'];
  for (const file of diskFiles) {
    const owners = partition.filter((group) => seen.get(group).has(file));
    if (owners.length === 0) problems.push(`bài mới chưa khai: ${file}`);
    else if (owners.length > 1) problems.push(`file thuộc nhiều nhóm: ${file} (${owners.join(', ')})`);
  }

  // Quan hệ tập: ci ⊆ release ⊆ all.
  for (const file of seen.get('ci')) {
    if (!seen.get('release').has(file)) problems.push(`ci không nằm trong release: ${file}`);
  }
  for (const file of seen.get('release')) {
    if (!seen.get('all').has(file)) problems.push(`release không nằm trong all: ${file}`);
  }
  for (const file of seen.get('releaseAiConditional')) {
    if (!seen.get('release').has(file)) problems.push(`releaseAiConditional không nằm trong release: ${file}`);
  }
  for (const group of ['runAlone', 'runLast', 'needsAI']) {
    for (const file of seen.get(group)) {
      if (!seen.get('all').has(file)) problems.push(`${group} không nằm trong all: ${file}`);
    }
  }
  for (const file of seen.get('ownHarness')) {
    if (!seen.get('all').has(file) && !seen.get('acceptance').has(file)) {
      problems.push(`ownHarness không nằm trong all/acceptance: ${file}`);
    }
  }

  // Đẳng thức đếm: các nhóm phân hoạch phủ đúng số file trên đĩa.
  const counted = partition.reduce((n, group) => n + (m[group] || []).length, 0);
  if (counted !== diskFiles.length) {
    problems.push(`đếm lệch: all+acceptance+helpers+skip=${counted}, trên đĩa=${diskFiles.length}`);
  }
  return problems;
}

const disk = readdirSync(E2E).filter((file) => file.endsWith('.mjs')).sort();

if (process.argv.includes('--self-test')) {
  const cases = [
    {
      name: 'manifest thật trên đĩa thật',
      disk,
      expect: [],
    },
    {
      name: 'bài mới trên đĩa chưa khai trong manifest',
      disk: [...disk, '__new-test.mjs'],
      expect: ['bài mới chưa khai: __new-test.mjs'],
    },
    {
      name: 'mục trong manifest đã bị xoá khỏi đĩa',
      disk: disk.filter((file) => file !== manifest.all[0]),
      expect: [`manifest còn mục đã bị xoá: ${manifest.all[0]} (all)`],
    },
    {
      name: 'một file khai ở hai nhóm',
      manifest: { ...manifest, acceptance: [...manifest.acceptance, manifest.all[0]] },
      disk,
      expect: [`file thuộc nhiều nhóm: ${manifest.all[0]} (all, acceptance)`],
    },
  ];
  let failed = 0;
  for (const testCase of cases) {
    const problems = validateManifest(testCase.manifest || manifest, testCase.disk);
    const missing = testCase.expect.filter((want) => !problems.some((got) => got.includes(want)));
    const unexpected = testCase.expect.length === 0 ? problems : [];
    if (missing.length || unexpected.length) {
      failed += 1;
      console.log(`FAIL self-test: ${testCase.name}`);
      for (const want of missing) console.log(`  thiếu lỗi mong đợi: ${want}`);
      for (const got of unexpected) console.log(`  lỗi ngoài mong đợi: ${got}`);
    } else {
      console.log(`PASS self-test: ${testCase.name}`);
    }
  }
  if (failed) process.exit(1);
  console.log(`PASS self-test: ${cases.length}/${cases.length} ca (không ghi đĩa)`);
  process.exit(0);
}

const problems = validateManifest(manifest, disk);
if (problems.length) {
  console.error('FAIL e2e manifest:');
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log(`OK files=${disk.length} ci=${manifest.ci.length} release=${manifest.release.length} all=${manifest.all.length} acceptance=${manifest.acceptance.length} helpers=${manifest.helpers.length} skip=${manifest.skip.length}`);
