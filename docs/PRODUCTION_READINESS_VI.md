# Checklist sẵn sàng production

**Đo lúc:** 2026-12-07 · **Nhánh:** `redesign/core-clean` · **HEAD:** `abe6111`
**Phạm vi:** chuẩn bị production trên máy nội bộ / single-machine. Không thay thế UAT đã ký.

Tài liệu này là bản kiểm chạy được: mỗi hạng mục có lệnh kiểm tra, bằng chứng phải lưu, trạng
thái thật và người chịu trách nhiệm. **Không mục nào được ghi `ĐẠT` khi chưa có receipt lưu lại.**

Tài liệu này chỉ phủ **tầng C — nghiệm thu production**. Ba tầng trạng thái độc lập
(quyết định dữ liệu / UAT UI / production) và câu trả lời chính thức “đã nghiệm thu chưa?”
nằm ở `docs/ACCEPTANCE_STATUS_VI.md`: tầng A **ĐÃ CHỐT** (chủ dự án quyết solo 2026-10-11),
tầng B **CHƯA KÝ**, tầng C **CHƯA ĐẠT**. Đạt tầng C không thay thế UAT tầng B, và ngược lại.

## Kiểm nhanh

Thay vì đọc cả tài liệu rồi tự đoán, chạy một lệnh chỉ đọc:

```bash
node scripts/check-production-readiness.mjs                      # API mặc định http://127.0.0.1:3000
node scripts/check-production-readiness.mjs --base-url=https://pmo.example.com
node scripts/check-production-readiness.mjs --json               # một dòng JSON để lưu receipt
```

Script kiểm: `/api/ready` (HTTP, `status`, `code`, số `pending`, số `drift`), `/api/health`,
quyền file + **tên biến** trong `deploy/single-machine/pmo.env`, số file backup, TLS trong
base-url, `docker` trong PATH, và khai báo cảnh báo PagerDuty/Grafana/Alertmanager/Prometheus.
Mỗi mục in giá trị đo thật, không in chuỗi cứng.

| Mã | Nghĩa |
|---|---|
| `PASS` | Có bằng chứng đo được cho mục này. |
| `FAIL` | Đo được là hỏng — ví dụ `/api/ready` trả 503 vì còn 10 migration pending. Đây là **chặn thật**, không phải thiếu môi trường. |
| `BLOCKED` | Thiếu môi trường/quyền để đo, hoặc **chưa có bằng chứng** (không có Docker, base-url là http, chưa có kênh cảnh báo, chưa có receipt restore…). Không phải lỗi sản phẩm. |

**PASS ở mục backup chỉ xuất hiện khi có receipt restore hợp lệ** (JSON có `restore_verified: true`,
`backup_file` còn tồn tại, và `finished_at` không cũ hơn dump mới nhất). Chỉ có file `.dump`
trong thư mục thì luôn là `BLOCKED`, dù có bao nhiêu file.

Mã thoát: `0` = không có `FAIL` và không có `BLOCKED` · `1` = có `FAIL` · `2` = chỉ có
`BLOCKED` (không có `FAIL`).

**Script không chứng minh điều gì:** nó chỉ **phát hiện thiếu**. Nó không restore thử một
backup, không bắt tay TLS, không bắn thử alert, không migrate, không start/stop service và
không ghi file. Mục backup chỉ `PASS` khi có receipt restore hợp lệ; nếu chỉ thấy file dump
thì nó báo `BLOCKED` kèm số file và định nghĩa đếm, **không** tuyên bố restore được — restore
drill thật nằm ở §3.8. Mục cảnh báo không bao giờ `PASS`: thấy cấu hình cũng chỉ là `BLOCKED`
vì chưa chứng minh alert đã tới người nhận (§3.9). Script chỉ dùng HTTP `GET` và đọc file; nó
không in giá trị secret, độ dài hay hash.

---

## Quy ước trạng thái

| Trạng thái | Nghĩa |
|---|---|
| `CHƯA CHẠY` | Chưa thực hiện lần nào. |
| `CHƯA CÓ BẰNG CHỨNG` | Có thể đã làm một phần, nhưng không có receipt kiểm lại được cho HEAD hiện tại. |
| `ĐẠT` | Có receipt (file log / JSON / ảnh có timestamp + git rev) chứng minh, chạy lại được. |

Quy tắc an toàn cho người vận hành:

- **Không** chạy migrate, reindex hay restore trên DB đang vận hành. Migration và restore phải
  có backup trước, có người duyệt bằng văn bản, và chạy ngoài giờ.
- Chỉ được **đọc** (`curl /api/ready`, `psql -c "SELECT ..."`, `ls`, `sha256sum`) khi dịch vụ đang chạy.
- Lệnh nào trong tài liệu này cũng ghi rõ là **đọc** hay **thay đổi hệ thống**.

---

## 1. Đo được hôm nay (read-only)

Lượt này chỉ chạy `curl /api/ready` và các lệnh đọc file/thư mục. Không start/stop dịch vụ,
không migrate, không restore.

| Phép đo | Kết quả thật |
|---|---|
| `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/api/ready` | **503** |
| Body `/api/ready` | `status: migration_pending`, `code: DATABASE_MIGRATIONS_PENDING`, `db.ok: true`, `latency_ms: 3`, `ledgerMissing: false`, `drift: []`, `total: 85`, `pending: 10`, `request_id: 7902ed61…`, `timestamp: 2026-12-07T03:02:24.022Z` |
| 10 migration còn thiếu | `9999bj_submittals_v2`, `9999bk_submittal_required_levels`, `9999bl_construction_progress`, `9999bm_drop_demo_date_rebase`, `9999bn_procurement`, `9999bo_quality_hse`, `9999bp_health_ncr_open`, `9999bq_field_input`, `9999br_approval_engine`, `9999bs_ncr_from_inspection` |
| Số file SQL trong `backend/drizzle/` | 85 (`ls backend/drizzle/*.sql \| wc -l`) — khớp `total: 85` của `/api/ready` |
| `docker --version` | `docker: command not found` — máy này không có Docker |
| `data/backups/` | `*.dump` đệ quy: **25 file lúc đo đầu** (sau đó 23–24 vì workstream test khác đang ghi/xoá dump); mới nhất 2026-10-10. Con số **34** cũ là `ls data/backups \| wc -l` — số mục cấp 1 gồm 8 thư mục, **không phải** số file dump. Có receipt restore lịch sử (2026-10-08) nhưng không receipt nào xác nhận dump mới nhất — xem §3.8 |
| `deploy/single-machine/pmo.env` | Tồn tại, quyền `600`. Đây là file env cục bộ, **không phải** secret manager |
| Cấu hình TLS trong repo | Không có proxy/TLS nào trong `deploy/`; server nghe HTTP |

Kết luận đo được: **tiến trình trả lời HTTP nhưng chưa sẵn sàng nhận việc** vì 10 migration
chưa áp dụng. Đây khớp với `operational.http_ready: 503` trong
`delivery/PMO_FINAL_2026-12-05_R2/CHECK_RESULTS.json` (gói R2 có `production_accepted: false`).

### Đo lại sau khi migrate — 2026-12-07 04:48–04:51 (chặn số 1 đã đóng)

Lượt này **có** migrate database vận hành `pmo` sau khi backup và diễn tập restore. Mọi số
dưới đây là kết quả chạy thật, không suy từ tài liệu.

| Phép đo | Kết quả thật |
|---|---|
| Backup trước migrate | `data/backups/pmo-pre-migrate-20261207-044856.dump`, **21.658.330 byte**, quyền `600`, `sha256 06423f33b983215d14147023fab3e2702c2bb6e1a0668569da720b2f7a2d4ccf`, `pg_restore --list` thấy **94** mục `TABLE DATA` |
| Backup bằng role vận hành | `pg_dump -U pmo_backup -d pmo -Fc` → cùng **21.658.330 byte**, **94** bảng ⇒ `GRANT SELECT` phủ đủ bảng hiện có |
| Diễn tập restore | Restore dump trên vào DB tạm `pmo_restore_drill_*`: **94 bảng**, **46.255 dòng**, so hash `(count, sha256)` từng bảng với nguồn — **0 bảng lệch**, DB tạm đã drop |
| `node backend/src/db/init.js` | `Applied 10`, `already applied 75`, **85 file**; `pmo_backup` grant lại; 7 unique index; sequence `60 advanced`, 44 bảng rỗng |
| `curl http://127.0.0.1:3000/api/ready` | **HTTP 200** — `{"status":"ok","db":{"ok":true,"latency_ms":6},"timestamp":"2026-12-07T04:50:41.707Z"}` |
| `SELECT count(*) FROM schema_migrations` | **87** = 85 file hiện có + 2 bí danh lịch sử (`0006_tenant_rls.sql`, `0007_fix_rls_hatch.sql`) của hai migration đã đổi tên `9999b`/`9999c`. Cả hai tên mới **cũng** có trong ledger ⇒ không phải drift, chỉ là dấu vết đổi tên |
| Bảng mới có thật | `submittals`, `purchase_order_lines`, `approval_instances`, `daily_reports` đều `to_regclass` khác `NULL`; index `ncrs_inspection_auto_uq` tồn tại |

Cảnh báo vận hành đo được trong lượt này: `pmo-watchdog.timer` **tự bật lại**
`pmo-api`/`pmo-db` khi thấy API dừng, và đã restart cluster Postgres giữa lúc đang kiểm.
Muốn dừng dịch vụ để đo thì phải `systemctl --user stop pmo-watchdog.timer` trước.

Còn lại của tầng C **không** thay đổi: chưa TLS, chưa build image/fresh boot, cảnh báo mới ở
mức ghi log, chưa đo tải nhiều người dùng, `PRODUCTION_ENFORCE_READINESS=0`, UAT chưa ký.
`/api/ready` 200 chỉ đóng **một** chặn (migration), không phải nghiệm thu production.

---

## 2. Bảng hạng mục

Chủ sở hữu được viết tắt: **OPS** = vận hành/PMO, **SYS** = quản trị hệ thống (có `sudo`),
**BE** = kỹ thuật backend, **DEC** = PMO/CEO (quyết định), **AI** = kỹ thuật AI + PMO.

| # | Hạng mục | Lệnh kiểm tra (đọc) | Bằng chứng cần lưu | Trạng thái hiện tại | Người chịu trách nhiệm |
|---|---|---|---|---|---|
| 1 | Migrate production (9 file còn thiếu) | `curl -s http://127.0.0.1:3000/api/ready` | `ready-before.json`, dump ledger, backup + sha256, `ready-after.json` | **CHƯA CHẠY** | BE + OPS, duyệt bởi DEC |
| 2 | Reindex / AI embedding backfill | `GET /api/ai/index-status` (admin/CEO) | JSON index-status trước/sau, dòng `ai_calls`/`last_backfill_at` | **CHƯA CHẠY** | AI |
| 3 | `/api/ready` trả 200 | `curl -s -o /dev/null -w '%{http_code}' …/api/ready` | Body JSON 200 + timestamp + git rev | **CHƯA ĐẠT** (đo: 503) | OPS |
| 4 | Docker build image | `docker build -t pmo:<rev> .` | Log build, `docker image inspect` digest | **CHƯA CHẠY** (không có Docker) | SYS / BE |
| 5 | Fresh boot trên DB sạch | `node scripts/with-test-db.mjs --task T99 -- node tests/e2e/freshdb-init.mjs` | Log PASS cho HEAD hiện tại | **CHƯA CÓ BẰNG CHỨNG** cho HEAD (snapshot R2 có `freshdb-init` PASS, nhưng R2 cũ hơn HEAD này) | BE |
| 6 | TLS / reverse proxy | `curl -vI https://<host>/api/ready` | Chứng chỉ (issuer, hạn), cấu hình proxy, ảnh hưởng `TRUST_PROXY` | **CHƯA CHẠY** | SYS |
| 7 | Secret manager | `git ls-files \| grep -E '\.env$'` (phải rỗng) + kiểm tra nguồn cấp secret | Tên secret + version trong manager, **không** lưu giá trị | **CHƯA CÓ BẰNG CHỨNG** | SYS + OPS |
| 8 | Backup restore drill | `node scripts/backup-restore.mjs --report=artifacts/prod/restore-drill.json` | JSON `status: PASS`, `restore_verified: true`, `sha256` | **CHƯA CÓ BẰNG CHỨNG** cho production (R2 có restore scratch của dump 2026-10-08) | OPS |
| 9 | Cảnh báo PagerDuty/Grafana (hoặc tương đương) | `node scripts/db-watchdog.mjs` + thử bắn một alert test | Ảnh/log alert đã bắn và đã nhận, cấu hình route | **CHƯA CHẠY** (hiện chỉ ghi log) | SYS + OPS |
| 10 | Rotate `OPENROUTER_API_KEY` | `docs/SECRET_ROTATION_RUNBOOK.md` §1, rồi `npm run test:ai` | Ngày rotate, provider ledger generation ID mới, log test | **CHƯA CÓ BẰNG CHỨNG** | AI + SYS |
| 11 | Quyết định gửi dữ liệu thật tới endpoint miễn phí | Đọc `docs/DATA_DECISIONS_REQUIRED.md` + chính sách provider | Văn bản quyết định có chữ ký PMO/CEO | **ĐÃ CHỐT P7 = b** (2026-12-07, phiếu `docs/DECISION_SHEET_VI.md`); còn thiếu văn bản ký chính thức + điều kiện ẩn danh | DEC |

---

## 3. Chi tiết từng hạng mục

### 3.1. Migrate production

**Trước khi migrate (đọc, không ghi):**

```bash
mkdir -p /tmp/opencode/prod-ready
curl -sS http://127.0.0.1:3000/api/ready | tee /tmp/opencode/prod-ready/ready-before.json
psql "$DATABASE_URL" -Atc "SELECT count(*) FROM schema_migrations" \
  | tee /tmp/opencode/prod-ready/ledger-count.txt
psql "$DATABASE_URL" -Atc "SELECT filename, checksum, applied_at FROM schema_migrations ORDER BY filename" \
  > /tmp/opencode/prod-ready/ledger-before.txt
git rev-parse HEAD > /tmp/opencode/prod-ready/head.txt
```

**Backup trước khi đổi (thay đổi hệ thống — phải có phê duyệt):**

```bash
# Dùng role backup, không dùng owner (RLS chặn owner).
pg_dump -Fc -d "$BACKUP_DATABASE_URL" \
  -f "$BACKUP_DIR/pre-migrate-$(date +%Y%m%d-%H%M%S).dump"
sha256sum "$BACKUP_DIR"/pre-migrate-*.dump | tail -1 \
  | tee -a /tmp/opencode/prod-ready/backup-sha256.txt
```

**Migrate (thay đổi hệ thống):**

```bash
npm run db:init          # = node backend/src/db/init.js, idempotent
```

Lưu ý: `init.js` không chỉ chạy migration. Nó còn bootstrap tenant/admin từ env, cấp lại
`GRANT SELECT` cho `pmo_backup`, và resync sequence. Vì vậy:
- chạy với env production thật (không dùng `ALLOW_DEV_PASSWORD=1`);
- đọc log in ra để biết phần nào đã có sẵn, phần nào vừa chạy;
- nếu có drift, **dừng**: không sửa file migration đã apply, báo BE.

**Sau khi migrate:**

```bash
systemctl --user restart pmo-api.service      # thay đổi hệ thống
sleep 5
curl -sS -o /tmp/opencode/prod-ready/ready-after.json \
  -w '%{http_code}\n' http://127.0.0.1:3000/api/ready \
  | tee /tmp/opencode/prod-ready/ready-after-code.txt
```

**Điều kiện ĐẠT:** `ready-after-code.txt` = `200`, `ready-after.json` có `status: ok`, và
`pending: []`. Lưu cả thư mục `/tmp/opencode/prod-ready/` vào nơi giữ bằng chứng.

### 3.2. Reindex (AI embedding backfill)

Chỉ làm **sau** khi migration xong và `/api/ready` = 200. Kiểm tra (đọc):

```bash
# admin/CEO, qua trình duyệt hoặc curl có token
curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:3000/api/ai/index-status
```

Kết quả mong đợi: mỗi dòng có `embedded_rows` = `total_rows`, `stale = false`, `running = false`.
Nếu thiếu, chạy backfill (thay đổi hệ thống, có thể mất vài phút):

```bash
curl -s -X POST -H "Authorization: Bearer $TOKEN" http://127.0.0.1:3000/api/ai/backfill
```

**Bằng chứng:** JSON `index-status` trước/sau, `last_backfill_at`, log server. Không ghi
"đã reindex" chỉ vì lệnh trả 200 — phải đọc lại `index-status`.

### 3.3. `/api/ready` = 200

Đây là bằng chứng duy nhất được dùng cho cảnh báo và nghiệm thu. **Không** dùng
`/api/health` (cố ý không chạm DB) và **không** dùng `systemctl is-active`.

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/api/ready
```

**Bằng chứng:** mã HTTP + body JSON + `request_id` + timestamp, lưu cùng git rev.

### 3.4. Docker build

Máy hiện tại không có Docker (`docker: command not found`), nên mục này **CHƯA CHẠY** ở đây.
Trên máy có Docker:

```bash
docker build -t pmo:abe6111 .
docker run --rm --entrypoint sh pmo:abe6111 \
  -c 'test ! -e /app/backend/.env && echo PASS-no-env-in-image'
docker image inspect pmo:abe6111 --format '{{.Id}} {{.RepoDigests}}'
```

**Bằng chứng:** log build, image ID/digest, dòng `PASS-no-env-in-image` (quy trình ở
`docs/SECRET_ROTATION_RUNBOOK.md` §4).

### 3.5. Fresh boot trên DB sạch

Đây là phép thử "cài từ đầu có ra app dùng được không", tách khỏi Docker:

```bash
node scripts/with-test-db.mjs --task T99 -- node tests/e2e/freshdb-init.mjs
```

**Bằng chứng:** log PASS của HEAD hiện tại. Snapshot R2 có `freshdb-init` PASS, nhưng R2 sinh
ngày 2026-12-05 còn HEAD này ngày 2026-12-07, nên receipt cũ **không** dùng thay được.

### 3.6. TLS / reverse proxy

Hiện chưa có TLS: server nghe HTTP và repo không có cấu hình proxy. Khi đưa ra ngoài mạng nội bộ:

1. Dựng reverse proxy (nginx/Caddy) trước cổng 3000, cấp chứng chỉ thật.
2. Đặt `TRUST_PROXY` bằng **đúng số hop** (xem `backend/src/index.js:126`) để rate limit và IP
   người dùng không bị đọc sai.
3. Kiểm tra:

```bash
curl -vI https://<host>/api/ready 2>&1 | grep -E 'subject:|issuer:|expire|HTTP/'
openssl s_client -connect <host>:443 -servername <host> </dev/null 2>/dev/null \
  | openssl x509 -noout -dates -issuer
```

**Bằng chứng:** output chứng chỉ, cấu hình proxy (không kèm private key), mã 200 qua HTTPS.

### 3.7. Secret manager

Hiện tại secret nằm trong `deploy/single-machine/pmo.env` (quyền `600`). Đó là file cục bộ,
không phải secret manager, và không có bản ghi version/rotate. Kiểm tra (đọc):

```bash
git ls-files | grep -E '(^|/)\.env($|\.)' || echo "OK: không có .env nào được track"
git grep -nE 'sk-or-v1-|sk-proj-|sk-ant-|AIza|ghp_|xoxb-' -- . || echo "OK: không có tiền tố credential trong git"
stat -c '%a %n' deploy/single-machine/pmo.env
```

**Bằng chứng:** tên secret + version trong manager (ví dụ `pmo/prod/OPENROUTER_API_KEY` v3),
ngày cấp, người cấp. **Không** chụp hoặc dán giá trị. Quy ước nằm ở
`docs/SECRET_ROTATION_RUNBOOK.md` §5.

### 3.8. Backup restore drill

`pg_dump` thành công **không** chứng minh restore được. Repo đã có script drill: nó dump
nguồn (chỉ đọc), restore vào database tạm mới, so hash từng bảng, rồi drop database tạm:

```bash
node scripts/backup-restore.mjs --report=artifacts/prod/restore-drill-$(date +%Y%m%d).json
```

Lưu ý: script cần quyền admin Postgres cục bộ (`PGUSER_ADMIN`, `PGHOST_ADMIN`) và ghi thêm
một file `.dump` vào `data/backups/`. Dọn file đó sau khi lưu report nếu không cần.

**Bằng chứng:** JSON có `status: PASS`, `restore_verified: true`, `tables`, `sha256`, `bytes`,
`scratch_dropped: true`. Snapshot R2 có một lần restore vào scratch từ dump ngày 2026-10-08
(`historical_snapshot.status: PASS`), nhưng đó là dump cũ, không phải bản backup production
hiện hành, nên **không** thay được drill này.

### 3.9. Cảnh báo (PagerDuty / Grafana hoặc tương đương)

Hiện code không tích hợp Grafana/Prometheus/PagerDuty; cảnh báo mới ở mức ghi log. Hai mức:

- **Tối thiểu:** systemd timer gọi `/api/ready`, `OnFailure=` bắn email/webhook.
- **Đầy đủ:** exporter/blackbox probe `/api/ready` → Prometheus → Alertmanager → PagerDuty.

Kiểm tra probe (đọc, không đụng DB):

```bash
node scripts/db-watchdog.mjs; echo "exit=$?"
```

Phải chứng minh **đường báo động chạy**, không chỉ chứng minh probe trả 0. Cách an toàn để thử:
bắn một alert test từ Alertmanager/PagerDuty, và chạy probe trỏ vào cổng đóng để thấy nó exit khác 0:

```bash
BASE_URL=http://127.0.0.1:9 node scripts/db-watchdog.mjs; echo "exit=$?"   # mong đợi khác 0
```

**Bằng chứng:** ảnh/log alert đã nhận, cấu hình route, thời điểm thử, người nhận.
Không thử bằng cách làm chết DB thật.

### 3.10. Rotate `OPENROUTER_API_KEY`

Làm theo `docs/SECRET_ROTATION_RUNBOOK.md` §1 (`node scripts/set-api-key.mjs`, không dán key
vào chat hay shell). Sau khi rotate:

```bash
npm run test:ai
```

**Bằng chứng:** ngày rotate, generation ID mới trong provider ledger, log `test:ai` PASS.
Không lưu key, kể cả 4 ký tự cuối.

### 3.11. Quyết định gửi dữ liệu thật tới endpoint miễn phí

Gói R2 ghi `all_costs_verified_zero` và "no real customer data was sent to AI". Endpoint miễn
phí có thể lưu hoặc dùng dữ liệu để cải thiện model, khác với endpoint trả tiền. Trước khi
đưa dữ liệu khách hàng thật vào:

1. PMO/CEO đọc chính sách dữ liệu của provider và `docs/DATA_DECISIONS_REQUIRED.md`
   (tầng A đã chốt solo; bảng chữ ký đôi vẫn trống nếu muốn ký).
2. Ra quyết định bằng văn bản: cho phép, hoặc chặn dữ liệu thật (chỉ dùng dữ liệu tổng hợp).
3. Nếu cho phép, ghi điều kiện (loại dữ liệu, cách ẩn danh, ai duyệt) và lưu văn bản đó.

**Trạng thái 2026-12-07:** chủ dự án chọn **P7 = b — cho phép gửi dữ liệu thật**
(`docs/DECISION_SHEET_VI.md`). Đây là quyết định cấp chủ dự án, ghi trong phiếu;
vẫn cần văn bản ký chính thức trước khi production và vẫn phải ghi điều kiện ẩn danh
+ người duyệt. Chưa có văn bản ký thì môi trường production **không** được coi là đã
đủ điều kiện gửi dữ liệu khách hàng.

**Bằng chứng:** văn bản quyết định có chữ ký (hoặc phiếu chốt P7 được đơn vị phê
duyệt). Không có văn bản đó thì mặc định là **không gửi**.

---

## 4. Bẫy đã đo được

Đây là những chỗ đã từng làm người vận hành tưởng hệ thống ổn trong khi nó không ổn.

| Bẫy | Vì sao tưởng là ổn | Cách đo đúng |
|---|---|---|
| Service `active` nhưng API không sẵn sàng | `systemctl is-active` chỉ nói tiến trình còn sống. Đã từng: `pmo-api.service` báo `active` trong khi `/api/ready` trả 503 vì Postgres đã chết. | Luôn đo bằng `/api/ready` (chạm DB). `/api/health` cố ý không chạm DB nên **không** dùng để kết luận. |
| `/api/health` 200 suốt khi DB chết | Liveness không truy vấn DB. Đã từng: DB chết lúc 07:55, phát hiện 19:38, gần 12 giờ hỏng im lặng. | Cùng lý do trên: dùng `/api/ready` cho cảnh báo. |
| `pg-ctl.sh` báo thành công mà Postgres không chạy | Script cũ kiểm pid file thay vì hỏi cổng, nên no-op vẫn báo "PG already running". | Lệnh khôi phục phải tự xác nhận bằng `psql -c 'SELECT 1'` hoặc `pg_isready`, và lỗi phải liệt kê chỗ đã thử. |
| Có file backup ⇒ tưởng restore được | `pg_dump` chỉ chứng minh dump ghi ra được. Đã từng có file dump hỏng, và owner bị RLS nên dump ra dữ liệu rỗng. | Restore vào database tạm và so hash (`scripts/backup-restore.mjs`). Kiểm cả `BACKUP_DATABASE_URL` là role riêng. |
| Migration "đã chạy" vì service restart xong | Restart không chạy migration. | Đọc `/api/ready` (liệt kê `pending` + `drift`) và dump `schema_migrations`. |
| Cổng 3000 bận nhưng tưởng server mới đang chạy | Tiến trình mới chết `EADDRINUSE`, `/api/health` của server cũ vẫn 200. | Kiểm tra `ss -ltnp` / pid file, và so `/api/health` `uptime_s` với thời điểm vừa start. |

---

## 5. Checklist trước khi tuyên bố production

Chỉ được coi là xong khi **tất cả** mục dưới đây có receipt, không chỉ có ghi chú:

- [ ] `0` migration pending và `0` drift — `/api/ready` body có `pending: []`, `drift: []`.
- [ ] `/api/ready` trả **200** (không phải chỉ service active, không phải `/api/health`).
- [ ] Backup trước migration có file + sha256, và restore drill có receipt `status: PASS`.
- [ ] `GET /api/admin/production-readiness` trả `ready: true` (không còn mục `fail`), hoặc mọi mục `fail` còn lại có văn bản chấp nhận của PMO/CEO.
- [ ] TLS hoạt động và `TRUST_PROXY` đặt đúng số hop.
- [ ] Secret nằm trong secret manager, **không** nằm trong image; image đã qua phép thử `PASS-no-env-in-image`.
- [ ] `OPENROUTER_API_KEY` đã rotate sau lần chia sẻ gần nhất và `npm run test:ai` PASS.
- [ ] Cảnh báo `/api/ready` đã bắn thử và có người nhận.
- [ ] Có quyết định có chữ ký về việc gửi dữ liệu thật tới endpoint miễn phí (P7 = b đã chốt 2026-12-07; còn chờ ký chính thức).
- [ ] UAT Pha 10 (tầng B) đã chạy checklist và có biên bản ký (`docs/UAT_PHASE10_VI.md`); bảng chữ ký tầng A trong `docs/DATA_DECISIONS_REQUIRED.md` đã ký nếu tổ chức cần chữ ký đôi.

Hiện tại: **chưa đạt** — ít nhất mục 1 (migration) và 3 (`/api/ready` 200) chưa có, nên các mục
khác cũng chưa thể kiểm trên production. Tầng B (UAT) và tầng C (production) là hai câu hỏi
riêng: xem `docs/ACCEPTANCE_STATUS_VI.md`.

---

## 6. Đã có trong runbook khác (không lặp lại)

| Tài liệu | Đã phủ | Phần còn thiếu cho production |
|---|---|---|
| `docs/DEPLOY_INTERNAL_RUNBOOK.md` | Cài Node/Postgres, `.env`, build, `init.js`, chạy systemd, watchdog DB, đo tải, bốn mục cấu hình bắt buộc | Chưa có ma trận hạng mục + receipt; TLS/restore/Docker vẫn nằm ở mục "Chưa được kiểm chứng" |
| `docs/SECRET_ROTATION_API_KEY` (`SECRET_ROTATION_RUNBOOK.md`) | Rotate key, phạm vi phơi bày, `.dockerignore`, kiểm image sạch, quy ước nơi lưu secret | Chưa có bằng chứng rotate lần gần nhất; chưa có secret manager thật |
| `docs/INCIDENT_RUNBOOK.md` | Xử lý khi sự cố đã xảy ra: auth, SSE, RLS, storage, backup hỏng, retention, đối soát, AI lỗi | Không có phần "trước production": cảnh báo, TLS, nghiệm thu |
| `docs/ACCEPTANCE_STATUS_VI.md` | Nguồn sự thật ba tầng: A quyết định dữ liệu, B UAT UI, C production | Tầng C ở đó chỉ tóm tắt; checklist chạy được và bằng chứng từng mục nằm trong tài liệu này |

---

## 7. Việc cần người dùng cung cấp môi trường

Những mục này không tự làm được trên máy hiện tại:

1. **Quyền chạy migrate trên DB vận hành** (có phê duyệt + backup) — người dùng/OPS chạy theo §3.1.
2. **Máy có Docker** cho build image (§3.4).
3. **Tên miền + chứng chỉ TLS + quyền sửa reverse proxy** (§3.6).
4. **Secret manager của hạ tầng** và quyền ghi secret (§3.7).
5. **Kênh cảnh báo** (PagerDuty/Grafana/email) và người nhận trực (§3.9).
6. **Quyết định của PMO/CEO** về dữ liệu thật gửi endpoint miễn phí (§3.11) và các mục trong `docs/DATA_DECISIONS_REQUIRED.md`.

Khi có môi trường, chạy lại đúng lệnh trong bảng §2 và lưu receipt cạnh tài liệu này. Mục nào
chưa có receipt thì giữ nguyên `CHƯA CHẠY` / `CHƯA CÓ BẰNG CHỨNG` — không nâng trạng thái bằng
lời giải thích.
