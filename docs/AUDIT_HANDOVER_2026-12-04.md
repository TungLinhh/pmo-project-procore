# Bàn giao đợt sửa lỗi ngày 04/12/2026

Bản này mô tả các thay đổi của đợt rà soát. Kết quả từng bài kiểm nằm trong
[`summary.json`](../artifacts/audit-2026-12-04/summary.json). Chạy lại lệnh sau để
tổng hợp từ các biên nhận gốc, không cộng một bài nhiều lần:

```bash
node artifacts/audit-2026-12-04/summarize.mjs
```

Lệnh tổng hợp dùng workspace có các biên nhận gốc. ZIP sản phẩm chỉ chứa mã nguồn,
test và tài liệu, không mang theo kho ảnh và artifact lịch sử. Báo cáo và receipt
xác minh ZIP được cung cấp riêng trong thư mục bàn giao cuối.

## Các lỗi đã sửa

| Nhóm | Lỗi và thay đổi | Bằng chứng chính |
|---|---|---|
| Tài khoản | Setup MFA không còn tắt factor đang bật. Bật MFA kiểm đúng secret đã xác thực. Login tôn trọng tenant được chọn. Refresh trả đầy đủ trạng thái tài khoản. | `auth-account-state.mjs` |
| Phiên | Xoay refresh và đăng xuất toàn bộ dùng transaction và cùng thứ tự khoá, tránh tạo phiên thay thế sau khi đã thu hồi. | `refresh-logout-race.mjs`, `refresh-reuse.mjs` |
| Kho và mua hàng | Kiểm project của warehouse và BOQ liên kết. Khoá chứng từ trong giao dịch. Chặn hai PO cùng lấy một MR, sửa chứng từ sau phát hành, và đua xuất kho với huỷ GRN. | `workflow-integrity.mjs`, `procurement.mjs` |
| Hồ sơ và chất lượng | Sửa lỗi duplicate review làm hỏng response. Kiểm liên kết work item và số cấp duyệt. Đóng NCR và sửa action dùng cùng khoá. Không ghi audit cho thao tác CAS thất bại. | `workflow-integrity.mjs`, `submittals.mjs`, `quality.mjs` |
| Giao diện nhập liệu | Lưu thất bại giữ nội dung form. Nhập 1% gửi 0.01. Đổi zone bỏ lựa chọn cũ. Ghi chú offline được giữ trong audit. | `frontend-form-recovery.mjs`, `field-progress-ui.mjs`, `sync-notes.mjs` |
| Dữ liệu offline | Mỗi bản ghi có storage key riêng theo tenant và user. Flush không ghi đè bản mới, không gửi dưới tài khoản khác. Queue cũ chưa rõ chủ được giữ lại. Lỗi quota được báo cho người dùng. | `frontend-transport.mjs` |
| Transport | Không khôi phục token sau logout hoặc phát lại request của tài khoản cũ bằng phiên mới. | `frontend-transport.mjs` |
| Dashboard và S-curve | Giữ ngày theo lịch địa phương. Giá trị nhận hàng tính theo từng GRN đã ghi sổ. Không nhân đôi BOQ có nhiều activity. Khối lượng VERIFIED một phần vào đường thực tế, có trần hợp đồng. Trọng số VALUE hoặc DURATION thống nhất với progress summary. | `control-curves-regressions.mjs`, `control-v2.mjs` |
| Nén lịch | Trừ ngày nghỉ khỏi ngân sách thời lượng, tính ngày nghỉ trùng một lần, giữ đủ lịch nghỉ thay vì cắt ở mười khoảng. | `schedule-calendar-budget.mjs`, `concurrency.mjs`, `cpm.mjs` |
| Health | Lưu ngưỡng `ncr_open` lấy direction từ `THRESHOLDS`, không còn 500 vì thiếu direction. | 35 ca `role-state-continuation.mjs`, kiểm dữ liệu đã lưu |
| Phân trang | Tôn trọng offset ở daily reports, work items, contracts, invoices, payments và notifications. Xoá ba GET handler trùng che mất route chính. | `pagination-offsets.mjs` |
| Ảnh nhật ký | SQL rollback không xoá content-addressed file đang được báo cáo khác tham chiếu. GC xử lý file không còn tham chiếu. | `daily-photo-dedupe.mjs` |
| Xử lý lỗi async | Bảo vệ cả router được import trước lúc cài safety net, nested router và router mới. Bỏ danh sách router viết tay dễ thiếu. | `async-router-safety.mjs` |
| Import và đối soát | Dừng header band trước dòng dữ liệu, tránh tên supplier làm mất hai dòng đầu. CLI nhận `--source-root`. Fixture synthetic chạy parse, commit và compare thật; đổi DB có chủ ý bị báo lệch. | `reconcile-values.mjs`, `step1-05-sp-ap.mjs`, `step1-06-bte-dashboard.mjs` |
| Harness | Server phục vụ đúng frontend vừa build trong thư mục tạm. Chọn cổng ngoài vùng ephemeral của máy. Loại `git stash/pop` khỏi phép thử trên workspace đang sửa. | `frontend-build-isolation.mjs`, các biên nhận harness |
| Bài kiểm cũ | Tự dựng tenant, account, membership, project, zone, ngày và workbook. Thay regex nhãn cũ bằng hợp đồng hiện hành và oracle dữ liệu. Không khôi phục demo hoặc dữ liệu khách hàng. | Các report `remediation-*`, `remaining-*` |

## Cách đọc kết quả

- `PASS` là bài đã thực thi thành công. Một bài chạy lại chỉ có một kết quả hiện hành.
- `FAIL` vẫn giữ nguyên trong biên nhận gốc. Report mới hơn thay kết quả trong bản tổng hợp.
- `SKIP` và `not_covered` không được tính là PASS.
- Dòng `UNVERIFIED` về pixel hoặc runtime trong một test kiểm source không phải bằng chứng trình duyệt. Các bài Playwright có biên nhận riêng.
- `final-ci-after.log` ghi bộ CI chín suite. `final-lint.log` ghi lỗi và cảnh báo lint, không gộp cảnh báo thành lỗi.

## Những phần không được coi là đã nghiệm thu

Các lời gọi provider AI thật cần cấu hình và lượt chạy thật. Mock không thay bằng
chứng nhận provider. Các bài cần workbook khách hàng hoặc snapshot private không
được khôi phục dữ liệu vào repo để làm xanh.

Phép so trước và sau xoá CSS lịch sử thiếu bản CSS gốc trong HEAD. Không thể tạo
lại bằng chứng đó bằng một ảnh mới. Cửa nghiệm thu lịch sử còn yêu cầu các biên
nhận ảnh, full-suite không có bài bỏ qua và manifest khớp gói. Chỉ đánh dấu ACCEPTED
khi các điều kiện thực sự được đáp ứng. Các lý do NOT_ACCEPTED phải nằm trong báo cáo.

Đợt này kiểm trên cluster, database, uploads và frontend build riêng. Chưa có
nghiệm thu triển khai production, TLS, backup restore trên production hoặc các
quyết định nghiệp vụ chưa ký trong `DATA_DECISIONS_REQUIRED.md`.

## Trạng thái mã nguồn

Giữ nguyên các thay đổi chưa commit có trước đợt rà soát. Không commit, push hay
triển khai thay người dùng. Không khôi phục seed demo, không đưa `.env`, uploads,
database hoặc hồ sơ khách hàng vào gói bàn giao. Gói chỉ được gọi là đã xác minh
khi receipt có SHA-256 của chính ZIP đã giải nén và chạy kiểm tra.
