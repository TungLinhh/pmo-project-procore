# 3. Môi trường và cấu hình

## Cài đặt từ ZIP

Yêu cầu Node.js 22+, npm, PostgreSQL 16 với pgvector, công cụ `psql/pg_dump/pg_restore`; Playwright Chromium cho browser tests. Máy Linux/WSL dùng systemd user nếu chạy service. Python 3 chỉ cần khi tạo lại ZIP.

```bash
cd pmo_project_procore
npm ci
# Đặt DATABASE_URL owner/migrate tường minh trong môi trường private.
# Đặt TENANT_CODE, TENANT_NAME, ADMIN_EMAIL, ADMIN_INITIAL_PASSWORD.
npm run setup
npm run build
npm start
```

DATABASE_URL phải chỉ rõ host, port, user và database do người vận hành chọn. Không đưa URL có mật khẩu thật vào lịch sử shell, tài liệu, Git hoặc chat. Bootstrap cần quyền superuser để tạo pgvector; request pool dùng role pmo_app không phải superuser.

Setup là idempotent và chỉ tạo một tenant cùng một tài khoản admin từ cấu hình. DB sạch có 0 dự án, 0 zone và 0 hợp đồng. Nhập dữ liệu qua UI/API sau khi đăng nhập và đổi mật khẩu nếu được yêu cầu. Không có seed demo hoặc hồ sơ khách hàng trong gói. Các tài liệu DEMO_GUIDE cũ chỉ giữ để tra cứu lịch sử.

Kiểm tra readiness ở origin được chọn bằng /api/ready. /api/health chỉ kiểm tra tiến trình, không chứng minh PostgreSQL đang phục vụ.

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
| Provider key | OPENROUTER_API_KEY server-side hoặc key tenant được nhập ở Cài đặt → Mô hình AI & khóa kết nối |
| Mã hóa | DATA_ENC_KEY: 32 byte base64 hoặc 64 ký tự hex; phải có trước khi lưu key từ UI |
| Latency | AI_QA_BUDGET_MS mặc định 20000 (cap 30000), AI_PROVIDER_TIMEOUT_MS=15000; admission mặc định 12/min và concurrency 2 |
| Storage/backup | Chọn driver theo tài liệu storage; BACKUP_DIR phải riêng tư; master encryption key cần backup riêng ngoài DB |

Tạo DATA_ENC_KEY bằng công cụ sinh ngẫu nhiên an toàn và lưu trực tiếp vào secret store hoặc file cấu hình private, mode 0600. Không in hoặc paste key vào chat, commit, log, screenshot hay argument dòng lệnh. Sau cấu hình environment cần restart service. Credential nhập từ UI không thể đọc lại và có hiệu lực ở request kế tiếp; không cần restart. Kiểm tra kết nối riêng sau khi lưu key. Chỉ trạng thái “đã cấu hình” chưa chứng minh provider khả dụng.

Free model order: thinkingmachines/inkling-small:free → inclusionai/ling-3.0-flash-sante:free → dots-studio/dots-3-note-preview:free → liquid/lfm-2.5-2.6b:free. Catalog/pricing/entitlement kiểm tra tại thời điểm gọi; model có thể không tồn tại hoặc bị giới hạn. Không đưa key thật vào example config.

## Migration và vận hành an toàn

Migrations checksum-tracked, thứ tự do `backend/src/db/migrate.js` quy định. Không sửa file đã apply. `9999bh_planner_decision_sets.sql` thêm decision sets, fingerprint approval, trạng thái SUPERSEDED, RLS và quyền backup; `9999bg_tenant_ai_credentials.sql` thêm credential tenant mã hóa, RLS và quyền backup. Không chuyển key environment cũ vào DB và không sửa business data. `/api/ready` trả 503 cùng danh sách khi còn migration chờ hoặc checksum drift; dịch vụ không tự áp migration. Giao diện hiển thị hướng dẫn và mã request để tránh lỗi nội bộ chung chung.

Trước activation trên DB vận hành: dừng API/watchdog để quiesce writers, giữ DB chạy; chạy `node scripts/backup-restore.mjs`, kiểm tra restore và hash các bảng cũ; diễn tập migration trên bản khôi phục. Đối chiếu lại hash bảng cũ và các trường dữ liệu NULL cần bảo toàn (gồm 28 `daily_manpower.headcount` NULL của snapshot này). Chỉ sau khi rehearsal đạt mới áp đúng migration đã duyệt vào DB vận hành, build/start rồi yêu cầu `/api/ready` trả 200. Nếu bất kỳ đối chiếu nào đổi ngoài dự kiến, dừng tại rehearsal; không restore đè DB gốc chỉ để test. Mọi bài chạy dữ liệu ghi phải dùng DB demo/scratch riêng.

```bash
systemctl --user start pmo-db.service pmo-api.service pmo-watchdog.timer
curl -fsS http://127.0.0.1:3000/api/ready
```

`/api/ready` kiểm tra DB và migration ledger; `/api/health` chỉ liveness. Sau build, smoke login, dashboard cold/warm, Trợ lý, định mức, lịch sử, Thay đổi kế hoạch, Tạm dừng/Nối lại và từng workspace. Khi truy cập qua mạng dùng HTTPS và thiết lập production auth. Nếu encryption key mất/sai thì credential tenant không giải mã được; phải khôi phục đúng master key, không âm thầm bỏ qua sang key khác.

## Kiểm thử và tạo lại gói

Business tests chỉ chạy scratch DB. `npm test` chỉ chạy một nhóm nhỏ; full runner là `scripts/run-all-e2e.mjs`, cần API/scratch env được cấu hình chính xác. Không trỏ runner vào DB client. Xem `tests/e2e/support/scratch.mjs`, gate receipts và readiness report cho cách dựng/đóng scratch. Cài browser qua `npx playwright install chromium` nếu chưa có.

`node tests/e2e/readiness-ux.mjs` tự tạo scratch, kiểm tra key encryption/RLS/audit/rollback, Settings, Assistant, VI/EN và desktop/phone. `node scripts/run-readiness-live.mjs` dùng state mới, free catalog và 32 câu SQL-oracle; không lấy lịch sử cumulative làm PASS. Chạy live tốn quota dù model free.

`python3 scripts/package-handover.py` tạo thư mục delivery với ZIP, ba tài liệu và SHA-256 receipt. Script loại private config, DB, backups, uploads, node_modules, build output và kiểm tra từng ZIP entry. Off-machine backup owner/location và recovery drill vẫn cần client xác nhận; local restore PASS không thay thế điều đó.

## Kiểm tra cài đặt sạch

`node scripts/verify-clean-install.mjs` dựng PostgreSQL tạm riêng, chạy migrations, demo seed và kiểm tra API rồi xoá cluster thử. Không dùng DB local nghiệp vụ. Bootstrap tạo role `pmo_backup` NOLOGIN nếu thiếu; người vận hành tự cấu hình quyền đăng nhập và secret cho backup, không có mật khẩu được tự tạo. Cài đặt chuẩn dùng owner `pmo_user`.

## Kiểm tra bản giải nén

Cài Chromium bằng `npx playwright install chromium` nếu máy chưa có. Chạy `npm test` để tạo cluster riêng và chạy các suite CI. Chạy trình duyệt trên build riêng bằng harness:

```bash
node scripts/with-test-db.mjs --task T900 --ui -- node tests/e2e/browser.mjs
```

Harness dựng dữ liệu test tổng hợp trên DB có nonce, chọn cổng riêng, kiểm tra /api/ready và dọn tài nguyên do nó tạo. Không đặt DATABASE_URL hoặc BASE_URL vận hành khi chạy kiểm thử.

Người đóng gói chạy `scripts/verify-handover.mjs` dưới harness để giải nén ZIP vào thư mục tạm, chạy npm ci, kiểm bootstrap rỗng, API và đăng nhập thật trên Chromium. PACKAGE_VERIFICATION.json ghi SHA-256 của đúng ZIP đã kiểm. Artifact kiểm toán và ảnh kết quả được bàn giao riêng, không nằm trong gói source.

## Cấu hình Nemotron đã chốt ngày 04/12/2026

Chat chỉ dùng `nvidia/nemotron-3.5-lightning:free` và embed chỉ dùng `nvidia/nemotron-3.5-embed-1b:free` qua OpenRouter. Không có fallback sang model khác. Setup mới không seed tuyến AI. Sau khi cấu hình key, xem trước bằng `node scripts/configure-nemotron.mjs --tenant=MA_TENANT`; chỉ thêm `--write` khi được phép thay đổi database đích. Đổi embed đánh dấu chỉ mục cũ, cần lập lại chỉ mục trên đúng database sau khi được chấp thuận.

Kiểm AI thật chỉ dùng dữ liệu tổng hợp trên scratch. Không dùng kết quả này để tự chấp thuận gửi dữ liệu khách hàng tới endpoint miễn phí. Database vận hành chưa được migrate hay đổi cấu hình trong đợt bàn giao này.
