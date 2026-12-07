#!/usr/bin/env node
import '../tests/tools/require-test-target.mjs';
// Chạy các suite CI trên scratch DB do `with-test-db.mjs` dựng.
// Không đọc .env, không dùng database dev, không cần server chạy sẵn.
import { spawnSync } from 'node:child_process';

const SUITES = ['api.mjs', 'payment-sla.mjs', 'shop-approval.mjs', 'submittals.mjs', 'progress.mjs', 'procurement.mjs', 'quality.mjs', 'control-v2.mjs', 'field-input.mjs', 'approval-engine.mjs', 'legacy-retire.mjs', 'legacy-migration.mjs', 'data-quality.mjs', 'schema.mjs'];
for (const suite of SUITES) {
  console.log(`\n=== ${suite} ===`);
  const r = spawnSync(process.execPath, [`tests/e2e/${suite}`], { stdio: 'inherit' });
  if (r.status !== 0) {
    console.error(`\n❌ ${suite} exit ${r.status ?? 'signal'} — dừng bộ CI`);
    process.exit(r.status ?? 1);
  }
}
console.log(`\n✅ ${SUITES.length}/${SUITES.length} suite CI PASS`);
