// Fixture scratch cho harness T02+ (DB01/DB02).
// Fail-closed: validate tên/cluster/port TRƯỚC mọi I/O — không bao giờ ghi vào
// dev (5432/5433) hay database thiếu nonce. Dùng pg driver trực tiếp, không shell.
import pg from 'pg';
import bcrypt from 'bcryptjs';
import { TestTargetError } from './test-target.mjs';
import { seedTestAccounts } from './fixture-data.mjs';

const DEV_PORTS = new Set(['5432', '5433']);
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '::ffff:127.0.0.1']);

function parseOwnerUrl(ownerUrl) {
  let u;
  try {
    u = new URL(ownerUrl);
  } catch {
    throw new TestTargetError('MISSING_CONFIG', 'seedRemediationFixtures cần ownerUrl postgres hợp lệ');
  }
  return {
    host: u.hostname,
    port: u.port,
    user: decodeURIComponent(u.username),
    database: decodeURIComponent(u.pathname.replace(/^\//, '')),
  };
}

// Gieo fixture kiểm thử lên MỘT scratch DB đã migrate:
//   - project marker TEST-NONCE-<nonce> (tenant hbg) + membership pm/site,
//   - project trống TEST-EMPTY-<nonce>,
//   - tenant thứ hai t2-<nonce> + admin + project riêng (cô lập tenant).
// Trả về các mã để attestation HTTP↔SQL đối chiếu.
export async function seedRemediationFixtures({ ownerUrl, nonce }) {
  if (!/^[a-z0-9]{8,64}$/.test(String(nonce || ''))) {
    throw new TestTargetError('MISSING_CONFIG', 'seedRemediationFixtures cần nonce [a-z0-9]{8,64}');
  }
  const t = parseOwnerUrl(ownerUrl);
  if (!LOOPBACK.has(t.host)) {
    throw new TestTargetError('REMOTE_HOST', `fixture từ chối host ${t.host} (chỉ loopback)`);
  }
  if (DEV_PORTS.has(t.port)) {
    throw new TestTargetError('FORBIDDEN_DB', `fixture từ chối cổng dev ${t.port} (chỉ cluster scratch riêng)`);
  }
  const m = /^pmo_(guided_)?test_([a-z0-9]+)$/.exec(t.database);
  if (!m || m[2] !== nonce) {
    throw new TestTargetError('MISMATCH', `fixture database ${t.database} không khớp nonce ${nonce}`);
  }

  const pool = new pg.Pool({ connectionString: ownerUrl });
  try {
    // Bootstrap chỉ tạo một tenant; fixture dựng persona test trên tenant đó.
    await seedTestAccounts(pool);
    const tenantRow = (await pool.query('SELECT id FROM tenants ORDER BY id LIMIT 1')).rows[0];
    if (!tenantRow) throw new TestTargetError('MISSING_CONFIG', 'thiếu tenant — init.js chưa chạy trên scratch?');
    const tenant1 = tenantRow.id;

    const markerCode = `TEST-NONCE-${nonce}`;
    const emptyCode = `TEST-EMPTY-${nonce}`;
    await pool.query(
      'INSERT INTO projects (tenant_id, code, name_vi, name_en) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
      [tenant1, markerCode, `Kiểm thử ${nonce}`, `Scratch ${nonce}`],
    );
    await pool.query(
      'INSERT INTO projects (tenant_id, code, name_vi, name_en) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
      [tenant1, emptyCode, `Trống ${nonce}`, `Empty ${nonce}`],
    );
    const marker = (await pool.query('SELECT id FROM projects WHERE tenant_id = $1 AND code = $2', [tenant1, markerCode])).rows[0];
    // Bốn vai rõ: admin + ceo (role pmo, is_ceo) thấy mọi dự án; pm/site cần membership.
    for (const email of ['pm@hbg.com', 'site@hbg.com']) {
      const u = (await pool.query('SELECT id FROM users WHERE tenant_id = $1 AND email = $2', [tenant1, email])).rows[0];
      if (u) await pool.query('INSERT INTO project_members (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [marker.id, u.id]);
    }

    const tenant2Code = `t2-${nonce}`;
    await pool.query('INSERT INTO tenants (code, name) VALUES ($1, $2) ON CONFLICT DO NOTHING', [tenant2Code, `Scratch two ${nonce}`]);
    const tenant2 = (await pool.query('SELECT id FROM tenants WHERE code = $1', [tenant2Code])).rows[0].id;
    const admin2Email = `admin2-${nonce}@test.local`;
    const exists2 = (await pool.query('SELECT id FROM users WHERE tenant_id = $1 AND email = $2', [tenant2, admin2Email])).rows[0];
    if (!exists2) {
      const hash = await bcrypt.hash('admin123', 10);
      await pool.query(
        "INSERT INTO users (tenant_id, email, name, role, password_hash) VALUES ($1, $2, $3, 'admin', $4)",
        [tenant2, admin2Email, 'Scratch Admin Two', hash],
      );
    }
    const marker2Code = `TEST2-NONCE-${nonce}`;
    await pool.query(
      'INSERT INTO projects (tenant_id, code, name_vi, name_en) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
      [tenant2, marker2Code, `Tenant hai ${nonce}`, `Tenant two ${nonce}`],
    );

    return { markerCode, emptyCode, tenant1, tenant2, tenant2Code, marker2Code };
  } finally {
    await pool.end();
  }
}

// ---- T57: synthetic AR workbook (không cần BTE_AR_DIR) ----------------------
// Một file .xlsx với ô kỳ vọng độc lập:
//   Sum:  contract 3500000, paid 1000000, invoiced 2500000 (detail chứng minh
//         1000000 + 2500000 = 3500000);
//   Detail: 1 contract SYN-001 (3500000, ký 05/01/2026) + invoice INV-1
//         (1000000, 01/02/2026) + payment TT-1 (2500000, 01/03/2026).
// Ngày viết dd/mm/yyyy vì ingest toDate() không hiểu YYYY-MM-DD.
export async function writeSyntheticArWorkbook(dir) {
  const { createRequire } = await import('node:module');
  const require = createRequire(new URL('../../backend/package.json', import.meta.url));
  const XLSX = require('xlsx');
  const { join } = await import('node:path');
  const { writeFileSync } = await import('node:fs');
  const wb = XLSX.utils.book_new();
  const sum = [
    ['BÁO CÁO CÔNG NỢ SYNTHETIC'],
    ['STT', 'Tên dự án', 'Tên khách hàng', 'Giá trị hợp đồng', 'Giá trị quyết toán', 'Đã thanh toán', 'Còn lại', 'Đã xuất hóa đơn', 'Đến hạn', 'Dự báo 1', 'Dự báo 2', 'Nợ hóa đơn', 'Ghi chú'],
    [1, 'Dự án SYN', 'CĐT SYN', 3500000, 3500000, 1000000, 2500000, 2500000, 2500000, 0, 0, 0, 'synthetic'],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sum), 'Sum');
  const detail = [
    ['CHI TIẾT HỢP ĐỒNG SYNTHETIC'],
    ['STT', 'Hạng mục', 'Số hợp đồng', 'Ngày ký', 'Giá trị hợp đồng', 'Quyết toán', 'Hóa đơn', '', '', 'Tạm ứng', '', ''],
    ['', '', '', '', '', '', 'Số', 'Ngày', 'Giá trị', 'Số', 'Ngày', 'Giá trị'],
    [1, 'Gói A', 'SYN-001', '05/01/2026', 3500000, null, 'INV-1', '01/02/2026', 1000000, 'TT-1', '01/03/2026', 2500000],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(detail), 'Detail');
  const path = join(dir, 'synthetic-ar.xlsx');
  writeFileSync(path, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  return {
    path,
    expected: {
      contractValue: 3500000, paidValue: 1000000, invoicedValue: 2500000,
      refNo: 'SYN-001', refDate: '2026-01-05',
      invoiceAmount: 1000000, invoiceDate: '2026-02-01',
      paymentAmount: 2500000, paymentDate: '2026-03-01',
    },
  };
}

// ---- T57: synthetic rollup TĐ TỔNG cho crosscheck ----------------------------
// readRollupPercents lấy ô số 0..1.5 đầu tiên sau mã zone trong dòng.
export async function writeSyntheticRollupWorkbook(dir, zones) {
  const { createRequire } = await import('node:module');
  const require = createRequire(new URL('../../backend/package.json', import.meta.url));
  const XLSX = require('xlsx');
  const { join } = await import('node:path');
  const { writeFileSync } = await import('node:fs');
  const wb = XLSX.utils.book_new();
  const aoa = [['TIẾN ĐỘ TỔNG SYNTHETIC'], ['Khu vực', 'Lũy kế']];
  for (const z of zones) aoa.push([z.code, z.pct]);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'TĐ TỔNG');
  const path = join(dir, 'synthetic-rollup.xlsx');
  writeFileSync(path, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  return path;
}
