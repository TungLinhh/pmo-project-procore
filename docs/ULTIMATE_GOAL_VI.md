# Mục tiêu tối thượng của dự án

*Bản hợp nhất ngày 10/12/2026 — thay thế tuyên bố mục tiêu ban đầu. Vẫn giữ nguyên
nhóm đích cũ; bổ sung định hướng nền tảng dữ liệu và lớp điều hành kiểu
Foundry/Gotham/Procore theo `docs/DEMO_SHOWCASE_PLAN_VI.md`.*

## 1. Một câu

Sản phẩm tồn tại để cho CEO và Hội đồng quản trị **một màn hình điều hành duy nhất**
cho toàn bộ danh mục dự án: nạp dữ liệu từ mọi nguồn vào một lớp sự thật truy vết
được, trực quan hóa tức thời để thấy ngay **dự án nào chậm, chậm ở đâu, vì sao,
và ai đang giữ việc** — và khi tiến độ chậm, có sẵn một kế hoạch tăng tốc có căn
cứ dữ liệu để người có thẩm quyền duyệt rồi mới áp dụng.

## 2. Vấn đề gốc

Mọi thiệt hại lớn của dự án — chậm tiến độ, vượt giá, tranh chấp, thầu phụ dừng
việc vì chậm tiền — đều có cùng một nguyên nhân gốc: **thông tin đến chậm hơn
vấn đề**. Hiện nay tiến độ nằm rải rác ở Excel, email, nhóm chat và báo cáo
miệng; số liệu đến tay ban điều hành chậm vài ngày và đã qua nhiều lớp tổng hợp
tay. Sản phẩm đảo ngược thứ tự đó: sự thật đến từ hiện trường và hệ thống nguồn
thay vì báo cáo tổng hợp, và đến trước khi vấn đề thành thiệt hại.

## 3. Sản phẩm là gì — và không phải là gì

Là **lớp dữ liệu và điều hành** (command layer) xuyên suốt các hệ thống, không
phải thêm một app nghiệp vụ nữa. Công trường và văn phòng tiếp tục dùng app
nghiệp vụ bên ngoài (Procore, Primavera P6/MS Project, Excel, phần mềm kế toán,
BIM…); PMO nối mọi nguồn đó về một mô hình đối tượng chung, xử lý và trình bày
thống nhất cho điều hành. Nghiệp vụ sâu của từng trạm được làm tại hệ thống gốc;
PMO sở hữu phần còn lại: hợp nhất, truy vết, tính toán, cảnh báo, mô phỏng và
quyết định.

Vì vậy năng lực lõi phải đạt chuẩn các nền tảng dữ liệu hiện đại (Foundry,
Gotham, Procore 360): **nạp bất kỳ dữ liệu nào cũng phải vào được, xử lý chuyên
nghiệp và truy được nguồn gốc, trực quan hóa chuyên nghiệp và dễ nhìn ở mọi cấp**
— từ danh mục xuống một dòng chứng từ.

## 4. Bốn trụ cột dữ liệu và vòng sống có cổng điều kiện

Hệ thống thu thập toàn bộ dữ liệu dự án qua bốn trụ cột, đúng trình tự vận hành
thật:

1. **Bản vẽ shopdrawing và biện pháp thi công (BPTC)** — trình, trả lại theo
   revision, người giữ việc và hạn xử lý rõ ràng.
2. **Vật tư (MSB)** — từ trình duyệt đến PO, giao hàng, nhập kho và tồn.
3. **Nhân lực, máy móc và khối lượng thi công** — nhật ký hiện trường, nhân lực
   thực tế, khối lượng nghiệm thu mới tính tiến độ.
4. **Thanh toán** — tạm ứng, thanh toán theo khối lượng đã nghiệm thu, giữ lại
   và giải phóng bảo lãnh, công nợ hai chiều.

Bốn trụ nối thành một vòng sống có cổng: bản vẽ duyệt mới trình vật tư và thi
công; vật tư về đủ mới huy động hiệu quả; khối lượng nghiệm thu xong mới phát
sinh thanh toán; tiền thu được quay lại nuôi đợt vật tư sau. Dữ liệu nhập một
lần tại nguồn bởi người làm việc thật hoặc hệ thống gốc; **mọi con số tổng đều
tính từ dữ liệu gốc và truy được về chứng từ kèm theo — không ai nhập số tổng
bằng tay**, không cộng gộp hai nguồn cho cùng một miền, và khi chưa có dữ liệu
thì hiện "chưa có nguồn" chứ không bịa số.

Nạp dữ liệu tuân theo một sổ cái rõ ràng: file nào vào lúc nào, ai nạp, bao
nhiêu dòng thành công/lỗi, dòng nào trong Excel thành bản ghi nào trong hệ
thống, và bản ghi đó nuôi chỉ số nào, quyết định nào. Phần thiếu dữ liệu hiện
công khai kèm nơi phải bổ sung từ đâu, thay vì tô hồng mọi chỉ số.

## 5. Trực quan hóa điều hành — một bề mặt, nhiều cách nhìn của cùng một sự thật

Lãnh đạo mở một màn hình là nắm được bức tranh, rồi đi sâu không giới hạn:

- **Danh mục**: độ tươi dữ liệu từng miền, thẻ KPI có giá trị so sánh và ngưỡng
  màu, ma trận sức khỏe dự án × chiều tiến độ/chi phí/chất lượng/mua sắm,
  S-curve kế hoạch–thực tế–dự báo. Dự án đỏ nhất tự lộ ra đầu tiên.
- **Một dự án**: mặt bằng thi công theo zone (vùng chưa có dữ liệu hiện riêng,
  không tô số không), Gantt baseline so với thực tế và đường hôm nay, lookahead
  so với master schedule, đồ thị "vì sao chậm" nối từ mốc trễ ngược về hạng mục,
  PO, submittal và người đang giữ việc.
- **Một đối tượng**: mở bất kỳ bản ghi nào cũng thấy hồ sơ đầy đủ của nó —
  thuộc tính nổi bật, liên kết hai chiều, lịch sử thay đổi, bằng chứng gốc.

Mọi bề mặt dùng chung một bộ lọc (dự án, zone, thời gian, đối tượng đang chọn):
bấm một ô ở bất kỳ đâu là mọi bề mặt còn lại hẹp theo đó; mọi con số bấm xuống
được đúng bản ghi gốc trong tối đa hai cú bấm. Màn hình sống phân biệt rõ với
bản snapshot đã gửi đi (PDF/Excel theo lịch), và trạng thái "dữ liệu cập nhật
lúc nào, từ nguồn nào" luôn hiện trên màn hình.

## 6. AI lên kế hoạch tăng tốc — có căn cứ, người quyết định cuối cùng

Khi tiến độ chậm, hệ thống không dừng ở việc báo chậm. AI truy cập toàn bộ
nguồn đã thu thập — hồ sơ và lịch sử trả lại bản vẽ, lead time và tồn kho vật
tư, nhân lực và năng suất thực tế, khối lượng đã nghiệm thu, dòng tiền và công
nợ — để lên kế hoạch đẩy nhanh đúng yêu cầu: cần rút bao nhiêu ngày, bằng cách
nào, tác động tới các trụ cột còn lại và chi phí ra sao.

Kỷ luật không thỏa hiệp:

- **Engine xác định sinh phương án** (nén lịch theo đường găng, mô phỏng cột
  trụ, tính tiền theo số liệu thật); AI chỉ xếp hạng và diễn đạt, không tự bịa
  ngày tháng hay con số. Câu trả lời luôn kèm bằng chứng bấm được về đúng bản
  ghi nguồn.
- Kế hoạch nằm cạnh phương án gốc để so sánh trước–sau; **sandbox không ghi đè
  sự thật**, không cho đổi quan hệ phụ thuộc trong lúc mô phỏng, và cảnh báo
  khi nền đã dịch chuyển kể từ lúc mô phỏng.
- **Người có thẩm quyền duyệt rồi mới áp dụng**; người đề xuất không tự duyệt
  bước cuối. Mọi vòng đời đề xuất → chạy thử → duyệt → áp dụng/hoàn tác đều có
  vết kiểm toán. Tắt AI thì hệ thống vẫn trả lời và mô phỏng bằng thuật toán
  xác định — AI là lớp tăng tốc, không phải điểm chết duy nhất.

## 7. Chịu đựng gián đoạn: dừng thi công rồi quay lại không mất mạch

Nhiều dự án phải dừng một thời gian vì vốn, mặt bằng hay phê duyệt. Hệ thống
thiết kế để chịu được điều đó:

- Khi dừng, toàn bộ trạng thái đóng băng có truy vết: đã xong những gì, còn
  dang dở gì, tồn kho và công nợ ra sao, hồ sơ nào đang chờ và ai giữ.
- Đóng một dự án có nghĩa vụ treo phải qua chốt rõ ràng (và chỉ đóng vượt chốt
  khi có lý do được ghi vết).
- Các đồng hồ nghĩa vụ vẫn chạy khi dự án dừng: hạn hợp đồng, hạn thanh toán,
  giữ lại/bảo lãnh — ban điều hành vẫn thấy chúng trong danh sách tổng thể.
- Khi thi công lại, dự án tiếp tục từ đúng điểm dừng theo baseline đã lưu:
  tiến độ ngang và ổn định như trước lúc hoãn, không mất mạch, không phải vẽ
  lại kế hoạch từ đầu.

## 8. Ba nguyên tắc chi phối — và hai hệ quả của chúng

1. **Sự thật đến từ hiện trường và hệ thống nguồn**, không phải báo cáo tổng
   hợp tay. Hệ quả: mọi chỉ số đều truy được về chứng từ; thiếu dữ liệu thì
   nói thiếu, sai thì nói sai kèm lý do.
2. **Mọi quyết định thay đổi kế hoạch đều do người có thẩm quyền phê duyệt và
   ghi vết.** Hệ quả: AI và mô phỏng chỉ đề xuất; áp dụng luôn qua preview,
   phê duyệt và hoàn tác được; không ai (kể cả AI) tự ghi lên kế hoạch gốc.
3. **Luật Việt Nam là dữ liệu cấu hình, không phải mã cứng.** Hai chế độ theo
   thời điểm ký hợp đồng chạy song song (trần tạm ứng, hạn thanh toán tính bằng
   ngày làm việc, mốc neo, giải phóng giữ lại đúng bằng số đã giữ); mẫu biểu là
   dữ liệu có phiên bản, và chỉ phát hành sau rà soát luật sư bằng văn bản.

Kèm theo: quyền truy cập đi theo người dùng tới từng dự án và từng vai trò —
AI cũng chỉ đọc trong quyền của người hỏi, và đầu ra của AI không tự nâng quyền
cho dữ liệu nó chạm vào.

## 9. Các quyết định đã chốt chi phối mục tiêu này

Bán cho cả chủ đầu tư và nhà thầu; giá theo số dự án, người dùng không giới
hạn; mẫu biểu pháp lý phải qua luật sư rà toàn bộ trước khi phát hành; hai bộ
luật song song theo `legal_regime` cấp dự án và hợp đồng; EVM có ngay trong
tầng đầu; một AI agent hẹp có trích dẫn và bộ kiểm định, không phải AI tổng
quát tự trị; cộng tác viên ngoài được vào miễn phí nhưng có hạn, có phạm vi,
thấy đúng dự án được mời; importer dữ liệu không bao giờ tự ghi tiền đã trả —
dòng tiền có sẵn thành việc đối soát tay cho con người.

## 10. Thành công đo bằng gì

Không đo bằng số tính năng, mà bằng việc **thời gian từ khi vấn đề phát sinh
đến khi người có thẩm quyền nhìn thấy và hành động được rút ngắn rõ rệt** — và
buổi giao ban không còn cần phần trình bày số liệu, chỉ còn bàn về quyết định.

Hai mốc còn mở được nói thẳng: mẫu biểu pháp lý chờ văn bản luật sư (khung dữ
liệu và cổng phát hành đã sẵn sàng), và thước đo thời gian thực địa chờ khách
thật dùng. Đợt showcase hiện tại chứng minh phần còn lại bằng một vòng trọn vẹn
chạy thật: **nạp dữ liệu bất kỳ → xử lý truy vết được → trực quan hóa điều hành
→ AI đề xuất có bằng chứng → người duyệt → áp dụng → truy ngược về chứng từ
gốc**, trên dữ liệu giả lập minh bạch và kiểm chứng độc lập.
