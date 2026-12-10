# Gửi luật sư rà soát mẫu biểu pháp lý (P0-1) — gói hồ sơ gửi kèm

Trạng thái: **CHỜ VĂN BẢN LUẬT SƯ** (quyết định D3 = (b): rà toàn bộ trước khi phát hành).
Tài liệu này là danh mục việc gửi luật sư, không phải nội dung pháp lý. Hệ thống đã có
khung dữ liệu `legal_templates` (migration `9999cp`): mỗi mẫu có `code`, `version`,
`effective_from/to`, `regime` (`pre_2026_07` / `post_2026_07`), biến thay thế, văn bản
quy phạm (`source_ref`) và `lawyer_opinion_ref` — mẫu chỉ phát hành (`ACTIVE`) khi có
tham chiếu văn bản ý kiến luật sư. Luật sư trả văn bản theo từng mẫu; đội kỹ thuật nạp
văn bản đó vào trường `lawyer_opinion_ref`, không tự suy diễn nội dung.

## 1. Bối cảnh cần luật sư xác nhận

- Hai chế độ song song theo mốc **01/7/2026** (các nghị định 207/210/217-2026):
  hợp đồng ký trước mốc áp luật cũ (`pre_2026_07`), từ mốc áp luật mới
  (`post_2026_07`) — kể cả trong cùng một dự án có hợp đồng hai phía mốc.
  Cần xác nhận: mốc phân định tính theo ngày ký hợp đồng, và văn bản áp dụng
  là bản tại thời điểm ký hay thời điểm phát sinh nghĩa vụ thanh toán.
- Trần tạm ứng và hạn thanh toán 14 ngày làm việc đã được hiện thực bằng số
  học trong hệ thống (P0-2); mẫu biểu phải dùng đúng hai con số này theo regime.

## 2. Danh mục mẫu cần rà soát (đề xuất `code`)

| Code đề xuất | Nội dung mẫu | Regime cần riêng |
|---|---|---|
| `payment_request` | Hồ sơ đề nghị thanh toán (AB) + danh mục chứng từ kèm theo | pre / post |
| `advance_request` | Đề nghị tạm ứng kèm biểu bảo lãnh tạm ứng | pre / post |
| `retention_release` | Đề nghị giải phóng tiền giữ lại/bảo lãnh bảo hành | pre / post |
| `completion_minutes` | Biên bản nghiệm thu khối lượng hoàn thành | pre / post |
| `correspondence_letter` | Đầu trang văn bản đi/đến của sổ văn bản (dòng "Luật áp dụng" đã in trên bản in) | pre / post |

Danh mục này là đề xuất của đội sản phẩm; luật sư chốt danh mục chính xác,
tên mẫu và trường biến bắt buộc cho từng mẫu.

## 3. Câu hỏi cần văn bản trả lời

1. Mốc 01/7/2026 phân định theo ngày ký, ngày hiệu lực hợp đồng, hay thời điểm
   phát sinh quyền thanh toán? Trường hợp chuyển tiếp khi nghị định sửa đổi?
2. Mỗi mẫu trên: bắt buộc những trường/biến nào; chữ nào không được thay đổi
   (điều khoản nguyên văn), chữ nào được cấu hình theo doanh nghiệp?
3. Ký số/chữ ký tươi, con dấu, và giá trị điện tử của bản in từ hệ thống:
   điều kiện để bản in điện tử có giá trị tương đương văn bản giấy?
4. Câu chữ hợp đồng với khách hàng về nghĩa vụ cập nhật mẫu khi có văn bản mới:
   đề xuất "cập nhật trong 15 ngày làm việc kể từ khi có văn bản mới" — có phù hợp
   quy định về thời điểm áp dụng văn bản mới không?
5. Lưu trữ phiên bản: khi mẫu mới phát hành, hồ sơ cũ in lại phải giữ nguyên
   mẫu tại thời điểm phát sinh — hệ thống đã thiết kế như vậy (version +
   effective_from/to); có yêu cầu lưu trữ bổ sung không?

## 4. Đầu mối và hạn (người dùng điền)

- Luật sư phụ trách: ______ (họ tên, công ty luật, email/số điện thoại)
- Ngày gửi gói này: ______
- Ngày hẹn trả văn bản: ______ (mốc phát hành P0-1 phụ thuộc ngày này)
- Hình thức trả: văn bản có chữ ký, ghi rõ từng `code` mẫu được chấp thuận
  kèm số hiệu phiên bản → nạp vào `lawyer_opinion_ref`.

## 5. Phần kỹ thuật đã sẵn sàng chờ văn bản

- Bảng `legal_templates` + API quản lý (tạo nháp, duyệt, phát hành có cổng
  `lawyer_opinion_ref`), phân giải mẫu theo dự án/hợp đồng, dòng
  "Luật áp dụng" trên bản in văn bản. Chưa có nội dung mẫu nào được phát hành
  trước văn bản luật sư — đúng cổng D3 = (b).
