# UAT Pha 10 — Chất lượng dữ liệu & 8 vai trò

> Trạng thái: **checklist sẵn sàng, chưa có biên bản ký.** Agent không tự tuyên bố
> UAT đã đạt; mục "Ký xác nhận" chỉ được điền sau khi người dùng chạy hết các bước
> dưới đây trên môi trường thật.

## Bước 0 — kiểm kỹ thuật tự động (trước khi ký)

Chạy trên scratch DB (harness tự dựng cluster/server riêng, không chạm DB dev):

```bash
node scripts/with-test-db.mjs --task T95 -- node tests/e2e/uat-phase10.mjs
```

- `--task` chỉ nhận `T<number>` (ví dụ `T95`); `T95U` bị harness từ chối.
- Bài **không** nằm trong `npm test` (14 suite lõi) — chạy riêng để không làm chậm CI.

Bài chứng minh năm nhóm:

1. **8 vai trò** đăng nhập được: admin, CEO (`role=pmo` + `is_ceo=1`), PM, PMO,
   hiện trường, kỹ thuật, mua sắm, kế toán.
2. **Quyền đọc `data-quality`**: admin/CEO thấy mọi dự án; PM thấy dự án mình;
   thành viên dự án nhận 200; người ngoài dự án nhận **404** (không phải 403).
3. **7 nhóm chất lượng dữ liệu** + đúng deep-link từng nhóm và từng dòng
   (`/hq/construction`, `/hq/submittals`, `/hq/procurement`, `/hq/quality`, kèm
   `project=` và tham số của bản ghi); `count` toàn dự án độc lập `?limit=`.
4. **Luồng nghiệp vụ tối thiểu**: PMO xem `Cần xử lý`; hiện trường tạo báo cáo
   ngày; mua sắm tạo MR; kế toán xem thanh toán; kỹ thuật tạo hồ sơ.
5. **Tự dọn**: sau khi bài xoá dữ liệu của mình, một truy vấn đếm toàn cục theo
   tiền tố dấu vết phải trả **0** cho mọi bảng (đo 2026-12-07: hai lần chạy liên
   tiếp đều `54 PASS, 0 FAIL`, rác = 0).

Bài **KHÔNG** chứng minh: giao diện hiển thị đúng khi nhìn bằng mắt, nhãn dịch đúng
ngữ cảnh, hay đánh giá nghiệp vụ của từng vai trò. Những phần đó vẫn làm tay ở các mục
bên dưới.

> Bài xanh **không** thay thế chữ ký UAT của người dùng.

## 0. Chuẩn bị

1. Database **trống** (không seed demo). Chạy `npm run setup` và đăng nhập admin.
2. Vào `Dự án` → `Tạo dự án`, nhập **một dự án do chính bạn đặt tên** (ví dụ mã
   `UAT-2026-12`). Không dùng dự án mẫu.
3. Tạo 1 zone cho dự án.
4. Tạo/kiểm tra 8 tài khoản và gán thành viên dự án:

| Vai trò | Tài khoản gợi ý | Ghi chú |
|---|---|---|
| Quản trị | `admin@...` | toàn quyền |
| CEO | `ceo@...` | `role=pmo` + `is_ceo=1` |
| PM | `pm@...` | thành viên dự án |
| PMO | `pmo@...` | thành viên dự án |
| Hiện trường | `site@...` | thành viên dự án |
| Kỹ thuật | `technical@...` | thành viên dự án |
| Mua sắm | `procurement@...` | thành viên dự án |
| Kế toán | `accounting@...` | thành viên dự án |

## 1. Dữ liệu vào — làm trước khi kiểm panel

Lần lượt nhập bằng UI (không SQL):

- **BOQ**: 2 hạng mục — một hạng mục **cố ý bỏ trống đơn giá**, một hạng mục **cố ý bỏ
  trống khối lượng hợp đồng**.
- **Khối lượng**: tạo 1 bản ghi `Bản nháp` cho hạng mục có khối lượng.
- **Hồ sơ**: tạo 1 hồ sơ loại `Bản vẽ shop`, trình duyệt (không duyệt).
- **Mua hàng**: tạo 1 PO có `Ngày dự kiến` **trong quá khứ**, phát hành, chưa nhận hàng.
- **QA/QC**: tạo 1 nghiệm thu, ghi kết quả `FAILED`, **không** lập NCR.
- **NCR**: tạo 1 NCR với `Hạn xử lý` trong quá khứ.

## 2. Panel `Chất lượng dữ liệu`

Mở `/hq/projects/<id>` (hoặc `Dự án` → bấm dự án vừa tạo).

- [ ] Panel hiện **7 nhóm**, mỗi nhóm có số đếm ≥ 1.
- [ ] Nhóm `BOQ thiếu đơn giá` bấm vào mở `/hq/construction` đúng dự án.
- [ ] Nhóm `BOQ thiếu khối lượng` mở `/hq/construction`.
- [ ] Nhóm `Khối lượng chưa duyệt` mở `/hq/construction` kèm `entry=`.
- [ ] Nhóm `Hồ sơ quá hạn duyệt` mở `/hq/submittals` kèm `submittal=`.
- [ ] Nhóm `PO quá hạn giao` mở `/hq/procurement` kèm `po=`.
- [ ] Nhóm `NCR quá hạn` mở `/hq/quality` kèm `ncr=`.
- [ ] Nhóm `Nghiệm thu FAILED chưa có NCR` mở `/hq/quality` kèm `inspection=`.
- [ ] Sửa hết dữ liệu thiếu → tải lại → panel hiện `Không có việc cần xử lý.`
- [ ] Đổi `VI` ↔ `EN` → nhãn panel đổi ngôn ngữ, không còn tiếng Việt lẫn tiếng Anh.

## 3. Theo vai trò

### 3.1 Quản trị
- [ ] Tạo/sửa dự án, gán thành viên, tạo tài khoản.
- [ ] Duyệt được bước cuối hồ sơ dù là người tạo (miễn `SELF_APPROVAL_FORBIDDEN`).
- [ ] Mở được panel chất lượng dữ liệu của mọi dự án trong tenant.

### 3.2 CEO
- [ ] Xem dashboard, `Cần xử lý`, `Phê duyệt`, panel chất lượng dữ liệu.
- [ ] Không thấy nút sửa dữ liệu ngoài phạm vi (chỉ đọc + duyệt).

### 3.3 PM
- [ ] Tạo BOQ, khối lượng, hồ sơ, MR/PO trong dự án mình.
- [ ] Duyệt hồ sơ/MR/PO cấp mình.
- [ ] Không duyệt được hồ sơ do chính mình tạo ở bước cuối.
- [ ] Dự án không phải thành viên → 404 khi mở panel.

### 3.4 PMO
- [ ] Xem/duyệt dự án được giao.
- [ ] Mở `Cần xử lý`: 4 nhóm đúng nhãn mới (`Hồ sơ chờ duyệt quá 3 ngày`,
  `PO quá hạn giao`).
- [ ] Bấm một dòng `Hồ sơ` → sang `/hq/submittals`; bấm dòng `PO` → sang
  `/hq/procurement`.

### 3.5 Hiện trường
- [ ] Tạo báo cáo ngày, nhập khối lượng; dòng khối lượng sinh ra `Bản nháp`.
- [ ] Không duyệt được khối lượng/hồ sơ.
- [ ] Chỉ thấy dự án được gán.

### 3.6 Kỹ thuật
- [ ] Tạo/trình hồ sơ, ghi bản sửa.
- [ ] Không duyệt bước cuối hồ sơ do mình tạo.

### 3.7 Mua sắm
- [ ] Tạo MR → trình → duyệt (nếu có quyền) → tạo PO → phát hành → nhận hàng → ghi sổ.
- [ ] Tồn kho tăng đúng sau khi GRN `POSTED`; huỷ GRN đã xuất kho bị chặn.
- [ ] PO quá hạn xuất hiện trong panel chất lượng dữ liệu và `Cần xử lý`.

### 3.8 Kế toán
- [ ] Xem/duyệt yêu cầu chi theo ma trận; không thấy nút tạo BOQ/hồ sơ.
- [ ] Thanh toán `APPROVED → PAID` chỉ chạy một lần với cùng `Idempotency-Key`.

## 4. Kiểm tra tự động (chạy trước khi ký)

```bash
npm test                     # 14 suite, gồm data-quality.mjs
npm run test:security        # secrets-hygiene + refresh-reuse + realtime
node scripts/check-i18n-keys.mjs
node scripts/check-hardcoded-labels.mjs
node scripts/check-i18n-module-scope.mjs
node scripts/check-i18n-shadow.mjs
node scripts/check-5xx-bodies.mjs
```

- [ ] `npm test` → `14/14 suite CI PASS`.
- [ ] Bốn bộ kiểm i18n + `check-5xx-bodies` → PASS.
- [ ] `test:security` → PASS.

## 5. Ký xác nhận

| Mục | Người chạy | Ngày | Kết quả | Ghi chú |
|---|---|---|---|---|
| Dữ liệu vào + panel 7 nhóm | | | | |
| Quản trị | | | | |
| CEO | | | | |
| PM | | | | |
| PMO | | | | |
| Hiện trường | | | | |
| Kỹ thuật | | | | |
| Mua sắm | | | | |
| Kế toán | | | | |

> Chỉ điền "Đạt" khi đã bấm thật trên UI, không dựa vào việc đọc mã.
