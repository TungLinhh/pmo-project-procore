# O-NEXUS — Tóm tắt Điều hành cho Nhà đầu tư (One-Pager)

> **Định vị:** Hệ điều hành Điều hành Danh mục & Trí tuệ Dữ liệu cho **Chủ đầu tư và Tổng thầu Xây dựng** — hợp nhất hồ sơ kỹ thuật, vật tư, hiện trường và dòng tiền từ các tệp Excel/Primavera sẵn có thành một **Phòng điều hành sống**, truy vết từng chữ số tới tệp gốc SHA-256.

---

## 1. Vấn đề & Thị trường
- **Điểm đau cốt lõi:** Trong xây dựng, thiệt hại lớn nhất (trễ tiến độ, đội chi phí, tranh chấp, thầu phụ ngừng việc) đều bắt nguồn từ một nguyên nhân: **thông tin đến chậm hơn vấn đề**.
- **Hiện trạng phân mảnh:** Kỹ thuật giữ bản vẽ, Cung ứng giữ file vật tư, Hiện trường viết nhật ký rời rạc, Kế toán giữ sổ công nợ — số liệu tổng hợp thủ công dễ lệch 10–30%, các công cụ ERP/nước ngoài nặng nề và tính phí theo đầu người nên đội hiện trường từ chối sử dụng.
- **Thị trường mục tiêu (Beachhead):** Doanh nghiệp Chủ đầu tư và Tổng thầu quy mô vừa–lớn tại Việt Nam & Đông Nam Á đang vận hành đồng thời **5–30 dự án**, bán được cho cả hai phía chuỗi giá trị.

## 2. Giải pháp & 4 Lợi thế Công nghệ (Tech Moats)
O-NEXUS vận hành **4 Trụ cột nối vòng có cổng** (*Bản vẽ Shopdrawing → Vật tư MR/PO/Kho → Tiến độ CPM & Nhật ký Hiện trường → Thanh toán AP/AR*) trên một nền dữ liệu tổng quát:

1. **Nạp dữ liệu Thích ứng kiểu Foundry ("Chuyển đổi số không đau"):** Không ép bỏ Excel hay Primavera. Schema Profiler song ngữ tự đọc header thực tế (tiếng Việt & tiếng Anh), đo tỷ lệ phủ dữ liệu từng cột, tự chặn bảng tổng hợp để tránh cộng trùng, chặn importer tự ghi đã chi tiền (`PENDING` đối soát tay) và băm **SHA-256** lưu chứng từ gốc.
2. **Phòng điều hành Sống 1 màn hình (≤ 2 cú bấm tới chứng từ gốc):** Một bộ lọc dùng chung giữa Danh mục, Mặt bằng Polygon theo Zone, Đường găng CPM, Đồ thị nguyên nhân và Hộp thư Việc cần xử lý (*chỉ mặt ai đang giữ việc và trễ bao nhiêu ngày*).
3. **AI Xác định & Kiểm soát 4 mắt:** Engine CPM tính toán xác định; AI chỉ đọc trong quyền của người hỏi, giải trình kèm **Tệp nguồn đã xác thực** (mở `ObjectDrawer` xem sheet & tải tệp gốc ngay lập tức). Đề xuất tăng tốc chạy ở Sandbox tách biệt và bắt buộc người khác ký duyệt **4 mắt** mới được áp dụng (hỗ trợ hoàn tác đầy vết). Tắt AI ngoài hệ thống vẫn phân tích & mô phỏng xác định.
4. **Dừng / Đóng Dự án không mất mạch nghĩa vụ & Luật cấu hình:** Khi tạm dừng, hệ thống đóng băng hiện trạng thi công theo Baseline để sau quay lại đúng điểm dừng, đồng thời vẫn cho chạy đồng hồ nghĩa vụ (bảo lãnh, thanh toán, giữ lại bảo hành) xuyên danh mục. Luật hợp đồng (trần tạm ứng, hạn thanh toán theo ngày làm việc, giữ lại) chạy song song 2 chế độ cấu hình, không đóng cứng trong mã nguồn.

## 3. Phân quyền 8 Vai trò & Khả năng Vận hành Ngay
Hỗ trợ đầy đủ **8 vai trò thực tế** (`CEO`, `PM`, `PMO`, `TECHNICAL`, `PROCUREMENT`, `ACCOUNTING`, `SITE`, `ADMIN`) với nút **Nạp tệp dữ liệu** gắn ngay tại từng màn Trụ cột đúng thẩm quyền và giao diện Mobile (`390px`) riêng cho hiện trường:
- Nền tảng đã hoàn chỉnh vòng chạy thật trên **PostgreSQL 16 + pgvector + Row-Level Security (RLS)** cách ly đa tenant, tính toán tài chính bằng số nguyên micro (`0%` sai số làm tròn) và được kiểm định tự động liên tục trên Desktop & Mobile.
- Bản cài mới (`npm run setup`) luôn khởi tạo sạch (0 dự án mẫu); môi trường thuyết trình dùng kịch bản opt-in (`PITCH-2026` & `PITCH-LIVE`).
- Hạng mục mở chờ Pilot thương mại: phát hành bộ mẫu biểu pháp lý sau rà soát cuối của luật sư và hiệu chỉnh thước đo thực địa cùng khách hàng đầu tiên.

## 4. Mô hình Kinh doanh & Lộ trình 18 tháng
- **Định giá theo số Dự án, không giới hạn User nội bộ:** Mọi phòng ban đều truy cập đồng bộ; **Cộng tác viên ngoài (thầu phụ, tư vấn) miễn phí trong phạm vi được mời**, tạo hiệu ứng mạng lưới Land & Expand từ 1–2 dự án trọng điểm sang toàn danh mục.
- **3 Gói năng lực:** **Small** (4 trụ cột + AP) → **Mid** (AR + Phòng điều hành đa dự án + Tạm dừng) → **Enterprise** (AI truy vết sâu + Nén lịch + ERP SFTP + BIM 3D + SSO).
- **Lộ trình 18 tháng:** Q1–Q2 triển khai Pilot 3–5 Tổng thầu/CĐT tại VN & chốt mẫu biểu pháp lý → Q3–Q4 mở rộng thư viện đầu nối kế toán (MISA/SAP/Bravo) → Q5–Q6 nhân rộng tại Đông Nam Á.

---
*Slide Deck tương tác trình chiếu ngoại tuyến: `docs/pitch/O-NEXUS_VC_PITCH_DECK.html` · Kịch bản demo chi tiết: `docs/PITCH_DEMO_PLAYBOOK_VI.md`*
