# Demo có hướng dẫn — PMO

> Cập nhật 04/12/2026: cấu hình hiện hành chỉ dùng Nemotron 3.5 Lightning và Nemotron 3.5 Embed 1B qua OpenRouter, không có fallback sang model khác. Các kết quả và model khác bên dưới là lịch sử. Xem `AUDIT_HANDOVER_2026-12-04.md` và `delivery/3_ENVIRONMENT_SETUP.md` để dùng bản bàn giao mới.

> **TÀI LIỆU LỊCH SỬ — KHÔNG DÙNG ĐỂ CÀI ĐẶT.** Bộ dữ liệu demo và các lệnh
> `demo:*` đã bị xoá khỏi repo. Hướng dẫn cài hiện hành: [`GUIDE_VI.md`](GUIDE_VI.md).
> Thiết kế miền đích: [`REDESIGN_CORE.md`](REDESIGN_CORE.md).

Bản này dành cho dev chạy và đánh giá luồng nghiệp vụ. Dữ liệu có nhãn **DEMO / SYNTHETIC**, không phải kế hoạch thi công được chứng nhận. Không cần API key để hoàn thành kịch bản.

## Cài và chạy

Cần Node.js 22+, npm, PostgreSQL 16 + pgvector và công cụ `psql`, `pg_isready`, `pg_config`, `initdb`, `pg_ctl` trên PATH. PostgreSQL bootstrap cần tài khoản superuser; mặc định socket `/tmp`, user hệ điều hành. Có thể đặt `PGHOST_ADMIN`, `PGUSER_ADMIN` khi dùng PostgreSQL hệ thống. Chạy dưới user thường, không chạy initdb bằng root.

```bash
npm ci
npm run demo:setup
npm run demo:start
```

> Các lệnh `demo:*` ở trên và bên dưới đã bị xoá khỏi repo; không chạy được. Đây là bản ghi lịch sử.

Mở **http://127.0.0.1:3455**, đăng nhập **admin@hbg.com / admin123**, chọn **DEMO-GUIDED** trên thanh đầu trang. CEO demo: `ceo@hbg.com / admin123`.

DB mặc định `pmo_guided_demo`, tách khỏi DB `pmo`. Khi chưa có PostgreSQL trên cổng 5433, setup tạo cluster riêng tại `.demo/pgdata`; pgvector phải được cài cho phiên bản PostgreSQL đó. Khi có cluster sẵn, setup chỉ tạo DB demo, không đổi các role có sẵn. Runtime/master key ngẫu nhiên nằm tại `.demo/runtime.json` (0600); không chia sẻ thư mục này. Frontend build riêng `.demo/frontend-dist`.

Muốn đổi tên/cổng, dùng cùng `PMO_DEMO_NAME=pmo_guided_<tên>` và `PMO_DEMO_PORT` ở cả setup/start/reset. Cổng 3000 và tên DB ngoài tiền tố demo bị từ chối. Để bắt đầu lại: Ctrl+C dừng demo rồi chạy `npm run demo:reset`, sau đó `npm run demo:start`. Reset từ chối khi DB demo còn kết nối; không tự giết tiến trình khác.

## Điều hướng workspace

Sidebar phẳng theo trình tự làm việc. Chọn **Kế hoạch & Quyết định** rồi dùng các tab **Thay đổi kế hoạch**, **Tạm dừng & tiếp tục**, **Phê duyệt**. Bộ phương án hiện 3–4 bản nháp khả thi khi dữ liệu cho phép; xem các lý do “Không khả dụng”, so sánh phần khác nhau, rồi chọn và duyệt đúng một bản. **Dữ liệu** mở hub thẻ và các bảng lớn; **Cài đặt** mở từng mảng qua menu con. Dự án được chọn một lần trên thanh trên và giữ nguyên khi chuyển workspace.

## Kịch bản 8 bước

1. **Dashboard**: kiểm tra badge demo, trạng thái dự án, hàng đợi cần xử lý và bốn trụ cột. Tiến độ tổng hợp ban đầu **40%**, tính từ bốn hoạt động có trọng số bằng nhau. Mở chi tiết/S-curve khi cần; các phần lớn tải theo yêu cầu.
2. **Trợ lý AI**: bấm ba câu mẫu về trụ cột, chậm tiến độ và tuần. Kiểm tra nguồn trả lời, citations và liên kết hồ sơ. Mặc định nguồn là deterministic; model không tạo số.
3. **Thay đổi kế hoạch**: mở workspace **Kế hoạch & Quyết định** → tab **Thay đổi kế hoạch**; chọn hoạt động đầu tiên, trì hoãn **21 ngày làm việc**, lý do “đổ sàn trễ 3 tuần, mưa”. Bốn phương án khả thi được lưu nháp từ CPM/chứng nhận demo: chấp nhận trễ, đổi thứ tự, chia phạm vi và thêm người. Xem đường găng, độ dự trữ, dịch mốc phòng ban; chưa có thay đổi chính thức.
4. **Đưa deadline sớm hơn**: chọn ngày bằng ngày bắt đầu hoạt động đầu tiên + **50 ngày lịch**. Chọn RESEQUENCE, nhập lý do tự duyệt, xác nhận duyệt. Chỉ một bản APPROVED, các bản còn lại SUPERSEDED; lịch, baseline, audit và history cập nhật cùng transaction. Bộ phương án cũ bị từ chối khi nguồn đã đổi.
5. **Deadline bất khả thi**: đặt ngày bắt đầu + **1 ngày**. Không có draft khả thi; hiển thị lý do, không mở đường áp dụng.
6. **Tạm dừng một khu vực**: trong workspace **Kế hoạch & Quyết định** mở tab **Tạm dừng & tiếp tục**, chọn một khu vực có trong demo; nhập lý do/ngày và duyệt. Hai hoạt động được đóng băng cùng ảnh chụp tiến độ, bản vẽ shop, vật tư, thanh toán và tốc độ tham chiếu. Khu vực còn lại vẫn hoạt động.
7. **Nối lại**: mở review bốn trụ cột, chọn ngày bắt đầu hoạt động + **30 ngày**, cửa sổ **20 ngày làm việc**. So sánh ba draft theo cửa sổ 20/19/18 ngày; làm tròn có thể cho cùng số lao động/ngày. Kiểm tra bảng nhân lực: **2 người/ngày** mỗi hoạt động bị giữ, **1 ngày** huy động lại, **1 ngày** ramp-up ở hệ số **0,5**. Các tốc độ project/department/activity phải đạt tham chiếu. Chọn một draft rồi duyệt với lý do; hold chuyển RELEASED.
8. **Không dùng model**: hỏi lại, tạo bộ phương án mới và xem trên điện thoại. Tính toán, citations, so sánh và duyệt vẫn hoạt động; tạo nháp không đổi dữ liệu chính thức.

Các giá trị trên là tham số synthetic được khai báo trong `scripts/demo-scenario.mjs`: 7 ngày làm việc/tuần, mỗi hoạt động 100 m³, norm 2 m³/worker-day, capacity 8 người. Chỉ bốn hoạt động được dựng từ metadata demo cũ, không sao chép toàn bộ lịch vào guided project. Dự án demo cũ vẫn giữ để xem bảng lớn. Thiếu actual cost nên CPI unavailable; vật tư chưa có need date nên chỉ tiêu tương ứng unavailable. Không suy ra productivity từ headcount NULL; 28 bản ghi vận hành không được sửa bởi setup này.

## AI miễn phí tùy chọn

Cài đặt → **Mô hình AI & khóa kết nối**: nhập key (không thể đọc lại), lưu, kiểm tra kết nối và trạng thái chỉ mục. Không chụp màn hình hay ghi log chứa key. Mở demo với `PMO_DEMO_MODEL_OFF=0 npm run demo:start` để cho phép model; thiếu key/quota/output hợp lệ thì hiện kết quả tính toán dự phòng.

Ưu tiên Inkling → Ling → DOTS → Liquid theo cấu hình free-only hiện có. Catalog phải xác nhận model miễn phí tại thời điểm gọi; không chuyển ngầm sang model trả phí. Model xếp hạng/giải thích/thông báo nháp; code tính số và người duyệt quyết định. Kịch bản đóng gói kiểm bằng model-off, không chứng minh provider đang khả dụng.

## Kiểm tra tự động và ảnh

```bash
npx playwright install chromium
node tests/e2e/demo-guided.mjs
```

Bài này tự dựng và dọn DB scratch, chạy đủ 8 bước, đối chiếu PostgreSQL và lưu `artifacts/demo/guided-green.json`. Khi muốn kiểm đúng server vừa cài: reset demo, khởi động, rồi ở terminal khác chạy:

```bash
DEMO_GUIDED_EXTERNAL=1 BASE_URL=http://127.0.0.1:3455 node tests/e2e/demo-guided.mjs
```

Chạy external cần server model-off mặc định và `.demo/runtime.json` đúng DB đó. Bài có thay đổi demo; reset trước khi chạy lại. Ảnh khảo sát giao diện nằm trong `artifacts/ui/v2-before` và `artifacts/ui/v2-after`; ảnh tám bước guided được lưu dưới `artifacts/ui/v2-after/demo-guided`. API và workflow chi tiết ở ba tài liệu `docs/delivery/`.
