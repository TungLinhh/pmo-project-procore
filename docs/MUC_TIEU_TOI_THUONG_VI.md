# Mục tiêu tối thượng

Sản phẩm tồn tại để cho CEO và Hội đồng quản trị **một bức tranh điều hành duy nhất
của toàn bộ danh mục dự án** — nhìn vào đó là thấy ngay dự án nào đang chậm, chậm ở
đâu, vì sao, và ai đang giữ việc. Mọi thiệt hại lớn của dự án — chậm tiến độ, vượt
giá, tranh chấp, thầu phụ dừng việc vì chậm tiền — đều có cùng một nguyên nhân gốc:
**thông tin đến chậm hơn vấn đề**. Hiện nay tiến độ nằm rải rác ở Excel, email, nhóm
chat và báo cáo miệng; số liệu đến tay ban điều hành chậm vài ngày và đã qua nhiều
lớp tổng hợp. Hệ thống này đảo ngược thứ tự đó.

## Một nền tảng dữ liệu, bốn trụ cột là cách hiện thực đầu tiên

Hệ thống thu thập toàn bộ dữ liệu dự án vào bốn trụ cột — bản vẽ shopdrawing và biện
pháp thi công; vật tư từ trình duyệt đến nhập kho; nhân lực, máy móc và khối lượng
thi công; thanh toán — nối thành một vòng sống có cổng điều kiện: bản vẽ duyệt mới
trình vật tư và thi công; vật tư về đủ mới huy động hiệu quả; khối lượng nghiệm thu
xong mới phát sinh thanh toán; tiền thu được quay lại nuôi đợt vật tư sau. Dữ liệu
nhập một lần tại nguồn bởi người làm việc thật; mọi con số tổng đều tính từ dữ liệu
gốc và truy được về chứng từ kèm theo — không ai nhập số tổng bằng tay.

Bốn trụ cột là hiện thực nghiệp vụ đầu tiên trên một nền tảng tổng quát hơn: **bất kỳ
dữ liệu dự án nào cũng nạp vào được, mang theo truy vết về file nguồn và dòng đã nạp,
được xử lý thành các đối tượng vận hành có quan hệ với nhau, và trình bày trên mọi bề
mặt bằng cùng một bộ lọc.** Nghiệp vụ sâu tiếp tục dùng các ứng dụng chuyên dụng bên
ngoài; hệ thống này là lớp tích hợp, điều hành và trí tuệ nằm trên chúng — và nó đủ
tổng quát để phần lớn dữ liệu từ các ứng dụng đó cũng đi qua cùng một đường ống.

## Khi tiến độ chậm, AI lên kế hoạch dựa trên toàn bộ dữ liệu đã thu

Trên nền bốn trụ cột, khi tiến độ chậm, AI truy cập toàn bộ nguồn đã thu thập — hồ sơ
và lịch sử trả lại bản vẽ, lead time và tồn kho vật tư, nhân lực và năng suất thực tế,
khối lượng đã nghiệm thu, dòng tiền và công nợ — để lên kế hoạch đẩy nhanh có căn cứ:
cần rút bao nhiêu ngày, bằng cách nào, tác động tới các trụ cột còn lại và chi phí ra
sao. Kế hoạch tăng tốc nằm cạnh phương án gốc, kèm bằng chứng bấm được tới đúng bản
ghi đã gây ra độ chậm; người có thẩm quyền **duyệt rồi mới áp dụng**, và mọi quyết
định đều ghi vết ai đề xuất, ai duyệt, áp dụng lúc nào. Con người luôn là điểm quyết
định cuối cùng; AI không bao giờ tự ghi vào dữ liệu vận hành. Mọi con số AI nói ra đều
do engine xác định tính trước và kiểm chứng lại — model chỉ diễn đạt, không bịa số.

## Trực quan hóa như một phòng điều hành, không phải trang báo cáo

Toàn bộ danh mục được trình bày trên **một màn hình điều hành duy nhất** theo tinh
thần các nền tảng điều hành dữ liệu mạnh nhất hiện nay: danh mục và dự án là các đối
tượng sống; mặt bằng công trường, lịch tiến độ, đồ thị quan hệ nguyên nhân và hộp thư
nghĩa vụ là các cách nhìn khác nhau của cùng một tập đối tượng đã lọc. Bấm vào đâu
cũng xuống được đúng bản ghi gốc trong tối đa hai cú bấm. Độ tươi của dữ liệu và
những phần còn thiếu dữ liệu được hiển thị công khai thay vì tô hồng bằng số không;
các lớp mô phỏng luôn ghi nhãn mô phỏng.

## Chịu đựng gián đoạn: dừng rồi quay lại đúng điểm dừng

Hệ thống thiết kế để chịu đựng việc dự án dừng thi công một thời gian rồi quay lại.
Khi dừng, toàn bộ trạng thái được đóng băng có truy vết — đã xong những gì, còn dang
dở gì, tồn kho và công nợ ra sao, hồ sơ nào đang chờ — và các đồng hồ nghĩa vụ (bảo
lãnh, thanh toán, hạn hợp đồng) vẫn được theo dõi. Khi thi công lại, dự án tiếp tục từ
đúng điểm dừng theo baseline đã lưu: tiến độ ngang và ổn định như trước lúc hoãn,
không mất mạch, không phải vẽ lại kế hoạch từ đầu.

## Ba nguyên tắc chi phối mọi thứ

1. **Sự thật đến từ hiện trường**, không phải báo cáo tổng hợp: chữ số nào ban điều
   hành nhìn thấy cũng truy được về chứng từ gốc tại công trường.
2. **Mọi thay đổi kế hoạch do người có thẩm quyền phê duyệt và ghi vết** — AI đề
   xuất, con người quyết định, hệ thống lưu lại toàn bộ chuỗi.
3. **Luật Việt Nam là dữ liệu cấu hình, không phải mã cứng**: hai chế độ theo thời
   điểm ký hợp đồng, mẫu biểu có phiên bản, trần tạm ứng và hạn thanh toán đều là
   tham số cập nhật được khi văn bản thay đổi.

## Thành công được đo bằng điều gì

Thành công không đo bằng số tính năng hay độ đẹp của biểu đồ, mà bằng hai thứ nhìn
thấy được: **thời gian từ khi vấn đề phát sinh đến khi người có thẩm quyền nhìn thấy
và hành động được rút ngắn rõ rệt**, và **buổi giao ban không còn cần phần trình bày
số liệu — chỉ còn bàn về quyết định**. Một hệ thống làm được hai điều đó trên dữ liệu
thật của khách, với độ trực quan và tính chuyên nghiệp ngang các nền tảng điều hành
hàng đầu thế giới, là hoàn thành mục tiêu tối thượng này.
