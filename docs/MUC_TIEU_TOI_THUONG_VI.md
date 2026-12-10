# Mục tiêu tối thượng

Cho CEO/HĐQT **một bức tranh điều hành duy nhất của toàn danh mục**: nhìn vào là
thấy dự án nào chậm, chậm ở đâu, vì sao, ai giữ việc. Gốc rễ mọi thiệt hại lớn —
chậm tiến độ, vượt giá, tranh chấp, thầu phụ dừng việc vì chậm tiền — là **thông
tin đến chậm hơn vấn đề** (Excel, email, chat, báo cáo miệng, tổng hợp tay chậm
vài ngày). Hệ thống đảo ngược thứ tự đó.

## Nền tảng dữ liệu, bốn trụ cột

Bốn trụ cột — shopdrawing/BPTC; vật tư từ trình duyệt đến nhập kho; nhân lực, máy
và khối lượng thi công; thanh toán — nối thành vòng sống có cổng: bản vẽ duyệt mới
trình vật tư và thi công; vật tư đủ mới huy động hiệu quả; nghiệm thu xong mới
thanh toán; tiền thu về nuôi đợt vật tư sau. Dữ liệu nhập một lần tại nguồn bởi
người làm thật; mọi tổng tính từ gốc, truy được chứng từ — không nhập số tổng, không
cộng gộp hai nguồn cho một miền, chưa có dữ liệu thì nói chưa có.

Bốn trụ là hiện thực đầu tiên của một nền tảng tổng quát hơn: **bất kỳ dữ liệu nào
cũng nạp vào được** (Excel, CSV, ZIP, BIM, app nghiệp vụ ngoài), qua sổ ingest truy
vết tới từng dòng — file nào, ai nạp, thành công/lỗi bao nhiêu — rồi xử lý thành đối
tượng vận hành có quan hệ, trình bày bằng một bộ lọc dùng chung. Phần thiếu dữ liệu
chỉ rõ nguồn phải bổ sung, không tô hồng bằng số không. Nghiệp vụ sâu ở app chuyên
dụng bên ngoài; hệ thống này là lớp tích hợp, điều hành và trí tuệ ở trên.

## Trực quan hóa: một phòng điều hành, không phải trang báo cáo

Một màn hình điều hành duy nhất kiểu nền tảng dữ liệu hàng đầu: danh mục và dự án
là đối tượng sống; mặt bằng theo zone, Gantt/lookahead, đồ thị nguyên nhân, hộp thư
nghĩa vụ là các cách nhìn của cùng tập đối tượng đã lọc. Chọn đối tượng hay cửa sổ
thời gian ở một bề mặt, các bề mặt còn lại hẹp theo; bấm đâu cũng xuống đúng bản
ghi gốc trong tối đa hai cú bấm. Độ tươi từng miền và phần thiếu hiện công khai;
màn hình sống tách bạch snapshot đã gửi; mô phỏng luôn ghi nhãn mô phỏng; quyền xem
theo vai trò.

## AI lên kế hoạch tăng tốc — người duyệt cuối cùng

Khi chậm, AI đọc toàn bộ đã thu (hồ sơ trả bản vẽ, lead time/tồn kho, nhân lực/
năng suất, khối lượng nghiệm thu, dòng tiền/công nợ) và lên kế hoạch: rút bao nhiêu
ngày, bằng cách nào, tác động các trụ còn lại và chi phí ra sao. Kỷ luật cứng:

- Engine xác định sinh phương án; AI chỉ xếp hạng/diễn đạt, không bịa số. Mọi câu
  trả lời kèm bằng chứng bấm được tới đúng bản ghi gây chậm.
- Phương án nằm cạnh phương án gốc trong sandbox: không ghi đè sự thật, không đổi
  phụ thuộc giữa chừng, nền đã dịch chuyển thì cảnh báo trước khi hợp nhất.
- Người có thẩm quyền duyệt rồi mới áp dụng; người đề xuất không tự duyệt bước
  cuối; toàn bộ chuỗi đề xuất → duyệt → áp dụng/hoàn tác có ghi vết. Tắt AI hệ
  thống vẫn trả lời/mô phỏng bằng thuật toán xác định.

## Dừng thi công vẫn không mất mạch

Dừng: đóng băng có truy vết — xong gì, dở gì, tồn, công nợ, hồ sơ chờ và ai giữ;
đồng hồ nghĩa vụ (bảo lãnh, thanh toán, hạn hợp đồng, giữ lại) vẫn chạy trên tầm
danh mục. Đóng dự án còn nghĩa vụ treo phải qua chốt, vượt chốt cần lý do ghi vết;
nghĩa vụ của dự án đã đóng vẫn hiện trong danh sách cần xử lý. Quay lại: tiếp tục
đúng điểm dừng theo baseline đã lưu, tiến độ ngang như trước hoãn.

## Ba nguyên tắc + các quyết định đã chốt

1. **Sự thật từ hiện trường/hệ thống nguồn**, không phải tổng hợp tay — mọi chữ số
   truy được về chứng từ gốc.
2. **Mọi thay đổi kế hoạch do người có thẩm quyền phê duyệt và ghi vết** — AI đề
   xuất, người quyết; importer không tự ghi tiền đã trả, dòng tiền có sẵn thành
   đối soát tay.
3. **Luật Việt Nam là dữ liệu cấu hình** — hai chế độ theo thời điểm ký chạy song
   song; mẫu biểu có phiên bản, chỉ phát hành sau văn bản luật sư; trần tạm ứng,
   hạn thanh toán (ngày làm việc, neo mốc nộp hồ sơ), giữ lại sửa được khi văn bản
   đổi.

Đã chốt: bán cho cả chủ đầu tư và nhà thầu; giá theo số dự án, người dùng không
giới hạn; AI hẹp có trích dẫn và bộ kiểm định; cộng tác viên ngoài miễn phí nhưng
có hạn, đúng phạm vi được mời. Quyền theo dự án/vai trò — AI chỉ đọc trong quyền
người hỏi, đầu ra không tự nâng quyền.

## Thành công đo bằng gì

Không đo bằng tính năng hay biểu đồ đẹp, mà bằng **thời gian từ khi vấn đề phát
sinh đến khi người có thẩm quyền thấy và hành động được rút ngắn rõ rệt**, và
**buổi giao ban không còn trình bày số liệu — chỉ bàn quyết định**. Hai ranh giới
mở nói thẳng: mẫu biểu chờ văn bản luật sư (khung và cổng phát hành đã sẵn), thước
đo thực địa chờ khách thật. Phần còn lại chứng minh bằng vòng chạy thật: nạp bất
kỳ → xử lý truy vết → trực quan điều hành → AI đề xuất có bằng chứng → duyệt →
áp dụng → truy ngược chứng từ gốc, trên dữ liệu giả lập minh bạch.
