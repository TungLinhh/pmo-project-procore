# Kịch bản Thuyết trình & Demo Trực tiếp cho Nhà đầu tư / VC (10–15 phút)

> **Dùng bản không slide?** Nếu thuyết trình trực tiếp hoàn toàn trên sản phẩm, mở sổ tay từng-click [DEMO_LIVE_RUNBOOK_VI.md](DEMO_LIVE_RUNBOOK_VI.md) (có sẵn đường dẫn Windows Explorer, dropdown từng tệp `01`→`07` và lời thoại).
>
> **Lưu ý kiến trúc dữ liệu:** Bản cài mới (`npm run setup`) luôn khởi tạo hệ thống sạch (0 dự án mẫu). Bộ tài khoản 8 vai trò và cặp dự án đối chứng **`PITCH-2026`** (đầy đủ 4 trụ cột + 4 tệp nguồn SHA-256) + **`PITCH-LIVE`** (dự án trống sạch để nạp trực tiếp) cùng **7 tệp đa định dạng** được nạp chủ động bằng 1 lệnh dưới đây.

---

## 1. Bộ tài liệu Thuyết trình & Chuẩn bị trong 30 giây

1. **Slide Deck tương tác (14 slide, dùng được offline, có sẵn Lời thoại & Xuất PDF):**
   - Mở trực tiếp file [O-NEXUS_VC_PITCH_DECK.html](file:////wsl.localhost/Ubuntu-24.04/home/vutun/pmo_project_procore/docs/pitch/O-NEXUS_VC_PITCH_DECK.html) trong trình duyệt (Chrome/Edge).
   - Phím tắt khi thuyết trình: `→` / `Space` chuyển slide · `N` bật/tắt **Lời thoại từng slide** · `G` xem lưới 14 slide · `F` toàn màn hình · nút **Xuất PDF** để in gửi trước cho quỹ đầu tư.
2. **Tóm tắt 1 trang gửi trước/sau buổi họp:** [PITCH_ONE_PAGER_VI.md](file:////wsl.localhost/Ubuntu-24.04/home/vutun/pmo_project_procore/docs/PITCH_ONE_PAGER_VI.md).
3. **Khôi phục sạch môi trường Demo Live bằng 1 lệnh duy nhất:**

```bash
DATABASE_URL='postgresql://pmo_user:pmo_dev_pwd@127.0.0.1:5433/pmo' \
  node scripts/pitch-demo-setup.mjs --force
```

Lệnh này tự động bảo đảm đầy đủ **8 tài khoản vai trò**, dựng lại `PITCH-2026`, `PITCH-LIVE`, và sinh 7 tệp hợp lệ tại `data/pitch-demo-pack/`:
- `01_Shopdrawing_ThapA_BoSung.xlsx` (`shop_drawing` — Trụ 1)
- `02_Vat_tu_Cung_ung_BoSung.xlsx` (`material_supply` — Trụ 2, tự tạo nháp `material_requests`)
- `03_Tien_do_Primavera_SaigonHorizon.xlsx` (`construction_schedule` — Trụ 3, header tiếng Anh chuẩn Primavera kích hoạt **Foundry Schema Profiler**)
- `04_Thanh_toan_NCC_AP_SaigonHorizon.xlsx` (`supplier_payment` — Trụ 4 AP, 3 đề nghị dừng ở `PENDING`)
- `05_Cong_no_CDT_AR_SaigonHorizon.xlsx` (`payment_ar` — Trụ 4 AR, tự bỏ qua sheet `Sum`)
- `06_Theo_doi_Vat_tu_Khong_STT.csv` (`work_management` — CSV không cột `STT`)
- `07_Bo_ho_so_Batch_Upload.zip` (ZIP hỗn hợp: `.xlsx` tiến độ hợp lệ + `.pdf` tự gắn `SKIPPED_FORMAT` + `FILE START.xlsx` tự gắn `SKIPPED_REFERENCE`)

---

## 2. Bảng tài khoản 8 Vai trò trình diễn (mật khẩu chung: `admin123`)

| Vai trò | Email | Màn hình mặc định | Quyền nạp tệp trực tiếp tại Trụ cột | Luồng chính để trình diễn |
|---|---|---|---|---|
| **CEO / Chủ tịch** | `ceo@hbg.com` | `/hq` | Không (chỉ kiểm chứng & duyệt) | Phòng điều hành, ZoneMap, AI Q&A truy vết SHA-256, Duyệt & Áp dụng 4 mắt |
| **PM (GĐ Dự án)** | `pm@hbg.com` | `/hq` | Trụ 1, Trụ 2, Trụ 3, Trụ 4 | Tạo dự án/zone, nén lịch CPM (đề xuất), mở sự cố đường găng |
| **PMO (Kiểm soát)** | `pmo@hbg.com` | `/hq` | Trụ 4 & `/hq/uploads` | Giám sát KPI, phê duyệt Submittal / Vật tư / Nhật ký / Đề nghị thanh toán |
| **TECHNICAL (Kỹ thuật)** | `technical@hbg.com` | `/hq` | **Trụ 1 (`/hq/submittals`)** + `/hq/uploads` | Nạp trực tiếp sổ Shopdrawing, xử lý RFI, công văn & QA/QC |
| **PROCUREMENT (Vật tư)** | `procurement@hbg.com` | `/hq` | **Trụ 2 (`/hq/procurement`)** + `/hq/uploads` | Nạp Excel Vật tư, xử lý MR → PO → GRN → Tồn kho |
| **ACCOUNTING (Kế toán)** | `accounting@hbg.com` | `/hq` | **Trụ 4 (`/hq/payment`)** + `/hq/uploads` | Nạp sổ AP/AR, đối soát tay chứng từ `PENDING` & ghi nhận chi trả |
| **SITE (Hiện trường)** | `site@hbg.com` | `/field` (390px) | Nhật ký/Vật tư/Tiến độ (trừ tài chính) | Nhập nhật ký ngày, nhân lực, BOQ; dữ liệu tài chính bị chặn `403`/`404` |
| **ADMIN** | `admin@hbg.com` | `/hq` | Toàn bộ + Nạp hàng loạt ZIP | Nạp batch đa tệp `/hq/uploads`, quản lý tenant & cấu hình AI |

---

## 3. Lịch trình Buổi Pitch 12 Phút (Deck 6' + Live Demo 4.5' + Chốt 1.5')

### Phần A — Trình bày Slide Deck (`0:00 – 6:00`, dùng `O-NEXUS_VC_PITCH_DECK.html`)
- **0:00 – 1:45 (Slide 1–2):** Nêu bài toán: thiệt hại xây dựng đến từ độ trễ thông tin giữa 4 khâu (*Bản vẽ – Vật tư – Hiện trường – Tiền*), Excel tổng hợp tay vênh số, phần mềm ngoại thu phí theo đầu người nên bị hiện trường tẩy chay.
- **1:45 – 4:15 (Slide 3–8):** Giới thiệu 4 Lợi thế công nghệ: Nạp liệu thích ứng kiểu Foundry, Phòng điều hành 1 màn hình, AI xác định có trích dẫn SHA-256 & duyệt 4 mắt, Dừng/đóng dự án vẫn giữ đồng hồ nghĩa vụ, và phân quyền 8 vai trò thực chiến.
- **4:15 – 6:00 (Slide 10–13):** Quy mô thị trường Beachhead VN/ĐNÁ, Ma trận cạnh tranh, Mô hình giá theo dự án (không giới hạn user) và kiến trúc kỹ thuật Postgres + RLS + số nguyên micro.

### Phần B — Chạy Demo Trực tiếp trên App (`6:00 – 10:30`, `http://127.0.0.1:3000`)

1. **Cảnh 1 — Nạp trực tiếp từ số 0 đủ 4 nhóm tệp (1:30 · Dự án `PITCH-LIVE`):**
   - Thư mục tệp trên Windows Explorer: `\\wsl.localhost\Ubuntu-24.04\home\vutun\pmo_project_procore\data\pitch-demo-pack` (hoặc `~/pmo_project_procore/data/pitch-demo-pack/` trong WSL).
   - Đăng nhập `technical@hbg.com` (hoặc `admin@hbg.com`), mở `/hq/submittals?project=<PITCH_LIVE_ID>` → bấm **`Nạp tệp dữ liệu`** → thả `01_Shopdrawing_ThapA_BoSung.xlsx` → **`Tải lên →`** → **`Xem trước →`** → **`Xác nhận Insert`** → ngay màn **`Insert thành công!`** hiện **Sơ đồ truy vết từ tệp gốc đến bảng dữ liệu** (`File → Bảng → Dòng`) + SHA-256.
   - Chuyển sang `/hq/uploads?project=<PITCH_LIVE_ID>` với `admin@hbg.com` → bấm **`+ Tải lên tệp mới`** → nạp `03_Tien_do_Primavera_SaigonHorizon.xlsx` → ở bước **`Xem trước →`**, chỉ ngay **Hồ sơ cấu trúc dữ liệu (Schema Profile)** đọc cột tiếng Anh (`Start`, `Finish`, `% Complete`), tỷ lệ fill-rate % → **`Xác nhận Insert`**.
   - Nạp tiếp: `02_Vat_tu_Cung_ung_BoSung.xlsx` (giữ `Material Supply`), `04_Thanh_toan_NCC_AP_SaigonHorizon.xlsx` (giữ `Supplier Payment`), **`05_Cong_no_CDT_AR_SaigonHorizon.xlsx` (⚠️ đổi thủ công sang `Payment Ar` để lấy đủ 6 dòng, tránh auto `Supplier Payment` ra 0 dòng)**, **`06_Theo_doi_Vat_tu_Khong_STT.csv` (⚠️ chọn thủ công `Work Management`)**.
   - Với **`07_Bo_ho_so_Batch_Upload.zip`**: chuyển tab **`Nhiều file / cả folder / .zip`** → **`Chọn nhiều file`** → chọn file `.zip` (`.pdf` gắn `SKIPPED_FORMAT`), rồi đóng wizard và bấm **`Phân loại file đã nạp`** để gắn `SKIPPED_REFERENCE` cho `FILE START.xlsx`.
   - Chi tiết từng click, dropdown và lời thoại từng bước: xem [DEMO_LIVE_RUNBOOK_VI.md](DEMO_LIVE_RUNBOOK_VI.md).

2. **Cảnh 2 — Phòng điều hành Sống & Mặt bằng Zone (1:00 · `PITCH-2026`, `ceo@hbg.com`):**
   - Mở `/hq` của `PITCH-2026`: 4 thẻ Trụ cột gói gọn trên 1 màn hình; **Cần xử lý (`ActionQueue`)** nêu rõ điểm nghẽn (`SH-PR-02: 4.2 tỷ`, `SH-SUB-01`, sự cố đường găng), ai đang giữ việc và số ngày trễ.
   - Vào `/hq/command?project=<PITCH_2026_ID>`, chọn tab **2. Mặt bằng, Lịch & Nguyên nhân** -> bấm polygon **`THAP-A`** -> Gantt và đồ thị nguyên nhân lập tức thu hẹp theo zone. Bấm hạng mục găng để mở **`ObjectDrawer`**: hiện banner **Tệp nguồn + SHA-256 + nút Tải tệp gốc**.

3. **Cảnh 3 — Trợ lý AI Truy xuất Tệp nguồn & Kế hoạch 4 mắt (1:30 · `/hq/assistant` & `/hq/command`):**
   - Tại `/hq/assistant?project=<PITCH_2026_ID>`: tích **`Chế độ nhanh từ dữ liệu gốc (không chờ model AI)`** → gõ *"Dự án đang chậm ở đâu và vì sao?"* → bấm **`Hỏi`**. Để mở `ObjectDrawer`, **bấm chip tên tệp `.xlsx` màu xanh** ở cuối kết quả (không bấm "Xem nguồn" của dòng narrative).
   - Tại `/hq/command?project=<PITCH_2026_ID>` tab **`3. Nghĩa vụ & Đề xuất AI`**: bấm **`Đề xuất AI: nén lịch 7 ngày`** → **`Xem kịch bản`** → **`Mô phỏng`** → tích **`Tôi hiểu đây là mô phỏng`** → **`Áp dụng làm baseline`** + nhập lý do → khi đã áp dụng, bấm **`Hoàn tác`** + nhập lý do để chứng minh mọi thay đổi đều hoàn tác được và lưu dấu vết kiểm toán.

4. **Cảnh 4 — Hiện trường Mobile & Dừng/Đóng Dự án (0:30):**
   - Cho xem nhanh `/field` trên khung Mobile `390px` của `site@hbg.com`; mở `/hq?project=<DEMO-05_ID>` thấy nhãn **Tạm dừng** ngay đầu trang và danh mục ghi **1 dự án đã đóng**, rồi vào `/hq/suspensions` mở mục **Lịch sử tạm dừng** để khẳng định đồng hồ nghĩa vụ bảo lãnh/thanh toán không bao giờ bị mất dấu khi dự án dừng hoặc đóng.

### Phần C — Chốt Lộ trình & Q&A (`10:30 – 12:00`, Slide 14)

---

## 4. Bộ 10 Câu hỏi Phản biện Khó của VC & Cách Trả lời Chuẩn

1. **"Vì sao nhà thầu đang quen Excel/Zalo lại chịu đổi sang O-NEXUS?"**
   -> Chúng tôi *không* bắt họ bỏ Excel ngày đầu tiên. Kỹ sư vẫn xuất từ Primavera hoặc file Excel đang dùng và thả thẳng vào O-NEXUS; Schema Profiler đọc hiểu cả tiếng Việt lẫn tiếng Anh, còn lãnh đạo lập tức thấy nút thắt liên trụ cột. Nhà thầu phụ được mời miễn phí đúng phạm vi nên không phát sinh rào cản chi phí.
2. **"Procore hoặc Autodesk Construction Cloud (ACC) cũng có quản lý bản vẽ, nhật ký, RFIs — điểm thắng của bạn là gì?"**
   -> Công cụ ngoại đắt và tính phí theo đầu người dùng, mạnh phần bản vẽ/hiện trường phương Tây nhưng đứt gãy với hồ sơ thanh toán AP/AR, tiền giữ lại, bảng khối lượng và biểu mẫu đa ngôn ngữ tại Việt Nam/ĐNÁ. O-NEXUS nằm ở lớp **tổng hợp & điều hành liên 4 trụ cột** và cho phép giá theo dự án không giới hạn user.
3. **"Nếu AI bịa con số ngân sách hoặc tiến độ thì ai chịu trách nhiệm?"**
   -> AI trong O-NEXUS **tuyệt đối không tự tính số**. Engine toán học CPM và số nguyên micro thực hiện toàn bộ phép tính xác định; AI chỉ xếp hạng, giải trình và bắt buộc đính kèm trích dẫn + tệp nguồn SHA-256 bấm ra được dòng gốc. Thậm chí tắt hẳn AI ngoài thì mọi chức năng phân tích & mô phỏng vẫn chạy.
4. **"Làm sao ngăn dữ liệu rác hoặc file tổng hợp bị cộng gộp hai lần?"**
   -> Lớp kiểm soát đầu vào tự động nhận diện sheet/file tổng hợp để chuyển sang `SKIPPED_REFERENCE`, chống nạp trùng byte bằng mã băm SHA-256, và chặn importer tự ghi "Đã thanh toán" — mọi khoản chi nạp từ file bắt buộc dừng ở `PENDING` chờ đối soát tay.
5. **"Mỗi dự án mỗi kiểu bảng Excel khác nhau — Scale lên 100 khách hàng có phải code tay parser cho từng khách hàng không?"**
   -> Chúng tôi tách parser chuyên biệt cho 4 lõi nghiệp vụ (Shop/Vật tư/Tiến độ/Thanh toán) kết hợp với nhánh `generic_tabular` + **Foundry Schema Profiler** tự nhận diện kiểu cột, fill-rate và cho xem trước cấu trúc trước khi commit.
6. **"Bảo mật dữ liệu nhạy cảm như đơn giá hợp đồng, công nợ khi nhiều doanh nghiệp dùng chung SaaS?"**
   -> Cách ly ở tầng cơ sở dữ liệu bằng **PostgreSQL Row-Level Security (RLS)** theo tenant, cộng thêm tầng middleware kiểm soát ma trận 8 vai trò × 17 module (`fail-closed` trả `404` với dự án ngoài phạm vi) và tách biệt pool ứng dụng non-superuser.
7. **"Vì sao kỹ sư hiện trường (`SITE`) không xem được dữ liệu tài chính qua trợ lý AI?"**
   -> Công cụ tìm kiếm và trích xuất ngữ cảnh của AI tuân thủ chính ma trận quyền và phạm vi dự án của người hỏi — `SITE` bị chặn ngay từ tầng truy vấn dữ liệu thanh toán lẫn tải tệp nguồn tài chính (`403`).
8. **"Unit economics của việc không giới hạn số lượng user có bị đội chi phí hạ tầng không?"**
   -> Tải nặng nhất không phải CRUD người dùng mà là lưu trữ tệp lớn (giới hạn 50MB/tệp, lưu content-addressed SHA-256 chống trùng lặp dung lượng giữa các bản upload giống nhau) và lượt gọi AI (được gói trong tầng `Enterprise` và có chế độ deterministic không tốn token LLM cho truy vấn dữ liệu gốc).
9. **"Nếu doanh nghiệp đã có phần mềm kế toán MISA / SAP rồi thì O-NEXUS có bị trùng chức năng không?"**
   -> Không trùng: kế toán ghi sổ cái sau khi sự việc tài chính đã thành chứng từ; O-NEXUS bắt nối chuỗi từ lúc bản vẽ chưa duyệt -> thiếu vật tư -> chậm công trường -> hồ sơ đề nghị thanh toán bị treo trước khi tiền kịp xuất ra, và hỗ trợ xuất/đẩy SFTP sang ERP ở gói Enterprise.
10. **"Sản phẩm đã kiểm chứng đến đâu hay chỉ mới là giao diện demo?"**
    -> Toàn bộ vòng chạy thật (nạp file đa định dạng -> băm SHA-256 -> xử lý 4 trụ cột -> phòng điều hành & bản đồ polygon -> AI trích dẫn tệp nguồn -> mô phỏng 4 mắt áp dụng & hoàn tác) đều đang chạy thực tế trên Postgres 16 + pgvector + backend Node 22 kèm bộ kiểm thử tự động hàng ngày.

---

## 5. Checklist Dự phòng Sân khấu (Offline / Mạng yếu)
1. **LLM ngoài chậm hoặc mất mạng khi đang demo `/hq/assistant`:** Tích chọn ô **Chế độ nhanh từ dữ liệu gốc** (`ai-model-off`) ngay dưới khung hỏi — câu trả lời cùng đầy đủ trích dẫn `ObjectDrawer` và thẻ **Tệp nguồn đã xác thực** vẫn trả về dưới 1 giây bằng động cơ xác định.
2. **Trình chiếu Slide khi không có Internet:** Mở thẳng `docs/pitch/O-NEXUS_VC_PITCH_DECK.html` — toàn bộ CSS, SVG và script điều khiển nằm trong 1 tệp duy nhất, không phụ thuộc CDN.
3. **Lỡ thao tác làm bẩn dữ liệu khi thử trước giờ G:** Chạy lại lệnh `node scripts/pitch-demo-setup.mjs --force` (mất ~2 giây) để đưa `PITCH-2026`, `PITCH-LIVE` và toàn bộ 8 tài khoản về đúng trạng thái sạch ban đầu.

## 6. Checklist Giờ G (làm ngay trước khi chia sẻ màn hình)

1. **Reset chuẩn:** `DATABASE_URL='postgresql://pmo_user:pmo_dev_pwd@127.0.0.1:5433/pmo' node scripts/pitch-demo-setup.mjs --force` → ghi lại `PITCH-2026=<id>` và `PITCH-LIVE=<id>` vừa in ra (id đổi sau mỗi lần reset; mọi URL trong kịch bản dùng id này).
2. **Dịch vụ:** `systemctl --user restart pmo-api.service` → `pmo-api` và `pmo-db` đều `active`; `/api/health` và `/api/ready` đều trả `200`.
3. **Cửa sổ:** mở sẵn desktop `1920x1080` (Tiếng Việt, Light) và mobile `390px`; đăng nhập trước các tài khoản của kịch bản (`ceo`, `pm`, `technical`, `admin`, `site`).
4. **Thử LLM một lần** bằng đúng câu hỏi của cảnh 3; nếu chậm hơn ~10 giây hoặc lỗi thì bật **Chế độ nhanh từ dữ liệu gốc** (`ai-model-off`) và dùng mode đó khi pitch.
5. **Tệp pack:** `\\wsl.localhost\Ubuntu-24.04\home\vutun\pmo_project_procore\data\pitch-demo-pack` (WSL: `data/pitch-demo-pack/`) đủ **7 tệp**; không xoá/đổi tên trước buổi pitch.
6. **Tránh luồng phụ thuộc embed AI** (hỏi đáp tài liệu, backfill chỉ mục) trong buổi pitch — tuyến embed miễn phí của OpenRouter không ổn định; Trợ lý AI theo chỉ số không dùng embed.
7. **Nếu lỡ làm bẩn dữ liệu:** chạy lại bước 1 rồi bước 2. **Dự phòng khi mất mạng/LLM chậm:** dùng chế độ nhanh và deck HTML offline ở mục 5.
8. **Không commit/push** trong lúc pitch; mọi thay đổi thử nghiệm để sau.
