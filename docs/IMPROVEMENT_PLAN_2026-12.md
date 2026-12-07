# Kế hoạch cải thiện sản phẩm — 2026-12

Bản kế hoạch này nối tiếp `docs/REDESIGN_CORE.md` (Pha 0–4 đã xong) và dựa trên
`docs/PRODUCT_AUDIT_2026-12.md`. Nguyên tắc giữ nguyên: **một nhà thầu, nhiều dự án,
on-prem, không dữ liệu mẫu**, mỗi pha là một lát cắt dọc (schema + API + UI + test + tài
liệu), và **không đoán số** — thiếu nguồn thì trả `unavailable`.

## Nguyên tắc ưu tiên

1. **Một nguồn sự thật.** Dashboard/health/S-curve phải đọc đúng bảng mà người dùng
   đang nhập. Không có chuyện nhập ở màn mới mà số ở màn cũ.
2. **Chỉ một đường nhập cho mỗi việc.** Mỗi nghiệp vụ có một màn chính; màn cũ chỉ còn
   khi có lý do (tra cứu lịch sử) và phải ghi rõ.
3. **Bất biến trước, giao diện sau.** Trạng thái, khoá, audit, bốn mắt phải nằm ở API;
   UI chỉ hiển thị và gọi đúng bước.
4. **Đo được mới gọi là xong.** Mỗi pha có test API + (nếu có màn) test Playwright và
   một lệnh đo lại trong tài liệu.

## Pha 5 — Nối lớp điều khiển vào dữ liệu mới (P0)

**Mục tiêu:** nhập ở màn mới → thấy ngay trên ControlCenter, health, S-curve, portfolio.

**Phạm vi**
- `lib/control-v2.js`: metrics từ `submittals`, `purchase_orders`/`goods_receipts`,
  `activities`/`boq_items`/`progress_entries`, `ncrs`/`hse_incidents`.
- `lib/pillar-gates.js`, `lib/health.js`, `lib/s-curves.js`: dùng v2 **khi dự án có dữ
  liệu v2**, fallback legacy khi chưa có; trả `sources` để UI nói rõ nguồn.
- `routes/dashboard.js`: thêm đếm v2 (`ncrs_open`, `submittals_v2_pending`,
  `po_lines_overdue`) — additive, không đổi field cũ.
- `routes/projects.js:control-summary`: trả thêm `v2` (progress summary + nguồn).
- `ControlCenter.jsx`: dùng số server-owned (`earned_progress_pct`, `activities_total`,
  `overdue_items`, `shop_total/approved`, `material_total/arrived`) khi có; hiện badge
  nguồn; empty state không hiện sai khi chỉ có dữ liệu v2.
- Migration `9999bp_health_ncr_open.sql` (rank 69): mở CHECK của `health_thresholds`
  cho metric `ncr_open`; thêm ngưỡng mặc định.

**Nghiệm thu**
- `tests/e2e/control-v2.mjs`: dựng dự án chỉ có dữ liệu v2 → health trả
  `earned_progress_pct`, `shop_approved`, `material_arrived`, `ncr_open`; S-curve có
  điểm; portfolio có số; dự án legacy vẫn chạy như cũ; dự án trống trả `unavailable`,
  không trả 0 giả.
- `npm test` xanh (9 suite sau khi thêm).
- Không đổi shape cũ của `/api/dashboard`, `/api/projects/:id/health`,
  `/api/projects/:id/s-curves`.

## Pha 6 — Nhập liệu hiện trường đầy đủ (P0/P1)

**Mục tiêu:** công trường nhập được một ngày làm việc mà không cần Excel.

**Phạm vi**
- API ghi `daily_work_items`, `daily_materials`, `daily_safety`, `daily_infos`,
  `daily_recommendations` (hiện chỉ ingest Excel ghi được).
- Nối `daily_work_items` với `progress_entries` v2: chọn BOQ/hạng mục, nhập khối lượng,
  trình → duyệt; không nhập % tự khai.
- Form mobile-first `/hq/field` (hoặc mở rộng `/hq/daily-report`): 4 bước
  (thời tiết → nhân lực/thiết bị → khối lượng → an toàn/ảnh), tự lưu nháp, 390px.
- Chặn sửa sau khi báo cáo đã duyệt; sửa sai bằng bản ghi mới/void.

**Nghiệm thu**
- `tests/e2e/field-input.mjs`: tạo báo cáo → thêm 2 hạng mục + 1 vật tư + 1 an toàn →
  trình → duyệt → khối lượng vào `progress-summary`; báo cáo đã duyệt không sửa được.
- `tests/e2e/field-input-ui.mjs`: Playwright 390px, không page error, không API 4xx/5xx.

## Pha 7 — Đóng i18n và dọn điều hướng (P1)

**Mục tiêu:** không còn khoá thô trên giao diện; người dùng mới vào đúng màn mới.

**Phạm vi**
- Thêm 254 khoá VI/EN (dashboard, settings, metrics, planner, susp, ux, readiness,
  history, exec, norms, demo, db, datetime, mobile, access, cons, opsui, g, workspace).
- Dịch 33 chuỗi cứng + 5 nhãn Anh trong JSX.
- Giữ `check-i18n-keys.mjs` đã sửa (đọc mọi khoá trên dòng) và thêm test cho chính nó.
- Đổi thứ tự tab: `/hq/construction` trước `/hq/progress`; `/hq/submittals` trước
  `/hq/shop`; `/hq/quality` trước `/hq/qa`; `/hq/procurement` trước `/hq/materials`.
  Tab legacy ghi rõ "(cũ)" và chỉ hiện khi còn dữ liệu cũ.

**Nghiệm thu**
- `node scripts/check-i18n-keys.mjs`, `check-i18n.mjs`, `check-hardcoded-labels.mjs`
  xanh.
- `tests/e2e/nav-order.mjs`: mặc định vào workspace mở màn mới.

## Pha 8 — Phê duyệt nhiều cấp dùng chung (P2)

**Mục tiêu:** một cơ chế duyệt cho submittal, MR, PO, NCR; cấu hình được, có lịch sử.

**Phạm vi**
- `approval_instances` + `approval_steps` (migration mới), tham chiếu
  `approval_chains` hiện có.
- `lib/approvals.js`: khởi tạo instance khi submit, ghi bước, từ chối quay lui, đóng.
- Submittal review dùng instance thay vì tự đếm level; MR/PO dùng cùng engine.
- Bất biến: người tạo không tự duyệt bước cuối (trừ admin/CEO); sửa cấu hình không
  làm đổi instance đã chạy.

**Nghiệm thu**
- `tests/e2e/approval-engine.mjs`: 3 cấp, từ chối giữa đường, cấu hình đổi giữa chừng,
  cách ly dự án.

**Đã làm (2026-12)**
- Migration `9999br_approval_engine.sql` (rank 71): `approval_instances` + `approval_steps`,
  RLS force + tenant guard, `approval_instances_open_uq` (mỗi bản ghi một instance PENDING).
- `lib/approvals.js`: chụp snapshot `levels` lúc mở instance ⇒ sửa `approval_chains` giữa
  chừng không đổi vòng đang chạy; không có chain ⇒ sinh một cấp vai trò `null` (giữ hành vi
  một bước cũ); `recordDecision` chặn duyệt nhảy cấp (422) và người tạo duyệt bước cuối (403
  `SELF_APPROVAL_FORBIDDEN`, admin/CEO miễn).
- Dùng chung cho submittal (review), MR (submit/approve/reject/cancel/close), PO (issue),
  NCR + sự cố AT/VS (close/void). Chain nhiều cấp: MR/PO/NCR còn nguyên trạng thái cũ cho tới
  cấp cuối, phản hồi kèm `approval`.
- UI: `components/ApprovalTrail.jsx` hiển thị lịch sử ở chi tiết submittal, NCR, sự cố và
  modal "Lịch sử duyệt" của MR/PO; `ChainConfig` cấu hình được 6 loại tài nguyên.
- Test: `approval-engine.mjs` 34/34; `submittals.mjs` 23/23, `procurement.mjs` 42/42,
  `quality.mjs` 44/44, `schema.mjs` 47/47 vẫn xanh.

## Pha 9 — Chuyển dữ liệu cũ và nghỉ hưu màn legacy (P2)

**Mục tiêu:** một mô hình dữ liệu, không còn hai tab cho một việc.

**Phạm vi**
- Script chuyển có kiểm đếm: `shop_drawings` → `submittals` (map `bql_l1..5` thành
  review level), `materials` → MR/PO, `construction_schedule_items` → `activities`,
  `daily_work_items` → `progress_entries` (chỉ dòng có khối lượng).
- Dry-run mặc định, báo số dòng khớp/không khớp; chạy thật phải có backup.
- Xoá route/UI legacy sau khi chuyển và có test hồi quy.

**Nghiệm thu**
- `scripts/migrate-legacy-v2.mjs --dry-run` trên fixture: 100% dòng map được hoặc có
  lý do; `tests/e2e/legacy-retire.mjs` xác nhận route cũ trả 410 kèm đường dẫn mới.

## Pha 10 — Chất lượng dữ liệu và UAT (P2)

**Phạm vi**
- `GET /api/projects/:id/data-quality` gom: BOQ thiếu đơn giá/khối lượng, bản ghi
  khối lượng chưa duyệt, submittal quá hạn duyệt, PO quá hạn giao, NCR quá hạn, nghiệm
  thu FAILED chưa có NCR.
- Dashboard hiển thị "việc cần xử lý" theo dự án, mỗi dòng deep-link.
- Bộ test tĩnh: `check-i18n-keys`, `check-hardcoded-labels`, và **năm tiêu chí ma
  trận quyền** ở `docs/PERMISSION_MATRIX_GAP_VI.md` §9. Tiêu chí cũ
  `list-unmatrixed-writes = 0` đã bị bỏ (P3 = a + c, chốt 2026-12-07) vì nó đếm
  nhãn hẹp: 107/137 route vẫn có ma trận ở `router.use`, chỉ 30 thật sự thiếu.
- UAT nội bộ: 1 dự án mẫu do chính người dùng nhập (không seed), 8 vai trò.

**Đã làm (2026-12-06)**
- `backend/src/lib/data-quality.js` + `GET /api/projects/:id/data-quality` (mount sẵn
  trong `routes/project-metrics.js`, cùng chỗ `/metrics`). Mỗi nhóm trả
  `{ key, code, count, severity, href, items[] }`; `count` là **toàn dự án**,
  `items` giới hạn `?limit=` (mặc định 5, kẹp 1–50). Bảy mã:
  `BOQ_MISSING_PRICE`, `BOQ_MISSING_QTY`, `PROGRESS_UNVERIFIED`, `SUBMITTAL_OVERDUE`,
  `PO_OVERDUE`, `NCR_OVERDUE`, `FAILED_INSPECTION_NO_NCR`. Chỉ đọc bảng v2; mọi câu
  khoá `tenant_id` + `project_id`; RLS là lớp hai; không có quyền dự án → 404.
- Panel `Chất lượng dữ liệu` trong `frontend/src/hq/ProjectOverview.jsx`
  (`data-testid="data-quality-panel"`), nút nhóm và từng dòng deep-link sang
  `/hq/construction|submittals|procurement|quality`; helper
  `projects.dataQuality(id, params)` trong `frontend/src/api/index.js`; nhãn `dq.*`
  ở cả `vi.js` và `en.js`.
- `tests/e2e/data-quality.mjs` (17 khẳng định): dựng đủ 7 nhóm, kiểm `count` độc lập
  với `limit`, deep-link từng nhóm, dự án sạch, non-member 404, project không tồn tại
  404, dọn dữ liệu ở `exit`. Đăng ký là suite CI thứ 14 (`npm test`) và trong
  `release-gate.mjs`.
- `attention` Pha 9 dọn nốt: nhóm `shop` đọc `submittals` v2, nhóm `material` đọc
  `purchase_orders` quá hạn giao; deep-link sang `/hq/submittals` và `/hq/procurement`.
  Giữ nguyên 4 khoá nhóm (`schedule|shop|material|payment`) để không phá UI/test cũ.
- `docs/USER_GUIDE_VI.md` cập nhật theo UI: bỏ màn `Bản vẽ shop`/`Vật tư`, thay bằng
  `Hồ sơ` + `Mua hàng & kho`, sửa bảng `Cần xử lý`, luồng `Phê duyệt`, phụ lục trạng
  thái, và thêm mục 4.7 cho panel `Chất lượng dữ liệu`.
- `list-unmatrixed-writes`: **không đạt 0 tuyệt đối** và không nên giả vờ đạt. Script
  đang báo 137 route ghi cũ chỉ có `requireRole` (nợ ma trận quyền từ trước Pha 10).
  Pha 10 chỉ thêm **route đọc**, nên không có route ghi mới nào rơi vào danh sách.
  Việc chuyển 137 route cũ sang `permissionMiddleware` là một đợt riêng, không thể
  gộp vào Pha 10 mà không mở rộng rủi ro.
- UAT: bộ kiểm tự động phủ 8 vai trò đã có (`p1-ceo-roles`, `p2-authz-matrix`,
  `project-list-roles`, `data-quality.mjs` cho 404). Bản chạy tay trên **một dự án do
  người dùng nhập** vẫn cần người dùng thực hiện — xem checklist
  `docs/UAT_PHASE10_VI.md`; chưa có biên bản ký.

**Nghiệm thu**
- Không còn mục "chưa làm" trong `REDESIGN_CORE.md`; `docs/USER_GUIDE_VI.md` khớp UI.

## Thứ tự thực hiện và ước lượng

| Thứ tự | Pha | Giá trị | Rủi ro | Ước lượng |
|---|---|---|---|---|
| 1 | 5 — Nối lớp điều khiển | Rất cao: sửa lỗi "nhập mà không thấy" | Trung bình (nhiều route đọc) | 1–2 ngày |
| 2 | 6 — Nhập liệu hiện trường | Rất cao: bỏ phụ thuộc Excel | Trung bình | 2–3 ngày |
| 3 | 7 — i18n + điều hướng | Cao: hiển thị chuyên nghiệp | Thấp | 1 ngày |
| 4 | 8 — Approval engine | Cao: đúng nghiệp vụ | Cao | 3–4 ngày |
| 5 | 9 — Chuyển dữ liệu | Cao: bỏ mô hình kép | Cao (dữ liệu) | 3–5 ngày |
| 6 | 10 — Data quality + UAT | Cao: vận hành tin được | Thấp | 2 ngày |

## Việc làm ngay trong đợt này

- [x] Sửa `scripts/check-i18n-keys.mjs` (đọc mọi khoá trên dòng).
- [x] Viết audit + kế hoạch này.
- [x] Pha 5: control-v2 + health/gates/S-curve/portfolio + test (`control-v2.mjs` 28/28).
- [x] Pha 7: i18n + điều hướng — 0 khoá thiếu, 0 chuỗi cứng, 0 nhãn Anh, tab mới đứng trước.
- [x] Pha 6: nhập liệu hiện trường — API ghi `daily_*` + nối `progress_entries`, form 4 bước 390px, khoá sửa sau duyệt (`field-input.mjs` 30/30, `field-input-ui.mjs` PASS).
- [x] Pha 8: engine phê duyệt dùng chung — `approval_instances`/`approval_steps`, submittal + MR + PO + NCR đi qua một engine, snapshot cấu hình, bốn mắt bước cuối (`approval-engine.mjs` 34/34).
- [x] Pha 9: chuyển dữ liệu cũ + nghỉ hưu màn legacy — `scripts/migrate-legacy-v2.mjs` (dry-run mặc định, `--apply` bắt buộc backup, đếm đủ ba nhóm `migrated/skipped/unmapped`), route cũ trả `410 GONE` kèm `Location` tới API v2 (`legacy-retire.mjs` 26/26, `legacy-migration.mjs` 23/23), UI shop/vật tư/nhập tiến độ chuyển sang `submittals`/`procurement`/`field/daily-report`. Đo trên fixture: **1264/1264 dòng** map được (submittals 200, material_requests 200, activities 864).
- [x] Pha 10: chất lượng dữ liệu + dọn nốt attention — `GET /api/projects/:id/data-quality` (7 nhóm, `count` toàn dự án + deep-link), panel trong tổng quan dự án, `data-quality.mjs` 17/17, `npm test` **14 suite** 14/14 PASS, `attention.mjs` đọc `submittals`/`purchase_orders` v2.

## Rủi ro và cách chặn

| Rủi ro | Cách chặn |
|---|---|
| Số liệu v2 và legacy lệch nhau | Trả `sources`; test cả hai nhánh; không cộng gộp hai nguồn |
| Test cũ dựa `project=1` | Fixture tự dựng dự án; không dùng id cố định |
| Xoá bảng cũ làm hỏng báo cáo | Chỉ xoá sau khi script chuyển có dry-run + backup + test hồi quy |
| i18n dịch máy sai nghĩa | Dịch theo ngữ cảnh file dùng; giữ thuật ngữ đã có trong từ điển |
| Migration mới làm boot fail | Không sửa file đã apply; thêm file mới; chạy `npm test` trên scratch |
