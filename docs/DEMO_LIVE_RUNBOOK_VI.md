# Sổ Tay Demo Trực Tiếp (Không Dùng Slide) — O-NEXUS

> **Mục tiêu:** Mở file này trên màn hình phụ (hoặc điện thoại) khi thuyết trình **12 phút trực tiếp trên sản phẩm**. Mọi đường dẫn tệp (cả **Windows Explorer** lẫn **WSL**), tài khoản, nút bấm và giá trị dropdown đều đã đối chiếu với UI thực tế.
>
> **Ghi chú dữ liệu sạch:** Bản cài mới (`npm run setup`) luôn rỗng (0 dự án mẫu). Bộ dữ liệu demo `PITCH-2026` / `PITCH-LIVE`, 8 tài khoản vai trò và 7 tệp upload được tạo bằng lệnh `--force` bên dưới.

---

## 1. Đường dẫn Tệp & Tài nguyên (Copy-Paste trực tiếp)

### Thư mục 7 tệp Demo Pack
- **Dán vào thanh địa chỉ Windows Explorer / hộp thoại chọn file của Chrome/Edge:**
  ```text
  \\wsl.localhost\Ubuntu-24.04\home\vutun\pmo_project_procore\data\pitch-demo-pack
  ```
- **Trong WSL / Terminal:**
  ```bash
  ~/pmo_project_procore/data/pitch-demo-pack/
  ```
- **Mẹo nhanh cho giờ G:** Mở thư mục trên trong Explorer rồi copy cả thư mục ra `C:\demo-pack` (nếu muốn hộp thoại chọn file Windows mở nhanh tức thì, không phải chờ SMB/WSL).

### Danh sách đủ 7 tệp trong thư mục (theo đúng thứ tự nạp)
1. `01_Shopdrawing_ThapA_BoSung.xlsx`
2. `02_Vat_tu_Cung_ung_BoSung.xlsx`
3. `03_Tien_do_Primavera_SaigonHorizon.xlsx`
4. `04_Thanh_toan_NCC_AP_SaigonHorizon.xlsx`
5. `05_Cong_no_CDT_AR_SaigonHorizon.xlsx`
6. `06_Theo_doi_Vat_tu_Khong_STT.csv`
7. `07_Bo_ho_so_Batch_Upload.zip` *(bên trong gồm 3 mục: `TIẾN ĐỘ THI CÔNG/MEP-SH-CSP-PODIUM.xlsx`, `TIẾN ĐỘ SHOP/Ban_ve_tham_khao_ThapA.pdf`, `FILE START.xlsx`)*

### Tài khoản demo (mật khẩu chung: `admin123`)
| Mục đích | Email | Gợi ý cửa sổ trình duyệt |
|---|---|---|
| Mở đầu, Mặt bằng, AI, 4 mắt, Dự án đóng | `ceo@hbg.com` | **Profile 1** (màn chính `1920×1080`, Tiếng Việt, Light) |
| Nạp file `01` (Trụ 1 Shopdrawing) | `technical@hbg.com` | **Profile 2** (hoặc cửa sổ Ẩn danh 1) |
| Nạp file `02` → `07` + ZIP hàng loạt | `admin@hbg.com` | **Profile 3** (hoặc cửa sổ Ẩn danh 2) |
| Xem giao diện hiện trường (`390px`) | `site@hbg.com` | **Cửa sổ thu hẹp `390px`** (hoặc DevTools Mobile) |

> Mật khẩu cho cả 8 tài khoản `@hbg.com` đều là **`admin123`**. Dùng nhiều Profile/Ẩn danh giúp **đổi vai trong 1 giây**, không phải đăng xuất/đăng nhập lại trước mặt người xem.

---

## 2. Chuẩn bị trước giờ G (2 phút)

### Bước A — Reset sạch dữ liệu demo (chạy trong WSL)
```bash
cd ~/pmo_project_procore
DATABASE_URL='postgresql://pmo_user:pmo_dev_pwd@127.0.0.1:5433/pmo' \
  node scripts/pitch-demo-setup.mjs --force
```
> **QUAN TRỌNG:** Mỗi lần chạy `--force`, hệ thống tạo **2 ID mới** cho `PITCH-2026` và `PITCH-LIVE` (ví dụ: `PITCH-2026=1626, PITCH-LIVE=1627`). **Ghi lại 2 con số đó** và thay vào `<PITCH_2026_ID>`, `<PITCH_LIVE_ID>` ở các URL bên dưới. (`DEMO-06` luôn giữ ID cố định — kiểm tra bên dưới nếu cần.)

### Bước B — Kiểm tra dịch vụ đang phục vụ thật
```bash
systemctl --user status pmo-db.service pmo-api.service --no-pager | grep -E "pmo-|Active:"
curl -sS http://127.0.0.1:3000/api/ready
```
Kết quả đạt yêu cầu: cả hai đều `active`, và `/api/ready` trả `"status":"ok"` kèm `"db":{"ok":true,...}`.

### Bước C — Mở sẵn 4 cửa sổ trước khi Share màn hình
| Cửa sổ | Tài khoản | URL mở sẵn |
|---|---|---|
| 1 — Desktop chính (`1920×1080`) | `ceo@hbg.com` | `http://127.0.0.1:3000/hq?project=<PITCH_2026_ID>` |
| 2 — Tab Kỹ thuật | `technical@hbg.com` | `http://127.0.0.1:3000/hq/submittals?project=<PITCH_LIVE_ID>` |
| 3 — Tab Admin (Upload) | `admin@hbg.com` | `http://127.0.0.1:3000/hq/uploads?project=<PITCH_LIVE_ID>` |
| 4 — Mobile (`390px`) | `site@hbg.com` | `http://127.0.0.1:3000/field` |
| + 1 tab phụ ở Cửa sổ 1 | `ceo@hbg.com` | `http://127.0.0.1:3000/hq/assistant?project=<PITCH_2026_ID>` *(tích sẵn ô **`Chế độ nhanh từ dữ liệu gốc (không chờ model AI)`**)* |
| + 1 tab phụ ở Cửa sổ 1 | `ceo@hbg.com` | `http://127.0.0.1:3000/hq?project=1602` *(dự án đã đóng `DEMO-06`)* |

> **Tránh dùng** các luồng phụ thuộc AI embed miễn phí (hỏi đáp tài liệu, backfill chỉ mục) trong lúc demo trực tiếp. Luồng Trợ lý AI theo chỉ số có chế độ nhanh deterministic trả về ~0,15s.

---

## 3. Kịch bản Demo 12 phút (Từng click & Lời thoại)

### Mở đầu (`0:00 – 1:00`) · Cửa sổ 1 (`ceo@hbg.com`)
- **Màn hình:** `http://127.0.0.1:3000/hq?project=<PITCH_2026_ID>`
- **Thao tác:** Chỉ chuột vào khối **Cần xử lý** (nhấn mạnh đề nghị `SH-PR-02`, hồ sơ `SH-SUB-01` và sự cố đường găng).
- **Lời thoại:**
  > *"Trong xây dựng, thiệt hại lớn nhất không đến từ thiếu phần mềm kế toán, mà từ độ trễ thông tin giữa 4 khâu: bản vẽ, vật tư, hiện trường và tiền. Màn hình CEO này gom sẵn điểm đang kẹt, ai đang giữ việc và trễ bao nhiêu ngày. Nhưng dữ liệu đi vào từ đâu? Mình lùi lại một dự án còn trống hoàn toàn."*

---

### Chặng 1 (`1:00 – 4:00`) · Nạp dữ liệu từ 0 vào `PITCH-LIVE`

> **Lưu ý quy trình chung trong Wizard:**
> Bước 1 bấm **`Tải lên →`** · Bước 2 kiểm tra **`Loại:`** rồi bấm **`Xem trước →`** · Bước 3 bấm **`Xác nhận Insert`** → thấy màn **`Insert thành công!`** kèm **Sơ đồ truy vết từ tệp gốc đến bảng dữ liệu** → bấm **`Đóng`**.
>
> **3 bẫy dễ vấp (đã ghi rõ trong bảng dưới):** file **`05`** phải **đổi tay** sang `Payment Ar`; file **`06`** phải **chọn tay** `Work Management`; file **`07`** phải **chuyển tab** `Nhiều file / cả folder / .zip`.

| Thứ tự | Tệp (trong `pitch-demo-pack`) | Cửa sổ / Tài khoản | Nút mở Wizard | Dropdown `Loại:` | Thao tác & Kết quả nhìn thấy | Lời thoại ngắn |
|---|---|---|---|---|---|---|
| **1** | `01_Shopdrawing_ThapA_BoSung.xlsx` | Cửa sổ 2 (`technical@hbg.com`) `/hq/submittals?project=<PITCH_LIVE_ID>` | **`Nạp tệp dữ liệu`** | Giữ tự nhận **`Shop Drawing`** | `Tải lên →` → `Xem trước →` → `Xác nhận Insert` → thấy **Sơ đồ truy vết File → Bảng → Dòng** + SHA-256 → `Đóng`. | *"Kỹ thuật thả thẳng sổ Shopdrawing Excel vào đúng Trụ 1 theo quyền của mình — không cần IT."* |
| **2** | `03_Tien_do_Primavera_SaigonHorizon.xlsx` *(nạp sớm để show Schema Profiler)* | Cửa sổ 3 (`admin@hbg.com`) `/hq/uploads?project=<PITCH_LIVE_ID>` | **`+ Tải lên tệp mới`** | Giữ tự nhận **`Construction Schedule`** | `Tải lên →` → **`Xem trước →`** *(dừng 5 giây chỉ **`Hồ sơ cấu trúc dữ liệu (Schema Profile)`**: cột `Start`, `Finish`, `% Complete`, tỷ lệ có dữ liệu)* → `Xác nhận Insert` → `Đóng`. | *"File Primavera tiếng Anh tự được đọc cấu trúc cột và tỷ lệ điền ngay ở bước xem trước."* |
| **3** | `02_Vat_tu_Cung_ung_BoSung.xlsx` | Cửa sổ 3 (`admin@hbg.com`) `/hq/uploads?project=<PITCH_LIVE_ID>` | **`+ Tải lên tệp mới`** | Giữ tự nhận **`Material Supply`** | `Tải lên →` → `Xem trước →` → `Xác nhận Insert` → `Đóng`. | *"File vật tư tự tạo nháp yêu cầu vật tư (MR) để không đứt mạch sang mua hàng."* |
| **4** | `04_Thanh_toan_NCC_AP_SaigonHorizon.xlsx` | Cửa sổ 3 (`admin@hbg.com`) `/hq/uploads?project=<PITCH_LIVE_ID>` | **`+ Tải lên tệp mới`** | Giữ tự nhận **`Supplier Payment`** | `Tải lên →` → `Xem trước →` → `Xác nhận Insert` → `Đóng`. | *"Sổ thanh toán NCC (AP) giữ đề nghị ở `PENDING`, không bao giờ tự ghi đè tiền đã chi."* |
| **5** | **`05_Cong_no_CDT_AR_SaigonHorizon.xlsx`** | Cửa sổ 3 (`admin@hbg.com`) `/hq/uploads?project=<PITCH_LIVE_ID>` | **`+ Tải lên tệp mới`** | **⚠️ ĐỔI THỦ CÔNG → `Payment Ar`** *(nếu để auto `Supplier Payment` sẽ ra 0 dòng và khoá nút Insert!)* | `Tải lên →` → **đổi `Loại:` = `Payment Ar`** → `Xem trước →` *(thấy 6 dòng, tự bỏ qua sheet `Sum`)* → `Xác nhận Insert` → `Đóng`. | *"Sổ công nợ phải thu CĐT (AR) tự bỏ qua sheet tổng hợp `Sum`, tránh cộng trùng số."* |
| **6** | **`06_Theo_doi_Vat_tu_Khong_STT.csv`** | Cửa sổ 3 (`admin@hbg.com`) `/hq/uploads?project=<PITCH_LIVE_ID>` | **`+ Tải lên tệp mới`** | **⚠️ CHỌN THỦ CÔNG → `Work Management`** *(auto để trống)* | `Tải lên →` → **chọn `Loại:` = `Work Management`** → `Xem trước →` *(thấy 4 dòng)* → `Xác nhận Insert` → `Đóng`. | *"Ngay cả CSV hiện trường thiếu cột `STT` vẫn nạp được bình thường."* |
| **7** | **`07_Bo_ho_so_Batch_Upload.zip`** | Cửa sổ 3 (`admin@hbg.com`) `/hq/uploads?project=<PITCH_LIVE_ID>` | **`+ Tải lên tệp mới`** → bấm tab **`Nhiều file / cả folder / .zip`** | *(Chế độ hàng loạt — không chọn từng loại)* | Bấm **`Chọn nhiều file`** → chọn `07_Bo_ho_so_Batch_Upload.zip` → chờ staging: **2 tệp staged, 1 `.pdf` bỏ qua (`SKIPPED_FORMAT`)** → đóng wizard, bấm **`Phân loại file đã nạp`** trên `/hq/uploads` để gắn `SKIPPED_REFERENCE` cho `FILE START.xlsx`. | *"ZIP hỗn hợp: tệp hợp lệ vào hàng đợi, tệp `.pdf` và tệp tham khảo đều bị loại kèm lý do rõ ràng."* |

> **Lưu ý khi nói:** Đừng nói "4/4 thẻ trụ cột đã sáng lên trên `/hq`" — dashboard tóm tắt của dự án mới hiện `shop` & `materials`. Hãy nói đúng thực tế: *"Đủ 4 nhóm tệp nguồn đã vào hệ thống, mỗi tệp có mã băm SHA-256 và sơ đồ truy vết File → Bảng → Dòng."*

*(Nếu thời gian gấp trong buổi demo thật, có thể chỉ thao tác trực tiếp **file `01` → `03` → `05` → `07`**, nói lướt 3 file còn lại.)*

---

### Chặng 2 (`4:00 – 6:00`) · Mặt bằng, Zone & Truy vết tệp gốc
- **Chuyển về Cửa sổ 1 (`ceo@hbg.com`):** `http://127.0.0.1:3000/hq/command?project=<PITCH_2026_ID>`
- **Thao tác:**
  1. Bấm tab **`2. Mặt bằng, Lịch & Nguyên nhân`**.
  2. Bấm vùng **`THAP-A`** trên mặt bằng (ZoneMap).
  3. Cuộn xuống **Gantt** → bấm vào **1 dòng hạng mục**.
  4. Ngăn bên phải (**`ObjectDrawer`**) mở ra → chỉ vào **`TỆP NGUỒN DỮ LIỆU`**, mã **`SHA-256`** và nút **`Tải tệp gốc`**.
- **Lời thoại:**
  > *"Bấm một vùng trên mặt bằng, Gantt và đồ thị nguyên nhân tự thu hẹp theo đúng zone đó. Bấm tiếp một hạng mục: hai cú bấm từ màn hình điều hành xuống đúng file Excel gốc có mã băm SHA-256."*

---

### Chặng 3 (`6:00 – 8:30`) · Trợ lý AI xác định & Duyệt 4 mắt có Hoàn tác

#### Phần 3a — Trợ lý AI (Cửa sổ 1, tab `/hq/assistant?project=<PITCH_2026_ID>`)
1. Đảm bảo đã tích ô **`Chế độ nhanh từ dữ liệu gốc (không chờ model AI)`**.
2. Gõ câu hỏi: `Dự án đang chậm ở đâu và vì sao?`
3. Bấm nút **`Hỏi`**.
4. Chỉ vào bảng số liệu có nguồn và độ tin cậy.
5. **Bấm chip tên tệp `.xlsx` màu xanh** ở cuối câu trả lời (ví dụ `SH-03-TienDo-ThiCong-Master.xlsx`) → `ObjectDrawer` mở ra có `SHA-256` + `Tải tệp gốc`. *(Không bấm "Xem nguồn" cạnh dòng narrative.)*
- **Lời thoại:**
  > *"Mọi chữ số bị che trước khi gửi LLM; động cơ xác định tự tính số thật từ database. Mọi trích dẫn đều mở ngược về tệp gốc có mã băm kiểm toán."*

#### Phần 3b — Mô phỏng, Áp dụng & Hoàn tác (Cửa sổ 1, `/hq/command?project=<PITCH_2026_ID>`)
1. Bấm tab **`3. Nghĩa vụ & Đề xuất AI`**.
2. Bấm **`Đề xuất AI: nén lịch 7 ngày`** → bấm **`Xem kịch bản`**.
3. Bấm **`Mô phỏng`** → xem so sánh trước/sau.
4. Tích **`Tôi hiểu đây là mô phỏng`**.
5. Bấm **`Áp dụng làm baseline`** → nhập lý do (vd: `Phê duyệt thử nghiệm rút đường găng`) → xác nhận.
6. Ngay sau khi áp dụng xong, bấm **`Hoàn tác`** → nhập lý do (vd: `Hoàn trả baseline sau khi kiểm tra`) → xác nhận.
- **Lời thoại:**
  > *"AI chỉ đề xuất trong sandbox. Con người phải mô phỏng, xác nhận và ghi lý do mới đổi được baseline — và hoàn tác nguyên vẹn bất cứ lúc nào kèm dấu vết kiểm toán."*

---

### Chặng 4 (`8:30 – 10:00`) · Hiện trường Mobile & Dự án Đóng
1. **Cửa sổ 4 (`site@hbg.com`, rộng `390px`, `/field`):**
   - Chọn dự án `PITCH-2026` nếu muốn đồng nhất với các chặng trước.
   - **Lời thoại:** *"Kỹ sư hiện trường chỉ thấy việc mình làm trên điện thoại, không thấy đơn giá hợp đồng hay công nợ — bị chặn ngay từ API và trợ lý AI."*
2. **Cửa sổ 1 (`ceo@hbg.com`, tab `/hq?project=1602` — `DEMO-06`):**
   - Chỉ vào nhãn **`1 dự án đã đóng`** và **2 nghĩa vụ quá hạn vẫn nằm trong "Cần xử lý"** (`DEMO06-PR-01`, `DEMO06-PR-02`).
   - Có thể mở lướt `/hq/suspensions` để chỉ cơ chế *(lưu ý bảng `project_suspensions` hiện chưa có bản ghi mẫu, chỉ nói cơ chế)*.
   - **Lời thoại:** *"Dự án đã đóng vẫn giữ sống đồng hồ bảo lãnh và công nợ để không bao giờ thất thoát nghĩa vụ."*

---

### Chốt (`10:00 – 12:00`) · Quay về `/hq?project=<PITCH_2026_ID>`
> *"Nhập được file Excel/Primavera thật, truy vết về tệp gốc SHA-256, AI không bịa số, thay đổi có người duyệt và hoàn tác được, 8 vai trò làm đúng việc mình. Định giá theo dự án, không giới hạn tài khoản nên mời được cả nhà thầu phụ. Bước tiếp theo: Pilot 2 tuần bằng chính bộ hồ sơ thật của quý khách."*

---

## 4. Cứu hộ nhanh ngay tại chỗ
| Tình huống | Cách xử lý trong 5 giây |
|---|---|
| Lỡ nạp sai hoặc muốn làm lại `PITCH-LIVE` từ 0 | Chạy lại lệnh **`pitch-demo-setup.mjs --force`** ở Mục 2A (nhớ cập nhật **2 ID mới** in ra!). |
| Trợ lý AI chậm hoặc báo lỗi mạng | Tích **`Chế độ nhanh từ dữ liệu gốc (không chờ model AI)`** rồi bấm **`Hỏi`**. |
| API/DB bị treo hoặc mất kết nối | Chạy `systemctl --user restart pmo-db.service pmo-api.service` rồi đo lại `curl -sS http://127.0.0.1:3000/api/ready`. |
| Quên không tìm thấy thư mục file khi trình duyệt mở Open Dialog | Copy-paste dòng này thẳng vào ô **File name / Địa chỉ** của Windows dialog: `\\wsl.localhost\Ubuntu-24.04\home\vutun\pmo_project_procore\data\pitch-demo-pack` |
| File `05` bị khoá nút `Xác nhận Insert` (0 dòng) | Kiểm tra dropdown `Loại:` — đổi từ `Supplier Payment` sang **`Payment Ar`**. |
| File `06` không bấm được `Xem trước →` | Kiểm tra dropdown `Loại:` — chọn **`Work Management`**. |
