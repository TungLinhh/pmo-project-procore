# Đợt sửa lỗi 2026-12 — bằng chứng và phần còn lại

Tài liệu này là **sổ của đợt** (2026-12-07 → 2026-12-08) trên nhánh
`redesign/core-clean`: cái gì đã sửa, đo bằng gì, cái gì **chưa** sửa. Nó không
thay `docs/ACCEPTANCE_STATUS_VI.md` (trạng thái nghiệm thu ba tầng) và không thay
`docs/CODEBASE_BUG_AUDIT.md` (sổ lỗi theo đợt cũ).

Nguồn lỗi: `artifacts/bug-report-2026-12-07/BUG_REPORT_FULL_VI.md`. Toàn bộ mục
S1, S2 và phần lớn S3 đã được **kiểm chứng độc lập** trước khi sửa: S1 **4/4
REAL**, S2 **38/38 REAL**, **0 NOT-REAL**. Mức "đã sửa" chỉ được ghi sau khi có
bài kiểm hoặc phép đo chạy thật; "đã kiểm chứng" nghĩa là tái hiện được lỗi
trên HEAD trước khi sửa.

## 1. Việc đã làm, theo nhóm

| Nhóm | Nội dung | Bằng chứng |
|---|---|---|
| **B16 — bộ e2e bám Pha 9** | 19/19 bài lô 4 (UI-DELETED, LEGACY-410, PILOT-DATA, cross-tenant…) port sang API/màn v2 hoặc tự dựng dữ liệu; 6 bài audit chấp nhận tách khỏi bộ sản phẩm (`npm run audit:acceptance`). | `docs/E2E_TRIAGE_B16_VI.md`; commit `0648713`, `0e496bd`, `bd448ba`, `25ceecc`, `35a9ec8`, `bb0c56b`, `eb2d847`, `7ec907f`, `54f5ed1`, `5168abe` |
| **Một manifest e2e** | `tests/e2e/manifest.mjs` là nguồn duy nhất thành viên; `scripts/check-e2e-manifest.mjs` bắt bài mới chưa khai; `run-all-e2e --group=all\|acceptance\|everything`. | commit `771cd30`; `OK files=340 ci=14 release=65 all=331 acceptance=6 helpers=3 skip=0` |
| **Hạ tầng e2e** | Build frontend **một lần** theo hash nguồn (`/tmp/pmo-e2e-dist/<hash>`); `stdio:'ignore'` khi spawn server **44 → 0** (in 2000 ký tự cuối khi server không lên); `sleep` mù sau spawn **5 file → 0** (chờ `/api/ready`); cổng cố định 3107 **15 → 0** (`freePort()`); dọn dẹp ngoài `finally` **3 → 0**. | commit `2ec61e2` |
| **Số học & tiến độ** | `lib/dates.js` (một helper ngày, `localDateStr`/`dateOnly`/`addDaysStr`), thang `progress_pct` 0..1 chuẩn lưu DB + `toProgressPct()`, micros thay so float NUMERIC ở PO/GRN, `RETENTION_MIN_ROWS` rỗng không tắt bảo vệ. | commit `be38e37`, `7814404` |
| **Một nguồn sự thật v2** | `lib/control-v2.js:collectV2Metrics()` là nguồn chung: metrics, báo cáo dự án (+HTML), OTD, pillar-sim, AI retrieval đọc v2 trước legacy và trả `sources`/`data_quality`; cron TVGS (`runTvgsEscalation`) chọn nguồn **theo từng dự án** (v2: `submittals` + `escalated_at`, migration `9999bw`); ControlCenter không tự đếm legacy để lấp số v2. | commit `107fb84`, `874efaf`; `tests/e2e/control-v2-single-source.mjs` 49/49 |
| **Nhập liệu/upload** | `staged.id`, chặn zip bomb, cây cha-con, `toFloat`/`toDate`, upsert khoá NULL, aggregate guard, `findOrCreateProject` tạo membership. | commit `0633ea5`; `tests/e2e/ingest-p2-integrity.mjs` |
| **Bảo mật/phiên** | Hạn token tính bằng `now()` của DB + ghim `TZ=Asia/Ho_Chi_Minh`; SSO-only đặt mật khẩu lần đầu không cần `old_password`; CSV injection prefix `'`; `enc()` idempotent; entitlements đọc đúng dấu trừ; RLS `site_holidays`. | commit `8808fa7`, `e7f4b35`, `2065cd1` |
| **Cổng production** | `app_db_password` đọc mật khẩu **trong** `APP_DATABASE_URL` (trước đây chỉ cần có URL là PASS); admin cuối, PATCH admin `{}`, DSR 409, danh mục phân trang + `X-Total-Count`. | commit `3abc28f`, `c1c5538`; `tests/e2e/production-readiness.mjs` |
| **Nghiệp vụ còn lại** | Mười hai mục kế hoạch/tiến độ/báo cáo ngày (exclude_ids, BOQ null, four-eyes từng dòng, auto-chain cycle, ACCEPT_DELAY, KPI/scenario 409, báo cáo CLOSED không chiếm ngày — index một phần `9999bv`); PO khoá khi duyệt; submittal duyệt chỉ qua engine bốn mắt; nút as-built chỉ cho vai ghi. | commit `cdd05c3`, `5fde894`, `b72b0b7`, `c1c5538`; `tests/e2e/planning-p55.mjs` 18/18 |

## 2. Cách đo lại (đừng chép số, hãy chạy)

```bash
node scripts/with-test-db.mjs --task Tnn -- node scripts/run-ci-suites.mjs        # 14 suite CI
node scripts/with-test-db.mjs --task Tnn --ui -- node scripts/run-all-e2e.mjs --group=everything
node scripts/check-test-targets.mjs && node scripts/check-e2e-manifest.mjs
node scripts/check-docs-status.mjs
```

Dừng `pmo-api.service` + `pmo-db.service` trước khi chạy bộ (cổng 3000 bị service
giữ; test-target guard từ chối DB `pmo`). Trình duyệt Playwright nằm ở
`~/.cache/ms-playwright`; nếu bị xoá, `npx playwright install chromium`.

Số đo gần nhất (HEAD `fc76601`, 2026-12-08): `npm test` **14/14** suite CI;
`--group=everything` **333 PASS · 0 FAIL · 0 BLOCKED · 4 bỏ qua/helper** trên 340
file e2e; `check-test-targets` 485 file 0 vi phạm; manifest `files=340 ci=14
release=65 all=331 acceptance=6 helpers=3 skip=0`.

## 3. Phần **chưa** sửa (còn trong `BUG_REPORT_FULL_VI.md`)

Các mục sau vẫn là phát hiện **đọc mã**, chưa có bài kiểm riêng; giữ nguyên trong
báo cáo gốc mục 6.2:

- UI gate mismatch Approval/Submittals; Approval Center nuốt lỗi khi gọi API.
- ProjectOverview hiện ID bộ phận thô ở chế độ chỉ đọc.
- IssueDetail báo "Chưa gán" sai với vai không phải CEO/Admin/PMO (endpoint
  `directives/recipients` bị chặn quyền nên không có tên người phụ trách).
- AuditLog KPI chỉ tính trang hiện tại; Procurement không phân trang.
- `po_value` cộng cả PO DRAFT/CANCELLED; chi tiết PO thiếu `received_qty`;
  `warehouses.active` không được đọc; MR kẹt `ORDERED`.
- Photo upload race; work-item productivity với ngày không tồn tại; digest ghi
  "đã chạy" trước khi gửi xong.
- `qty_rejected` không trừ trần nhận PO.
- SSO end-to-end và flush `beforeunload` chưa đo được trên môi trường này (cần
  IdP thật / đo trong Chromium thật).

Mỗi mục trong danh sách này **không** phải "đã sửa"; đừng đọc bảng §1 như bảo
chứng cho chúng.
