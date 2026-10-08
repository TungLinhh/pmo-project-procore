# 3. Môi trường và cấu hình

## Cài đặt từ ZIP

Yêu cầu Node.js 22+, npm, PostgreSQL 16 với pgvector, công cụ `psql/pg_dump/pg_restore`; Playwright Chromium cho browser tests. Máy Linux/WSL dùng systemd user nếu chạy service. Python 3 chỉ cần khi tạo lại ZIP.

```bash
cd pmo_project_procore
npm install
npm run setup
npm run dev
```

`setup` bật PostgreSQL local, bootstrap roles, migrate, seed và nạp demo đã có trong repo. Bootstrap cần quyền superuser để tạo pgvector. Không coi demo seed là source client được chứng nhận. App không có demo seed vẫn mở nhưng màn nghiệp vụ trống.

Production build một origin:

```bash
npm run build
npm start
```

Frontend/dist không nằm trong ZIP; build từ source. Node_modules cũng được cài mới. Xem `DOCKER.md`, `docs/GUIDE_VI.md` và `deploy/` cho phương án triển khai khác.

## Biến cấu hình

| Nhóm | Biến / quy tắc |
| --- | --- |
| Database owner/migrate | DATABASE_URL hoặc DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASSWORD; DATABASE_URL ưu tiên |
| Request DB | APP_DB_USER, APP_DB_PASSWORD; role pmo_app non-superuser, không BYPASSRLS |
| HTTP/Auth | PORT, NODE_ENV, JWT_SECRET; không dùng demo password/admin123 ở production |
| AI | AI_FREE_ONLY=1; AI_MOCK=0 ở môi trường thật; AI_MODEL_OFF=1 để vận hành deterministic |
| Provider fallback | OPENROUTER_API_KEY server-side hoặc key tenant được nhập ở Cài đặt → AI |
| Mã hóa | DATA_ENC_KEY: 32 byte base64 hoặc 64 ký tự hex; phải có trước khi lưu key từ UI |
| Latency | AI_QA_BUDGET_MS mặc định 20000 (cap 30000), AI_PROVIDER_TIMEOUT_MS=15000; admission mặc định 12/min và concurrency 2 |
| Storage/backup | Chọn driver theo tài liệu storage; BACKUP_DIR phải riêng tư; master encryption key cần backup riêng ngoài DB |

Tạo DATA_ENC_KEY bằng công cụ sinh ngẫu nhiên an toàn và lưu trực tiếp vào secret store hoặc file cấu hình private, mode 0600. Không in hoặc paste key vào chat, commit, log, screenshot hay argument dòng lệnh. Sau cấu hình environment cần restart service. Credential nhập từ UI là write-only và có hiệu lực ở request kế tiếp; không cần restart. Kiểm tra kết nối riêng sau khi lưu key. Chỉ trạng thái “đã cấu hình” chưa chứng minh provider khả dụng.

Free model order: thinkingmachines/inkling-small:free → inclusionai/ling-3.0-flash-sante:free → dots-studio/dots-3-note-preview:free → liquid/lfm-2.5-2.6b:free. Catalog/pricing/entitlement kiểm tra tại thời điểm gọi; model có thể không tồn tại hoặc bị giới hạn. Không đưa key thật vào example config.

## Migration và vận hành an toàn

Migrations checksum-tracked, thứ tự do `backend/src/db/migrate.js` quy định. Không sửa file đã apply. Migration credential mới `9999bg_tenant_ai_credentials.sql` thêm bảng tenant/RLS/FORCE/grant backup; không chuyển key environment cũ vào DB và không sửa business data.

Trước activation: dừng API/watchdog để quiesce writers, giữ DB chạy; chạy `node scripts/backup-restore.mjs`, kiểm chứng restore/content hashes; migrate bản restored copy trước. Sau khi rehearsal đạt mới migrate local và build/start. Không restore đè DB gốc chỉ để test.

```bash
systemctl --user start pmo-db.service pmo-api.service pmo-watchdog.timer
curl -fsS http://127.0.0.1:3000/api/ready
```

`/api/ready` kiểm tra DB; `/api/health` chỉ liveness. Smoke login, dashboard cold/warm, Assistant, norms, history, Plan change, suspensions và Cài đặt. Khi truy cập qua mạng dùng HTTPS và thiết lập production auth. Nếu encryption key mất/sai thì credential tenant không giải mã được; phải khôi phục đúng master key, không âm thầm bỏ qua sang key khác.

## Kiểm thử và tạo lại gói

Business tests chỉ chạy scratch DB. `npm test` chỉ chạy một nhóm nhỏ; full runner là `scripts/run-all-e2e.mjs`, cần API/scratch env được cấu hình chính xác. Không trỏ runner vào DB client. Xem `tests/e2e/support/scratch.mjs`, gate receipts và readiness report cho cách dựng/đóng scratch. Cài browser qua `npx playwright install chromium` nếu chưa có.

`node tests/e2e/readiness-ux.mjs` tự tạo scratch, kiểm tra key encryption/RLS/audit/rollback, Settings, Assistant, VI/EN và desktop/phone. `node scripts/run-readiness-live.mjs` dùng state mới, free catalog và 32 câu SQL-oracle; không lấy lịch sử cumulative làm PASS. Chạy live tốn quota dù model free.

`python3 scripts/package-handover.py` tạo thư mục delivery với ZIP, ba tài liệu và SHA-256 receipt. Script loại private config, DB, backups, uploads, node_modules, build output và kiểm tra từng ZIP entry. Off-machine backup owner/location và recovery drill vẫn cần client xác nhận; local restore PASS không thay thế điều đó.

## Kiểm tra cài đặt sạch

`node scripts/verify-clean-install.mjs` dựng PostgreSQL tạm riêng, chạy migrations, demo seed và kiểm tra API rồi xoá cluster thử. Không dùng DB local nghiệp vụ. Bootstrap tạo role `pmo_backup` NOLOGIN nếu thiếu; người vận hành tự cấu hình quyền đăng nhập và secret cho backup, không có mật khẩu được tự tạo. Cài đặt chuẩn dùng owner `pmo_user`.
