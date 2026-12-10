# Mục tiêu tối thượng

Cho CEO/HĐQT **một màn hình điều hành duy nhất** của toàn bộ danh mục: thấy ngay
dự án nào chậm, chậm ở đâu, vì sao, ai đang giữ việc. Thiệt hại lớn — chậm tiến
độ, vượt giá, tranh chấp, thầu phụ dừng vì chậm tiền — đều từ một gốc: **thông
tin đến chậm hơn vấn đề**. Hệ thống đảo ngược thứ tự đó.

**Một nền tảng dữ liệu, bốn trụ cột là hiện thực đầu tiên.** Dữ liệu vào bốn trụ
— shopdrawing/BPTC; vật tư từ trình duyệt đến nhập kho; nhân lực, máy, khối
lượng; thanh toán — nối thành vòng sống có cổng: vẽ duyệt mới trình vật tư và
thi công, vật tư đủ mới huy động hiệu quả, nghiệm thu xong mới phát sinh thanh
toán, tiền thu về nuôi đợt vật tư sau. **Bất kỳ dữ liệu nào cũng nạp vào được**
(Excel, CSV, ZIP, BIM, từ app bên ngoài) với sổ ingest truy vết tới từng dòng;
nghiệp vụ sâu ở lại các app chuyên dụng, hệ thống này là lớp tích hợp, điều
hành và trí tuệ nằm trên chúng. Mọi số tổng tính từ dữ liệu gốc, truy được chứng
từ, không cộng gộp hai nguồn, thiếu thì nói thiếu — không nhập số tổng tay,
không bịa số.

**Khi chậm, AI lên kế hoạch tăng tốc có căn cứ.** AI đọc toàn bộ đã thu (lịch sử
trả bản vẽ, lead time/tồn kho, nhân lực/năng suất, khối lượng đã nghiệm thu,
dòng tiền/công nợ) và đề xuất: rút bao nhiêu ngày, bằng cách nào, tác động các
trụ còn lại và chi phí ra sao. Engine xác định tính và sinh phương án; AI chỉ
xếp hạng, diễn đạt kèm bằng chứng bấm được, không bịa số, không tự ghi. Phương
án nằm trong sandbox cạnh phương án gốc để so sánh; **người có thẩm quyền duyệt
rồi mới áp dụng**, người đề xuất không tự duyệt bước cuối, mọi bước ghi vết và
hoàn tác được. Tắt AI, hệ thống vẫn mô phỏng và trả lời bằng thuật toán xác định.

**Trực quan như phòng điều hành, không phải trang báo cáo.** Một màn hình cho
cả danh mục: mặt bằng theo zone, Gantt/lookahead, đồ thị "vì sao chậm", hộp thư
nghĩa vụ là các cách nhìn của cùng một tập đối tượng với **một bộ lọc dùng
chung** — chọn ở đâu, mọi bề mặt hẹp theo đó; bấm tối đa hai lần xuống đúng bản
ghi gốc. Độ tươi dữ liệu và phần thiếu hiện công khai; màn hình sống tách bạch
với snapshot đã gửi; mô phỏng luôn ghi nhãn mô phỏng; quyền xem theo vai trò.

**Chịu gián đoạn.** Dừng thi công thì trạng thái đóng băng có truy vết — xong
gì, dở gì, tồn kho, công nợ, hồ sơ chờ, ai giữ — đồng hồ nghĩa vụ (bảo lãnh,
thanh toán, hạn hợp đồng, giữ lại) vẫn chạy trên tầm danh mục; đóng dự án còn
nghĩa vụ treo phải qua chốt có lý do ghi vết. Thi công lại từ đúng điểm dừng
theo baseline: tiến độ ngang như trước hoãn, không vẽ lại kế hoạch.

**Ba nguyên tắc.** (1) Sự thật đến từ hiện trường và hệ thống nguồn, không phải
tổng hợp tay. (2) Mọi thay đổi kế hoạch do người có thẩm quyền phê duyệt và ghi
vết — importer không tự ghi tiền đã trả. (3) Luật Việt Nam là dữ liệu cấu hình:
hai chế độ theo thời điểm ký chạy song song, trần tạm ứng/hạn thanh toán theo
ngày làm việc, mẫu biểu có phiên bản và chỉ phát hành sau rà soát luật sư.

Các quyết định đã chốt chi phối mọi lựa chọn sau này: bán cho cả chủ đầu tư và
nhà thầu; giá theo số dự án; AI hẹp có trích dẫn và kiểm định; cộng tác viên
ngoài miễn phí nhưng có hạn, có phạm vi. AI chỉ đọc trong quyền của người hỏi.

**Thành công đo bằng thời gian từ vấn đề phát sinh đến khi người có thẩm quyền
nhìn thấy và hành động — rút ngắn rõ rệt; buổi giao ban chỉ còn bàn quyết
định.** Hai ranh giới mở nói thẳng: mẫu biểu chờ văn bản luật sư, thước đo
thực địa chờ khách thật. Phần còn lại chứng minh bằng vòng trọn vẹn chạy thật:
nạp → xử lý truy vết → trực quan điều hành → AI đề xuất có bằng chứng → duyệt →
áp dụng → truy ngược chứng từ gốc.
