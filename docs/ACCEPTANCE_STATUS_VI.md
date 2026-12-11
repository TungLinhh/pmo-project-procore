# Trạng thái nghiệm thu PMO

> **Tài liệu này là nguồn sự thật duy nhất** cho câu hỏi “dự án đã nghiệm thu chưa?”.
> Khi một tài liệu khác nói khác về trạng thái, tài liệu này thắng; chi tiết kỹ thuật
> vẫn đọc ở tài liệu gốc được dẫn bên dưới.
>
> Ảnh chụp: **2026-12-10**, nhánh `redesign/core-clean`, HEAD tại thời điểm đo từng mục ghi trong bài.
> Đợt sửa lỗi 2026-12-08 và đợt 2026-12-09→10 không đổi tầng nào: A vẫn đã chốt,
> B vẫn **chưa ký**, C vẫn **chưa đạt**. Chúng chỉ đóng thêm lỗi sản phẩm và gọn
> hoá bộ kiểm; xem `docs/PRODUCTION_GAP_MAP_VI.md` mục “0.1 Đợt 2026-12-09 → 12-10”
> và `docs/BUG_FIX_ROUND_2026-12_VI.md` (đợt trước).
> Không có tuyên bố “đã nghiệm thu” nào trong tài liệu này là do agent tự đặt.

## Cách đọc

Có **ba tầng trạng thái độc lập**. Chúng không thay thế nhau:

1. **Quyết định dữ liệu/nghiệp vụ** (tầng A) trả lời: quy tắc ghi dữ liệu là gì?
   Chủ dự án làm solo nên tầng này đã chốt bằng quyết định, không cần chữ ký đôi.
   **P9 (2026-12-07):** giữ nguyên — chỉ ký bảng chữ ký đôi nếu đơn vị yêu cầu;
   nếu không, quyết định solo 2026-10-11 là đủ.
2. **UAT Pha 10 trên UI** (tầng B) trả lời: người dùng thật đã bấm hết checklist
   trên môi trường thật chưa, và có biên bản ký chưa?
3. **Nghiệm thu production** (tầng C) trả lời: hệ thống trên môi trường production
   đã migrate, cấu hình, diễn tập khôi phục và được chấp nhận chưa?

Hệ quả cần nhớ:

- **Quyết định solo không thay thế UAT nghiệp vụ.** Tầng A đóng câu hỏi thiết kế,
  không chứng minh ai đã chạy checklist trên UI.
- **UAT nghiệp vụ không thay thế nghiệm thu production.** Tầng B đạt vẫn không có
  nghĩa migration vận hành đã áp dụng, TLS/backup đã kiểm, hay gói production đã
  `accepted`.
- **`ĐÃ CHỐT` ≠ `ĐÃ KÝ` ≠ `ĐÃ ĐẠT`.** Tầng A `ĐÃ CHỐT`; tầng B `CHƯA KÝ`; tầng C
  `CHƯA ĐẠT`.

## Bảng 3 tầng

| Tầng | Trạng thái | Bằng chứng | Còn thiếu | Người chịu trách nhiệm |
|---|---|---|---|---|
| **A. Quyết định dữ liệu/nghiệp vụ** | **ĐÃ CHỐT** (quyết định solo 2026-10-11). Bảng chữ ký vẫn **trống**. | `docs/DATA_DECISIONS_REQUIRED.md` — mục “QUYẾT ĐỊNH CỦA CHỦ DỰ ÁN (solo — 2026-10-11)”, 17 mục; `tests/e2e/solo-decisions.mjs`; migration `9999bi` cho mục 12. | Không còn mục nào chờ quyết. Nếu cần chữ ký đôi: hai dòng PMO/CEO trong bảng “Chữ ký”. | Chủ dự án (đã quyết). PMO/CEO nếu muốn ký bảng. |
| **B. UAT Pha 10 trên UI** | **CHƯA KÝ** (checklist sẵn sàng, chưa có biên bản). | `docs/UAT_PHASE10_VI.md` — checklist 8 vai trò + panel chất lượng dữ liệu; mục “5. Ký xác nhận” để trống. `tests/e2e/data-quality.mjs` trong `npm test` (14 suite). | Chạy hết checklist trên DB thật/trống, điền kết quả từng vai trò, ký biên bản. Bốn bộ kiểm i18n + `check-5xx-bodies` + `test:security` phải PASS trước khi ký. | PMO/CEO ký; người dùng từng vai trò chạy. |
| **C. Nghiệm thu production** | **CHƯA ĐẠT** (`production_accepted: false`). | `delivery/PMO_FINAL_2026-12-05_R2/CHECK_RESULTS.json`: `verdict = SOURCE_ACCEPTED_WITH_EXPLICIT_PRODUCTION_LIMITS`, `production_accepted = false`, `operational.status = NOT_READY` tại thời điểm nộp; `/api/ready` nay **200** sau migrate 2026-12-07; `docs/DEPLOY_INTERNAL_RUNBOOK.md` mục “Điều kiện nghiệm thu”. | 10 migration vận hành ~~chưa áp dụng~~ **đã áp dụng 2026-12-07**; chưa TLS; ~~chưa diễn tập `pg_restore`~~ **đã diễn tập 2026-12-07** (chưa có lịch định kỳ); chưa build image/fresh boot; chưa cảnh báo tự động (chỉ ghi log); chưa đo tải nhiều người dùng; biên bản chấp nhận production. | Đội triển khai/vận hành (admin) + PMO/CEO chấp nhận. |

## Chi tiết

### A. Quyết định dữ liệu/nghiệp vụ — ĐÃ CHỐT

- 17 mục trong `docs/DATA_DECISIONS_REQUIRED.md` đã có quyết định của chủ dự án
  ngày 2026-10-11 (mục 17 đã quyết trước đó, 2026-09-30).
- Bảng “Chữ ký” ở cuối file vẫn trống. Đó là **bảng ký của tầng dữ liệu**, không phải
  biên bản UAT. Vì chủ dự án làm solo, quyết định ở đầu file thay cho chữ ký đôi.
- Vài mục có hoàn cảnh lịch sử đã đổi (ví dụ mục 6, 10, 13 bàn về dữ liệu mẫu, nhưng
  `npm run setup` không còn seed dữ liệu mẫu). Đọc kèm ghi chú “Cập nhật 2026-12-03”
  ở đầu file.

### B. UAT Pha 10 trên UI — CHƯA KÝ

- `docs/UAT_PHASE10_VI.md` mới là **checklist**. Nó chưa được chạy trọn và chưa có
  dòng “Đạt” nào trong bảng ký.
- `npm test` hiện chạy **14 suite CI**; đây là kiểm tự động, không phải UAT nghiệp vụ.
- Đo lại 2026-12-10 trên HEAD `a135d12`: `npm test` **14/14 suite CI PASS**;
  `run-all-e2e --group=everything` **364 PASS · 0 FAIL · 0 BLOCKED · 4 bỏ qua/helper**.
  Đây là bằng chứng **hành vi phần mềm**, không phải biên bản UAT: bảng ký trong
  `docs/UAT_PHASE10_VI.md` vẫn trống và tầng B vẫn **CHƯA KÝ**.
- Không được suy `SIGNED` từ việc test tự động xanh, từ quyết định dữ liệu, hay từ
  gói R2 `SOURCE_ACCEPTED`.

### C. Nghiệm thu production — CHƯA ĐẠT

Gói R2 (2026-12-05) chấp nhận **nguồn** trong phạm vi hạn chế, không chấp nhận
production. Các giới hạn được gói ghi rõ:

- ~~`/api/ready` = 503 vì migration chờ~~ **đã migrate 2026-12-07 04:50, 2026-12-08 14:14, 2026-12-10 08:29 và 2026-12-10 11:13**
  (đợt sau: 4 migration `9999bt`–`9999bw`, backup `data/backups/pmo-pre-migrate-20261208-141422.dump`,
  ledger 89 file, `/api/ready` **200**; đợt 2026-12-10: `9999bx` + `9999by`, backup
  `data/backups/pmo-pre-migrate-20261210-082812.dump`, ledger 91 file, `/api/ready` **200**;
  đợt 2026-12-10 11:13: 3 migration `9999bz` (FK ghép tenant cho `workers.team_id`/`teams.lead_worker_id`),
  `9999ca` (`daily_reports.status` NOT NULL), `9999cb` (idempotency payment theo `(project_id, idempotency_key)`),
  điều kiện trước đo được 0 dòng vi phạm, backup `data/backups/pmo-pre-migrate-20261210-111325.dump`
  (sha256 `3831c397…92f59`), ledger **94** file, `/api/ready` **200**): backup
  `data/backups/pmo-pre-migrate-20261207-044856.dump` (21,6 MB, sha256 ghi kèm), diễn tập
  restore PASS (94 bảng, 46.255 dòng, 0 bảng lệch), `init.js` applied 10/85 (2026-12-07, khi còn 85 file), `/api/ready`
  **HTTP 200**. Tầng C **vẫn CHƯA ĐẠT** vì các mục còn lại bên dưới (TLS, fresh boot,
  cảnh báo, tải, `PRODUCTION_ENFORCE_READINESS=0`, biên bản).
- Đo 2026-12-10 sau đợt hợp nhất mobile: code **97 file SQL, rank 84**
  (`9999ce_rfi_drawing_register.sql`); DB dev vẫn ledger **94** file,
  **pending 3** (`9999cc`, `9999cd`, `9999ce`) — chờ migrate kèm backup trước
  rồi mới khẳng định `/api/ready` cho code hiện tại. Lịch sử ledger 94 /
  `/api/ready` **200** ở đợt 11:13 phía trên giữ nguyên, là số của thời điểm đó.
- **Đã migrate 2026-12-10**: thêm 7 migration `9999cc`–`9999ci` (legal_regime,
  external accounts, RFI/sổ bản vẽ, ball-in-court, EVM khoá kỳ, correspondence,
  ai_decisions) — backup `data/backups/pmo-pre-migrate-20261210-p0.dump`
  (sha256 `595059b8…93f593`), ledger **101** file, `/api/ready` **200**.
- Migrate tiếp `9999cj`+`9999ck` cùng ngày (bốn mắt payment + hardening):
  backup `data/backups/pmo-pre-migrate-20261210-audit.dump`
  (sha256 `a7f871e0…63b668d`), 103 file SQL / rank 90, ledger 105 dòng
  (103 file + 2 dòng lịch sử `0006/0007` từ adoption cũ), `/api/ready` **200**.
- Migrate tiếp `9999cl`+`9999cm` cùng ngày (trần tạm ứng + lý do huỷ RFI):
  backup `data/backups/pmo-pre-migrate-20261210-round2.dump`
  (sha256 `a10cf1cd…607a67`), 105 file SQL / rank 92, `/api/ready` **200**.
- Migrate tiếp `9999cn` cùng ngày (hạn hợp đồng cho đồng hồ nghĩa vụ):
  backup `data/backups/pmo-pre-migrate-20261210-round3.dump`
  (sha256 `283fb8f7…da0603`), 106 file SQL / rank 93, `/api/ready` **200**.
- Migrate tiếp `9999co` (baseline lịch cho dự án v2 — đóng nợ legacy của planner/pillar-sim):
  backup `data/backups/pmo-pre-migrate-20261210-planning-v2.dump`
  (sha256 `d78afd9a…9b3c0338`), 107 file SQL / rank 94, `/api/ready` **200**.
- Migrate tiếp `9999cp` (bộ mẫu biểu pháp lý — schema + cổng phát hành chờ văn bản luật sư):
  backup `data/backups/pmo-pre-migrate-20261210-legal-templates.dump`
  (sha256 `5e00b175…c6d47f06`), 108 file SQL / rank 95, `/api/ready` **200**.
- Migrate tiếp `9999cq` (hình học zone cho mặt bằng demo):
  backup `data/backups/pmo-pre-migrate-20261210-zone-polygon.dump`
  (sha256 `1f78324e…1b18971eb90a32ab`), 109 file SQL / rank 96, `/api/ready` **200**.
- Migrate tiếp `9999cr` (sửa trigger drawing_sheets + CHECK opinion cho legal_templates):
  backup `data/backups/pmo-pre-migrate-20261210-cr.dump`
  (sha256 `717d5b5f…cf30c7b36`), 110 file SQL / rank 97, `/api/ready` **200**.
- Migrate tiếp `9999cs` (submittals.upload_id + FK indexes):
  backup `data/backups/pmo-pre-migrate-20261211-cs.dump`
  (sha256 `673b379c…c4f769351`), 111 file SQL / rank 98, `/api/ready` **200**.
- Migrate tiếp `9999ct` (lịch snapshot điều hành):
  backup `data/backups/pmo-pre-migrate-20261211-ct.dump`
  (sha256 `133855e6…284fb62c`), 112 file SQL / rank 99, `/api/ready` **200**.
- Migrate tiếp `9999cu` (FK indexes đợt 2 — zone/work_item/baseline links):
  backup `data/backups/pmo-pre-migrate-20261211-cu.dump`
  (sha256 `28f9cd48…bfd44`), 113 file SQL / rank 100, `/api/ready` **200**.
- Chưa TLS; chưa diễn tập khôi phục backup production; chưa build image/fresh boot;
  chưa có cảnh báo tự động (hiện chỉ ghi log); đo tải mới ở mức một tiến trình.
- Các PASS của gói chỉ có hiệu lực trong phạm vi đã ghi: golden snapshot bất biến,
  hai workbook local nhận diện bằng SHA-256, 40 style đo được trên 10 workspace.
  Gói **không** chứng nhận độ chính xác nghiệp vụ đầy đủ của workbook.

## Các câu cũ đã được sửa hoặc cần đọc lại

| Câu cũ | Nơi ghi | Cách đọc đúng |
|---|---|---|
| “15 mục **chưa ký**” | `AGENTS.md` (trước 2026-12-07) | Sai số đếm. File có **17 mục**, tất cả **đã quyết** solo 2026-10-11. Chỉ **bảng chữ ký** là trống. |
| “còn **9 mục** chờ ký, UAT `SIGNED: false`” | `docs/DEPLOY_INTERNAL_RUNBOOK.md` | “9 mục” lỗi thời; không còn mục dữ liệu nào chờ quyết. `UAT SIGNED: false` vẫn đúng cho **tầng B**. |
| “UAT được coi là `SIGNED` theo quyết định của chủ dự án” | `docs/DATA_DECISIONS_REQUIRED.md` dòng 40 | Gộp nhầm tầng A vào tầng B. Quyết định solo đóng **quyết định dữ liệu**, không đóng UAT nghiệp vụ. Đã sửa. |
| “UAT vẫn `SIGNED: false`” | `docs/CODEBASE_BUG_AUDIT.md` | Đúng cho tầng B. Không nói gì về tầng A (đã chốt) hay tầng C (chưa đạt). |
| “`production_accepted: false`” | gói R2 | Đúng. Đây là **tầng C**, không phải tầng dữ liệu. |
| “CI: 11 suites” trong gói R2 | `CHECK_RESULTS.json` | Số của lần chạy 2026-12-05. Hiện `npm test` = **14 suite** (thêm `data-quality` cùng các suite Pha 10). Khác thời điểm, không phải mâu thuẫn. |

## Liên kết

- `docs/UAT_PHASE10_VI.md` — checklist và biên bản UAT Pha 10.
- `docs/DATA_DECISIONS_REQUIRED.md` — quyết định dữ liệu/nghiệp vụ và bảng chữ ký.
- `docs/DEPLOY_INTERNAL_RUNBOOK.md` — điều kiện nghiệm thu và giới hạn triển khai.
- `docs/CODEBASE_BUG_AUDIT.md` — gap còn lại, không được coi là đã nghiệm thu.
- `delivery/PMO_FINAL_2026-12-05_R2/CHECK_RESULTS.json` — biên nhận gói R2.
