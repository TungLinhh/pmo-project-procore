// T57 — Synthetic SKIP replacements group1. Chạy dưới harness:
//   node scripts/with-test-db.mjs --task T57 -- node tests/e2e/remediation-T57.mjs
// (payment-ar + step1-03 chạy riêng một lượt xanh làm chứng.)
import assert from 'node:assert/strict';
import pg from 'pg';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normNumber, compareRow } from '../../scripts/lib/value-compare.mjs';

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
const BASE = process.env.BASE_URL;
const nonce = process.env.TEST_NONCE;
const payar = readFileSync(`${ROOT}/tests/e2e/payment-ar.mjs`, 'utf8');
const xcheck = readFileSync(`${ROOT}/tests/e2e/step1-03-crosscheck.mjs`, 'utf8');

check('synthetic-first, SKIP 0, NOT_RUN riêng nhánh thật', () => {
  for (const [label, src] of [['payment-ar', payar], ['step1-03', xcheck]]) {
    assert.ok(src.includes('writeSynthetic'), `${label} thiếu nhánh synthetic`);
    assert.ok(src.includes('NOT_RUN'), `${label} thiếu NOT_RUN nhánh thật`);
    assert.ok(!/console\.log\('SKIP/.test(src), `${label} còn SKIP im lặng`);
    assert.ok(!/process\.exit\(0\)[\s\S]{0,40}SKIP/.test(src), `${label} còn exit-0 SKIP`);
  }
});

check('ambiguous 1.234,5 bị từ chối, số thường giữ nguyên', () => {
  assert.equal(normNumber('1.234,5'), null, '1.234,5 phải null (không đoán locale)');
  assert.equal(normNumber('2.500.000'), null, 'số nhóm kiểu Việt phải null');
  assert.equal(normNumber(2500000), 2500000);
  assert.equal(normNumber('2500000'), 2500000);
});

check('compareRow: khớp exact, sai số thành diff, advisory không tính mismatch', () => {
  const src = { label: 'Gói A', ref_no: 'SYN-001', ref_date: '01/02/2026', amount: 1000000, note: null };
  const db = { label: 'Gói A', ref_no: 'SYN-001', ref_date: '2026-02-01', amount: 1000000, note: null };
  const exact = compareRow('payment_line', src, db);
  assert.equal(exact.diffs.length, 0, `exact phải 0 diff, got ${JSON.stringify(exact.diffs)}`);
  const tampered = compareRow('payment_line', { ...src, amount: 999 }, db);
  assert.equal(tampered.diffs.length, 1, 'sai số phải 1 diff');
  assert.equal(tampered.diffs[0].field, 'amount');
  const shopSrc = { name_vi: 'BV', progress_pct: 0.5, planned_submit_date: null, actual_submit_date: null, approval_date: null, bql_l1_date: '01/02/2026', bql_l1_response: 'Đồng ý' };
  const shopDb = { name_vi: 'BV', progress_pct: 0.5, planned_submit_date: null, actual_submit_date: null, approval_date: null, bql_l1_date: null, bql_l1_response: null };
  const adv = compareRow('shop', shopSrc, shopDb);
  assert.equal(adv.diffs.length, 0, `bql advisory không được tính mismatch, got ${JSON.stringify(adv.diffs)}`);
  assert.ok(adv.advisory.length > 0, 'advisory phải được báo riêng');
});

check('2 source vs 1 DB: cả hai đều khớp đơn lẻ → cần taken-set 1-1', () => {
  const src = { label: 'Gói A', ref_no: 'SYN-001', ref_date: '01/02/2026', amount: 1000000, note: null };
  const db = { label: 'Gói A', ref_no: 'SYN-001', ref_date: '2026-02-01', amount: 1000000, note: null };
  const a = compareRow('payment_line', src, db);
  const b = compareRow('payment_line', { ...src }, db);
  assert.equal(a.diffs.length + b.diffs.length, 0, 'cả hai đều khớp đơn lẻ — so every-match sẽ đếm trùng');
  const reconciler = readFileSync(`${ROOT}/scripts/reconcile-pilot-data.mjs`, 'utf8');
  assert.ok(reconciler.includes('taken.has(i)') && reconciler.includes('duplicate_paired'), 'thiếu taken-set 1-1 + duplicate_paired');
});

const owner = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const pid = (await owner.query('SELECT id FROM projects WHERE code = $1', [`TEST-NONCE-${nonce}`])).rows[0]?.id;
assert.ok(pid, 'thiếu marker project');

await check('synthetic AR commit: 3500000 exact + idempotent + AP untouched', async () => {
  const { writeSyntheticArWorkbook } = await import('../tools/remediation-fixtures.mjs');
  const { expected, path } = await writeSyntheticArWorkbook(mkdtempSync(join(tmpdir(), 't57-ar-')));
  const { parse, commit } = await import('../../backend/src/services/ingest/payment_ar.js');
  const parsed = await parse(path, pid);
  assert.equal(parsed.sheets.length, 2, `phải 2 sheets, got ${parsed.sheets.length}`);
  const r1 = await commit(parsed, pid, null, null);
  assert.equal(r1.errors, 0, `commit phải sạch, got ${JSON.stringify(r1.items).slice(0, 160)}`);
  const nC = Number((await owner.query('SELECT count(*)::int n FROM ar_contracts WHERE project_id = $1', [pid])).rows[0].n);
  const lines = (await owner.query("SELECT kind, ref_no, ref_date::text AS d, amount FROM ar_lines WHERE project_id = $1 ORDER BY kind", [pid])).rows;
  assert.equal(nC, 1, `ar_contracts phải 1, got ${nC}`);
  const byKind = Object.fromEntries(lines.map((l) => [l.kind, l]));
  assert.equal(Number(byKind.contract?.amount), 3500000);
  assert.equal(byKind.contract?.d, expected.refDate, `contract date exact, got ${byKind.contract?.d}`);
  assert.equal(Number(byKind.invoice?.amount) + Number(byKind.payment?.amount), 3500000, '1000000+2500000=3500000');
  const r2 = await commit(parsed, pid, null, null);
  const nC2 = Number((await owner.query('SELECT count(*)::int n FROM ar_contracts WHERE project_id = $1', [pid])).rows[0].n);
  assert.equal(nC2, nC, 're-commit phải ổn định');
  assert.equal(r1.ok, r2.ok, 'ok count ổn định');
  const ap = Number((await owner.query('SELECT (SELECT count(*) FROM contracts WHERE project_id = $1) + (SELECT count(*) FROM invoices WHERE contract_id IN (SELECT id FROM contracts WHERE project_id = $1))::int n', [pid])).rows[0].n);
  assert.equal(ap, 0, 'AP chain untouched');
  await owner.query('DELETE FROM ar_lines WHERE project_id = $1', [pid]);
  await owner.query('DELETE FROM ar_contracts WHERE project_id = $1', [pid]);
});
await owner.end();

await check('payment-ar.mjs synthetic xanh dưới harness', async () => {
  const out = execFileSync(process.execPath, ['tests/e2e/payment-ar.mjs'], { encoding: 'utf8', timeout: 300000 });
  assert.ok(!/SKIP/.test(out), `còn SKIP: ${out.slice(-200)}`);
  assert.match(out, /ALL PASS/, `thiếu ALL PASS: ${out.slice(-300)}`);
});

await check('step1-03 synthetic xanh (ép thiếu corpus trong tiến trình)', async () => {
  const wrapper = `process.env.BTE_DATA_DIR='/nonexistent-t57-xyz';await import(${JSON.stringify(ROOT + '/tests/e2e/step1-03-crosscheck.mjs')})`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', wrapper], { encoding: 'utf8', timeout: 600000 });
  assert.ok(out.includes('NOT_RUN') && !/SKIP/.test(out), `synthetic phải NOT_RUN-nhánh-thật + 0 SKIP: ${out.slice(-300)}`);
  assert.match(out, /ALL PASS/, `thiếu ALL PASS: ${out.slice(-400)}`);
});

await check('step1-04 synthetic golden xanh (dates exact, NOT_RUN tail)', async () => {
  const out = execFileSync(process.execPath, ['tests/e2e/step1-04-msa-golden.mjs'], { encoding: 'utf8', timeout: 300000 });
  assert.ok(!/^SKIP |SKIP —/m.test(out), `còn SKIP im lặng: ${out.slice(-300)}`);
  assert.ok(out.includes('NOT_RUN') || out.includes('real MSA:'), 'thiếu NOT_RUN (thiếu corpus) hoặc nhánh real (đủ corpus)');
  assert.match(out, /ALL PASS/, `thiếu ALL PASS: ${out.slice(-300)}`);
});
console.log(pass && !fail ? '\nALL PASS' : `\n${fail} FAILURE(S)`);
process.exit(fail ? 1 : 0);
