# Phiếu quyết định — 2026-12-07

Một trang để chủ dự án chốt những việc **không thể quyết bằng code**. Mỗi dòng ghi rõ:
hệ quả nếu chọn, mặc định tôi đề xuất, và tài liệu có phân tích đầy đủ.

Cách trả lời: ghi số thứ tự + phương án (ví dụ `P1 = b`). Không cần trả lời hết một lúc.

---

## Đã chốt — 2026-12-07

Chủ dự án trả lời trực tiếp trong phiên làm việc:

| Mã | Chốt | Nghĩa là |
|---|---|---|
| **P1** | **b** | Bỏ `ceo` khỏi route ghi trong `admin.js`; admin giữ toàn quyền. CEO chỉ xem + directive. |
| **P2** | **a** | CEO vẫn chạy backup thủ công + retention; erp-push chỉ admin. |
| **P3** | **a + c** | Bỏ tiêu chí "ma trận = 0"; làm trước nhóm nhạy cảm. |
| **P4** | **a rồi b** | Làm B1 (NCR tự sinh) trước, rồi B2 (lead time thật). |
| **P5** | **b** | Lead time tính đến khi **nhận đủ**; không trừ ngày nghỉ. |
| **P6** | như đề xuất | Đính kèm QA **không bắt buộc**; giới hạn theo `lib/storage.js`. |
| **P7** | **b** | **Cho phép** gửi dữ liệu thật tới endpoint AI miễn phí; cần văn bản ghi nhận (phiếu này). |
| **P8** | như đề xuất | Cần chủ dự án cấp môi trường: migrate, Docker, TLS, secret manager, cảnh báo. |
| **P9** | như đề xuất | Chỉ ký bảng 17 mục nếu đơn vị yêu cầu chữ ký đôi; nếu không, "chốt solo" là đủ. |

Ghi chú thực thi P1 + P2: `POST /api/admin/backups/run` **giữ** cho CEO (P2=a),
nên baseline chỉ đổi `admin-users-patch` 200 → 403; `admin-backups-run` vẫn 201.

---


## A. Quyền của CEO

### P1 — CEO có được reset mật khẩu user, cấu hình SSO, resolve DSR? (lỗi đo được)

Hiện trạng **không nhất quán**: CEO `PATCH /api/admin/users/:id` được, nhưng
`POST /api/admin/users/:id/reset-password`, `PUT|DELETE /api/admin/sso`,
`POST /api/admin/sso/test`, `POST /api/admin/dsr/:id/resolve` đều **403**.
Nguyên nhân: `lib/permission-middleware.js:255` chỉ phủ `GET|PATCH` cho `/api/admin/`,
mọi `POST|PUT|DELETE` rơi vào fail-closed ⇒ route gate `requireRole('admin','ceo')`
trong `routes/admin.js` thành **mã chết**.

| | Phương án | Hệ quả |
|---|---|---|
| **a** | Nới rule middleware đủ method cho `/api/admin/` | `admin.js` thành chuẩn; CEO làm được đúng những gì route đang mở. Phải cập nhật 5 mục trong `tests/e2e/fixtures/permission-baseline.json` |
| **b** | Giữ fail-closed, bỏ `ceo` khỏi các route ghi trong `admin.js` | Đúng quyết định solo mục 8 ("CEO chỉ xem + directive"); phải ghi rõ CEO **không** reset mật khẩu/cấu hình SSO. Cập nhật 2 mục baseline (`PATCH` 200→403, `backups` 201→403) |

**Đề xuất: b** — vì đã có quyết định "CEO chỉ xem + directive", và (b) làm code khớp
quyết định thay vì mở rộng quyền âm thầm. Nhưng nếu CEO thực tế phải cấp lại mật khẩu
cho nhân sự thì chọn (a).

Chi tiết: `docs/PERMISSION_MATRIX_GAP_VI.md` §11.

### P2 — CEO có được chạy backup thủ công, retention, erp-push?

Hiện đo được: backup thủ công **được** (201), retention **được** (200), erp-push **403**.

| | Phương án |
|---|---|
| **a** | Giữ nguyên (backup + retention được, erp-push không) |
| **b** | Chỉ admin được cả ba |

**Đề xuất: a** — backup/retention là việc vận hành, không sửa dữ liệu nghiệp vụ;
erp-push đẩy dữ liệu ra ngoài nên để admin là hợp lý.

### P3 — Tiêu chí "ma trận quyền phủ 100%"

Kế hoạch cũ ghi `list-unmatrixed-writes = 0`. Số đo thật: script báo **137**, nhưng
**107/137 vẫn có** `permissionMiddleware`/`canAccess` ở `router.use`; chỉ **30** thật sự
không có ma trận ở đâu; **7** route chỉ có `requireRole` (`admin.js`).

| | Phương án |
|---|---|
| **a** | Bỏ tiêu chí "= 0", thay bằng 5 tiêu chí đo được (đề xuất trong tài liệu) |
| **b** | Đưa dần **tất cả** module vào ma trận (PR0–PR7) |
| **c** | Chỉ nhóm nhạy cảm trước (`admin`, `ai`, `erp`, `jobs`, `sso`) |

**Đề xuất: a + c** — bỏ tiêu chí sai, và làm trước nhóm nhạy cảm. Chi tiết:
`docs/PERMISSION_MATRIX_GAP_VI.md` §6–§9.

---

## B. Backlog sản phẩm — chọn mục làm trước

14 mục trong `docs/BACKLOG_PRODUCT_VI.md`. Ba mục rẻ nhất và đang báo sai số liệu:

### P4 — Làm mục nào trước?

| | Mục | Chi phí | Vì sao |
|---|---|---|---|
| **a** | **B1** nghiệm thu `FAILED` tự sinh NCR | S | Đóng luôn cảnh báo `FAILED_INSPECTION_NO_NCR` đang hiện trên panel chất lượng dữ liệu |
| **b** | **B2** lead time thật PO→GRN | S | Bốn chỗ đang cảnh báo trễ dựa `expected_date`, trong khi `order_date/issued_at/received_date` đã có |
| **c** | **B3** đính kèm ảnh/biên bản QA | M | Bằng chứng nghiệm thu; phụ thuộc B1 |

**Đề xuất: a rồi b** (cả hai S, sửa số liệu đang sai). B3 để sau vì cần migration + UI.

### P5 — Chính sách cho B2 (lead time)

- **a** tính đến **lần nhận đầu tiên**; **b** tính đến khi **nhận đủ**; có tính ngày nghỉ hay không.
- **Đề xuất: b, không trừ ngày nghỉ** — khớp câu hỏi nghiệp vụ "PO trễ là khi chưa nhận đủ".

### P6 — Chính sách cho B3 (đính kèm QA)

- Đính kèm có **bắt buộc** để đóng NCR không; giới hạn dung lượng/loại file.
- **Đề xuất:** không bắt buộc, giới hạn theo `lib/storage.js` hiện hành (cùng giới hạn ảnh báo cáo ngày).

---

## C. Vận hành / production

### P7 — Chấp nhận gửi dữ liệu thật tới endpoint AI miễn phí?

Hiện chat dùng `nvidia/nemotron-3.5-lightning:free`, embed `nemotron-3.5-embed-1b:free`.
Endpoint miễn phí có thể ghi log nội dung gửi lên.

| | Phương án |
|---|---|
| **a** | Chỉ dùng cho dữ liệu tổng hợp/demo; dữ liệu khách hàng thật phải tắt AI hoặc dùng endpoint trả phí |
| **b** | Chấp nhận gửi dữ liệu thật (cần ghi bằng văn bản) |

**Đề xuất: a.** Chi tiết: `docs/PRODUCTION_READINESS_VI.md`.

### P8 — Ai cấp môi trường để nghiệm thu production?

Cần: quyền migrate DB vận hành (kèm backup), máy có Docker, tên miền + chứng chỉ TLS,
secret manager, kênh cảnh báo + người trực. `/api/ready` đã **200** sau khi áp 10 migration
ngày 2026-12-07 (có backup + diễn tập restore); các mục TLS/fresh boot/cảnh báo/tải vẫn mở.
Chi tiết: `docs/PRODUCTION_READINESS_VI.md`.

### P9 — Ký bảng chữ ký 17 mục dữ liệu?

17 mục đã chốt solo 2026-10-11; bảng chữ ký PMO/CEO **trống**. Chỉ cần ký nếu đơn vị
yêu cầu chữ ký đôi; nếu không, ghi rõ "chốt solo" là đủ. Chi tiết:
`docs/ACCEPTANCE_STATUS_VI.md` tầng A.

---

## Trạng thái ba tầng (đừng lẫn)

| Tầng | Trạng thái | Bằng chứng |
|---|---|---|
| A. Quyết định dữ liệu/nghiệp vụ | **ĐÃ CHỐT solo** (bảng chữ ký trống) | `docs/DATA_DECISIONS_REQUIRED.md` |
| B. UAT Pha 10 trên UI | **CHƯA KÝ** | `docs/UAT_PHASE10_VI.md` (Bước 0 đã có bài tự động) |
| C. Nghiệm thu production | **CHƯA ĐẠT** | `docs/PRODUCTION_READINESS_VI.md`, `/api/ready` = 503 |
