# Rà soát giao diện sản phẩm ngày 25/10/2026

Giao diện đã được tinh gọn ở điều hướng, Tiến độ, Thanh toán và Nhân lực. Avatar tài khoản ẩn khi sidebar thu gọn, hiện khi mở bằng ghim, hover, bàn phím hoặc drawer mobile. Các bảng, bộ lọc và thao tác nghiệp vụ vẫn được giữ trong các component hiện có.

## Phạm vi kiểm tra

- 52 đường dẫn, mỗi đường dẫn ở 1440 × 900 và 390 × 844, với danh tính admin của hệ thống local.
- Kiểm kê section, tiêu đề, nút, liên kết, input, select, textarea, phần mở rộng và số dòng trong DOM. Các section lồng nhau có thể cùng chứa một element; số đếm không phải số chức năng độc lập.
- Kiểm tra tab con có `role="tab"`, trạng thái sidebar, Nhật ký trong HQ, mở/đóng công cụ tiến độ và phải thu, hình học biểu đồ, mã định danh trên bảng, chuyển ngôn ngữ và nền tối.
- Đọc dữ liệu từ API local. Chặn thao tác ghi và lời gọi mô hình trong trình duyệt rà soát. Vé SSE dùng giá trị kiểm thử và không mở kết nối SSE thật.
- Mở ảnh chụp và các bảng ảnh desktop/mobile để đánh giá mật độ nội dung. Ảnh mặc định không đại diện cho mọi modal, mọi quyền hoặc mọi trạng thái dữ liệu.

Lượt kiểm kê cuối ghi nhận 104 giao diện theo kích thước, 452 section snapshot, 2.025 element snapshot và 18 trạng thái tab con. Không ghi nhận lỗi JavaScript, lỗi API hoặc tràn ngang toàn trang trong 52 đường dẫn được kiểm tra.

## Đánh giá từng khu vực

| Khu vực | Section và element chính | Đánh giá và thay đổi |
| --- | --- | --- |
| Khung chung | Thương hiệu, sidebar 10 nhóm, badge, bộ chọn dự án, breadcrumb, ngôn ngữ, theme, chuông, tài khoản | Giữ một sidebar. Ẩn avatar ở rail. Mục đang chọn tính theo workspace thay vì URL của tab được nhớ. Danh sách chính cuộn được trên màn thấp; Dữ liệu và Cài đặt vẫn nằm cuối menu. |
| Sidebar mobile | Nút mở, drawer, nhãn, tài khoản, nút đóng, backdrop, Escape | Drawer giới hạn tối đa 280px và chừa vùng backdrop. Sửa CSS làm nút đóng bị ẩn do độ ưu tiên selector. Kiểm tra avatar và vị trí drawer sau khi hoàn tất chuyển động. |
| Trung tâm điều khiển | Trạng thái dự án, bốn trụ cột, số liệu, đồ thị, việc cần xử lý, S-curve, tổng hợp tuần, quyết định, báo cáo bổ sung | Giữ thứ tự và các đường dẫn đến dữ liệu/nguồn. Sửa biểu đồ dùng chung khi chỉ có một nhóm dữ liệu. Không cắt thông tin nguồn hoặc diễn giải thiếu dữ liệu để làm giao diện ngắn hơn. |
| Cảnh báo và Sự cố | KPI, nhóm cảnh báo, mức độ, tuổi quá hạn, tìm kiếm, bảng, phân trang; sự cố có người phụ trách và tạo mới | Bỏ CSS ép bốn KPI cảnh báo thành một cột trên desktop. Mobile vẫn hai cột. Giữ lọc, deep-link và tổng số từ máy chủ. |
| Tiến độ | Tab kế hoạch, nhân lực, nhật ký, QA/QC; bộ lọc, KPI, công cụ liên kết/nén, bảng hạng mục, chi tiết | Thu nhóm Liên kết & Nén tiến độ mặc định để bảng hạng mục xuất hiện sớm. Người dùng vẫn mở được ngày đích, quan hệ phụ thuộc, kịch bản và các thao tác hiện có. |
| Nhật ký | Ngày, thời tiết, ghi chú; dữ liệu báo cáo, nhân lực, ảnh tùy trạng thái | Tab và liên kết từ kho dữ liệu đi tới `/hq/daily-report`, giữ shell HQ và dự án. Giao diện hiện trường vẫn có `/field/daily-report` riêng. |
| Nhân lực | KPI, công nhân, nhà thầu phụ, nhà cung cấp, kế hoạch, năng suất, định mức, danh mục | Đưa Định mức và Danh mục vào vùng thao tác đầu trang, bỏ hàng nút rời. Liên kết Danh mục giữ query dự án. Các tab và form định mức vẫn tồn tại. |
| QA/QC | KPI, bộ lọc, form thêm, bảng kiểm tra, thao tác kết quả | Giữ các phần có mục đích riêng. Không gộp form ghi với bộ lọc đọc dữ liệu. |
| Bản vẽ shop | Bộ lọc, tìm kiếm, KPI, biểu đồ trạng thái, bảng, sửa đổi, as-built | Sửa vòng tròn biến mất khi 100% bản vẽ cùng trạng thái. Mã trong bảng không xuống từng từ trên mobile; bảng vẫn cuộn ngang để xem đủ cột. |
| Vật tư | Bộ lọc, KPI, biểu đồ, bảng, thêm và chuyển bước | Dùng cùng bản sửa biểu đồ và mã định danh. Giữ các bước nghiệp vụ và gate hiện có. |
| Thanh toán | Bộ lọc, KPI, phải thu, hàng đợi thanh toán, chi tiết hợp đồng, sổ, ERP | Thu phần phải thu mặc định, giữ tổng ngay trên summary. Bảng hợp đồng, bảng chứng từ và chọn sheet mở lại được. Hàng đợi thanh toán xuất hiện sớm hơn. |
| Trợ lý AI | Hỏi đáp, ví dụ, kết quả, nguồn, đề xuất, cập nhật tiến độ | Giữ ba tab theo công việc và phần thông tin kỹ thuật có thể mở rộng. Chỉ kiểm tra giao diện và chuyển tab, không gọi mô hình hoặc quyết định đề xuất. |
| Kế hoạch và Quyết định | Các bước lập phương án, phạm vi tạm dừng, lịch sử, phê duyệt nghiệp vụ và phương án | Giữ quy trình theo bước, không ẩn điều kiện quyết định. Sửa sidebar để các tab con luôn thuộc nhóm Kế hoạch & Quyết định. |
| Dữ liệu | Hub 13 bộ dữ liệu; tìm kiếm, lọc, tổng số, bảng, phân trang, xuất, mở công việc | Giữ tách biệt bảng tra cứu và màn thực hiện công việc. Rà soát cả 13 trang bảng. Chỉnh liên kết Nhật ký để giữ ngữ cảnh HQ. |
| Nhập liệu, ánh xạ, BIM, đúng hạn | Review file, CSV ánh xạ, thư viện mô hình, chỉ số đúng hạn và phân nhóm | Giữ thành màn chuyên biệt. Không thêm các công cụ này vào sidebar chính. Kiểm tra trạng thái có dữ liệu/rỗng thực tế trong lượt đọc. |
| Cài đặt | Mô hình AI, lịch làm việc, năng suất, quy tắc duyệt, người dùng, danh mục, thông báo, audit, tổng quan hệ thống, bảo mật, sao lưu, vận hành, riêng tư | Rà soát 13 trang. Giữ cấu trúc menu desktop và select trên mobile. Các form quản trị cần đủ trường; không xóa chỉ để giảm chiều dài trang. |
| Hiện trường | Trang chủ, tiến độ ngày, báo cáo, vật tư, nhân lực, sự cố/ảnh, đồng bộ | Rà soát 7 trang, giữ các biểu mẫu một cột và nút thao tác chính trên điện thoại. Không thay đổi hàng đợi offline hoặc cơ chế xử lý xung đột. |

## Bằng chứng có thể chạy lại

Script: `scripts/review-product-sections.mjs`.

```sh
BASE_URL=http://127.0.0.1:5181 REVIEW_OUTPUT=artifacts/product-sections-complete node scripts/review-product-sections.mjs
```

Frontend ở địa chỉ này phải đang phục vụ source hiện tại và proxy tới API local. Script đọc cấu hình kết nối từ file local đã bị loại khỏi Git, không in token hoặc cấu hình đó ra báo cáo.

Kết quả:

- `artifacts/product-sections-before/`: ảnh trước sửa và ca tái hiện avatar vẫn xuất hiện khi thu gọn.
- `artifacts/product-sections-complete/review.json`: kết quả toàn bộ đường dẫn và trạng thái tab sau sửa.
- `artifacts/product-sections-complete/summary.json`: tổng hợp kiểm tra ban đầu và lượt kiểm tra lại, giữ nguyên bằng chứng gốc. Lượt toàn bộ đạt 249/250; một assertion tab Phê duyệt đọc trước lúc React Router cập nhật trạng thái. Sau khi script chờ `aria-selected=true`, kiểm tra lại trang Phê duyệt đạt 24/24, không cần sửa code sản phẩm cho trường hợp này. Kết quả tổng hợp PASS.
- `artifacts/product-sections-approval/review.json`: bằng chứng kiểm tra lại tab Phê duyệt ở cả hai kích thước.
- `artifacts/product-sections-complete/inventory.md`: bảng section và element theo từng đường dẫn, từng kích thước.
- `artifacts/product-sections-final/review.json`: kiểm tra tập trung 6 màn, đạt 62/62 tiêu chí.
- `artifacts/product-sections-production/review.json`: kiểm tra bundle build đang phục vụ tại cổng 3000, 5 màn thay đổi, đạt 58/58 tiêu chí.
- `tests/e2e/remediation-T19.mjs`: kiểm tra hồi quy cấu trúc sidebar và build. Cập nhật assertion mobile cũ vì `position: static` vốn bị CSS `position: fixed !important` ghi đè; kiểm tra mới bám chiều rộng và nút đóng. Hành vi thực tế được kiểm tra riêng trong script trình duyệt.

`npm run build` và lint frontend chạy thành công. Build còn cảnh báo kích thước bundle và import động không tách chunk; lint còn cảnh báo hook/biến trong code hiện có. Đây không phải nghiệm thu hiệu năng hoặc toàn bộ nghiệp vụ.

## Phần còn cần kiểm tra riêng

- Một số màn còn nhãn trạng thái tiếng Anh và thông tin kỹ thuật trong giao diện tiếng Việt. Lượt này giữ nguyên quy tắc nghiệp vụ, chưa chuẩn hóa toàn bộ nội dung dịch.
- Bảng nhiều cột vẫn cần cuộn ngang trên điện thoại. Mã được giữ một dòng để đọc được đầy đủ thay vì bẻ thành hàng rất cao.
- Chưa chạy từng thao tác ghi, từng modal, mọi vai trò hoặc mọi trạng thái rỗng/lỗi/mạng chậm. Đặc biệt chưa nghiệm thu AI live, upload/commit, phê duyệt, thanh toán, backup/restore hay đồng bộ offline.

Các thay đổi chưa commit có sẵn trước lượt làm việc được giữ nguyên. Lượt này không commit hoặc push.
