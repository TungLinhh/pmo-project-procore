# Kế hoạch sửa lỗi 2026-12-09 — từ báo cáo kiểm lại tới bất biến

Tài liệu này là **kế hoạch thi hành** cho đợt sửa sau báo cáo
`artifacts/bug-report-2026-12-09/BUG_REPORT_RECHECK_VI.md`. Nó không thay
`docs/ACCEPTANCE_STATUS_VI.md` (trạng thái ba tầng) và không thay
`docs/BUG_FIX_ROUND_2026-12_VI.md` (sổ đợt trước). Mỗi mục chỉ được đánh dấu
"đã sửa" khi có **bài kiểm đỏ được** hoặc phép đo chạy thật trên HEAD.

## Trạng thái thi hành (đo 2026-12-10, HEAD `3b56be0`)

15 commit `e1c15af..3b56be0` (đếm bằng `git rev-list --count`) đã đóng phần lớn kế hoạch.
Bảng dưới đây là trạng thái từng gói; cột "còn" chỉ ghi mục đã biết, không phải danh sách
đầy đủ mọi mục S3 của báo cáo vòng 3.

| WP | Trạng thái | Commit trong đợt | Còn gì |
|---|---|---|---|
| WP1 | đã xong phần chọn nguồn | `337eda7` | Bước migrate `material_submittals` → `submittals` v2 chưa làm (`scripts/migrate-legacy-v2.mjs` không có miền này). `check-source-selection.mjs` PASS hôm nay: 0 `detected.*` ngoài allowlist |
| WP2 | phần lớn | `adee9e6`, `16e3b39`, `50110b6` | Adoption migration còn một phần (canary + cờ; vẫn ghi cả danh sách và bỏ repair) theo báo cáo vòng 3 §5.1 |
| WP3 | phần lớn | `50110b6`, `f9df727`, `5fe2e8c`, `5bf1885`, `6973f34`, `adee9e6` | Nhánh id/zone/owner của `quality.js` vẫn 500 theo báo cáo vòng 3 §5.4; bảng endpoint × input rác chưa đo lại toàn bộ |
| WP4 | một phần | `5fe2e8c`, `50110b6` | MR `order` vẫn là cửa một chiều, không caller frontend (§5.3) |
| WP5 | phần lớn | `337eda7`, `5bf1885`, `204ca66` | `earned_progress_pct` v2 unavailable: health và metrics trả khác nhau (§5.7) |
| WP6 | phần lớn | `204ca66`, `337eda7`, `6973f34` | Chưa chạy lại toàn bộ nhóm cron/report; các mục còn lại nằm ở WP5/WP9 |
| WP7 | đã xong cho migration của đợt | `adee9e6` | Mục schema cũ hơn (index trùng, FK thiếu index dẫn đầu) không nằm trong 15 commit này |
| WP8 | đã xong | `adee9e6`, `3b56be0` | 22 file e2e mới trong 15 commit, khai báo trong `tests/e2e/manifest.mjs` (đo bằng `git diff --name-status`) |
| WP9 | phần lớn | `6973f34`, `f9df727`, `5fe2e8c`, `5bf1885` | Chưa chạy lại grep float toàn repo; `retention_held` giải phóng một phần vẫn chờ chủ dự án |
| WP10 | phần lớn | `7c15c10`, `aeac9fd`, `4b2d9eb`, `ae7538a`, `3b56be0` | Ảnh chụp lại và các màn S3 khác của báo cáo vòng 3 chưa chạy lại |
| WP11 | tài liệu đang cập nhật | không có commit code | `npm test` (14 suite CI) theo commit `3b56be0`, chưa chạy lại trong đợt tài liệu; `check-docs-status` PASS đo 2026-12-10; UAT tay chưa chạy |

## 0. Cách đợt này khác đợt trước

Đợt 2026-12-08 sửa đúng nhiều reader nhưng tạo hồi quy vì sửa **từng call site**
thay vì sửa **luật chọn nguồn**. Đợt này đổi cách làm:

1. **Kiểm chứng trước khi sửa.** Mỗi khẳng định trong báo cáo được một subagent
   độc lập tái hiện trên scratch DB ở HEAD hiện tại; kết quả là `REAL`,
   `PARTIAL`, `NOT-REAL`, `OBSOLETE` hay `CANNOT-VERIFY` kèm output.
2. **Sửa bằng bất biến, không bằng patch call site.** Bất biến được viết thành
   một hàm/biểu thức duy nhất mà mọi reader phải đi qua; nếu còn chỗ thứ hai
   thì chỗ đó là lỗi.
3. **Mỗi bất biến có một bài kiểm có thể đỏ.** Khẳng định phải thất bại trên
   code cũ (chứng minh bằng output), và phải bám mã lỗi/hành vi, không bám nhãn.
4. **Không nới ngưỡng để xanh.** Nếu số đo khác kỳ vọng, hoặc sửa gốc, hoặc ghi
   rõ "báo, không phán" vào tài liệu.

## 1. Trạng thái kiểm chứng (cập nhật trong đợt)

| Nhóm | Nguồn | Trạng thái |
|---|---|---|
| Toàn vẹn master-data, cổng quyền, migration, GUC, SSO | subagent V2 | **đã kiểm chứng**: N6, N7, N4, adoption, GUC tenant, GUC history, SSO race, `db.upsert conflictWhere`, `#10`, `#11`, `#36`, `#40`, `#41`, `#53`, `#54` = REAL; grant backup = PARTIAL (cơ chế đúng, con số "70 bảng" chưa đo lại); bootstrap sequence = CANNOT-VERIFY |
| Chọn nguồn legacy/v2, attention/health, fingerprint | subagent V1 | **đã sửa**: `337eda7`, `5bf1885` |
| Lỗi validate biên (500) | subagent V3 | **đã sửa phần lớn**: `50110b6`, `f9df727`, `5fe2e8c`, `5bf1885`, `6973f34`; còn `quality.js` id/zone/owner |
| Lỗi UI/UX trên ảnh thật | UI-C, UI-D (+ ảnh 84 tấm) | **đã sửa phần lớn**: `7c15c10`, `aeac9fd`, `4b2d9eb`, `ae7538a`; ảnh chụp lại chưa chạy |

## 2. Gói việc (work package) và phụ thuộc

```
WP1 Chọn nguồn theo miền dữ liệu  ──┬─> WP5 Điều khiển/báo cáo/health
   (control-v2, attention)          └─> WP6 Cron, AI watcher, báo cáo dự án
WP2 Toàn vẹn dữ liệu & bảo mật  ──────> WP7 Migration/backfill
WP3 Validate ở biên (500 → 4xx)  ─────> WP8 Bài kiểm schema/contract
WP4 Nghiệp vụ mua hàng/QA còn lệch ───> WP9 Số học (float/NUMERIC/ngày)
WP10 UI: phân trang, i18n, empty-state, a11y (song song, độc lập backend)
WP11 Đo lại toàn bộ + tài liệu (sau cùng)
```

Thứ tự thi hành vì rủi ro dữ liệu: **WP2 → WP3 → WP1 → WP4 → WP5/WP6 → WP7 →
WP10 → WP11**. WP10 chạy song song từ đầu vì chỉ đụng frontend; WP2/WP3 song
song được vì khác file.

## 3. WP1 — một nguồn sự thật **theo miền dữ liệu**, không theo dự án

Đây là gốc lỗi lớn nhất còn lại. Hiện `collectV2Metrics().detected` bật/tắt
**cả dự án** theo một dòng bất kỳ (`control-v2.js:54-64,141-142`), nên:

- một PO `CANCELLED` làm `detected.procurement=true` ⇒ vật tư legacy bị ẩn;
- một BOQ item (0 activity) làm `detected.progress=true` ⇒ S-curve planned = 0;
- một submittal v2 bất kỳ (kể cả `DRAFT` loại khác) ẩn toàn bộ
  `material_submittals` legacy khỏi pillar-sim, báo cáo dự án, TVGS;
- `attention.js` chọn nguồn ngược với `health.js` cho cùng dự án;
- `ai/watcher.js` chỉ quét `material_submittals` legacy, không bao giờ thấy
  submittal v2.

**Thiết kế đích.** Tách "miền" khỏi "dự án":

```
domain = shop | material_submittal | procurement | progress | payment
source(domain, project) ∈ {v2, legacy, none}
```

- `source` chỉ được tính từ **dòng đại diện** của miền đó: PO phải ở trạng thái
  có hiệu lực (`ISSUED/PARTIALLY_RECEIVED/RECEIVED/CLOSED`), activity phải có
  ít nhất một dòng, submittal v2 phải cùng **loại** với miền đang hỏi
  (shop drawing ≠ vật tư).
- Một hàm thuần duy nhất trả `{domain, source, counts}`; **mọi** reader
  (`health`, `s-curves`, `metrics`, `project-report`, `pillar-gates`,
  `pillar-sim`, `attention`, `dashboard`, cron TVGS, AI watcher/retrieval) gọi
  hàm đó và **không** được tự `if (detected.x)`.
- Không cộng gộp hai nguồn trong cùng một số; nếu chuyển nguồn thì công bố
  `sources` + `data_quality` như hiện tại, nhưng theo **miền**.
- Khi miền có cả hai nguồn: v2 thắng **trong miền đó** và legacy được nêu là
  "còn dữ liệu chưa chuyển" (đếm), không bị ẩn im lặng.

**Việc kèm theo.** `material_submittals` chưa có đường migrate sang
`submittals` v2 (`scripts/migrate-legacy-v2.mjs` bỏ miền này) — đây là lý do
miền vật tư bị chia bốn. Bổ sung bước migrate + đối soát số dòng trước/sau.

**Bài kiểm.** `control-v2-single-source.mjs` mở rộng: dựng **dự án trộn nguồn
tối thiểu** cho từng miền (PO CANCELLED + vật tư legacy; 1 BOQ + 0 activity; 1
submittal shop v2 + 1 MSB legacy) và khẳng định **cùng một nguồn** ở mọi
reader + số liệu không bị ẩn. Bất biến "PO CANCELLED không đổi nguồn" phải đỏ
trên code hiện tại.

## 4. WP2 — toàn vẹn dữ liệu và bảo mật (đã kiểm chứng REAL)

| Lỗi | Bất biến | Cách chặn |
|---|---|---|
| N6 ciphertext hỏng | Không commit giá trị `enc:v1:` mà `dec()` không mở được | giải mã/kiểm **trong** transaction trước commit; 4xx `INVALID_CIPHERTEXT` |
| N7 FK chéo tenant | Mọi FK trong allowlist master-data phải cùng tenant | kiểm runtime + (nếu dữ liệu sạch) composite FK `(id, tenant_id)` |
| N4 cổng BIM | Cổng tính năng chỉ chặn route của tính năng đó | gắn `requireFeature` vào nhóm route BIM, không ở gốc router |
| Adoption migration | Không ghi ledger cho migration chưa chạy | canary của migration cuối hoặc cờ `ALLOW_LEDGER_ADOPTION` |
| GUC tenant/history sót | Connection trả pool phải sạch GUC | reset trong `finally`, không nuốt lỗi |
| SSO race | Hai callback song song đều 200, một user | `ON CONFLICT DO NOTHING RETURNING` + re-select |
| Grant backup | Bảng mới do `pmo_user` tạo vẫn đọc được bởi `pmo_backup` | grant idempotent trong `migrate.js` |

Trạng thái 2026-12-10: N6 → `16e3b39` (`/me` notification-prefs) + `50110b6`
(master-data); N7 → `adee9e6` (composite FK `9999bz`) + `50110b6` (validate body);
adoption migration → `adee9e6` có đụng `migrate.js` nhưng vẫn còn một phần.
Không có commit nào trong `e1c15af..3b56be0` cho `lib/sso.js` hay
`lib/permissions.js`; trạng thái hiện tại của GUC/SSO/grant chưa đo lại trong
đợt tài liệu này.

## 5. WP3 — validate ở biên: 500 → 4xx

Hiện `quality.js`, `issues.js`, `sync.js`, `wizard.js`, `erp.js`, `payment.js`,
`daily.js`, `projects.js`, `schedule-compress.js`, `audit.js` trả **500** khi
id/ngày/zone sai kiểu. Gốc: mỗi route tự `Number(req.params.id)` hoặc truyền
chuỗi ngày thẳng xuống Postgres.

**Thiết kế.** Một lớp parse ở biên dùng chung (`lib/params.js`):
`asId`, `asIdList`, `asDateStr` (chỉ `YYYY-MM-DD` hợp lệ theo lịch),
`asNumber`; sai → ném lỗi 400/422 có `code`. Route chỉ nhận giá trị đã parse.
Bài kiểm: một bảng `endpoint × giá trị rác` khẳng định **không 500** và mã lỗi
ổn định. Đây là bài kiểm dạng bảng, thêm endpoint mới thì thêm dòng.

## 6. WP4 — nghiệp vụ còn lệch

- `po_value` cộng cả PO `DRAFT`/`CANCELLED` (`procurement.js:558-567`).
- Lead time đếm PO `CLOSED`, cho `avg_days` âm, so sánh float, `::date` theo UTC.
- Chi tiết PO thiếu `received_qty`; `warehouses.active` không được đọc; MR kẹt
  `ORDERED` sau khi huỷ PO.
- QA: 409 báo sai mã NCR; race NCR thủ công với PATCH FAILED; `root_cause` nhập
  ở cấp trước bị bỏ.
- Báo cáo ngày: void progress entry sau khi báo cáo đã duyệt phá khoá; duyệt
  báo cáo đua với từ chối entry.
- `qty_rejected` không trừ trần nhận PO.

Mỗi mục là một bất biến trạng thái, kiểm bằng transition + số liệu, không bằng
UI.

## 7. WP9 — số học và thời gian (một luật cho cả repo)

- **Tiền/khối lượng**: không so sánh float. Hoặc `NUMERIC` trong SQL, hoặc
  micros ở JS (`toMicros`). Các chỗ đã biết: release retention, lead time,
  `qty` `NUMERIC(18,4)` (làm tròn 0 → CHECK → 500).
- **Ngày nghiệp vụ vs thời điểm**: ngày đọc **thành phần local**; `timestamp`
  không timezone chỉ nhận giờ local; `paid_at` phải là `timestamptz` (migration
  + backfill `AT TIME ZONE 'UTC'`).
- **`CURRENT_DATE` của DB** không phải "hôm nay của người dùng" khi máy chủ ở
  UTC; truyền ngày local vào (`baseline.effective_date`).

## 8. WP10 — UI: cái người dùng thấy

Đánh giá bằng 84 ảnh thật (21 màn × VI/EN × desktop/mobile) sinh từ dữ liệu v2
dựng qua API. Ba lớp lỗi lặp lại:

1. **Bố cục/thứ bậc**: dải KPI render như danh sách dọc (procurement, quality)
   trong khi payment đã đúng chuẩn thẻ; nút hành động sinh nhãn dài từ mã
   (`NCR từ sinh: …`); phụ đề rỗng in "Mô tả".
2. **Ngôn ngữ**: EN lọt vào VI ở màn duyệt ("REVIEWING", "PENDING", "shop
   drawing"), "MOCK MODE", "STAGED", "unknown"; ngày ISO thô; ngày kèm giờ ở
   cột ngày.
3. **Điều hướng/affordance**: dòng submittal không có hành động rõ; tab mặc
   định của "Cần xử lý" rỗng dù có việc; phân trang hiện khi chỉ 1 trang; tap
   target <44px và chữ <12px trên mobile.

Nguyên tắc: sửa **thành phần dùng chung** trước (TablePagination, KPI strip,
status badge, date cell, toast), rồi mới sửa màn. Mỗi sửa có khẳng định DOM
(`data-testid`, role, computed style) chứ không so ảnh.

## 9. Tiêu chí nghiệm thu từng gói

- WP1: `control-v2-single-source` có ca trộn nguồn cho **từng miền**; mọi
  reader trả cùng `source`; không reader nào còn `if (detected.…)` ngoài hàm
  chọn nguồn (kiểm bằng grep có allowlist).
- WP2/WP3: bảng endpoint × input rác không còn 500; N6/N7 có bài đỏ→xanh; GUC
  sạch sau lỗi bơm vào; migrate-only có grant backup.
- WP4: mỗi bất biến có bài transition/số liệu; không nới ngưỡng.
- WP9: không còn so sánh float trên tiền/khối lượng (grep + bài kiểm số học);
  `paid_at` đọc đúng ở +07.
- WP10: mỗi màn sửa có khẳng định DOM; ảnh chụp lại không còn phát hiện mức
  "khó chịu" trở lên.
- WP11: `npm test` 14/14; `--group=everything` xanh; `test:security` xanh;
  `check-docs-status`, `check-e2e-manifest`, `check-test-targets` xanh; ghi số
  đo vào `docs/PRODUCTION_GAP_MAP_VI.md`.
  - Đo lại 2026-12-10: chỉ `check-docs-status` được chạy trong đợt tài liệu này
    (PASS); các mục còn lại lấy theo commit `3b56be0`, chưa đo lại.

## 10. Rủi ro và cách chặn

| Rủi ro | Chặn |
|---|---|
| Sửa nguồn dữ liệu làm số liệu cũ nhảy | đo trước/sau trên dự án trộn nguồn; công bố `sources`; không cộng gộp |
| `paid_at`/`status NULL` cần backfill | chạy truy vấn đếm trên dữ liệu thật trước; backup trước migrate; migration riêng, không sửa file đã apply |
| Composite FK thất bại vì dữ liệu nhiễm | kiểm runtime trước, FK sau khi có báo cáo dòng vi phạm = 0 |
| Sửa UI làm vỡ bài cũ | chạy bài UI hiện có trước khi sửa; mở rộng bài, không thay khẳng định cũ |
| Nhiều subagent cùng sửa một file | chia theo file ownership, ghi rõ trong prompt; merge bằng patch và kiểm lại |
