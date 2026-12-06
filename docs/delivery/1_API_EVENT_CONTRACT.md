# 1. Đặc tả giao tiếp API và sự kiện

PMO dùng REST JSON trên cùng origin `/api`. Express phục vụ React build; PostgreSQL là nguồn nghiệp vụ. Tài liệu này tập trung vào luồng AI và kiểm soát thay đổi. Danh sách route chi tiết nằm trong `backend/src/routes/`; không thay thế hợp đồng upload hiện hữu.

## Quy ước chung

- Đăng nhập: `POST /api/auth/login` với `{email,password}`; nhận access token và rotating refresh token. Dùng `Authorization: Bearer <access token>`. Không truyền token trong query URL.
- Tenant lấy từ user đã xác thực, không tin `tenant_id` của client. App role không có superuser/BYPASSRLS. Truy cập sai dự án trả 404, thiếu quyền vai trò trả 403; dữ liệu/chuyển trạng thái không hợp lệ thường 400/422; fingerprint cũ trả 409.
- Route danh sách hỗ trợ `limit/offset` theo `readPage`; total trả qua header `X-Total-Count` ở các route tương ứng. Không coi số dòng một trang là tổng số bản ghi.
- API lỗi trả JSON `{error,code?,request_id?}` theo từng boundary. Frontend phải hiển thị lỗi/retry, không biến lỗi tải thành số 0.
- Khi tạo planner draft, gửi header `Idempotency-Key`. Replay cùng key/nội dung không tạo thêm thay đổi; không tái sử dụng key cho yêu cầu khác.

`GET /api/ready` kiểm tra kết nối DB và đối chiếu migration ledger với source hiện tại. Khi có migration chưa áp dụng hoặc checksum drift, endpoint trả `503` với `status=migration_pending|migration_drift`, danh sách `migrations.pending|drift`, `guidance` và `request_id`. Readiness không tự chạy migration; vận hành phải theo quy trình sao lưu và diễn tập trong tài liệu môi trường.

## Hub dữ liệu

- `GET /api/data-catalog?project_id=:id` trả `{datasets:[{id,available,total,last_record,quality_count,reason}]}`. Dataset theo dự án yêu cầu quyền truy cập dự án; bảng theo tenant dùng phạm vi tenant. Khi chưa chọn dự án hoặc gói không có tính năng BIM, `available=false`, `total=null` và có `reason` rõ ràng.
- `GET /api/data-catalog/tables/:dataset?project_id=:id&limit=25&offset=0&search=...&sort=...&direction=asc|desc&status=...` trả các dòng của trang hiện tại và `X-Total-Count` là tổng sau lọc. Mặc định 25 dòng, tối đa 100. Tên cột sắp xếp và điều kiện lọc được giới hạn theo dataset; truy cập sai dự án trả 404.
- Chỉ các bảng có hành động xuất hiện hữu mới hiện xuất CSV. Tổng ở hub và tổng trên bảng đều là tổng sau phạm vi/lọc, không phải số dòng trong trang.

## Metrics và hỏi đáp

`GET /api/projects/:id/metrics` trả project summary nhỏ. Dùng `section=activities|departments|project|quality`, `limit`, `offset` cho phần chi tiết. Mỗi metric có `id`, `key`, `value`, `unit`, `status`, `scope`, `as_of`, `formula_version`, `source_records` hoặc đường dẫn evidence, `provenance`, `confidence` và lý do unavailable. Không có dữ liệu/mẫu số bằng 0 thì `value=null`, không phải 0. Provenance là RECORDED / DERIVED / USER_ENTERED / ASSUMED.

`POST /api/ai/ask`:

```json
{"project_id":1,"question":"What is the SPI?","locale":"en"}
```

Có thể gửi `department_id`, `activity_id`, `since`, `model_off` khi hợp đồng scope hỗ trợ. Intent router deterministic chọn delayed / causes / changes / pillar_status / weekly_digest. Số lấy từ metrics, retrieval chỉ cung cấp bằng chứng tường thuật.

Response chính gồm `answer`, `structured_answer`, `metrics`, `citations`, `intent`, `answer_source`, `provider`, `model`, `provider_status`, `fallback`, `fallback_reason`, `as_of`, `formula_version`, `evidence_id`. `answer_source` phân biệt model / deterministic / mock. Structured answer phải đúng schema trong `backend/src/lib/ai/metric-answer.schema.json`; claims phải khớp metric và citation. Đầu ra sai được sửa một lần, rồi fallback. Không coi HTTP 200 là đáp án mô hình hợp lệ.

Rate-limited answers có thể trả `queue_url/queue_status`; GET queue URL để theo dõi QUEUED → RUNNING → DONE / EXHAUSTED / EXPIRED. Số liệu deterministic vẫn hiển thị. Lịch sử giữ đáp án trích dẫn và các số liệu đã dùng, không lưu chain-of-thought.

## Cấu hình AI và API key

CEO/Admin và feature AI được yêu cầu ở mọi endpoint cấu hình.

| Endpoint | Hợp đồng |
| --- | --- |
| GET `/api/ai/config` | Routing/cap/mock/free-only; chỉ trạng thái có key, không trả key |
| PUT `/api/ai/config` | `{configs:[{purpose,provider,model,api_key_env,priority,enabled}],monthly_cap_usd}`; kiểm tra catalog/pricing |
| GET `/api/ai/models?purpose=chat` | Catalog đủ điều kiện, không gọi inference |
| GET `/api/ai/credential` | `{provider,configured,source,encryption_ready,updated_at}` |
| PUT `/api/ai/credential` | `{api_key,reason}`; chỉ OpenRouter, mã hóa AES-256-GCM bằng DATA_ENC_KEY; audit metadata không chứa key |
| DELETE `/api/ai/credential` | `{reason}`; xóa key tenant và trở lại server environment nếu có |
| POST `/api/ai/test` | `{purpose:"chat"}` hoặc embed; kiểm tra kết nối, không phải bài đánh giá chính xác PMO |

Credential API trả `Cache-Control: no-store`. Key là write-only; không lưu trong localStorage. DATA_ENC_KEY ở ngoài DB và ngoài ZIP. Mất master key đồng nghĩa không giải mã được credential. Backup DB mã hóa và master key phải được quản lý riêng. HTTPS bắt buộc nếu truy cập ngoài máy local.

Chat chỉ dùng `nvidia/nemotron-3.5-lightning:free`; embedding chỉ dùng `nvidia/nemotron-3.5-embed-1b:free` qua OpenRouter. Catalog phải xác nhận giá bằng 0 trước mỗi lượt gọi. Không thêm model dự phòng từ biến môi trường hay tuyến cũ.

## Planner, phê duyệt, suspension/resume

- POST `/api/projects/:id/planner-drafts` body `{request:{delay_event:{activity_id,duration_working_days,reason}} ,reason,option?}` hoặc request có `target_end_date`.
- GET draft/detail/`activities` trả kết quả CPM, float, shifts, assumptions, unavailable inputs, options và KPI targets. `option` là ACCEPT_DELAY / RESEQUENCE / PHASE_SCOPE / ADD_WORKERS / OVERTIME; API đơn vẫn tạo draft; UI mới chọn một draft đã có trong decision set, không tạo thêm và không sửa lịch chính thức.
- POST `.../:draftId/explain` với `{model_off:true|false,locale}` chỉ viết giải thích/notices đã kiểm tra. PATCH `.../:draftId/notices` sửa thông báo VI/EN trong draft.
- POST `.../:draftId/approve` hoặc reject với `{reason}`: CEO/Admin, fingerprint recheck, business + audit + baseline/history trong cùng transaction. Self approval ghi author, approver, self_approved và reason. Draft infeasible/thiếu calendar không được approve.
- Suspension routes nằm dưới `/api/projects/:id/suspensions`; scope project/zone/activity-package. Approval đóng băng membership và snapshot bốn trụ cột. Resume review so sánh nguồn hiện tại rồi tạo draft; không tự release hold hay áp dụng rebaseline trước approval.
- Calendar/weight signature đọc GET `/api/projects/:id/metric-policy` để nhận fingerprint, rồi PUT policy/metric-inputs với fingerprint và reason. Chỉ người CEO/Admin rà soát ký; model không tự ký.

## Import và sự kiện

Giữ hai tiền tố: POST `/api/upload[...]` cho ghi multipart; GET `/api/uploads[...]` cho đọc. Luồng configure → preview → commit idempotent. Department mapping/data-readiness có draft/preview/validate và CEO/Admin approve riêng. Không gửi cột attendance qua correction CSV.

Business transaction ghi `audit_log` và append-only project history cùng thay đổi. Event/history snapshot có schema version và source revisions cho construction/shop_drawings/materials/payments; decoder cũ vẫn đọc sau thay đổi schema. SSE `/api/stream` dùng vé một lần từ POST `/api/stream/ticket`; không dùng bearer token trên URL. SSE là tín hiệu tải lại dữ liệu, không thay thế nguồn PostgreSQL.

GET `/api/ai/config` trả `preferred_free_models` chỉ gồm `nvidia/nemotron-3.5-lightning:free`. `effective_order` chỉ chứa tuyến đã cấu hình, bật và đúng chính sách; không tự tạo tuyến. `legacy_routes` giữ lịch sử tuyến bị loại. API không trả API key.

## Bộ phương án và demo

- POST `/api/projects/:id/decision-sets` dùng Idempotency-Key, body `{request,reason,model_off?,locale?}`; trả `{id,status,drafts,unavailable,answer_source,ranking_rule}`. Chỉ lưu tối đa bốn phương án FEASIBLE; có thể không có hoặc chỉ một phương án.
- GET `.../decision-sets/:setId`; POST `.../:setId/approve` với `{draft_id,reason}`. CEO/Admin chọn một bản, kiểm fingerprint toàn bộ set, áp dụng và đánh dấu siblings SUPERSEDED cùng audit/history/baseline trong transaction. Set đã duyệt không thể chọn bản thứ hai.
- POST `.../suspensions/:holdId/resume-decision-set` với `{resume_date,available_working_days,reason}` tạo các cửa sổ khả dụng nhỏ hơn trong capacity/rate constraints.
- GET `.../planner-drafts/:draftId/resources?limit=25&offset=0` trả mảng tài nguyên có X-Total-Count, tenant/project scope như draft; activities vẫn phân trang riêng.
- GET `/api/demo-info` chỉ trả `{is_demo,label}`; không chứa credential. DEMO_MODE chỉ chấp nhận DB pmo_guided_*.

Migration mới `9999bh_planner_decision_sets.sql`: decision sets, approved recovery evidence, draft linkage/SUPERSEDED, unique một approved draft/set, RLS/FORCE và grants backup. Không sửa migration đã áp dụng.
