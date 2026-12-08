import '../tools/require-test-target.mjs';
// CSV injection: ô bắt đầu bằng = + - @ (và tab/CR) bị Excel/Sheets hiểu là
// công thức. Mọi chỗ xuất CSV phải dùng MỘT helper chung có prefix `'`.
//   node tests/e2e/csv-injection.mjs   (cần server + DB của with-test-db)
import pg from 'pg';
import { apiBase } from '../tools/env.mjs';

let pass = 0, fail = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); cond ? pass++ : fail++; };

// 1. Helper thuần.
let csvCell;
try { ({ csvCell } = await import('../../backend/src/lib/csv.js')); } catch { /* chưa có helper */ }
ok(typeof csvCell === 'function', 'helper CSV dùng chung tồn tại (backend/src/lib/csv.js)');
if (typeof csvCell === 'function') {
  for (const v of ['=1+1', '+1', '-1+1', '@SUM(1+1)', '\tfoo', '\rfoo']) {
    const got = csvCell(v);
    ok(/^"?'/.test(got), `ô ${JSON.stringify(v)} được prefix ' (got ${JSON.stringify(got)})`);
  }
  ok(csvCell('hello') === 'hello', 'ô thường không đổi');
  ok(csvCell('a,b') === '"a,b"', 'dấu phẩy vẫn được bọc nháy');
  ok(csvCell('=a,b') === `"'=a,b"`, 'prefix xong mới bọc nháy (giữ nguyên dữ liệu)');
  ok(csvCell('=a"b') === `"'=a""b"`, 'nháy kép trong ô được nhân đôi');
  ok(csvCell(null) === '' && csvCell(undefined) === '', 'null/undefined thành ô rỗng');
  ok(csvCell(new Date('2026-01-02T00:00:00Z')) === '2026-01-02', 'Date ra YYYY-MM-DD');
  ok(csvCell('x', { alwaysQuote: true }) === '"x"', 'alwaysQuote giữ kiểu audit cũ');
}

// 2. Route thật: audit export CSV.
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  const tenant = (await pool.query('SELECT id FROM tenants ORDER BY id LIMIT 1')).rows[0];
  const note = '=HYPERLINK("http://evil.example","click")';
  const ins = await pool.query(
    `INSERT INTO audit_log (tenant_id, action, resource_type, user_name, note)
     VALUES ($1, 'TEST', 'csv_injection', 'tester', $2) RETURNING id`,
    [tenant.id, note],
  );
  try {
    const login = await fetch(apiBase() + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@hbg.com', password: 'admin123' }),
    });
    const token = (await login.json()).token;
    const res = await fetch(apiBase() + '/api/audit/export?format=csv', { headers: { Authorization: `Bearer ${token}` } });
    const text = await res.text();
    ok(res.status === 200, `audit export CSV trả 200 (got ${res.status})`);
    ok(text.includes(`"'=HYPERLINK(""http://evil.example"",""click"")"`),
      'ô bắt đầu bằng = được prefix \' trong CSV thật');
    ok(!text.includes('"=HYPERLINK'), 'không còn ô nguy hiểm không prefix');
  } finally {
    await pool.query('DELETE FROM audit_log WHERE id = $1', [ins.rows[0].id]);
  }
} finally {
  await pool.end();
}

// 3. Các nơi xuất CSV khác cũng dùng chung helper.
try {
  const { ledgerCsv } = await import('../../backend/src/lib/erp-push.js');
  const line = ledgerCsv([{ vendor_name: '=cmd|calc', project_code: 'P1' }]).split('\n')[1] || '';
  ok(line.includes("'=cmd|calc"), `AP ledger prefix ô nguy hiểm (${line.slice(0, 80)})`);
} catch (e) {
  ok(false, `ledgerCsv đo được: ${e.message}`);
}
try {
  const { exportGapCsv } = await import('../../backend/src/lib/data-readiness/quality.js');
  const gap = exportGapCsv([{ record_type: 'activity', gaps: '=1+1', unit: '\tX' }]);
  ok(gap.includes("'=1+1") && gap.includes("'\tX"), 'data-readiness gaps prefix cả = và tab');
} catch (e) {
  ok(false, `exportGapCsv đo được: ${e.message}`);
}

console.log(fail ? `\n${fail} FAILURE(S)` : '\nALL PASS');
process.exit(fail ? 1 : 0);
