# Sổ Tay Demo Trực Tiếp Cho Nhà Đầu Tư — O-NEXUS (Cầm Tay Chỉ Việc)

> **Cập nhật lần cuối:** `2026-12-31` · sau khi hoàn tất **Pha 0 + Pha 1 + các hạng mục trước demo của Pha 3** và reset sạch `PITCH-LIVE` về **0 tệp upload**.
>
> **ID dự án thật đang sẵn sàng trong DB hiện tại:**
> - **`PITCH-2026` (Saigon Horizon — có sẵn dữ liệu đầy đủ 4 trụ cột):** **`id = 1635`** *(4 upload, 4 zone)*
> - **`PITCH-LIVE` (Khu Đô thị Ven Sông — trống sạch để nạp trực tiếp):** **`id = 1636`** *(**0 upload**, 4 zone)*
> - **`DEMO-05` (Đập thủy điện — có sẵn 1 bản ghi tạm dừng mẫu `ACTIVE`):** **`id = 1601`** *(hold `#1`, từ `2026-12-13`, `45 ngày`)*
> - **`DEMO-06` (Trường học — dự án đã đóng, vẫn giữ đồng hồ nghĩa vụ):** **`id = 1602`**
>
> **Lưu ý quan trọng:** Bản cài mới (`npm run setup`) luôn **rỗng 100%** (0 dự án mẫu). Bộ dữ liệu demo `PITCH-2026`, `PITCH-LIVE`, bản ghi tạm dừng `DEMO-05` và 7 tệp upload chỉ được tạo opt-in qua `node scripts/pitch-demo-setup.mjs --force`. Mỗi lần chạy lại `--force`, terminal sẽ in **2 ID mới** cho `PITCH-2026` và `PITCH-LIVE`.

---

## PHẦN 0 — Chuẩn bị máy TRƯỚC khi gọi nhà đầu tư (5 phút, chưa share màn hình)

1. **Mở thư mục chứa 7 file mẫu để lát bấm chọn cho nhanh:**
   - Mở **File Explorer** trên Windows (biểu tượng thư mục màu vàng).
   - Bấm vào thanh địa chỉ ở trên cùng, dán dòng này rồi nhấn `Enter`:
     ```text
     \\wsl.localhost\Ubuntu-24.04\home\vutun\pmo_project_procore\data\pitch-demo-pack
     ```
   - *(Mẹo chống chậm)*: Bấm `Ctrl + A` → `Ctrl + C` để copy cả 7 file ra `C:\demo-pack`. Khi mở hộp thoại chọn file của Chrome/Edge sẽ hiện tức thì.
   - Kiểm tra đủ **7 tệp**:
     1. `01_Shopdrawing_ThapA_BoSung.xlsx`
     2. `02_Vat_tu_Cung_ung_BoSung.xlsx`
     3. `03_Tien_do_Primavera_SaigonHorizon.xlsx`
     4. `04_Thanh_toan_NCC_AP_SaigonHorizon.xlsx`
     5. `05_Cong_no_CDT_AR_SaigonHorizon.xlsx`
     6. `06_Theo_doi_Vat_tu_Khong_STT.csv`
     7. `07_Bo_ho_so_Batch_Upload.zip` *(bên trong gồm: `TIẾN ĐỘ THI CÔNG/MEP-SH-CSP-PODIUM.xlsx`, `TIẾN ĐỘ SHOP/Ban_ve_tham_khao_ThapA.pdf`, `FILE START.xlsx`)*

2. **Kiểm tra máy chủ đang phục vụ thật:**
   ```bash
   curl -sS http://127.0.0.1:3000/api/ready
   ```
   Phải thấy `"status":"ok"` và `"db":{"ok":true,...}`.

3. **Mở sẵn 4 cửa sổ trình duyệt khác nhau (dùng Profile hoặc Ẩn danh để không đá phiên nhau):**
   - Tất cả 8 tài khoản `@hbg.com` đều dùng **mật khẩu chung: `admin123`**.

   | Cửa sổ | Cách mở | Tài khoản | Link mở sẵn |
   |---|---|---|---|
   | **Cửa sổ 1 (Chính, `1920×1080`)** | Chrome thường | `ceo@hbg.com` | `http://127.0.0.1:3000/hq?project=1635` |
   | **Cửa sổ 2 (Vai Kỹ thuật)** | Chrome Profile 2 / Edge | `technical@hbg.com` | `http://127.0.0.1:3000/hq/submittals?project=1636` |
   | **Cửa sổ 3 (Vai Admin — nạp file)** | Chrome Ẩn danh / Firefox | `admin@hbg.com` | `http://127.0.0.1:3000/hq/uploads?project=1636` |
   | **Cửa sổ 4 (Điện thoại `390px`)** | Chrome Profile khác, kéo hẹp `390px` (hoặc `F12` → Mobile) | `site@hbg.com` | `http://127.0.0.1:3000/field` |

4. **Ở Cửa sổ 1 (`ceo@hbg.com`), mở sẵn thêm 3 tab phụ + 1 tab Slide tuỳ chọn:**
   - **Tab 2 (Phòng điều hành):** `http://127.0.0.1:3000/hq/command?project=1635`
   - **Tab 3 (Trợ lý AI):** `http://127.0.0.1:3000/hq/assistant?project=1635` → **tích sẵn ô** **`Chế độ nhanh từ dữ liệu gốc (không chờ model AI)`**
   - **Tab 4 (Dự án đã đóng):** `http://127.0.0.1:3000/hq?project=1602` *(mã `DEMO-06`)*
   - **Tab 5 (Tuỳ chọn — Slide Deck offline):** kéo thả `docs/pitch/O-NEXUS_VC_PITCH_DECK.html` vào tab mới (`→` chuyển slide, `N` bật lời thoại, `F` toàn màn hình).

5. **Kiểm tra giao diện góc trên:** chuyển sang **VI** (Tiếng Việt) và **Light** *(hoặc **Dark** — cả hai chế độ đều đã chuẩn hoá tương phản WCAG AA, nhấn màu xanh `#60a5fa` dịu mắt)*.

6. **Chỉ chia sẻ màn hình Cửa sổ 1.**

---

## PHẦN 1 — Mở đầu (1 phút · Cửa sổ 1, Tab 1: `/hq?project=1635`)

- **Thao tác:** Rê chuột chậm qua **4 thẻ trụ cột** (`Thi công`, `Bản vẽ shop`, `Vật tư`, `Thanh toán`), rồi chỉ vào khối **Cần xử lý** (`SH-SUB-01`, `SH-PR-02` trị giá 4,2 tỷ quá hạn, và sự cố đường găng `CRITICAL`).
- **Lời thoại:**
  > *"Xin chào anh chị. Hôm nay em demo trực tiếp trên sản phẩm chạy thật, không dùng slide dựng sẵn. Trong xây dựng, mất tiền lớn nhất không phải do thiếu phần mềm kế toán, mà do **thông tin đến chậm hơn vấn đề**. Bản vẽ một nơi, vật tư một file, hiện trường nhắn Zalo, kế toán giữ sổ công nợ riêng.*
  > *O-NEXUS gom cả 4 khâu vào **một màn hình duy nhất**. Nhìn vào đây anh chị thấy ngay hồ sơ `SH-SUB-01` chờ duyệt, đề nghị thanh toán `SH-PR-02` (4,2 tỷ) quá hạn và sự cố `CRITICAL` đang làm tắc đường găng Chiller ở Tháp A.*
  > *Câu hỏi nhà đầu tư nào cũng hỏi: **dữ liệu này từ đâu vào? Có bắt nhân viên nhập tay lại từ đầu không?** Em chứng minh ngay trên một dự án **trống trơn 0 file**."*

---

## PHẦN 2 — Nạp dữ liệu từ 0 vào `PITCH-LIVE` (`id = 1636`) (3–4 phút)

> **Điểm mới đã hoàn thiện:** Cả **7/7 tệp** nay đều **tự nhận diện đúng 100%** ở backend Schema Profiler — **KHÔNG còn phải đổi dropdown thủ công** cho file `05`, `02`, hay `06` như trước!
>
> **Công thức bấm chung cho File `01` → `06`:**
> 1. Chọn file từ máy tính → bấm **`Tải lên →`**
> 2. Đợi hệ thống nhận diện tự động cấu trúc cột (chỉ ~0,5 giây) → kiểm tra ô **`Loại:`** → bấm **`Xem trước →`**
> 3. Bấm **`Xác nhận Insert`**
> 4. Dừng 2 giây ở màn **`Insert thành công!`** kèm **`Sơ đồ truy vết từ tệp gốc đến bảng dữ liệu`** → bấm **`Đóng`**.

### Bước 2.1 — Cửa sổ 2 (`technical@hbg.com`, `/hq/submittals?project=1636`)
- **Thao tác:**
  1. Bấm nút **`Nạp tệp dữ liệu`** → chọn **`01_Shopdrawing_ThapA_BoSung.xlsx`** → bấm **`Tải lên →`**.
  2. Ô **`Loại:`** tự nhận **`Shop Drawing`** → bấm **`Xem trước →`** → bấm **`Xác nhận Insert`** (`3 dòng OK, 0 dòng lỗi`).
  3. Chỉ **`Sơ đồ truy vết từ tệp gốc đến bảng dữ liệu`** + mã **SHA-256** → bấm **`Đóng`**.
- **Lời thoại:** *"Kỹ sư kỹ thuật tự thả thẳng file Excel bản vẽ vào đúng Trụ 1 theo quyền của mình — không cần IT, vừa xong đã có sơ đồ truy vết SHA-256."*

### Bước 2.2 — Cửa sổ 3 (`admin@hbg.com`, `/hq/uploads?project=1636`)
Lần lượt bấm **`Tải lên tệp mới`** cho 6 tệp còn lại:

1. **`03_Tien_do_Primavera_SaigonHorizon.xlsx`** *(nạp trước để khoe Schema Profiler)*:
   - Tự nhận **`Construction Schedule`** → bấm **`Xem trước →`**.
   - **Dừng 5 giây** chỉ vào khung **`Hồ sơ cấu trúc dữ liệu (Schema Profile)`** (`Task ID`, `Activity Name`, `Start`, `Finish`, `% Complete`, tỷ lệ ô có dữ liệu).
   - Bấm **`Xác nhận Insert`** (`4 dòng OK, 0 dòng lỗi`) → **`Đóng`**.
   - **Lời thoại:** *"File Primavera tiếng Anh được tự đọc kiểu dữ liệu và tỷ lệ điền ngay ở bước xem trước — không bắt nhà thầu đổi sang mẫu của phần mềm."*

2. **`02_Vat_tu_Cung_ung_BoSung.xlsx`**:
   - Tự nhận **`Material Supply`** *(không còn bị nhầm sang bảng tiền `Supplier Payment`)* → **`Xem trước →`** → **`Xác nhận Insert`** (`3 dòng OK, 0 dòng lỗi`) → **`Đóng`**.
   - **Lời thoại:** *"File vật tư tự ghi ngày dự kiến giao / thực giao và tự sinh nháp yêu cầu vật tư (`MR`) sang mua hàng."*

3. **`04_Thanh_toan_NCC_AP_SaigonHorizon.xlsx`**:
   - Tự nhận **`Supplier Payment`** → **`Xem trước →`** → **`Xác nhận Insert`** (`3 dòng OK, 0 dòng lỗi`) → **`Đóng`**.
   - **Lời thoại:** *"An toàn tài chính (SP-1a): mọi đề nghị thanh toán nạp từ Excel **bắt buộc dừng ở `PENDING`**, không bao giờ tự ghi thành 'Đã chi tiền'."*

4. **`05_Cong_no_CDT_AR_SaigonHorizon.xlsx`**:
   - **Tự nhận `Payment Ar`** *(không còn bị đoán nhầm `Supplier Payment` hay khoá 0 dòng!)* → **`Xem trước →`** *(thấy **6 dòng**, tự bỏ qua sheet tổng hợp `Sum`)* → **`Xác nhận Insert`** (`6 dòng OK, 0 dòng lỗi`) → **`Đóng`**.
   - **Lời thoại:** *"Sổ công nợ phải thu CĐT (AR) tự nhận đúng loại, tự bỏ qua sheet `Sum` để không bao giờ cộng trùng hai lần."*

5. **`06_Theo_doi_Vat_tu_Khong_STT.csv`**:
   - **Tự nhận `Work Management`** *(không còn để trống!)* kèm dòng thông báo xanh/vàng giải thích tệp CSV nạp vào bảng dữ liệu chung → **`Xem trước →`** (`4 dòng`) → **`Xác nhận Insert`** (`4 dòng OK, 0 dòng lỗi`) → **`Đóng`**.
   - **Lời thoại:** *"Ngay cả file CSV hiện trường thiếu cột `STT` vẫn tự khớp luồng nạp bảng chung gọn gàng."*

6. **`07_Bo_ho_so_Batch_Upload.zip`** *(ZIP hỗn hợp)*:
   - Bấm **`Tải lên tệp mới`** → chuyển tab **`Nhiều file / cả folder / .zip`** → bấm **`Chọn nhiều file`** → chọn **`07_Bo_ho_so_Batch_Upload.zip`**.
   - Kết quả hiện ngay: **`Lô zip: 2 đã stage, 1 bỏ qua / 3 mục`** (`.pdf` bị gắn `SKIPPED_FORMAT`).
   - Đóng wizard; ngoài `/hq/uploads`, có thể bấm **`Phân loại file đã nạp`** để gắn **`SKIPPED_REFERENCE`** cho `FILE START.xlsx`, và nếu lô nào có dòng lỗi/trùng lặp thì bung mục **`Chi tiết dòng lỗi / cảnh báo trùng`** (có nút **`Tải CSV dòng lỗi`** — Dead-Letter Queue).
   - **Lời thoại:** *"Nhà thầu gửi cả cục ZIP lộn xộn: phần mềm tự tách tệp hợp lệ, loại PDF/tệp tham khảo kèm lý do rõ ràng và cung cấp bảng dòng lỗi xuất CSV."*

> **Trạng thái thật của 4 thẻ trụ cột trên `/hq?project=1636` sau khi nạp đủ 7 tệp (nói trung thực 100%):**
> - **Bản vẽ shop:** `1 mục` quá hạn (`3 bản vẽ`: 1 Đã duyệt, 1 Bản nháp, 1 Đã trình).
> - **Vật tư:** `0 mục` quá hạn (**`Không có việc quá hạn`**, `3 vật tư`: 1 Đã giao, 2 Chưa đến hạn, **`0 Chưa có ngày giao`**).
> - **Thi công:** `0 / 4` (`Cần theo dõi` — ghi chú rõ *"Thiếu trọng số hạng mục đã duyệt hoặc tiến độ ghi nhận"*).
> - **Thanh toán:** `Chưa có dữ liệu` (`Có việc quá hạn` — **`Yêu cầu thanh toán quá hạn: 1 mục`**, ghi chú rõ *"Thiếu số liệu chi trả hoặc giá trị hợp đồng"* vì SP-1a giữ `PENDING`).

---

## PHẦN 3 — Phòng điều hành Sống, Bản đồ Mặt bằng & Truy vết 2 cú bấm (2 phút)

- **Chuyển về Cửa sổ 1 (`ceo@hbg.com`), Tab 2 (`/hq/command?project=1635`):**
  1. Ở tab **`1. Tổng quan & Độ tươi`**, chỉ nhanh **Đường cong tiến độ (S-curve)**, **Độ tươi & phần thiếu theo miền** và **Lookahead 6 tuần tới**.
  2. Bấm tab **`2. Mặt bằng, Lịch & Nguyên nhân`**.
  3. Bấm vùng **`THAP-A`** trên **ZoneMap** → Gantt và đồ thị nguyên nhân tự thu hẹp đúng khu `THAP-A`. *(Nếu dự án chưa có link cứng trong DB, đồ thị hiện rõ badge **`Liên kết tuần tự suy diễn`** — không bao giờ giả vờ là phụ thuộc cứng!)*
  4. Cuộn xuống **Gantt** → bấm vào **1 dòng hạng mục** → **`ObjectDrawer`** mở ra.
  5. Chỉ **3 bằng chứng kiểm toán**: **`TỆP NGUỒN DỮ LIỆU`**, mã **`SHA-256`** kèm nút **`Sao chép SHA-256`** (copy đủ 64 ký tự), và nút **`Tải tệp gốc`**.
- **Lời thoại:**
  > *"Bấm **Tháp A** trên mặt bằng — mọi thứ co về Tháp A. Nghi ngờ số liệu nào, bấm đúng **1 cái** mở thẳng tới file Excel gốc có dấu vân tay SHA-256, copy mã băm và tải tệp gốc đối chiếu tại chỗ."*

---

## PHẦN 4 — Trợ lý AI "Không bao giờ bịa số" (1,5 phút)

- **Chuyển sang Cửa sổ 1, Tab 3 (`/hq/assistant?project=1635`):**
  1. Đảm bảo đã tích ô **`Chế độ nhanh từ dữ liệu gốc (không chờ model AI)`**.
  2. Gõ: `Dự án đang chậm ở đâu và vì sao?` → bấm **`Hỏi`**.
  3. Chỉ kết quả trả về dưới 1 giây:
     - Bảng chỉ số xác định kèm cột nguồn và độ tin cậy.
     - Dòng nguồn dưới từng nhận định đã hiển thị rõ **`Nguồn dữ liệu · Sự cố #...`**, **`Hạng mục thi công #...`**, **`Hồ sơ trình duyệt #...`** *(không còn lỗi "Chưa có dữ liệu")*.
     - **Bấm cả `Xem nguồn`** lẫn **chip tên file `.xlsx` màu xanh** (vd `SH-03-TienDo-ThiCong-Master.xlsx`) → `ObjectDrawer` mở ra kèm SHA-256 & `Tải tệp gốc`.
- **Lời thoại:**
  > *"AI ở O-NEXUS **không được phép tự tính số**. Engine toán học dùng **số nguyên micro 0% sai số**; toàn bộ chữ số bị che trước khi gửi LLM ngoài. Thậm chí tắt hẳn model ngoài như em đang bật, câu trả lời và bằng chứng file gốc vẫn ra trong 1 giây."*

---

## PHẦN 5 — AI Đề xuất → Mô phỏng → Duyệt 4 mắt → Áp dụng → Hoàn tác (2 phút)

- **Quay lại Cửa sổ 1, Tab 2 (`/hq/command?project=1635`):**
  1. Bấm tab **`3. Nghĩa vụ & Đề xuất AI`**.
  2. Có 2 lối vào rõ ràng: bấm **`Đề xuất AI: nén lịch 7 ngày`** *(hoặc bấm trực tiếp nút **`Mở 6 kịch bản điều phối (CTL-01..06)`** để khoe trọn bộ 6 kịch bản!)*
  3. Chọn **`Kịch bản nén tiến độ (CTL-02)`** → bấm **`Mô phỏng`** → xem so sánh ngày hoàn thành **trước vs sau**, chi phí ước tính và rủi ro.
  4. Tích **`Tôi hiểu đây là mô phỏng`**.
  5. Bấm **`Áp dụng làm baseline`** → nhập lý do (`Thử nghiệm rút đường găng Tháp A`) → xác nhận.
  6. Ngay sau đó bấm **`Hoàn tác`** → nhập lý do (`Hoàn trả baseline sau buổi demo`) → xác nhận.
- **Lời thoại:**
  > *"AI chỉ đề xuất trong Sandbox. Con người mô phỏng, xác nhận và ghi lý do mới đổi được baseline — và **hoàn tác 1 cú bấm**. Đặc biệt, bảng **`audit_log` đã khoá bất biến bằng PostgreSQL trigger (`9999cv`)**: cấm `UPDATE` tuyệt đối kể cả với chủ DB, và cấm `DELETE/TRUNCATE` với ứng dụng (`pmo_app`)."*

---

## PHẦN 6 — Lướt nhanh 4 Trụ cột chuyên sâu & Quản trị (1 phút)

Lướt **10–15 giây** mỗi mục từ menu trái (Cửa sổ 1):
1. **Trụ 1 (Kỹ thuật):** `/hq/submittals`, `/hq/rfis`, `/hq/quality` — chuỗi revision, RFI, NCR/QA/HSE.
2. **Trụ 2 (Vật tư):** `/hq/procurement` — `MR` → `PO` → `GRN` → tồn kho.
3. **Trụ 3 (Tiến độ & Nhân lực):** `/hq/progress`, `/hq/manpower`, `/hq/daily-report` — nhật ký duyệt xong khoá cứng, sai bắt buộc Huỷ kèm lý do.
4. **Trụ 4 (Thanh toán & Pháp lý):** `/hq/payment` — AP + AR, retention, trần tạm ứng, đồng hồ **14 ngày làm việc**.
5. **Khai phá & Quản trị:**
   - `/hq/explorer?project=1635` — **18 loại đối tượng Ontology** liên kết 2 chiều (`work_item`, `material_request`, `goods_receipt`, `invoice`, `ar_contract`, `rfi`, `drawing_sheet`…).
   - `/hq/audit` (xuất CSV kiểm toán bất biến), `/hq/backups` (sao lưu `pg_dump` qua role riêng `pmo_backup`).
   - `/hq/bim` — trình xem **BIM 3D IFC** chạy trực tiếp trên trình duyệt *(nói trung thực: bản demo này chưa nạp sẵn file `.ifc` mẫu nên chỉ giới thiệu năng lực)*.
- **5 cổng kiểm soát G1–G5:** bản vẽ chưa duyệt đủ thì báo chặn mua vật tư, vật tư chưa về đủ thì cảnh báo huy động hiện trường, khối lượng chưa xác nhận thì chưa lên thanh toán.

---

## PHẦN 7 — Điện thoại Hiện trường `390px` & Bảo mật Phân quyền thật (1 phút)

- **Chuyển sang Cửa sổ 4 (`site@hbg.com`, `390px`, `/field`):**
  - Toàn bộ nút chạm ≥ `44px` trên cả điện thoại lẫn tablet (`768px`), **0 tràn ngang**, sáng/tối đều rõ nét.
- **Lời thoại:**
  > *"Kỹ sư hiện trường chỉ thấy việc mình làm ngoài công trường. Không thấy đơn giá hợp đồng, công nợ hay thanh toán — bị **chặn ngay từ API (403)**, chặn khi tải file gốc (**404 ẩn luôn sự tồn tại**), và chặn cả trong **Trợ lý AI**."*

---

## PHẦN 8 — Dự án Đã đóng & Tạm dừng (45 giây)

1. **Tab 4 (`/hq?project=1602` — `DEMO-06`):** chỉ nhãn **`CLOSED` (đã đóng)** và **2 nghĩa vụ quá hạn vẫn sống trong Cần xử lý** (`DEMO06-PR-01`, `DEMO06-PR-02`).
2. **Mở `/hq/suspensions?project=1601` (`DEMO-05`):** khung **`Lịch sử tạm dừng · 1`** **tự mở sẵn**, hiện bản ghi mẫu **`ACTIVE`** (*"Tạm dừng thi công theo yêu cầu đánh giá an toàn đập mùa mưa lũ"*, bắt đầu `2026-12-13`, dự kiến `45 ngày`).
- **Lời thoại:** *"Dự án đã đóng hay tạm dừng vẫn giữ sống đồng hồ bảo lãnh và công nợ để không bao giờ thất thoát nghĩa vụ."*

---

## PHẦN 9 — Câu chốt chào mời Nhà đầu tư (1 phút)

- **Quay về Tab 1 (`/hq?project=1635`) hoặc Tab 5 (Slide Deck HTML):**
  > *"Điều làm O-NEXUS vượt Procore không phải vì nhiều bảng hơn, mà vì **5 trụ kỹ thuật chạy thật** trên **1 DB Postgres 16 + pgvector + RLS cách ly tenant + số nguyên micro 0% sai số**:*
  > *1. Thả thẳng Excel / Primavera / CSV / ZIP thật vào dùng ngay.*
  > *2. Ontology 18 đối tượng liên kết 2 chiều, truy vết ≤2 cú bấm về file gốc SHA-256.*
  > *3. AI xác định, không bịa số, tắt model ngoài vẫn chạy.*
  > *4. Mọi thay đổi đều mô phỏng trước, duyệt 4 mắt, hoàn tác được, và `audit_log` khoá bất biến bằng DB trigger.*
  > *5. **Định giá theo dự án, không giới hạn người dùng** — mời miễn phí cả nhà thầu phụ & TVGS.*
  > *Chiến lược **Land & Expand**: bắt đầu bằng **pilot 2 tuần** trên chính bộ file Excel thật của khách, chứng minh ROI ngay rồi mở rộng toàn danh mục & kết nối ERP (MISA/Bravo/SAP)."*

---

## Bảng 6 Câu Hỏi "Khoai" Nhất & Trả Lời Ngắn

| Nhà đầu tư hỏi | Trả lời gọn trong 2 câu |
|---|---|
| *"Nhà thầu quen Excel/Zalo, sao chịu đổi?"* | *"Chúng em **không bắt bỏ Excel ngày đầu**. Họ thả thẳng file đang có vào, hệ thống tự hiểu tiếng Việt/Anh và mời nhà thầu phụ miễn phí."* |
| *"Khác gì Procore / Autodesk?"* | *"Procore tính phí theo đầu người rất đắt, không có tiếng Việt và đứt mạch AP/AR kiểu VN. O-NEXUS **gom đủ 4 trụ trên 1 DB**, **tính phí theo dự án không giới hạn user**."* |
| *"AI bịa số tiền thì sao?"* | *"Không thể bịa: engine toán học dùng **số nguyên micro**, chữ số bị **che trước khi gửi LLM**, và mọi trích dẫn đều mở được **file Excel gốc SHA-256**."* |
| *"Có bị lộ đơn giá / sửa nhật ký không?"* | *"Dữ liệu cách ly bằng **PostgreSQL RLS**, nội bộ chặn theo **8 vai trò** từ API tới file tải về (**404**). Bảng **`audit_log` khoá bất biến bằng DB trigger (`9999cv`)**."* |
| *"Trùng với MISA / SAP / Bravo không?"* | *"Không trùng: ERP ghi sổ **sau** khi có chứng từ; O-NEXUS chặn đứt gãy **trước** khi tiền xuất ra rồi đẩy sổ AP sang ERP qua SFTP/Webhook."* |
| *"Giao diện mẫu hay chạy thật?"* | *"Chạy thật 100% trước mắt anh chị: Postgres 16 + pgvector, **114 migration, 61 router API, 16 bộ đọc file**, kiểm thử CI 14 suite + gần 400 bài E2E."* |

---

## Bảng Cứu Hộ 5 Giây Khi Lỡ Tay

| Sự cố | Cách xử lý ngay |
|---|---|
| Lỡ nạp sai hoặc muốn reset `PITCH-LIVE` về 0 | `DATABASE_URL='postgresql://pmo_user:pmo_dev_pwd@127.0.0.1:5433/pmo' node scripts/pitch-demo-setup.mjs --force` *(cập nhật 2 ID mới in ra!)* |
| Trợ lý AI chậm hoặc lỗi mạng | Tích **`Chế độ nhanh từ dữ liệu gốc (không chờ model AI)`** rồi bấm **`Hỏi`** |
| API/DB bị treo | `systemctl --user restart pmo-db.service pmo-api.service` rồi kiểm `curl -sS http://127.0.0.1:3000/api/ready` |
| Hộp thoại chọn file không thấy thư mục | Dán vào ô File name: `\\wsl.localhost\Ubuntu-24.04\home\vutun\pmo_project_procore\data\pitch-demo-pack` |
