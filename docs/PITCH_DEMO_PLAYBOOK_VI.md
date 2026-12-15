# Kịch bản Thuyết trình & Demo Trực tiếp cho Nhà đầu tư / Cuộc thi (5–7 phút)

> **Lưu ý dữ liệu:** Bản cài mới tinh (`npm run setup`) luôn khởi tạo hệ thống rỗng (0 dự án mẫu). Dự án trình diễn `PITCH-2026` (*Tổ hợp Tháp Tài chính Saigon Horizon*) và bộ 6 file nạp trực tiếp được tạo chủ động (**opt-in**) bằng lệnh dưới đây.

---

## 1. Chuẩn bị trước buổi Pitch (1 lệnh khôi phục sạch)

```bash
DATABASE_URL='postgresql://pmo_user:pmo_dev_pwd@127.0.0.1:5433/pmo' \
  node scripts/pitch-demo-setup.mjs --force
```

Lệnh này đồng thời:
1. Dựng lại dự án **`PITCH-2026` — Tổ hợp Tháp Tài chính Saigon Horizon** với toàn bộ mốc ngày tính động theo hôm nay (`businessToday()`), đầy đủ 4 trụ cột, 4 vùng mặt bằng có tọa độ polygon, đường găng CPM có liên kết phụ thuộc, QA/NCR/HSE, RFI, Sự cố, Nghĩa vụ AP/AR quá hạn, và hồ sơ nguồn gắn SHA-256 trong kho lưu trữ.
2. Sinh sẵn bộ **6 file đa định dạng** để upload trực tiếp ngay trên sân khấu tại `data/pitch-demo-pack/`:
   - `01_Tien_do_Primavera_SaigonHorizon.xlsx` — Excel tiếng Anh theo chuẩn Primavera (`Task ID`, `Activity Name`, `Start`, `Finish`, `% Complete`, `Duration`) kích hoạt **Foundry Schema Profiler** tự nhận dạng `construction_schedule`.
   - `02_Shopdrawing_ThapA_BoSung.xlsx` — Sổ bản vẽ Shopdrawing Tháp A bổ sung.
   - `03_Vat_tu_Cung_ung_BoSung.xlsx` — Bảng theo dõi cung ứng vật tư Tháp A (RMU 24kV, Ống đồng, Van cân bằng).
   - `04_Theo_doi_Vat_tu_Khong_STT.csv` — File CSV chuẩn hóa **không có cột `STT` ở cột đầu**, minh họa ingest thích ứng + truy vết dòng (`/api/uploads/:id/rows`).
   - `05_Danh_sach_Thau_phu_BoSung.xlsx` — Workbook đa sheet (tự bỏ qua sheet ma trận công việc, bóc tách danh sách nhà thầu phụ từ `THÔNG TIN TPTĐ`).
   - `06_Bo_ho_so_Batch_Upload.zip` — File nén ZIP hỗn hợp gồm: bảng tiến độ khối đế (`.xlsx` hợp lệ), bản vẽ PDF tham khảo (`SKIPPED_FORMAT`), và file sơ đồ điều hướng `FILE START.xlsx` (`SKIPPED_REFERENCE`).

### Tài khoản trình diễn (mật khẩu chung: `admin123`)
- **CEO / Chủ tịch (Quyền duyệt cuối & Điều hành danh mục):** `ceo@hbg.com`
- **PM (Quản lý dự án — Lập đề xuất / Mô phỏng / Tạo sự cố):** `pm@hbg.com`
- **Hiện trường (Kỹ sư công trường trên Mobile 390px):** `site@hbg.com`

---

## 2. Kịch bản Demo 6 Màn (5–7 phút)

### Màn 1 — Trung tâm Điều khiển Danh mục (`/hq`, vai trò `ceo@hbg.com`)
- Cho thấy ngay **4 thẻ Trụ cột** nằm trọn trên một màn hình: **Bản vẽ & Trình duyệt**, **Vật tư & Mua hàng**, **Tiến độ & Hiện trường**, **Thanh toán & Dòng tiền**, cùng nút truy cập nhanh (`Chi tiết`, `Bảng dữ liệu`, `Mở trụ cột →`).
- Cuộn xuống **Cần xử lý (`ActionQueue`)** và phần phân tích 2 cột để chỉ ra: *dự án nào chậm, trễ bao nhiêu ngày, việc nào đang quá hạn, ai đang giữ việc*.

### Màn 2 — Nạp dữ liệu đa nguồn thích ứng kiểu Foundry (`/hq/uploads`, vai trò `pm@hbg.com` hoặc `admin@hbg.com`)
> *(Theo phân quyền RBAC của hệ thống, CEO xem toàn danh mục và duyệt quyết định, còn PM/Admin là người trực tiếp upload/cấu hình nguồn dữ liệu).*
1. Kéo thả file `data/pitch-demo-pack/01_Tien_do_Primavera_SaigonHorizon.xlsx` -> bấm Mở rộng bảng **Hồ sơ cấu trúc tệp (Schema Profile)**: hệ thống tự đọc cột tiếng Anh (`Start`, `Finish`, `% Complete`), suy luận kiểu dữ liệu `date`/`percent`/`number` và đề xuất `construction_schedule` dù tên cột hoàn toàn khác mẫu nội bộ -> chọn dự án `PITCH-2026` -> bấm **Xem trước & Lưu** -> **Commit**.
2. Nạp nhanh file `04_Theo_doi_Vat_tu_Khong_STT.csv` (chọn `work_management`) để chứng minh CSV không cột `STT` vẫn nạp trọn vẹn 4 dòng và truy vết tới từng dòng trong bảng.
3. Chọn chế độ **Upload Hàng loạt / ZIP** và nạp `06_Bo_ho_so_Batch_Upload.zip`: hệ thống tự tách từng tệp trong kho nén, đưa bảng tiến độ vào hàng chờ và tự gắn nhãn bỏ qua minh bạch (`SKIPPED_FORMAT` cho `.pdf`, `SKIPPED_REFERENCE` cho `FILE START.xlsx`).

### Màn 3 — Phòng điều hành Sống (`/hq/command`)
1. Chọn dòng **`PITCH-2026`** trong Ma trận sức khỏe danh mục.
2. Mở tab **2. Mặt bằng, Lịch & Nguyên nhân**:
   - Bấm trực tiếp vào vùng **`THAP-A`** trên bản đồ polygon (`HAM-B1`, `PODIUM`, `THAP-A`, `THAP-B`) -> Gantt, đồ thị nguyên nhân và danh sách hạng mục đường găng tự thu hẹp theo đúng zone được chọn.
   - Bấm vào hạng mục găng để mở ngăn kéo chi tiết (`ObjectDrawer`) xem liên kết nhân quả.
3. Chuyển tab **4. Tự dựng biểu đồ** (`VisualBuilder`) để chứng minh lớp BI không cần xuất Excel thủ công.

### Màn 4 — Hiện trường Mobile & Báo cáo Sự cố (`/field/daily-report`, `/hq/issues`, `/hq/quality`, `/hq/rfis`)
- Mở `/field/daily-report` (khung 390px) của `site@hbg.com` cho thấy kỹ sư nhập nhật ký ngày, nhân lực, khối lượng một lần ngay tại nguồn.
- Tại `/hq/issues?project=<PITCH_ID>` (hoặc `/hq/quality?project=<PITCH_ID>`, `/hq/rfis?project=<PITCH_ID>`): mở thử `SH-QA-001` / `SH-NCR-001` / `SH-RFI-001`, hoặc bấm **Tạo sự cố mới** ngay trên màn hình (ví dụ: *"Thiếu van cân bằng DN150 tầng 12 Tháp A"*).

### Màn 5 — Trợ lý AI 3 Pipeline & Phê duyệt 4 Mắt (`/hq/assistant` & `/hq/plan-change`)
1. Tại **`/hq/assistant`**:
   - Chọn dự án `PITCH-2026`, hỏi trong tab **Hỏi đáp**:
     - Câu mẫu 1: `"Dự án đang chậm ở đâu và vì sao?"`
     - Câu mẫu 2: `"Tổng hợp điểm nghẽn bản vẽ, vật tư và nghĩa vụ thanh toán của dự án"`
   - Thử bật **Chế độ nhanh không cần LLM** để chứng minh ngay cả khi tắt AI, engine xác định vẫn trả lời có mã trích dẫn `[#project:...]` `[#activity:...]` bấm kiểm chứng được.
   - Chuyển nhanh sang tab **Đề xuất** (có badge đếm số nháp chờ duyệt) và **Cập nhật tiến độ** (nút chọn nhanh hạng mục + bộ đếm tiến trình 3 bước).
2. Tại **`/hq/plan-change?project=<PITCH_ID>`**:
   - Đóng vai `pm@hbg.com` chạy mô phỏng nén tiến độ (**`CTL-02`** hoặc chọn ngày đích sớm hơn 30 ngày so với mốc hoàn thành hiện tại): Engine trả về số ngày rút được (ví dụ **13 ngày** trên 7 hạng mục găng), tác động nhân lực/chi phí, và tự khóa **PM không thể tự duyệt bước cuối (403)**.
   - Chuyển sang `ceo@hbg.com`: bấm **Phê duyệt & Áp dụng** -> thấy lịch rút ngắn chính thức -> bấm **Hoàn tác (Rollback)** để chứng minh toàn bộ thay đổi kế hoạch đều có dấu vết kiểm toán 4 mắt và hoàn tác được an toàn.

### Màn 6 — Truy vết Nguồn gốc & Dừng / Đóng Dự án (`/hq/explorer` & `/hq/suspensions`)
- Mở **`/hq/explorer?project=<PITCH_ID>`** hoặc bấm vào tệp `SH-Baseline-Master-Goc.xlsx` để truy ngược từng bản ghi thi công/bản vẽ/vật tư về đúng tệp nguồn có mã băm SHA-256.
- Quay lại màn hình danh mục chọn **`DEMO-05`** (*Tạm dừng*) và **`DEMO-06`** (*Đã đóng*) để chỉ ra đồng hồ nghĩa vụ thanh toán/bảo lãnh vẫn tiếp tục hiển thị ở hộp thư điều hành, không mất mạch dù dự án tạm dừng hay đã đóng.
