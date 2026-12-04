# Kiểm tra UX quyền truy cập — 27/10/2026

Trạng thái: các lỗi trong phạm vi sửa lần này đã qua kiểm lại. Sản phẩm vẫn **NOT_ACCEPTED** vì thiếu corpus golden và chưa có nghiệm thu nghiệp vụ đầy đủ.

## Thay đổi đã kiểm chứng

| Phần | Hành vi sau sửa |
| --- | --- |
| Quyền SITE và admin | Chờ snapshot quyền từ API trước khi hiện form. Admin cũng phải qua snapshot quyền; lỗi tải quyền không mở form mặc định. |
| Thông báo chung | 403 hiện hướng dẫn xin quyền; 404 hiện tài nguyên không khả dụng. Giữ request ID, che thông báo kỹ thuật. Không cho thử lại vô nghĩa ở 403/404; 500 cho thử lại. |
| Đổi kế hoạch, tạm dừng | Thiếu quyền đọc thì không tải nghiệp vụ. Thiếu quyền ghi thì không hiện form tạo/sửa. Khi API từ chối, form được thay bằng thông báo. |
| Thanh toán, duyệt | Không giữ modal hoặc báo “đã xử lý hết” khi tải lỗi. Thao tác duyệt theo quyền của module; lỗi từ chối đóng modal đang thao tác. |
| Nhân lực | Lỗi hoặc thiếu quyền master data không làm hỏng phần nhân lực được phép xem. Số chưa biết hiện unavailable; liên kết catalog được ẩn khi không có quyền. |
| Định mức, danh mục | Chặn form lúc đang tải quyền hoặc chỉ có quyền đọc. 403 khi tải hoặc gửi form thay form bằng thông báo rõ ràng. |
| Cài đặt, BIM | Không biến lỗi entitlement hoặc API thành dữ liệu rỗng hay thông báo thiếu gói sai. |
| Guard lịch sử dự án | Giới hạn guard vào history, snapshots và answer-evidence. SITE được phép dùng BIM nhận 200; lịch sử vẫn trả 403 đúng quyền. |

Nguyên nhân lỗi BIM nằm ở middleware lịch sử mount tại `/api/projects/:id`: guard áp lên cả các router phía sau. Sửa phạm vi middleware giữ nguyên điều kiện quyền của lịch sử.

Harness DB cũng được sửa cho trường hợp lồng nhau: sau khi tạo và xác minh cluster riêng, gắn PGPORT của cluster con trước khi mở bootstrap pool. Guard cấm DB vận hành vẫn giữ nguyên. Hai suite bị exit 13 trước đó đã chạy lại đạt.

## Kết quả trên DB riêng

| Kiểm tra | Kết quả | Bằng chứng |
| --- | --- | --- |
| UX quyền truy cập | **27 PASS / 0 FAIL** sau chỉnh sửa cuối | `artifacts/permission-ux-2026-10-27/final-current/results.json` |
| Hồi quy liên quan | **11 suite PASS / 0 FAIL** ở kết quả mới nhất | `summary.json`, `regression.json`, `regression-recheck.json` cùng thư mục artifacts |
| Giao diện VI/EN, desktop/mobile, SITE/admin | **1414/1414 PASS**, 64 ảnh | `ui-audit.log`, thư mục `ui-audit` |
| Build | PASS, còn cảnh báo chunk | `build-final.log` |
| Lint | PASS, còn cảnh báo lint | `lint-final.log` |
| Quét target DB | **434 file, 0 vi phạm** | `guard.json` |
| Golden corpus | **BLOCKED**; runner ghi SKIP, không tính PASS | `corpus.json`, `corpus.log` |

11 suite hồi quy gồm api, payment-sla, shop-approval, schema, db-io-boundary, phase2-history, bim-intake, bim-viewer, admin-role-workflows, planner-workspace và role-state-continuation. Báo cáo đầu có 3 lỗi; báo cáo recheck lưu kết quả đạt sau sửa, không xoá lỗi cũ.

27 tình huống gồm lỗi quyền thật của SITE, API thực cho BIM và lịch sử, cùng các phản hồi 403/404/500 được chủ động chèn ở trình duyệt để kiểm tra UI. Kiểm tra này không chứng minh mọi cấu hình quyền ngoài thực tế. Các assertion kiểm form, modal, thông báo, trạng thái chờ, thử lại, quyền chỉ đọc và lỗi JavaScript. Snapshot sáu bảng nghiệp vụ trước/sau các thao tác bị từ chối phải giữ nguyên.

Lần kiểm cuối dùng manifest `artifacts/remediation/with-test-db-T859-d1b84b128a3f.json`: childStatus=0, cluster tạm được dọn, operationalTouched rỗng. UI audit dùng T857; hồi quy dùng T853/T854; kiểm corpus dùng T860. Không triển khai backend mới lên dịch vụ vận hành.

Hai ảnh cuối về SITE nhân lực và admin gửi kế hoạch bị 403 đã được mở để kiểm bằng mắt; SHA-256 và nhận xét nằm trong `visual-review.json`. 64 ảnh UI audit có kiểm tự động, chưa được kiểm bằng mắt toàn bộ trong lượt này.

Ghi chú nguồn bằng chứng: lệnh T859 dùng nhầm `--out` thay vì `--output`, nên ghi vào thư mục `before`. Kết quả nền gốc 12 FAIL/1 PASS được giữ tại `baseline-results.json`; đầu ra T859 được sao chép nguyên sang `final-current`. Không dùng ảnh trong `before` làm bằng chứng trước sửa. Đường dẫn mặc định của test nay là `latest` để tránh lặp lại.

## Phần chưa đạt hoặc chưa bao phủ

- **BLOCKED:** thiếu corpus riêng cho `p5-golden.mjs`: 6 hợp đồng AR, 72 dòng AR và snapshot dự án chuẩn liên quan. Giữ nguyên assertion; không thay bằng dữ liệu giả hoặc giảm ngưỡng.
- **Chưa nghiệm thu:** UAT với người dùng nghiệp vụ, cấu hình SSO/kênh tích hợp thực và vận hành tải thực. Lượt này không chạy lại các luồng AI provider thực; bằng chứng AI ở báo cáo trước không được tính là kết quả chạy mới.
- Đây là kiểm lại phạm vi UX và hồi quy liên quan, không phải một lần chạy mới toàn bộ inventory E2E. Kết quả full-suite cũ nằm ở `docs/READINESS_FIXES_2026-10-26.md`.
- Workspace còn thay đổi từ các lượt trước; chưa tạo bản phát hành cố định và chưa triển khai. Không kết luận sản phẩm sẵn sàng từ build hoặc các suite chọn lọc.

## Lệnh tái lập kiểm UX

```bash
node scripts/with-test-db.mjs --task T859 --ui -- node tests/e2e/permission-ux.mjs --output=artifacts/permission-ux-recheck
node scripts/with-test-db.mjs --task T857 --ui -- node tests/e2e/remediation-ui-audit.mjs --screenshots-dir=artifacts/permission-ui-recheck
```

Báo cáo máy đọc: `artifacts/permission-ux-2026-10-27/summary.json`.
