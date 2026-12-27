# O-NEXUS — Cẩm nang Tổng thể: Tech Stack, Chức năng, Hướng dẫn Demo Pitch Hoàn hảo & Tầm nhìn Hệ sinh thái

> **Ngày kiểm tra hiện trạng:** 2026-12-23 · **Nhánh:** `redesign/core-clean` (HEAD `2804967`, đồng bộ `origin/main`)
> **Ghi chú dữ liệu sạch:** Bản cài mới (`npm run setup`) luôn khởi tạo hệ thống **rỗng** (0 dự án, chỉ 1 tenant + 1 admin bootstrap). Cặp dự án demo **`PITCH-2026`** / **`PITCH-LIVE`**, 8 tài khoản vai trò và 7 tệp tại `data/pitch-demo-pack/` được tạo **opt-in** bằng `scripts/pitch-demo-setup.mjs --force`.

---

## 0. Kết quả Kiểm tra Hiện trạng Thực tế (đo ngày 2026-12-23)

| Hạng mục | Trạng thái | Chi tiết đã đo thực tế |
|---|---|---|
| **Dịch vụ DB & API** | ✅ LIVE | `pmo-db.service`: `active` · `pmo-api.service`: `active` · `/api/health` = `200`, `/api/ready` = `200` (`latency_ms: 1`), SPA `/` = `200` |
| **Runtime & Build** | ✅ SẴN SÀNG | Node `v26.7.0` · npm `11.19.0` · `frontend/dist/index.html` (`2026-12-20 08:48`) mới hơn các file sửa trong `frontend/src/` (`2026-12-20 03:40`) · `index-*.js` = `296K` (có nén gzip ở `backend/src/index.js`) |
| **PostgreSQL Schema** | ✅ CHUẨN | **PostgreSQL 16.15** · extensions: `vector` (`0.8.6`), `pg_trgm` (`1.6`), `plpgsql` (`1.0`) · **124** bảng base · **115** migration đã apply · **122/124** bảng bật **Row-Level Security (RLS)** (2 bảng cố ý không RLS: `auth_revoked_jti`, `schema_migrations`) |
| **Dự án Demo Live** | ✅ ĐỦ | `PITCH-2026` (`id=1622`, *Tổ hợp Tháp Tài chính Saigon Horizon*): 4 tệp nguồn SHA-256 (`SH-01`..`SH-04`), 6 submittals, 2 PO, 8 hạng mục tiến độ, 5 liên kết CPM, 4 zone có polygon, 3 sự cố mở (`CRITICAL`/`HIGH`/`MEDIUM`), 3 PR (`SH-PR-01` `PAID` 6 tỷ, `SH-PR-02` `APPROVED` 4.2 tỷ, `SH-PR-03` `PENDING` 3.1 tỷ). · `PITCH-LIVE` (`id=1623`): 4 zone, **0 upload** (sẵn sàng nạp trực tiếp 0 → 4/4). |
| **8 Tài khoản vai trò** | ✅ ĐỦ | `admin@hbg.com`, `ceo@hbg.com` (`role=pmo, is_ceo=true`), `pm@hbg.com`, `pmo@hbg.com`, `site@hbg.com`, `technical@hbg.com`, `procurement@hbg.com`, `accounting@hbg.com` (mật khẩu demo: `admin123`) |
| **Bộ tệp Demo Pack** | ✅ 7/7 TỆP | `data/pitch-demo-pack/` có đủ `01_...xlsx` đến `07_Bo_ho_so_Batch_Upload.zip` |
| **Cấu hình AI hiện tại** | ⚠️ LƯU Ý | `ai_provider_configs` đang trỏ `openrouter`: `nvidia/nemotron-3-ultra-550b-a55b:free` + `nvidia/nemotron-3.5-lightning:free` (chat) và `nvidia/nemotron-3.5-embed-1b:free` (embed). **Cần thử trước giờ G**; nếu chậm >10s hoặc rate-limit thì bật **Chế độ nhanh từ dữ liệu gốc** (`ai-model-off`). Tránh luồng phụ thuộc embed khi pitch. |
| **Trạng thái Git (Working tree)** | ⚠️ LƯU Ý | Có **72 file sửa chưa commit** (`+872 / -466` dòng), gồm nén gzip + immutable cache `/assets/*` + trả `404` chuẩn cho asset thiếu trong `backend/src/index.js`, tinh chỉnh redacted prose + giữ trích dẫn gốc trong `backend/src/lib/ai/metric-qa.js`, bổ sung Checklist Giờ G trong `docs/PITCH_DEMO_PLAYBOOK_VI.md`, và tinh chỉnh UI/UX + i18n trên frontend. **Không commit/push hoặc `git checkout` giữa lúc pitch.** |
| **Dự án Dừng / Đóng** | ⚠️ LƯU Ý | Có sẵn `DEMO-05` (`id=1601`, nhãn tạm dừng, `status='ACTIVE'`) và `DEMO-06` (`id=1602`, `status='CLOSED'`). Bảng `project_suspensions` hiện có `0` bản ghi — nếu muốn trình diễn quy trình tạo/duyệt tạm dừng đầy đủ, thao tác trực tiếp trên màn `/hq/suspensions` hoặc giới thiệu `DEMO-06` (đã đóng vẫn giữ nghĩa vụ). |
| **Kịch bản `CTL-02`** | ✅ TÍNH TRỰC TIẾP | `pillar_scenarios` khởi đầu là `0` dòng vì `CTL-02` được **mô phỏng trực tiếp (on-demand)** khi bấm **Đề xuất AI** / **Mô phỏng** trên `CommandCenter` (không cần seed sẵn). |

---

## 1. Tech Stack & Quy mô Kiến trúc (Verified Codebase)

### 1.1 Tổng quan Ngăn xếp Công nghệ

| Tầng | Công nghệ & Phiên bản | Vai trò & Điểm nổi bật |
|---|---|---|
| **Frontend SPA** | **React `19.2.8`** · **React Router `7.18.3`** · **Vite `8.2.2`** · **oxlint `1.79.0`** (`--deny-warnings`) | ESM thuần, không TypeScript nặng nề; **94 component `.jsx`**; lazy-load tách bundle theo route (`index-*.js` chỉ **296K** trước gzip); song ngữ **VI / EN** chuyển trực tiếp không reload. |
| **BIM 3D (Lazy-loaded)** | **Three.js `0.186.0`** · **web-ifc `0.0.77`** (WebAssembly) | Tách riêng chunk `BimViewer` (3.9M, chỉ tải khi mở `/hq/bim/:uploadId`, không làm nặng bundle chính); đọc mô hình IFC ngay trên trình duyệt với lọc theo lớp (Tường, Sàn, Cột, Dầm, Mái, Cửa…). Backend parse metadata streaming (`bim-parse.js`, giới hạn `50k` dòng / `200MB`, zero-dep). |
| **Backend API** | **Node.js `26.7.0`** (yêu cầu Node 22+, ESM) · **Express `4.22.3`** · **61 router** · **122 module `lib/`** · **16 ingest adapter** | Phục vụ cả REST API lẫn SPA tĩnh trên **1 cổng** (có nén gzip stream + cache `immutable` cho `/assets/*`). Không ORM nặng: viết SQL tường minh qua wrapper `db.prepare()` có kiểm soát trộn `?`/`$N`, `savepoint()` và `withClientTx()`. |
| **Cơ sở dữ liệu & Vector** | **PostgreSQL `16.15`** + **`pgvector 0.8.6`** + **`pg_trgm 1.6`** | **124 bảng**, **115 migration** có checksum ledger (`schema_migrations`), **122/124 bảng bật RLS** cách ly đa tenant bằng GUC `app.current_tenant` + `AsyncLocalStorage`, pool ứng dụng non-superuser tách biệt pool owner. |
| **Xử lý Dữ liệu & Tệp** | **`@e965/xlsx 0.20.3`** · **`multer 1.4.5-lts.1`** · **ZIP reader thuần** (`lib/zipread.js`) · **`@aws-sdk/client-s3 3.1133`** | Lưu trữ **content-addressed `SHA-256.ext`** (driver `local` và `s3`/MinIO/R2/Viettel qua `S3_EMULATOR=1` khi test) — tự khử trùng dung lượng byte, tối đa 50MB/tệp thường, 200MB bulk ZIP. |
| **AI & Đa nhà cung cấp** | **Zero-SDK native `fetch`** · **OpenAI / Anthropic / Google Gemini / OpenRouter** · `AI_MOCK=1` | Không khóa chặt vào một hãng LLM; cấu hình route chat/embed theo tenant trong DB nhưng **API key chỉ đọc từ biến môi trường**; có hàng đợi Postgres `ai_answer_jobs` (`FOR UPDATE SKIP LOCKED`, lease 60s, retry backoff, giới hạn theo tenant/user). |
| **Realtime & Bảo mật** | **SSE** (`routes/stream.js`) · **`jsonwebtoken 9.0.3`** · **`bcryptjs 3.0.3`** · **TOTP MFA (RFC 6238)** · **OIDC SSO (PKCE S256)** · **`express-rate-limit 8.7.0`** | SSE xác thực bằng **vé dùng 1 lần TTL 45s** (chống rò JWT trên query string, thu hồi qua `auth_revoked_jti`); Refresh token rotation phát hiện tái sử dụng; MFA + SSO đều zero-dep bằng `node:crypto` và `fetch`. |
| **Tích hợp Doanh nghiệp** | **`ssh2 1.17.0`** (ERP SFTP push) · **`nodemailer 10.0.10`** · **Webhook ERP** | Đẩy sổ cái AP CSV ra máy chủ kế toán SFTP (retry 3 lần, ghi `erp_push_log`); cảnh báo email tự động. |
| **Kiểm thử & Chất lượng** | **`@playwright/test 1.62.1`** · **`tests/e2e/`** (399 file `.mjs`, đo ngày 2026-12-23) · CI 14 suite + Scratch DB (`with-test-db.mjs`) | Không chỉ unit test mà kiểm cả UI desktop/mobile, RLS, concurrency, refresh-reuse, secrets hygiene, schema audit và tài liệu (`check-docs-status.mjs`). |

### 1.2 Sơ đồ Kiến trúc Tổng thể

```mermaid
flowchart TB
  subgraph Client["Trình duyệt & Hiện trường"]
    HQ["HQ Web SPA (React 19 + Vite 8)<br/>14 nhóm màn hình + VI/EN"]
    Field["Mobile Hiện trường /field (390px)<br/>Online-only, quyền tách biệt"]
    BIM["BIM 3D Viewer (Lazy)<br/>Three.js + web-ifc WASM"]
  end

  subgraph API["O-NEXUS Core Backend (Node ESM + Express 4)"]
    Auth["Auth & Gate Layer<br/>JWT + Refresh + MFA + OIDC SSO<br/>RBAC 8 vai trò x 17 module (fail-closed)"]
    Ingest["Foundry-style Ingest Engine<br/>16 adapter + Schema Profiler + Dedup SHA-256<br/>Skip Summary / Pending Payment Guard"]
    Engines["Động cơ Xác định (Zero-Hallucination)<br/>CPM & Nén lịch (CTL-01..06) · Pillar Gates (G1..G5)<br/>Micro-Integer Money · Legal Regime & Working-Day Clock"]
    AI["AI Orchestrator (15 modules)<br/>Multi-provider fetch + Metric QA<br/>Prose Figure Redaction + ai_answer_jobs"]
    SSE["Realtime SSE<br/>Single-use 45s ticket + 25s heartbeat"]
  end

  subgraph Data["Lưu trữ & Tích hợp"]
    PG["PostgreSQL 16.15<br/>124 bảng · 122 RLS · 115 migrations<br/>pgvector 0.8.6 + pg_trgm 1.6"]
    OBJ["Content-Addressed Storage<br/>SHA-256.ext (Local / S3-compatible)"]
    ERP["ERP / Bên ngoài<br/>SFTP AP Push · Webhook · SMTP"]
    LLM["LLM Providers<br/>OpenAI · Anthropic · Gemini · OpenRouter"]
  end

  HQ --> Auth
  Field --> Auth
  BIM --> Auth
  Auth --> Ingest
  Auth --> Engines
  Auth --> AI
  Auth --> SSE
  Ingest --> PG
  Ingest --> OBJ
  Engines --> PG
  AI --> PG
  AI -.->|"Chỉ giải trình/xếp hạng<br/>(không tính số)"| LLM
  SSE --> HQ
  API --> ERP
```

---

## 2. 7 Công nghệ Mang Yếu tố Quyết định (The Decisive Tech Moats)

Đây là phần quan trọng nhất để thuyết phục CTO, hội đồng kỹ thuật và VC hiểu vì sao O-NEXUS **không phải một bản CRUD dashboard làm lại Procore**:

### (1) Số nguyên Micro (`toMicros` / `fromMicros` / `quantize4`) — Loại bỏ sai số số thực trong tài chính & khối lượng
- Driver `pg` trả `NUMERIC(18,4)` dưới dạng JS `number` (float), nơi `0.1 + 0.2 > 0.3`. Với hợp đồng xây dựng hàng trăm tỷ và khối lượng nghiệm thu cộng dồn, sai số float gây lệch đối soát và lọt lỗi `CHECK` ở DB (HTTP 500).
- `backend/src/lib/num.js` quy đổi mọi giá trị về **số nguyên micro (`×1e6`)** trước khi cộng/trừ/so trần, và làm tròn `quantize4` trước khi kiểm điều kiện `> 0` để **giá trị đem kiểm tra chính là giá trị được ghi xuống DB**.

### (2) Adaptive Foundry-Style Ingest + Schema Profiler song ngữ + Content-Addressed Provenance
- **Không ép khách hàng bỏ Excel/Primavera.** `backend/src/lib/schema-profile.js` quét tự động dòng header (trong 25 dòng đầu), suy luận kiểu dữ liệu từng cột (`date`, `percent`, `currency`, `number`, `text`), tính **tỷ lệ phủ dữ liệu (`fill_rate %`)**, trích mẫu thực tế và gợi ý `doc_type` song ngữ VI/EN trước khi ghi bất kỳ dòng nào vào bảng nghiệp vụ.
- **Chống cộng trùng hai nguồn & chống tự ghi đã trả tiền:** Bộ phân loại tự gắn `SKIPPED_REFERENCE` cho sheet/file tổng hợp, `SKIPPED_FORMAT` cho tệp không phải bảng trong ZIP hỗn hợp, băm **SHA-256** lưu tệp gốc bất biến, chặn `409 UPLOAD_ALREADY_COMMITTED` khi commit trùng, và ép mọi đề nghị thanh toán nạp từ file dừng ở **`PENDING` (chờ đối soát tay)**.
- **Luồng `configure → preview → commit`** có `pg_try_advisory_lock`, upsert idempotent và sinh **Đồ thị truy vết (`File → Bảng → Dòng`)** ngay Bước 4.

### (3) Động cơ CPM Thuần & Mô phỏng Kịch bản `CTL-01` → `CTL-06` với Khóa Chống Lệch Nền
- `backend/src/lib/cpm.js` là tập hàm **thuần (pure, không phụ thuộc DB)**: hỗ trợ 3 loại liên kết `FS`/`SS`/`FF` + `lag_days`, phát hiện chu trình bằng DFS (trả đường vòng chính xác), Kahn topological sort, forward/backward pass, float và đường găng.
- `backend/src/lib/schedule-planner/recovery.js` sinh 5 nhóm phương án tăng tốc xác định (`ACCEPT_DELAY`, `RESEQUENCE`, `PHASE_SCOPE`, `ADD_WORKERS`, `OVERTIME`) từ cùng một snapshot có quyền — phương án nào thiếu bằng chứng định mức/quyền chồng lấn sẽ trả **`UNAVAILABLE` kèm danh sách `missing_inputs`**, tuyệt đối không bịa số.
- Mọi áp dụng baseline (`CTL-02`...) đều **ghim `schedule_fingerprint_after`** lúc apply và so sánh lại khi rollback để chặn trường hợp hoàn tác đè lên kịch bản mới hơn.

### (4) Kiến trúc AI "Zero-Hallucination" (Redacted Prose + Schema Validation + Verbatim Evidence Card)
- Trong `backend/src/lib/ai/metric-qa.js`, đây là kỹ thuật rất đáng kể để pitch cho VC kỹ thuật:
  1. Engine xác định tính toàn bộ con số (`claims`) cùng `source_ids` từ dữ liệu dự án **trong phạm vi quyền của người hỏi** (`retrieval.js: SOURCE_ACCESS` chặn `SITE` đọc dữ liệu tài chính ngay từ tầng truy vấn).
  2. Văn bản nguồn gửi cho LLM bị **che hết chữ số** (`narrativeText()` thay số bằng `…`).
  3. Đầu ra JSON của LLM bị kiểm tra **nghiêm ngặt bởi `validateAnswerSchema` + `proseHasFigure`** (bắt cả chữ số Ả Rập, số toàn giác, lẫn từ chỉ số tiếng Việt *"một/hai/tỷ/triệu..."* và tiếng Anh). Nếu model lỡ bịa 1 con số trong văn xuôi → **từ chối ngay và rơi về template xác định**.
  4. Sau khi qua kiểm định, hệ thống gắn lại **trích dẫn nguyên bản (`narrativeDisplay`)** lên thẻ bằng chứng có nút mở thẳng `ObjectDrawer` và tải tệp gốc SHA-256.
- Kết hợp **chế độ tắt LLM (`ai-model-off`)** vẫn trả lời xác định <1s, và hàng đợi **Postgres `ai_answer_jobs`** (`FOR UPDATE SKIP LOCKED`, kiểm tra lại quyền/token_version trước khi chạy job nền!).

### (5) PostgreSQL RLS Đa Tenant Thực thụ + Fail-Closed RBAC + Chống Tiết lộ Tồn tại (`404` Non-Disclosure)
- **122/124 bảng bật RLS** với chính sách `app_tenant_unset() OR tenant_id = app_current_tenant()` kết hợp `AsyncLocalStorage` trong `requireAuth` và app role **non-superuser** (tránh bẫy superuser bypass RLS và bẫy `NULL` khi cron chạy nền không có GUC).
- Ma trận chuẩn **8 vai trò × 17 module** (`permissions.js`), cùng tầng `permission-middleware.js` mặc định **fail-closed**: dự án ngoài phạm vi hoặc tệp tài chính không đủ quyền (`SITE` tải `supplier_payment`/`payment_ar`) trả **`404` (ẩn sự tồn tại)** thay vì lộ thông tin `403`.
- Mọi chuyển trạng thái đều đi qua `checkTransition()` + `withAudit` (ghi nghiệp vụ và `audit_log` trong **1 transaction duy nhất**).

### (6) Đồng hồ Ngày nghiệp vụ (`Asia/Ho_Chi_Minh`) & Luật Pháp lý Dạng Dữ liệu Cấu hình
- Server/Postgres chạy UTC sẽ biến `CURRENT_DATE` lúc `00:00–07:00` giờ VN thành *hôm qua*. O-NEXUS dùng `BUSINESS_TODAY_SQL` / `businessToday()` theo `Asia/Ho_Chi_Minh` và `timestamptz` cho mốc thời gian.
- **Song hành 2 chế độ hợp đồng** (`pre_2026_07` & `post_2026_07`): `lib/payment-due.js` tính hạn thanh toán **14 ngày làm việc** (trừ T7/CN và `site_holidays`) neo vào **ngày nộp hồ sơ** (`request_date`, không neo ngày duyệt để ngăn trì hoãn duyệt kéo dài hạn).
- **Mẫu biểu pháp lý là dữ liệu có version** (`lib/legal-templates.js`): chỉ trạng thái `ACTIVE` có `lawyer_opinion_ref` mới được phát hành, sẵn sàng cập nhật khi nghị định đổi mà không sửa code.

### (7) Dừng / Đóng Dự án Không Mất Mạch Nghĩa vụ (`suspensions/service.js`)
- Khi tạm dừng (`project`, `zone`, hoặc `package`), hệ thống **khóa nguồn lập kế hoạch, chụp `captureSnapshot` baseline + đơn giá tham chiếu tại ngày dừng**, chống stale bằng `suspensionFingerprint` (kết hợp cả `project_history_events`).
- Hiện trạng thi công được đóng băng để quay lại đúng điểm dừng, trong khi **đồng hồ nghĩa vụ (bảo lãnh, thanh toán, giữ lại bảo hành)** vẫn chạy xuyên toàn danh mục.

---

## 3. Bản đồ Đầy đủ Chức năng Sản phẩm (Full Feature Map)

### 3.1 Bốn Trụ cột Nối vòng Có Cổng (`lib/pillar-gates.js`)

| Cổng | Luồng chặn / điều kiện | Ngưỡng mặc định (cấu hình được) | Độ trễ điển hình nếu tắc |
|---|---|---|---|
| **G1** | Trụ 1 (Bản vẽ Shop) → Trụ 2 (Vật tư MSB) | `shop_approved_pct ≥ 80%` | 1–3 tuần |
| **G2** | Trụ 1 (BPTC) → Trụ 3 (Huy động thi công) | `shop_approved_pct ≥ 80%` | Tức thời – 1 tuần |
| **G3** | Trụ 2 (Vật tư về kho) → Trụ 3 (Huy động hiệu quả) | `material_arrived_pct ≥ 70%` | 2–8 tuần |
| **G4** | Trụ 3 (Khối lượng hoàn thành) → Trụ 4 (Thanh toán) | `schedule_done_pct ≥ 1%` | 2–4 tuần |
| **G5** | Trụ 4 (Dòng tiền thu) → Trụ 2 (Đặt hàng đợt sau) | `payment_paid_pct ≥ 50%` | Theo chu kỳ dòng tiền |

> Mỗi cổng bật/tắt và đổi ngưỡng theo từng dự án hoặc default tenant trong bảng `pillar_gate_configs`. Layer chưa đủ điều kiện hiển thị **"Chờ điều kiện"** thay vì số trống gây hiểu nhầm.

### 3.2 Toàn bộ Phân hệ & Màn hình chính

| Nhóm | Route tiêu biểu | Chức năng chính |
|---|---|---|
| **Điều hành & Phòng điều hành sống** | `/hq`, `/hq/command`, `/hq/attention`, `/hq/projects`, `/hq/otd` | Tổng quan danh mục & 4 trụ cột; **bộ lọc liên thông** giữa Bản đồ Polygon theo Zone, Gantt CPM, Đồ thị nguyên nhân, Hộp thư nghĩa vụ (`ball_in_court`); `ObjectDrawer` ≤ 2 cú bấm tới bản ghi & file gốc SHA-256. |
| **Trụ 1 — Kỹ thuật & Hồ sơ** | `/hq/submittals`, `/hq/shop`, `/hq/rfis`, `/hq/correspondences`, `/hq/quality`, `/hq/qa` | Sổ Shopdrawing/BPTC có phiên bản tuyến tính (`revision` khóa `FOR UPDATE`), RFI & Drawing Register, công văn, QA/QC & NCR từ biên bản kiểm tra, nút **Nạp tệp** ngay đầu trang. |
| **Trụ 2 — Cung ứng & Kho** | `/hq/procurement`, `/hq/materials`, `/hq/material` | Trình duyệt vật tư (MSB), chuỗi `MR → PO → GRN → Tồn kho`, cảnh báo lead time & thiếu hụt theo BOQ, nút **Nạp tệp** trực tiếp. |
| **Trụ 3 — Tiến độ, Nhân lực & Hiện trường** | `/hq/progress`, `/hq/wbs`, `/hq/manpower`, `/hq/daily-report`, `/field` | Đường găng CPM, S-curve, EVM & khóa kỳ (`project_period_closes`), định mức năng suất, nhật ký ngày/nhân lực/máy (duyệt xong khóa sửa — sai phải hủy kèm lý do), app **Hiện trường `/field` (390px, online-only)**. |
| **Trụ 4 — Thanh toán AP/AR & Pháp lý** | `/hq/payment`, `/hq/legal-templates` | AP 4 bước (Hợp đồng → Hóa đơn → Đề nghị → Chi trả), AR phải thu, quản lý tiền giữ lại bảo hành (`retention`), trần tạm ứng, đồng hồ 14 ngày làm việc, mẫu biểu pháp lý có version. |
| **Dữ liệu tổng quát & Truy vết (Foundry)** | `/hq/uploads`, `/hq/data`, `/hq/data-readiness`, `/hq/explorer`, `/hq/review/:id` | Upload wizard 4 bước (đơn lẻ & hàng loạt ZIP), **Schema Profiler**, Data Catalog, Data Readiness (chỉ rõ phần thiếu & nguồn cần bổ sung), Entity Explorer & Lineage Graph. |
| **Trí tuệ nhân tạo & Kế hoạch 4 mắt** | `/hq/assistant`, `/hq/plan-change`, `/hq/ai-config` | Hỏi đáp theo chỉ số (kèm trích dẫn SHA-256 + chế độ nhanh không LLM), Đề xuất tăng tốc `CTL-01`..`CTL-06`, Sandbox đối chiếu gốc, quy trình **Đề xuất → Duyệt 4 mắt → Áp dụng → Hoàn tác**. |
| **Liên tục dự án & Sự cố** | `/hq/suspensions`, `/hq/issues`, `/hq/notifications` | Tạm dừng/mở lại đúng điểm baseline, lịch sử dừng, quản lý sự cố & chỉ đạo CEO/PMO, trung tâm thông báo & SSE realtime. |
| **Quản trị, Bảo mật & Tích hợp** | `/hq/approval`, `/hq/approval-chains`, `/hq/audit`, `/hq/backups`, `/hq/bim`, `/hq/security`, `/hq/data-security`, `/hq/ops`, `/hq/settings/*` | Chuỗi duyệt L1–L5 tùy biến, Nhật ký kiểm toán xuất CSV, Sao lưu/phục hồi, **Thư viện & Trình xem BIM 3D**, cấu hình SSO/MFA/Phân quyền/Sức khỏe dự án/ERP SFTP. |

### 3.3 Gói Năng lực Thương mại (`lib/entitlements.js`) — "Hide, not Delete"

| Gói | Tính năng mở khóa |
|---|---|
| **Small** | 4 trụ cột cơ bản (`p1-basic`, `p2-single`, `p3-basic`, `p4-ap` — chưa AR), sự cố cơ bản, nhật ký/ảnh/nhân công, nạp Excel đơn lẻ, thông báo. |
| **Mid** | *Small +* lọc SLA 7d/TVGS 3d, chỉ đạo lãnh đạo, xu hướng OTD 6 tháng & theo zone, đọc AR (`ar-read`), đọc tổng quan danh mục (`portfolio-read`). |
| **Enterprise** | *Mid +* chuỗi duyệt L1–L5, danh mục đầy đủ, xuất audit CSV, bulk ZIP import (200MB), cấu hình mục tiêu KPI, AR đầy đủ (retention/VAT), **nén lịch CPM**, **mô phỏng `pillar-sim`**, **AI Assistant**, **BIM Library**, **ERP SFTP export**. |

> Cơ chế **fail-closed**: nếu giá trị `plan` lỗi hoặc thiếu, hệ thống mặc định rơi về `small` chứ không mở khóa nhầm `enterprise`. Hỗ trợ cờ ghi đè theo từng tenant (`tenants.feature_flags`: `+feature` / `-feature`).

### 3.4 Ma trận 8 Vai trò Thực chiến (Mật khẩu demo: `admin123`)

| Vai trò | Email | Màn hình gốc | Điểm trình diễn chính |
|---|---|---|---|
| **CEO / Chủ tịch** | `ceo@hbg.com` | `/hq` | Giám sát toàn danh mục, lọc Zone, AI Q&A kiểm chứng tệp nguồn SHA-256, ký duyệt bước cuối (4 mắt). **0 nút upload** (chỉ kiểm chứng & quyết). |
| **PM (GĐ Dự án)** | `pm@hbg.com` | `/hq` | Điều phối cả 4 trụ cột, tạo dự án/zone, lập đề xuất nén lịch CPM (`CTL-02`), xử lý sự cố đường găng. |
| **PMO (Kiểm soát)** | `pmo@hbg.com` | `/hq` | Kiểm soát KPI, SLA, phê duyệt hồ sơ kỹ thuật/vật tư/nhật ký/thanh toán. |
| **TECHNICAL** | `technical@hbg.com` | `/hq` | Nạp trực tiếp **Trụ 1 (`/hq/submittals`)**, xử lý RFI, công văn, QA/QC. |
| **PROCUREMENT** | `procurement@hbg.com` | `/hq` | Nạp trực tiếp **Trụ 2 (`/hq/procurement`)**, vận hành `MR → PO → GRN`. |
| **ACCOUNTING** | `accounting@hbg.com` | `/hq` | Nạp trực tiếp **Trụ 4 (`/hq/payment`)**, đối soát tay PR `PENDING` & ghi nhận chi trả. |
| **SITE** | `site@hbg.com` | `/field` (390px) | Nhập nhật ký ngày/nhân lực/khối lượng; **bị chặn tuyệt đối dữ liệu tài chính** (`403` trên API tài chính, `404` khi tải tệp nguồn thanh toán, AI không truy xuất được dòng tiền). |
| **ADMIN** | `admin@hbg.com` | `/hq` | Nạp hàng loạt ZIP `/hq/uploads`, quản trị tenant, người dùng, AI config, ERP, backup. |

---

## 4. Hướng dẫn Chạy Demo & Pitch Hoàn hảo Từng Phút

### 4.1 Checklist Chuẩn bị 60 Giây Trước Giờ G

```bash
# 1. Reset sạch môi trường Demo Live (tự giữ 8 tài khoản, PITCH-2026, PITCH-LIVE & 7 tệp)
DATABASE_URL='postgresql://pmo_user:pmo_dev_pwd@127.0.0.1:5433/pmo' \
  node scripts/pitch-demo-setup.mjs --force
# → Ghi lại 2 ID vừa in ra! (Hiện tại trước khi reset: PITCH-2026=1622, PITCH-LIVE=1623)

# 2. Khởi động / xác nhận dịch vụ live
systemctl --user status pmo-db.service pmo-api.service --no-pager
curl -sS http://127.0.0.1:3000/api/ready; echo
# → Phải thấy {"status":"ok","db":{"ok":true,...}}
```

**Mở sẵn trước khi Share Screen:**
- **Tab 1:** [O-NEXUS_VC_PITCH_DECK.html](file:////wsl.localhost/Ubuntu-24.04/home/vutun/pmo_project_procore/docs/pitch/O-NEXUS_VC_PITCH_DECK.html) (offline hoàn toàn; phím `→`/`Space` chuyển slide, `N` mở **Lời thoại**, `G` lưới 14 slide, `F` toàn màn hình).
- **Tab 2:** Desktop `1920×1080` tại `http://127.0.0.1:3000` (Ngôn ngữ VI, Light mode) — đăng nhập sẵn `ceo@hbg.com` (hoặc dùng 2 profile trình duyệt: Profile A = `ceo@hbg.com`, Profile B = `technical@hbg.com`/`admin@hbg.com` để chuyển vai trong 1 giây không cần đăng xuất!).
- **Tab 3:** DevTools Responsive `390px` cho `site@hbg.com` tại `/field`.
- **File Explorer:** Mở sẵn thư mục `data/pitch-demo-pack/` (đủ 7 tệp).
- **Thử trước 1 câu hỏi AI** tại `/hq/assistant` của `PITCH-2026`. Nếu model ngoài chậm >10s hoặc lỗi → bật sẵn ô **Chế độ nhanh từ dữ liệu gốc** (`ai-model-off`).

### 4.2 Kịch bản Chuẩn VC — 12 Phút (Deck 6' + Live Demo 4.5' + Chốt 1.5')

#### Phần A — Slide Deck (`0:00 – 6:00`)
- **`0:00 – 1:45` (Slide 1–2):** Mở đầu bằng 1 câu định vị sắc nét: *"O-NEXUS không làm thêm một app ghi chép. Chúng tôi đảo ngược một gốc rễ thiệt hại nghìn tỷ trong xây dựng: thông tin đến chậm hơn vấn đề."*
- **`1:45 – 4:15` (Slide 3–8):** Đi nhanh 4 lợi thế công nghệ (*Adaptive Foundry Ingest*, *Phòng điều hành 1 màn hình ≤2 cú bấm*, *AI xác định SHA-256 + duyệt 4 mắt*, *Dừng/đóng giữ nghĩa vụ & luật cấu hình*) + cơ cấu 8 vai trò thực chiến.
- **`4:15 – 6:00` (Slide 10–13):** Thị trường Beachhead VN/ĐNÁ, khác biệt vs Excel/Procore/ERP, mô hình giá theo dự án (không giới hạn user), độ sẵn sàng kỹ thuật (Postgres 16 + pgvector + RLS + Micro-integer).

#### Phần B — Live Demo Tương tác (`6:00 – 10:30`)

| Thời lượng | Cảnh & URL | Thao tác trực tiếp | Câu chốt "Aha!" cho nhà đầu tư |
|---|---|---|---|
| **1:30** | **Cảnh 1: Nạp từ số 0 → 4/4 Trụ cột**<br/>`PITCH-LIVE` · `/hq/submittals` → `/hq/uploads` | ① Vào bằng `technical@hbg.com`, mở **Trụ 1**, bấm **Nạp tệp dữ liệu** → thả `01_Shopdrawing_ThapA_BoSung.xlsx` → Preview → Commit → chỉ **Sơ đồ truy vết `File → Bảng → Dòng`**.<br/>② Chuyển `admin@hbg.com` vào `/hq/uploads`, thả `03_Tien_do_Primavera_SaigonHorizon.xlsx` → chỉ **Schema Profiler** tự đọc cột tiếng Anh (`Start`, `Finish`, `% Complete`), `fill_rate %`, gợi ý `construction_schedule`.<br/>③ Thả tiếp `02` (Vật tư), `04` (AP → PR dừng ở `PENDING`), `05` (AR → tự bỏ sheet `Sum`), `06` (CSV không STT), `07` (ZIP hỗn hợp → `.pdf` gắn `SKIPPED_FORMAT`, `FILE START.xlsx` gắn `SKIPPED_REFERENCE`). | *"Không ép nhà thầu bỏ Excel hay Primavera ngày đầu tiên. Hệ thống tự hiểu cấu trúc, tự chống cộng trùng, tự chặn ghi đã chi tiền, và 4/4 trụ cột sáng lên ngay lập tức."* |
| **1:00** | **Cảnh 2: Phòng điều hành sống & Zone**<br/>`PITCH-2026` · `/hq` → `/hq/command` | ① Vào bằng `ceo@hbg.com`, mở `/hq`: 4 thẻ Trụ cột + **Cần xử lý** chỉ mặt `SH-PR-02: 4.2 tỷ`, `SH-SUB-01`, sự cố đường găng, ai giữ việc & số ngày trễ.<br/>② Vào `/hq/command` → tab **Mặt bằng, Lịch & Nguyên nhân** → bấm polygon **`THAP-A`** → Gantt & đồ thị nguyên nhân thu hẹp theo zone.<br/>③ Bấm hạng mục găng → mở **`ObjectDrawer`**, chỉ **Tệp nguồn + SHA-256 + nút Tải tệp gốc**. | *"CEO không đọc báo cáo chết. Một màn hình duy nhất: bấm vùng trên mặt bằng, toàn bộ góc nhìn co theo; tối đa 2 cú bấm là xuống tận file Excel gốc đã băm SHA-256."* |
| **1:30** | **Cảnh 3: AI Truy vết & Duyệt 4 mắt**<br/>`PITCH-2026` · `/hq/assistant` & `/hq/command` | ① Tại `/hq/assistant`, hỏi *"Dự án đang chậm ở đâu và vì sao?"* → chỉ thẻ **Nguồn tệp & Chứng từ gốc** → bấm trích dẫn mở `ObjectDrawer`. (Nếu mạng chậm, tích **Chế độ nhanh từ dữ liệu gốc**).<br/>② Tại `/hq/command`, bấm **Đề xuất AI** → thẻ **`CTL-02`** nén 7 ngày trên đường găng → **Xem kịch bản** → **Mô phỏng** so sánh trước/sau → xác nhận **Áp dụng làm baseline** kèm lý do (4 mắt) → bấm **Hoàn tác (Rollback)** kèm lý do. | *"AI tuyệt đối không bịa số: văn bản nguồn gửi LLM được che sạch chữ số, engine CPM tính thật. Mọi kế hoạch chạy sandbox, duyệt 4 mắt mới áp dụng và hoàn tác được nguyên vết."* |
| **0:30** | **Cảnh 4: Hiện trường, Bảo mật & Dừng/Đóng**<br/>`/field` + `DEMO-06` + `/hq/suspensions` | ① Cho xem nhanh `/field` (`390px`) của `site@hbg.com` (nhấn mạnh `SITE` **không** thấy dòng tiền và bị chặn cả ở API/AI/download).<br/>② Mở danh mục chỉ **1 dự án đã đóng (`DEMO-06`)** + màn `/hq/suspensions` (đồng hồ nghĩa vụ sống xuyên danh mục). | *"Hiện trường có UI gọn đúng việc mà không lộ đơn giá hợp đồng; dự án tạm dừng hay đóng vẫn giữ sống đồng hồ bảo lãnh và công nợ."* |

#### Phần C — Chốt Lộ trình & Q&A (`10:30 – 12:00`, Slide 14)
- Chốt rõ 3 chặng 18 tháng, Ask đầu tư và hạng mục còn mở chờ Pilot thương mại (rà soát luật sư cho mẫu biểu pháp lý + thước đo thực địa cùng khách đầu tiên).

### 4.3 Biến thể Demo Nhanh 5 Phút (Cho buổi gặp Executive / Cà phê)
1. **0:45** — Thả `03_Tien_do_Primavera_SaigonHorizon.xlsx` vào `PITCH-LIVE` để khoe **Schema Profiler** + `SHA-256`.
2. **1:15** — Chuyển `PITCH-2026`, bấm polygon `THAP-A` → mở `ObjectDrawer` tải file nguồn gốc.
3. **1:30** — Hỏi `/hq/assistant` (chế độ nhanh xác định) → bấm trích dẫn → mở `CTL-02` Mô phỏng & Hoàn tác.
4. **1:00** — Giải thích giá theo dự án (không giới hạn user) + mời thầu phụ miễn phí + mở `/field` 15 giây.
5. **0:30** — Đặt lịch buổi Pilot 1 dự án thật trong 2 tuần bằng chính bộ file Excel hiện tại của khách.

### 4.4 Kịch bản Cứu nguy Sự cố Trên Sân khấu

| Sự cố | Xử lý ngay trong < 10 giây |
|---|---|
| **LLM ngoài chậm / 429 / mất mạng** | Tích chọn **Chế độ nhanh từ dữ liệu gốc** (`ai-model-off`) → trả lời < 1 giây kèm nguyên vẹn trích dẫn `ObjectDrawer` & SHA-256. |
| **Lỡ commit dữ liệu rác vào `PITCH-LIVE`** | Chuyển sang terminal, chạy `node scripts/pitch-demo-setup.mjs --force` (~2 giây) là sạch lại toàn bộ. |
| **Slide mất Internet / CDN lỗi** | Không ảnh hưởng: `O-NEXUS_VC_PITCH_DECK.html` là 1 file tự chứa CSS/SVG/JS offline 100%. |
| **Nhà đầu tư hỏi xoáy về dữ liệu `DEMO-05`** | Giải thích thẳng: hệ thống có cơ chế đóng băng Snapshot + baseline khi tạm dừng trong `/hq/suspensions` và giữ nguyên nghĩa vụ dự án đã đóng (`DEMO-06`). |
| **Cổng 3000 lỗi / DB ngủ** | Chạy `systemctl --user restart pmo-db.service pmo-api.service` rồi đo lại `/api/ready`. |

---

## 5. Bộ 10 Câu hỏi Phản biện Khó của VC & Trả lời Chuẩn

*(Đồng bộ và nâng cấp từ `docs/PITCH_DEMO_PLAYBOOK_VI.md`)*

1. **Vì sao nhà thầu chịu rời Excel/Zalo?** → Không bắt bỏ Excel ngày đầu; họ thả chính file đang có vào, Schema Profiler tự hiểu song ngữ VI/EN, cộng tác viên/thầu phụ vào miễn phí.
2. **Thắng Procore / Autodesk ACC ở đâu?** → Procore/ACC mạnh chuẩn phương Tây nhưng đắt theo đầu user và đứt gãy với hồ sơ thanh toán AP/AR, tiền giữ lại, mẫu biểu VN/ĐNÁ. O-NEXUS là **lớp điều hành liên 4 trụ cột**, giá theo dự án không giới hạn user.
3. **AI bịa số tài chính thì sao?** → Không thể: engine toán học + số nguyên micro tính số; LLM chỉ nhận văn bản đã **che sạch chữ số**, bị chặn bởi `proseHasFigure()` (cả từ chỉ số Việt/Anh), và luôn kèm tệp gốc SHA-256. Tắt LLM vẫn chạy xác định.
4. **Chống cộng trùng số liệu / tự ghi "Đã trả" thế nào?** → `SKIPPED_REFERENCE` tự bỏ bảng tổng hợp, SHA-256 chống nạp trùng byte, advisory lock + upsert idempotent, importer luôn dừng đề nghị thanh toán ở `PENDING` chờ đối soát tay.
5. **Scale 100 khách hàng với 100 mẫu Excel thì sao?** → 4 lõi nghiệp vụ chuẩn + nhánh `generic_tabular` + Schema Profiler tự nhận diện header/type/fill-rate; không cần code parser riêng cho từng dự án.
6. **Bảo mật giá hợp đồng & đa tenant?** → **PostgreSQL RLS ở 122/124 bảng**, pool non-superuser, RBAC 8 vai trò × 17 module fail-closed, `404` non-disclosure, OIDC SSO PKCE S256, TOTP MFA, SSE ticket dùng 1 lần 45s.
7. **Kỹ sư hiện trường có moi được đơn giá qua AI không?** → Không. `SOURCE_ACCESS` lọc bảng theo ma trận quyền trước khi truy xuất ngữ cảnh AI; tải file tài chính trả `404`.
8. **Không giới hạn user có làm nổ chi phí hạ tầng?** → Chi phí chính là lưu trữ file lớn (khử trùng SHA-256, giới hạn 50MB/200MB) và LLM token (gói Enterprise + chế độ deterministic không tốn token).
9. **Trùng với MISA / Bravo / SAP không?** → Bổ trợ: ERP ghi sổ cái *sau* khi chứng từ hoàn tất; O-NEXUS ngăn đứt gãy *trước* khi tiền xuất ra và đẩy sổ AP sang ERP qua SFTP/Webhook.
10. **Mới chỉ là giao diện demo hay sản phẩm chạy thật?** → Kiến trúc thật hoàn chỉnh: PostgreSQL 16 + pgvector + RLS, 61 router, 122 lib, 16 ingest adapter, 115 migrations, 94 JSX, kiểm thử tự động CI 14 suite + E2E trình duyệt Desktop/Mobile.

---

## 6. Tầm nhìn Chiến lược Dài hạn & Hệ sinh thái O-NEXUS

### 6.1 Định vị Lõi: Từ Công cụ PMO → Hệ điều hành Dữ liệu & Trí tuệ Ngành Xây dựng

Phần mềm xây dựng thế hệ cũ thua ở chỗ chúng cố thay thế mọi app chuyên dụng (AutoCAD, Revit, Primavera, MISA, SAP) bằng một khối cồng kềnh. **O-NEXUS đi theo đúng mô hình *Ontology + Operating Layer* của Palantir Foundry:**
- Các ứng dụng chuyên sâu bên ngoài vẫn là **nơi tạo dữ liệu**.
- **O-NEXUS là lớp Hợp nhất (Integration), Kiểm soát (Control), và Trí tuệ Quyết định (Intelligence)** nằm ở trên — biến mọi file/dòng rời rạc thành **một đồ thị đối tượng sống có quan hệ nhân quả và bằng chứng gốc**.

### 6.2 Lộ trình 3 Chặng Xây dựng Hệ sinh thái (3–5 Năm)

```mermaid
flowchart LR
  P1["Chặng 1 (0–12 tháng)<br/>Wedge & Proof<br/>Chủ đầu tư + Tổng thầu VN<br/>Excel/Primavera -> 4 Trụ cột<br/>Mẫu biểu pháp lý chuẩn hoá"]
  P2["Chặng 2 (12–30 tháng)<br/>Platform & Connectors<br/>Thư viện đầu nối MISA/SAP/Bravo<br/>ACC/Procore/MS Project/P6/BIM IFC<br/>Marketplace Schema & Workflow"]
  P3["Chặng 3 (30–60 tháng)<br/>Construction Network & FinTech<br/>Hồ sơ tín nhiệm nhà thầu/NCC (đã xác thực)<br/>Bảo lãnh, Bao thanh toán, Tài trợ chuỗi cung ứng<br/>Benchmark năng suất & lead time toàn ngành"]
  P1 --> P2 --> P3
```

1. **Chặng 1 — Wedge ("Chuyển đổi số không đau") & Niềm tin Pháp lý (0–12 tháng):**
   - Triển khai Pilot trên 3–5 Chủ đầu tư / Tổng thầu vừa–lớn (5–30 dự án/DN) tại Việt Nam.
   - Chốt bộ **mẫu biểu pháp lý (`legal_templates`)** sau rà soát luật sư và hiệu chỉnh ngưỡng thực địa (thời gian từ khi phát sinh sự cố đến khi lãnh đạo hành động).
   - Dùng chính sách **"giá theo dự án, không giới hạn user + mời thầu phụ miễn phí"** để kích hoạt vòng lặp *Land & Expand*: 1 dự án pilot → toàn bộ danh mục công ty.

2. **Chặng 2 — Nền tảng Mở & Hệ sinh thái Đầu nối (12–30 tháng):**
   - Mở rộng từ *upload file* sang **đồng bộ hai chiều tự động**: kế toán (MISA, Bravo, Fast, SAP Business One), lịch (Primavera P6, MS Project), lưu trữ đám mây (Google Drive, SharePoint/OneDrive), thiết kế/BIM (Autodesk ACC, IFC server-side pipeline).
   - Chuẩn hóa **Open Ontology & SDK Connector** để đối tác tư vấn triển khai (SI) đóng gói bộ ánh xạ dữ liệu đặc thù cho hạ tầng giao thông, năng lượng, công nghiệp, cao ốc.
   - Mở rộng sang thị trường Đông Nam Á (Thái Lan, Indonesia, Philippines) nhờ kiến trúc đa ngôn ngữ + luật hợp đồng cấu hình dạng dữ liệu (`legal_regime` theo từng quốc gia).

3. **Chặng 3 — Mạng lưới Chuỗi giá trị & Dịch vụ Tài chính Xây dựng (30–60 tháng):**
   - Khi hàng trăm tổng thầu và hàng nghìn nhà thầu phụ cùng làm việc trên một luồng hồ sơ đã **chứng thực SHA-256 & nhật ký kiểm toán không thể sửa**, O-NEXUS sở hữu tài sản dữ liệu hiếm nhất ngành: **dữ liệu năng suất thực, lead time vật tư thực, lịch sử duyệt bản vẽ và kỷ luật thanh toán thực**.
   - **Tầng Ecosystem Value-Add (biên lợi nhuận cao):**
     - *Supply-Chain Finance & Factoring:* Ngân hàng/tổ chức tài chính tài trợ hóa đơn AP/AR đã qua cổng nghiệm thu G4 và xác thực chứng từ gốc, giảm mạnh rủi ro gian lận hồ sơ khống.
     - *Bảo hiểm & Bảo lãnh số:* Theo dõi trực tiếp đồng hồ bảo lãnh thực hiện hợp đồng / bảo hành từ dự án đang chạy lẫn tạm dừng.
     - *AI Copilot Dự báo Toàn ngành:* Cảnh báo sớm rủi ro chậm trễ theo loại công trình, mùa vụ, khu vực và năng lực thầu phụ trước nhiều tuần.
     - *Hộ chiếu Năng lực (Verified Contractor Graph):* Thầu phụ có lịch sử hoàn thành đúng hạn trên O-NEXUS sẽ dễ trúng thầu và được cấp hạn mức vật tư/tín dụng tốt hơn — tạo **hiệu ứng mạng lưới hai chiều (network effect)** không thể sao chép.

### 6.3 Lợi thế Cạnh tranh Dài hạn (Compounding Moats)
1. **Dữ liệu nối vòng có chứng từ gốc (Closed-Loop Provenance Graph):** Càng dùng lâu, lịch sử định mức, lead time, vòng duyệt TVGS và lịch sử thầu phụ của từng tenant càng chính xác — chi phí chuyển đổi tăng tự nhiên.
2. **Mạng lưới Đa bên Miễn phí ở Rìa (Free Edge Collaboration):** Mời thầu phụ/tư vấn/nhà cung cấp miễn phí biến mỗi khách hàng thành một kênh phân phối tự nhiên (PLG B2B).
3. **Kiến trúc Tin cậy cho Ngành Rủi ro Cao:** Micro-integer + Deterministic Engine + Zero-Hallucination AI + 4-Eyes + Dual Legal Regime là rào cản kỹ thuật khó bị bắt chước nhanh bởi các app dashboard mỏng.

### 6.4 Thước đo Thành công Thực sự (North Star Metrics)
Không đo bằng số màn hình hay biểu đồ đẹp:
1. **Time-to-Detect & Time-to-Act:** Rút ngắn thời gian từ lúc bản vẽ/vật tư/hồ sơ trễ tại hiện trường đến khi người có thẩm quyền thấy và phát lệnh hành động.
2. **Meeting Transformation:** Tỷ lệ thời gian họp giao ban dành cho *quyết định hành động* thay vì *đọc và cãi nhau về số liệu*.
3. **Verified Adoption & Expansion:** % dự án trong danh mục khách hàng nạp dữ liệu đều hàng tuần, tỷ lệ mời thầu phụ ngoài thành công và Net Revenue Retention (NRR) khi mở rộng gói & dự án.

---

## 7. Tài liệu Đồng hành

- **Slide Deck tương tác 14 slide (offline + lời thoại + PDF):** [O-NEXUS_VC_PITCH_DECK.html](file:////wsl.localhost/Ubuntu-24.04/home/vutun/pmo_project_procore/docs/pitch/O-NEXUS_VC_PITCH_DECK.html)
- **One-Pager tóm tắt cho nhà đầu tư:** [PITCH_ONE_PAGER_VI.md](file:////wsl.localhost/Ubuntu-24.04/home/vutun/pmo_project_procore/docs/PITCH_ONE_PAGER_VI.md)
- **Playbook ngắn gọn trên sân khấu & Checklist Giờ G:** [PITCH_DEMO_PLAYBOOK_VI.md](file:////wsl.localhost/Ubuntu-24.04/home/vutun/pmo_project_procore/docs/PITCH_DEMO_PLAYBOOK_VI.md)
- **Script khôi phục demo:** [pitch-demo-setup.mjs](file:////wsl.localhost/Ubuntu-24.04/home/vutun/pmo_project_procore/scripts/pitch-demo-setup.mjs) · **Test E2E 8 vai trò:** [pitch-demo-e2e.mjs](file:////wsl.localhost/Ubuntu-24.04/home/vutun/pmo_project_procore/tests/e2e/pitch-demo-e2e.mjs)
