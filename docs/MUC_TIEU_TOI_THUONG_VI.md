# Mục tiêu tối thượng

Cho CEO/HĐQT **một bức tranh điều hành duy nhất của toàn danh mục**: dự án nào
chậm, chậm ở đâu, vì sao, ai giữ việc. Thiệt hại lớn — chậm tiến độ, vượt giá,
tranh chấp, thầu phụ dừng việc vì chậm tiền — đều từ một gốc: **thông tin đến
chậm hơn vấn đề**. Hệ thống đảo ngược điều đó.

## Bốn trụ cột trên một nền tảng dữ liệu tổng quát

Shopdrawing/BPTC; vật tư trình duyệt→nhập kho; nhân lực/máy/khối lượng; thanh
toán — nối thành vòng có cổng: bản vẽ duyệt mới trình vật tư và thi công; vật
tư đủ mới huy động hiệu quả; nghiệm thu xong mới thanh toán; tiền về nuôi đợt
vật tư sau. Nhập một lần tại nguồn; mọi tổng tính từ gốc và truy được chứng từ
— không nhập số tổng, không cộng gộp hai nguồn, chưa có dữ liệu thì nói chưa có.

Bốn trụ là hiện thực đầu tiên của nền tảng rộng hơn: **dữ liệu nào cũng nạp
vào được** (Excel, CSV, ZIP, BIM, app nghiệp vụ ngoài) qua sổ ingest truy vết
tới từng dòng, xử lý thành đối tượng có quan hệ, trình bày bằng một bộ lọc
dùng chung. Phần thiếu chỉ rõ nguồn phải bổ sung. Nghiệp vụ sâu ở app chuyên
dụng bên ngoài — hệ thống này là lớp tích hợp, điều hành và trí tuệ ở trên.

## Một phòng điều hành, không phải trang báo cáo

Một màn hình duy nhất: danh mục và dự án là đối tượng sống; mặt bằng theo zone,
Gantt/lookahead, đồ thị nguyên nhân, hộp thư nghĩa vụ là các cách nhìn của cùng
tập đối tượng đã lọc — chọn ở một bề mặt, các bề mặt còn lại hẹp theo; bấm đâu
cũng xuống đúng bản ghi gốc trong tối đa hai cú bấm. Độ tươi và phần thiếu hiện
công khai; màn sống tách snapshot đã gửi; mô phỏng ghi nhãn mô phỏng; quyền xem
theo vai trò.

## AI lên kế hoạch tăng tốc — người duyệt cuối cùng

Khi chậm, AI đọc toàn bộ đã thu (hồ sơ trả bản vẽ, lead time/tồn kho, nhân lực/
năng suất, khối lượng nghiệm thu, dòng tiền/công nợ) và lên kế hoạch: rút bao
nhiêu ngày, bằng cách nào, tác động các trụ còn lại và chi phí ra sao.

- Engine xác định sinh phương án; AI chỉ xếp hạng/diễn đạt, kèm bằng chứng bấm
  được tới đúng bản ghi gây chậm. Không bịa số.
- Sandbox cạnh phương án gốc: không ghi đè sự thật, không đổi phụ thuộc giữa
  chừng, nền dịch chuyển thì cảnh báo trước hợp nhất.
- Duyệt rồi mới áp dụng; người đề xuất không tự duyệt bước cuối; đề xuất →
  duyệt → áp dụng/hoàn tác đều ghi vết. Tắt AI vẫn trả lời/mô phỏng xác định.

## Dừng thi công vẫn không mất mạch

Dừng: đóng băng truy vết — xong gì, dở gì, tồn, công nợ, hồ sơ chờ và ai giữ;
đồng hồ nghĩa vụ (bảo lãnh, thanh toán, hạn hợp đồng, giữ lại) vẫn chạy trên
danh mục. Đóng dự án còn nghĩa vụ treo phải qua chốt, vượt chốt cần lý do ghi
vết; nghĩa vụ của dự án đã đóng vẫn hiện để xử lý. Quay lại: đúng điểm dừng theo
baseline đã lưu, tiến độ ngang như trước hoãn.

## Nguyên tắc và quyết định đã chốt

1. **Sự thật từ hiện trường/hệ thống nguồn** — mọi chữ số truy được về chứng từ.
2. **Đổi kế hoạch phải qua phê duyệt và ghi vết** — AI đề xuất, người quyết;
   importer không tự ghi tiền đã trả, thành đối soát tay.
3. **Luật là dữ liệu cấu hình** — hai chế độ theo thời điểm ký chạy song song;
   mẫu biểu có phiên bản, phát hành sau văn bản luật sư; trần tạm ứng, hạn thanh
   toán (ngày làm việc, neo mốc nộp hồ sơ), giữ lại sửa được khi văn bản đổi.

Đã chốt: bán cho cả chủ đầu tư và nhà thầu; giá theo số dự án, người dùng không
giới hạn; AI hẹp có trích dẫn và bộ kiểm định; cộng tác viên ngoài miễn phí
nhưng có hạn, đúng phạm vi được mời. AI chỉ đọc trong quyền người hỏi, đầu ra
không tự nâng quyền.

## Thành công đo bằng gì

Không đo bằng tính năng hay biểu đồ đẹp: **thời gian từ khi vấn đề phát sinh đến
khi người có quyền thấy và hành động được rút ngắn rõ rệt**, và **giao ban không
còn trình bày số liệu — chỉ bàn quyết định**. Còn mở: mẫu biểu chờ văn bản luật
sư (khung/cổng đã sẵn), thước đo thực địa chờ khách thật. Phần còn lại chứng
minh bằng vòng chạy thật: nạp bất kỳ → xử lý truy vết → trực quan điều hành →
AI đề xuất có bằng chứng → duyệt → áp dụng → truy ngược chứng từ gốc, trên dữ
liệu giả lập minh bạch.
