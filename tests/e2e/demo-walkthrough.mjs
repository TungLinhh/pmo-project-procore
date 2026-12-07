import '../tools/require-test-target.mjs';
// Local workbook smoke only. It does not certify historical financial goldens.
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { scratch } from './support/scratch.mjs';
import { runUploadWalkthrough } from './support/upload-walkthrough.mjs';
const root = fileURLToPath(new URL('../..', import.meta.url));
const input = process.env.BTE_DATA_DIR || join(root, 'reference_sheets/2019.04.28 HBG-HBC-BCTT');
const required = ['TIẾN ĐỘ SHOP/Shop KID.xlsx', 'TIẾN ĐỘ THI CÔNG/TĐ KID.xlsx'];
const missing = required.filter(file => !existsSync(join(input, file)));
if (missing.length) {
  console.log(`SKIP demo-walkthrough: missing ${missing.length} required private workbooks`);
  console.log(`SKIP_RESULT ${JSON.stringify({ scope: 'local_private_workbook_smoke', status: 'SKIP', missing, syntheticCoverage: 'synthetic-walkthrough.mjs', historicalDataVerified: false })}`);
  process.exit(0);
}
const output = process.argv.find(arg => arg.startsWith('--output='))?.slice(9) || 'artifacts/demo-walkthrough';
mkdirSync(output, { recursive: true });
const sha = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const inputs = required.map(file => ({ relative_path: file, sha256: sha(join(input, file)) }));
const work = mkdtempSync(join(tmpdir(), 'pmo-local-workbook-smoke-'));
const s = await scratch({ port: 3733, prefix: 'local_workbook_smoke' });
try {
  await s.db.query("UPDATE tenants SET plan='enterprise' WHERE id=1");
  const pid = (await s.db.query("INSERT INTO projects(tenant_id,code,name_vi) VALUES(1,'LOCAL-WORKBOOK-SMOKE','Local workbook smoke') RETURNING id")).rows[0].id;
  const archive = join(work, 'input.zip');
  const relativePaths = ['LOCAL-SMOKE/TIẾN ĐỘ SHOP/Shop.xlsx', 'LOCAL-SMOKE/TIẾN ĐỘ THI CÔNG/Schedule.xlsx'];
  execFileSync('python3', ['-c', "import sys,zipfile\nwith zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED) as z:\n z.write(sys.argv[2],sys.argv[4])\n z.write(sys.argv[3],sys.argv[5])", archive, ...required.map(file => join(input, file)), ...relativePaths]);
  await s.start({ AI_MOCK: '1', AI_MODEL_OFF: '1', AI_JOB_WORKER_DISABLED: '1' });
  const walk = await runUploadWalkthrough({ base: s.base, db: s.db, projectId: pid, zipFile: archive,
    files: relativePaths.map((relativePath, index) => ({ relativePath, docType: index === 0 ? 'shop_drawing' : 'construction_schedule' })),
    output, capture: false });
  assert.deepEqual(required.map(file => sha(join(input, file))), inputs.map(file => file.sha256), 'Input workbooks must remain unchanged');
  writeFileSync(join(output, 'receipt.json'), JSON.stringify({ status: 'PASS', scope: 'LOCAL_WORKBOOK_SMOKE_ONLY',
    historicalDataVerified: false, businessValueAccuracyVerified: false, provenance: 'LOCAL_FILES_IDENTIFIED_BY_SHA256_ONLY',
    original_contents_included: false, originals_unchanged: true, inputs, ...walk }, null, 2)+'\n');
  console.log('PASS: both local workbooks imported through UI into an owned scratch project; positive persisted rows and seven routes verified');
  console.log('SCOPE: local file smoke; historical corpus provenance and business-value accuracy are not certified');
} finally { await s.close(); rmSync(work, { recursive: true, force: true }); }
