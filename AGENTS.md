# PMO — agent notes

npm workspaces (`backend`, `frontend`), ESM, Node 22+, Postgres 16 + pgvector. Không TS, không test runner — test là `node tests/e2e/<tên>.mjs`. `tests/e2e/` có **146 file, 143 bài test** (3 file helper: `lib`, `lib-cleanup`, `cleanup-demo`); `npm test` chỉ chạy **4**.

## Commands
- Cài từ đầu: `npm install` → `npm run setup` → `npm run dev` (xem mục Setup bên dưới)
- `npm run build` / `npm start` — production một cổng (backend phục vụ `frontend/dist`)
- `npm test` — 4 suite CI: `api` + `payment-sla` + `shop-approval` + `schema`. Đầy đủ: `npm run test:all` (+ browser + `tests/tools/schema-audit.mjs`)
- Một bài: `node tests/e2e/<name>.mjs` · pipeline trên DB scratch: `node tests/e2e/pipeline-guard.mjs` (DB `pmo_pipeline`, tự drop)
- Nhóm: `test:security` (refresh-reuse + realtime + secrets-hygiene), `test:monitoring`, `test:retention`, `storage:gc`, `test:reconcile`, `test:step1`
- Lint: `npm run lint --workspace=backend` (**chỉ** `src/index.js` + `src/lib/*.js` + `src/routes/*.js` — `db/` và `services/` KHÔNG được quét) / `--workspace=frontend` (`oxlint`)
- Postgres local: `./backend/scripts/pg-ctl.sh start` → `127.0.0.1:5433` (`pmo_user`/`pmo_dev_pwd`/`pmo`)

## Setup (`npm run setup` = `scripts/setup-demo.mjs`) — 4 bước idempotent
1. Bật Postgres (gọi `backend/scripts/pg-ctl.sh`) · 2. `backend/scripts/db-bootstrap.sh` tạo role `pmo_user` (**cần SUPERUSER** — `CREATE EXTENSION vector`) + database · 3. `init.js` migrate + seed danh mục · 4. `load-demo-seed.mjs` nạp `backend/src/db/seed/demo/demo-project.sql` rồi `rebase-demo-dates.mjs` neo ngày về hôm nay.
- **Không có seed thì app chạy nhưng mọi màn nghiệp vụ trống** — `init.js` chỉ seed tenant/user/zone. Đây là lý do repo từng không dùng được cho người ngoài.
- Đo tham chiếu: 864 hạng mục lịch · 200 shop drawing · 77 hợp đồng · 32 zone; setup ~3s.
- Sửa dữ liệu demo trong DB rồi cập nhật file: `npm run demo:export` (`export-demo-seed.mjs`). Script này **xoá và ghi lại** file ⇒ mọi sửa đổi phải nằm trong script, không sửa tay `.sql`.

## DB — Postgres only
- `DATABASE_URL` thắng `DB_*`. Pool của request dùng `APP_DB_USER` (mặc định `pmo_app`); migrate/seed dùng `getOwnerDb()`. **Không dùng owner pool trong route.** App role phải non-superuser (superuser bypass RLS).
- RLS qua GUC `app.current_tenant` + `AsyncLocalStorage` set trong `requireAuth`. Policy bắt buộc: `app_tenant_unset() OR tenant_id = app_current_tenant()` — `current_setting(...) = ''` là NULL khi GUC chưa SET (đúng case cron) và **âm thầm chặn job** (`9999as`).
- Cron/việc nền **không** có `runWithTenant` ⇒ mọi `SELECT ... FROM users` trong cron phải khoá `tenant_id`. Test lớp này phải gọi hàm trực tiếp, không qua HTTP — `cron-tenant-scope.mjs`.
- `db.prepare()` dùng `?` (tự đổi `$N`; `$N` sẵn có giữ nguyên) và **từ chối trộn hai kiểu**. `getAsync()` trả **dòng** (tự thêm `LIMIT 1` trừ khi SQL có LIMIT/RETURNING); `runAsync()` trả `{ lastInsertRowid, changes }` — đổi qua lại mà quên chỗ đọc là `undefined` → 500. Client `pg` thô trả `rowCount`.
- Chỉ `db.prepare()` mới đổi `?`→`$N`; client thô trong `withAudit` phải tự viết `$N`. Gọi hàm dùng `getDb()` **bên trong** transaction ⇒ connection thứ hai từ pool, đủ 10 request song song là chết pool (`sync-pool.mjs`).
- Lỗi từng dòng trong transaction cần `db.savepoint()`: một câu hỏng là Postgres hỏng **cả** transaction, `try/catch` không cứu được.
- `NUMERIC` về là **float** (`pg.types.setTypeParser(1700, parseFloat)`). `db.upsert()` sinh `ON CONFLICT … DO UPDATE` — **cần unique index có sẵn**, `setCols` rỗng = DO NOTHING.
- Migration: `backend/drizzle/*.sql` + ledger `schema_migrations` (checksum). Drift hoặc comment `//` trong SQL = boot fail. **Không sửa file đã apply**, thêm file mới. Thứ tự là rank list trong `db/migrate.js:orderedMigrationFiles` (**62 mục, hiện tới `9999bi_master_code_active_uq.sql`, rank 62**; 75 file SQL).
- `backend/src/db/init.js` còn: seed tenant/user/dự án, đặt hash `admin123`, cấp lại `GRANT SELECT` cho `pmo_backup` (thêm bảng mới mà thiếu grant thì `pg_dump` hỏng), và resync sequence bằng `GREATEST(last_value, MAX(id), MAX(audit_log.resource_id))` — `setval(seq, MAX(id))` cuộn lùi và cấp lại id mà `audit_log` (cố ý không FK) vẫn trỏ tới.
- Zone: `init.js` seed **19** zone, dữ liệu demo có **32** ⇒ file seed phải mang zone và **xoá zone của `init.js`** trước khi nạp, nếu không thành 51 zone trùng.

## Auth / permissions / state
- JWT access (`ACCESS_TTL_SEC`, mặc định 24h) + rotating refresh; `requireAuth` nạp lại user mỗi request. `must_change_password=1` chặn mọi thứ trừ `/api/me/password`, `/api/auth/logout*`, `/api/me`.
- `ceo` **không phải giá trị role** mà là `role='pmo' + is_ceo=1` — kiểm qua `requireRole('ceo')` / tập `held`.
- Ma trận chuẩn: `backend/src/lib/permissions.js`. Sai dự án → **404**, sai vai trò → **403**. Gate theo gói (`tenants.plan` → `lib/entitlements.js:requireFeature`) → 403.
- **`requireRole()` không đi qua ma trận** — nó `next()` luôn, không tính `own`/`assigned`/`project_members`. `scripts/list-unmatrixed-writes.mjs` đếm route ghi chỉ có `requireRole`.
- Mọi đổi trạng thái qua `lib/transitions.js:checkTransition()` (sai → 422) + `withAudit`/`txAudit` (nghiệp vụ + `audit_log` trong một tx).

## API / frontend quirks
- Thứ tự mount trong `backend/src/index.js` có ý nghĩa: `/api/stream` (SSE) trước; privacy router `/api/me` trước meRouter; `/api/projects/:id/kpi-targets` trước `/api/projects`; subpath upload tĩnh (`/review|/batch|/classify`) trước `/:id` tham lam; `/api/*` lạ → JSON 404 (không bao giờ trả HTML SPA).
- Upload có **hai tiền tố cố ý**: `POST /api/upload[/batch|/classify|/:id/configure|preview|commit]` (ghi) + `GET /api/uploads[/review|/:id[/rows|download]]` (đọc). Cùng router mount hai lần — **đừng gộp/redirect** (hỏng multipart 50MB). Luồng `configure → preview → commit` là upsert idempotent.
- Mọi route phân trang phải dùng `readPage()` của `lib/pagination.js`: `Math.min(parseInt(limit) || N, M)` không kẹp dưới ⇒ `?limit=-1` → `LIMIT -1` → 500. `defaultLimit: null` = trả hết.
- Mọi `catch` trả 5xx phải là `res.status(e.status || 500).json(errorBody(e))`. `lib/error-body.js` che chi tiết Postgres ở production; hardcode 500 nuốt mất mã 409 mà `lib/baseline.js`/`lib/erp-fast.js` cố ý bơm vào. `scripts/check-5xx-bodies.mjs` bắt theo `.message` trong câu lệnh và khớp **mọi** biểu thức có thể ra 5xx.
- `t()` tra `frontend/src/i18n/vi.js`+`en.js`; `th()` tra `i18n/th.js` và ở chế độ VI **trả nguyên đối số** — quy ước repo: **chữ Việt là khoá**, `th('Mã')` → `'Code'`.
- `t()` trong **biến cấp module** = nhãn đóng băng (`const X = {a: t('k')}` chỉ chạy lúc import ⇒ bấm [VI|EN] xong nhãn giữ nguyên). Phải để là hàm rồi gọi trong component. `scripts/check-i18n-module-scope.mjs`.
- Bộ đo i18n chỉ thấy chuỗi **có dấu** trong JSX. Ba lớp nó bỏ sót: nhãn không dấu, nhãn trong biểu thức, object cấp module. Đo thật trên trình duyệt thấy 275 nhãn tiếng Anh ở 29 màn. Ba bộ đo bổ sung: `check-hardcoded-labels.mjs`, `check-i18n-keys.mjs`, `check-i18n-shadow.mjs` (trình duyệt bắt `no-undef` nhưng **không** bắt `no-shadow`).
- Storage: content-addressed `sha256.ext` qua `lib/storage.js`. Ở driver `s3`, `storage.path()` **ném** — dùng `withTempFile`/`readBuffer`/`download`. Test mock: `AI_MOCK=1`, `S3_EMULATOR=1`.
- `toDate` chỉ hiểu `Date` hoặc `dd/mm/yyyy`, **không** hiểu `YYYY-MM-DD` — ghi ngày ISO vào workbook ⇒ mọi cột ngày ra `null` mà test vẫn báo `errors: 0`.

## Bài học đắt — đừng lặp lại

**Về bài kiểm**
- **Xanh chạy riêng, đỏ trong bộ ⇒ nghi phạm vi truy vấn theo trạng thái còn sót, đừng nghi dữ liệu.** Đo: `reconcile-values` xanh riêng, đỏ sau 141 bài, hai con số y hệt ⇒ là trạng thái, không phải đua.
- **Một bài phải tự dựng dữ liệu, tự dọn, và không nhạy với rác của bài khác.** Dọn ở `process.on('exit')` qua `tests/e2e/lib-cleanup.mjs` (`cleanupOnExit`/`cleanupRowsOnExit`) để bắt cả `process.exit(1)` lẫn **SIGPIPE** — chính `node tests/e2e/concurrency.mjs | head -14` đã giết tiến trình trước đoạn dọn và để lại 3 dòng rác làm đỏ lần chạy kế tiếp. Khẳng định "đã dọn" phải **đếm toàn cục**. `lib-cleanup` khớp mẫu ở **cả `body` lẫn `title`** (thông báo tạo qua `POST /api/notifications` mang mẫu ở `title`) và `catch` in ra stderr chứ không nuốt.
- **Không bám nhãn hiển thị hay tên biến** — nhãn được dịch, tên biến bị đổi khi refactor. Bám `data-testid`, `value`, hay hành vi. Đừng so "số dòng màn" với "tổng" khi màn có phân trang.
- **Một khẳng định chỉ có tác dụng khi nó có thể đỏ.** Bối cục lặp lại: lát cắt tới hàm nằm **trước** (luôn xanh), lát cắt **rộng quá** (bắt nhầm hàm), so "có mặt trong hàm" mà **thông báo trả về** làm xanh. Sửa: soi **đối số lời gọi hàm**, quét cả comment và chuỗi thông báo. `ok()`/`ng()` trong `tests/e2e/backup.mjs` là hàm **ghi log**, không phải khẳng định — kiểm chữ ký helper trước khi dùng.
- **`sleep(3500)` sau khi spawn server là bẫp, không phải chờ** ⇒ dùng `waitForServer(base)` trong `tests/e2e/lib.mjs` (dò `/api/health`). Nhưng **chỉ** thay ở bài thực sự spawn — `p2-jwt-auth` dùng sleep để chờ **TTL hết hạn**, thay bằng `waitForServer` là test sai thứ.
- **Bài tự spawn server với `stdio:'ignore'` hỏng im lặng khi cổng bận**, rồi nói chuyện với server cũ mang cấu hình khác (`p2-jwt-auth` spawn `ACCESS_TTL_SEC=3` mà nhận TTL 24h). **Bài tự tạo database mới phải `GRANT` app role** — `GRANT` gắn theo database, role có `pmo` chưa chắc có `pmo_pipeline`.
- **Bài chỉ "bắt đầu có tác dụng" khi được commit**: `secrets-hygiene` quét `git ls-files` nên trước khi commit chính nó chứa khoá mà nó không thấy. Phân biệt **khoá thật** (tiền tố + ≥32 ký tự vật liệu) với **mẫu phát hiện** (tiền tố + `…`).
- **Đừng giảm ngưỡng cho khớp.** Ngưỡng tuyệt đối viết cho dữ liệu chưa từng tồn tại nên đổi thành khẳng định **quan hệ** (`kpi === committed`). Chênh lệch nghiệp vụ thì **báo, không phán** (`DATA_DECISIONS_REQUIRED` chưa ký).
- **Chạy bộ: `scripts/run-all-e2e.mjs`, không chỉ `release-gate.mjs`** (gate chỉ gọi 55/143 bài). Bộ chạy tự bật server ở `:3000` với `LOGIN_RATE_MAX=1000`, tự xoá `DATABASE_URL` khỏi env server. Đặt `BASE_URL` ⇒ **không** tự bật server.

**Về sửa code**
- **`catch { }` im lặng biến lỗi cú pháp thành "không có gì cần làm".** `literal()` đã tự thêm dấu nháy, bọc thêm `'${literal(t)}'` ⇒ `pg_get_serial_sequence(''vendors'','id')` ⇒ syntax error, `catch` nuốt, script in `0 advanced`. Phải in lỗi tạm ra mới thấy. Thông điệp đỏ phải in **giá trị thật** (`got 10000`), không in chuỗi cứng.
- **Sửa xong đọc lại chỗ liền kề** — đã xoá mất `POST /jobs/retention/run` khi sửa route ngay bên trên nó. Cả hai lỗi đều bị test bắt, không phải bằng mắt.
- **Khoá rồi mới tính không đủ**: `schedule-compress` khoá `FOR UPDATE` trong transaction nhưng `runCompression` chạy **ngoài** nó ⇒ rollback xoá mất thay đổi của kịch bản mới hơn, và thứ tự đó chạy **tuần tự** cũng hỏng. Chốt bằng `schedule_fingerprint_after` lúc apply + so lúc rollback, **cùng chốt** `lib/baseline.js:restoreBaseline()`.
- **`material_submittals` là chuỗi tuyến tính** (`revision = parent.revision + 1`) ⇒ một bản gốc chỉ có một bản sửa: khoá `FOR UPDATE` + 409, không phải cấp số kế tiếp. Index unique `material_submittals_parent_revision_uq` (`9999au`) là lưới an toàn cuối.
- **Đọc-rồi-ghi cấp số thứ tự** ở nơi khác vẫn phải khoá.

**Về dữ liệu và vận hành**
- **Đừng tin một thay đổi đủ; đo lại tín hiệu người dùng thấy.** Dời lịch demo 2019→2026 được kỳ vọng làm nén lịch chạy được; đo thì `calendar_end` **y hệt**, vì `lib/cpm.js:mapToCalendar` dàn hạng mục theo **hôm nay**, không theo ngày lưu trong DB. Hai vấn đề tách biệt.
- **Tính phạm vi từ schema, đừng đoán**: `information_schema` cho ra 19 bảng gắn `project_id` + 4 bảng nối gián tiếp (bản đầu liệt kê 4). Liệt kê cột ngày trước khi sửa dữ liệu hàng loạt.
- **Dời ô theo từng cột, không theo cả dòng**: `CASE WHEN col < mốc THEN col + offset ELSE col END` cho mỗi cột. Dùng `AND` giữa các cột nghĩa là "mọi cột đều cũ" ⇒ dòng có một cột hiện tại bị bỏ hẳn. Cột thời gian hệ thống (`created_at`, `updated_at`, `sent_at`) **không** dời — dời làm sai nhật ký.
- **Offset dịch ngày phải ghim** (bảng singleton `demo_date_rebase`), không tính lại mỗi lần chạy — `init.js` chạy mỗi lần khởi động. Kiểm tra ghim phải đứng **trước** lượt quét, nếu không lần chạy sau in "không làm gì" thay vì "đã ghim".
- **Đoán ngày khả thi là sai** khi kết quả phụ thuộc tham số (`calendar_end + 1` cho 2027-06-26 dùng vào lại **không** khả thi: mục tiêu xa hơn ⇒ nén ít hơn ⇒ lịch dài hơn). Phải **tìm** (quét bước + nhị phân) và hàm tính phải **thuần**. Dữ liệu phụ thuộc tham số (ngày nghỉ) phải nạp theo **chân trời tìm kiếm**, không theo giá trị đầu vào.
- **Cột ngày trả `Date` ở giờ địa phương nửa đêm**; `toISOString()` ép UTC nên lệch một ngày ở múi giờ dương — format từ thành phần **local**, và trừ ngày bằng so sánh chuỗi `YYYY-MM-DD` chứ không `Date.parse`.
- **`is-active` không phải bằng chứng sản phẩm đang phục vụ**: `pmo-api.service` báo `active` trong khi `/api/ready` trả 503 vì Postgres đã chết. Đo bằng `/api/ready` (`/api/health` cố ý không chạm DB ⇒ vô dụng ở đây).
- **Lệnh khôi phục phải chạy được thật**: `pg-ctl.sh` từng in *"PG already running"* vì kiểm pid file thay vì hỏi cổng ⇒ no-op **báo thành công** (loại lỗi tệ nhất: không hỏng, chỉ nói dối). Mọi lệnh khôi phục phải **tự xác nhận bằng cách đo**, và lỗi phải **liệt kê chỗ đã thử**.
- **Chạy được trong shell ≠ chạy được dưới systemd**: user unit có `PATH` không chứa Homebrew. Phục hồi phải **qua systemd** — watchdog gọi `pg-ctl.sh` trực tiếp thì systemd hạ `pmo-db.service` sẽ giết **đúng instance vừa dựng** (đo: hồi lại 20:40:43, tắt 20:40:44). `TimeoutStartSec` phải tính từ tổng thật (probe 13s + dựng PG 25s + probe 13s = 51s).
- **Bắt `stderr`, đừng cắt thông báo lỗi**: `stdio:'ignore'` ⇒ chỉ còn `"Command failed"`. `slice(0,120)` cũng là giấu lỗi. Gộp argv là lỗi riêng: `systemctl --user restart 'a.service b.service'` ⇒ `Invalid unit name`.
- **Đừng `pgrep -f` với mẫu nằm trong chính dòng lệnh** — khớp luôn shell đang chạy, `kill -9` giết chính shell. Lấy pid từ pid file.
- **Thứ tự đánh giá điều kiện trong Postgres không bảo đảm**: hàm có thể ném lỗi trên dòng mà điều kiện kia sẽ loại. Subquery trong `FROM` **không** đủ (Postgres rút phẳng); chỉ `WITH … AS MATERIALIZED` mới chặn được.
- **Kiểm tên hằng là kiểm không đủ**: `ok(/COOLDOWN_MS/.test(w))` xanh cả khi đặt `= 0`. Phải kiểm **giá trị**, và `([\d_]+)` trên `5 * 60_000` ra `5` ⇒ phải **tính** biểu thức.
- **`psql -c` không nội suy `$1`** — nó gửi nguyên văn lên server ⇒ `there is no parameter $1`. Với driver cũng vậy: `COPY … TO STDOUT` không có qua `prepare()`. Script psql dùng `scripts/lib/psql.mjs` (lấy cấu hình từ `buildDatabaseUrl()`, không ghim `-d`/`-U`) và nội suy giá trị thật.
- **Marker kết thúc COPY phải đúng một dòng `\.`** — ghi `\\.\\.` thì Postgres đáp `end-of-copy marker corrupt`.
- **Có vòng FK thì không thứ tự COPY nào thoả được** (`construction_schedule_items` ↔ `work_items`). Đánh dấu `DEFERRABLE INITIALLY DEFERRED` **trong** transaction của file seed (tự rollback, schema sau nạp y hệt).
- **Cột trỏ tới file không có trong repo phải xuất NULL**: giữ `upload_id` tạo FK hỏng, hoặc tệ hơn là nút tải trả 404.
- **Số tiến trình / cổng**: cổng 3000 do `pmo-api.service` giữ — khởi động server tay mà quên dừng dịch vụ thì service lặp `EADDRINUSE` mà `/api/health` vẫn 200. Chạy bộ e2e thì dừng service trước.
- **Bài portability phải dò cả tên người dùng, không chỉ đường dẫn** — dùng `adminPsql()` trong `tests/tools/env.mjs` (ghi đè `PGUSER_ADMIN`/`PGHOST_ADMIN`/`PGPORT_ADMIN`; để trống `PGUSER_ADMIN` ⇒ dùng user hệ điều hành qua socket `/tmp`). Tạo role `BYPASSRLS` cần superuser.
- **Backtick trong comment SQL bên trong template literal** chấm dứt chuỗi sớm ⇒ `missing ) after argument list`.
- **Đừng truyền SQL qua `bash -c` + `JSON.stringify`** — newline thành chữ `\n`. Dùng `execFileSync('psql', [args…, '-c', sql])` với **mảng tham số**.
- **Bảng báo "đã ghi" mà không kèm lý do là thông báo sai.** `rebase-demo-dates.mjs` in "không làm gì" khi offset **đã ghim** lần trước, khác hẳn với "chưa có gì để dời" ⇒ kiểm tra phải đứng **trước** lượt quét.
- **`rg -r` là `--replace`, không phải `--recursive`** — `rg -rn "pat" path` thay chữ trong output. Đọc mã dùng `rg -n` trần.
- **Đừng `git checkout -- <file>` khi file đang sửa** — xoá mất toàn bộ thay đổi chưa commit. Muốn phép thử âm tính thì sao chép ra `/tmp`, sửa bản sao, đo, khôi phục bản gốc.

## Bản đồ subsystem (route → lib → bảng → test)
Dùng khi cần sửa một tính năng mà không biết nó nằm ở đâu. File test tương ứng là cách nhanh nhất để tìm code liên quan.
- **Pillar** — `GET|PUT /api/projects/:id/pillar-gates` → `lib/pillar-gates.js` → `pillar_gate_configs` (`9999p`) → `pillar-gates.mjs`. What-if: `lib/pillar-sim.js` thuần (CTL-01→06; CTL-02 dùng lại `lib/cpm.js`, chặn đổi phụ thuộc bằng fingerprint), dự án trong `pillar_scenarios` (`9999q`+`9999s`+`9999z`), cờ gói Enterprise `pillar-sim` → `pillar-sim.mjs`
- **Health / S-curve / Nhân lực** — `lib/health.js` → `health_thresholds` (`9999r`, hướng cố định theo từng chỉ số) → `health-thresholds.mjs` · `lib/s-curves.js` thuần, không có bảng → `s-curves.mjs` · `lib/manpower-plan.js` → `manpower_plans` (`9999t`+`9999aa`, kind labor|equipment, chuẩn hoá thứ Hai, ≤200 dòng; loading chỉ tính labor) → `manpower-plan.mjs`
- **Năng suất hạng mục** — `lib/work-item-productivity.js` → `work_item_productivity` (`9999an`, upsert idempotent) → `work-items-materials.mjs`; UI tab **Năng suất hạng mục**
- **Cổng "Cần xử lý"** — `GET /api/jobs/attention?project_id=` (top-5 + đếm × 4 nhóm quá hạn, mọi dòng deep-link) → `routes/jobs.js` → `attention.mjs`
- **Thanh toán** — APPROVED→PAID có chốt + `Idempotency-Key` replay + UNIQUE ở DB (`9999ab`); 23505 → 200 replay / 409 · `lib/baseline.js` → `project-report.mjs`
- **Phiên / MFA / SSE** — `auth_refresh_tokens.family_id` (`9999aq`; index **không** unique vì một family chứa nhiều token đã xoay, `9999ar` sửa lần đầu). `rotateRefresh()` đốt token bị phát lại qua `detectRefreshReuse()` → thu hồi cả family, tăng `token_version`, ghi audit `REFRESH_TOKEN_REUSE`; `REFRESH_REUSE_GRACE_MS` (10s) cho phép đua hai tab → `refresh-reuse.mjs`. MFA: login → 401 `MFA_REQUIRED`, `lib/mfa.js` không phụ thuộc ngoài; production cấm `admin123` trừ khi `ALLOW_DEV_PASSWORD=1` → `mfa.mjs` (tắt MFA admin trong `finally`). SSE: `POST /api/stream/ticket` (header-auth) sinh vé 45s dùng một lần, `GET /api/stream?ticket=` tiêu thụ qua `auth_revoked_jti` để tính một-lần **đúng giữa nhiều instance** và từ chối dùng vé làm bearer; `?token=` đã bỏ (401). `BellDropdown` phải sinh vé mới mỗi lần nối lại, nếu không nhặt vé 90s sẽ hồi vé đã cháy → `realtime.mjs`
- **Monitoring / retention / backup** — `/api/health` **chỉ** liveness (không chạm DB), `/api/ready` mới truy vấn thật và trả 503/`degraded`. `lib/retention.js` quét **chỉ** session hết hạn + `ai_calls`, mọi cửa sổ sàn 1 ngày, `RETENTION_MIN_ROWS=10000` bảo vệ dữ liệu demo, `audit_log` cần `AUDIT_RETENTION_DAYS>0` → `monitoring.mjs`, `retention.mjs`. `scripts/storage-gc.mjs` (mặc định dry-run) báo upload không ai tham chiếu. `lib/backup.js` (`pg_dump -Fc` ra `BACKUP_DIR`, chặn chồng, 503 nếu thiếu binary) → `backup.mjs`; **thêm bảng mới thì phải `GRANT SELECT` cho `pmo_backup`** (`ALTER DEFAULT PRIVILEGES` chỉ phủ object tạo *sau* nó bởi *đúng* role đã đặt, mà migration chạy bằng `pmo_user` còn `deploy/production/00-backup-role.sh` thường chạy bằng user khác) — và bài test phải kiểm **quyền**, vì bảng mới rỗng thì `pg_dump` không đọc tới nên bài vẫn xanh
- **Trust/task 10** — i18n VI/EN (`frontend/src/i18n/`, `users.locale` + `PUT /api/me/locale`) · PDPL (`routes/privacy.js` trên `/api/me`, `9999w`) · AES-256-GCM `lib/crypto.js` (`DATA_ENC_KEY`; phủ `users.mfa_secret/zalo_user_id`, `workers.phone`, `vendors.contact` — `tax_id` để plaintext, `9999x` nới cột) · OIDC chung `lib/sso.js` + `routes/sso.js`, secret chỉ **tên biến môi trường** → `crypto|pdpl|sso|i18n.mjs` (sso cần `ALLOW_SSO_INLINE_SECRET=1`)
- **AI** — routing demo: migration `9999am` + `init.js` seed Nemotron ưu tiên 0 → `stealth/space-bunny-alpha` ưu tiên 1; `callChat` thử primary rồi fallback, Space Bunny được ngân sách completion lớn hơn. Lỗi hạn mức của provider là `BLOCKED`, **không bao giờ** là `PASS` của release
- **Đối soát giá trị** — `npm run test:reconcile` → `scripts/lib/value-compare.mjs` (thuần) + `reconcileValues()` trong `scripts/reconcile-pilot-data.mjs` (SRS 9.1 "0% sai số"). Ba bẫy, mỗi cái một test: số có dấu phân cách kiểu Việt (`1.234,5`) bị **từ chối** chứ không đoán; khoá phải dựng y hệt cách `commit` dựng (`level_arabic ?? 0`) nếu không 122 dòng trông như "mất"; khoá nguồn trùng được **ghép 1-1** nên hai dòng nguồn không thể cùng khớp một dòng đã lưu. Cột suy ra lúc commit hoặc không lưu thì vào `NOT_COMPARED`; `approval_date`/`bql_l*` của shop là `advisory` (báo, không tính) vì upsert cố ý không ghi đè. Phạm vi upload chỉ dùng khi **đại diện trọn vẹn** — bảng có dòng `upload_id IS NULL` thì so toàn dự án và **ghi lý do bỏ phạm vi vào báo cáo**, để lý do nằm trong dữ liệu chứ không nằm trong đầu người đọc
- **Perf** — `GET /api/dashboard/portfolio-kpi` (6 GROUP BY + cache 10s/tenant, header `X-Cache`, `?fresh=1` bypass) + `GET .../control-summary` (byte-parity với 10 lời gọi riêng); index `9999v` → `perf.mjs`

## Repo này PUBLIC — quét trước mỗi lần push
`GET https://github.com/TungLinhh/pmo-project-procore` → **200 không cần đăng nhập**.
- `npm run test:security` (gồm `secrets-hygiene`) + kiểm `.env`/`.pem`/`.key` không lọt vào index.
- Dữ liệu demo suy ra từ hồ sơ dự án BTE thật. Tên pháp lý nhà thầu được che **trong `export-demo-seed.mjs` (`VENDOR_ALIASES`)** chứ không sửa tay file `.sql` — vì `demo:export` ghi lại file, sửa tay sẽ mất. Cột `upload_id` xuất `NULL` (file không có trong repo).
- `pmo_dev_pwd` là mật khẩu local dev đã nằm sẵn trong code, không phải bí mật thật.

## Vận hành trên máy dev này
`systemctl --user {start,stop} pmo-db.service pmo-api.service` · `pmo-watchdog.timer` tự phục hồi (`Requires=`/`After=`) — đo 2026-09-30: giết postmaster → `ready=200` sau **14s**. Dừng `pmo-api` + `pmo-db` trước khi chạy bộ e2e, xong bật lại. `deploy/single-machine/install.sh` chạy `check-id-reuse.mjs` **trước** khi dịch vụ lên (bài đó dùng `getOwnerDb()` — đọc `last_value` cần quyền sở hữu; dùng `getDb()` thì chỉ kiểm được 1/66 bảng rồi in "✓"). Không đặt `scripts/check-id-reuse.mjs` vào gate: mốc là `MAX(audit_log.resource_id)`, mà test của gate tạo rồi xoá ⇒ bài tự đỏ chính nó.

## Đừng commit
`.env`, `backend/uploads/`, `data/pgdata/`, `frontend/dist/`, `reference_sheets/`, `deploy/single-machine/pmo.env`, `*.log`.

## Nguồn đích
`docs/GUIDE_VI.md` (cài + dùng) · `docs/PRODUCT_TECHNICAL_DOCUMENTATION.md` (đặc tả kỹ thuật) · `docs/USER_GUIDE_VI.md` (nghiệp vụ theo nhãn) · `docs/DATA_DECISIONS_REQUIRED.md` (15 mục **chưa ký** — đừng tự quyết) · `docs/CODEBASE_BUG_AUDIT.md` (sổ lỗi) · `DOCKER.md`.