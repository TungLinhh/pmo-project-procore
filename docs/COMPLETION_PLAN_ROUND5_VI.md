# Kế hoạch hoàn thiện theo BUG_REPORT_ROUND5

Nguồn: `artifacts/bug-report-2026-12-10/BUG_REPORT_ROUND5_VI.md` (§11 là thứ tự sửa
đề xuất). Trạng thái cập nhật tại HEAD sau commit `d30b3e2`.

## Đã xong

- **Batch A — an toàn dữ liệu ingest/daily**
  - PATCH bảng con báo cáo ngày: bind đúng `$1=id` (materials, text-children,
    manpower) + khẳng định hồi quy trong `field-input.mjs` (sửa một dòng, dòng
    kề nguyên vẹn).
  - N6 nạp lại sheet rỗng: không tái hiện qua API (commit rỗng bị chặn 422,
    cột đếm nguyên vẹn) — đã khóa bằng ca kiểm trong `daily-reupload-guard.mjs`.
  - N7 wizard: miễn trừ SUCCESS chỉ khi file đã commit bằng chính
    `daily_report`; N8 nạp thẳng 0 dòng → 422 `NO_ROWS_PARSED` + status FAILED.
    Khẳng định trong `ingest-boundary.mjs`.
- **Batch B — cấu hình, quyền, cổng D3, phạm vi dự án**
  - N1: snapshot `NODE_ENV` trước khi dotenv nạp `.env` (`db/index.js` export
    `isProductionProcess`; `init.js` và server dùng snapshot).
  - N2: `data_key` vào mustPass lúc boot production.
  - N10: legacy MSB trả `escalated_at AS tvgs_escalated_at` (hết lặp leo thang).
  - N11: rule quyền `/api/legal-templates` + `/projects/:id/legal-template`
    (control) — CEO đọc được 200.
  - N12: PATCH cấm xóa `lawyer_opinion_ref` khi đang duyệt/phát hành + CHECK ở
    DB (migration `9999cr`).
  - N13: POST version = max+1 theo (tenant, code), 23505 → 409.
  - N14: trigger `drawing_revisions` sửa để so project của sheet với upload
    (`9999cr`).
  - Showcase §8: entities + lineage áp `checkProjectAccess` theo dự án
    (PM không thành viên → 404 như `/zones`); legal PATCH chỉ
    `effective_to` hợp lệ → 200.
  - Hoàn thiện nối dây showcase: Inbox trong Command Center (giao xử lý tạo
    Issue thật), ObjectDrawer mang Lineage theo mặc định từ Explorer.
- Kiểm chứng đã chạy: `field-input` 34/34, `ingest-boundary` ALL PASS,
  `daily-reupload-guard` ALL PASS, `legal-templates` ALL PASS, `schema`
  52/52, `p3-ledger` ALL PASS, `rfi-drawings` ALL PASS, `npm test` 14/14,
  smoke thật trên DB dev (PM bị 404 đúng chỗ, CEO đọc mẫu 200, version 2,
  xóa opinion khi ACTIVE → 422).

## Batch C — ngày tháng và validate đầu vào (§11.10–11) — ĐÃ XONG (`c19d0c3`)

- CTL-05 completion lấy max chuỗi ngày bằng sort (hết NaN); `remainingDays`
  bằng hiệu ngày lịch nghiệp vụ; `workingDayBudget` không tính ngày neo;
  OTD zone không hạng mục → `otd_pct: null`; rfis `issued_on` fallback theo
  `BUSINESS_TODAY_SQL`. S-curve đã đúng từ trước (`norm` dùng business TZ) —
  giữ nguyên, có đối chiếu trực tiếp.
- Validate 4xx: guard `:id` cho resource router submittals, `scopedRow` +
  inspectionId của quality, `loadLetter`, `files[].upload_id`, FK body
  master-data (POST) — kèm khẳng định trong submittals/correspondence/
  quality/master-data-crud (39/39, ALL PASS, 64/64, ALL PASS).

- Helper ngày nghiệp vụ thống nhất: CTL-05 `Math.max` trên chuỗi ngày → NaN,
  `remainingDays` hụt một ngày, `workingDayBudget` lệch biên, OTD
  `otd_pct=0` giả, S-curve quy ngày theo business TZ; các chỗ
  `CURRENT_DATE` trong SQL (`raised_on`, `approved_date`, lead-time,
  `effective_date`) đổi sang `BUSINESS_TODAY_SQL`.
- Validate id/ngày trả 4xx thay vì 500: `GET /submittals/abc`, id path của
  quality/issues/correspondence, `files[].upload_id` rác, FK body không phải
  số ở master-data (hồi quy §6), id lồng ở suspensions/decision-sets/
  data-readiness, tham số rác ở các route còn lại trong danh sách §2.2.
- `ScheduleGantt` lệch một ngày dưới TZ +07 ở đường parse chuỗi ngày.

## Batch D — S2 còn lại trong miền nghiệp vụ (§4) — ĐÃ XONG (xem commit Batch D)

- N3 audit submittal chỉ ghi trường áp dụng; N4 GRN `lines:[null]` → 422;
  N5 trần PO cộng dòng không link theo material_code; N9 SSRF chặn IPv6
  ULA/link-local/mapped + single-label + DNS nội bộ (guard async);
  N15/N16 xoá preview khi tham số đổi ở CompressPanel/PillarControlPanel;
  N17 CommandCenter hiện cờ truncated khi total > số dòng đã tải;
  N18 MasterDataList generation guard; N19 sp_ap để `total_value` NULL.
  CSV ingest tùy ý vào đường generic (parseCsvRows + guard doc_type ở
  wizard) kèm `csv-generic-ingest.mjs` ALL PASS.

- N3 submittal PATCH: audit chỉ ghi trường thực sự được ghi.
- N4 GRN `lines:[null]` → 422 thay vì TypeError 500.
- N5 trần PO theo MR với dòng không link (đã đo SUSPECTED — xác minh lại
  trước khi sửa).
- N15/N16: CompressPanel/PillarControlPanel xóa preview cũ khi tham số đổi.
- N17 + cắt cứng UI: CommandCenter và các màn còn lại hiển thị tổng/truncated
  thay vì cắt im lặng (kèm trang hóa phía sau nơi thiếu).
- N18 MasterDataList: generation guard cho hai lần tải đua nhau.
- N19 `sp_ap`: `contracts.total_value` không được lấy từ đợt thanh toán đầu
  làm trần.
- N9 SSRF guard cho IPv6 literal/hostname nội bộ phân giải được.

## Batch E — nền còn lại của kế hoạch showcase (§11.5, §11.13–14 + lát 4–5) — ĐÃ XONG PHẦN LÕI (`b463547`, `9ed080f`, gate xanh tại `dacbdd2`)

- Drawer + lineage nối vào Command Center (bấm Gantt/đồ thị mở ObjectDrawer
  mang lineage), lookahead 6 tuần, timeline scrub/playback trên Gantt.
- Song sinh submittal v2 từ ingestor shop/material_supply (+ `submittals.upload_id`).
- DB runner: advisory lock quanh migrate + ledger ghi trong cùng transaction
  với từng file; FK indexes nóng (`9999cs`).
- Đã bổ sung sau đó: nhánh migrate `material_submittals → v2` trong
  `migrate-legacy-v2.mjs` và áp thật lên DB dev (10 dòng, idempotent,
  BTE phân giải mat=v2); lịch snapshot điều hành (`9999ct` + job giờ VN +
  nút lên lịch ở Command Center). Release gate xanh trọn vẹn tại `07a029d`
  (93 bước, 0 failed) sau các bổ sung này. Còn mở có chủ đích: đồng bộ DB
  runner đa instance dài hạn.

- Nguồn sự thật legacy/v2: đường migrate `material_submittals` → v2; một định
  nghĩa "quá hạn" cho shop/MSB/payment dùng chung attention/health/màn chi
  tiết; `workflow-evidence` dùng `classifySubmittal`; dashboard đọc qua
  adapter thay vì đếm v2 trực tiếp.
- CSV ingest tùy ý vào đường generic (đã thiết kế ở vòng 3 trước khi dừng vì
  quota subagent — làm trực tiếp, kèm test riêng).
- DB runner: advisory lock quanh migrate, ledger adoption trong transaction,
  `9999by` idempotent khi crash giữa chừng (§11.13).
- Index FK nóng + dọn index trùng (§11.14, chọn lọc theo truy vấn thật).
- Chốt hạ: chạy trọn release gate (`npm run test:release`) trên code đóng
  băng, không sửa file giữa lượt; mục còn mở ghi rõ trong báo cáo cuối
  (mẫu biểu chờ luật sư, đo thực địa chờ khách thật).

## Kỷ luật mỗi batch

Sửa theo nguyên nhân gốc, thêm khẳng định hồi quy vào bài test sẵn có, chạy
bài liên quan + `npm test` trước khi commit; migration mới luôn kèm rank,
canary và số liệu `AGENTS.md`/`ACCEPTANCE_STATUS_VI.md` trong cùng đợt.
