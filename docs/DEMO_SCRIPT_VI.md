# Kịch bản thuyết trình demo

> **TÀI LIỆU LỊCH SỬ — KHÔNG DÙNG ĐỂ CÀI ĐẶT.** Bộ dữ liệu demo và các lệnh
> `demo:*` đã bị xoá khỏi repo. Hướng dẫn cài hiện hành: [`GUIDE_VI.md`](GUIDE_VI.md).
> Thiết kế miền đích: [`REDESIGN_CORE.md`](REDESIGN_CORE.md).

Dành cho người **đứng trình bày**. Mỗi mục có: bấm gì → nói gì → **câu hỏi khách sẽ hỏi** → **làm gì nếu hỏng**.

Toàn bộ số liệu trong tài liệu này lấy từ dữ liệu demo thật (đo 2026-10-03). Không có con số nào ước lượng.

---

## Trước buổi demo — 30 phút

### Bước 1. Kiểm tra máy đã có gì

```bash
curl -s http://127.0.0.1:3000/api/ready
```

Phải trả `{"status":"ok"}`. Nếu không → mục [Xử lý sự cố](#xử-lý-sự-cố) cuối tài liệu.

> **`/api/ready` mới xác nhận được.** `/api/health` cố ý không chạm database nên vẫn trả 200 khi Postgres đã chết — đừng dùng nó để kết luận "được rồi".

### Bước 2. Mở sẵn 4 tab trình duyệt

| Tab | Đường dẫn | Vai trò đã đăng nhập |
|---|---|---|
| 1 | `/hq` | `admin@hbg.com` |
| 2 | `/hq/attention` | `admin@hbg.com` |
| 3 | `/hq/payment` | `accounting@hbg.com` |
| 4 | `/field` | `site@hbg.com` |

Mọi tài khoản: mật khẩu **`admin123`**.

### Bước 3. Dự án thử nghiệm còn sót

```bash
psql -h 127.0.0.1 -p 5433 -U pmo_user -d pmo -t -A -c \
  "SELECT code FROM projects ORDER BY id"
```

Phải đúng 4 dòng: `BTE-WP4-HBC`, `HBG-LVK-BCTH`, `PILOT-001`, `HBG-MCR`.
Thấy `CMP-*`, `REAL-*`, `GATE-*`, `TST-*` là còn rác bài kiểm → chạy `node tests/e2e/cleanup-demo.mjs`.

### Bước 4. Câu chữ mở đầu (nói trước khi vào phần mềm)

> "Em xin phép bắt đầu bằng một câu: **hệ thống này thay thế việc gì**. Trước đây báo cáo tiến độ công trường là file Excel gửi qua email, hồ sơ bản vẽ nằm rải trong hộp thư, hợp đồng nằm trong tủ sắt. Khi anh cần biết *dự án nào sắp trễ* thì phải gọi điện cho ba bộ phận rồi tự cộng tay. Hệ thống này gom hết về một chỗ, đo bằng số thật từ dữ liệu công trường, và chỉ ra đúng chỗ cần xử lý."

Nói đoạn đó **trước khi** mở trình duyệt. Người nghe cần biết mình đang xem cái gì trước khi thấy nó.

---

## Phần 1 — Bức tranh toàn cảnh (3 phút)

**Bấm:** Tab 1 → `/hq` (Trung tâm điều khiển)

**Nói:**

> "Đây là trung tâm. Bốn trụ cột: **tiến độ — hồ sơ bản vẽ — vật tư — tiền**. Dự án đang chọn tên *Khu du lịch sinh thái Bãi Tràm*, 32 khu vực, lịch chạy từ tháng 1 đến cuối tháng 12 năm nay. Ngày trên hệ thống luôn được đặt **tương đối với hôm nay** nên anh luôn thấy một dự án đang thi công, không phải dữ liệu đông cứng."

**Con số sẽ thấy trên màn hình:**

| Chỉ số | Giá trị |
|---|---|
| Hạng mục lịch | **864** |
| Khu vực có việc | **20** (tổng 32 khu) |
| Đã hoàn thành (có ngày hoàn thành thật) | **287** hạng mục = **33,2%** |
| Trạng thái `DONE` | **289** (2 hạng mục có trạng thái DONE nhưng chưa đóng ngày thực tế) |
| Hạng mục trễ hạn | **458** |
| Hồ sơ bản vẽ | **200** (đã duyệt **0**) |
| Vật tư | **203** (quá hạn 1) |
| Hợp đồng | **77** |
| Sự cố đang mở | **3** (1 mức cao) |

**⚠ Đèn đỏ ở trung tâm là CÓ CHỦ ý — nói trước khi khách hỏi.**

Dự án demo ở giữa chừng và bản vẽ chưa ai duyệt, nên hệ thống báo đỏ. Ba nguyên nhân đo được:

| Chỉ số | Ngưỡng đỏ | Giá trị |
|---|---|---|
| % duyệt shopdrawing | dưới 50% | **0%** (0/200) |
| Hạng mục trễ tiến độ | từ 6 | **458** |
| Thanh toán quá hạn | từ 3 | **75** |

**Cách nói khi khách hỏi "Sao đỏ thế?":**

> "Đúng rồi — và đây là chỗ em muốn anh nhìn kỹ nhất. Hệ thống **không** báo xanh cho dễ nhìn. Nó đang nói: *bản vẽ thì 0% trong 200 hồ sơ, và có 458 hạng mục trễ hạn*. Đó là sự thật với dữ liệu này, và cũng chính là danh sách việc phải làm."

Chỉ số này còn **tự cấu hình được** (`Quản trị → Cấu hình điều khiển`) — nói thêm nếu khách hỏi ngưỡng có chuẩn không.

**Câu hỏi khách sẽ hỏi: "Số này lấy từ đâu?"**

> "Từ chính dữ liệu nhập của công trường. Không phải con số gõ tay vào để làm đẹp. Mỗi lần giám sát cập nhật tiến độ qua điện thoại, số này thay đổi. Anh có thể kiểm chứng bằng cách đăng nhập tài khoản Site và cập nhật thử một hạng mục — em sẽ làm ở phần 4."

---

## Phần 2 — Trụ cột 1: Tiến độ (5 phút)

**Bấm:** Sidebar → **Nghiệp vụ** → **Tiến độ** (`/hq/progress`)

**Nói:**

> "Đây là lịch trình 864 hạng mục. Điểm quan trọng: **mọi hạng mục đều gắn với một khu vực thật** — anh bấm vào khu nào thì thấy đúng hạng mục của khu đó. Công trường nhiều khu thì không ai nhớ nổi 'TĐ VNR-123' nằm ở đâu."

**Bấm tiếp:** chuyển sang biểu đồ đường cong S

**Nói:**

> "Đường cong S là cách chuẩn của ngành để so tiến độ thực với kế hoạch: đoạn đầu chậm (đào móng, nền), đoạn giữa nhanh nhất (thân), đoạc cuối chậm lại (hoàn thiện, nghiệm thu). Nếu đường thực tế nằm **dưới** đường kế hoạch thì dự án đang trễ."

**Câu hỏi khách sẽ hỏi: "Có sửa được lịch không?"**

Dẫn sang **Phần 6 — Nén tiến độ**.

---

## Phần 3 — Trụ cột 2: Hồ sơ bản vẽ (4 phút)

**Bấm:** Sidebar → **Nghiệp vụ** → **Bản vẽ shop** (`/hq/shop`)

**Nói:**

> "200 hồ sơ bản vẽ thi công. Hệ thống theo dõi **hạn nộp** của từng hồ sơ — và ở đây có **79 hồ sơ đã quá hạn nộp** mà chưa có ngày nộp thực tế. Đây là loại việc mà bình thường chỉ phát hiện khi bị hỏi."

**Chuẩn bị trước (vì dữ liệu demo đều ở trạng thái DRAFT):**

Cả 200 hồ sơ đang ở trạng thái `DRAFT`, nên **không có hồ sơ nào chờ duyệt** ⇒ không thể demo thao tác "duyệt một hồ sơ đang chờ" ngay được. Nếu muốn demo luồng duyệt, phải tự tạo trước:

1. Đăng nhập `technical@hbg.com` → **Bản vẽ shop**
2. Mở một hồ sơ `DRAFT`, bấm gửi đi → nó chuyển sang chờ duyệt
3. Quay lại đăng nhập `pm@hbg.com` → mở hồ sơ đó → bấm duyệt

**Nói khi demo luồng duyệt:**

> "Anh thấy em vừa gửi một hồ sơ lên. Giờ em đổi vai trò — trước em là Kỹ thuật, giờ em là Quản lý. **Cùng một hồ sơ, khác vai trò, khác được phép làm gì.** Đó là chỗ phân quyền có tác dụng thật."

**Bấm:** mở một hồ sơ, xem cột phản hồi BQL L1–L5

**Nói:**

> "Quy trình duyệt nhiều lớp: L1 đến L5. Mỗi lần trả lại đều lưu **ai trả, lúc nào, vì lý do gì**. Không phải trả lại rồi mất dấu — đây là chỗ khách hay bị tranh cãi nhất."

**Nói thêm (nếu khách hỏi về quyền):**

> "Quy trình này cấu hình được. Gói Small dùng một bước, Enterprise dùng chuỗi L1–L5 tùy biến. Dữ liệu demo đang chạy gói Enterprise nên anh thấy đủ 5 lớp."

---

## Phần 4 — Trụ cột 3: Công trường và mạng yếu (5 phút)

Đây là phần **khác biệt nhất** so với phần mềm trên giấy. Dành thời gian nhất.

**Bấm:** Chuyển sang Tab 4 (`/field`) — đã đăng nhập `site@hbg.com`

**Nói:**

> "Em đang mô phỏng giám sát công trường. Anh thấy giao diện này thiết kế cho **điện thoại**, dùng khi đang đội mũ bảo hiểm ở tầng 20 chứ không phải ngồi trước máy tính."

**Bấm:** mở form báo cáo ngày, cập nhật tiến độ một hạng mục, lưu

**Nói:**

> "Giờ em cố tình tắt mạng. Anh thấy phần báo cáo **vẫn còn trong máy**, không mất. Khi có mạng trở lại nó tự gửi. Ở công trường tầng hầm hoặc khu xây dựng rào thép, việc này xảy ra thường xuyên — mà hệ thống trên giấy thì chỉ chạy được trong văn phòng có Wi-Fi."

*(Nếu không thể tắt mạng thật: bỏ bước này, nói "phần này em demo bằng video quay sẵn". Không bịa.)*

**Quay lại Tab 1, bấm làm mới → nói:**

> "Số ở trung tâm vừa tự thay đổi. Không ai phải nhập lại báo cáo, không ai phải gửi email bảng Excel."

---

## Phần 5 — Trụ cột 4: Tiền (5 phút)

**Bấm:** Chuyển sang Tab 3 — đã đăng nhập `accounting@hbg.com`

**Nói:**

> "Chuỗi tiền trong hệ thống là bốn bước nối tiếp, không phải một ô nhập tổng:"

| Bước | Nghĩa là gì | Số trong demo |
|---|---|---|
| 1. Hợp đồng | Ký với nhà cung cấp | **77** |
| 2. Hoá đơn | Nhà cung cấp xuất | **248** |
| 3. Đề nghị thanh toán | Nội trong hệ thống | **248** (242 chờ, 2 đã duyệt, 4 đã chi) |
| 4. Chi | Rút tiền thật | **4** khoản |

*(Đếm trực tiếp từ dữ liệu demo.)*

**Nói tiếp — điểm cần nhấn:**

> "Điểm em muốn anh chú ý: bước 3 sang bước 4 **có chốt chống chi trùng**. Nếu ai đó bấm chi hai lần, hệ thống báo *đã xử lý rồi* chứ không trừ tiền lần hai. Sai số này ở hệ thống trên giấy là do người, mà người thì không có gì để bị trách."

**Câu hỏi khách sẽ hỏi: "Giữ lại bao nhiêu, đến khi nào giải ngân?"**

> "Hệ thống có trường retention và theo dõi hợp đồng sắp hết hiệu lực. Em mở rộng nếu anh cần theo dõi chi tiết theo từng đợt."

---

## Phần 6 — Nén tiến độ (4 phút) — phần gây ấn tượng nhất

**Bấm:** Sidebar → **Trung tâm điều khiển** → phần kịch bản (Control Center)

**Nói:**

> "Đến phần anh sẽ thích nhất: **dự án trễ hạn thì làm gì**. Hệ thống mô phỏng nhiều phương án rút ngắn lịch — ví dụ nén tiến độ, dồn nhân lực, đổi phương pháp thi công."

**Bấm:** nút mô phỏng

**Nói:**

> "Đây là điểm quan trọng: **mô phỏng không thay đổi gì cả**. Em bấm mô phỏng xong thì hệ thống vẫn như cũ. Người quản lý xem trước, tự quyết định có làm không."

**Bấm:** áp dụng → rồi bấm hoàn tác

**Nói:**

> "Áp dụng xong vẫn hoàn tác được. Đây là điều **CEO yêu cầu khi thử nghiệm**: muốn xem tác động trước, muốn quay lại được nếu không ổn. Không phải mọi phần mềm đều cho làm vậy."

**Câu hỏi khách sẽ hỏi: "Ai được quyết?"**

> "PM và PMO được **mô phỏng**; CEO và Admin được **quyết định**. Hệ thống phân quyền chặt: em đăng nhập tài khoản Site sẽ không thấy nút này."

*(Muốn chứng minh: đăng nhập `site@hbg.com`, mở Control Center → nút vô hình.)*

---

## Phần 7 — Cổng "Cần xử lý" (3 phút)

**Bấm:** Tab 2 → `/hq/attention`

**Nói:**

> "Đây là màn em muốn anh nhớ nhất. Nếu anh chỉ được xem **một màn hình** thì xem màn này."

**Chỉ vào số liệu:**

| Nhóm | Có gì | Số |
|---|---|---|
| Tiến độ | Hạng mục quá hạn | **458** |
| Hồ sơ bản vẽ | Hồ sơ trễ | **168** |
| Vật tư | Vật tư trễ | **1** |
| Thanh toán | Đề nghị trễ | **75** |
| **Tổng** | | **702** |

*(Đo trực tiếp từ `GET /api/jobs/attention?project_id=1`.)*

**Nói:**

> "Một màn hình, **702 việc đang trễ**, chia theo bốn nhóm. Trước đây muốn biết con số này phải gọi bốn người."

**Bấm:** bấm vào một dòng bất kỳ

**Nói:**

> "Bấm vào đây là **nhảy thẳng** tới nơi cần sửa — không phải tìm trong menu. Hệ thống gắn mỗi dòng với đúng bản ghi gốc."

**Nói nếu khách hỏi "702 là nhiều, làm sao xử lý?":**

> "Đây là dữ liệu demo cố ý để nhiều để thấy cổng lọc hoạt động. Dự án thật sẽ có con số nhỏ hơn nhiều. Điểm em muốn anh kiểm là **cổng này có thật không** — anh thấy nó gom đúng, lọc đúng, và nhảy đúng chỗ."

---

## Phần 8 — Phân quyền và an toàn (3 phút, chỉ làm nếu khách hỏi)

| Kiểm tra | Cách làm | Kỳ vọng |
|---|---|---|
| Cách vai trò thấy dữ liệu | Đăng nhập `pilot` không được | Tenant `PILOT-001` **không** thấy dự án BTE |
| Nhật ký mọi thao tác | **Quản trị → Nhật ký kiểm tra** | Có ai/lúc nào/làm gì, không sửa được |
| Dữ liệu nhạy cảm được mã hoá | Không demo trực tiếp | Số điện thoại, mã đăng nhập lưu dạng mã hoá |

**Nói về nhật ký:**

> "Mọi thao tác quan trọng đều được ghi lại và **không sửa được, không xoá được**. Khi có tranh chấp — ai duyệt cái gì, hồi nào — có cái để đối chiếu."

**Câu hỏi khách sẽ hỏi: "Dữ liệu của nhiều công ty có lẫn vào nhau không?"**

> "Không. Mỗi công ty là một tenant riêng, và việc tách được kiểm **ở tầng cơ sở dữ liệu**, không phải chỉ ẩn nút trên giao diện. Anh có thể thử đăng nhập tài khoản của công ty khác rồi mở dự án này — hệ thống trả về *không tìm thấy*."

---

## Phần 9 — Nhập dữ liệu từ Excel (3 phút, nếu còn thời gian)

**Nói:**

> "Phần này là **đầu vào** của toàn bộ những gì vừa xem. Giám sát không gõ tay vào 10 ô — anh đặt file Excel công trường lên, hệ thống đọc, xem trước, rồi anh xác nhận một lần."

**Bấm:** **Quản trị → Tải lên** → chọn file → cấu hình → xem trước → ghi

**Nói:**

> "Ba bước: **cấu hình cột → xem trước → ghi**. Bước xem trước cho biết chính xác dòng nào hợp lệ, dòng nào không và **vì sao** — không phải báo chung chung *lỗi ở dòng 47*."

**Nói thêm:**

> "Quan trọng: **nạp lại bao nhiêu lần cũng không sinh dữ liệu trùng.** Vì bộ giám sát hay gửi lại file sửa một chút."

---

## Đóng bài — 1 phút

**Nói:**

> "Tóm lại ba điều. **Một**: số liệu lấy từ dữ liệu công trường, không phải báo cáo tay. **Hai**: mọi thứ trễ hạn được gom về một chỗ, bấm là tới nơi cần sửa. **Ba**: trước khi thay đổi thật, xem trước được, quay lại được.
>
> Phần nào anh muốn em mở sâu hơn?"

---

## Bảng dữ liệu để trả lời khi bị hỏi

Ghi ra giấy hoặc tab thứ 5, phòng lúc bị hỏi vội:

| Câu hỏi | Trả lời |
|---|---|
| Bao nhiêu dự án? | Demo có 4 (1 chính + 1 multi-tenant demo + 1 pilot tenant) |
| Bao nhiêu nhân viên dùng? | 8 vai trò: Admin, CEO, PM, PMO, Site, Procurement, Accounting, Technical |
| Bao nhiêu quyền? | 3 gói: Small / Mid / Enterprise, mỗi gói một phạm vi |
| Hệ thống chạy ở đâu? | Máy chủ nội bộ, một cổng. Chưa dùng Docker trên máy này |
| Mất dữ liệu thì sao? | Sao lưu tự động hằng ngày + chạy `pg_dump` khi cần |
| Có dùng được ngoài mạng công ty không? | Chưa; phần này cần trao đổi với khách |
| Tự động phục hồi sau sập? | Có. Đo thật: giết database lúc 21:09:06, hệ thống tự lên lúc 21:09:20 — 14 giây |
| Đã kiểm thử tới đâu? | Tại thời điểm viết: 141 bài kiểm tự động, cổng nghiệm thu 75/75 mục đạt. Số hiện hành: 14 suite CI + bộ e2e đầy đủ (`node scripts/run-all-e2e.mjs`); xem `docs/ACCEPTANCE_STATUS_VI.md` |

---

## Phần AI — chỉ trình bày khi **có khoá API**

**Kiểm tra trước khi vào phần này:**

```bash
grep -q "^OPENROUTER_API_KEY=..\{8,\}" backend/.env && echo "có khoá" || echo "KHÔNG có khoá"
```

> **Trên máy đang chạy demo lúc này: KHÔNG có khoá.** Trợ lý AI sẽ báo lỗi. **Đừng mở phần này** — mở ra rồi hỏng thì mất nhiều hơn giá trị thu được.

Nếu có khoá:

**Bấm:** **Nghiệp vụ → Trợ lý AI** (`/hq/assistant`)

**Nói:**

> "Anh hỏi bằng tiếng Việt: *những hạng mục nào đang trễ hạn ở khu nào?*"

**Nói khi có kết quả:**

> "Điểm quan trọng: câu trả lời **có dẫn nguồn** — bấm vào từng đoạn thấy nó lấy từ hạng mục nào. Và **hỏi không sửa gì cả**, chỉ đọc."

**Nếu trả về `BLOCKED`:**

> "Hệ thống đang chờ hạn mức của nhà cung cấp AI. Nó **không** bịa câu trả lời khi không có dữ liệu — em thấy anh quan trọng điều này."

---

## Xử lý sự cố trong lúc trình bày

| Màn hình | Nếu thấy | Làm gì |
|---|---|---|
| Mọi màn trống | Chưa có dữ liệu | `npm run demo:seed` đã bị xoá khỏi repo; tạo dữ liệu qua UI/API (không còn seed demo) |
| Đăng nhập báo 429 | Quá nhiều lần đăng nhập liên tiếp | Đợi 1 phút rồi thử lại. Chỉ cần 1 tài khoản là đủ |
| Trang trắng, console đỏ | Server chết | Khởi động lại backend, **đừng** xóa dữ liệu |
| Không thấy nút Nén tiến độ | Đang đăng nhập sai vai trò | Cần PM, PMO, CEO hoặc Admin |
| Không thấy Trợ lý AI | Gói tính năng hoặc thiếu khoá API | Bỏ qua, chuyển phần |
| Số khác tài liệu cũ | Tài liệu cũ hơn dữ liệu hiện tại | **Đừng sửa số trên màn hình để ép khớp.** Nói: "Đây là số hiện tại, tài liệu cũ đã lỗi thời" |

**Nguyên tắc khi demo hỏng, nói thẳng:**

> "Phần này đang lỗi *<lý do cụ thể>*. Em sẽ bỏ qua và quay lại sau, phần quan trọng là chỗ này…"

Khách hàng chấp nhận việc demo có lỗi. Họ **không** chấp nhận việc bị giấu rồi sau đó mới phát hiện.

---

## Trước khi rời phòng họp

- [ ] Hoàn tác mọi kịch bản đã áp dụng (nếu có)
- [ ] Không chạy reset database trên máy demo
- [ ] Ghi lại câu hỏi khách chưa trả lời được → `docs/DATA_DECISIONS_REQUIRED.md`
- [ ] Số liệu demo đã bị đổi trong buổi demo? `npm run demo:seed` đã bị xoá khỏi repo; không còn cách khôi phục seed demo.

---

## Tài liệu liên quan

| Cần | Xem |
|---|---|
| Dự án này giải quyết vấn đề gì, đã làm được gì | `docs/PROJECT_OVERVIEW_VI.md` |
| Cài máy từ đầu | `docs/GUIDE_VI.md` |
| Nghiệp vụ từng màn chi tiết | `docs/USER_GUIDE_VI.md` |
| Thiết lập kỹ thuật cho demo | `docs/DEMO_GUIDE_VI.md` |