# Kịch bản Thuyết trình & Demo Trực tiếp cho Nhà đầu tư / Cuộc thi (5–7 phút)

> **Lưu ý dữ liệu:** Bản cài mới tinh (`npm run setup`) luôn khởi tạo hệ thống rỗng (0 dự án mẫu). Bộ đôi dự án trình diễn **`PITCH-2026`** (dự án đầy đủ 4 trụ cột + 4 tệp nguồn SHA-256) và **`PITCH-LIVE`** (dự án trống 0 → 4/4 trụ cột để nạp trực tiếp trên sân khấu) cùng **7 file nạp đa định dạng** được dựng chủ động (**opt-in**) bằng lệnh dưới đây.

---

## 1. Chuẩn bị trước buổi Pitch (1 lệnh khôi phục sạch)

```bash
DATABASE_URL='postgresql://pmo_user:pmo_dev_pwd@127.0.0.1:5433/pmo' \
  node scripts/pitch-demo-setup.mjs --force
```

Lệnh này đồng thời:
1. Dựng lại **`PITCH-2026` — Tổ hợp Tháp Tài chính Saigon Horizon** với toàn bộ mốc ngày tính động theo hôm nay (`businessToday()`), đầy đủ 4 trụ cột, 4 vùng mặt bằng có tọa độ polygon, đường găng CPM có liên kết phụ thuộc, Baseline v1 bất biến, QA/NCR/HSE, RFI, Sự cố, Nghĩa vụ AP/AR quá hạn, và **4 tệp Excel nguồn riêng cho 4 trụ cột** (`SH-01-Shopdrawing-Register.xlsx`, `SH-02-VatTu-CungUng.xlsx`, `SH-03-TienDo-ThiCong-Master.xlsx`, `SH-04-CongNo-ThanhToan-AP-AR.xlsx`) gắn mã băm SHA-256 trong kho lưu trữ.
2. Dựng **`PITCH-LIVE` — Khu Đô thị Ven Sông (Demo Nạp Dữ Liệu Trực Tiếp)**: dự án sạch hoàn toàn (0 dữ liệu) để trình diễn vòng đời nạp file từ số 0 lên đủ cả 4 trụ cột ngay trước ban giám khảo / nhà đầu tư.
3. Sinh sẵn bộ **7 file đa định dạng của nhà thầu** tại `data/pitch-demo-pack/`:
   - `01_Shopdrawing_ThapA_BoSung.xlsx` (`shop_drawing`, 3 bản vẽ — **Trụ 1**)
   - `02_Vat_tu_Cung_ung_BoSung.xlsx` (`material_supply`, 3 vật tư, tự đồng bộ sang `submittals` & nháp `material_requests` — **Trụ 2**)
   - `03_Tien_do_Primavera_SaigonHorizon.xlsx` (`construction_schedule`, header tiếng Anh chuẩn Primavera `Task ID` / `Start` / `Finish` / `% Complete` kích hoạt **Foundry Schema Profiler** — **Trụ 3**)
   - `04_Thanh_toan_NCC_AP_SaigonHorizon.xlsx` (`supplier_payment`, hợp đồng + hóa đơn + 3 đề nghị thanh toán `PENDING` chờ đối soát tay — **Trụ 4 AP**)
   - `05_Cong_no_CDT_AR_SaigonHorizon.xlsx` (`payment_ar`, bảng tổng hợp `Sum` + chi tiết đợt nghiệm thu — **Trụ 4 AR**)
   - `06_Theo_doi_Vat_tu_Khong_STT.csv` (`work_management`, file CSV không cột `STT` để chứng minh ingest thích ứng & truy vết tới từng dòng)
   - `07_Bo_ho_so_Batch_Upload.zip` (gói ZIP hỗn hợp gồm `.xlsx` tiến độ hợp lệ + `.pdf` tự gắn nhãn `SKIPPED_FORMAT` + `FILE START.xlsx` sơ đồ cây tự gắn `SKIPPED_REFERENCE`).

### Tài khoản trình diễn (mật khẩu chung: `admin123`)
- **CEO / Chủ tịch (Điều hành danh mục, Phê duyệt 4 mắt, Truy vết & Tải chứng từ gốc):** `ceo@hbg.com`
- **PM / Admin (Nạp dữ liệu 4 trụ cột, Mô phỏng phương án, Tạo sự cố):** `pm@hbg.com` hoặc `admin@hbg.com`
- **Hiện trường (Kỹ sư công trường trên Mobile 390px):** `site@hbg.com`

---

## 2. Kịch bản Demo 6 Màn (5–7 phút)

### Màn 1 — Trung tâm Điều khiển Danh mục (`/hq`, vai trò `ceo@hbg.com`)
- Mở **`PITCH-2026`**: chỉ ngay **4 thẻ Trụ cột** nằm trọn trên một màn hình với dải màu trạng thái, số liệu đối chiếu và nút truy cập nhanh (`Chi tiết`, `Bảng dữ liệu`, `Mở trụ cột →`).
- Cuộn xuống **Cần xử lý (`ActionQueue`)**: chỉ ra các điểm nghẽn đang quá hạn (`SH-PR-02: 4.2 tỷ`, `SH-SUB-01`, sự cố đường găng), ai đang giữ việc và trễ bao nhiêu ngày.

### Màn 2 — Nạp dữ liệu Thích ứng kiểu Palantir Foundry từ 0 → 4/4 Trụ cột (`/hq/uploads`, dự án `PITCH-LIVE`, vai trò `admin@hbg.com` hoặc `pm@hbg.com`)
1. Chọn dự án **`PITCH-LIVE`** (đang trống 0 dữ liệu) -> bấm **+ Tải lên tệp mới**.
2. Thả file `03_Tien_do_Primavera_SaigonHorizon.xlsx`:
   - Mở **Hồ sơ cấu trúc tệp (Schema Profile)**: hệ thống tự đọc cột tiếng Anh (`Start`, `Finish`, `% Complete`), phân kiểu dữ liệu + tỷ lệ lấp đầy, và gợi ý `construction_schedule`.
   - Bấm **Xem trước** -> **Hoàn tất (Commit)** -> ngay tại Bước 4 hiện **Sơ đồ truy vết (`File -> Bảng -> Dòng dữ liệu`)** và các nút mở thẳng sang **Tiến độ & Thi công (Trụ 3)**, **Trung tâm điều khiển**, **Phòng điều hành sống**.
3. Nạp tiếp các file còn lại trong `data/pitch-demo-pack/` (`01_Shopdrawing`, `02_Vat_tu_Cung_ung`, `04_Thanh_toan_NCC_AP`, `05_Cong_no_CDT_AR`, `06_...csv`, `07_...zip`) -> quay lại `/hq?project=<PITCH_LIVE_ID>` cho thấy **cả 4 Trụ cột sáng lên tức thì từ dữ liệu vừa nạp**, kể cả nháp yêu cầu vật tư và 3 đề nghị thanh toán `PENDING`.

### Màn 3 — Phòng điều hành Sống (`/hq/command`, dự án `PITCH-2026`, `ceo@hbg.com`)
1. Chọn dòng **`PITCH-2026`** trong Ma trận sức khỏe danh mục.
2. Mở tab **2. Mặt bằng, Lịch & Nguyên nhân** -> bấm trực tiếp vào vùng **`THAP-A`** trên bản đồ polygon -> Gantt, đồ thị nguyên nhân và đường găng thu hẹp theo zone được chọn.
3. Bấm vào hạng mục găng để mở ngăn kéo **Object Inspector (`ObjectDrawer`)**: thấy ngay **Banner Tệp nguồn dữ liệu (`SH-03-TienDo-ThiCong-Master.xlsx`, mã SHA-256, nút Tải tệp gốc)**, quan hệ liên kết và Sơ đồ truy vết.

### Màn 4 — Hiện trường Mobile & Tạo Sự cố Mới (`/field/daily-report`, `/hq/issues`, `/hq/quality`, `/hq/rfis`)
- Mở `/field/daily-report` (khung 390px) của `site@hbg.com` minh họa kỹ sư công trường nhập nhật ký ngày, nhân lực và khối lượng tại nguồn.
- Tại `/hq/issues?project=<PITCH_2026_ID>`: mở `SH-QA-001` / `SH-RFI-001`, hoặc bấm **Tạo sự cố mới** (ví dụ: *"Thiếu van cân bằng DN150 tầng 12 Tháp A"*).

### Màn 5 — Trợ lý AI với Truy xuất File Nguồn & Kế hoạch Hành động 4 Mắt (`/hq/assistant` & `/hq/plan-change`)
1. Tại **`/hq/assistant`** (`PITCH-2026`):
   - Hỏi: `"Dự án đang chậm ở đâu và vì sao?"` (có thể bật **Chế độ nhanh từ dữ liệu gốc** để ra kết quả tức thì).
   - Chỉ ra thẻ **Nguồn tệp & Chứng từ gốc đã kiểm chứng**: hiện từng file Excel nguồn kèm tên sheet, mã SHA-256, nút **Xem sơ đồ truy vết** và **Tải tệp gốc** ngay trong câu trả lời AI.
   - Bấm trực tiếp vào bất kỳ thẻ trích dẫn nào -> mở ngay **`ObjectDrawer`** bên phải để kiểm chứng số liệu gốc và sơ đồ truy vết.
2. Tại **`/hq/plan-change?project=<PITCH_2026_ID>`**:
   - Đóng vai `pm@hbg.com` tạo đề xuất rút ngắn hạn hoàn thành hoặc chạy **`CTL-02`**: bước Thẩm định hiện **Kế hoạch hành động & Cổng phê duyệt 3 bước**, bấm vào tên bất kỳ hạng mục nào trong bảng so sánh Trước/Sau để truy ngược file Excel nguồn.
   - Chuyển sang `ceo@hbg.com`: **Phê duyệt & Áp dụng** -> thấy lịch mới & Baseline mới -> bấm **Hoàn tác (Rollback)** để chứng minh không mất dấu vết kiểm toán.

### Màn 6 — Kiểm toán Toàn cục & Dừng / Đóng Dự án (`/hq/explorer` & `/hq/suspensions`)
- Mở **`/hq/explorer?project=<PITCH_2026_ID>`** để duyệt mọi đối tượng toàn danh mục theo kiểu Foundry Ontology.
- Chọn **`DEMO-05`** (*Tạm dừng*) và **`DEMO-06`** (*Đã đóng*) để chứng minh đồng hồ nghĩa vụ (thanh toán, bảo lãnh, giữ lại) vẫn tiếp tục bám sát dù dự án đã tạm dừng hoặc đóng.
