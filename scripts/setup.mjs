#!/usr/bin/env node
import './lib/require-operation-target.mjs';
// Cài đặt một lệnh: Postgres → role/database → schema → tenant + admin.
//
// **Không nạp dữ liệu mẫu.** Sau khi chạy xong, app mở ra trạng thái rỗng: chưa có
// dự án, hạng mục, bản vẽ, nhà thầu hay công nhân nào. Người dùng đăng nhập bằng tài
// khoản admin bootstrap rồi tạo dự án đầu tiên.
//
// Cấu hình (tuỳ chọn):
//   TENANT_CODE / TENANT_NAME       — mặc định 'hbg' / 'Công ty Xây dựng'
//   ADMIN_EMAIL / ADMIN_NAME        — mặc định 'admin@hbg.com' / 'Quản trị viên'
//   ADMIN_INITIAL_PASSWORD          — bắt buộc ở production (>=12 ký tự)
//
// Dùng: npm run setup
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const t0 = Date.now();
const TOTAL = 3;

const say = (m) => console.log(m);
const step = (n, title) => say(`\n[${n}/${TOTAL}] ${title}`);

function run(label, cmd, args) {
  say(`  $ ${cmd} ${args.join(' ')}`);
  try {
    execFileSync(cmd, args, { stdio: 'inherit', env: process.env, cwd: ROOT });
    return true;
  } catch (e) {
    say(`\n❌ Bước "${label}" thất bại (exit ${e.status ?? '?'}).`);
    return false;
  }
}

step(1, 'Postgres');
const isReady = () => {
  try {
    execFileSync('pg_isready', ['-h', process.env.DB_HOST || '127.0.0.1', '-p', process.env.DB_PORT || '5433', '-q'], { stdio: 'ignore' });
    return true;
  } catch { return false; }
};

if (isReady()) {
  say('  ✓ Postgres đang chạy');
} else if (existsSync(join(ROOT, 'backend/scripts/pg-ctl.sh'))) {
  if (!run('pg-ctl.sh start', 'bash', ['backend/scripts/pg-ctl.sh', 'start'])) {
    say('  ⚠ Không bật được Postgres tự động. Khởi động Postgres rồi chạy lại: npm run setup');
    process.exit(1);
  }
  if (!isReady()) {
    say('  ❌ Postgres vẫn không sẵn sàng. Kiểm tra: pg_isready -h 127.0.0.1 -p 5433');
    process.exit(1);
  }
  say('  ✓ Postgres đang chạy');
} else {
  say('  ⚠ Không thấy pg-ctl.sh — hãy tự khởi động Postgres rồi chạy lại: npm run setup');
  process.exit(1);
}

step(2, 'Vai trò + database (Postgres superuser)');
if (!run('db-bootstrap.sh', 'bash', ['backend/scripts/db-bootstrap.sh'])) process.exit(1);

step(3, 'Schema + tenant + admin');
if (!run('init.js', 'node', ['backend/src/db/init.js'])) {
  say('\n💡 Nếu lỗi là `permission denied` hoặc `role ... does not exist`, xem bước 2.');
  process.exit(1);
}

const adminEmail = process.env.ADMIN_EMAIL || 'admin@hbg.com';
const isProd = process.env.NODE_ENV === 'production' && process.env.ALLOW_DEV_PASSWORD !== '1';
const passwordHint = isProd
  ? '(mật khẩu bạn đặt trong ADMIN_INITIAL_PASSWORD)'
  : 'admin123  (dev — đổi ngay khi dùng thật)';

const secs = Math.round((Date.now() - t0) / 1000);
say(`\n${'─'.repeat(62)}`);
say(`✅ Sẵn sàng sau ${secs}s. Database **rỗng**, không có dữ liệu mẫu.`);
say('');
say('   npm run dev          # http://localhost:5173');
say('');
say(`   Đăng nhập: ${adminEmail}  /  ${passwordHint}`);
say('');
say('   Việc đầu tiên trong app: tạo dự án → nhập WBS/BOQ → mời thành viên.');
say(`Tài liệu: docs/REDESIGN_CORE.md · docs/GUIDE_VI.md`);
