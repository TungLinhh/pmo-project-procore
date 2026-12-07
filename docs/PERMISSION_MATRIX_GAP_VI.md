# Khoảng trống ma trận quyền — tài liệu quyết định

Đo ngày 2026-12-07 trên nhánh `redesign/core-clean`, HEAD `abe6111`.
Công cụ: `node scripts/list-unmatrixed-writes.mjs`.
Tài liệu này **không đổi hành vi quyền**, chỉ ghi lại số đo và các lựa chọn.

---

## 1. Tóm tắt một trang

### Con số

Script báo **137 route ghi** (`POST/PATCH/PUT/DELETE`) *không gọi ma trận ngay trong
block định nghĩa route*. Đây là định nghĩa hẹp của script, **không phải** "137 route
không được bảo vệ".

Đếm theo loại gate (tự đếm lại từ chính đầu ra script):

| Nhóm | Số route | Nghĩa |
|---|---:|---|
| Có `permissionMiddleware` hoặc `canAccess` ở `router.use` | **107** | Vẫn đi qua ma trận (đa số), chỉ là không gọi trong block |
| Script thấy `requireProjectAccess`/`checkProjectAccess` trong đoạn `router.use` | 71 | Heuristic theo văn bản: có thể là middleware thật, cũng có thể là helper nằm trong handler |
| Có `requireRole(...)` (trong block hoặc `router.use`) | **57** | Trong đó **50** cũng có ma trận ở `router.use` |
| Không có role, không ma trận, không scope ở `router.use` | **9** | Xem mục 5 |
| **Tổng** | **137** | Một route có thể thuộc nhiều nhóm trên |

Rút gọn theo "có đi qua ma trận hay không":

- **107 / 137** có ma trận ở cấp `router.use` ⇒ nhãn "unmatrixed" của script chỉ đúng
  ở nghĩa hẹp (không gọi trong block).
- **30 / 137** không có ma trận ở bất kỳ đâu, chia tiếp:
  - **7** `admin.js` — chỉ `requireRole('admin','ceo')` ở `router.use`;
  - **10** self-service `me.js` (6) + `privacy.js` (4) — chỉ `requireAuth`, đúng thiết kế;
  - **4** `project-history.js` (1) + `project-metrics.js` (3) — có kiểm scope dự án và
    hàm quyền riêng (`metricModules`, `evaluateProposalAuthority`, `canNorm`) chứ không
    dùng `canAccess`;
  - **9** không gate ở `router.use` (mục 5).

### Nguyên văn đầu ra script

```
  137 route ghi khong dung ma tran trong block (giua nguyen dinh nghia cu de so sanh).
  Theo role được mở: —=102  admin=35  ceo=28  pm=16  site=3  pmo=14  procurement=3  accounting=7  technical=4
  Khong co gate nao (block + router.use): 9.
```

Đọc dòng "Theo role": một route mở nhiều role thì được đếm nhiều lần, nên tổng các
bucket lớn hơn 137. `—` là bucket "không có role trong block" (102 = 80 route không
role + 22 route chỉ có role ở `router.use`).

### Mức rủi ro

| Mức | Nhóm | Vì sao |
|---|---|---|
| **Cao** | `admin.js` (users, reset-password, SSO config, backups, DSR), `ai/config|test|credential`, `erp/profiles|webhooks`, `jobs/*` (retention, erp-push) | Chỉ admin/CEO (+accounting) chạm được cấu hình hệ thống, khoá, dữ liệu vòng đời, hoặc gửi dữ liệu ra ngoài; hầu hết là thao tác không hoàn tác được |
| **Trung bình** | `daily.js`, `submittals.js`, `payment.js`, `projects.js` (members/close/revoke/pillar-gates/health-thresholds), kịch bản lịch (`schedule-compress`, `pillar-scenarios`) | Ghi dữ liệu nghiệp vụ thật nhưng có scope dự án và ma trận |
| **Thấp** | `me.js`, `privacy.js`, `notifications.js`, `kpi-targets.js`, `holidays.js` | Self-service hoặc danh mục, phạm vi hẹp |

---

## 2. Phân bố theo file

| File | Route | File | Route |
|---|---:|---|---:|
| `daily.js` | 13 | `suspensions.js` | 4 |
| `projects.js` | 10 | `privacy.js` | 4 |
| `admin.js` | 7 | `work-items.js` | 4 |
| `payment.js` | 6 | `planner-drafts.js` | 3 |
| `me.js` | 6 | `pillar-scenarios.js` | 3 |
| `submittals.js` | 5 | `schedule-links.js` | 3 |
| `schedule-compress.js` | 5 | `notifications.js` | 3 |
| `master-data.js` | 5 | `project-metrics.js` | 3 |
| `jobs.js` | 5 | `sync.js` | 2 |
| `erp.js` | 5 | `qa.js` | 2 |
| `auth.js` | 5 | `holidays.js` | 2 |
| `ai-assistant.js` | 5 | `classify.js` | 2 |
| `ai.js` | 4 | `bim.js` | 2 |
| `sso.js` | 3 | `approval-chains.js` | 2 |
| `stream.js` | 1 | `planner-resources.js` | 2 |
| `upload.js` | 1 | `decision-sets.js` | 2 |
| `batch.js` | 1 | `data-readiness.js` | 2 |
| `kpi.js` | 1 | `project-history.js` | 1 |
| `kpi-targets.js` | 1 | `issues.js` | 1 |
| `directives.js` | 1 | | |

## 3. Phân bố theo nhóm chức năng

| Nhóm | Route | Ma trận áp dụng? |
|---|---:|---|
| Hiện trường / báo cáo ngày (gồm cả manpower-plan) | 13 | Có (`daily_report`/`master_data`) |
| Dự án & control | 10 | Có (`schedule`/`control`/`directive`) |
| Lập kế hoạch / kịch bản / suspension | 28 | Có (`control`/`schedule`), phần lớn gọi `canAccess` trực tiếp |
| Shop / submittals | 5 | Có (`shop`) |
| Thanh toán | 6 | Có (`payment`/`contract`/`invoice`) |
| Admin / auth / SSO / self-service | 26 | **Không** với `admin.js`; self-service chỉ `requireAuth` |
| AI | 9 | Một phần (`master_data`/`schedule`), role chốt riêng |
| ERP | 5 | Có nhưng map `payment:read` |
| Jobs | 5 | Có (`approval:write`) |
| Danh mục (`master-data`, `holidays`) | 7 | Có (`master_data`/`schedule`) |
| BIM | 2 | Có (`file_upload`) |
| Work item | 4 | Có (`work_item`) |
| QA/QC | 2 | Có (`issue`) |
| KPI (+`kpi-targets`) | 2 | Có (`kpi`) |
| Sync | 2 | Có (`daily_report`) |
| Upload / classify / batch | 4 | Có (`file_upload`) |
| Notifications | 3 | Có (`directive`) |
| Issues / directives / approval-chains | 4 | Có (`issue`/`directive`/`approval`) |
| **Tổng** | **137** | |

16 module hiện có trong `backend/src/lib/permissions.js`: `schedule`, `shop`,
`material`, `payment`, `issue`, `master_data`, `kpi`, `directive`, `approval`,
`audit`, `file_upload`, `daily_report`, `contract`, `invoice`, `control`,
`work_item`. Không có module riêng cho `admin`, `sso`, `ai`, `erp`, `jobs`, `bim`;
các nhóm này hoặc được map vào module có sẵn trong
`backend/src/lib/permission-middleware.js`, hoặc (với `admin.js`) không đi qua
`permissionMiddleware` lần nào.

---

## 4. Route nhạy cảm nên làm trước

`Gate hiện tại` lấy đúng từ code. `Role đang mở` là kết quả thực tế của gate đó.

| # | Method + path | File:dòng | Gate hiện tại | Role đang mở | Vì sao nhạy cảm |
|---|---|---|---|---|---|
| 1 | `PUT /api/ai/config` | `ai.js:81` | `requireRole('admin','ceo')` (ADMIN_ONLY) + `permissionMiddleware` (`master_data:read`) | admin, ceo | Đổi provider/model, hiệu lực ngay |
| 2 | `POST /api/ai/test` | `ai.js:150` | như trên | admin, ceo | Gọi provider thật, tốn ngân sách |
| 3 | `PUT /api/ai/credential` | `ai.js:51` | ADMIN_ONLY + ma trận `master_data:read` | admin, ceo | Ghi/đổi khoá API |
| 4 | `DELETE /api/ai/credential` | `ai.js:61` | như trên | admin, ceo | Xoá khoá |
| 5 | `POST /api/ai/backfill` | `ai-assistant.js:298` | `requireRole('admin','ceo')` trong block + `permissionMiddleware` (map `schedule:read`) | admin, ceo | Ghi dữ liệu hàng loạt (embedding toàn tenant) |
| 6 | `POST /api/erp/profiles` | `erp.js:30` | `router.use requireRole('admin','ceo','accounting')` + ma trận `payment:read` | admin, ceo, accounting | Tạo cấu hình ERP |
| 7 | `DELETE /api/erp/profiles/:id` | `erp.js:85` | như trên | admin, ceo, accounting | Xoá cấu hình ERP |
| 8 | `POST /api/erp/webhooks/test` | `erp.js:71` | như trên | admin, ceo, accounting | Gửi webhook ra hệ thống ngoài |
| 9 | `PUT /api/admin/sso` | `admin.js:134` | `requireRole('admin','ceo')` ở `router.use` — **không** `permissionMiddleware` | admin, ceo | Cấu hình SSO/OIDC |
| 10 | `DELETE /api/admin/sso` | `admin.js:172` | như trên | admin, ceo | Xoá cấu hình SSO |
| 11 | `POST /api/admin/sso/test` | `admin.js:189` | như trên | admin, ceo | Gọi IdP thật |
| 12 | `PATCH /api/admin/users/:id` | `admin.js:24` | `requireRole('admin','ceo')` | admin, ceo | Sửa hồ sơ user khác trong tenant |
| 13 | `POST /api/admin/users/:id/reset-password` | `admin.js:58` | như trên | admin, ceo | Đặt lại mật khẩu user khác |
| 14 | `POST /api/admin/backups/run` | `admin.js:99` | như trên | admin, ceo | Chạy backup |
| 15 | `POST /api/admin/dsr/:id/resolve` | `admin.js:228` | như trên | admin, ceo | Xử lý yêu cầu dữ liệu cá nhân |
| 16 | `POST /api/jobs/escalate-tvgs` | `jobs.js:164` | `requireRole('admin','ceo')` + ma trận `approval:write` | admin, ceo | Gửi thông báo hàng loạt |
| 17 | `POST /api/jobs/overdue-digest` | `jobs.js:231` | như trên | admin, ceo | Gửi digest |
| 18 | `POST /api/jobs/retention/run` | `jobs.js:290` | như trên | admin, ceo | **Xoá** dữ liệu theo hạn lưu |
| 19 | `POST /api/jobs/ai-sla-watch` | `jobs.js:297` | như trên | admin, ceo | Việc nền AI |
| 20 | `POST /api/jobs/erp-push` | `jobs.js:309` | `requireRole('admin','ceo','accounting')` + ma trận `approval:write` | admin, ceo, accounting | Đẩy dữ liệu ra ERP |

Ghi chú quan trọng:

- `admin.js` là file **quản trị** duy nhất có route ghi mà không gọi cả
  `permissionMiddleware` lẫn `canAccess` (chỉ `requireAuth` + `requireRole`). 7 route
  role-gate của nó là 7 route duy nhất trong 57 không kèm ma trận.
- Con số của script là **heuristic theo văn bản** (nó quét đoạn giữa các lời gọi
  `router.*`), nên `matrix(router.use)`/`scope(router.use)` là cận trên: một helper
  nằm sau `router.use` cũng bị tính. Ví dụ `ai-assistant.js` có `checkProjectAccess`
  trong handler chứ không phải middleware, dù script gắn nhãn `scope(router.use)`.
- Với `erp.js`, ma trận map `GET|POST|DELETE /api/erp/` sang `payment:read`. Nghĩa là
  `POST`/`DELETE` đang được kiểm như **đọc**, không phải ghi. Đây là chỗ dễ hiểu nhầm
  nhất khi đọc con số 137.
- Với `ai.js`, `PUT /config` và `POST /test` cũng được ma trận kiểm ở mức
  `master_data:read`; quyền ghi thật nằm ở `ADMIN_ONLY` phía route.

---

## 5. Chín route không có gate ở block + `router.use`

Script xếp 9 route vào nhóm này. Kiểm lại từng route:

| Route | File:dòng | Gate thực tế | Kết luận |
|---|---|---|---|
| `POST /api/auth/login` | `auth.js:71` | `loginLimiter` | Công khai có chủ đích |
| `POST /api/auth/mfa/verify` | `auth.js:104` | `loginLimiter` | Công khai có chủ đích (bước 2 của login) |
| `POST /api/auth/refresh` | `auth.js:133` | `refreshLimiter` + xoay refresh token | Công khai có chủ đích |
| `POST /api/auth/logout` | `auth.js:140` | **`requireAuth` trong block** | Script không thấy auth cấp block |
| `POST /api/auth/logout-all` | `auth.js:150` | **`requireAuth` trong block** | Script không thấy auth cấp block |
| `POST /api/auth/sso/start` | `sso.js:37` | `loginLimiter` | Công khai có chủ đích |
| `POST /api/auth/sso/callback` | `sso.js:73` | `loginLimiter` + `verifyState` | Công khai có chủ đích |
| `POST /api/auth/sso/mfa/verify-sso` | `sso.js:114` | `loginLimiter` | Công khai có chủ đích |
| `POST /api/stream/ticket` | `stream.js:18` | **`requireAuth` trong block** | Script không thấy auth cấp block |

Kết luận: **6 route thật sự công khai** (login, mfa/verify, refresh, sso start,
sso callback, sso mfa verify) và **3 route cần access token** (logout, logout-all,
stream ticket). Không có route nào vừa ghi dữ liệu nghiệp vụ vừa không có gate.
Header `backend/src/lib/permissions.js` mô tả 9 route này là "luồng public theo
thiết kế" và nói `stream/ticket` tự kiểm header trong handler; cách gọi đó đúng với
6 route đầu nhưng gộp chung 3 route cần token vào cùng nhóm.

---

## 6. Vì sao có mâu thuẫn "= 0"

- `docs/REDESIGN_CORE.md` mục tiêu "Quyền & audit" ghi tiêu chí
  *"ma trận phủ 100% route ghi"* với cách đo `list-unmatrixed-writes` **= 0**.
- `docs/IMPROVEMENT_PLAN_2026-12.md` (Pha 10) cũng ghi tiêu chí `= 0`, rồi cùng file
  thừa nhận không đạt 0 tuyệt đối và để 137 route lại như nợ.
- `docs/DATA_DECISIONS_REQUIRED.md` mục 16 chốt hướng **A** (ghi rõ phạm vi, không
  đổi hành vi).

Ba câu này không nhất thiết mâu thuẫn về hành vi, nhưng mâu thuẫn về **cách đo**:
`= 0` có nghĩa là mọi route ghi phải gọi `requirePermission`/`canAccess` ngay trong
block. Đó là tiêu chí về hình thức code, không phải về an toàn. Một route có
`requireRole` + scope + kiểm tra nghiệp vụ vẫn có thể an toàn hơn một route có ma
trận nhưng map sai module (lỗi `schedule-scenarios` CEO luôn 403 là ví dụ lịch sử).
Vì vậy tài liệu này đề nghị thay tiêu chí "= 0" bằng tiêu chí đo được khác ở mục 9.

---

## 7. Ba hướng

### Hướng A — Ghi rõ phạm vi, không đổi hành vi (đã chốt solo 2026-10-11)

**Việc phải làm:** giữ nguyên code; bổ sung tài liệu (tài liệu này), cập nhật tiêu chí
trong `REDESIGN_CORE`/`IMPROVEMENT_PLAN`; thêm test chỉ để *đặc tả* hành vi hiện tại.

**Đánh đổi:** không rủi ro hồi quy; nhưng nợ vẫn còn và người đọc sau dễ tưởng ma trận
đã phủ hết nếu chỉ đọc `permissions.js`.

**Test cần thêm:** một test khoá hành vi cho các nhóm nhạy cảm (role nào được 200,
role nào bị 403) mà không sửa code.

**Rủi ro hồi quy:** gần như 0; rủi ro chính là tài liệu lệch code về sau.

### Hướng B — Đưa dần tất cả vào ma trận

**Việc phải làm:** thiết kế thêm module (`admin`, `sso`, `ai`, `erp`, `jobs`, `bim`),
chọn `action` (`read/write/approve/apply`) và scope cho từng module; map toàn bộ route
vào `ROUTE_MODULE_MAP`; bỏ dần `requireRole` trùng lặp; viết test cho 8 role × từng
nhóm.

**Đánh đổi:** mô hình quyền thống nhất, dễ suy luận; nhưng mỗi module mới là một
quyết định nghiệp vụ (ai được ghi gì) và khối lượng test lớn.

**Test cần thêm:** ma trận role × module × action cho 8 role; test 200/403 cho từng
route nhạy cảm; test scope `own`/`assigned` nếu có.

**Rủi ro hồi quy:** cao. 137 route × nhiều role; map sai module từng làm CEO bị 403
trên kịch bản lịch. Làm một lần là rủi ro lớn nhất.

### Hướng C — Chỉ nhóm nhạy cảm trước

**Việc phải làm:** đúng phạm vi mục 4: `admin.js` → `ai` → `erp` → `jobs`; giữ nguyên
phần còn lại; mỗi nhóm một PR nhỏ có test.

**Đánh đổi:** giảm rủi ro lớn nhất trước, chi phí vừa phải; nhưng vẫn còn nợ ở phần
thấp và tiêu chí "phủ hết" vẫn chưa đạt.

**Test cần thêm:** như hướng B nhưng chỉ cho 4 nhóm.

**Rủi ro hồi quy:** trung bình; cô lập được theo từng PR, rollback dễ.

---

## 8. Đề xuất lộ trình (nếu chọn C, hoặc B làm từng bước)

| PR | Nội dung | Đụng code? | Điều kiện nghiệm thu |
|---|---|---|---|
| **PR0** | Tài liệu này + thay tiêu chí `= 0` bằng tiêu chí đo được | Không | Chủ dự án chọn hướng |
| **PR1** | Test khoá hành vi hiện tại cho 20 route ở mục 4 (`tests/e2e/permission-unmatrixed.mjs`) | Không | Test xanh; cố tình nới một quyền thì test phải đỏ |
| **PR2** | `admin.js` qua `permissionMiddleware`; thêm module `admin` (read/write/apply) | Có | Hành vi 200/403 giữ nguyên; `list-unmatrixed-writes` giảm 7 |
| **PR3** | `ai.js` + `ai-assistant.js` (config/test/credential/backfill) vào module `ai` | Có | CEO/admin như cũ; PM/PMO/SITE không đổi với `/ask` |
| **PR4** | `erp.js`: sửa map `payment:read` thành action ghi đúng cho `profiles`/`webhooks` | Có | accounting không mất quyền đang dùng (hoặc chủ dự án chốt thu hẹp) |
| **PR5** | `jobs.js`: module `jobs` hoặc giữ `approval:write` + thêm scope | Có | retention/erp-push vẫn chỉ admin/CEO (+accounting) |
| **PR6** | Các nhóm còn lại: bim, holidays, manpower-plan, kpi-targets, notifications… | Có | Mỗi nhóm một commit nhỏ, test riêng |
| **PR7** | Chốt 9 route public: allowlist tường minh trong script + comment "public by design" | Không | Script không còn báo nhầm logout/ticket |

Thứ tự ưu tiên: `admin` → `ai` → `erp` → `jobs` → phần còn lại.

**Chốt 2026-12-07 (P3 = a + c):** bỏ tiêu chí "`list-unmatrixed-writes` = 0";
giữ 5 tiêu chí ở §9 và đi theo thứ tự nhóm nhạy cảm. **PR0, PR1 và PR2 đã xong** (2026-12-07): tài liệu này thay tiêu chí;
`tests/e2e/permission-matrix-baseline.mjs` + `fixtures/permission-baseline.json`
khoá **180 cặp** (20 route × 9 danh tính) với bằng chứng đỏ khi nới quyền;
`/api/admin` đã có module `admin` riêng trong `PERMISSION_MATRIX` (CEO read,
write=false; ADMIN bypass) và map route trong `permission-middleware.js` thay vì
mượn `audit`. Đo lại baseline: **180 PASS / 0 FAIL**. PR3 (`ai`) là việc kế tiếp.

---

## 9. Điều kiện nghiệm thu đề nghị

Thay vì "`list-unmatrixed-writes` = 0", dùng các tiêu chí sau:

1. **0 route ghi không có gate nào**, trừ allowlist tường minh: 6 route public
   (login, mfa/verify, refresh, SSO start/callback/mfa) và 3 route chỉ cần access
   token (logout, logout-all, stream ticket) — allowlist nằm trong script, có lý do
   ghi kèm.
2. **Mọi route ghi ngoài ma trận phải có test 200/403 theo role** (không chỉ đọc code).
3. **Không route nào chỉ có `requireRole` mà không có ma trận**, trừ `me.js`/
   `privacy.js` self-service và allowlist public.
4. `npm test` 14 suite xanh; mỗi PR mới thêm ít nhất một test `.mjs` chạy riêng được.
5. Mỗi PR phải chứng minh **không đổi kết quả 200/403** cho mọi role, trừ thay đổi
   được chủ dự án chốt và ghi trong PR.

---

## 10. Câu hỏi cần chủ dự án chốt

1. Chọn hướng nào: **A** (giữ, ghi rõ), **B** (vào hết), hay **C** (nhóm nhạy cảm trước)?
2. `CEO` có được giữ các quyền sau không, hay chỉ `admin`:
   - đặt lại mật khẩu user (`POST /api/admin/users/:id/reset-password`);
   - sửa hồ sơ user (`PATCH /api/admin/users/:id`);
   - cấu hình/kiểm tra SSO (`PUT|DELETE|POST /api/admin/sso*`);
   - chạy retention (xoá dữ liệu) và `erp-push`?
3. `accounting` có được tạo/xoá ERP profile và chạy webhook test không?
4. Các module mới (`ai`, `erp`, `jobs`, `admin`, `sso`) chỉ cần `all`/`false`, hay cần
   scope `own`/`assigned` như các module nghiệp vụ?
5. Có đồng ý thay tiêu chí "`list-unmatrixed-writes` = 0" bằng 5 tiêu chí ở mục 9
   không?
6. Có đồng ý thêm allowlist public vào script để `9 → 6` (hoặc 0 nếu tính cả
   `requireAuth` cấp block) và không còn báo nhầm không?

---

## 11. Lỗi đo được: CEO 403 trong namespace `/api/admin`

### Hiện tượng

`backend/src/routes/admin.js:13-14` mở cả router cho `requireRole('admin','ceo')`.
Nhưng CEO (`role='pmo'`, `is_ceo=1`) nhận **403** ở một số route ghi trong chính
router đó. Số liệu dưới đây lấy từ bảng đo thật của
`tests/e2e/permission-matrix-baseline.mjs` (khoá trong
`tests/e2e/fixtures/permission-baseline.json`):

| Route | admin | CEO | Ghi chú |
|---|---|---|---|
| `PATCH /api/admin/users/:id` | 200 | **200** | CEO đi qua `audit:read` |
| `POST /api/admin/users/:id/reset-password` | 200 | **403** | không rule nào khớp |
| `POST /api/admin/backups/run` | 201 | **201** | có rule riêng |
| `PUT /api/admin/sso` | 400 | **403** | admin 400 là validation của handler |
| `DELETE /api/admin/sso` | 200 | **403** | không rule nào khớp |
| `POST /api/admin/sso/test` | 400 | **403** | admin 400 là validation của handler |
| `POST /api/admin/dsr/:id/resolve` | 200 | **403** | không rule nào khớp |

Các `GET` trong cùng namespace (`/users`, `/backups`, `/sso`, `/dsr`,
`/production-readiness`, `/security-status`) **không nằm trong baseline**, nhưng
theo rule hiện tại chúng khớp `audit:read` nên CEO đi qua (suy từ code, chưa đo).

### Nguyên nhân gốc

1. `backend/src/lib/permission-middleware.js:255`:
   ```js
   { method: 'GET|PATCH', pattern: /^\/api\/admin\//, module: 'audit', action: 'read' },
   ```
   Chỉ phủ **GET|PATCH**. `POST|PUT|DELETE` trong `/api/admin/` không khớp rule nào
   (trừ `POST /api/admin/backups/run`, có rule riêng ở dòng 256) ⇒ rơi xuống nhánh
   fail-closed ở `permission-middleware.js:368` ⇒ **403 trước khi tới route**.

2. Vì sao middleware chạy dù `admin.js` không hề gọi nó: `paymentRouter` được mount
   tại `/api` (`backend/src/index.js:228`) và có `router.use(permissionMiddleware)`
   (`backend/src/routes/payment.js:26`). Mount `/api/admin` đứng **sau** ở
   `index.js:240`, nên mọi request `/api/admin/*` đi qua middleware của
   `paymentRouter` trước. Đây là lý do route-level `requireRole('admin','ceo')` ở
   `admin.js` trở thành **mã chết** cho các method không có rule.

3. Ma trận của CEO (`backend/src/lib/permissions.js:152-156`):
   `master_data: read all, write false`; `directive: read all, write all`;
   `audit: read all, write false`. Rule admin đang dùng `audit:read`, nên CEO
   **đọc** được mọi thứ trong namespace và **ghi** chỉ được khi rule tình cờ phủ.

### Vì sao là lỗi, không phải thiết kế

- Cùng một user, cùng một tài nguyên: `PATCH /api/admin/users/:id` được nhưng
  `POST /api/admin/users/:id/reset-password` bị chặn. Không có chính sách nào nói
  "sửa department thì được, đặt lại mật khẩu thì không".
- `admin.js` nói CEO được; middleware nói CEO không; quyết định solo mục 8
  (`docs/DATA_DECISIONS_REQUIRED.md`: "CEO chỉ xem + directive") lại nói CEO không
  nên ghi gì ngoài directive. **Ba nguồn mâu thuẫn nhau**, và không nguồn nào thắng
  một cách có chủ đích.
- Đây đúng lớp lỗi đã ghi trong chính `permission-middleware.js` (comment
  `deadline-replan`: route-level guard bị middleware chặn trước nên "guard ở route
  là mã chết", CEO luôn 403 dù thiết kế cho phép).

### Hai cách sửa

#### (a) Nới rule middleware cho đủ method

Đổi dòng 255 thành `GET|PATCH|POST|PUT|DELETE` (giữ `audit:read`), hoặc tách rule
đọc/ghi riêng.

**Hệ quả quyền:** route gate `admin|ceo` trong `admin.js` trở thành chuẩn. CEO làm
được mọi thứ `admin.js` đang cho phép: reset mật khẩu, sửa user, cấu hình/kiểm tra
SSO, resolve DSR (backup đã được từ trước). CEO **không** tự động có thêm quyền
ngoài `admin.js` vì route gate vẫn chạy sau middleware.

**Lưu ý ngữ nghĩa:** giữ `audit:read` nghĩa là các thao tác **ghi** vẫn được kiểm
như **đọc**. Nếu muốn chặt hơn, tách `POST|PUT|DELETE` sang `audit:write`; khi đó
CEO (`audit.write=false`) vẫn 403 và cách (a) không giải quyết hiện tượng.

**Việc phải làm:** sửa 1 dòng middleware + cập nhật 5 mục `ceo` trong
`fixtures/permission-baseline.json` (từ 403 sang mã handler thật) + test 200/403
cho từng route.

#### (b) Giữ fail-closed, sửa route gate cho khớp "CEO chỉ xem + directive"

Bỏ `ceo` khỏi các route **ghi** trong `admin.js` (dùng `requireRole('admin')` cho
write, giữ `admin|ceo` cho read), và ghi rõ trong tài liệu nghiệp vụ: CEO không
reset mật khẩu, không cấu hình SSO, không resolve DSR.

**Hệ quả quyền:** CEO giữ toàn bộ `GET`. Route ghi `PATCH /api/admin/users/:id`
**đổi hành vi** thành 403 (200 → 403). `POST /api/admin/backups/run` **giữ 201**
theo P2 = a vì backup là vận hành, không sửa dữ liệu nghiệp vụ. Năm route đang
403 giữ nguyên 403. Muốn CEO vẫn xem backup thì `GET /api/admin/backups` vẫn mở.

**Việc phải làm:** sửa route gate trong `admin.js` + cập nhật 2 mục `ceo` trong
baseline (200/201 → 403) + test khẳng định CEO chỉ đọc.

### Kết quả chốt (2026-12-07)

Chủ dự án chọn **(b)**, kèm P2 = **a** (CEO vẫn chạy backup thủ công). Đã sửa
`backend/src/routes/admin.js`: `router.use` chỉ cho `ceo` đi qua `GET` và
`POST /backups/run`; mọi method ghi khác dùng `requireRole('admin')`. Middleware
vẫn fail-closed nên route gate không còn là mã chết.

Đo lại bằng `tests/e2e/permission-matrix-baseline.mjs`: **180 PASS / 0 FAIL**.
Baseline đổi đúng một mục: `admin-users-patch` của `ceo` từ `200` → `403`.
`admin-backups-run` giữ `201` theo P2 = a; 5 route còn lại (reset-password, SSO
put/test/delete, DSR resolve) giữ `403`.

Hệ quả nghiệp vụ đã chốt: **CEO không** reset mật khẩu, không sửa hồ sơ user,
không cấu hình/kiểm tra SSO, không resolve DSR. CEO **vẫn** xem danh sách, xem
backup, chạy backup thủ công, xem readiness/security-status.

### Câu hỏi chủ dự án phải trả lời trước khi chọn (đã trả lời)

1. CEO có được **reset mật khẩu** user khác không?
2. CEO có được **sửa hồ sơ user** (`PATCH department`) không? (hiện được)
3. CEO có được **cấu hình/kiểm tra SSO** không?
4. CEO có được **resolve DSR** (yêu cầu dữ liệu cá nhân) không?
5. CEO có được **chạy backup thủ công** không? (hiện được)
6. CEO có được **chạy retention** (xoá dữ liệu) và **erp-push** không?
   Đo ngoài `admin.js`: retention CEO hiện **200**, erp-push CEO hiện **403**
   (rule `payment:write`).
7. Nếu chọn (a): chấp nhận gate ghi bằng `audit:read`, hay muốn tách
   `audit:write` để CEO chỉ đọc?

### Ràng buộc với test baseline

`tests/e2e/permission-baseline.json` **đang khoá hành vi hiện tại** (5 route CEO
403, PATCH 200, backups 201). Vì vậy:

- chọn **(a)** ⇒ phải cập nhật baseline cùng lúc với middleware, nếu không bài test
  sẽ đỏ đúng chỗ đã sửa;
- chọn **(b)** ⇒ phải cập nhật baseline cho `PATCH` và `backups`;
- chọn **giữ nguyên** ⇒ không sửa gì, nhưng ghi rõ 403 là hành vi được chốt.
