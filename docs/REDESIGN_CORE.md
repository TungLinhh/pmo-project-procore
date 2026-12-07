# Thiết kế lại lõi PMO — bản chốt 2026-12

Tài liệu này là **nguồn chuẩn cho đợt refactor**. Mọi thay đổi schema, API, UI trong
đợt này phải đối chiếu với đây. Quyết định đã chốt với chủ dự án:

| Chủ đề | Chốt |
|---|---|
| Dữ liệu mẫu | **Không có trong sản phẩm.** Nhân viên/công nhân tự nhập. Fixture chỉ tồn tại trong test. |
| Kiến trúc | Refactor tại chỗ trên Express/React/Postgres, không viết lại greenfield. |
| Khách hàng | **Một nhà thầu, nhiều dự án**, chạy on-prem. |
| Ưu tiên | Tài liệu & submittal · Thi công hiện trường · QA/QC & AT/VS · Mua hàng & kho · Kế hoạch & điều khiển. |
| Lỗi phải sửa | Mô hình dẹt · tính tiến độ/KPI · phân quyền/phê duyệt · nhập liệu/UX · chất lượng dữ liệu. |

---

## 1. Chẩn đoán hiện trạng

Đo trên nhánh `phase3` (2026-12-01):

- **44.493 dòng** backend + frontend; **93 bảng**; **75 migration**; **52 nhóm route**;
  **143 bài e2e**.
- Mô hình lõi vẫn là **bảng dẹt sinh từ Excel**:
  - `shop_drawings` có `bql_l1..bql_l5` + `bql_l*_date` + `bql_l*_comment`, `rs1/rs2`.
  - `materials` có `request_date_1..4` + `delivery_date_1..4`.
  - `construction_schedule_items` giữ nguyên hình dạng file tiến độ.
  - Hệ quả: một bản vẽ chỉ chứa được 5 cấp duyệt, một vật tư chỉ chứa được 4 đợt giao;
    thêm cấp/đợt thứ 6 phải sửa schema. Không có bảng `revision`, `review`, `transmittal`.
- **Phê duyệt một cấp**: `lib/transitions.js` chỉ có `DRAFT → SUBMITTED → APPROVED/REJECTED`.
  `approval_chains` tồn tại nhưng không có bảng instance/step; trạng thái duyệt nằm rải
  trong cột của từng entity.
- **Tiến độ phụ thuộc trọng số nhập tay**: `metrics/calculate.js` yêu cầu
  `activity_metric_inputs.weight` đã ký mới tính `earned_progress_pct`; không có thì trả
  `unavailable`. Cách này trung thực nhưng **không dùng được** khi công trường chỉ nhập
  khối lượng. Thiếu đường tính mặc định theo BOQ/giá trị.
- **Health dùng proxy**: `materials` bị coi là chậm nếu tạo >30 ngày và chưa DELIVERED;
  không dùng ngày cần vật tư thực tế hay lead time.
- **Dữ liệu mẫu cài sâu**: `init.js` tạo tenant `hbg`, 7 persona, dự án BTE, 19 zone,
  NCC/tổ/công nhân, route AI; seed BTE 776KB; **290** chỗ hardcode `admin@hbg.com`,
  **183** chỗ hardcode persona; 13 bài test dùng `demo:true`.
- **Nhập liệu là công dân hạng hai**: luồng chính là upload Excel; form nhập tay nằm rải
  rác, thiếu validate chéo, thiếu draft/offline cho công trường.

---

## 2. Nguyên tắc thiết kế

1. **Một nguồn sự thật tại nguồn.** Công trường nhập khối lượng/nhật ký; phòng ban nhập
   trạng thái chuyên môn; dashboard chỉ tổng hợp, không có ô "nhập số tổng".
2. **Entity thật, không cột dẹt.** Mọi thứ có bản ghi con (revision, review, lô giao,
   dòng PO) là bảng riêng. Thêm cấp duyệt/đợt giao không cần migration.
3. **Lịch sử là append-only.** Sửa sai bằng bản ghi mới hoặc trạng thái `VOID`, không
   `UPDATE` đè lên bản ghi đã duyệt. Mọi bảng nghiệp vụ có `created_by`, `created_at`,
   `status`.
4. **Gate cấu hình được.** Quan hệ trụ cột nằm trong `pillar_gate_configs`, không
   hard-code trong route.
5. **Không đoán số.** Thiếu nguồn thì trả `unavailable` kèm lý do; không nội suy, không
   chia đều, không lấy 0.
6. **Mọi ghi qua ma trận quyền + audit.** Không có route ghi nào chỉ dựa vào
   `requireRole()`.
7. **Human-in-the-loop.** Kịch bản what-if không tự ghi đè baseline; phải có người duyệt.

---

## 3. Mô hình miền đích

### 3.1 Nền tảng

`tenants` · `users` · `project_members` · `departments` · `role_assignments` ·
`permission_grants` (override theo dự án) · `audit_log` · `notifications`.

Bỏ khái niệm persona demo. Bootstrap chỉ tạo **một** tenant + **một** admin từ biến môi
trường; mọi tài khoản khác do admin tạo.

### 3.2 Dự án & kế hoạch

| Bảng | Vai trò |
|---|---|
| `projects` | Dự án: mã, tên, CĐT, giá trị hợp đồng, ngày, trạng thái |
| `packages` | Gói thầu / hệ thống MEPF (điện, nước, PCCC, HVAC, BMS) |
| `zones` | Khu vực / tòa / tầng |
| `wbs_nodes` | Cây WBS (parent_id, level, code, name) |
| `boq_items` | Hạng mục BOQ: mã, mô tả, đơn vị, khối lượng, đơn giá, khối lượng hợp đồng |
| `activities` | Hoạt động lịch: BOQ item, zone, duration, dates, % hoàn thành |
| `activity_dependencies` | FS/SS/FF/SF + lag |
| `baselines` / `baseline_items` | Phiên bản baseline đã duyệt |
| `calendars` / `holidays` | Lịch làm việc, ngày nghỉ |

`construction_schedule_items` cũ được **thay** bằng `activities`; giữ bảng cũ chỉ trong
lúc migrate dữ liệu, sau đó xoá.

### 3.3 Thi công hiện trường

`daily_reports` (ngày, thời tiết, nhân lực, thiết bị, ghi chú, ảnh) ·
`progress_entries` (activity/BOQ, khối lượng hoàn thành, ngày, người nhập, trạng thái
`DRAFT|SUBMITTED|VERIFIED|REJECTED`) · `manpower_entries` (tổ, chuyên môn, số người, giờ) ·
`equipment_entries` (máy, ca, giờ) · `daily_photos` · `offline_queue`.

**Quy tắc vàng:** tiến độ = khối lượng đã **VERIFIED**, không phải % tự khai.

### 3.4 Tài liệu & submittal

`submittals` (project, package, zone, type `SHOP_DRAWING|MATERIAL|METHOD_STATEMENT|RFI`,
code, title, status) · `submittal_revisions` (revision no, files, submitted_at,
submitted_by) · `submittal_reviews` (revision, level, reviewer, result
`APPROVED|APPROVED_WITH_COMMENTS|REJECTED`, comment, reviewed_at) ·
`transmittals` (gửi/nhận, người nhận, ngày, file) · `submittal_links` (liên kết BOQ
item/activity).

Vòng đời: `DRAFT → INTERNAL_REVIEW → SUBMITTED → REVIEWING → APPROVED |
APPROVED_WITH_COMMENTS | REJECTED → RESUBMITTED (revision mới) → IFC → AS_BUILT`.
Mỗi cấp duyệt là một dòng `submittal_reviews`; không giới hạn 5 cấp.

### 3.5 Mua hàng & kho

`material_requests` (MR: BOQ item, qty, need_date, zone) →
`purchase_requests` → `purchase_orders` + `po_lines` → `goods_receipts` + `grn_lines` →
`inventory_transactions` (NHAP/XUAT/CHUYEN/DIEU_CHINH) → `stock_balances` (view).

Lead time tính từ `po_lines.ordered_at` → `grn_lines.received_at` theo từng vật tư, không
dùng proxy 30 ngày.

### 3.6 QA/QC & AT/VS

`qa_inspections` (giữ từ trước: mã, hạng mục, khu vực, người kiểm tra, ngày, trạng thái
OPEN/PASSED/FAILED) · `qa_inspection_items` (từng yêu cầu + kết quả PENDING/PASS/FAIL/NA)
· `ncrs` (nguồn từ nghiệm thu, mức độ, hạn, nguyên nhân gốc, trạng thái OPEN → ACTION →
VERIFY → CLOSED) · `ncr_actions` (hành động, người phụ trách, hạn, DONE) · `hse_incidents`
(loại, mức độ, thời điểm, vị trí, số ngày nghỉ, điều tra) · `hse_actions`.

Chưa có `inspection_templates` — checklist nhập trực tiếp theo từng nghiệm thu; mẫu
dùng lại sẽ là bước sau khi có dữ liệu thật để tránh dựng template rỗng.

### 3.7 Thương mại (giữ, chưa ưu tiên đợt này)

`contracts` · `payment_applications` · `payment_lines` · `invoices` · `payments` ·
`variations` · `retention`. Không đổi trong đợt 1–5; chỉ đảm bảo không trộn tiền với
tiến độ vật lý.

### 3.8 Bản đồ bảng cũ → mới

| Cũ | Mới | Hành động |
|---|---|---|
| `construction_schedule_items` | `activities` | thay |
| `work_items` | `boq_items` | thay |
| `wbs` | `wbs_nodes` | thay |
| `shop_drawings` + `bql_l1..5` | `submittals` + `revisions` + `reviews` | thay |
| `materials` + `request_date_1..4` | `material_requests` + `purchase_orders` + `grn` | thay |
| `material_submittals` | `submittals` type MATERIAL | gộp |
| `daily_*` | `daily_reports` + `progress_entries` + `manpower_entries` | thay |
| `qa_inspections` | `inspections` + `inspection_results` | mở rộng |
| `issues` | `ncrs` + `incidents` (giữ `issues` cho trao đổi chung) | tách |
| `schedule_baselines` | `baselines` | giữ, đổi tên cột |
| `approval_chains` | `approval_chains` + `approval_steps` + `approval_instances` | mở rộng |
| `demo_date_rebase`, `demo_*` | — | xoá |

---

## 4. Công thức lõi

### 4.1 Tiến độ

Với tập hạng mục $I$ trong phạm vi:

```
weight_i   = contract_qty_i × unit_rate_i        (giá trị BOQ)
earned_i   = verified_qty_i / contract_qty_i      (0..1)
progress   = Σ(weight_i × earned_i) / Σ(weight_i) × 100
```

Nếu hạng mục chưa có đơn giá: dùng `planned_duration_i` làm trọng số **và ghi rõ**
`weight_basis='DURATION'`; không trộn hai loại trọng số trong cùng một rollup.

`planned_progress(as_of)` lấy từ baseline đã duyệt + lịch làm việc:
`Σ(weight_i × planned_fraction_i(as_of)) / Σ(weight_i)`.

`SPI = earned / planned`; `delay_days = max(0, as_of - max(plan_end của hạng mục chưa xong))`.

### 4.2 Health

Mỗi chỉ số có `direction` + `yellow_at` + `red_at`, cấu hình theo tenant/dự án:
`overdue_items`, `approval_pct`, `payment_overdue`, `material_delayed`,
`ncr_open`, `schedule_spi`. Không dùng proxy; mỗi chỉ số có câu SQL định nghĩa trong
`lib/health.js` và test riêng.

### 4.3 Chất lượng dữ liệu

Trước khi tính KPI, chạy bộ kiểm:
- Hạng mục thiếu BOQ/đơn vị/khối lượng/đơn giá → `missing[]`.
- Bản ghi tiến độ không có người nhập/ngày/ảnh chứng từ → `unverified`.
- Submittal đã duyệt nhưng thiếu review level cuối → `inconsistent`.
- PO không có GRN quá X ngày → `overdue_delivery`.
Kết quả trả về `data_quality` trong mọi dashboard; không chặn tính toán.

---

## 5. Quy trình chuẩn

### 5.1 Submittal

1. Kỹ thuật tạo `submittal` + revision 1 + file.
2. Nội bộ kiểm tra (`INTERNAL_REVIEW`), có thể trả lại.
3. Trình TVGS/CĐT (`SUBMITTED`); mỗi cấp là một `submittal_review`.
4. Kết quả: duyệt / duyệt có ghi chú / từ chối. Từ chối → revision mới, không sửa revision cũ.
5. Duyệt → `IFC` (issued for construction) → mở gate procurement/construction.
6. As-built ghi đè bằng revision `AS_BUILT`.

### 5.2 Mua hàng

`MR` (từ BOQ + need_date) → duyệt → `PO` → giao nhận `GRN` → nhập kho → cấp phát cho
tổ thi công. Mọi bước có người/ngày/trạng thái; tồn kho là view từ giao dịch.

### 5.3 Thi công

Tổ trưởng nhập `daily_report` + `progress_entries` (khối lượng) → chỉ huy trưởng
`VERIFIED` → kỹ thuật QA kiểm tra → tiến độ cập nhật. Offline: queue, sync idempotent.

### 5.4 QA/QC

Yêu cầu nghiệm thu → checklist → PASS/FAIL → FAIL sinh NCR → hành động khắc phục →
nghiệm thu lại → đóng. Mọi bước có ảnh/biên bản.

### 5.5 Kế hoạch

Baseline gốc → thay đổi có duyệt → baseline mới (giữ lịch sử) → what-if chỉ tạo kịch
bản, không ghi đè.

---

## 6. Quyền & phê duyệt

- Ma trận `role × module × action × scope` phủ **tất cả** module ghi; middleware
  `requirePermission(module, action)` resolve dự án từ route.
- Phạm vi: `all` (tenant) · `own` (PM phụ trách) · `assigned` (thành viên dự án) · `none`.
- Phê duyệt: `approval_chains` định nghĩa bước; `approval_instances` giữ trạng thái từng
  bước; entity chỉ chuyển trạng thái khi instance hoàn tất.
- Mọi chuyển trạng thái qua `transitions.js` + `withAudit` trong cùng transaction.

---

## 7. UX nhập liệu

- **Field-first**: mỗi tác vụ một màn, 3 lần chạm, nút lớn, hoạt động 390px.
- **Draft tự lưu** mỗi 2 giây; mất mạng không mất dữ liệu.
- **Empty state dẫn việc**: "Chưa có dự án → Tạo dự án", "Chưa có WBS → Nhập WBS".
- **Một hộp thư "Cần xử lý"** gom phê duyệt, NCR quá hạn, vật tư trễ, thanh toán đến hạn.
- **Không bắt nhập lại**: chọn BOQ item thay vì gõ mã; chọn zone từ danh sách.

---

## 8. Lộ trình & tiêu chí nghiệm thu

| Pha | Nội dung | Nghiệm thu |
|---|---|---|
| **0. Sạch dữ liệu mẫu** | Bỏ seed/demo khỏi sản phẩm; bootstrap 1 tenant + 1 admin; fixture test | `npm run setup` trên DB trống ra app rỗng; không còn `demo-project.sql`; test dùng fixture tự dựng |
| **1. Submittal** | `submittals/revisions/reviews/transmittals` + API + UI + gate | Tạo → trình 2 cấp → từ chối → revision 2 → duyệt → IFC; audit đủ; test e2e |
| **2. Thi công** | `boq_items/activities/progress_entries/daily_reports` | Nhập khối lượng → verify → tiến độ weighted; S-curve khớp baseline; offline sync |
| **3. Mua hàng & kho** | MR/PO/GRN/inventory | MR → PO → GRN → tồn kho; lead time thật; cảnh báo trễ |
| **4. QA/QC & AT/VS** | inspections/NCR/incident | **XONG (lát cắt dọc):** checklist → FAIL → NCR → hành động → đóng; ảnh/biên bản ngoài phạm vi |
| **5. Kế hoạch & KPI** | baseline/CPM/what-if | 6 kịch bản CTL; SPI/health không proxy |
| **6. Quyền & audit** | ma trận phủ 100% route ghi | `list-unmatrixed-writes` = 0; test theo 8 vai trò |
| **7. UX & tài liệu** | gom màn, empty state, hướng dẫn | UAT nội bộ; nhãn Việt/Anh đủ |

Mỗi pha là một lát cắt dọc: schema + API + UI + test + docs, chạy được độc lập.

---

## 9. Việc xoá ngay trong pha 0

- `backend/src/db/seed/demo/demo-project.sql` (776KB)
- `backend/src/db/master-data-seed.js`
- `scripts/load-demo-seed.mjs`, `export-demo-seed.mjs`, `rebase-demo-dates.mjs`,
  `guided-demo.mjs`, `demo-scenario.mjs`, `setup-demo.mjs`
- `tests/e2e/demo-seed.mjs`, `demo-guided.mjs`, `demo-dates-relative.mjs`
- Seed demo trong `backend/src/db/init.js`
- `DEMO_ACCOUNTS` trong `frontend/src/components/Login.jsx`
- Tài liệu demo: đánh dấu historical, không dùng làm hướng dẫn cài đặt (đã thêm banner
  "tài liệu lịch sử" đầu mỗi file `docs/DEMO_*`).

Giữ lại: migration, seed danh mục kỹ thuật tối thiểu (đơn vị đo, loại submittal) **nếu**
được định nghĩa như enum/hằng số trong code, không phải dữ liệu dự án.

---

## 10. Quyết định mở (ghi để không quên)

1. Có cần portal cho thầu phụ không? (Hiện chốt: một tenant, chưa portal.)
2. Đơn giá BOQ lấy từ hợp đồng hay nhập tay? (Mặc định: hợp đồng, cho phép override.)
3. Một hạng mục có nhiều đơn giá theo giai đoạn? (Mặc định: một đơn giá; variation xử lý sau.)
4. Có cần tính lương/công nhật không? (Ngoài phạm vi SRS; giữ `manpower_entries`.)
5. Múi giờ/ngôn ngữ: `Asia/Ho_Chi_Minh`, VI mặc định, EN cho báo cáo đối tác.

---

## 11. Trạng thái thực hiện (2026-12-03)

### Pha 0 — Sạch dữ liệu mẫu: XONG
- Đã xoá `demo-project.sql` (776KB), `master-data-seed.js`, toàn bộ `scripts/*demo*`,
  `tests/e2e/{demo-seed,demo-guided,demo-dates-relative}.mjs`, seed demo trong
  `init.js`, danh sách tài khoản mẫu ở màn đăng nhập.
- `npm run setup` (`scripts/setup.mjs`) chỉ còn 3 bước: Postgres → role/database →
  migrate + **một** tenant + **một** admin từ env.
- Bằng chứng: `node scripts/verify-clean-install.mjs` trên cluster Postgres riêng →
  `status=PASS`, 77 migration, 1 tenant, 1 admin, `empty_projects=0`, admin đăng nhập được.
- Fixture test sinh bằng code: `tests/tools/fixture-data.mjs` (dự án `TEST-PROJECT`,
  3 zone, 864 hạng mục lịch, 200 bản vẽ, 30 báo cáo ngày, chuỗi hợp đồng–hoá đơn–thanh toán)
  và `tests/tools/guided-scenario.mjs` (kịch bản `TEST-GUIDED`).

### Pha 1 — Submittal: XONG (lát cắt dọc)
- Schema `9999bj_submittals_v2.sql` + `9999bk_submittal_required_levels.sql`:
  `submittals`, `submittal_revisions`, `submittal_reviews`, `submittal_transmittals`;
  RLS bật + force, trigger chặn tenant lệch, unique `(submittal_id, revision_no)` và
  `(revision_id, level)`.
- API: `GET|POST /api/projects/:id/submittals`, `GET|PATCH /api/submittals/:id`,
  `POST /:id/{transition,revisions,reviews,transmittals}`. Trạng thái suy ra từ review
  của bản sửa hiện tại (`lib/submittals.js:statusFromReviews`), không giới hạn 5 cấp.
- Quyền: map trong `lib/permission-middleware.js`; review là `approve`, còn lại `write`.
- UI: `/hq/submittals` (tab cạnh Bản vẽ shop) — tạo, lọc, xem lịch sử bản sửa/lượt
  duyệt/chuyển giao, tạo bản sửa, ghi duyệt, IFC/as-built/void.
- Test: `tests/e2e/submittals.mjs` (23 khẳng định API) và `tests/e2e/submittals-ui.mjs`
  (Playwright: tạo → duyệt → danh sách đổi trạng thái). Cả hai nằm trong `npm test` /
  release gate.
- Pha 9 đã hoàn tất phần chuyển dữ liệu: `shop_drawings`/`material_submittals` →
  `submittals` bằng `scripts/migrate-legacy-v2.mjs`; hai màn cũ đã nghỉ hưu.

### Pha 2 — Thi công: XONG (lát cắt dọc)
- Schema `9999bl_construction_progress.sql` (rank 65): `boq_items`, `activities`,
  `progress_entries`; RLS bật + force, trigger chặn BOQ/hoạt động khác dự án, unique
  `(project_id, code)`, `qty > 0`, trạng thái `DRAFT|SUBMITTED|VERIFIED|REJECTED|VOIDED`.
- `lib/progress.js` thuần: `weight = contract_qty × unit_rate` (VALUE), fallback
  `duration_days` (DURATION), **không trộn**; chỉ `VERIFIED` vào tiến độ; vượt khối lượng
  bị chặn trần 100% và báo `overruns`; thiếu dữ liệu trả `unavailable_reason`, không chia
  đều, không lấy 0.
- API: `GET|POST /api/projects/:id/construction/{boq-items,activities,progress-entries}`,
  `GET .../progress-summary`, `PATCH /api/{boq-items,activities,progress-entries}/:id`,
  `POST /api/progress-entries/:id/{submit,verify,reject,void}`. Chỉ DRAFT/REJECTED được
  sửa; người nộp không tự duyệt (trừ admin/CEO); chuyển trạng thái qua `transitions.js`.
- Quyền: BOQ `work_item`, hoạt động/summary `schedule`, khối lượng `daily_report` với
  action `approve` mới cho PM/PMO/CEO.
- UI `/hq/construction`: thẻ tiến độ + cơ sở trọng số + cảnh báo thiếu/vượt, bảng BOQ,
  bảng bản ghi khối lượng, form nhập và nút trình/duyệt/từ chối/huỷ.
- Test: `tests/e2e/progress.mjs` (26 khẳng định API + hàm thuần) và
  `tests/e2e/progress-ui.mjs` (Playwright: tạo BOQ → nhập → trình → duyệt → 40%).
- Đã xoá bảng `demo_date_rebase` (`9999bm`, rank 66) — không còn chế độ demo.
- Ngoài phạm vi đợt 2026-12 (đã ghi backlog, không phải việc bỏ dở): hợp nhất
  `manpower_entries`/`equipment_entries` vào luồng nhập liệu; offline queue; S-curve
  theo baseline (hiện S-curve cũ vẫn đọc lịch cũ).

### Pha 3 — Mua hàng & kho: XONG (lát cắt dọc)
- Schema `9999bn_procurement.sql` (rank 67): `warehouses`, `material_requests` +
  `material_request_lines`, `purchase_orders` + `purchase_order_lines`,
  `goods_receipts` + `goods_receipt_lines`, `inventory_transactions`, view
  `stock_balances` (`security_invoker`). RLS bật + force trên cả 8 bảng, trigger chặn
  dòng con lệch tenant/dự án, unique `(project_id, code)` cho MR/PO/GRN, CHECK
  `qty > 0` / `qty_received >= 0` / `qty_delta <> 0`.
- Thay chỗ dẹt: mỗi đợt yêu cầu và mỗi đợt giao là **một dòng**, không còn
  `materials.request_date_1..4` / `delivery_date_1..4`.
- Tồn kho **chỉ** là tổng `qty_delta`. GRN `POSTED` sinh giao dịch nhập; `VOIDED`
  sinh giao dịch đảo; không có cột tồn gõ tay.
- Bất biến nghiệp vụ: MR duyệt bốn mắt (người tạo không tự duyệt, trừ admin/CEO);
  PO chỉ sửa khi `DRAFT`; nhận vượt PO bị chặn **dưới khoá `FOR UPDATE` của PO**;
  xuất quá tồn bị chặn; huỷ GRN bị chặn khi hàng đã xuất (`GRN_STOCK_CONSUMED`);
  trạng thái nhận của PO là **suy ra** từ GRN đã ghi sổ nên huỷ GRN kéo PO lùi lại.
- API: `GET|POST /api/projects/:id/procurement/{warehouses,material-requests,purchase-orders,goods-receipts,inventory-transactions}`,
  `GET .../summary|stock`; `POST /api/material-requests/:id/{submit,approve,reject,close,cancel}`,
  `POST /api/purchase-orders/:id/{issue,cancel,goods-receipts}`,
  `POST /api/goods-receipts/:id/{post,void}`.
- Quyền: `material:read` cho mọi vai trò xem kho; ghi MR/PO/GRN là `material:write`;
  duyệt MR, phát hành PO, ghi sổ/huỷ GRN là `material:approve` (PM/PMO/CEO); tạo/sửa
  kho là `master_data:write`.
- UI `/hq/procurement` (tab cạnh Danh mục vật tư): thẻ summary + việc cần xử lý, bảng
  MR/PO/GRN/tồn kho, form nhiều dòng, nhận hàng điền sẵn khối lượng còn lại, xuất/điều
  chỉnh kho. Empty state dẫn việc; chưa có NCC thì thêm ngay trong form PO.
- Test: `tests/e2e/procurement.mjs` (42 khẳng định API + bất biến) và
  `tests/e2e/procurement-ui.mjs` (Playwright: kho → MR → duyệt → PO → phát hành →
  nhận → ghi sổ → tồn kho = 100). Cả hai nằm trong `npm test` / release gate.
- Ngoài phạm vi đợt 2026-12 (đã ghi backlog): lead time thật từ PO → GRN trong cảnh
  báo trễ (hiện dùng `expected_date`); cấp phát theo tổ/hạng mục; giá trị tồn theo đơn
  giá bình quân. Chuyển dữ liệu cũ từ `materials` sang MR/PO **đã xong ở Pha 9**.

### Pha 4 — QA/QC & AT/VS: XONG (lát cắt dọc)
- Schema `9999bo_quality_hse.sql` (rank 68): `qa_inspection_items`, `ncrs` + `ncr_actions`,
  `hse_incidents` + `hse_actions`. RLS bật + force, trigger chặn dòng con lệch tenant với
  chứng từ cha, trigger chặn NCR gắn nghiệm thu khác dự án, unique `(project_id, code)`
  cho NCR/sự cố, CHECK trạng thái/mức độ/kết quả và `lost_days >= 0`.
- Vòng đời: nghiệm thu `OPEN → PASSED | FAILED` (map cũ) nhưng **PASSED khoá checklist**;
  NCR `OPEN → ACTION → VERIFY → CLOSED`, không nhảy thẳng, kiểm tra lại hỏng quay về
  `ACTION`; sự cố `REPORTED → INVESTIGATING → ACTION → CLOSED`.
- Bất biến: đóng NCR cần nguyên nhân gốc + ít nhất một hành động `DONE`; đóng sự cố
  HIGH/CRITICAL cũng cần hành động `DONE`; người tạo không tự đóng (trừ admin/CEO);
  huỷ cần lý do; mọi ghi qua `withAudit`.
- API: `GET|POST /api/projects/:id/quality/{qa-inspections/:iid/items,ncrs,hse-incidents}`,
  `GET .../summary`; `PATCH|DELETE /api/qa-inspection-items/:id`; NCR/sự cố theo id có
  `transition` + `actions`; hành động `PATCH .../{ncr,hse}-actions/:id`.
- Summary trả việc cần xử lý: `NCR_OVERDUE`, `NCR_NO_ACTION`, `INCIDENT_OPEN`,
  `FAILED_INSPECTION_NO_NCR`.
- UI `/hq/quality` (tab cạnh Kiểm tra QA/QC): 3 tab nghiệm thu/NCR/AT-VS, checklist trong
  modal, form NCR gắn nghiệm thu, hành động khắc phục đánh dấu xong tại chỗ.
- Test: `tests/e2e/quality.mjs` (44 khẳng định API + bất biến + cách ly dự án) và
  `tests/e2e/quality-ui.mjs` (Playwright: nghiệm thu → checklist FAIL → NCR → đóng;
  sự cố → điều tra → hành động → đóng). Cả hai nằm trong `npm test` / release gate.
- Ngoài phạm vi đợt 2026-12 (đã ghi backlog): ảnh/biên bản đính kèm, template checklist
  dùng lại, nghiệm thu lại tự động sinh NCR. `daily_reports` đã vào luồng nhập liệu hiện
  trường ở Pha 6.

### Pha 5 — Nối lớp điều khiển vào dữ liệu mới: XONG (2026-12-04)
- `lib/control-v2.js` đo `submittals`, `purchase_orders`/`goods_receipt_lines`,
  `boq_items`/`activities`/`progress_entries`, `ncrs`/`hse_incidents`, kèm `data_quality`.
- `pillar-gates.js`, `health.js`, `s-curves.js`, `routes/dashboard.js`,
  `routes/projects.js:control-summary` chọn **một nguồn cho mỗi miền**: dùng v2 khi dự án
  đã có dòng v2, fallback legacy khi chưa, không cộng gộp; trả `sources` + `data_quality`.
- `health_thresholds` thêm metric `ncr_open` (migration `9999bp`, rank 69); `ControlCenter`
  hiển thị số server-owned và badge nguồn, không còn empty state sai khi chỉ có dữ liệu v2.
- Test: `tests/e2e/control-v2.mjs` 28/28 (v2, legacy fallback, dự án trống, không đếm đôi);
  thêm vào `npm test` (9 suite). `npm test` 9/9 PASS.

### Pha 7 — i18n và điều hướng: XONG (2026-12-04)
- `check-i18n-keys.mjs` nạp **module** từ điển thay vì quét chữ; 0 khoá thiếu, parity
  VI/EN đầy đủ (đo được 3015/3015).
- `check-i18n.mjs` cũng nạp module cho parity và bỏ JSX expression khỏi mẫu text-node;
  chuỗi cứng 0, `check-hardcoded-labels.mjs` 0 nhãn Anh.
- `HqShell.jsx`: màn mới đứng trước (`/hq/construction`, `/hq/submittals`, `/hq/quality`),
  tab legacy còn nhưng ghi rõ "(cũ)".

### Pha 6 — Nhập liệu hiện trường đầy đủ: XONG (2026-12-04)
- Migration `9999bq_field_input.sql` (rank 70): `daily_work_items` thêm
  `boq_item_id`/`activity_id`/`quantity`/`unit`/`progress_entry_id` (unique một-một);
  `daily_reports` thêm `submitted_by`/`approved_by`/`rejected_*`/`voided_*`/`updated_at`.
  Trigger `daily_work_item_project_guard` chặn dòng khối lượng trỏ BOQ/hoạt động/bản ghi
  của dự án khác, kể cả khi ghi thẳng SQL.
- `routes/daily.js`: PATCH đầu báo cáo (tự lưu nháp), CRUD dòng con cho
  work-items/materials/safety/infos/recommendations/manpower; `POST /:id/{submit,approve,reject,void}`.
  Mỗi dòng khối lượng tạo **một** `progress_entries` DRAFT trong cùng transaction; trình
  báo cáo = SUBMITTED các dòng, duyệt = VERIFIED, huỷ = VOIDED. Báo cáo đã duyệt bị khoá
  (`DAILY_REPORT_LOCKED` 409); sửa sai bằng huỷ (CLOSED + `void_reason`) và nhập bản mới.
  Người trình không tự duyệt (admin/CEO miễn).
- `DailyReportForm.jsx` thành form 4 bước mobile-first (390px): thông tin chung → nhân
  lực/thiết bị → khối lượng gắn BOQ → vật tư/an toàn/ảnh; tự lưu nháp có debounce; nút
  trình/duyệt/từ chối/huỷ theo trạng thái. Dùng chung `/field/daily-report` và `/hq/daily-report`.
- Test: `field-input.mjs` 30/30 (2 dòng khối lượng + vật tư + an toàn → trình → duyệt →
  `progress-summary` 32,5%; từ chối → sửa → duyệt; bốn mắt; huỷ rời tiến độ; BOQ dự án
  khác 404) và `field-input-ui.mjs` (Playwright 390px, không page error/API 4xx-5xx,
  không tràn ngang, khoá sửa sau duyệt). `npm test` **10 suite** 10/10 PASS.

### Pha 8 — Phê duyệt nhiều cấp dùng chung: XONG (2026-12-04)
- Migration `9999br_approval_engine.sql` (rank 71): `approval_instances` (trạng thái
  `PENDING|APPROVED|REJECTED|CANCELLED`, `current_level`, `total_levels`, `levels jsonb`
  snapshot, `created_by`/`started_by`, `closed_at`, `close_reason`) và `approval_steps`
  (một dòng cho mỗi cấp, unique `instance_id + level`). RLS force + tenant guard; index
  bộ phận `approval_instances_open_uq` bảo đảm **mỗi bản ghi chỉ một vòng đang mở**.
- `lib/approvals.js` (engine thuần + adapter `clientQ`/`dbQ`): `startApproval()` chụp
  **snapshot** cấu hình `approval_chains` tại thời điểm mở ⇒ sửa chain giữa chừng không
  làm đổi vòng đang chạy; không có chain ⇒ sinh một cấp `role=null` (giữ hành vi một bước
  cũ). `recordDecision()` ghi bước theo `current_level`, chặn duyệt nhảy cấp
  (`APPROVAL_LEVEL_OUT_OF_ORDER` 422), sai vai trò (`APPROVAL_ROLE_REQUIRED` 403), trùng
  cấp (409); từ chối ở bất kỳ cấp nào đóng vòng ngay. Bốn mắt: người tạo
  (`approval_instances.created_by`) không duyệt **bước cuối**
  (`SELF_APPROVAL_FORBIDDEN` 403; admin/CEO miễn).
- Dùng chung: **submittal** (review ghi qua engine, `PENDING→REVIEWING`,
  `APPROVED→APPROVED|APPROVED_WITH_COMMENTS`, `REJECTED→REJECTED`; bản sửa mới huỷ vòng
  cũ và mở vòng mới, lịch sử giữ nguyên), **MR** (submit mở, approve/reject đi qua engine,
  cancel/close đóng vòng), **PO** (`/issue` qua engine), **NCR** + sự cố AT/VS (close/void
  qua engine, sau cổng nguyên nhân gốc + hành động đã xong). MR/PO/NCR nhiều cấp giữ nguyên
  trạng thái cũ cho tới cấp cuối và trả `approval` kèm chi tiết.
- UI: `components/ApprovalTrail.jsx` (lịch sử cấp đã duyệt/đang chờ/chưa tới) hiển thị ở
  chi tiết submittal, NCR, sự cố AT/VS và modal "Lịch sử duyệt" của MR/PO;
  `ChainConfig.jsx` cấu hình được 6 `resource_type`.
- Test: `approval-engine.mjs` 34/34 (3 cấp, duyệt nhảy cấp, từ chối giữa đường, trình lại
  giữ vòng cũ, sửa chain giữa chừng giữ snapshot, cách ly dự án, bốn mắt, MR/PO/NCR 2 cấp,
  bất biến DB). `npm test` **11 suite** 11/11 PASS.

### Pha 9 — Chuyển dữ liệu cũ + nghỉ hưu màn legacy: XONG (2026-12-06)
- `scripts/migrate-legacy-v2.mjs`: dry-run mặc định; `--apply` bắt buộc `--backup <file>`
  tồn tại và không rỗng; chạy trong **một transaction**. Bốn nhánh chuyển có kiểm đếm:
  `shop_drawings → submittals` (map `bql_l1..5` thành review + instance), `materials →
  material_requests` (+ PO khi có số PO và `--vendor`), `construction_schedule_items →
  activities`, `daily_work_items → progress_entries` (chỉ dòng có `quantity > 0` và
  `boq_item_id`). Mỗi dòng nguồn rơi đúng một nhóm `migrated | skipped | unmapped`; phần
  dữ liệu không ánh xạ được ghi thành `warnings` riêng, không làm lệch phép đếm.
- Idempotent bằng khoá tự nhiên `*-LEG-<id>` + `ON CONFLICT DO NOTHING`: chạy lại chỉ báo
  `skipped`. Giá trị trạng thái/mã phản hồi lạ **không bị đoán** — nằm trong `unmapped`
  kèm lý do (hoặc `warnings` nếu chỉ một cấp duyệt lạ).
- `backend/src/lib/retired.js`: route cũ trả **410 Gone** + `code: 'GONE'` + `Location`/
  `replacement` trỏ API v2. Áp cho `shop.js`, `material-submittals.js`, `materials.js` và
  các endpoint project-scoped (`shop-drawings`, `materials`, `material-breakdown`,
  `material-submittals/*`, `PATCH construction-schedule/:itemId`). `GET
  construction-schedule` **giữ đọc** vì bộ lập kế hoạch/nén lịch dùng `lib/cpm.js`.
- UI: xoá `ShopList.jsx`, `Materials.jsx`, `DailyProgress.jsx`, `SubmittalHistory.jsx`;
  `/hq/shop` → `/hq/submittals`, `/hq/materials` → `/hq/procurement`,
  `/field/daily-progress` → `/field/daily-report`. Approval Center đọc submittal v2 và
  duyệt qua `/api/submittals/:id/reviews`; Control Center/Executive Dashboard/Data Catalog
  chuyển sang dataset `submittals` + `material-requests`; badge sidebar đếm trên v2.
- Test: `legacy-retire.mjs` 26/26 (410 + `Location`, đường thay thế chạy thật, UI/route
  đã gỡ, data catalog đổi tên), `legacy-migration.mjs` 23/23 (ánh xạ thuần, dry-run đếm
  đủ, `--apply` thiếu backup bị chặn, apply + chạy lại idempotent), `shop-approval.mjs`
  viết lại trên chuỗi submittal 5 cấp 19/19, `payment-sla.mjs` thay mục SLA legacy bằng
  khẳng định 410 32/32. `npm test` **13 suite** 13/13 PASS (sau Pha 10 là 14).

### Pha 10 — Chất lượng dữ liệu + UAT: XONG phần sản phẩm (2026-12-06)
- `backend/src/lib/data-quality.js`: bảy nhóm lỗ hổng v2 — `BOQ_MISSING_PRICE`,
  `BOQ_MISSING_QTY`, `PROGRESS_UNVERIFIED`, `SUBMITTAL_OVERDUE`, `PO_OVERDUE`,
  `NCR_OVERDUE`, `FAILED_INSPECTION_NO_NCR`. Mỗi nhóm trả `count` toàn dự án (độc lập
  với `items`), `severity`, `href`, và các dòng cụ thể kèm deep-link. PO quá hạn chỉ
  tính khi **còn ít nhất một dòng chưa nhận đủ** (giao một phần vẫn quá hạn).
- `GET /api/projects/:id/data-quality` nằm cùng router `/metrics`
  (`routes/project-metrics.js`), giữ nguyên khối `data_quality` cũ và thêm `actions`.
  `?limit=` mặc định 5, kẹp 1–50. Không có quyền dự án → **404**.
- UI: panel `Chất lượng dữ liệu` trong `hq/ProjectOverview.jsx`, helper
  `projects.dataQuality`, nhãn `dq.*` VI/EN, badge `sev-HIGH|MED|LOW`.
- Dọn nốt Pha 9: `lib/attention.js` nhóm `shop` → `submittals` v2, nhóm `material` →
  PO quá hạn; deep-link sang `/hq/submittals?submittal=` và `/hq/procurement?po=`.
- Test: `data-quality.mjs` 17/17; `npm test` **14 suite** 14/14 PASS; `attention.mjs`
  PASS; `alerts-incidents-workspace.mjs` PASS (giữ 4 tab); `perf.mjs` PASS (bỏ so byte
  hai endpoint đã nghỉ hưu, thêm khẳng định 410 `GONE`).
- Tài liệu: `USER_GUIDE_VI.md` bỏ màn `Bản vẽ shop`/`Vật tư`, thay bằng `Hồ sơ` +
  `Mua hàng & kho`, cập nhật `Cần xử lý`/`Phê duyệt`/phụ lục trạng thái, thêm mục 4.7.
- UAT tay trên một dự án do người dùng nhập: checklist ở `docs/UAT_PHASE10_VI.md`;
  **chưa có biên bản ký** — đây là việc của người dùng, không phải agent tự tuyên bố.
- `list-unmatrixed-writes` vẫn báo 137 route ghi cũ (nợ ma trận quyền). Pha 10 không
  thêm route ghi nào, nên không làm tăng con số; không ghi nhận "= 0" khi chưa đạt.
