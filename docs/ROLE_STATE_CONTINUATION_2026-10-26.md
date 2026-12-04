# Kiểm tra bổ sung theo vai trò và trạng thái

Đợt này bổ sung phần chưa được bao phủ trong [đợt trước](ROLE_FUNCTION_AUDIT_2026-10-25.md), tập trung vào admin, đề xuất AI, nghiệm thu và cấu hình. Không cộng lại 49 trường hợp cũ vào số kiểm tra mới.

## Kết quả cuối

- **35/35 kịch bản bổ sung** đạt, lấy kết quả cuối của từng ID qua các lượt sửa và chạy lại.
- **11/11 suite hồi quy** đạt: assistant workspace, approval chains, health thresholds, master data CRUD, QA inspections, AI progress proposals/concurrency, phase 3/4 UI, authorization matrix và cross-tenant guard.
- **4/4 bước của luồng AI thực tế** đạt trong lượt chạy lại: tạo hai nháp SLA bằng model, từ chối quyền PM, admin duyệt qua modal, CEO bỏ nháp qua modal.
- Build frontend và lint frontend/backend hoàn tất exit 0; backend kiểm tra cú pháp 171 tệp. Vẫn còn cảnh báo lint và kích thước bundle hiện hữu.
- Dịch vụ local đã nạp bản sửa. Kiểm tra vận hành dùng SQL READ ONLY, chặn mutation trong trình duyệt. Bằng chứng cuối: [summary.json](../artifacts/role-states/summary.json).

## Lỗi đã sửa và kiểm tra lại

| Lỗi | Sửa | Bằng chứng |
| --- | --- | --- |
| Đề xuất tiến độ đã duyệt biến mất sau reload nên không mở lại để hoàn tác | Thêm bộ lọc đang chờ/đã duyệt/đã bỏ ở tab tiến độ; dùng endpoint trạng thái có sẵn | Admin duyệt 40% → 65%, reload, mở lịch sử đã duyệt và hoàn tác về 40%; SQL đối chiếu |
| Đề xuất thiếu thông tin vẫn có nút duyệt, luôn bị backend từ chối | Chỉ cho duyệt progress proposal có lifecycle `proposed`; hiển thị trường còn thiếu | Kiểm tra nút và lifecycle trong inbox |
| Nghiệm thu PASSED có nút FAILED dù API chỉ cho quay về OPEN | Chỉ hiện nút không đạt khi đang OPEN | Admin/PM/SITE/technical chạy OPEN → FAILED → OPEN → PASSED → OPEN, xác nhận SQL từng bước |
| Accounting thấy nút thêm/sửa/ẩn danh mục dù chỉ đọc | Dùng ma trận quyền cho danh sách và trang chỉnh sửa trực tiếp; vẫn giữ bộ lọc bản ghi đã ẩn | UI và POST/PATCH/DELETE/restore đều từ chối; dữ liệu không đổi |
| CEO, PMO và các vai trò chỉ đọc thấy form ghi ngày nghỉ | Giao diện kết hợp quyền schedule.write với nhóm vai trò endpoint cho phép | Kiểm tra admin ghi được; CEO/PMO/procurement/accounting không có form ghi và POST trả 403 |
| PMO/procurement có quyền ghi danh mục nhưng ẩn bản ghi luôn 403 | Bổ sung DELETE vào quy tắc master_data.write đang thiếu; không đổi cơ chế fail-closed | Đỏ trước sửa, xanh sau sửa cho hai vai trò; accounting vẫn 403; bản ghi tenant khác 404 và không đổi |
| Inbox nói duyệt phương án lịch không đổi kế hoạch nhưng backend thực sự áp dụng lịch | Sửa mô tả, nhãn hành động và modal riêng cho phương án lịch/tiến độ | Admin và CEO thấy đúng tác động đổi ngày kế hoạch; chưa nhập lý do không xác nhận được; Escape giữ pending |

Các bước tạo/apply/rollback progress proposal dùng bộ phân tích có quy tắc của sản phẩm, không gọi model. Bằng chứng AI thật được tách riêng ở phần dưới.

## Phần đã mở rộng bao phủ

Tám vai trò: admin, CEO, PM, PMO, SITE, technical, procurement và accounting.

- Mỗi vai trò kiểm tra quyền và trạng thái nghiệm thu; vai trò được ghi thực hiện chuyển trạng thái qua UI, vai trò chỉ đọc bị từ chối trực tiếp qua API.
- Mỗi vai trò kiểm tra quyền duyệt nháp chung, quyền bỏ phương án lịch, hủy modal không ghi, bỏ nháp thành công và thao tác lặp trả 409.
- Admin kiểm tra gán/xóa bộ phận người dùng; tạo/sửa/xóa mềm/khôi phục danh mục; xóa rỗng trường tùy chọn thật sự lưu NULL; thêm/xóa ngày nghỉ và bảo vệ ngày nghỉ global.
- Admin kiểm tra thêm cấp CEO vào chuỗi phê duyệt, lưu và hủy/xác nhận xóa; ngưỡng cảnh báo trống không phát request ghi, ngưỡng hợp lệ lưu đúng.
- PMO/procurement kiểm tra ẩn/khôi phục danh mục, gồm thử tác động lên tenant khác.

Các testcase, oracle SQL và câu lệnh chạy lại nằm trong [role-state-continuation.mjs](../tests/e2e/role-state-continuation.mjs). Chạy dưới harness có nonce riêng:

```bash
node scripts/with-test-db.mjs --task T99 --ui -- node tests/e2e/role-state-continuation.mjs --output=artifacts/role-states/new-run
```

## AI thực tế

Hai lượt chạy giữ nguyên receipt riêng. Mỗi lượt model `dots-studio/dots-3-note-preview:free` tạo hai nháp từ hai submittal tổng hợp quá hạn hai ngày. Có generation ID, provider báo cost 0 cho từng lần hoàn tất. Tổng cộng bốn lần sinh thành công qua hai lượt; giữ cả lỗi model không khả dụng và lỗi provider trước fallback.

Lượt đầu tạo model thành công nhưng kiểm tra UI bị sidebar hover che nút. Đây là lỗi điều kiện kiểm tra: con trỏ mặc định nằm trên sidebar kích hoạt cơ chế mở khi rê chuột. Đã chuyển con trỏ ra vùng nội dung trước thao tác và chạy lại; không tắt hành vi hover của sản phẩm.

Lượt cuối xác minh:

1. Hai nháp giữ `pending`, chưa gửi thông báo.
2. PM không thấy nút duyệt và API duyệt trả 403.
3. Admin mở modal: lý do trống khóa xác nhận; Escape không gửi. Sau khi nhập lý do và duyệt, chỉ một thông báo **in-app** được tạo. Duyệt lặp trả 409 và không tạo thêm thông báo.
4. CEO bỏ nháp thứ hai qua modal; số thông báo giữ nguyên. Hai nháp kết thúc lần lượt `approved` và `dismissed`; cả hai submittal giữ `SUBMITTED`.

Không cấp cấu hình SMTP/Zalo cho server scratch. Không gửi email/tin nhắn bên ngoài. [Receipt cuối và telemetry](../artifacts/role-states/live-decisions-recheck/results.json), [receipt đầu giữ nguyên](../artifacts/role-states/live-decisions/results.json), [script chạy lại](../tests/e2e/live-role-decisions.mjs).

## Rà soát phần dư thừa

- Sửa tiêu đề khu lọc QA, vốn lặp tiêu đề tạo nghiệm thu và khiến trang có hai khu cùng tên.
- Bỏ các nút không thể thực thi theo quyền hoặc trạng thái, thay thông tin thiếu bằng lời giải thích tại chỗ.
- Bỏ prop và biến chọn dự án không dùng trong Assistant; tiếp tục dùng project selection chung.
- Phần Control Center đã tinh gọn ở đợt trước được kiểm tra lại trên bản đang phục vụ: vẫn chỉ bốn trụ cột, một nhóm phân tích/lịch sử đóng sẵn và avatar ẩn khi sidebar thu gọn.
- Giữ nút làm mới ở trang danh mục chỉ đọc. Một khẳng định kiểm tra ban đầu đã bắt nhầm nút này là thao tác ghi; đã sửa oracle, không xóa chức năng làm mới.

## Cách đọc kết quả và giới hạn

[Chỉ mục kết quả](../artifacts/role-states/summary.json) giữ nguồn của từng testcase và manifest DB. Các thư mục `before`, `state-before`, `catalog-before`, `soft-delete-before` giữ lỗi trước sửa; `final`, `soft-delete-after`, `final-admin` giữ các kết quả cuối. Log nằm ở `artifacts/role-states/runs/`.

Kiểm thử ghi chỉ dùng cluster/server scratch, app role không superuser; manifest ghi `cleanup.operationalTouched=[]`. Build frontend và restart dịch vụ local là thao tác cập nhật bản đang phục vụ; kiểm tra dữ liệu vận hành chỉ đọc.

35 trường hợp mới không đại diện cho mọi tổ hợp nút × vai trò × trạng thái trong toàn repo. Chưa chạy toàn bộ e2e hoặc nghiệm thu mọi dịch vụ ngoài. AI thành công ở các mẫu tổng hợp này không chứng minh mọi model/provider ổn định. Không commit hoặc push trong đợt này.
