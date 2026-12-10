# Bản đồ khoảng cách production

**Đo lúc:** 2026-12-10 · **Nhánh:** `redesign/core-clean` · **HEAD khi viết:** `7e367b1`
(các tài liệu readiness cũ ghi `abe6111`; số đo trong chúng là của HEAD đó, không phải HEAD này)
**Phạm vi:** chỉ đọc mã, chạy script kiểm tra tĩnh và đo đếm. Không migrate, không restore,
không start/stop dịch vụ, không chạm database `pmo`, không gọi cổng `3000`.
**Nguồn sự thật về nghiệm thu:** `docs/ACCEPTANCE_STATUS_VI.md` (ba tầng A/B/C). Tài liệu này
chỉ là bản đồ kỹ thuật, không thay đổi trạng thái nghiệm thu nào.

Quy ước trạng thái trong bảng A:

| Mã | Nghĩa |
|---|---|
| `PASS` | Có bằng chứng chạy được hoặc code + bài kiểm tự động chứng minh, ghi rõ nguồn. |
| `FAIL` | Đo được là hỏng/chưa đáp ứng trên môi trường vận hành. |
| `CHƯA ĐO` | Chỉ đọc mã thấy đường đi, chưa có receipt chạy thật trên HEAD này. |

---

## 0. Số đo hôm nay

| Lệnh | Kết quả | Ngày |
|---|---|---|
| `git ls-files \| wc -l` | **1713** file | 2026-12-10 |
| `find tests/e2e -name '*.mjs' \| wc -l` | **385** file | 2026-12-10 |
| `ls backend/drizzle/*.sql \| wc -l` | **97** file SQL, **84** mục có rank trong `backend/src/db/migrate.js:orderedMigrationFiles` (mới nhất `9999ce_rfi_drawing_register.sql`, rank 84) | 2026-12-10 |
| `node scripts/check-e2e-manifest.mjs` | `OK files=374 ci=14 release=65 all=365 acceptance=6 helpers=3 skip=0` (exit 0) | 2026-12-10 |
| `node scripts/check-test-targets.mjs` | `SUMMARY files=520 violations=0` (exit 0) | 2026-12-10 |
| `node scripts/check-api-contracts.mjs` | `OK total=215 dynamic=160 unparsed=0` (exit 0) | 2026-12-10 |
| `node scripts/check-5xx-bodies.mjs` | `233` chỗ trả 5xx không nội suy `.message` (exit 0) | 2026-12-10 |
| `node scripts/check-source-selection.mjs` | 0 `detected.*` ngoài allowlist, 0 tên bảng nguồn ngoài allowlist (exit 0) | 2026-12-10 |
| 6 script i18n (`check-i18n`, `-module-scope`, `-hardcoded-labels`, `-i18n-keys`, `-i18n-shadow`) | parity VI/EN **3259/3259**, 0 chuỗi cứng trong JSX, **2145** khoá `t()` đủ hai ngữ (exit 0) | 2026-12-10 |
| `node scripts/check-docs-status.mjs` | `PASS — 87 file đã quét` (exit 0) | 2026-12-10 |
| `node scripts/with-test-db.mjs --task T43 -- node tests/e2e/port-isolation.mjs` | **3/3 PASS** — hai `scratch()` song song nhận hai cổng khác nhau, `--http-port` ghim cứng vẫn fail ngay khi bận, cổng cấm 3000 vẫn bị từ chối | 2026-12-10 |
| `node scripts/with-test-db.mjs --task T99 -- node scripts/run-all-e2e.mjs --group=everything` | **364 PASS · 0 FAIL · 0 BLOCKED · 4 bỏ qua/helper** — lần đầu bộ đầy đủ xanh trọn trên HEAD | 2026-12-10 |
| `curl http://127.0.0.1:3000/api/ready` (server vận hành) | **200** — đã migrate 7 migration `9999cc`–`9999ci` ngày 2026-12-10 (backup `data/backups/pmo-pre-migrate-20261210-p0.dump`, sha256 `595059b8…93f593`), ledger **103** file (105 dòng gồm 2 dòng lịch sử adoption). Số **200 / 94 migration** là của đợt 11:13 khi còn 94 file (backup `data/backups/pmo-pre-migrate-20261210-111325.dump`, sha256 `3831c397…92f59`) | 2026-12-10 |
| `node scripts/check-dead-assets.mjs` | `OK files=1064 no consumers for frontend/src/index.css, frontend/src/App.css; documented components present` (exit 0) | 2026-12-07 |
| `node scripts/list-unmatrixed-writes.mjs` | exit 0; nhiều route ghi có `matrix(router.use)` nhưng thiếu role từng route; `Can ra them (that su khong gate)` = **9** route, đều là login/refresh/SSO/stream ticket công khai | 2026-12-07 |
| `stat -c '%a %n' deploy/single-machine/pmo.env` | `600`; `git check-ignore` xác nhận bị bỏ qua (`.gitignore:85`) | 2026-12-07 |

**SKIP có lý do (không tính PASS):**

- Restore drill lần này, TLS handshake, Docker build/fresh boot, cảnh báo thật, đo tải nhiều người
  dùng — **SKIP**: cần môi trường/quyền không có trên máy này (xem
  `docs/PRODUCTION_READINESS_VI.md:372-381`). Diễn tập `pg_restore` đã có receipt 2026-12-07;
  chưa có lịch định kỳ.
- SSO end-to-end với IdP thật — **SKIP**: repo chỉ có bài với provider giả lập; chưa có IdP.
- `flush` `beforeunload` trong Chromium — **SKIP**: hành vi trình duyệt không mô phỏng được
  đáng tin trong Playwright headless; đường an toàn (outbox + báo "chưa gửi") đã có bài kiểm.

Ghi chú: mục "10 migration vận hành chưa áp dụng" trong các tài liệu readiness cũ đã lỗi thời —
đợt 11:13 đo ledger **94** file, `/api/ready` **200**; đợt 2026-12-10 migrate
`9999cc`–`9999ck`, ledger **103** file, `/api/ready` **200**.

### 0.1 Đợt 2026-12-09 → 12-10 (bất biến theo miền, không patch call site)

Bốn nhóm, mỗi nhóm có bài kiểm **đỏ được** trên code cũ:

| Nhóm | Bất biến | Bài kiểm |
|---|---|---|
| **WP4 — mua hàng/kho** | `po_value` bỏ DRAFT/CANCELLED; lead time tính `CLOSED` + `AT TIME ZONE`; `received_qty`/`remaining_qty` cùng một phép cộng; kho `INACTIVE` không nhận hàng (`WAREHOUSE_INACTIVE`); nghiệm thu `FAILED` sinh NCR (`NCR_EXISTS_FOR_INSPECTION`); không thêm dòng vào báo cáo ngày đã duyệt (`ENTRY_IN_APPROVED_REPORT`, khoá `FOR UPDATE`); duyệt/từ chối đua nhau không lật trạng thái; huỷ PO trả MR về `APPROVED` khi không còn PO sống. | `tests/e2e/procurement-invariants.mjs` (17+ khẳng định) |
| **WP9 — tiền và thời gian** | Cộng tiền/khối lượng bằng **micro nguyên** (`toMicros`/`fromMicros`/`quantize4`), làm tròn 4 chữ số **trước** khi kiểm `>0`/trần; `payments.paid_at` là `timestamptz` (`9999by`, backfill `AT TIME ZONE 'UTC'`); "hôm nay" của nghiệp vụ là `BUSINESS_TODAY_SQL` / `businessToday()` ở `Asia/Ho_Chi_Minh`, không phải `CURRENT_DATE` của session. | `money-precision.mjs`, `paid-at-tz.mjs` (TZ=Asia/Ho_Chi_Minh), `business-today.mjs` |
| **UI-H — phân trang thật** | MasterData, Notifications, Quality, Procurement, ProjectHistory đọc `X-Total-Count` và phân trang **phía server**; `TablePagination` mang `data-testid` để bài kiểm bám. Trước đó màn coi trang đầu là toàn bộ danh sách. | `settings-hub.mjs`, `data-catalog.mjs`, `quality-ui.mjs`, `procurement-ui.mjs`, `phase2-history.mjs` |
| **CI-1 — cô lập cổng** | Cổng HTTP của bài e2e là **cổng cơ sở**: `support/scratch.mjs` giữ cổng trống bằng listener thật, dời tối đa 200 cổng, retry bind 12 lần. Hai phiên chạy cùng một bài không còn `PORT_BUSY`; `--http-port` của `with-test-db` vẫn ghim cứng. | `port-isolation.mjs` **3/3**; đo: hai `quality.mjs` song song cùng PASS |

---

## A. Bảng "quyết định production"

Mỗi dòng là một điều kiện mà nếu sai thì production không chạy được (hoặc chạy sai mà trông như đang chạy).

| # | Hạng mục | Nơi quyết định (file:dòng) | Trạng thái đo được | Cơ sở đo | Điều kiện đạt |
|---|---|---|---|---|---|
| 1 | **Boot + env guard** | `backend/src/index.js:10-12` (`dotenv`, `assertDeploymentConfig` khi production); `backend/src/lib/deployment-checks.js:1-4` (JWT ≥32, AI mock tắt, free-only, key AI hoặc `AI_MODEL_OFF=1`) | `CHƯA ĐO` | đọc mã | Server boot được với env production thật và không ném `Unsafe deployment configuration` |
| 2 | **Migrate + ledger** | `backend/src/db/migrate.js:24-92`; ledger `schema_migrations` `:43-47`; checksum drift `:79-82`; thứ tự rank `orderedMigrationFiles`; `backend/src/db/init.js:14-23` | `PASS` (2026-12-10 08:29; migrate `9999cc`–`9999ci` cùng ngày) | `node backend/src/db/init.js` với env `deploy/single-machine/pmo.env`: đợt 08:29 `Applied 9999bx, 9999by`; đợt 2026-12-10 `7 applied, 94 already applied (101 files)`, backup `data/backups/pmo-pre-migrate-20261210-p0.dump` (sha256 `595059b8…93f593`); `/api/ready` **200** | `/api/ready` báo `pending: []`, `drift: []`; ledger đủ **103** file / rank 90 |
| 3 | **Bootstrap tenant/admin/sequence/backup grant** | `backend/src/db/init.js:50-64` (GRANT cho `pmo_backup`), `:97-148` (một tenant + một admin, không dữ liệu mẫu), `:165-213` (sequence chỉ đẩy lên, tính cả mốc `audit_log`) | `PASS` (đọc mã) | code idempotent; `scripts/check-id-reuse.mjs` được `install.sh` gọi trước khi mở dịch vụ | Chạy `node backend/src/db/init.js` trên DB sạch ra tenant + admin; `check-id-reuse.mjs` không cảnh báo |
| 4 | **`/api/health` (liveness)** | `backend/src/index.js:150-158` | `PASS` | cố ý không chạm DB; dùng để biết tiến trình sống | Không dùng để kết luận "sẵn sàng" |
| 5 | **`/api/ready` (readiness)** | `backend/src/index.js:160-195`; `backend/src/db/migration-status.js:9-31` | `PASS` (2026-12-07 04:50) | `curl` → **HTTP 200**, body `{"status":"ok","db":{"ok":true,"latency_ms":6}}` | HTTP **200**, `status: ok`, `pending: []`, `drift: []` |
| 6 | **RLS + app role vs owner pool** | `backend/src/db/index.js:95-127` (thứ tự `APP_DATABASE_URL` → `APP_DB_USER` → owner), `:152-166` (hai pool), `:200-213` (SET tenant GUC mỗi checkout); `backend/src/lib/tenant.js:32-42`; `backend/drizzle/9999b_tenant_rls.sql:1-20`; `backend/drizzle/9999h_app_role.sql:1-50`; `backend/drizzle/9999as_rls_hatch_helpers.sql:1-30`; `backend/src/lib/production-readiness.js:97-112` | `CHƯA ĐO` (cấu hình production) | `deploy/single-machine/pmo.env` có `APP_DB_USER=pmo_app`; check `least_privilege` kiểm `rolsuper`/`rolbypassrls` thật | `current_user` của pool request là role non-superuser, non-BYPASSRLS; policy dùng `app_tenant_unset() OR tenant_id = app_current_tenant()` |
| 7 | **Auth: access + refresh xoay** | `backend/src/lib/auth.js:16` (`ACCESS_TTL_SEC`), `:21-33`, `:58-91` (`rotateRefresh`, `detectRefreshReuse`), `:156-178`; `backend/src/routes/auth.js:72,134,141,151`; migration `9999aq_refresh_token_family.sql`, `9999ar_refresh_family_index.sql` | `CHƯA ĐO` trên HEAD | đọc mã; `test:security` có bài refresh-reuse (`package.json:35`) | Reuse token bị thu hồi cả family; hai tab trong grace 10s không bị đăng xuất |
| 8 | **MFA** | `backend/src/lib/mfa.js:1-5` (TOTP thuần, không import DB); `backend/src/routes/auth.js:8,105`; cột `9999u_mfa.sql` | `CHƯA ĐO` | `production-readiness.js:102` bắt admin/CEO phải có MFA | Admin/CEO `mfa_enabled`; login trả `MFA_REQUIRED` rồi `/mfa/verify` cấp token |
| 9 | **SSE ticket** | `backend/src/routes/stream.js:19-62`; `backend/src/lib/auth.js:180-215`; mount trước mọi router `/api` khác `backend/src/index.js:203` | `CHƯA ĐO` trên HEAD | đọc mã; vé 45s, một lần, qua `auth_revoked_jti` | `?token=` bị 401; `POST /api/stream/ticket` cấp vé; vé dùng lại bị từ chối |
| 10 | **Backup (`pg_dump`)** | `backend/src/lib/backup.js:46-84` (dùng `BACKUP_DATABASE_URL`, mật khẩu trong env con không argv); `backend/src/routes/admin.js:98-110`; `deploy/production/00-backup-role.sh`; `backend/src/db/init.js:50-64` | `CHƯA ĐO` | đọc mã; role `pmo_backup` cần `BYPASSRLS` + `SELECT` bảng/sequence | `POST /api/admin/backups/run` ra file `.dump`; dump không rỗng; `pmo_backup` đọc được mọi bảng mới |
| 11 | **Restore** | `scripts/backup-restore.mjs` (dump nguồn → restore DB tạm → so hash → drop); điều kiện receipt ở `docs/PRODUCTION_READINESS_VI.md:251-266` | `PASS` cho dump 2026-12-07 | Diễn tập thật trên `pmo-pre-migrate-20261207-044856.dump`: **94 bảng, 46.255 dòng, 0 bảng lệch hash**, DB tạm đã drop. Chưa có receipt cho dump production do `pg_dump` của role `pmo_backup`… (đã kiểm role đọc đủ 94 bảng) | JSON `status: PASS`, `restore_verified: true`, `scratch_dropped: true`, `sha256` |
| 12 | **Storage/uploads** | `backend/src/lib/storage.js:32-69` (local), `:98-188` (S3), `:190-205` (driver); `backend/src/lib/production-readiness.js:21-38` (`uploads_volume`) | `FAIL` (volume) | `deploy/single-machine/install.sh` in ra "mục readiness `uploads_volume` đang đỏ"; máy chỉ có một filesystem | `UPLOADS_DIR` là mount point riêng (hoặc `STORAGE_DRIVER=s3`), và file upload còn nguyên sau khi thay image |
| 13 | **Cron/jobs + tenant scope** | `backend/src/routes/jobs.js:363-447` (escalation, digest, retention); `:89-97` (mọi `SELECT users` của cron phải khoá `tenant_id`); `backend/src/lib/ai/answer-jobs.js:20-38` (dispatcher đọc tenant id rồi `runWithTenant`); `backend/src/index.js:331` | `CHƯA ĐO` | đọc mã; bài `cron-tenant-scope.mjs` là lớp kiểm tương ứng | Cron chạy ngoài request không ghi/đọc chéo tenant; digest chỉ đánh dấu ngày khi mọi tenant thành công |
| 14 | **AI credentials + chính sách dữ liệu** | `backend/src/lib/ai/credentials.js:1-15` (key tenant mã hoá, fallback env); `backend/src/routes/ai.js:28`; `9999bg_tenant_ai_credentials.sql`; quyết định P7: `docs/DECISION_SHEET_VI.md:22,111-119` | `CHƯA ĐẠT` (chính sách) | P7 = b đã chốt nhưng cần văn bản ký chính thức + điều kiện ẩn danh (`docs/PRODUCTION_READINESS_VI.md:303-321`) | Có văn bản ký; key không bao giờ trả về API; endpoint miễn phí được phép nhận loại dữ liệu nào |
| 15 | **TLS / reverse proxy** | `backend/src/index.js:126-128` (`TRUST_PROXY` đúng số hop), `:133-142` (HSTS chỉ khi https); `DOCKER.md:104,152` | `FAIL`/`CHƯA CHẠY` | `docs/PRODUCTION_READINESS_VI.md:83`: không có proxy/TLS trong `deploy/`; server nghe HTTP | HTTPS thật ở proxy; `TRUST_PROXY` = đúng số hop; `/api/ready` 200 qua HTTPS |
| 16 | **Deploy một máy (systemd, pmo.env, install.sh)** | `deploy/single-machine/install.sh` (sinh secret, `chmod 600`, gọi `init.js`, build, cài user unit); `pmo-api.service` (`Requires=pmo-db.service`, `EnvironmentFile=pmo.env`); `pmo-db.service`; `pmo-watchdog.timer:OnUnitActiveSec=45s` | `CHƯA ĐO` (cấu hình hiện tại) | `pmo.env` tồn tại quyền `600`, untracked; `PRODUCTION_ENFORCE_READINESS=0` (`install.sh` ghi chú còn 3 mục readiness đỏ) | `PRODUCTION_ENFORCE_READINESS=1` bật được, tức checklist thành rào chắn boot thật |
| 17 | **Gate CI** | `package.json:20` (`test` qua `with-test-db`), `:26` (`test:all`), `:35` (`test:security`), `:39` (`audit:schema`); `scripts/run-ci-suites.mjs:7` (14 suite); `tests/tools/schema-audit.mjs`; `scripts/with-test-db.mjs:1-60` (scratch DB, từ chối `pmo`/`:3000`) | `PASS` theo tài liệu | `docs/ACCEPTANCE_STATUS_VI.md:57`: 14 suite CI; chưa chạy lại đợt này | `npm test` 14/14 trên HEAD; `test:security` xanh; `schema-audit` xanh với target DB tường minh |

**Đọc bảng A:** 1 mục `PASS` chắc chắn (health), 1 mục `PASS` theo tài liệu (CI), 1 mục `FAIL`
vận hành (migrate/ready), 2 mục `FAIL` cấu hình (volume, TLS), phần còn lại `CHƯA ĐO` vì không
có receipt chạy thật trên HEAD này. Không mục nào được nâng trạng thái bằng lời giải thích.

---

## B. Chặn production hiện tại, xếp theo rủi ro

Thứ tự ưu tiên: **dữ liệu > bảo mật > vận hành > hiển thị**.

| Hạng | Chặn | Bằng chứng | Vì sao hạng này |
|---|---|---|---|
| 1 | ~~Mười migration vận hành chưa áp dụng ⇒ `/api/ready` 503~~ **ĐÃ ĐÓNG 2026-12-07 04:50** | `/api/ready` **200**; `init.js` applied 10/85 (2026-12-07, khi còn 85 file); backup + restore drill PASS (`docs/PRODUCTION_READINESS_VI.md`) | Schema vận hành thiếu bảng/cột của submittals v2, thi công, mua hàng, QA, nhập liệu hiện trường, approval engine. Code mới chạy trên schema cũ = lỗi dữ liệu. Đây là chặn số một. |
| 2 | **Dữ liệu nạp vào bảng legacy không hiện ở màn v2** | `docs/BACKLOG_PRODUCT_VI.md:790-835`; `backend/src/services/ingest/shop_drawing.js:224`; `backend/src/services/ingest/project_level.js:93` | Dữ liệu không mất nhưng người dùng không thấy hồ sơ mình vừa nạp, và luồng duyệt v2 không chạm tới. Rủi ro dữ liệu/niềm tin cao hơn lỗi giao diện. |
| 3 | **Chưa có TLS và secret nằm trong `pmo.env`** | `docs/PRODUCTION_READINESS_VI.md:83,103-104,236-249`; `backend/src/index.js:126-142`; `deploy/single-machine/pmo.env` (untracked, 600) | Token/session đi qua HTTP nếu mở ra ngoài mạng nội bộ; file env cục bộ không phải secret manager, không version/rotate. |
| 4 | ~~Chưa diễn tập restore~~ **ĐÃ DIỄN TẬP 2026-12-07** (dump 21,6 MB → 94 bảng, 46.255 dòng, 0 lệch) | `docs/PRODUCTION_READINESS_VI.md` §"Đo lại sau khi migrate" | `pg_dump` thành công không chứng minh restore được. Backup không restore được là mất dữ liệu thật. |
| 5 | **Cảnh báo mới ở mức ghi log** | `docs/PRODUCTION_READINESS_VI.md:268-289`; `deploy/single-machine/pmo-watchdog.timer` (45s) | Watchdog tự phục hồi DB nhưng không có kênh báo người. Sự cố 12 giờ im lặng đã xảy ra thật. |
| 6 | **`PRODUCTION_ENFORCE_READINESS=0`** | `deploy/single-machine/pmo.env`; `backend/src/index.js:90-95`; `deploy/single-machine/install.sh` (ghi chú 3 mục đỏ) | Checklist chưa phải rào chắn boot. Bật cờ khi còn mục đỏ thì server từ chối chạy — đó là mục tiêu, nhưng phải đóng các mục đỏ trước. |
| 7 | **Chưa có văn bản ký cho dữ liệu gửi endpoint AI miễn phí** | `docs/DECISION_SHEET_VI.md:22,111-119`; `docs/PRODUCTION_READINESS_VI.md:303-321` | Tầng quyết định, không phải kỹ thuật. P7 = b đã chốt nhưng thiếu chữ ký và điều kiện ẩn danh. |
| 8 | **UAT Pha 10 chưa ký** | `docs/ACCEPTANCE_STATUS_VI.md:38,53-59`; `docs/UAT_PHASE10_VI.md` | Tầng B độc lập với production. Không suy `SIGNED` từ test tự động. |
| 9 | **Bộ e2e đầy đủ còn đỏ** | `docs/PRODUCT_AUDIT_2026-12.md:104-115`; `docs/BACKLOG_PRODUCT_VI.md:839-881` | Tín hiệu kiểm thử bị nhiễu: 51 file đỏ vì lý do lịch sử, không phải lỗi sản phẩm. Không chặn production nhưng làm mất khả năng phân biệt lỗi thật. |
| 10 | **Tài liệu trùng/lỗi thời** | xem mục C đợt 3 | Hiển thị/tri thức vận hành. Nguy hiểm khi người vận hành đọc bản cũ và tin số cũ. |

---

## C. Kiểm kê loại bỏ

Quy ước mỗi dòng: **đường dẫn · bằng chứng 0 caller · rủi ro nếu xoá · đề xuất**.
Tất cả đo 2026-12-07.

### Đợt 1 — an toàn xoá ngay (có guard hoặc 0 tham chiếu)

| Đường dẫn | Bằng chứng | Rủi ro nếu xoá | Đề xuất |
|---|---|---|---|
| `frontend/src/index.css`, `frontend/src/App.css` | `node scripts/check-dead-assets.mjs` → `OK files=1064 no consumers …`; `rg 'index\.css\|App\.css' frontend/src frontend/index.html` → 0 dòng | Không. Guard đã chứng minh trước khi xoá (đúng thiết kế `scripts/check-dead-assets.mjs`) | **XOÁ** - ✅ đã xoá 2026-12-07 (commit `048bcbf`) (hai file đã không còn trong worktree) |
| `scripts/summarize-role-state-verification.mjs` | `rg 'summarize-role-state-verification' .` → 0 dòng (không package.json, docs, test, script nào gọi) | Mất một công cụ thu thập bằng chứng dùng một lần; không có pipeline nào phụ thuộc | **XOÁ** (hoặc chuyển vào kho lưu trữ ngoài repo) - ✅ đã xoá 2026-12-07 (commit `048bcbf`) |
| Thư mục rỗng `scripts/archive/` | `find scripts/archive -maxdepth 2` chỉ in chính nó; git không track thư mục rỗng | Không | **XOÁ** (chỉ cục bộ, không đụng git) - ✅ đã xoá 2026-12-07 (commit `048bcbf`) |
| Dòng `CLEANUP_DEMO=` trong `deploy/single-machine/pmo.env` | `rg CLEANUP_DEMO backend/src frontend/src scripts deploy package.json` → 0 chỗ đọc mã | Không. Biến không ai đọc chỉ gây hiểu nhầm là có tính năng | **XOÁ** — ✅ đã xoá 2026-12-07 khỏi `deploy/single-machine/pmo.env` (file untracked, quyền `600` giữ nguyên) |
| 27 export "chết hoàn toàn" (không xuất hiện ở bất kỳ file nào khác, kể cả nội bộ file định nghĩa) — xem bảng dưới | Script quét export toàn repo: `TRULY DEAD (27)`; mẫu `rg normalizeCell .` chỉ ra đúng dòng định nghĩa `backend/src/lib/excel.js:21` | Thấp. Không có caller tĩnh nào; chỉ rủi ro nếu có truy cập động kiểu `obj[computedName]` mà grep không thấy | **XOÁ sau khi `node --check` + chạy `npm test`** - ✅ đã xoá 2026-12-07 (commit `048bcbf`) (`node --check`, lint, 14/14 suite CI trên scratch DB đều xanh) |

27 export chết hoàn toàn (đo 2026-12-07) - ✅ đã xoá 2026-12-07 (commit `048bcbf`):

| File | Export | File | Export |
|---|---|---|---|
| `backend/src/db/audit.js` | `diffFields` | `backend/src/lib/progress.js` | `WEIGHT_BASES` |
| `backend/src/lib/approvals.js` | `INSTANCE_STATUSES` | `backend/src/lib/shop-presentation.js` | `shopReviewBacklog` |
| `backend/src/lib/entitlements.js` | `entitlementsDegradedSince` | `backend/src/lib/storage.js` | `removeFile` |
| `backend/src/lib/excel.js` | `isError`, `normalizeCell`, `splitBilingual`, `renumber` | `backend/src/lib/submittals.js` | `SUBMITTAL_STATUSES` |
| `backend/src/lib/pillar-gates.js` | `LAYER_OF` | `backend/src/lib/upload-access.js` | `requireUploadAccess` |
| `backend/src/lib/validation.js` | `computeSlaDeadline`, `hasPermission` | `backend/src/services/export.js` | `exportDailyReport`, `exportConstructionSchedule`, `exportShopDrawings` |
| `backend/src/services/ingest/index.js` | `ingestProjectLevelFile` | `backend/src/services/ingest/payment_ar.js` | `ingestPaymentAR` |
| `scripts/lib/psql.mjs` | `psqlFile`, `psqlCopy` | `frontend/src/api/index.js` | `API_BASE` |
| `frontend/src/constants.js` | `WORKFLOW_COLORS` (+ 3 hằng mồ côi sau khi xoá: `WORKFLOW`, `MASTER`, `ROLES`) | `frontend/src/field/outbox.js` | `outboxStats` |
| `frontend/src/hq/ai-guidance.js` | `askTips` | `frontend/src/i18n/index.js` | `dictKeys` |

Ghi chú kèm bằng chứng: `backend/src/lib/storage.js:218-220` từng ghi comment
"`removeFile` … xem `routes/daily.js`", nhưng `rg removeFile backend/src` chỉ thấy đúng dòng
định nghĩa `:221`. Comment đó đã lỗi thời; ✅ 2026-12-07 đã xoá cả hàm lẫn comment sai (commit `048bcbf`).

### Đợt 2 — phải migrate caller trước

| Đường dẫn/nhóm | Bằng chứng | Rủi ro nếu xoá | Đề xuất |
|---|---|---|---|
| 63 export chỉ test gọi | Script quét export: `TEST-ONLY (63)`, ví dụ `backend/src/db/index.js :: convertSql (test refs 5)`, `backend/src/lib/storage.js :: getFilePath (test refs 7)`, `tests/e2e/lib.mjs :: loginAs (test refs 109)` | Xoá sẽ làm đỏ test đang dùng chính nó để kiểm hành vi khác | **GIỮ tới khi** test tương ứng đổi sang API công khai, hoặc ghi rõ là seam có chủ đích |
| 34 file e2e gọi endpoint đã nghỉ hưu | `rg -l "shop-drawings\|material-submittals\|construction-schedule\|daily-progress" tests/e2e` → **34** file; ví dụ nhóm trong `docs/BACKLOG_PRODUCT_VI.md:848-852` nhận HTTP **410 `GONE`** | Bỏ phủ của luồng cũ trước khi có bài v2 thay thế | **MIGRATE sang API v2**, chỉ xoá khi có bài v2 phủ cùng hành vi (B16) |
| 5 file e2e đọc file UI đã xoá | `rg -l "ShopList\.jsx\|Materials\.jsx\|DailyProgress\.jsx" tests/e2e` → 5 (`remediation-T09/T32/T33/T35`, `legacy-retire`) | Mất phủ của chính hành vi retire hợp lệ | **MIGRATE**: kiểm màn đích v2 thay vì đọc source cũ (trừ `legacy-retire.mjs` có thể là bài cố ý kiểm 410) |
| 13 file e2e giả định dữ liệu PILOT/BTE | `rg -l "PILOT" tests/e2e` → 13 | Đỏ vĩnh viễn trên DB sạch | **MIGRATE** sang `tests/tools/fixture-data.mjs` (tự dựng tenant/dự án) |
| 8 file `tests/e2e/demo-*.mjs` | `ls tests/e2e/demo-*.mjs` → 8 | Phụ thuộc dữ liệu không còn trong repo | **CẦN CHỦ DỰ ÁN QUYẾT** từng file: có còn giá trị kiểm hành vi không |
| Bảng legacy `shop_drawings`, `materials`, `construction_schedule_items`, `daily_work_items` | `docs/BACKLOG_PRODUCT_VI.md:790-835`; ingest vẫn ghi bảng legacy; `scripts/migrate-legacy-v2.mjs` là cầu nối | Xoá bảng khi ingest còn ghi = mất dữ liệu thật | **GIỮ tới khi** B15 chọn hướng và `migrate-legacy-v2 --apply` đã chạy có kiểm đếm |
| Route legacy còn mount (`backend/src/routes/shop.js`, `material-submittals.js`, `materials.js`) | `backend/src/lib/retired.js:8`; mỗi route `router.use(retiredRoute(...))` trả 410 kèm `replacement` | Xoá router sẽ đổi 410 thành 404, mất thông tin chuyển hướng cho client cũ | **GIỮ** tới khi frontend và test không còn gọi; caller hiện tại xem mục D ưu tiên 2 |

### Đợt 3 — cần chủ dự án quyết

| Đường dẫn/nhóm | Bằng chứng | Rủi ro nếu xoá | Đề xuất |
|---|---|---|---|
| `frontend/src/components/CursorTooltip.jsx` | Không file nào import (quét component: `UNIMPORTED`); nhưng `scripts/check-dead-assets.mjs` xếp vào `KEEP` (component đã tài liệu hoá) | Có thể là component dự phòng cho tính năng sắp làm; xoá là mất thứ đã cố ý giữ | **CẦN CHỦ DỰ ÁN QUYẾT** (giữ thì nên có ghi chú lý do; xoá thì bỏ khỏi KEEP) |
| 6 fixture trong `tests/e2e/fixtures/` | Số tham chiếu: `phase3-resources.mjs` 1, `phase6-scale.mjs` 3, `permission-baseline.json` 3, `phase1-metric-oracle.sql` 2, `phase3-schedule.mjs` 3, `phase4-project.mjs` 18 — không file nào 0 | Xoá fixture còn 1 caller là làm đỏ bài đó | **GIỮ** cả 6 (không cái nào mồ côi) |
| Tài liệu trùng/lỗi thời về trạng thái production | `docs/PRODUCTION_READINESS_VI.md`, `docs/ACCEPTANCE_STATUS_VI.md`, `docs/DEPLOY_INTERNAL_RUNBOOK.md`, `docs/GUIDE_VI.md`, `deploy/single-machine/README.md`, `DOCKER.md`, `docs/RELEASE_GATE.md`, `docs/FINAL_HANDOVER.md`, `docs/AUDIT_HANDOVER_2026-12-04.md` — nhiều chỗ cùng nói "production chưa đạt", mỗi chỗ một bản số | Người vận hành đọc bản cũ, tin số cũ (`11 suite`, `212 endpoint`, HEAD `abe6111`) | **CẦN CHỦ DỰ ÁN QUYẾT**: giữ `ACCEPTANCE_STATUS_VI.md` làm nguồn duy nhất và rút gọn các bản khác thành liên kết |
| Chính sách AI endpoint miễn phí | `docs/DECISION_SHEET_VI.md:22` (P7 = b) | Đổi quyết định là việc của chủ dự án, không phải kỹ thuật | **CẦN CHỦ DỰ ÁN QUYẾT** (ký văn bản + điều kiện ẩn danh) |

---

## D. Sáu ưu tiên, theo thứ tự đã chốt

Mỗi ưu tiên có **điều kiện nghiệm thu đo được**; không có mục nào được coi là xong bằng lời giải thích.

### 1. B16 — dọn bài e2e còn bám Pha 9

**Vì sao trước:** mọi việc sau đều dựa vào tín hiệu test; hiện 51 file đỏ vì lý do lịch sử.
**Nguồn:** `docs/BACKLOG_PRODUCT_VI.md:839-881`; `docs/PRODUCT_AUDIT_2026-12.md:104-115`.
**Điều kiện nghiệm thu đo được:**
- `node scripts/with-test-db.mjs --task T99 --ui -- node scripts/run-all-e2e.mjs` ghi lại số PASS/FAIL kèm ngày; không còn FAIL thuộc ba nhóm (410 `GONE`, file UI đã xoá, dữ liệu PILOT).
- `NEEDS_EXTERNAL` vẫn rỗng; không bài nào bị đổi thành `SKIP` không lý do.
- `npm test` 14/14 và `npm run test:security` xanh sau mỗi PR.
- Mỗi bài bị xoá phải chỉ ra bài v2 đã phủ hành vi đó, trong commit và `docs/CODEBASE_BUG_AUDIT.md`.

### 2. Migrate vận hành

**Vì sao:** `/api/ready` 503 là chặn số một.
**Nguồn:** `docs/PRODUCTION_READINESS_VI.md:114-161`; `backend/src/db/init.js:14-23`.
**Điều kiện nghiệm thu đo được:**
- `ready-before.json` và `ready-after.json` lưu lại; `ready-after` HTTP **200**, `pending: []`, `drift: []`.
- `psql … "SELECT count(*) FROM schema_migrations"` = **85** (khớp `ls backend/drizzle/*.sql | wc -l`).
- Có backup trước migrate + `sha256sum`, và không sửa file migration đã apply.

### 3. PR3–PR5 ma trận quyền

**Vì sao:** `requireRole()` không đi qua ma trận; route ghi còn thiếu gate từng route.
**Nguồn:** `scripts/list-unmatrixed-writes.mjs` (đo 2026-12-07); `backend/src/lib/permissions.js`; `docs/PERMISSION_MATRIX_GAP_VI.md`.
**Điều kiện nghiệm thu đo được:**
- Chạy `node scripts/list-unmatrixed-writes.mjs`: danh sách route ghi "có role nhưng chưa matrix" giảm theo từng PR, ghi số trước/sau.
- Nhóm `Can ra them (that su khong gate)` chỉ còn **9** route công khai (`/login`, `/mfa/verify`, `/refresh`, `/logout`, `/logout-all`, SSO start/callback/mfa, stream ticket) và có lý do ghi trong `permissions.js`.
- Không đổi ngữ nghĩa 404 (sai dự án) / 403 (sai vai trò).

### 4. UAT Pha 10

**Vì sao:** tầng B độc lập, không thể suy ra từ test tự động.
**Nguồn:** `docs/ACCEPTANCE_STATUS_VI.md:38,53-59`; `docs/UAT_PHASE10_VI.md`.
**Điều kiện nghiệm thu đo được:**
- Checklist 8 vai trò có kết quả từng dòng, không còn ô trống; mục "5. Ký xác nhận" có chữ ký PMO/CEO.
- Bốn bộ kiểm i18n + `check-5xx-bodies` + `test:security` PASS trước khi ký.

### 5. B15 — ghi kép (hoặc chặn) khi nạp shop drawing

**Vì sao:** dữ liệu vào bảng legacy nhưng người dùng và luồng duyệt v2 không thấy.
**Nguồn:** `docs/BACKLOG_PRODUCT_VI.md:790-835`.
**Điều kiện nghiệm thu đo được:**
- `tests/e2e/synthetic-walkthrough.mjs` không còn in `UNCOVERED`; sau commit, dòng hiện trên `/hq/submittals` đúng mã, dự án, `upload_id`.
- `POST /api/upload/:id/commit` trả `written: { legacy: n, v2: m }`.
- Chạy lại commit không tạo bản ghi trùng (idempotent).
- Bài test phải **đỏ** nếu bỏ phần ghi kép.

### 6. B3 — đính kèm ảnh/biên bản cho nghiệm thu và NCR

**Vì sao:** QA/QC chưa có ảnh/biên bản; đây là mô hình đính kèm đầu tiên để nhân rộng.
**Nguồn:** `docs/BACKLOG_PRODUCT_VI.md:230-293`.
**Điều kiện nghiệm thu đo được:**
- Upload + tải lại được file đính kèm của một inspection item và một NCR; file sai loại/quá dung lượng bị 400/413 với thông điệp thật.
- Quyền: người ngoài dự án nhận 404, sai vai trò 403.
- Chính sách "đóng NCR có bắt buộc đính kèm không" được chủ dự án chốt và ghi thành test (nếu bắt buộc thì CLOSE thiếu file phải 4xx).

---

## Phụ lục: những chỗ số trong tài liệu cũ đã lệch

Đo 2026-12-07, chỉ để người đọc không chép số cũ:

| Số cũ | Nằm ở | Số đo hôm nay |
|---|---|---|
| 11 suite CI | `docs/PRODUCT_AUDIT_2026-12.md:46` | **14** suite (`package.json:20`, `scripts/run-ci-suites.mjs:7`) |
| 212/213 endpoint | `docs/PRODUCT_AUDIT_2026-12.md:44`, `docs/PRODUCTION_GAP_MAP_VI.md` (bản 12-07) | **215** (`total=215 dynamic=160`) |
| 316 file `.mjs` / 340 bài | `docs/PRODUCT_AUDIT_2026-12.md:45` | **385** file kể cả `support/` (`find tests/e2e -name '*.mjs' \| wc -l`, đo 2026-12-10) |
| HEAD `abe6111` / `4bd05a7` | `docs/PRODUCTION_READINESS_VI.md:3`, `docs/ACCEPTANCE_STATUS_VI.md:7` | `7e367b1` (`git rev-parse --short HEAD`) |

Đây là lệch theo thời điểm, không phải mâu thuẫn: mỗi tài liệu ghi số của lần đo nó.
