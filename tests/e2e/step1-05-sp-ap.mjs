import '../tools/require-test-target.mjs';
import { supplierWorkbook } from './support/synthetic-workbooks.mjs';
const fixture = supplierWorkbook();
const SP = fixture.path;
const { parse, commit } = await import('../../backend/src/services/ingest/sp_ap.js');
const materialSupply = await import('../../backend/src/services/ingest/material_supply.js');
const { classifyFile } = await import('../../backend/src/lib/classify.js');
const { getDb, closeDb } = await import('../../backend/src/db/index.js');

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); if (!cond) failures++; };

ok(classifyFile('X/TIẾN ĐỘ CUNG ỨNG VẬT TƯ/HBG-BTE-MSA-S&P-CTY-2020.03.28.xlsx').docType === 'supplier_payment', 'S&P filename routes to supplier_payment (not material register)');

const db = getDb();
const before = {
  contracts: Number((await db.prepare('SELECT count(*)::int c FROM contracts').getAsync()).c),
  invoices: Number((await db.prepare('SELECT count(*)::int c FROM invoices').getAsync()).c),
  prs: Number((await db.prepare('SELECT count(*)::int c FROM payment_requests').getAsync()).c),
  pays: Number((await db.prepare('SELECT count(*)::int c FROM payments').getAsync()).c),
  materials: Number((await db.prepare('SELECT count(*)::int c FROM materials').getAsync()).c),
};
const proj = await db.prepare(`INSERT INTO projects (tenant_id, code, name_vi) VALUES (1, 'SPAP-${Date.now()}', 'x') RETURNING id`).getAsync();
const parsed = await parse(SP, proj.id, 'GEN');
ok(parsed.totalRows > 50, `parsed ${parsed.totalRows} parent items from synthetic S&P`);
ok(parsed.totalRows === fixture.count, 'all synthetic parent rows survive header detection');
const materialParsed = await materialSupply.parse(SP, proj.id, 'GEN');
ok(materialParsed.totalRows === fixture.count, 'shared material header detector also preserves all parent rows');
const rep = await commit(parsed, proj.id, 'GEN');
// SP-1a (2026-12-10): dòng có paid_date không tự ghi PAID — tính là lỗi cần
// đối soát tay. Fixture đánh dấu đã trả ở i%3===0 nên số lỗi phải đúng bằng
// số dòng đã trả, không phải 0.
const expectedPaidRows = Array.from({ length: fixture.count }, (_, i) => i % 3 === 0).filter(Boolean).length;
ok(rep.errors === expectedPaidRows, `paid rows rejected for manual reconciliation (ok=${rep.ok} errors=${rep.errors} expectedErrors=${expectedPaidRows})`);
ok(rep.ok === fixture.count - expectedPaidRows, `unpaid rows committed (ok=${rep.ok})`);
if (rep.errors) console.log('  sample:', JSON.stringify(rep.items.slice(0, 2)).slice(0, 400));

// chain integrity: every PR of this project joins to an invoice + contract
const orphans = await db.prepare(`
  SELECT count(*)::int c FROM payment_requests pr
  LEFT JOIN invoices i ON i.id = pr.invoice_id LEFT JOIN contracts c ON c.id = i.contract_id
  WHERE pr.request_no LIKE 'SYN-PR-%' AND (i.id IS NULL OR c.id IS NULL OR c.project_id <> ?)
`).getAsync(proj.id).catch(() => ({ c: -1 }));
ok(orphans.c === 0, 'no orphan PRs (chain intact)');
const counts = {
  contracts: Number((await db.prepare('SELECT count(*)::int c FROM contracts WHERE project_id = ?').getAsync(proj.id)).c),
  prs: Number((await db.prepare('SELECT count(*)::int c FROM payment_requests pr JOIN invoices i ON i.id = pr.invoice_id JOIN contracts c ON c.id = i.contract_id WHERE c.project_id = ?').getAsync(proj.id)).c),
  pays: Number((await db.prepare('SELECT count(*)::int c FROM payments WHERE project_id = ?').getAsync(proj.id)).c),
};
ok(counts.contracts > 0 && counts.prs > 0, `chain rows created (contracts=${counts.contracts} prs=${counts.prs} payments=${counts.pays})`);
ok(counts.pays === 0, `importer wrote no payments (SP-1a) (payments=${counts.pays})`);
// isolation: slice touched ONLY its project rows; global deltas equal project rows
const after = {
  contracts: Number((await db.prepare('SELECT count(*)::int c FROM contracts').getAsync()).c),
  invoices: Number((await db.prepare('SELECT count(*)::int c FROM invoices').getAsync()).c),
  prs: Number((await db.prepare('SELECT count(*)::int c FROM payment_requests').getAsync()).c),
  pays: Number((await db.prepare('SELECT count(*)::int c FROM payments').getAsync()).c),
  materials: Number((await db.prepare('SELECT count(*)::int c FROM materials').getAsync()).c),
};
ok(after.materials === before.materials, 'materials table untouched by AP slice');
ok(after.contracts - before.contracts === counts.contracts, 'global contract delta == slice rows (no cross-talk)');

// spot-check one paid batch (SP-1a): PR vẫn PENDING chờ đối soát tay, không
// có dòng payments nào — importer không tự ghi "đã chi" kể cả khi balance=0.
const spot = await db.prepare(`
  SELECT pr.id, pr.request_no, pr.status FROM payment_requests pr
  JOIN invoices i ON i.id = pr.invoice_id JOIN contracts c ON c.id = i.contract_id
  WHERE c.project_id = ? AND pr.request_no = 'SYN-PR-1' LIMIT 1
`).getAsync(proj.id);
const spotPays = spot ? Number((await db.prepare('SELECT count(*)::int c FROM payments WHERE payment_request_id = ?').getAsync(spot.id)).c) : -1;
ok(spot?.status === 'PENDING' && spotPays === 0,
  `first paid batch stays PENDING with no payments row (req=${spot?.request_no} status=${spot?.status} payments=${spotPays})`);

// full cleanup of the slice
await db.prepare('DELETE FROM payments WHERE project_id = ?').runAsync(proj.id);
await db.prepare(`DELETE FROM payment_requests WHERE invoice_id IN (SELECT i.id FROM invoices i JOIN contracts c ON c.id = i.contract_id WHERE c.project_id = ?)`, ).runAsync(proj.id).catch(async () => {
  const ids = await db.prepare(`SELECT pr.id FROM payment_requests pr JOIN invoices i ON i.id = pr.invoice_id JOIN contracts c ON c.id = i.contract_id WHERE c.project_id = ?`).allAsync(proj.id);
  for (const r of ids) await db.prepare('DELETE FROM payment_requests WHERE id = ?').runAsync(r.id);
});
await db.prepare(`DELETE FROM invoices WHERE contract_id IN (SELECT id FROM contracts WHERE project_id = ?)`).runAsync(proj.id);
await db.prepare('DELETE FROM contracts WHERE project_id = ?').runAsync(proj.id);
await db.prepare('DELETE FROM zones WHERE project_id = ?').runAsync(proj.id);
await db.prepare('DELETE FROM projects WHERE id = ?').runAsync(proj.id);
await closeDb();
fixture.close();

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PASS');
process.exit(failures ? 1 : 0);
