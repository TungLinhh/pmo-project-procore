# Kiểm toán sản phẩm — 2026-12-03

Tài liệu này đo **cây làm việc hiện tại** (nhánh `redesign/core-clean`), không dựa vào
báo cáo cũ. Mỗi kết luận đều kèm bằng chứng đọc được lại bằng lệnh trong repo.

> Phạm vi: backend Express, frontend React, Postgres, bộ test `tests/e2e`, tài liệu
> vận hành. Không kiểm tra dữ liệu khách hàng thật (repo công khai, không có dữ liệu thật).

## 0. Tóm tắt điều hành

Sản phẩm đã có **5 lát cắt dọc mới** chạy được (submittal, thi công, mua hàng, QA/QC,
sạch dữ liệu mẫu) và 11 suite CI xanh. Từ 2026-12-04, lớp điều khiển (health, pillar
gate, S-curve, dashboard, portfolio) đọc dữ liệu mới trước và fallback legacy — xem
mục 2b. Cùng ngày, nhập liệu hiện trường (Pha 6) nối báo cáo ngày với
`progress_entries`, nên khối lượng công trường vào tiến độ mà không cần Excel.

Trước đợt sửa này, sản phẩm là **hai lớp song song**:

- Lớp mới (`submittals`, `boq_items`/`activities`/`progress_entries`,
  `purchase_orders`/`goods_receipts`, `ncrs`/`hse_incidents`) có API + UI + test riêng.
- Lớp điều khiển (ControlCenter, health, S-curve, portfolio KPI, báo cáo dự án, AI
  metrics) chỉ đọc **bảng phẳng cũ** (`shop_drawings`, `materials`,
  `construction_schedule_items`, `daily_work_items`).

Hệ quả khi đó: nhập liệu ở màn mới **không làm thay đổi** con số trên dashboard, đèn sức
khỏe, S-curve hay báo cáo. Đây là lỗi nghiêm trọng nhất về mặt sản phẩm, không phải lỗi
cú pháp — đã sửa ở mục 2b.

Còn 2 nhóm lỗi mở:

1. **Nhập liệu hiện trường**: form báo cáo ngày chỉ tạo header + nhân lực + ảnh; không
   nhập được hạng mục thi công, vật tư tiêu hao, an toàn, kiến nghị.
2. **Duyệt nhiều cấp dùng chung**: `approval_chains` mới là cấu hình, chưa có instance
   từng bước; submittal/MR đang tự đếm cấp riêng.

i18n đã đóng (xem mục 2b): 0 chuỗi cứng, 0 nhãn Anh, parity VI/EN đủ khoá.

## 1. Phương pháp và số đo

| Hạng mục | Số đo hiện tại | Cách đo |
|---|---|---|
| Migration | 85 file, 72 mục có rank | `ls backend/drizzle` + `db/migrate.js` |
| Bảng / FK / index | 307 FK, 347 index, 105 sequence | `tests/e2e/schema.mjs` (41/41) |
| Endpoint API | 212 (155 động) | `node scripts/check-api-contracts.mjs` |
| Test e2e | 316 file `.mjs`, 314 bài | `ls tests/e2e/*.mjs` |
| Suite CI | 11 | `npm test` → 11/11 |
| File backend tham chiếu bảng cũ | 41 `construction_schedule_items`, 31 `materials`, 23 `shop_drawings` | `grep -rl` |
| File backend tham chiếu bảng mới | 14 `submittals`, 3 `boq_items`, 2 `progress_entries`, 2 `purchase_orders`, 2 `ncrs` | `grep -rl` |
| Khoá i18n thiếu | 0 (đo bằng nạp module, không quét chữ) | `node scripts/check-i18n-keys.mjs` |
| Chuỗi cứng | 0 | `node scripts/check-i18n.mjs` |
| Nhãn Anh cứng trong JSX | 0 | `node scripts/check-hardcoded-labels.mjs` |

## 2. Phát hiện theo mức độ

### P0 — Sai lệch lõi, phải sửa trước khi coi là một sản phẩm

#### P0-1. Dashboard và KPI không đọc dữ liệu mới — **đã sửa 2026-12-04**

Trước khi sửa: `health.js`, `pillar-gates.js`, `s-curves.js`, `dashboard.js`,
`control-summary` chỉ đọc `shop_drawings`, `materials`, `material_submittals`,
`construction_schedule_items`. Hệ quả: dự án chỉ nhập BOQ + khối lượng đã duyệt vẫn hiện
**0 hạng mục, 0%**; NCR đang mở không lên đèn sức khoẻ.

Đã sửa bằng `lib/control-v2.js` + truyền `v2` vào gate/health/S-curve/control-summary,
cộng `sources`/`data_quality` và metric `ncr_open` (`9999bp`). Đo lại: `control-v2.mjs`
28/28 PASS.

#### P0-2. Hai mô hình dữ liệu song song, chưa có đường chuyển

- Bảng cũ vẫn là nguồn chính của gần như mọi báo cáo; bảng mới chỉ có summary riêng.
- Không có script chuyển `shop_drawings` → `submittals`, `materials` → MR/PO,
  `construction_schedule_items` → `activities`, `daily_work_items` → `progress_entries`.
- UI có 2 tab cho cùng một nghiệp vụ ở 4 workspace (xem P1-5).

#### P0-3. Form nhập liệu hiện trường không nhập được nội dung chính

`frontend/src/components/DailyReportForm.jsx` chỉ gọi:
`daily.create`, `daily.addManpower`, `daily.uploadPhotos`. Không có API/UI để thêm
`daily_work_items`, `daily_materials`, `daily_safety`, `daily_infos`,
`daily_recommendations` — các bảng này chỉ được ghi từ luồng upload Excel
(`backend/src/services/ingest/daily_report.js`).

Hệ quả: công trường không có đường nhập tay đầy đủ; sản phẩm vẫn phụ thuộc Excel.

### P1 — Chặn năng suất và độ tin cậy

#### P1-1. i18n chưa đóng

- 254 khoá duy nhất thiếu ở `frontend/src/i18n/{vi,en}.js`; tập trung ở
  `dashboard` (41), `settings` (38), `metrics` (29), `planner` (26), `susp` (19),
  `ux` (16), `readiness` (15), `history` (14).
- 33 chuỗi cứng ở 13 file; 5 nhãn tiếng Anh trong JSX.
- Bộ đo `scripts/check-i18n-keys.mjs` có lỗi thật: `dictKeys()` neo `^` nên chỉ đọc
  khoá đầu tiên của mỗi dòng; từ điển có nhiều dòng gói 5–10 khoá. Đã sửa trong đợt này
  (1086 → 852 lời gọi, 254 khoá duy nhất).

#### P1-2. Bộ kiểm tĩnh chưa phủ hết

- `check-i18n.mjs` đang đỏ 13 file / 33 chuỗi.
- `check-hardcoded-labels.mjs` đỏ 5 nhãn.
- `scripts/check-paged-endpoints.mjs`, `tests/tools/schema-audit.mjs` cần target DB
  tường minh — chạy trực tiếp sẽ ném `MISSING_CONFIG`, dễ bị hiểu là hỏng.

#### P1-3. Tồn kho lịch sử và test legacy

- 28 file e2e còn tham chiếu dữ liệu demo/BTE/reference_sheets; 8 file tên `demo-*`.
- 15 file dùng `admin@pilot.test` hoặc `PILOT`; 12 file giả định `project=1`.
- `demo-walkthrough.mjs` nay skip khi thiếu workbook, nhưng các bài `demo-dashboard.mjs`,
  `demo-pages.mjs`, `demo-navigation.mjs` vẫn giả định dữ liệu mẫu.
- **Đã chạy toàn bộ (2026-12-07, HEAD sau B1/B2):** `run-all-e2e.mjs` trên scratch DB sạch
  trả **273 PASS · 51 FAIL · 0 BLOCKED · 6 bỏ qua/helper** — 51 file đỏ (đo `grep -cE '^ *✗'`), 112 khẳng định FAIL. Ba nhóm nguyên nhân
  đo được: gọi endpoint đã nghỉ hưu (410 `GONE`), đọc file UI đã xoá (`ShopList.jsx`,
  `Materials.jsx`, `DailyProgress.jsx`), đòi `PILOT-001`/dữ liệu BTE không còn trong repo.
  Hai bài đỏ do B1 (`qa-inspections`, `quality-ui`) đã sửa; việc dọn 51 file là **B16** trong
  `docs/BACKLOG_PRODUCT_VI.md`, phân loại từng bài ở `docs/E2E_TRIAGE_B16_VI.md`
  (19 `LEGACY-410`, 13 `PILOT-DATA`, 11 `HARNESS`, 7 `UI-DELETED`, 1 `PRODUCT-BUG`). Không có bằng chứng nào cho "299 bài cùng xanh".

#### P1-4. S-curve và health vẫn dùng proxy

- `s-curves.js` đếm số bản vẽ/vật tư, không phải giá trị hoặc khối lượng earned.
- `health.js` coi vật tư chậm nếu `expected_delivery_at` hoặc `created_at` quá 30 ngày,
  không dùng ngày cần thực tế trên PO.
- `overdue_items` đếm `construction_schedule_items.plan_end_date`, không dùng
  `activities.planned_end` + khối lượng đã duyệt.

#### P1-5. Điều hướng đặt legacy trước

`frontend/src/components/HqShell.jsx`:
- `progress` → `/hq/progress` (legacy) trước `/hq/construction` (mới).
- `shop` → `/hq/shop` trước `/hq/submittals`.
- `materials` → `/hq/procurement` đứng trước, nhưng tab đầu vẫn là `/hq/procurement`
  (đúng) — riêng `shop` và `progress` sai thứ tự.
- `progress` gộp 6 tab, trong đó QA cũ và chất lượng mới cùng tồn tại.

### P2 — Chất lượng và hoàn thiện

- **P2-1. Phân quyền**: `scripts/list-unmatrixed-writes.mjs` vẫn liệt kê nhiều route ghi
  chỉ có `requireRole` (work-items, upload, sync, suspensions). Chưa đạt mục tiêu
  "ma trận phủ 100% route ghi" của Pha 6.
- **P2-2. Approval chain chưa có instance**: `approval_chains` chỉ cấu hình cấp duyệt;
  chưa có `approval_instances`/`approval_steps` để giữ trạng thái từng bước. Submittal
  review và MR duyệt bốn mắt đang là logic riêng.
- **P2-3. Đính kèm**: QA/QC chưa có ảnh/biên bản; submittal `files` là JSONB nhưng UI
  chưa upload.
- **P2-4. Planning**: baseline/CPM v2 chưa nối vào `activities`; SPI chưa có.
- **P2-5. Tài liệu**: `docs/PRODUCT_TECHNICAL_DOCUMENTATION.md` còn đoạn demo/BTE;
  `docs/USER_GUIDE_VI.md:33` còn nhắc dữ liệu mẫu.
- **P2-6. Test dễ đỏ giả**: nhiều bài dựa `project=1` hoặc thứ tự id; chưa dùng fixture
  tự dựng cho mọi bài.

## 3. Cách đo lại i18n

```bash
node scripts/check-i18n-keys.mjs      # khoá thiếu
node scripts/check-i18n.mjs           # chuỗi cứng
node scripts/check-hardcoded-labels.mjs
```

Script đo 254 khoá duy nhất (không tính trùng lặp theo file):

```bash
node -e "
const fs=require('fs'),path=require('path');
const re=/(?:^|[{,])\s*'([^']+)':/gm;
const keys=f=>{const s=new Set();for(const m of fs.readFileSync(f,'utf8').matchAll(re))s.add(m[1]);return s;};
const vi=keys('frontend/src/i18n/vi.js'),en=keys('frontend/src/i18n/en.js');
const walk=d=>fs.readdirSync(d).flatMap(n=>{const p=path.join(d,n);return fs.statSync(p).isDirectory()?(n==='i18n'?[]:walk(p)):/\.(jsx|js)$/.test(p)?[p]:[];});
const miss=new Map();
for(const f of walk('frontend/src')){const src=fs.readFileSync(f,'utf8');for(const m of src.matchAll(/\bt\(\s*(['\"])([^'\"]+)\1/g)){const k=m[2];if(!vi.has(k)||!en.has(k))miss.set(k,(miss.get(k)||0)+1);}}
console.log(miss.size);
"
```

## 4. Những gì đang tốt (giữ nguyên)

- 8 suite CI xanh trên DB scratch; mỗi suite tự dựng và dọn dữ liệu.
- Submittal/thi công/mua hàng/QA có bất biến nghiệp vụ thật: bản sửa tuyến tính, chỉ
  khối lượng VERIFIED vào tiến độ, tồn kho là tổng giao dịch, NCR không nhảy trạng thái.
- RLS + `withAudit` + `transitions.js` + `errorBody` đã thành nếp.
- Không còn seed/demo trong sản phẩm; `npm run setup` ra app rỗng đúng nghĩa.
- Bộ kiểm tĩnh 5xx, i18n module-scope, i18n shadow đều xanh.

## 5. Kết luận

Không cần viết lại kiến trúc. Cần **nối lớp điều khiển vào dữ liệu mới**, **hoàn thiện
nhập liệu hiện trường**, **đóng i18n**, rồi **chuyển và xoá dần bảng cũ**. Kế hoạch thực
hiện ở `docs/IMPROVEMENT_PLAN_2026-12.md`.
