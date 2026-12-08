#!/usr/bin/env node
import '../tests/tools/require-test-target.mjs';
// Chạy các suite CI trên scratch DB do `with-test-db.mjs` dựng.
// Không đọc .env, không dùng database dev, không cần server chạy sẵn.
// Thành viên lấy từ tests/e2e/manifest.mjs (nguồn duy nhất), không chép danh sách.
import { spawnSync } from 'node:child_process';
import { ci } from '../tests/e2e/manifest.mjs';

for (const suite of ci) {
  console.log(`\n=== ${suite} ===`);
  const r = spawnSync(process.execPath, [`tests/e2e/${suite}`], { stdio: 'inherit' });
  if (r.status !== 0) {
    console.error(`\n❌ ${suite} exit ${r.status ?? 'signal'} — dừng bộ CI`);
    process.exit(r.status ?? 1);
  }
}
console.log(`\n✅ ${ci.length}/${ci.length} suite CI PASS`);
