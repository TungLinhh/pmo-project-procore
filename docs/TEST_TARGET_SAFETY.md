# Chạy kiểm thử với target tường minh

Các entrypoint kiểm thử phải chạy dưới harness. Guard không đọc `.env` và không tự chọn DB `pmo`, cổng PostgreSQL 5432/5433 hoặc HTTP 3000. Allowlist cũng không được phép mở lại DB `pmo`.

```bash
node scripts/with-test-db.mjs --task T901 --ui -- node tests/e2e/api.mjs
node scripts/with-test-db.mjs --task T902 --ui -- node scripts/verify-business-workflows.mjs --all --exclude=remediation-T,remediation-final-gate,ai-live-openrouter,demo-real-ai,ai-srs-evaluation,live-role-decisions,live-workflow-components --report=artifacts/my-run.json
node scripts/run-isolated-e2e.mjs --files=remediation-T01.mjs,remediation-T03.mjs,remediation-T05.mjs --output=artifacts/my-isolated-run
```

Harness tạo cluster, DB có nonce, HTTP port, uploads và thư mục build riêng. `NODE_OPTIONS` nạp `tests/tools/test-io-boundary.cjs` vào Node con. Guard lúc mở kết nối chặn raw pg khác cluster, DB `pmo`, TCP/socket trên cổng vận hành và subprocess nhắm endpoint vận hành. Nó cũng chặn thay đổi trạng thái các service `pmo-api`, `pmo-db`, `pmo-watchdog` từ tiến trình kiểm thử. Đây là guard cho chương trình kiểm thử trong repo, không phải sandbox hệ điều hành chống mã cố tình vượt quyền.

`tests/tools/require-test-target.mjs` kiểm cấu hình trước thân module và truyền boundary cho Node con. `scripts/check-test-targets.mjs` không còn coi import guard không được gọi hoặc module trùng tên là bằng chứng an toàn. Runtime boundary là phần lõi được kiểm trực tiếp bởi `tests/e2e/db-io-boundary.mjs`, bao gồm target cha hợp lệ nhưng pg, HTTP, psql hoặc systemctl con trỏ sai.

Các tiện ích vận hành đang được hỗ trợ như setup và seed/export cần `DATABASE_URL` tường minh, có host/port/user/database. Các kênh DB/PG/app/backup/admin khác, nếu đặt, phải khớp. Khi chạy trong chiến dịch test, chúng chịu guard scratch đầy đủ. URL là cấu hình riêng của người vận hành; không đưa mật khẩu thật vào log, tài liệu hoặc Git. Setup mặc định ngầm tới `pmo` đã bị khóa, nên cần chọn URL trước `npm run setup`.

Watchdog không mở SQL. Lời gọi tay cần BASE_URL tường minh; lời gọi systemd đang quản lý giữ endpoint local của service. Trong test, watchdog vẫn chịu guard scratch và không được điều khiển service vận hành.

Các script kiểm tra/deploy theo phase cũ trong `scripts/` hiện chịu guard test và không được phép tải lại kết nối từ file env của service đang phục vụ. Dùng quy trình triển khai được duyệt trong `deploy/` cho thay đổi vận hành; không dùng harness để điều khiển service hoặc migrate DB vận hành.

Dùng `scripts/guard-test-entrypoints.mjs` dưới harness để kiểm tra/chuyển đổi các finding mới. Chế độ mặc định chỉ preview; `--write` thêm boundary import. Sau chuyển đổi vẫn phải kiểm call path và chạy `db-io-boundary`, vì target của tiến trình cha không chứng minh target của mọi lời gọi con.

`node scripts/check-test-targets.mjs --json` chỉ đọc source. `scripts/verify-test-entry-guards.mjs` kiểm entrypoint thiếu cấu hình bằng preload chặn network/subprocess. Receipt nằm trong thư mục truyền qua `--output`; manifest chuyển đổi `guard-migration.json` xác định chính xác danh sách được probe.
