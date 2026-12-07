# Backlog sản phẩm có thứ tự — 2026-12

Kế hoạch này gom các mục "ngoài phạm vi đợt 2026-12" đang nằm rải rác trong
`docs/REDESIGN_CORE.md`, `docs/CODEBASE_BUG_AUDIT.md` và `docs/IMPROVEMENT_PLAN_2026-12.md`
thành **một danh sách có thứ tự**, mỗi mục là **một PR nhỏ làm được độc lập**.

Tài liệu này là **kế hoạch**, không phải bằng chứng tính năng đã có. Mọi mục dưới đây
đều **chưa** được làm trừ khi ghi rõ "đã xong". "Vấn đề đo được" của từng mục đã được
mở code kiểm lại tại HEAD `abe6111` ngày 2026-12-07; dòng tham chiếu là vị trí thật,
không phải mô tả nghe hợp lý.

---

## Cách đọc

### Tiêu chí xếp thứ tự

Mỗi mục được xếp theo ba yếu tố, theo đúng thứ tự này:

1. **Giá trị người dùng** — người dùng cuối có làm được việc mà hôm nay họ không làm
   được, hoặc có thấy đúng số mà hôm nay họ thấy sai không.
2. **Rủi ro dữ liệu** — mục này có thể làm sai, mất, hoặc khoá dữ liệu nghiệp vụ không.
   Mục chỉ sửa hiển thị xếp dưới mục sửa bất biến ghi.
3. **Chi phí** — S/M/L, ước lượng thô để so, không phải cam kết.

Điểm hoà thì mục **nhỏ hơn** đi trước: PR S xong trong một ngày đóng góp một lỗ hổng đã
đo được nhiều hơn PR L nằm mở.

### Quy ước mỗi mục = 1 PR

- Mỗi mục có **một** phạm vi file dự kiến, **một** hợp đồng API (nếu có), **một** file test
  hành vi chính. Không gộp hai nghiệp vụ vào một PR.
- Mục chi phí **L** phải nêu **bước nhỏ đầu tiên** làm được ngay; phần còn lại là các
  mục tiếp theo, không phải "làm toàn bộ trong một PR".
- Mỗi mục ghi **điều kiện nghiệm thu** viết trước khi code. Một khẳng định chỉ có tác
  dụng khi nó **có thể đỏ** (xem bài học trong `AGENTS.md`).
- "Cần chủ dự án quyết" = có một quyết định nghiệp vụ/chính sách mà code không được tự
  chọn. Khi cờ này bật, PR **không được** bắt đầu trước khi quyết định có trong
  `docs/DATA_DECISIONS_REQUIRED.md` hoặc một văn bản ký.

### Quy ước chi phí

| Cờ | Nghĩa | Khoảng |
|---|---|---|
| **S** | Một PR nhỏ, một lớp thay đổi, test rõ | ≤ 1 ngày |
| **M** | Schema + API + UI + test, một nhánh dọc | 1–3 ngày |
| **L** | Nhiều PR, phải chia; mục gốc chỉ nêu bước đầu | > 3 ngày |

### Ràng buộc kỹ thuật áp cho mọi mục

Đây là luật của repo, không phải lời khuyên:

- Chuyển trạng thái qua `backend/src/lib/transitions.js:checkTransition()`; sai trạng thái
  trả **422**.
- Mọi ghi nghiệp vụ đi qua `withAudit()`/`txAudit()` trong **cùng** transaction với
  `audit_log`.
- Migration mới là **file mới** trong `backend/drizzle/` + thêm vào rank list
  `backend/src/db/migrate.js:orderedMigrationFiles` (hiện 72 mục, mục cuối
  `9999bs_ncr_from_inspection.sql`). Không sửa file đã apply.
- Bảng mới phải `GRANT SELECT` cho `pmo_backup`, nếu không `pg_dump` hỏng âm thầm.
- Route phân trang dùng `readPage()` của `backend/src/lib/pagination.js`.
- Mọi `catch` trả 5xx là `res.status(e.status || 500).json(errorBody(e))`; mã 4xx do route
  tự đặt được giữ.
- Route ghi mới đi qua `permissionMiddleware`, không chỉ `requireRole()`.
- Sai dự án trả **404**, sai vai trò trả **403**.

---

## Bảng tổng hợp

| # | Tên | Module | Giá trị | Chi phí | Phụ thuộc | Cần chủ dự án quyết |
|---|---|---|---|---|---|---|
| **B1** | Nghiệm thu `FAILED` tự sinh NCR | QA/QC | Cao | S | — | Không |
| **B2** | Lead time thật PO → GRN thay `expected_date` | Mua hàng | Cao | S | — | **Có** (cách tính khi giao một phần) |
| **B3** | Đính kèm ảnh/biên bản cho nghiệm thu và NCR | QA/QC | Cao | M | B1 | **Có** (đính kèm có bắt buộc?) |
| **B4** | Giá trị tồn kho theo đơn giá bình quân | Mua hàng | Trung bình | M | — | **Có** (bình quân gia quyền theo thời điểm hay cuối kỳ) |
| **B5** | Hợp nhất luồng nhập nhân lực/thiết bị | Hiện trường | Trung bình | M | — | Không |
| **B6** | Rà các màn còn cắt cứng dữ liệu | UI/duy trì | Trung bình | S–M | — | Không |
| **B7** | Phân trang hàng đợi Phê duyệt + Dữ liệu chủ | UI/duy trì | Trung bình | S | — | Không |
| **B8** | Template checklist nghiệm thu dùng lại | QA/QC | Trung bình | M | B3 | **Có** (mẫu chuẩn của khách hàng) |
| **B9** | Cấp phát vật tư theo tổ/hạng mục | Mua hàng | Cao | L | — | **Có** (tổ hay hạng mục là khoá chính) |
| **B10** | Gate trụ cột chặn được ghi downstream | Kế hoạch | Cao | M | — | **Có** (chặn hay chỉ cảnh báo) |
| **B11** | Chuyển route ghi cũ sang ma trận quyền — lát đầu QA | Quyền | Cao | L | B1 | Không (nhưng cần ký phạm vi) |
| **B12** | Test race đồng bộ `POST /sync/resolve` | Kiểm thử | Trung bình | S | — | Không |
| **B13** | Test rollback ingest khi lỗi giữa sheet | Kiểm thử | Trung bình | S | — | Không |
| **B14** | Dọn allowlist `.then()` thiếu `.catch` | Duy trì | Thấp | S | — | Không |
| **B15** | Nạp file shop drawing ghi bảng legacy, màn v2 không thấy | Nhập liệu | **Cao** | M | — | **Có** (ghi kép hay bắt buộc chạy migrate) |

**Thứ tự đã chốt 2026-12-07 (P4 = a rồi b):** làm **B1** trước, tiếp theo **B2**.
B3 để sau vì cần migration + UI. Các mục còn lại chưa mở.

**Đã xong, không nằm trong backlog:** thêm tab `vendors`/`workers`/`teams` ở Dữ liệu chủ.
Đã có trong `frontend/src/governance/MasterDataList.jsx:27-29` và danh sách tạo được ở
`:18`. Mục này trong `docs/CODEBASE_BUG_AUDIT.md` (mục "Chưa sửa" #4) là ghi chú cũ.

---

## Chi tiết từng mục

### B1 · Nghiệm thu `FAILED` tự sinh NCR

- **Module:** QA/QC · **Giá trị:** Cao · **Chi phí:** S · **Phụ thuộc:** — · **Cần quyết:** Không

**Vấn đề đo được.**
`PATCH /api/qa-inspections/:id` chỉ đổi `qa_inspections.status` và ghi audit
(`backend/src/routes/qa.js:71-99`). Không có gì tạo NCR. Vì vậy màn chất lượng đếm mãi
`FAILED_INSPECTION_NO_NCR` như một lỗ hổng dữ liệu
(`backend/src/routes/quality.js:252-256`) và `GET /api/projects/:id/data-quality` lặp lại
cùng phép đếm trong nhóm `FAILED_INSPECTION_NO_NCR`. Việc tạo NCR là thủ công qua
`POST /api/projects/:id/quality/ncrs` (`quality.js:383-431`), nơi `code` và `title_vi` là
**bắt buộc** (`CODE_REQUIRED`, `TITLE_REQUIRED`). Người dùng phải tự nghĩ mã, tự chép lại
tiêu đề nghiệm thu, và dễ bỏ qua.

**Hành vi mong muốn.**
Khi một nghiệm thu chuyển sang `FAILED`, hệ thống tạo **đúng một** NCR `OPEN` gắn
`inspection_id`, cùng transaction với lần đổi trạng thái. Nếu nghiệm thu đó đã có NCR
(bất kể trạng thái, trừ `VOID`), không tạo thêm và trả NCR đang có. Nếu nghiệm thu quay
lại `OPEN` rồi `FAILED` lần nữa, vẫn không nhân đôi.

**Phạm vi file dự kiến.**
`backend/src/routes/qa.js` (nhánh `FAILED` trong transaction, gọi hàm dùng chung),
`backend/src/lib/quality.js` (hàm thuần sinh mã + tiêu đề mặc định, nếu chưa có),
`frontend/src/hq/Quality.jsx` (hiện liên kết NCR trên dòng nghiệm thu, bỏ nút "tạo NCR"
khi đã tự sinh), `frontend/src/i18n/{vi,en}.js`.

**Hợp đồng API.**
Không thêm endpoint. `PATCH /api/qa-inspections/:id` với `{ status: 'FAILED' }` trả thêm
`auto_ncr: { id, code, created: true|false }` trong body (additive, không đổi field cũ).
Mã NCR sinh theo `NCR-<code nghiệm thu>-<số thứ tự>`, đảm bảo unique `(project_id, code)`.

**Migration.**
Không bắt buộc. Nếu cần chặn nhân đôi ở tầng DB, một partial unique index
`ncrs_inspection_auto_uq ON ncrs (inspection_id) WHERE inspection_id IS NOT NULL AND status <> 'VOID'`
trong `9999bs_ncr_from_inspection.sql`. Index thêm vào **không** phá dữ liệu cũ, nhưng có
thể hỏng khi apply nếu dữ liệu thật đã có hai NCR cho một nghiệm thu ⇒ migration phải
kiểm tra trước và báo rõ, không tự xoá.

**Test hành vi.**
`tests/e2e/quality-auto-ncr.mjs`:
- nghiệm thu `OPEN` → `FAILED` ⇒ 200, `auto_ncr.created === true`, NCR `OPEN` với
  `inspection_id` đúng và tiêu đề chứa mã nghiệm thu.
- gọi lại `FAILED` (idempotent) ⇒ `created === false`, tổng NCR của nghiệm thu vẫn **1**.
- NCR đã `CLOSED` rồi nghiệm thu `FAILED` lại ⇒ không tạo NCR mới.
- dự án không có quyền ⇒ 404, không tạo NCR.
- `GET /api/projects/:id/quality/summary` sau đó **không** còn mã
  `FAILED_INSPECTION_NO_NCR` cho dự án chỉ có nghiệm thu đó.
- dọn NCR/nghiệm thu ở `exit` qua `tests/e2e/lib-cleanup.mjs`.

**Điều kiện nghiệm thu.**
- Test trên xanh, và nếu gỡ nhánh tự sinh thì **ít nhất một** khẳng định chuyển đỏ.
- Không tạo NCR khi `PASSED`.
- NCR tự sinh đi qua `withAudit` với `audit_log` cùng transaction; nếu insert NCR lỗi thì
  đổi trạng thái nghiệm thu cũng rollback.
- `quality.mjs` (44 khẳng định) và `data-quality.mjs` (17) vẫn xanh.

**Rủi ro hồi quy.**
Đổi `qa.js` có thể phá đếm `data_quality` ở màn cũ; cần chạy cả `quality.mjs`,
`data-quality.mjs`, `regression-wave5.mjs`. Trigger tự sinh trong transaction có thể giữ
khoá lâu hơn; dùng savepoint cho từng bước nếu NCR lỗi không được làm chết cả giao dịch.

---

### B2 · Lead time thật PO → GRN thay `expected_date`

- **Module:** Mua hàng · **Giá trị:** Cao · **Chi phí:** S · **Phụ thuộc:** — · **Cần quyết:** **Có**

**Vấn đề đo được.**
Cả bốn chỗ cảnh báo trễ đều so `purchase_orders.expected_date` với `CURRENT_DATE`, không
đo thời gian giao thật:
- `backend/src/lib/attention.js:44-48` (`due: 'p.expected_date'`)
- `backend/src/lib/control-v2.js:86-93`
- `backend/src/lib/data-quality.js:130-151`
- `backend/src/routes/procurement.js:565-569` (`overdue_purchase_orders`)

Ngày thật đã có trong dữ liệu: `purchase_orders.order_date` và `issued_at`
(`backend/drizzle/9999bn_procurement.sql:80,86`), `goods_receipts.received_date` và
`posted_at` (`:119,124`), `goods_receipt_lines.qty_received` (`:140`). `expected_date`
vẫn là **kế hoạch** có ích, nhưng nó không phải lead time. Lưu ý: `purchase_order_lines`
**không** có `ordered_at` như mô tả lý tưởng ở `REDESIGN_CORE.md` §3.5; ngày đặt thật
nằm ở header PO.

**Hành vi mong muốn.**
Thêm lead time đo được theo từng dòng PO: từ `COALESCE(po.issued_at::date, po.order_date)`
đến ngày GRN `POSTED` nhận đủ dòng đó, và trung bình theo vật tư/nhà cung cấp. Cảnh báo
trễ dùng **cả hai** tín hiệu và nói rõ cái nào:
- `PO_OVERDUE_PLAN` — quá `expected_date` (giữ hành vi cũ, không mất cảnh báo đang có).
- `PO_LATE_ACTUAL` — lead time thật đã vượt lead time trung bình của cùng vật tư/nhà
  cung cấp, hoặc vượt một ngưỡng cấu hình.
Không có GRN thì không có lead time thật; trả `null`, **không** lấy 0 và không nội suy.

**Phạm vi file dự kiến.**
`backend/src/lib/lead-time.js` (mới, hàm SQL/thuần), `backend/src/lib/data-quality.js`,
`backend/src/lib/attention.js`, `backend/src/lib/control-v2.js`,
`backend/src/routes/procurement.js` (summary), `frontend/src/hq/Procurement.jsx`
(hiện lead time trung bình + badge), `frontend/src/i18n/{vi,en}.js`.

**Hợp đồng API.**
`GET /api/projects/:id/procurement/summary` trả thêm
`lead_time: { avg_days, measured_lines, pending_lines, by_vendor: [{ vendor_id, name, avg_days, lines }] }`.
`GET /api/projects/:id/data-quality` giữ mã `PO_OVERDUE`, thêm `PO_LATE_ACTUAL` nếu cần.
Không đổi shape cũ.

**Migration.**
Không cần cho bản đầu (tính từ cột có sẵn). Nếu chốt lead time theo nhà cung cấp để so
ngưỡng ổn định thì thêm bảng `vendor_lead_times` trong migration mới — chỉ khi có quyết định.

**Test hành vi.**
`tests/e2e/procurement-lead-time.mjs`:
- PO phát hành ngày D, GRN `POSTED` ngày D+5 với đủ dòng ⇒ `avg_days === 5`.
- GRN `DRAFT` không tính; GRN `VOIDED` không tính.
- dòng nhận một phần ⇒ lead time tính đến lần nhận đủ, và `pending_lines` đếm đúng.
- chưa có GRN ⇒ `avg_days === null`, không phải 0.
- nhà cung cấp khác không bị trộn vào trung bình.
- dự án khác không lộ dòng (RLS + `project_id`).

**Điều kiện nghiệm thu.**
- `avg_days` là `null` khi không đo được, và test chứng minh điều đó.
- `PO_OVERDUE` cũ vẫn bắn cho PO quá `expected_date` chưa nhận đủ ⇒ không mất cảnh báo.
- Test đỏ nếu ai thay lead time bằng `expected_date - order_date`.

**Rủi ro hồi quy.**
`attention.mjs`, `data-quality.mjs`, `control-v2.mjs`, `procurement.mjs` đều đọc các
con số này. Giữ nguyên mã cũ trước, thêm mã mới sau, để UI cũ không trắng nhóm.

**Cần chủ dự án quyết:** lead time tính đến lần nhận **đầu** hay **đủ**; có tính ngày
nghỉ không; có dùng lead time thật để **dự báo** `expected_date` của PO mới hay chỉ cảnh báo.

---

### B3 · Đính kèm ảnh/biên bản cho nghiệm thu và NCR

- **Module:** QA/QC · **Giá trị:** Cao · **Chi phí:** M · **Phụ thuộc:** B1 · **Cần quyết:** **Có**

**Vấn đề đo được.**
QA/QC không có bảng đính kèm nào. `qa_inspection_items` (`backend/drizzle/9999bo_quality_hse.sql:17`),
`ncrs` (`:32`), `ncr_actions` (`:60`) không có cột file. Đính kèm duy nhất đang có là
`daily_photos` cho báo cáo ngày (`backend/drizzle/9998_align_schema_with_routes.sql:69`),
với luồng upload/tải xuống đã chạy ở `backend/src/routes/daily.js:787-842`. `REDESIGN_CORE.md`
§5.4 yêu cầu "mọi bước có ảnh/biên bản" nhưng §8 ghi pha 4 "ảnh/biên bản ngoài phạm vi".
Nghiệm thu `FAILED` hiện không có bằng chứng đính kèm nào.

**Hành vi mong muốn.**
Gắn được nhiều file (ảnh, PDF biên bản) vào **một NCR** và vào **một dòng checklist nghiệm
thu**. Xem/tải lại được từ màn hình chất lượng. File lưu content-addressed qua
`backend/src/lib/storage.js` (cùng cơ chế `daily_photos`), **không** lưu byte trong DB.
Xoá đính kèm chỉ xoá dòng DB; file bị `scripts/storage-gc.mjs` thu hồi sau khi hết tham chiếu.
Không cho thêm đính kèm vào NCR `CLOSED`/`VOID` (đọc thì vẫn được).

**Phạm vi file dự kiến.**
`backend/drizzle/9999bs_quality_attachments.sql` (mới), `backend/src/routes/quality.js`,
`backend/src/lib/storage.js` (chỉ dùng lại), `frontend/src/hq/Quality.jsx`,
`frontend/src/components/FileDrop.jsx` (nếu tách được từ `DailyReportForm`),
`frontend/src/api/index.js`, `frontend/src/i18n/{vi,en}.js`.

**Hợp đồng API.**
- `POST /api/ncrs/:id/attachments` — multipart, trường `files`, tối đa 10 MB/file, 20 file
  ⇒ `201 [{ id, file_name, mime_type, file_size, uploaded_at }]`.
- `GET /api/ncrs/:id/attachments` ⇒ mảng metadata.
- `GET /api/quality-attachments/:id/download` ⇒ stream file (authz theo dự án).
- `DELETE /api/quality-attachments/:id` ⇒ 204.
- Bộ tương tự cho `POST|GET /api/qa-inspection-items/:id/attachments`.
- Sai dự án/không tồn tại ⇒ 404; NCR đã đóng khi upload ⇒ 409
  `NCR_LOCKED`; quá dung lượng ⇒ 413.

**Migration.**
`9999bs_quality_attachments.sql`: bảng `quality_attachments`
(`id, tenant_id, project_id, resource_type CHECK IN ('NCR','INSPECTION_ITEM'),
resource_id, file_path, file_name, mime_type, file_size, uploaded_by, uploaded_at`),
index `(resource_type, resource_id)`, RLS bật + force theo `tenant_id`, và
`GRANT SELECT` cho `pmo_backup`. Không phá dữ liệu cũ (bảng mới). Thêm file vào rank list
`migrate.js`.

**Test hành vi.**
`tests/e2e/quality-attachments.mjs`:
- upload 1 ảnh + 1 PDF ⇒ 201, list trả 2.
- tải xuống đúng byte và đúng `content-type`.
- cùng nội dung upload hai lần ⇒ cùng `file_path` (content-addressed), hai dòng DB.
- project khác ⇒ 404 ở cả list, download, delete (không phải 403).
- NCR `CLOSED` ⇒ upload 409, download vẫn 200.
- file > 10 MB ⇒ 413.
- xoá dòng ⇒ download 404; file vẫn trên đĩa đến khi `storage-gc` chạy.
- dọn dòng ở `exit`.

**Điều kiện nghiệm thu.**
- Không có byte file nào trong Postgres.
- Mọi route ghi có `withAudit` và audit cùng transaction.
- Tải file của dự án khác **không** lộ tên file.
- `quality.mjs`, `quality-ui.mjs` vẫn xanh; UI mới không có page error.

**Rủi ro hồi quy.**
Dùng chung `storage.js` với `daily_photos`: một lỗi ở đường dẫn hoá đơn có thể làm cả hai màn hỏng. Test phải dùng thư mục lưu tạm trong scratch, không đụng `backend/uploads` thật.

**Cần chủ dự án quyết:** đính kèm có **bắt buộc** để đóng NCR không (nếu có, B3 phải chặn `CLOSE` thiếu file); giới hạn dung lượng/loại file; ảnh có cần watermark/ngày chụp không.

---

### B4 · Giá trị tồn kho theo đơn giá bình quân

- **Module:** Mua hàng · **Giá trị:** Trung bình · **Chi phí:** M · **Phụ thuộc:** — · **Cần quyết:** **Có**

**Vấn đề đo được.**
`stock_balances` chỉ trả `SUM(qty_delta)` (`backend/drizzle/9999bn_procurement.sql:171-181`) và
`GET /api/projects/:id/procurement/stock` trả nguyên view đó
(`backend/src/routes/procurement.js:523-540`). Không có cột giá trị. Tuy vậy
`inventory_transactions.unit_cost` **đã được ghi** khi nhập kho từ PO
(`procurement.js:1160-1167`, lấy `purchase_order_lines.unit_price`) và có thể ghi tay
(`:486-491`). Nghĩa là dữ liệu đủ để tính giá trị, chỉ thiếu phép tính và hiển thị.
`summary.stock_qty` (`procurement.js:570-573,593-594`) cũng chỉ là số lượng.

**Hành vi mong muốn.**
Tính **đơn giá bình quân gia quyền** cho từng `(project, warehouse, material_code)` từ
các giao dịch nhập, rồi nhân với tồn hiện tại ra `stock_value`. Giá trị này trả kèm trong
`/stock` và `summary`. Nếu một vật tư có dòng nhập **thiếu `unit_cost`**, giá trị của nó
là `null` kèm lý do `MISSING_COST`; **không** lấy 0, **không** nội suy. Dòng điều chỉnh
`ADJUSTMENT` dương dùng `unit_cost` của chính nó nếu có, nếu không thì dùng giá bình quân hiện tại.

**Phạm vi file dự kiến.**
`backend/drizzle/9999bt_stock_value.sql` (thay view), `backend/src/lib/stock-value.js`
(nếu cần hàm thuần để test), `backend/src/routes/procurement.js`,
`frontend/src/hq/Procurement.jsx`, `frontend/src/i18n/{vi,en}.js`.

**Hợp đồng API.**
`GET .../stock` thêm mỗi dòng `{ avg_unit_cost: number|null, stock_value: number|null, value_status: 'OK'|'MISSING_COST' }`.
`GET .../summary` thêm `{ stock_value: number|null, stock_value_known: number, stock_value_unknown: number }`.
Không đổi tên cột cũ.

**Migration.**
`9999bt_stock_value.sql` `CREATE OR REPLACE VIEW stock_balances` thêm cột (giữ nguyên cột cũ)
— hoặc dựng view mới `stock_balances_value` nếu không muốn đổi view đang được grant.
Không phá dữ liệu cũ. Cần `GRANT SELECT` lại cho `pmo_app`/`pmo_backup` nếu tạo object mới.

**Test hành vi.**
`tests/e2e/procurement-stock-value.mjs`:
- nhập 10 @ 100 rồi 10 @ 200 ⇒ bình quân 150, tồn 20, giá trị 3000.
- xuất 5 ⇒ tồn 15, bình quân vẫn 150, giá trị 2250.
- một dòng nhập thiếu `unit_cost` ⇒ `value_status = 'MISSING_COST'`, `stock_value = null`
  (không phải 0), summary đếm `stock_value_unknown` = 1.
- tồn âm không xảy ra (đã bị chặn ở `procurement.js:473-485`).
- dự án khác không trộn.

**Điều kiện nghiệm thu.**
- `summary.stock_value` bằng tổng `stock_value` của các dòng `OK`.
- Có ít nhất một khẳng định chứng minh thiếu giá **không** thành 0.
- `procurement.mjs`, `procurement-ui.mjs` xanh.

**Rủi ro hồi quy.**
Đổi định nghĩa view đang được grant cho `pmo_app`/`pmo_backup` có thể làm `pg_dump`/RLS hỏng nếu quên grant lại. Test phải đọc bằng app role, không phải owner.

**Cần chủ dự án quyết:** bình quân **lúc nhập** (moving average, chuẩn kế toán kho) hay bình quân **cuối kỳ**; có tính `qty_rejected` của GRN là nhập kho không (hiện chỉ `qty_received` được ghi giao dịch).

---

### B5 · Hợp nhất luồng nhập nhân lực/thiết bị

- **Module:** Hiện trường · **Giá trị:** Trung bình · **Chi phí:** M · **Phụ thuộc:** — · **Cần quyết:** Không

**Vấn đề đo được.**
Dữ liệu **đã** hợp nhất: `daily_manpower` có cột `kind` (`backend/drizzle/9999ad_equipment_actuals.sql:3-11`)
và API dùng chung một đường ghi cho cả hai
(`backend/src/routes/daily.js:692-721`, `kind = 'equipment' ? 'equipment' : 'labor'` ở `:698`).
Phần còn rời là **giao diện và kiểm tra**: `frontend/src/field/FieldStubs.jsx:110-160`
đọc một danh sách rồi tự tách `kind`, còn `frontend/src/components/DailyReportForm.jsx`
có hai nhóm nhập riêng. Một số trường chỉ có nghĩa cho một loại (số người vs số máy) nhưng
không được kiểm nhất quán với `kind`.

**Hành vi mong muốn.**
Một bảng nhập duy nhất "Nhân lực & thiết bị" trong form báo cáo ngày, một dòng có `kind`
chọn được, cột đổi nhãn theo `kind` (người/ca vs máy/ca), và server từ chối dòng thiếu
trường bắt buộc của `kind` đó (422 có mã). Không đổi bảng, không đổi shape trả về.

**Phạm vi file dự kiến.**
`frontend/src/components/DailyReportForm.jsx`, `frontend/src/field/FieldStubs.jsx`,
`backend/src/routes/daily.js` (validate theo `kind`), `frontend/src/i18n/{vi,en}.js`.

**Hợp đồng API.**
Không đổi endpoint (`POST|PATCH /api/daily-reports/:id/manpower`). Thêm lỗi 422
`KIND_FIELDS_REQUIRED` khi `kind='equipment'` mà dòng thiếu đơn vị/thiết bị, hoặc
`kind='labor'` mà thiếu số người.

**Migration.**
Không.

**Test hành vi.**
`tests/e2e/field-manpower-kind.mjs` (API) + mở rộng `field-input-ui.mjs`:
- thêm một dòng `labor` và một dòng `equipment` trong cùng báo cáo ⇒ đọc lại đủ 2, `kind` đúng.
- `kind='equipment'` thiếu trường bắt buộc ⇒ 422 mã đúng, không ghi dòng.
- tổng nhân lực ở FieldHome chỉ cộng `labor`, thiết bị đếm riêng.
- 390px không tràn ngang.

**Điều kiện nghiệm thu.**
- Không có bảng mới, không có cột mới.
- Dòng cũ `kind='labor'` mặc định vẫn đọc đúng.
- `field-input.mjs` 30 khẳng định cũ vẫn xanh.

**Rủi ro hồi quy.**
Form dài dễ vỡ auto-save debounce; UI test phải kiểm dữ liệu vẫn còn sau khi đổi tab.

---

### B6 · Rà các màn còn cắt cứng dữ liệu

- **Module:** UI/duy trì · **Giá trị:** Trung bình · **Chi phí:** S–M · **Phụ thuộc:** — · **Cần quyết:** Không

**Vấn đề đo được.**
`docs/CODEBASE_BUG_AUDIT.md` mục 9.2/9.5 và "Chưa sửa" #3 đã sửa nhiều chỗ nhưng vẫn còn
cắt cứng **không cảnh báo** ở màn đọc dữ liệu lớn:
- `frontend/src/hq/Quality.jsx:91-92` gọi `limit: 200` cho NCR và sự cố.
- `frontend/src/hq/Procurement.jsx:137` gọi `limit: 200` cho MR.
- `frontend/src/components/CompressPanel.jsx:310,319` cắt 200 hoạt động / 50 liên kết.
- `frontend/src/hq/ReviewQueue.jsx:238` cắt 50 dòng xem trước.
- `frontend/src/field/FieldStubs.jsx:33,54,414,447` cắt 10 dòng.
Mỗi chỗ này im lặng: người dùng không biết còn dòng nữa. Không phải mọi chỗ đều là lỗi
(ô xem trước 50 dòng là cố ý), nên PR đầu là **đo và phân loại**, không phải sửa hết.

**Hành vi mong muốn.**
Mỗi chỗ cắt có **một trong hai** kết cục được ghi rõ: (a) dùng `TablePagination` +
`X-Total-Count` nếu là màn đọc dữ liệu, hoặc (b) hiện dòng "đang hiện N/M" khi bị cắt. Không
chỗ nào giữ `slice` im lặng.

**Phạm vi file dự kiến.**
Chỉ file của màn được chọn trong từng PR. PR đầu: `frontend/src/hq/Quality.jsx` +
`frontend/src/api/index.js` nếu thiếu helper phân trang. Các màn sau là PR riêng cùng khuôn.

**Hợp đồng API.**
Không thêm; dùng `limit`/`offset` + header `X-Total-Count` đã có từ `readPage()`. Nếu route
chưa phân trang thì mở `readPage()` ở đúng route đó (không đổi body, vẫn là mảng).

**Migration.**
Không.

**Test hành vi.**
`tests/e2e/quality-pagination-ui.mjs` (Playwright):
- dựng 45 NCR, `limit` mặc định 25 ⇒ thấy "1–25 / 45", bấm trang 2 thấy dòng khác.
- 0 dòng ⇒ empty state, không hiện "1–0 / 0".
- đổi số dòng/trang không reset bộ lọc đang chọn.

**Điều kiện nghiệm thu.**
- Không còn `slice`/`limit` im lặng trong file đã chọn (grep trong PR).
- Test đỏ nếu bỏ dòng đếm tổng.
- Không đổi mặc định làm màn cũ mất dữ liệu: mặc định bằng mức trần cũ cho tới khi có thanh phân trang.

**Rủi ro hồi quy.**
Bài học cũ trong `CODEBASE_BUG_AUDIT.md` §9.2: đặt `defaultLimit = 25` từng làm mất dữ liệu. PR phải chứng minh màn đó đã có thanh phân trang **trước** khi hạ mặc định.

---

### B7 · Phân trang hàng đợi Phê duyệt + Dữ liệu chủ

- **Module:** UI/duy trì · **Giá trị:** Trung bình · **Chi phí:** S · **Phụ thuộc:** — · **Cần quyết:** Không

**Vấn đề đo được.**
`docs/CODEBASE_BUG_AUDIT.md` §9.5: `Phê duyệt` giữ ngưỡng 20/loại không phân trang, và
Dữ liệu chủ trước đây chỉ hiện 200 dòng. `MasterDataList.jsx:131` đã ghi chú việc bỏ
`slice(0,200)` và dùng `usePagination`, nhưng hàng đợi Phê duyệt vẫn là ngưỡng cứng.

**Hành vi mong muốn.**
Hàng đợi Phê duyệt hiện "N/M đang chờ" và có nút xem thêm, hoặc một dòng cảnh báo có deep-link
khi còn việc. Không cần phân trang đầy đủ (đây là hàng đợi việc, không phải trang duyệt).

**Phạm vi file dự kiến.**
`frontend/src/governance/Approval.jsx`, `frontend/src/i18n/{vi,en}.js`.

**Hợp đồng API.**
Không đổi.

**Migration.**
Không.

**Test hành vi.**
`tests/e2e/approval-queue-count-ui.mjs`:
- 25 payment request chờ ⇒ hiện "20/25" và câu cảnh báo, không chỉ 20 im lặng.
- bấm "xem thêm" ⇒ tải 25.
- 0 việc ⇒ empty state.

**Điều kiện nghiệm thu.**
Con số "còn lại" lấy từ server (`X-Total-Count` hoặc trường đếm), không đếm mảng đã tải.

**Rủi ro hồi quy.**
Ba loại bảng cùng màn: đếm gộp sai dễ gây hoang mang; giữ nhãn theo từng loại.

---

### B8 · Template checklist nghiệm thu dùng lại

- **Module:** QA/QC · **Giá trị:** Trung bình · **Chi phí:** M · **Phụ thuộc:** B3 · **Cần quyết:** **Có**

**Vấn đề đo được.**
`REDESIGN_CORE.md` §3.6 ghi rõ "Chưa có `inspection_templates` — checklist nhập trực tiếp
theo từng nghiệm thu; mẫu dùng lại sẽ là bước sau khi có dữ liệu thật". Code xác nhận:
checklist được thêm từng dòng qua `POST /api/projects/:id/quality/qa-inspections/:inspectionId/items`
(`backend/src/routes/quality.js:307-353`), không có bảng mẫu.

**Hành vi mong muốn.**
Admin/PMO tạo một mẫu gồm các yêu cầu (`requirement_vi`, thứ tự, gợi ý kết quả chuẩn).
Khi mở nghiệm thu, chọn mẫu ⇒ chép các dòng vào `qa_inspection_items` với `result='PENDING'`.
Chép là **snapshot**: sửa mẫu sau không đổi nghiệm thu đã tạo (cùng nguyên tắc snapshot của
`lib/approvals.js`).

**Phạm vi file dự kiến.**
`backend/drizzle/9999bu_inspection_templates.sql`, `backend/src/routes/quality.js`,
`frontend/src/hq/Quality.jsx`, `frontend/src/governance/MasterDataList.jsx` (nếu tạo mẫu ở Dữ liệu chủ),
`frontend/src/api/index.js`, `frontend/src/i18n/{vi,en}.js`.

**Hợp đồng API.**
- `GET|POST /api/projects/:id/quality/inspection-templates`
- `GET|PATCH|DELETE /api/inspection-templates/:id`
- `POST /api/projects/:id/quality/qa-inspections/:inspectionId/items` nhận thêm
  `{ template_id }` ⇒ chép mẫu; vẫn nhận `{ items: [...] }` như cũ.
- Trùng lặp khi áp mẫu hai lần ⇒ 409 `TEMPLATE_ALREADY_APPLIED` (hoặc bỏ qua có đếm, phải chốt).

**Migration.**
`inspection_templates` + `inspection_template_items`; RLS theo tenant; grant `pmo_backup`.
Không phá dữ liệu cũ. Thêm rank list.

**Test hành vi.**
`tests/e2e/quality-templates.mjs`:
- tạo mẫu 3 dòng, áp cho nghiệm thu ⇒ 3 dòng `PENDING` đúng thứ tự.
- sửa mẫu thành 4 dòng ⇒ nghiệm thu cũ vẫn 3.
- áp lại ⇒ 409, không nhân đôi.
- nghiệm thu đã `PASSED` ⇒ 422 `INSPECTION_LOCKED`.
- mẫu dự án khác ⇒ 404.

**Điều kiện nghiệm thu.**
- Snapshot được chứng minh bằng test.
- Không đổi hành vi thêm checklist thủ công.

**Rủi ro hồi quy.**
`qa_inspection_items` đang có unique/thứ tự `seq` tính bằng `MAX(seq)`; chép mẫu phải cấp `seq` tiếp nối, dưới khoá của nghiệm thu.

**Cần chủ dự án quyết:** ai được sửa mẫu chuẩn; mẫu theo dự án hay dùng chung toàn tenant; có bắt buộc mẫu trước khi tạo nghiệm thu không.

---

### B9 · Cấp phát vật tư theo tổ/hạng mục

- **Module:** Mua hàng · **Giá trị:** Cao · **Chi phí:** L · **Phụ thuộc:** B4 (nên có giá trị) · **Cần quyết:** **Có**

**Vấn đề đo được.**
`inventory_transactions` (`backend/drizzle/9999bn_procurement.sql:149-166`) chỉ có
`warehouse_id`, `material_code`, `txn_type`, `qty_delta`, `unit_cost`, `ref_type/ref_id`.
Không có `team_id`, không có `boq_item_id`, không có `activity_id`. Vì vậy xuất kho
(`POST /api/projects/:id/procurement/inventory-transactions`,
`backend/src/routes/procurement.js:435-497`) không ghi được "vật tư này cấp cho tổ nào, cho
hạng mục nào", và không thể tính chi phí vật tư theo hạng mục hay theo tổ.

**Hành vi mong muốn (bước đầu).**
Ghi xuất kho kèm **một** khoá phân bổ tuỳ chọn: `boq_item_id` (bước 1) hoặc `team_id`
(bước 2). Không bắt buộc để không chặn người dùng hiện tại. Báo cáo tổng hợp theo hạng mục
tính `qty × đơn giá bình quân` cho các dòng có khoá; dòng không có khoá vào nhóm
`UNALLOCATED`, **không** chia đều.

**Phạm vi file dự kiến (bước 1 = PR đầu).**
`backend/drizzle/9999bv_inventory_allocation.sql` (thêm `boq_item_id` nullable + index),
`backend/src/routes/procurement.js`, `frontend/src/hq/Procurement.jsx`,
`frontend/src/i18n/{vi,en}.js`.

**Hợp đồng API.**
`POST .../inventory-transactions` nhận thêm `boq_item_id` (validate cùng dự án, 404 nếu
khác dự án). `GET .../stock` hoặc endpoint mới `GET .../material-cost-by-boq` trả
`[{ boq_item_id, code, allocated_qty, allocated_value, unallocated_qty }]`.

**Migration.**
Thêm cột nullable + FK `boq_items(id)` (không phá dữ liệu cũ; dòng cũ `NULL` = chưa phân bổ).
Rank list. Không cần grant mới vì không thêm bảng.

**Test hành vi.**
`tests/e2e/procurement-allocation.mjs`:
- xuất 5 kèm `boq_item_id` ⇒ báo cáo theo hạng mục có 5.
- xuất 3 không khoá ⇒ `UNALLOCATED` 3, không bị dồn vào hạng mục nào.
- `boq_item_id` của dự án khác ⇒ 404, không ghi giao dịch.
- tổng phân bổ + chưa phân bổ = tổng đã xuất.
- tồn kho âm vẫn bị chặn như cũ.

**Điều kiện nghiệm thu.**
- Bước 1 không đổi schema cũ, không bắt người dùng nhập thêm.
- Tổng theo hạng mục **không** vượt tổng xuất thật.
- `procurement.mjs` xanh.

**Rủi ro hồi quy.**
Ghi sai `boq_item_id` làm sai báo cáo chi phí; phải validate project và khoá `FOR UPDATE` như hiện có.

**Cần chủ dự án quyết:** khoá phân bổ là **tổ** hay **hạng mục** (hoặc cả hai), có bắt buộc khi xuất không, và có cần cấp phát nhiều lần cho cùng một hạng mục không.

---

### B10 · Gate trụ cột chặn được ghi downstream

- **Module:** Kế hoạch · **Giá trị:** Cao · **Chi phí:** M · **Phụ thuộc:** — · **Cần quyết:** **Có**

**Vấn đề đo được.**
`getPillarGates()` chỉ được gọi để **hiển thị**: `backend/src/routes/projects.js:367-369`
(endpoint gates), `:560-599` (control-summary), `backend/src/lib/project-report.js:62`,
`backend/src/lib/project-report-html.js:65`. Không route ghi nào kiểm gate trước khi ghi.
`docs/CODEBASE_BUG_AUDIT.md` "Gap còn lại" #2 nói đúng: dashboard có thể hiện `WAITING`
nhưng ghi vẫn qua. Đây là khoảng cách giữa thứ người dùng thấy và thứ hệ thống cho phép.

**Hành vi mong muốn.**
Một helper `assertPillarGate(projectId, gateKey, req)` dùng lại `getPillarGates()` và trả
**409** kèm `{ code: 'GATE_WAITING', gate, waiting_on }` khi gate đang chờ. Áp cho **một**
luồng đầu tiên: tạo PO từ MR (gate vật tư) hoặc phát hành PO. Không áp đồng loạt toàn hệ
thống trong PR đầu.

**Phạm vi file dự kiến.**
`backend/src/lib/pillar-gates.js` (helper), `backend/src/routes/procurement.js` (một call
site), `frontend/src/hq/Procurement.jsx` (hiện lý do bị chặn trước khi bấm).

**Hợp đồng API.**
`POST /api/purchase-orders/:id/issue` có thể trả `409 { code: 'GATE_WAITING', gate }`.
Không đổi 200 hiện có. Cần chốt mã HTTP (409 vs 422) trước khi code.

**Migration.**
Không.

**Test hành vi.**
`tests/e2e/pillar-gate-enforce.mjs`:
- cấu hình gate `WAITING` ⇒ phát hành PO trả 409 mã đúng, PO vẫn `DRAFT`.
- gate `PASSED` ⇒ phát hành thành công như cũ.
- admin/CEO có miễn không — theo quyết định, test phải khẳng định đúng chiều đó.
- dự án không có cấu hình gate ⇒ hành vi cũ (không chặn).

**Điều kiện nghiệm thu.**
- Mặc định không cấu hình = không chặn, để không phá dự án đang chạy.
- UI nói **vì sao** bị chặn, không chỉ nút mờ.
- `procurement.mjs`, `pillar-gates.mjs` xanh.

**Rủi ro hồi quy.**
Bật chặn có thể khoá công việc thật đang chạy nếu cấu hình gate sai. Cần cờ tắt nhanh (env như `PILLAR_APPLY_AUTHORITY=off`) và test cho nhánh tắt.

**Cần chủ dự án quyết:** gate **chặn** hay chỉ **cảnh báo**; ai được bỏ qua (admin/CEO?); mã HTTP 409 hay 422.

---

### B11 · Chuyển route ghi cũ sang ma trận quyền — lát đầu QA

- **Module:** Quyền · **Giá trị:** Cao · **Chi phí:** L · **Phụ thuộc:** B1 (cùng chạm `qa.js`) · **Cần quyết:** Không (nhưng cần ký phạm vi)

**Vấn đề đo được.**
`scripts/list-unmatrixed-writes.mjs` báo **137** route ghi chỉ có `requireRole`, không đi
qua `permissionMiddleware` (`docs/REDESIGN_CORE.md` §11 Pha 10). `requireRole()` không
tính `own`/`assigned`/`project_members` (`AGENTS.md`). Ví dụ cụ thể trong phạm vi QA:
`PATCH /api/qa-inspections/:id` (`backend/src/routes/qa.js:71`) chỉ kiểm `checkProjectAccess`
thủ công, không có ma trận module/action.

**Hành vi mong muốn (bước đầu).**
Chuyển **một nhóm nhỏ** route ghi cũ sang `permissionMiddleware` với đúng `module`/`action`,
giữ nguyên hành vi cho các vai trò hiện được phép. PR đầu chỉ nhóm QA/QC cũ trong
`routes/qa.js` (tạo/sửa nghiệm thu) và đo lại con số 137 giảm đúng bằng số route đã chuyển.

**Phạm vi file dự kiến.**
`backend/src/routes/qa.js`, `backend/src/lib/permission-middleware.js` (map pattern),
`backend/src/lib/permissions.js` (nếu thiếu ô ma trận), test vai trò tương ứng.

**Hợp đồng API.**
Không đổi đường dẫn. Có thể đổi mã từ 403 chung sang 403 có `code` cụ thể; ghi rõ trong PR.

**Migration.**
Không (ma trận là code, không phải bảng).

**Test hành vi.**
`tests/e2e/qa-permission-matrix.mjs` (mở rộng `p2-authz-matrix.mjs` nếu phù hợp):
- 8 vai trò thử `PATCH /qa-inspections/:id`: đúng tập được phép theo `docs/PERMISSION_MATRIX_GAP_VI.md`
  (tài liệu do subagent khác tạo — PR phải đối chiếu, không tự đặt).
- thành viên dự án `assigned` được phép theo phạm vi; người ngoài dự án 404.
- `list-unmatrixed-writes` giảm đúng số đã chuyển, không tăng ở chỗ khác.

**Điều kiện nghiệm thu.**
- Đếm trước/sau bằng chính script, chép vào PR.
- Không vai trò nào mất quyền đang dùng mà không có quyết định (nếu mất, phải là chủ ý và có test).
- Không tuyên bố "đã đạt 0" khi chưa.

**Rủi ro hồi quy.**
Đây là loại thay đổi dễ khoá người dùng thật; mỗi PR chỉ một nhóm, có test 8 vai trò và đường lùi về `requireRole` trong một commit nhỏ.

---

### B12 · Test race đồng bộ `POST /sync/resolve`

- **Module:** Kiểm thử · **Giá trị:** Trung bình · **Chi phí:** S · **Phụ thuộc:** — · **Cần quyết:** Không

**Vấn đề đo được.**
`docs/CODEBASE_BUG_AUDIT.md` "Gap còn lại" #6: đã claim atomic `PENDING`, cả hai nhánh trong
transaction có audit, fail-closed khi thiếu project — nhưng **chưa có test hai request đồng thời**
để chốt kết quả 200/409. `p4-sync-apply.mjs` chạy tuần tự.

**Hành vi mong muốn.**
Hai `POST /sync/resolve` đồng thời trên cùng một bản ghi: đúng một request thắng (200), request
kia nhận 409 (hoặc 200 idempotent nếu đó là thiết kế đã chốt) và **không** có hai lần ghi nghiệp vụ.
Đây là test khoá hành vi, không phải sửa code trừ khi test lộ lỗi.

**Phạm vi file dự kiến.**
`tests/e2e/sync-resolve-race.mjs` (mới), có thể `tests/e2e/p4-sync-apply.mjs` (tái dùng helper).

**Hợp đồng API.**
Không đổi. Kết quả mong đợi phải ghi trong test trước khi chạy.

**Migration.**
Không.

**Test hành vi.**
`tests/e2e/sync-resolve-race.mjs`:
- dựng một xung đột, bắn 2 request `Promise.all` cùng payload.
- đúng một mã thắng; đếm bản ghi nghiệp vụ chỉ tăng 1; `audit_log` có đúng 1 dòng `RESOLVE`
  (hoặc 2 nếu idempotent, nhưng phải là quyết định viết trước).
- chạy lại 5 vòng để không phải test may mắn.
- dọn dữ liệu ở `exit`.

**Điều kiện nghiệm thu.**
- Test đỏ được: thử bỏ khoá/claim thì nó đỏ.
- Không `sleep`; dùng barrier/`Promise.all`.
- Chạy trên scratch DB.

**Rủi ro hồi quy.**
Test race hay flaky; phải chạy lặp và không bám thời gian.

---

### B13 · Test rollback ingest khi lỗi giữa sheet

- **Module:** Kiểm thử · **Giá trị:** Trung bình · **Chi phí:** S · **Phụ thuộc:** — · **Cần quyết:** Không

**Vấn đề đo được.**
`docs/CODEBASE_BUG_AUDIT.md` "Gap còn lại" #5: đã bọc transaction cho ba ingestor xoá-rồi-chèn
và khoá commit theo upload, nhưng **chưa có test rollback** khi lỗi dữ liệu xảy ra giữa chừng
trong cùng một sheet.

**Hành vi mong muốn.**
Một workbook hợp lệ đến dòng thứ N rồi có dòng hỏng ⇒ **không dòng nào** của lần ingest đó còn
trong DB, upload vẫn ở trạng thái trước đó, và lỗi trả về nêu dòng hỏng. Không có trạng thái nửa vời.

**Phạm vi file dự kiến.**
`tests/e2e/ingest-rollback.mjs` (mới), fixture trong `tests/tools/fixture-data.mjs` hoặc file tạm.

**Hợp đồng API.**
Không đổi. `POST /api/upload/:id/commit` (hoặc đường ingest tương ứng) phải trả 4xx/5xx qua
`errorBody()` và không để lại dòng.

**Migration.**
Không.

**Test hành vi.**
- đếm bảng đích trước; commit workbook có dòng hỏng; đếm lại **bằng** trước.
- `audit_log` không có dòng `COMMIT` thành công cho upload đó.
- lần commit lại với file đã sửa thành công và đếm đúng.
- dọn ở `exit`.

**Điều kiện nghiệm thu.**
- Test đỏ nếu bọc transaction bị gỡ.
- Không chỉ kiểm "response lỗi"; phải kiểm **trạng thái DB**.

**Rủi ro hồi quy.**
Cần quyền owner để dựng/đọc bảng trong transaction; dùng `getOwnerDb()` cho thiết lập như các bài khác, `getDb()` cho đường app.

---

### B14 · Dọn allowlist `.then()` thiếu `.catch`

- **Module:** Duy trì · **Giá trị:** Thấp · **Chi phí:** S · **Phụ thuộc:** — · **Cần quyết:** Không

**Vấn đề đo được.**
`scripts/find-missing-catch.mjs` là bộ đo, `scripts/find-missing-catch.allow.mjs` giữ chỗ bỏ
trống có lý do, và gate chạy nó (`scripts/release-gate.mjs:235`). Hiện allowlist còn ít nhất
một mục (`Manpower.jsx` `Promise.all` mà cả 3 nhánh đã có `.catch` riêng, theo
`docs/CODEBASE_BUG_AUDIT.md` §9.1). Mục đã hết lý do là nợ kỹ thuật nhỏ nhưng làm bộ đo bớt nhạy.

**Hành vi mong muốn.**
Mỗi mục allowlist được kiểm lại: nếu lý do còn đúng thì giữ nguyên, nếu đã sửa thì gỡ mục và
thêm `.catch` thật. PR này **không** đổi hành vi người dùng, chỉ làm bộ đo sạch hơn.

**Phạm vi file dự kiến.**
`scripts/find-missing-catch.allow.mjs`, file được gỡ mục (ví dụ `frontend/src/hq/Manpower.jsx`).

**Hợp đồng API.**
Không.

**Migration.**
Không.

**Test hành vi.**
Chạy `node scripts/find-missing-catch.mjs` trước/sau; chép số vào PR. Không cần test mới.

**Điều kiện nghiệm thu.**
- Số báo cáo giảm hoặc allowlist có lý do cập nhật.
- Không thêm `.catch` rỗng `catch {}`; phải hiện toast hoặc set error state.

**Rủi ro hồi quy.**
Thấp. Không được đổi logic tải dữ liệu.

---

### B15 · Nạp file shop drawing ghi bảng legacy, màn v2 không thấy

- **Module:** Nhập liệu · **Giá trị:** Cao · **Chi phí:** M · **Phụ thuộc:** — · **Cần quyết:** **Có**

**Vấn đề đo được (2026-12-07).**
`tests/e2e/synthetic-walkthrough.mjs` nạp một file shop drawing qua UI, commit trả `SUCCESS`,
dòng vào đúng `shop_drawings` với `upload_id`; nhưng màn đích `/hq/shop` đã nghỉ hưu và
chuyển sang `/hq/submittals` (v2, đọc bảng `submittals`) nên **không có dòng nào hiện ra**.
Bài test in `UNCOVERED — /hq/shop SYN-SHD-001: import ghi vào bảng legacy shop_drawings;
/hq/submittals (v2) cần scripts/migrate-legacy-v2.mjs`.
Nguyên nhân: `backend/src/services/ingest/shop_drawing.js:224` (và `project_level.js:93`)
`db.upsert('shop_drawings', …)` — không ghi kép sang `submittals`. Cầu nối duy nhất hiện có là
`scripts/migrate-legacy-v2.mjs` (mặc định dry-run, `--apply` cần `--backup`).
Dữ liệu **không** mất: `GET /api/projects/:id/control-summary` vẫn trả `shop` từ bảng legacy,
nên dashboard còn thấy; chỉ màn v2 và mọi luồng duyệt v2 thì không.

**Hành vi mong muốn.**
Người dùng nạp file xong thấy hồ sơ ở màn họ được dẫn tới. Ba hướng, cần chủ dự án chọn:
(a) ghi kép: commit tạo luôn dòng `submittals` v2 song song bảng legacy;
(b) commit **chặn** khi còn bảng legacy, buộc chạy `migrate-legacy-v2 --apply` trước;
(c) giữ nguyên, nhưng UI phải nói rõ "đã nạp vào bảng legacy, cần chạy chuyển đổi".

**Phạm vi file dự kiến.**
`backend/src/services/ingest/shop_drawing.js`, `backend/src/services/ingest/project_level.js`,
có thể `backend/src/routes/upload.js` (thông điệp kết quả), `frontend/src/hq/Submittals.jsx`
(chỉ khi chọn (c)). Không đổi `scripts/migrate-legacy-v2.mjs` trong PR này.

**Hợp đồng API.**
Không thêm route. `POST /api/upload/:id/commit` phải trả thêm trường cho biết đã ghi vào bảng
nào (`written: { legacy: n, v2: m }`) để UI không phải đoán.

**Migration.**
Không bắt buộc nếu chọn (a)/(c). Nếu chọn (b) cần đường chạy migrate có kiểm đếm như hiện có.

**Test hành vi.**
Mở rộng `tests/e2e/synthetic-walkthrough.mjs`: sau commit, khẳng định dòng **hiện trên màn
đích** (không còn nhánh `UNCOVERED`). Bài phải đỏ nếu bỏ phần ghi kép.

**Điều kiện nghiệm thu.**
- Nạp file shop drawing qua UI → mở `/hq/submittals` thấy đúng mã, đúng dự án, đúng `upload_id`.
- Không tạo hai bản ghi trùng khi chạy lại commit (idempotent).
- `UNCOVERED` trong walkthrough bị xoá, không bị đổi thành `SKIP` không lý do.

**Rủi ro hồi quy.**
Trung bình: ghi kép có thể nhân đôi số đếm ở dashboard (đang đọc legacy) hoặc làm
`migrate-legacy-v2` chuyển trùng. Phải chốt khoá tự nhiên và cập nhật phép đếm trước khi ghi.

---

### B16 · Dọn bài e2e còn bám Pha 9 (endpoint legacy, file UI đã xoá, dữ liệu PILOT)

- **Module:** Kiểm thử · **Giá trị:** Cao (khôi phục tín hiệu của bộ kiểm) · **Chi phí:** M · **Phụ thuộc:** — · **Cần quyết:** Không (kỹ thuật), nhưng phải giữ bằng chứng trước khi xoá bài

**Vấn đề đo được (2026-12-07, HEAD sau B1/B2).**
`node scripts/with-test-db.mjs --task T99 --ui -- node scripts/run-all-e2e.mjs` trả
**273 PASS · 51 FAIL · 0 BLOCKED · 6 bỏ qua/helper** — 51 dòng `✗` = 51 file đỏ, 112 khẳng định FAIL; chia ba nhóm nguyên nhân
(đo bằng thông điệp lỗi, không phải suy đoán):

| Nhóm | Ví dụ | Nguyên nhân đo được |
|---|---|---|
| Gọi endpoint đã nghỉ hưu | `p0-07-shop-contract`, `p3-transitions`, `p1-06-filters`, `approval-chains`, `remediation-route-actions` | HTTP **410 `GONE`** kèm `replacement` trỏ API v2 (`Pha 9`) |
| Đọc file UI đã xoá | `p1-04-project-param`, `p1-10-export-sync-scope`, `remediation-T09/T32/T33/T35` | `ENOENT frontend/src/hq/ShopList.jsx` (hoặc `Materials.jsx`, `DailyProgress.jsx`) |
| Đòi dữ liệu demo không còn trong repo | `db-role`, `schedule-links`, `bim-intake`, `deadline-replan`, `upload-tenant-scope`, `digest-cron-rls` | `PILOT-001`/tenant thứ hai/`BTE-*` không có trên scratch DB sạch |

`remediation-final-gate` đỏ vì tổng hợp các bài trên. Hai bài đỏ do B1 (`qa-inspections`,
`quality-ui`) đã sửa trong `51aa181`; không còn bài đỏ nào do B1/B2.

**Hành vi mong muốn.**
Bộ e2e đầy đủ là **tín hiệu**, không phải bãi rác: mỗi bài hoặc kiểm hành vi hiện hành, hoặc
nghỉ hưu có lý do ghi trong bài. Không thêm bài vào `NEEDS_EXTERNAL` để né.

**Phạm vi file dự kiến.**
Theo từng nhóm, mỗi PR nhỏ:
1. **Nhóm endpoint legacy:** chuyển bài sang API v2 tương ứng (`/submittals`,
   `/material-requests`, `/construction/progress-entries`), hoặc xoá nếu hành vi đã được bài
   v2 phủ và ghi lý do vào commit + `docs/CODEBASE_BUG_AUDIT.md`.
2. **Nhóm file UI đã xoá:** kiểm màn đích v2 thay vì đọc source file cũ.
3. **Nhóm dữ liệu demo:** dùng `tests/tools/fixture-data.mjs` dựng tenant/dự án của chính bài
   (đã có `seedTestAccounts`, `seedTestProject`), không giả định `PILOT-001`.

**Test hành vi.**
Chính là các bài được sửa/xoá. Điều kiện: `run-all-e2e.mjs` trên scratch DB sạch chỉ còn
FAIL là lỗi sản phẩm thật, và mỗi bài xoá phải có bài thay thế hoặc lý do trong commit.

**Điều kiện nghiệm thu.**
- `run-all-e2e.mjs` không còn FAIL thuộc ba nhóm trên; số PASS/FAIL ghi kèm ngày đo.
- Không bài nào bị đổi thành `SKIP` không lý do; `NEEDS_EXTERNAL` vẫn rỗng.
- `npm test` 14/14 và `test:security` vẫn xanh sau mỗi PR.

**Rủi ro hồi quy.**
Trung bình: xoá bài có thể bỏ mất phủ của một hành vi còn sống. Trước khi xoá phải chỉ ra bài
v2 nào đã phủ hành vi đó; nếu chưa có thì **viết bài v2 trước**, xoá sau.

---

## Không nên làm ngay

Các mục sau là thật và nên có, nhưng **không** phải PR nhỏ. Mỗi mục ghi lý do và điều kiện
cần trước khi bắt đầu. Không mục nào ở đây được coi là "đã cam kết".

### N1 · Offline queue đầy đủ cho công trường

**Vì sao hoãn.** `frontend/src/field/outbox.js` đã có hàng đợi cục bộ và đã từng có lỗi P0
(`enqueue` gọi `flush()` không token ⇒ 401 ⇒ đánh dấu `dead` vĩnh viễn, `CODEBASE_BUG_AUDIT.md`
đợt năm #4; đã sửa). Nhưng `REDESIGN_CORE.md` §3.3 liệt kê `offline_queue` như một bảng đích
và §7 yêu cầu "draft tự lưu 2 giây, mất mạng không mất dữ liệu" — hiện chưa có bảng này.
Làm đầy đủ cần: đồng bộ idempotent phía server, xử lý xung đột, giao diện hàng đợi, test
mất mạng giả lập, và chính sách xoá dữ liệu cục bộ khi đăng xuất. Đó là nhiều PR và chạm
đúng lớp bảo mật dữ liệu tại hiện trường.

**Điều kiện cần trước:** B5 xong (một luồng nhập), B12 xong (đã hiểu hành vi đồng bộ khi
hai request đồng thời), và có quyết định về thời hạn giữ hàng đợi + xung đột.

### N2 · S-curve theo baseline thay vì theo hôm nay

**Vì sao hoãn.** `backend/src/lib/s-curves.js:83-90` lấy `MAX(a.planned_end)` từ `activities`
để vẽ đường kế hoạch, không đọc `schedule_baselines`/`schedule_baseline_items`. `baseline`
thật đã có (`backend/drizzle/9999ai_official_baselines.sql`), nhưng nối vào S-curve đòi
chốt: baseline nào (đang hiệu lực hay đã duyệt gần nhất), xử lý hạng mục không có baseline,
và `lib/cpm.js:mapToCalendar` đang dàn theo **hôm nay** (bài học trong `AGENTS.md`) nên
đường kế hoạch sẽ đổi hình khi mở lại. Làm nửa vời sẽ ra đường kế hoạch tự mâu thuẫn.

**Điều kiện cần trước:** một quyết định của chủ dự án về baseline nguồn; test đối chiếu
`planned_progress(as_of)` từ `REDESIGN_CORE.md` §4.1; và tách việc sửa `mapToCalendar`
thành PR riêng có test.

### N3 · Token trong cookie `httpOnly` thay `localStorage`

**Vì sao hoãn.** `CODEBASE_BUG_AUDIT.md` "Gap còn lại" #8 ghi đây là hardening, chưa làm vì
đổi cơ chế đăng nhập. Nó chạm mọi client (HQ, field, SSE) và cần chính sách CSRF mới. Một PR
nhỏ không làm được an toàn; làm dở sẽ tệ hơn hiện tại.

**Điều kiện cần trước:** quyết định SameSite/CSRF, và B12 loại test bảo mật phiên đã có.

### N4 · SSE qua `fetch` + `ReadableStream` để bỏ hẳn query string

**Vì sao hoãn.** Vé một lần đã thay token trong query string (`realtime.mjs` 15/15), rủi ro
chính đã giảm. Việc còn lại là đổi cơ chế client, ảnh hưởng `BellDropdown` và mọi nơi tiêu
thụ stream. Giá trị thấp hơn rủi ro ở thời điểm này.

**Điều kiện cần trước:** có yêu cầu bảo mật cụ thể (audit bắt buộc) và một PR thử trên một màn.

### N5 · Dịch nội dung trang (~1.000 chuỗi)

**Vì sao hoãn.** `CODEBASE_BUG_AUDIT.md` §9.5 và "Chưa sửa" #2: `VI | EN` chỉ dịch khung,
menu, tên cột. Dịch nội dung là **tính năng**, không phải sửa lỗi; quyết định đã có là
dữ liệu nghiệp vụ không đổi theo ngôn ngữ. Cần từ điển do người viết, không máy dịch
(`i18n-add.mjs` ghi rõ điều này).

**Điều kiện cần trước:** phạm vi màn đã chốt với khách, và một màn mẫu đã dịch xong để đo chất lượng.

### N6 · Chuyển toàn bộ 137 route ghi sang ma trận trong một đợt

**Vì sao hoãn.** B11 là lát cắt đầu. Làm cả 137 route cùng lúc không có test vai trò cho từng nhóm thì không thể chứng minh không khoá ai. Phải theo nhóm module, mỗi nhóm một PR.

**Điều kiện cần trước:** B11 xanh, và `docs/PERMISSION_MATRIX_GAP_VI.md` có bảng đích được chủ dự án ký.

### N7 · Đính kèm cho mọi entity (submittal, PO, thanh toán…)

**Vì sao hoãn.** B3 làm đúng một mô hình đính kèm cho QA. Nhân rộng ra mọi entity trước khi mô hình đó được chứng minh sẽ tạo nợ gấp nhiều lần. B3 xong thì mỗi entity là một PR nhỏ theo cùng khuôn.

**Điều kiện cần trước:** B3 xong và quyết định về dung lượng/loại file.

---

## Ghi chú về độ tin cậy

- Số migration (72 mục rank, 85 file SQL) và mục cuối `9999bs` đo tại HEAD `51aa181` (2026-12-07).
- Con số 137 route chưa ma trận lấy từ `docs/REDESIGN_CORE.md` §11 và script
  `scripts/list-unmatrixed-writes.mjs`; PR nào chạm quyền phải chạy lại và chép số mới,
  không chép số cũ.
- Trạng thái quyết định nghiệp vụ: `docs/DATA_DECISIONS_REQUIRED.md` (bảng chữ ký còn trống)
  và `docs/ACCEPTANCE_STATUS_VI.md`. Tài liệu này **không** tự quyết thay.
- Mọi mục "Cần chủ dự án quyết" phải được trả lời bằng văn bản trước khi PR mở, không
  phải bằng cách chọn một mặc định trong code.
