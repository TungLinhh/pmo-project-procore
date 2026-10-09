// T58 — Synthetic SKIP replacements group2. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T58 -- node tests/e2e/remediation-T58.mjs
// (step1-06 real cần SP_FILE của khách — vắng thì NOT_RUN, synthetic là gate.)
import assert from 'node:assert/strict';
import pg from 'pg';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const require = createRequire(new URL('../../backend/package.json', import.meta.url));
const XLSX = require('xlsx');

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
const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const msa = readFileSync(`${ROOT}/tests/e2e/step1-04-msa-golden.mjs`, 'utf8');
const dash6 = readFileSync(`${ROOT}/tests/e2e/step1-06-bte-dashboard.mjs`, 'utf8');
const p5 = readFileSync(`${ROOT}/tests/e2e/p5-golden.mjs`, 'utf8');

check('SKIP 0 toàn nhóm; NOT_RUN riêng nhánh thật', () => {
  for (const [label, src] of [['step1-04', msa], ['step1-06', dash6], ['p5-golden', p5]]) {
    assert.ok(!/^SKIP |SKIP —/m.test(src), `${label} còn SKIP im lặng`);
    assert.ok(src.includes('NOT_RUN'), `${label} thiếu NOT_RUN`);
  }
  assert.ok(dash6.includes('SYNTHETIC') && dash6.includes('expectPct'), 'step1-06 thiếu oracle độc lập');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${process.env.TEST_NONCE}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');

await check('MSA synthetic: 2 parents, categories loại, dates exact, progress 1/2', async () => {
  const aoa = [
    ['MATERIAL SUBMISSION & DELIVERY SCHEDULE'],
    ['No.', 'Reference/Tham chiếu', 'Description/Diễn giải', 'SỐ HĐ', 'Brandname', 'C/O', 'Suppliers', 'Contact', 'Status', 'Yêu cầu số', 'Lần về', 'Delivery Time', null, null, null, null, null, 'Nghiệm thu', 'Người TH', 'Ghi chú'],
    [null, null, null, null, null, null, null, null, null, null, null, 'Ngày yêu cầu', 'Lead days', 'Ngày kí HĐ', 'Thông báo XK', 'Ngày dự kiến', 'Ngày thực tế', null, null, null],
    [null, 'PLUMBING SYSTEM'],
    ['1', 'T58-MAA-001\nWater supply', 'PP-R pipe', 'HD-01', 'DaiViet', 'VN', 'Tam Da', 'Mr Nam', 'A', 'YCVT-01', 1, new Date(2024, 0, 5), 14, new Date(2024, 0, 10), new Date(2024, 0, 12), new Date(2024, 0, 20), new Date(2024, 0, 22), 'Đã nghiệm thu', null, 'Đã giao'],
    [null, null, null, null, null, null, null, null, null, 'YCVT-02', 2, new Date(2024, 1, 1), 14, null, null, new Date(2024, 1, 15), null, 'Chờ', null, null],
    ['2', 'T58-MAA-002', 'UPVC pipe', 'HD-02', 'BM', 'VN', 'Lan Trinh', null, 'A', 'YCVT-03', 1, new Date(2024, 0, 8), 7, null, null, null, new Date(2024, 0, 18), 'Đã nghiệm thu', null, null],
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'RFA-Submission_Delivery');
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const fp = join(mkdtempSync(join(tmpdir(), 't58-msa-')), 'synthetic-msa.xlsx');
  writeFileSync(fp, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  const { parse, commit } = await import('../../backend/src/services/ingest/material_supply.js');
  const p = await parse(fp, pid, 'GEN');
  assert.equal(p.totalRows, 2, `2 parents (category loại), got ${p.totalRows}`);
  const [a, b] = p.sheets[0].rows;
  assert.equal(a.batches.length, 2, 'parent 2 batches (child count exact)');
  assert.equal(a.batches[0].request_date, '2024-01-05', `batch date exact, got ${a.batches[0].request_date}`);
  assert.equal(a.batches[0].actual, '2024-01-22', `delivery exact, got ${a.batches[0].actual}`);
  assert.equal(b.batches.length, 1);
  const rep = await commit(p, pid, 'GEN');
  assert.equal(rep.errors, 0, `errors phải 0, got ${JSON.stringify(rep.items).slice(0, 160)}`);
  assert.equal(rep.ok, 2, `ok phải 2 (không bỏ dòng), got ${rep.ok}`);
  const row = (await owner.query(`SELECT progress_pct, request_date_1::text r1, delivery_date_1::text d1 FROM materials WHERE project_id = $1 AND material_code = 'T58-MAA-001'`, [pid])).rows[0];
  assert.equal(row.r1, '2024-01-05', `DB date exact, got ${row.r1}`);
  assert.equal(row.d1, '2024-01-22', `DB delivery exact, got ${row.d1}`);
  assert.equal(Number(row.progress_pct), 0.5, `progress 1/2, got ${row.progress_pct}`);
  await owner.query('DELETE FROM materials WHERE project_id = $1 AND material_code LIKE $2', [pid, 'T58-%']);
});
await owner.end();

await check('step1-04 xanh (synthetic + NOT_RUN/real tail)', async () => {
  const out = execFileSync(process.execPath, ['tests/e2e/step1-04-msa-golden.mjs'], { encoding: 'utf8', timeout: 300000 });
  assert.ok(!/^SKIP |SKIP —/m.test(out), 'còn SKIP');
  assert.match(out, /ALL PASS/, `thiếu ALL PASS: ${out.slice(-300)}`);
});

await check('step1-06 synthetic 42/4/3 xanh (ép thiếu corpus)', async () => {
  const wrapper = `process.env.BTE_DATA_DIR='/nonexistent-t58-xyz';process.env.SP_FILE='/nonexistent-sp.xlsx';await import(${JSON.stringify(ROOT + '/tests/e2e/step1-06-bte-dashboard.mjs')})`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', wrapper], { encoding: 'utf8', timeout: 600000 });
  assert.ok(out.includes('NOT_RUN') && !/^SKIP |SKIP —/m.test(out), `synthetic NOT_RUN + 0 SKIP: ${out.slice(-300)}`);
  assert.ok(out.includes('OTD pct oracle exact'), 'thiếu oracle OTD');
  assert.match(out, /ALL PASS/, `thiếu ALL PASS: ${out.slice(-500)}`);
});

await check('p5-golden NOT_RUN khi thiếu demo (không FAIL oan)', async () => {
  const out = execFileSync(process.execPath, ['tests/e2e/p5-golden.mjs'], { encoding: 'utf8', timeout: 120000 });
  assert.ok(out.includes('NOT_RUN'), `thiếu NOT_RUN: ${out.slice(-300)}`);
});

console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
