# Bộ lệnh khắc phục PMO — 09/10/2026

## D. Quy tắc bắt buộc — đọc trước mọi nhiệm vụ

một nhiệm vụ một lần; đọc tệp thật trước khi sửa; không đổi tên/ý nghĩa nghiệp vụ; không nới assertion, không xóa test để qua; không chạm DB vận hành ngoài GET trong READ ONLY; không xóa tệp nếu chưa có bằng chứng trong kế hoạch; sau mỗi nhiệm vụ: build + test nhiệm vụ + commit nhỏ + một dòng artifacts/progress.log; mỗi thay đổi UI phải chụp full-page VI/EN desktop/mobile và tự mở xem trước khi xong; gặp mơ hồ thì DỪNG và ghi câu hỏi vào artifacts/questions.md, làm tiếp nhiệm vụ độc lập.

## Phạm vi và bằng chứng

Đây là kế hoạch sửa, không phải báo cáo sản phẩm đã sửa. Mốc kiểm toán `0f3eccc`; diff `67d2891^..HEAD`: 210 tệp, +11.653/−1.215 dòng. Lượt kiểm toán không sửa code sản phẩm, không truy cập DB vận hành, không khởi động lại dịch vụ vận hành, không xây lại ZIP.

Postgres riêng cổng35440; HTTP3466 có dữ liệu,3467 rỗng nghiệp vụ,3468 là clone dùng thao tác thử. App role không superuser; owner/app/backup/psql cùng cluster riêng. Bằng chứng `artifacts/audit/isolation.json` và các công cụ trong `artifacts/audit/tools/`.

Crawler có624 lượt:78path×2ngôn ngữ×2kích thước×2trạng thái,704 ảnh kể cả mở rộng. Đo layout trước CSS phục vụ chụp: không có tràn ngang gốc; bốn trường hợp sau CSS không được kết luận là lỗi sản phẩm. `.shell-content` cần mở chiều cao để fullPage chụp đủ; các bảng cuộn bên trong cần lượt bổ sung. `assistant?tab=proposals` thực tế trở về Hỏi đáp; tab đúng `drafts`. `/hq/bim/1` chưa có fixture:404 này không chứng minh viewer hợp lệ hỏng. “Empty” vẫn có danh mục/user khởi tạo.

900 yêu cầu GET dưới Admin/CEO/PM/site không có5xx. Bổ sung120lượt chụp/144ảnh ở15màn có bảng cuộn và tab drafts đúng; trạng thái drawer trong ảnh guided mobile cần đóng/chụp riêng trước khi đọc form. Chưa thử mọi mutation hoặc mọi nút.403 có thể đúng quyền hoặc thiếu mapping, phải đọc body và matrix. DEMO-GUIDED trên clone8/8PASS, gồm chọn một/SUPERSEDED/stale/tạm dừng theo phạm vi/nối lại/model tắt; không thay suite đầy đủ. Không xác minh trực tiếp28NULL headcount vận hành hoặc khôi phục10bảng phiên trước. Demo có0NULL không chứng minh vận hành.

`coverage.json` và `image-review-ledger.json` ghi phần đã mở/chưa mở; không dùng số ảnh để tuyên bố đã đọc hết UI. Inventory tài liệu có hash/heading không đồng nghĩa đọc từng dòng. Phần chưa chứng minh phải UNVERIFIED, không PASS.

## Bất biến

- Code tính số; model chỉ giải thích/xếp hạng, chỉ free model; model tắt vẫn chạy.
- AI chỉ DRAFT. CEO là role=pmo,is_ceo=1. CEO/Admin duyệt chọn một trong cùng transaction fingerprint/audit/history; tự duyệt có lý do; các anh em SUPERSEDED; stale/double approval409; audit lỗi rollback toàn bộ.
- Không tự sinh PO, PASS nghiệm thu, nhân lực, định mức, chi phí, ngày chính thức. Thiếu: “Chưa có dữ liệu / No data available” + lý do.0 chỉ khi truy vấn thành công xác nhận0; loading/error không0.
- Giữ28NULL vận hành; không test/seed/migration vận hành trong kế hoạch này. Migration chỉ thêm mới checksum/tenant_id/RLS/grant pmo_backup, không sửa file đã áp. Phát hiện cần migration: BLOCKED phần phụ thuộc, làm tiếp phần độc lập.
- VI/EN đủ; giữ chức năng và redirect sâu. Không gộp POST `/api/upload` và GET `/api/uploads`.
- Không xoay key, xin dữ liệu khách, thêm RFI/ngân sách/change order/design system/chart library hoặc chạy full suite nhiều lần.

## A. Phát hiện — quyết định sửa

Vị trí dưới đây là tệp thật/route thật; line chi tiết nằm trong AST/API/diff kèm theo. Phát hiện từ source không được mô tả như mutation runtime đã thử.

| Mã | Mức | Vị trí | Bằng chứng và hậu quả | Cách sửa đã chốt |
|---|---|---|---|---|
|DB01|P0|`tests/tools/env.mjs:4`; `tests/e2e/support/scratch.mjs:7`|Defaults pmo/5433/HTTP3000; owner scratch hardcode5433; backup/extraEnv có thể khác target; psql qua shell|Guard trước mọi I/O, explicit coherent owner/app/backup/PG/admin; execFile argv, HTTP↔SQL attestation|
|DB02|P0|`scripts/run-all-e2e.mjs:22`; `tests/e2e/demo-guided.mjs:3`|Runner tạo fixture trước guard, defaults3000/uploads runtime; guided kiểm DBprefix nhưng không kiểm HTTP cùng DB. Runner hiện GIỮ explicit DATABASE_URL|Own cluster/ports/uploads, allowlisted env không .env/provider key; reject mismatch trước mutation|
|PERM01|P0|`backend/src/lib/permission-middleware.js:10`; `backend/src/routes/executive.js:4`|CEO/PM thành viên GET digest/timeline/holds403 “no permission rule”; Admin bypass che lỗi|Exact GET control.read + membership, giữ local guards; không wildcard apply/write|
|PERM02|P0|`backend/src/routes/project-history.js:4`|History/snapshots read có thiếu mapping global|Map từng read; apply/restore control.apply + CEO/Admin; tenant/member negative tests|
|MAT01|P0|`frontend/src/hq/Materials.jsx:110`; `backend/src/routes/materials.js:35`|UI tự tạo PO-${material_code} và acceptance_result PASS; đã bấm thật4nút trên clone3468, HTTP200 và SQL lưu PO-AUDIT-MATERIAL-03/PASS, không nhập chứng cứ (material-action-probe.json)|Form blank, nhập PO/result/evidence thật; backend422 khi thiếu; không PASS mặc định|
|SHOP01|P1|`backend/src/lib/metrics/calculate.js:125`; `frontend/src/hq/ShopList.jsx:76`; `backend/src/lib/attention.js:30`|SQL200DRAFT,29approval_date,69actual_submit. Dashboard0backlog/pie200DRAFT, workspace29approved/69review, attention168 “chờ duyệt”|Raw official status giữ nguyên; derived presentation có SourceBadge/conflict; tách chậm trình/chậm duyệt/revision; không tự backfill APPROVED|
|MET01|P1|`frontend/src/hq/ProgressDetail.jsx:72`; `frontend/src/hq/ProjectOverview.jsx:73`|Cùng dự án: tổng quan643 quá hạn, attention472, Progress KPI0; predicate khác|Pure definitions/date-only/progress normalization, scope/mẫu số rõ; SQL oracle độc lập|
|PAY01|P1|`frontend/src/hq/Payment.jsx:1`; `frontend/src/governance/Approval.jsx:75`|KPI pending20 từ trang; Phê duyệt dùng header total đúng242|Summary server toàn dự án, không dùng page.length; nullmoney có lý do|
|APR01|P1|`frontend/src/governance/Approval.jsx:67`|Union overdue material ngoài trang SUBMITTED nhưng total chỉ SUBMITTED; heading REVIEW khác query|Queue pending đúng predicate, overdue filter phụ; server paging; giữ chain approval|
|CTX01|P1|`frontend/src/hq/PlanChange.jsx:10`; `frontend/src/hq/Suspensions.jsx:4`|Project đổi còn step/input/draft/hold; URL có thể mở bước sau chưa valid|Reset/abort stale fetch, clamp bước, names scope picker, refresh thực sự refetch|
|RES01|P1|`frontend/src/components/DecisionSetPanel.jsx:28`; `frontend/src/components/DecisionSetPanel.jsx:64`|Finish fallback resume_date; recommendation first draft; unknownworkers dễ0|Tách resume/finish; null+reason; backend recommended_id/rank_reason cố định|
|DL01|P1|`frontend/src/components/CompressPanel.jsx:112`; `backend/src/routes/projects.js:83`|Backend date PATCH đã trả old+replan, không đổi official; UI toast nói “đã đổi deadline”|Toast “Đã tạo đề xuất đổi hạn / Deadline change proposed”; official giữ tới duyệt|
|NAV01|P1|`frontend/src/components/HqShell.jsx:1`|Sidebar mở mặc định, chưa hover/focus/pin theo yêu cầu mới|Rail64, overlay240, enter150 ms/leave250 ms, keyboard/pin/mobile drawer|
|DASH01|P1|`frontend/src/components/ExecutiveDashboard.jsx:218`|Expanded5661px desktop/8894mobile, ledger/history/report trùng; ISO/technical labels|Giữ4thẻ; dưới đúng4khối B2; diagnostics/Data, reports/ProjectOverview|
|SRC01|P1|`frontend/src/components/SourceBadge.jsx:4`|Unknown fallback RECORDED|UNKNOWN xám+reason; không gán nguồn giả|
|I18N01|P1|`frontend/src/governance/ChainConfig.jsx:1`; `frontend/src/governance/Security.jsx:2`|VI còn Chains/legacy single-step/shop_drawing/default tenant/+Level/Export/Issue; chuỗi không dấu scanner bỏ sót|Business-label map, scan select/placeholder/không dấu; technical whitelist chỉ detail/tooltip|
|SET01|P1|`frontend/src/governance/Settings.jsx:5`|Mobile menu220 px inner-scroll, phần nội dung đẩy xuống|Mobile compact selector+drawer; desktop leftnav scroll; giữ14URLs|
|AI01|P1|`frontend/src/governance/AiConfig.jsx:2`; `backend/src/lib/ai/model-preference.js:2`|Expanded còn nvidia routes cũ, active/historical order chưa rõ|Effective free order từ backend, disabled history riêng; không xóa retrieval model còn dùng|
|FIELD01|P1|`frontend/src/field/FieldStubs.jsx:56`|Duplicate picker; GUIDED report dưới BTE header ở admin; không chứng minh tenant leak|Một picker shell; report project sync rõ/validate; nullheadcount reason|
|OTD01|P1|`frontend/src/hq/OTDPage.jsx:3`|Nhãn6tháng, bảng9tháng gồm tương lai; breadcrumb dataquality sai|Progress›On-time performance,6tháng hoàn tất, windowStart/end hiện rõ|
|PAGE01|P1|`frontend/src/hq/Materials.jsx:1`; `frontend/src/hq/ShopList.jsx:59`|Client KPI/filter trên cap500/1000/2000; nhiều KPI và bảng dài|Full summary + server paging;4KPI→chart→queue→actions→Data link|
|EMPTY01|P1|`frontend/src/hq/BimViewer.jsx:33`|Invalid fixture raw “Lỗi: Not found”, Download vẫn bật|Not-found DataState/back/mã yêu cầu; valid fixture test; không download khi record thiếu|
|TEST01|P0|`tests/e2e/demo-navigation.mjs:4`|3badge assertion đổi every(whitelist), mảng rỗng xanh|Exact2business badges + independentSQL totals/icon/99+ tooltip|
|TEST02|P1|`tests/e2e/phase2-dashboard.mjs:11`|Whole DOM<3000 đổi scope activity metric===0|Giữ scope assertion, khôi phục DOM budget với fixture lớn/lazy network|
|TEST03|P1|`tests/e2e/phase5-dashboard.mjs:9`; `tests/e2e/readiness-ux.mjs:39`|Visible source→dataset; DOM modelorder→API only|Assert cả dữ liệu và nhãn nguồn/thứ tự UI nhìn thấy|
|SKIP01|P1|`tests/e2e/demo-walkthrough.mjs:66`|ok(true,skipped) và thiếu corpus/provider|Required synthetic goldens; live provider/corpus optional UNVERIFIED/BLOCKED, không fake PASS|
|DEAD01|P2|`frontend/src/index.css:1`; `frontend/src/App.css:1`|Không inbound import/HTML/route/test/docs feature, chỉ manifest ZIP cũ|Xóa đúng2CSS sau proof lại/build; không xóa documented components|
|DEP01|P0|`package-lock.json:1458`|npm audit5entry: critical shell-quote/proxy-addr, moderate ip-address, high source-map-js; concurrently là chain|Patch/minor + lockfile + security behavior tests; no force/major tự ý|
|AUDIT01|P1|`artifacts/audit/fullpage-crawl.json:1`|Nested scroll clipped; proposals sai tab; thiếu valid BIM/issue fixture; chưa mọi mutation/ảnh review|Hoàn thiện coverage, ghi UNVERIFIED; không dùng crawler sạch làm UX nghiệm thu|

### A1. Hợp đồng / test / code chết

`api-ast-map.json`:303call AST,13wrapper động; `backend-routes.json`:296route, local guards + global matrix. `api-route-map.csv` liên kết caller/route/shape/status; `role-contract-probe.json` chứa900GET thực tế. Dynamic method/path chưa match không chứng minh endpoint thiếu. POST projects tồn tại qua registerWizardRoutes. SSE ticket có handshake riêng; không GET giả rồi coi401 là lỗi.

`test-diff.patch` giữ nguyên diff trước/sau. AST kiểm25tệp `.mjs` thêm/đổi, không xác nhận con số14 cũ. TEST01–03 mất kiểm cụ thể. Bim-viewer chuyển pilotID sang code lookup vẫn giữ403 assertion. Phase1-metrics giữ43.75 dù chuyển KPI vị trí. Selector data-testid hợp lý nếu vẫn kiểm giá trị/hành vi. Required field test phải SQL persist, không chỉ thấy nút.

Đề xuất DELETE2CSS: graph + rg toàn repo không import từ main/App/styles, không link HTML, không test/docs tính năng; ZIP_ENTRIES chỉ là manifest. Trước xóa phải proof lại. **KEEP CursorTooltip.jsx và SubmittalHistory.jsx:** docs/PRODUCT_TECHNICAL_DOCUMENTATION.md:580/585 còn mô tả tính năng. PageState/DataState/LoadFailure và entity decoders là REVIEW, chuyển callers rồi mới xét xóa. API không UI caller không phải dead API. Không xóa ControlCenter reports trước transfer đầy đủ.

Advisory xác minh: [shell-quote](https://github.com/advisories/GHSA-pqg4-j6r4-53mv) fixed1.11.0; [proxy-addr](https://github.com/advisories/GHSA-jqcg-44mw-7w3h) fixed2.0.8; [ip-address](https://github.com/advisories/GHSA-j6r3-76f7-8jcv) fixed10.7.1; [source-map-js](https://github.com/advisories/GHSA-68fv-2mgg-jv7q) fixed1.2.2. Kiểm patched range/registry khi thực thi.5entry không phải5exploit độc lập. Không npm audit fix --force.

## B. Thiết kế đích

### B0. Khung và nhãn chung

Tái dùng PageShell/WorkspaceTabs/DataState/SourceBadge/StatusBadge/TablePagination/datetime.js/chart hiện có. Mỗi trang: shell breadcrumb→H1+1câu mô tả/action bên phải→filter→≤4KPI→main content; ≤6khối chính. One ProjectPicker trên shell; không duplicate H1. URL giữ tab/filter/page; explicitURL thắng last-tab preference theo user.

Empty: “Chưa có dữ liệu / No data available” + lý do đúng trường + CTA có quyền. Loading skeleton, không0. Error “Không tải được dữ liệu / Could not load data”, mã yêu cầu, “Thử lại / Retry”. Migration missing: “Cần cập nhật cơ sở dữ liệu / Database update required”, hướng dẫn Admin, không init chữa tự động. Total0 không pager.

Date-only không đổi ngày qua UTC; timestamp formatting vi-VN/en-GB; VND/ngày/tuần qua datetime.js. Enum→business labels, không trạng thái thô. Đỏ trễ/vàng cảnh báo/xanh ổn/xám unknown; severity riêng. Source labels “Đã ghi nhận / Recorded”, “Suy ra / Derived”, “Giả định / Assumed”, “Dữ liệu demo / Demo data”, “Chưa rõ nguồn / Unknown source”; tooltip source/method/as-of. Không confidence tự đặt.

Token hiện có; gap16/24, padding mobile12, tap44px. Table mobile có scroll trong frame hoặc cards rõ cột; page không overflow. Code ellipsis/tooltip, title wrap; không mã vỡ từng ký tự. KPI không page.length hoặc truncated population.

### B1. Sidebar

Desktop rail64 px mặc định; hover150 ms mở overlay240 px, leave250 ms đóng; focus-within mở ngay/focusout250 ms; Esc đóng khi không pin. Pin “Ghim menu / Pin navigation”, toggle “Bỏ ghim / Unpin navigation”, lưu theo user; logout không kế thừa user khác. Content bounding box không đổi khi hover. Pin overlay giữ nguyên origin content; không animate/layout-push. Mobile<768px drawer trap focus/Esc/restore focus/close afternavigate, không hover. Khi chuyển desktop sang mobile, drawer mặc định đóng độc lập trạng thái pin desktop; không mang sidebar mở sang che form.

10mục: Trung tâm điều khiển / Control center; Cảnh báo & Sự cố / Alerts & incidents; Tiến độ & thi công / Progress & construction; Bản vẽ shop / Shop drawings; Vật tư / Materials; Thanh toán / Payments; Trợ lý AI / AI assistant; Kế hoạch & Quyết định / Plans & decisions; divider; Dữ liệu / Data; Cài đặt / Settings. Hai cuối pinnedbottom; no groups/arrows; no navscroll900 px. Tooltip names; icon còn khi badge>99 “99+”; tooltip tổng đúng/phạm vi. Badge pending accessiblebusiness/planner totals, phân biệt sets/drafts trong queue.

### B2. Dashboard dưới bốn thẻ — thiết kế toàn bộ

```
Status≤56px: project · lifecycle · official finish · forecast/reason · as-of · Refresh
4pillar cards2×2desktop/1columnmobile — GIỮ HƯỚNG, sửa số/nguồn nếu cần
1 Cần xử lý ngay / Needs attention now
  ≤5rows: code/title | type | due | N ngày trễ/N days overdue | severity | Mở/Open
  severity→overdue descending→stableID; số thẳng hàng
  Xem toàn bộ cảnh báo / View all alerts -> sameproject/category/filter
2 Tiến độ kế hoạch và thực tế / Planned and actual progress
  ONE reusable S-curve, truthful unit/legend/as-of/source
  Chi tiết theo tuần / Weekly details collapsed -> server-paged table
3 Tóm tắt tuần / Weekly summary
  3bullets: mainchange · decisionneeded · nextaction
  source/time; Chỉ dùng kết quả tính toán / Calculations only toggle INSIDE
  3chips ask immediately:
    Việc nào cần xử lý trước? / What needs attention first?
    Trụ cột nào đang chậm? / Which pillar is behind?
    Có phương án điều chỉnh nào? / What adjustment options are available?
4 Quyết định gần đây / Recent decisions
  5events actor/time/status/exactlink; Xem lịch sử / View history
  ONLY if active: Phạm vi đang tạm dừng / Suspended scopes, scoped names
```

Ledger/method diagnostics→Data quality; old reports/export→ProjectOverview “Báo cáo dự án / Project reports” collapsed. Transfer before removal. Không weekly2lần/history2lần/linkrow lạc chỗ. Cold payload status+4cards; queue riêng; curve/summary/events lazy nearviewport. No-data chart không điểm0 giả. Model fallback có reason/visible computedsource.

### B3. Mỗi workspace/tab — thứ tự sau title/filter

| Màn; H1 VI / EN | Câu hỏi chính; khối/action/detail phải giữ |
|---|---|
|Attention; Cần xử lý / Needs attention|Xử lý gì trước? Severity/owner/age/category filter→4KPI total/late/critical/unassigned→group tabs server totals→table code/title/due/late/owner/status/action→status transitions; paged mỗi nhóm, exactrecordfocus|
|Issues; Sự cố / Incidents|Ai xử lý sự cố? Filter→4KPI→table→Tạo sự cố/Create incident→detail body/evidence/assign/status/history; severity/status/actions không bị cắt|
|Issue detail; Chi tiết sự cố / Incident details|Thông tin và bước tiếp? Code/title→severity/status/owner→description/evidence→valid actions→history→back giữfilter; missing DataState|
|Progress; Kế hoạch & tiến độ / Plan & progress|Zone nào chậm? zone/date/status→4KPI weighted% nếu đủ/completed/overdue/due soon→existing S-curve→paged queue→DRAFT change/progress/dependency actions→View full table; itemdrill/sourcefile/createissue giữ|
|Manpower; Nhân lực & thiết bị / Labor & equipment|Đủ nguồn lực? week/zone→4KPI labor/equipment/demand/gap known→planned/actual chart→tabs Lao động/Labor,Thiết bị/Equipment,Định mức/Norms,Năng suất hạng mục/Activity productivity→planeditor≤200rows→cataloglinks Settings; NULL reasons|
|HQ reports; Nhật ký hiện trường / Field reports|Hôm nay làm gì? date/status→3KPI work/labor/acceptance known→pagedreportqueue→Create report trong HQ shell→work/manpower/material/acceptance/evidence preview/submit/review/sync giữ|
|QA; Kiểm tra chất lượng / Quality inspections|Kiểm tra nào cần làm? zone/type/status/date→4KPI pending/failed/due/completed→table→Create inspection→explicit result/evidence/history/linkissue; no PASS mặc định|
|OTD; Hiệu suất đúng hạn / On-time performance|Đúng hạn trong kỳ nào? Visible6completedmonths window→≤4KPI withdenominator→monthlychart→collapsedmonthtable; breadcrumb Progress, legacyURL giữ|
|Shop; Bản vẽ shop / Shop drawings|Phải trình/duyệt hồ sơ nào? zone/state/owner/date→4KPI officialapproved/reviewpending/submissionlate/revision→statusdonut raw/derived distinction→queue→submit/BQL/chainapprove/reject/revision/lịch sử nguồn→Data link|
|Materials; Vật tư / Materials|Giao/nghiệm thu nào ảnh hưởng thi công? filter→4KPI delivered/awaitacceptance/late/missingdates→procurementstatuschart, KHÔNG firstwordnamepie→queue→explicitPO/delivery/acceptance forms→revision/BIM references/history→Data link|
|Payment; Thanh toán / Payments|Hồ sơ nào chờ/đến hạn? AP/AR/contract/status/due→4KPI requested/approved/paid/overdue server→chart truthfuldenominator→ONEflatqueue code/contract/amount/due/status/action→selectedcontractdetail collapsed→retention/ERP import/export/SFTP/log tabs giữ→Data link|
|Assistant ask; Hỏi đáp dự án / Project questions|Hỏi số liệu và xem nguồn / Ask about metrics and inspect sources; input+groupedchips left/result right; mobileinput/chips trướcresult; chip ask immediately; metriccards/listtable/explanation+citation exactfocus; source/time/fallback; Create alternatives whenapplicable|
|Assistant drafts; Đề xuất cần duyệt / Proposed changes|Xem bản nháp, chưa đổi kế hoạch / Review drafts without changing the plan; project/type/status→groupedsets→compare→CEO/Adminapply+selfreason→history/rollback đúngquyền; PM/site không nútapprove|
|Assistant progress; Đề xuất cập nhật tiến độ / Progress update proposals|Đối chiếu ghi nhận trước khi gửi duyệt / Check observations before requesting approval; source table old/new/unit/conflict→choose→preview→sendDRAFT→CEO/Adminreview; citations/idempotence|
|PlanChange; Thay đổi kế hoạch / Plan change|Phương án nào phù hợp? Input→Calculate options→Compare→Submit, ONEstep; blankreason/target; namedscopeselector; unavailablegrayreason notdraft; empty no pager; refresh refetch|
|Suspensions; Tạm dừng & tiếp tục / Suspend & resume|Phạm vi nào dừng/nối? Suspend/Resume/Historytabs; suspend scope→reason→freeze4pillars preview→confirmDRAFT→CEOapproval; resume activehold→4pillarreadiness→alternatives→send; historyscopepaging|
|Approvals; Phê duyệt / Approvals|Chọn bản nào? business/planner tabs→project/type/agefilter→≤4KPI tổng toàn bộ dữ liệu sets/drafts named→groupedcomparison→one radio→confirm/selfreason→atomicapply→SUPERSEDEDsiblings; businessqueue notoverdueunion|
|ProjectOverview; Tổng quan dự án / Project overview|Trạng thái/báo cáo? ≤4consistentKPI→officiallifecycle/dates→report/exportcollapsed→members/zones permissionactions→historylink/workspaces→Data mainlist|
|BIM; Thư viện BIM / BIM library|Model nào sẵn sàng? zone/status/type→3KPI processed/pending/failed→table→uploadversion/metadata→validviewer/annotation/reference/download; invalid không Download|
|Uploads/review; Nhập & kiểm tra dữ liệu / Import & review data|Tệp nào sẵn sàng ghi? filter→4KPI→pagedqueue→configure/preview/commit ONEstep→mapping/errorrows/download/source giữ; Finish disabledmissingfile|
|DataReadiness; Chất lượng dữ liệu / Data quality|Thiếu gì để tính? 4KPI dates/progress/norms/mapping→thiếu dữ liệu nguồns→ledger/method searchablecollapsed→mappingDRAFT old/new/weights→approval; noautonorm/headcount0; exports|

### B4. Data hub / 13table routes

H1 “Dữ liệu / Data”; description “Tra cứu các bảng đã xử lý của dự án / Browse processed project tables”. Searchname→grid icon/name/onelinepurpose/total/as-of/quality. Count samepredicate as table, role/projectscoped. Cardclick preserveproject. Table breadcrumb Data›name; Back to Data/Open workspace; search/filter/sort server; pagedtable; CSV only existingfunction. Knownempty0rows, unknownas-ofreason; loading/error not0.

| Datasetid | Tên VI / EN | Cột chính; chi tiết |
|---|---|---|
|projects|Dự án / Projects|Code,name,status,start/end,package→projectdetail|
|schedule|Hạng mục tiến độ / Schedule activities|Code/activity/zone/status/progress%/planstart/end/durationdays→Progress focus|
|work-items|Công việc thi công / Construction work items|Code/name/type/unit/planned/actualqty/progress→productivity/dependencies|
|shop-drawings|Bản vẽ shop / Shop drawings|Code/name/officialstatus/zone/planned/actualsubmit; derivedconflict separate|
|materials|Vật tư / Materials|Code/name/zone/progress/delivery/lifecycle→Materials|
|payments|Hồ sơ thanh toán / Payment requests|Requestcode/invoice/contract/status/amountVND/due→Payment; existingCSV|
|manpower|Nhân lực / Manpower records|Day/role/headcountpeople-or-missing/status/notes|
|daily-reports|Nhật ký hiện trường / Daily reports|Day/source/status/preparer/work/labor/material/acceptancecounts→correctprojectreport|
|departments|Phòng ban / Departments|Code/name/parent/created→Settingscatalog|
|department-mappings|Ánh xạ phòng ban / Department mappings|Activity/name/department/qty/unit/weight/trade→readinessDRAFT|
|data-quality|Chất lượng dữ liệu / Data quality|Recordtype/name/gaps; technicalID detail→readiness; existingexport|
|uploads|Tệp nhập / Imported files|File/type/status/rows/ready/errors/time→reviewworkflow|
|bim-models|Mô hình BIM / BIM models|File/zone/status/size/time→validmodeldetail|

### B5. Settings — 14URLs, 9primary

Desktop240 pxscrollnav/right PageShell; mobile “Mục cài đặt / Settings section” compactselector+drawer, no220 pxmenu trước content. Embeddedpage không repeatH1. Giữ URLs settings-pages.js/oldaliases.

| Suffix; H1 VI / EN | Nội dung/action theo thứ tự |
|---|---|
|ai-models; Mô hình AI & khóa kết nối / AI models & connection key|Free/modeloffstate→effectiveorder→write-only maskedkey để trống khi tải→Testconnection explicit→indexstatus/as-of→businessfallbackreason→disabledhistory/envnamescollapsed; không trả lại giá trị key|
|work-calendar; Lịch làm việc & quy tắc tính / Work calendar & calculation rules|Workingdays/holidays→thresholds→methoddetail→save đúngquyền|
|productivity; Định mức năng suất / Productivity norms|Approvednorm/unit/source/version→proposededitDRAFT→manualnorm/itemproductivitylinks; không ký datadecisions|
|approval-rules; Quy tắc phê duyệt / Approval rules|Currentchains businessresourcenames→namedlevels/editor→departmenttree. “Cấp duyệt / Approval level”; “Toàn tổ chức / Organization-wide”; empty “Chưa cấu hình tuyến nhiều cấp; đang dùng một cấp / No multi-level chain configured; single-level approval applies”|
|users; Người dùng & quyền / Users & permissions|Pagedusersearch→role/member/department/effectivepermissions→explicitassignment; no fakeceorole|
|catalogs; Danh mục / Catalogs|Namedresourceselect→pagedtable→add/edit; vendor/supplier phân biệt schema, không merge; worker/team/subcontractor/department/businessprocess/project/KPI/holiday giữ|
|catalogs/edit; Chỉnh sửa danh mục / Edit catalog entry|Businessfields→validation→Save/Cancel; correctresource/id scope|
|notifications; Thông báo / Notifications|≤4KPI unread/critical/warning/total→filter→pagedmessages exacttargets→markread→supportedpreferences; unavailablechannelsonecollapsednote; Bellquickviewlink|
|audit; Nhật ký kiểm tra / Audit log|3KPI all/today/sensitive→name/date/resource/actionfilter→pagedtable→Xuất CSV/Export CSV, Xuất JSON/Export JSON; technicalIDsdetail; empty không“trytransition”|
|system; Hệ thống / System|Ready/migration/backup/security/version→4systemlinks; không thao tác ghi khi tải trang|
|system/security; Bảo mật / Security|Session/MFA/SSOpolicy/status→explicitactions→technicaldetails; translateaccentlessPDPL|
|system/backups; Sao lưu / Backups|Lastbackup+verifiedrestoretime distinct→history→explicitbackup/restoreconfirmation; noautofix|
|system/operations; Vận hành / Operations|Jobstatus→queue→existingrolecontrolledjobs/retention/reconcile→collapseddiagnostics/mã yêu cầus|
|system/privacy; Kết nối & dữ liệu / Integrations & data|SupportedPDPL/ERP/consent→existingexport/deletegates→technicalconnectiondetail; maskedsecrets, no externalmessagingtests|

### B6. Wizard compare và field/auth

Onlyfurthestvalidstep; invalidreviewURL→Inputnotice; projectchangeclear/abort. Scope namessearch/multiselect khôngnumericIDs.3–4drafts từapprovedinputs; unavailablegraycard danh sáchthiếu cụ thể, khôngdraft. Chỉ1–2 nếu đủ thì nói lý do; DEMO-GUIDED approvedfixture≥3. Không bổ sungnormBTE.

Compareonlydifferencesfinish/shift/float/departments/headcount/cost/risk đãcódữliệu. Resume date khác Forecast finish; nullfinish khôngfallbackresume. Recommendationfixedcode/reason, modelexplainonly. One radio; PM “Gửi duyệt / Submit for approval”; CEO/Admin “Duyệt phương án đã chọn / Approve selected option”; selfreasonrequired. Atomicfingerprint/audit/history; showSUPERSEDEDsiblings. Suspendpreviewscope+4pillarsfreeze+dữ liệu chính thức không đổi; resumereasonblankfresh, onlychosenholdreleased, readiness trướcoptions.

Fieldhome “Hôm nay / Today”: date/context→4actionsprogress/report/material/incident→personalpending/sync. Fielddailyprogress namedactivity/qty/unit/evidence→existingproposalflow. Report work→labor/equipment→materials→acceptance→preview→submit; offlineoutbox/review giữ. Forms oneprojectpicker shell, blankPO/result. Review header/sourceprojectvalidated, unknownworkersreason, roleapproveonly. Sync “Đồng bộ / Sync”, “Đã kết nối / Online”, “Chờ gửi / Pending upload”, “Xung đột / Conflicts”; actuallastserverstate không tự gọimerge.

Login “Đăng nhập / Sign in”, accessiblefields/errors/showhide; SSOloading→redirect hoặc localizedfailure/login/retry, noquerytokenlogs. `/field/wbs` intentionalmaterialredirect giữ chờQ4. OldHQaliases preserveproject/tab/filter/focus; no multipartAPIredirect.

### B7. Câu hỏi nghiệp vụ — mặc định rõ

1. Q1: approval_date và status legacy mâu thuẫn: trường nào chính thức? Mặc định raw status chính thức, date chỉ derived+conflict; không migrationbackfill APPROVED. Read-onlypresentation có thể làm độc lập.
2. Q2: badge quyết định đếm sets/drafts/business approvals? Mặc định tổng hồ sơ pending có quyền; queue tách sốset/sốdraft/business totals, không gọi242payment là242planner.
3. Q3: định mức/giá/28NULL chưa ký có được dùng tạo biến thể? Mặc định approvedinputs only, unknownunavailable, demo synthetic riêng; không xin dữ liệu khách.
4. Q4: `/field/wbs` phải là WBS hay redirectmaterial cũ? Mặc định giữredirect, scope WBS mới cần quyết định riêng.

Layout/labels/hover đã chốt, không hỏi “go”. Chỉ block phần nghiệp vụ phụ thuộc câu trả lời.

## C. Nhiệm vụ tuần tự

Các nhiệm vụ chi tiết được bổ sung dưới đây. Không chạy test cũ trước guard/harness xanh. Mỗi nhiệm vụ≤5tệp bao gồm test mới. Mọi tệp ngoài danh sách cho phép là CẤM; artifacts được ghi làm bằng chứng. Nếu tên route/tệp khác thực tế, DỪNG task đó và ghi evidence/correction danh sách cho phép; không tạo adapter mới để né.

Harness được tạo ở T02: `node scripts/with-test-db.mjs --task Tnn -- node tests/e2e/remediation-Tnn.mjs`. Nó build ra tmpdist, owncluster/server/seed/uploaddir, attestation HTTP↔SQL, môi trường đã lọc, chờ ready, cleanup tài nguyên do runner sở hữu. Không fallback pmo/5433/3000/.env. Test task chạy một lần đỏ do đúng assertion và một lần xanh; không full suite mỗi task.

UI task theo wireframeB, phải capture8basevariants +expanded/bottom/lazy, mởtừngảnh/notes, tốiđa2vòngsửa. Sourcehash/testresults/mã yêu cầus/SQLactualexpected lưu artifacts. Commit chỉallowedfiles+test, append progress.log (logkhôngcommit). Rollback `git revert <SHA-task>` commit riêng, khôngcheckout/reset. Gate cuối full suite đúngmộtlần, chỉrerunbàilỗi.


### C0. Khởi tạo test an toàn và giới hạn lệnh

- T01: test dùng spies; tạo skeleton guard từ chối mọi target trước. Lượt đỏ phải là assertion rằng target scratch hợp lệ được phân tích đúng, không phải MODULE_NOT_FOUND.
- T02: chạy trực tiếp `node tests/e2e/remediation-T02.mjs`, vì harness chưa hoàn thiện. Test gọi CLI skeleton từ chối trước I/O cho cấu hình sai, rồi yêu cầu manifest xác minh cho cấu hình hợp lệ; thiếu manifest làm assertion đỏ. Chỉ sau guard T01 xanh mới triển khai boot cluster. Không coi lỗi import/setup là lượt đỏ hợp lệ.
- T03 trở đi: harness T02 chạy build tạm và test nhiệm vụ. Nếu helper mới chưa tồn tại, viết skeleton có API rõ và từ chối an toàn trước khi ghi assertion đỏ.
- Full-suite manifest phải phân loại `domain-test`, `helper`, `orchestrator`. Không tự chạy `remediation-T67.mjs`, `remediation-final-gate.mjs`, `with-test-db.mjs` như domain tests: tránh gate gọi lại chính nó. Domain assertions của các nhiệm vụ phải vẫn nằm trong gate; loại orchestrator không được loại test nghiệp vụ để qua.
- Mỗi task có đúng lệnh test ở phần riêng. Sau xanh: `git add -- <tệp-được-phép> <test-task>` rồi `git commit -m "fix: Tnn <mục tiêu ngắn>"`; ghi một dòng artifacts/progress.log. T65 được phép tạo/ghi đè ZIP và manifest là đầu ra sinh tự động, không phải thêm tệp code thứ sáu.
- Không dùng audit runtime cổng cố định35440 làm harness phát hành. Harness tương lai tự chọn cổng, xác nhận ownership bằng nonce, không nối cluster theo prefix tên đơn thuần.

### T01 — Chặn test trước mọi I/O

**Mục tiêu:** Chặn test trước mọi I/O.

**Được sửa (3 tệp):** `tests/tools/test-target.mjs`, `tests/tools/env.mjs`, `tests/e2e/remediation-T01.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Pure parse/validate explicit loopback database pmo_test_<nonce> hoặc CI allowlist; reject pmo/HTTP3000.
3. Validate mọi owner/app/backup/DB_*/PG*/PG*_ADMIN channel coherent sau merge.
4. Replace shell psql with execFile argv; guard before import/database/spawn.

**Assertion viết trước (đỏ rồi xanh):**

- Missingconfig,pmo,HTTP3000,remotehost,mismatchedbackup đều throw trước spySQL/spawn/write=0.
- SQL chứa $ và backtick giữ nguyên argv không shell execution; validtarget bất biến.

**Lệnh chỉ task:**

```bash
node tests/e2e/remediation-T01.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T01 dùng hàm thuần và spies, không DB; sau T02 build T01 bằng `node scripts/with-test-db.mjs --task T01 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T01>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T02 — Runner sở hữu scratch riêng

**Mục tiêu:** Runner sở hữu scratch riêng.

**Được sửa (4 tệp):** `scripts/with-test-db.mjs`, `tests/tools/remediation-fixtures.mjs`, `tests/tools/test-target.mjs`, `tests/e2e/remediation-T02.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Tạo cluster Postgres trong thư mục tạm riêng, cổng tự chọn, tên DB chứa nonce. Chỉ truyền biến môi trường cho phép; không đọc .env hoặc API key. App role không superuser.
3. Tạo fixture có dữ liệu, rỗng và tenant thứ hai; bốn vai và membership rõ. Upload/backup/build đều vào thư mục tạm; HTTP dùng cổng riêng.
4. Tạo project marker TEST-NONCE-<nonce> trong fixture; đăng nhập Admin scratch rồi GET /api/projects phải có cùng marker đọc bằng SQL. Không thêm endpoint identity vào sản phẩm. Xác nhận HTTP và SQL cùng nonce/database; chờ /api/ready. Dọn trong finally và signal handler, chỉ dọn tài nguyên runner sở hữu.
5. CLI --task Tnn -- node test và --build-only; preserve logs/screenshots ngoài tmp.

**Assertion viết trước (đỏ rồi xanh):**

- Cổng đã bận phải fail không attach server cũ; every kênh kết nối đích equal; app non-superuser.
- nonce SQL===nonce HTTP, ready200; health200ready503 khôngready; cleanup no operational path.

**Lệnh chỉ task:**

```bash
node tests/e2e/remediation-T02.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T01 dùng hàm thuần và spies, không DB; sau T02 build T01 bằng `node scripts/with-test-db.mjs --task T01 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T02>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T03 — Sửa scratch/env helper sau merge

**Mục tiêu:** Sửa scratch/env helper sau merge.

**Được sửa (4 tệp):** `tests/e2e/support/scratch.mjs`, `tests/tools/env.mjs`, `tests/e2e/lib.mjs`, `tests/e2e/remediation-T03.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Use immutable target for owner/app/backup/psql trực tiếp.
3. Remove cổng owner ghim cứng5433, reject inheritedbackup and extraEnv override.
4. waitForServer attestation+ready nothealthonly.

**Assertion viết trước (đỏ rồi xanh):**

- PGPORT_ADMIN mismatch và backup pmo rejecttrước SQL; malicious extraEnv không đổi target.
- Validbootstrap app/backupgrants đúng ownedDB; readydegraded timeout explicit.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T03 -- node tests/e2e/remediation-T03.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T01 dùng hàm thuần và spies, không DB; sau T02 build T01 bằng `node scripts/with-test-db.mjs --task T01 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T03>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T04 — Khóa runner và demo HTTP/SQL

**Mục tiêu:** Khóa runner và demo HTTP/SQL.

**Được sửa (4 tệp):** `scripts/run-all-e2e.mjs`, `tests/e2e/demo-guided.mjs`, `tests/e2e/demo-walkthrough.mjs`, `tests/e2e/remediation-T04.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Guard before fixtures/uploads/spawn/envfile.
3. Use attestedharness ownserver/DB/tmpuploads; no default3000/readproviderkeys.
4. Demo-guided reject HTTP trỏ DB khác; walkthroughpsql trực tiếp qua safeenv.

**Assertion viết trước (đỏ rồi xanh):**

- SQLscratch+BASE_URL3000 rejecttrước POST; DATABASE_URLpmo rejecttrước khi ghi.
- Childenv allcoherent; AI_MOCK preserved; không dùng dịch vụ có sẵn reuse.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T04 -- node tests/e2e/remediation-T04.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T01 dùng hàm thuần và spies, không DB; sau T02 build T01 bằng `node scripts/with-test-db.mjs --task T01 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T04>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T05 — Quét cửa ghi test còn sót

**Mục tiêu:** Quét cửa ghi test còn sót.

**Được sửa (3 tệp):** `scripts/check-test-targets.mjs`, `tests/tools/test-target.mjs`, `tests/e2e/remediation-T05.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Scan AST scripts/tests SQL/spawn/default targets, emit exactfileline.
3. Fail test có khả năng ghi lacking guard before firstIO.
4. Residual outsidedanh sách cho phép ghi blockedfollowupgroups≤3implementationfiles, không broadedit.

**Assertion viết trước (đỏ rồi xanh):**

- Syntheticbad psql trực tiếp/pmo/defaultPG/ghi trước guard đều fail; comment containing scratch không exemption.
- Residual0 mới cho finalgate; scan không thực thi deployscripts.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T05 -- node tests/e2e/remediation-T05.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T01 dùng hàm thuần và spies, không DB; sau T02 build T01 bằng `node scripts/with-test-db.mjs --task T01 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T05>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T06 — Mapping executive GET

**Mục tiêu:** Mapping executive GET.

**Được sửa (3 tệp):** `backend/src/lib/permission-middleware.js`, `backend/src/routes/executive.js`, `tests/e2e/remediation-T06.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Map exactGET projects/:id/executive/digest,timeline,holds control.read.
3. Retain membership/metricvisibility/localguard; no applywildcard.

**Assertion viết trước (đỏ rồi xanh):**

- CEO200,PMmember200; site theo matrixcontrol.read; sai dự án/tenant404.
- No permission rule0 cho3GET, unrelatedwrite vẫn403/404.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T06 -- node tests/e2e/remediation-T06.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T01 dùng hàm thuần và spies, không DB; sau T02 build T01 bằng `node scripts/with-test-db.mjs --task T01 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T06>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T07 — Mapping history/snapshot reads

**Mục tiêu:** Mapping history/snapshot reads.

**Được sửa (3 tệp):** `backend/src/lib/permission-middleware.js`, `backend/src/routes/project-history.js`, `tests/e2e/remediation-T07.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Read actual mounts rồi map từng GET history/snapshots theo readscope.
3. Apply/restore tách control.apply+CEO/Admin; nevergrant by GETwildcard.

**Assertion viết trước (đỏ rồi xanh):**

- MemberGET200 shapematchesrealcontract, nonmember404.
- Siteapply403, tenant 2sameid404; unknownAPI failclosedJSON404.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T07 -- node tests/e2e/remediation-T07.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T01 dùng hàm thuần và spies, không DB; sau T02 build T01 bằng `node scripts/with-test-db.mjs --task T01 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T07>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T08 — UI capability đúng quyền

**Mục tiêu:** UI capability đúng quyền.

**Được sửa (4 tệp):** `frontend/src/components/navigation-access.js`, `frontend/src/hq/Assistant.jsx`, `frontend/src/components/HqShell.jsx`, `tests/e2e/remediation-T08.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Derive actions từeffectivepermissions/membership, CEOflag thật.
3. Hide unauthorizedapprove/configactions, preserveallowedreadpages.
4. Localized forbidden DataState.

**Assertion viết trước (đỏ rồi xanh):**

- PM tạoDRAFT nhưng khôngapply; site không có nút duyệt/key/adminactions.
- rolepmo+is_ceo1 cóCEOactions; is_ceo0 khôngCEOactions; backend vẫnreject craftedrequest.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T08 -- node tests/e2e/remediation-T08.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T01 dùng hàm thuần và spies, không DB; sau T02 build T01 bằng `node scripts/with-test-db.mjs --task T01 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T08>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T09 — UI nhập PO/nghiệm thu thật

**Mục tiêu:** UI nhập PO/nghiệm thu thật.

**Được sửa (4 tệp):** `frontend/src/hq/Materials.jsx`, `frontend/src/i18n/vi.js`, `frontend/src/i18n/en.js`, `tests/e2e/remediation-T09.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Open modal before PO_ISSUED/ACCEPTED.
3. PO/result/evidence/date blank, explicitvalidation/cancel; không tự sinh PO hoặc PASS mặc định.
4. Keep expected_status concurrency.

**Assertion viết trước (đỏ rồi xanh):**

- ClickmissingPO/result POST0; cancel0writes.
- Input PO-SYN-001 và explicitFAIL bodyexactinput, notPO-code/PASS; translatedlabelsVI/EN.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T09 -- node tests/e2e/remediation-T09.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T01 dùng hàm thuần và spies, không DB; sau T02 build T01 bằng `node scripts/with-test-db.mjs --task T01 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T09>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T10 — Backend lifecycle evidence guard

**Mục tiêu:** Backend lifecycle evidence guard.

**Được sửa (3 tệp):** `backend/src/routes/materials.js`, `backend/src/lib/transitions.js`, `tests/e2e/remediation-T10.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Validate requiredPO and explicitallowedacceptanceresult at boundary.
3. Keep transition/audit singletransaction and expected_status cũ trả409.
4. Return errorBody/mã yêu cầu.

**Assertion viết trước (đỏ rồi xanh):**

- MissingPO/result422 row/audit unchanged; explicitknownvalue persists exactinput.
- Wrongstatus409, unauthorized403, tenant 2record404.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T10 -- node tests/e2e/remediation-T10.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T01 dùng hàm thuần và spies, không DB; sau T02 build T01 bằng `node scripts/with-test-db.mjs --task T01 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T10>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T11 — Shop read model giữ official data

**Mục tiêu:** Shop read model giữ official data.

**Được sửa (4 tệp):** `backend/src/lib/shop-presentation.js`, `backend/src/lib/metrics/calculate.js`, `backend/src/lib/attention.js`, `tests/e2e/remediation-T11.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Pureclassification trạng thái thô/legacydates/derivedstate/conflict không ghi DB.
3. Separate late submission/review/revision predicates across metric/attention.
4. SourceBadge derived metadata; trạng thái chính thức gốc unchanged.

**Assertion viết trước (đỏ rồi xanh):**

- DRAFT+approvaldate staysofficialDRAFT, derivedapprovedflag/conflicttrue.
- Five fixture states yield exactreview/submission/revisioncounts; null dates reason; rejected notreviewpending.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T11 -- node tests/e2e/remediation-T11.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T01 dùng hàm thuần và spies, không DB; sau T02 build T01 bằng `node scripts/with-test-db.mjs --task T01 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T11>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T12 — Progress definitions chung

**Mục tiêu:** Progress definitions chung.

**Được sửa (4 tệp):** `backend/src/lib/progress-presentation.js`, `backend/src/lib/metrics/calculate.js`, `backend/src/lib/attention.js`, `tests/e2e/remediation-T12.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Puredate-only overdue/progress normalization by projectcalendar.
3. Separate weightedpercent vs completioncount, returndenominator/scope/thời điểm dữ liệu.
4. Missingweights/progressreason not guessedmean.

**Assertion viết trước (đỏ rồi xanh):**

- 5rows complete100,unknown,0,lateactive,futuredue exactcounts SQL đối chiếu độc lập.
- Knownweighted43.75 unchanged; missingweightsnull; VNmidnight nooffbyoneday.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T12 -- node tests/e2e/remediation-T12.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T01 dùng hàm thuần và spies, không DB; sau T02 build T01 bằng `node scripts/with-test-db.mjs --task T01 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T12>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T13 — Payment summary server

**Mục tiêu:** Payment summary server.

**Được sửa (3 tệp):** `backend/src/routes/payment.js`, `frontend/src/hq/Payment.jsx`, `tests/e2e/remediation-T13.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Add scoped summaryaggregate cùng bộ lọc/tenant/member.
3. KPI independent page; server paging; amountunknown không hiển thị 0.
4. Label requested/approved/paid denominators distinct.

**Assertion viết trước (đỏ rồi xanh):**

- 45pending limit20 offsets0/20/40 render45 androws20/20/5.
- NULLamount showsreason; actualknownSUM0 shows0VND; REJECTED notpendingoverdue.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T13 -- node tests/e2e/remediation-T13.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T01 dùng hàm thuần và spies, không DB; sau T02 build T01 bằng `node scripts/with-test-db.mjs --task T01 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T13>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T14 — Approval queue thống nhất total

**Mục tiêu:** Approval queue thống nhất total.

**Được sửa (3 tệp):** `frontend/src/governance/Approval.jsx`, `backend/src/routes/material-submittals.js`, `tests/e2e/remediation-T14.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Remove overdueunion outsideSUBMITTEDpage.
3. Businessheading maps actualqueriedstatuses; totalheader stable.
4. Retain chainapprove/reject/selfreason; fetching chainstatefail cannot silentlyfallbacklegacy.

**Assertion viết trước (đỏ rồi xanh):**

- 31SUBMITTED+7lateDRAFT→total31 pages20/11, noDRAFT in approvalqueue.
- Multilevelchain usesapproveLevel; chainstatefailure visibleerror/nolegacyapply.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T14 -- node tests/e2e/remediation-T14.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T01 dùng hàm thuần và spies, không DB; sau T02 build T01 bằng `node scripts/with-test-db.mjs --task T01 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T14>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T15 — Đổi hạn toast là draft

**Mục tiêu:** Đổi hạn toast là draft.

**Được sửa (4 tệp):** `frontend/src/components/CompressPanel.jsx`, `frontend/src/i18n/vi.js`, `frontend/src/i18n/en.js`, `tests/e2e/remediation-T15.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Toast Deadline change proposed, link actualdraft/scenario.
3. Officialdeadline remains old, requestedtarget separate.
4. Keep compression/rollback/retarget exports via destination.

**Assertion viết trước (đỏ rồi xanh):**

- PATCHdates preapprove hash SQL ngày chính thức không đổi; toastnever officialchanged.
- CEOapproval changesexactdate/audit/history; stale409 retained.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T15 -- node tests/e2e/remediation-T15.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T01 dùng hàm thuần và spies, không DB; sau T02 build T01 bằng `node scripts/with-test-db.mjs --task T01 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T15>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T16 — Comparison finish/recommendation

**Mục tiêu:** Comparison finish/recommendation.

**Được sửa (3 tệp):** `frontend/src/components/DecisionSetPanel.jsx`, `backend/src/lib/schedule-planner/decision-sets.js`, `tests/e2e/remediation-T16.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Remove finishfallbackresume_date, displaytwo distinctlabels.
3. Backendrecommended_id/rank_reason deterministic; arrayposition notauthority.
4. NULLworkers/cost lý do thiếu dữ liệu, compareonlydifferences.

**Assertion viết trước (đỏ rồi xanh):**

- Resume2026-11-01+finishnull→finishNo data, resumedate1Nov.
- Permute drafts keepssame recommended_id; modeloff samevalues/order; nullworkersnot0.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T16 -- node tests/e2e/remediation-T16.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T01 dùng hàm thuần và spies, không DB; sau T02 build T01 bằng `node scripts/with-test-db.mjs --task T01 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T16>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T17 — Ngôn ngữ của lời giải thích đã tính

**Mục tiêu:** Khi đổi VI/EN, lời giải thích deterministic của bộ phương án dùng ngôn ngữ hiện tại.

**Được sửa (5 tệp):** `backend/src/lib/schedule-planner/explain.js`, `frontend/src/hq/PlanChange.jsx`, `frontend/src/hq/Suspensions.jsx`, `frontend/src/components/DecisionSetPanel.jsx`, `tests/e2e/remediation-T17.mjs`.

**CẤM:** tệp ngoài danh sách, model output số liệu, lịch/nhân lực chính thức, migrations đã áp, DB vận hành.

**Bước nhỏ:**

1. Đọc template rationale và nguồn locale khi tạo draft; lưu fixture rationale EN, rồi đổi UI sang VI.
2. Backend trả hai template deterministic `rationale_vi`/`rationale_en` đã có nội dung trong explain.js; không đổi các giá trị tính hoặc ranking.
3. Frontend chọn template theo locale hiện tại. Model text giữ ngôn ngữ nguồn có nhãn, không tự dịch làm sai chứng cứ; notice_vi/en giữ riêng.
4. Mobile capture đóng drawer trước chụp nội dung; thêm ảnh riêng trạng thái drawer. Ghi rõ drawer che nội dung trong ảnh guided cũ, không coi là đã đọc đủ form.

**Assertion viết trước:**

- Tạo bộ bằng locale EN, đổi VI: main deterministic rationale không còn “Computed plan requires human review”; VI template đúng, rank/finish/worker hashes không đổi.
- Đổi lại EN trả đúng template EN; không gọi model để dịch; draft status/official SQL hash giữ nguyên.
- Chụp nội dung khi drawer đóng và chụp drawer riêng; không tính ảnh nội dung bị che là đã xem. Assertion đổi breakpoint thuộc T19, không sửa shell trong T17.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T17 -- node tests/e2e/remediation-T17.mjs
```

**Đo xong:** một đỏ đúng assertion rồi một xanh, build tạm xanh,8ảnh VI/EN×desktop/mobile×data/empty cùng drawer riêng đã mở/đọc; commit nhỏ và progress line.

**DỪNG-VÀ-BÁO:** response locale/nguồn không giống bằng chứng, cần tệp thứ sáu hoặc có yêu cầu dịch tự do model output; ghi questions và tiếp phần độc lập.

**Rollback:** `git revert <SHA-T17>` tạo commit riêng; kiểm lại đúng test trên scratch.

### T18 — SourceBadge unknown

**Mục tiêu:** SourceBadge unknown.

**Được sửa (4 tệp):** `frontend/src/components/SourceBadge.jsx`, `frontend/src/i18n/vi.js`, `frontend/src/i18n/en.js`, `tests/e2e/remediation-T18.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. AddUNKNOWNgray with reason; không fallback thành RECORDED.
3. Map5localizedsources tooltip mô tả phương pháp/thời điểm dữ liệu.

**Assertion viết trước (đỏ rồi xanh):**

- Undefinedsource→Chưa rõ nguồn/Unknown source, neverRecorded.
- Known5sources exactlabel/tooltips; demo marker retained.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T18 -- node tests/e2e/remediation-T18.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T18>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T19 — Sidebar hover/focus/pin

**Mục tiêu:** Sidebar hover/focus/pin.

**Được sửa (3 tệp):** `frontend/src/components/HqShell.jsx`, `frontend/src/styles/global.css`, `tests/e2e/remediation-T19.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Rail64 default/overlay240, enter150/leave250 timers cleanup.
3. Focus/Esc/pin peruser andmobilemodaltrapfocus.
4. 10items không cuộn sidebar ở900 px; badge ở góc icon99+ có tooltip; desktop→mobile đóng drawer độc lập pin.

**Assertion viết trước (đỏ rồi xanh):**

- Unpinnedhover contentx/widthdelta0; openafter150, leave200stillopen/after250closed.
- Focus/pin/unpin/logout isolation; badge713→99+ exact713tooltip andiconstillvisible; all10mobileaccessible. Desktop pin mở→mobile: drawer mặc định đóng, bật/tắt menu giữ focus và không mất input.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T19 -- node tests/e2e/remediation-T19.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T19>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T20 — Tabs sâu và breadcrumb

**Mục tiêu:** Tabs sâu và breadcrumb.

**Được sửa (4 tệp):** `frontend/src/components/WorkspaceTabs.jsx`, `frontend/src/components/HqShell.jsx`, `frontend/src/App.jsx`, `tests/e2e/remediation-T20.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. URLexplicit wins peruserlasttab, backforwardpreservequery/focus.
3. Onebreadcrumb workspace›tab không lặp H1.
4. Oldaliases keepproject/filter/focus; không redirect API.

**Assertion viết trước (đỏ rồi xanh):**

- Eacholdroute targetcanonicalexactquery; reload/backforward lasttabcorrect.
- OneH1/oneglobalpickerHQ; unauthorizedtypingadminURLrejects.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T20 -- node tests/e2e/remediation-T20.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T20>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T21 — Dashboard queue ưu tiên

**Mục tiêu:** Dashboard queue ưu tiên.

**Được sửa (3 tệp):** `frontend/src/components/ExecutiveDashboard.jsx`, `frontend/src/styles/global.css`, `tests/e2e/remediation-T21.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. B2status≤56/keep4cards, replacequeue layout≤5rows.
3. Server severity→overdue→id stable, rightalignedcount/datedunits.
4. Exactfiltered View all alerts link.

**Assertion viết trước (đỏ rồi xanh):**

- HIGH1 aboveLOW99; only5rows of31totalSQL31.
- Fourcards fullyinside900 px; countcolumn aligneddesktop/mobile; noISO/counttechnicalmain.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T21 -- node tests/e2e/remediation-T21.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T21>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T22 — Dashboard tái dùng S-curve

**Mục tiêu:** Dashboard tái dùng S-curve.

**Được sửa (3 tệp):** `frontend/src/components/ExecutiveDashboard.jsx`, `frontend/src/hq/ControlCenter.jsx`, `tests/e2e/remediation-T22.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Locate existingSCurveChart; reuse/exportactualcomponent notnewlibrary.
3. RemoveownSVG aftervalue/legendparity, correctunits.
4. Detailtable collapsed/lazy/trang dữ liệu phía máy chủd, missingpoints gaps.

**Assertion viết trước (đỏ rồi xanh):**

- 3weeks knownvalues equalkết quả đối chiếu độc lập; exactly1curve.
- Nullweek gap+reason not0; collapsednofetchdetail; expand pageswithtotalcorrect.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T22 -- node tests/e2e/remediation-T22.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T22>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T23 — Dashboard weekly block

**Mục tiêu:** Dashboard weekly block.

**Được sửa (4 tệp):** `frontend/src/components/ExecutiveDashboard.jsx`, `frontend/src/i18n/vi.js`, `frontend/src/i18n/en.js`, `tests/e2e/remediation-T23.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Oneweekly3bullets/source/time block, calculationtoggleinside.
3. ThreechipsB2 askimmediately withproject/citations.
4. Removeweeklyduplicates/unrelatedlinkrow.

**Assertion viết trước (đỏ rồi xanh):**

- Exactly1weekly/1toggle; modeloffrequestflagtrue andvisibleComputedsource/reason.
- All3chips actualquestion/citationscùng dự án, noemptylowerresultplaceholder.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T23 -- node tests/e2e/remediation-T23.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T23>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T24 — Dashboard events/diagnostics

**Mục tiêu:** Dashboard events/diagnostics.

**Được sửa (4 tệp):** `frontend/src/components/ExecutiveDashboard.jsx`, `frontend/src/hq/DataReadiness.jsx`, `frontend/src/components/ProjectHistory.jsx`, `tests/e2e/remediation-T24.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. 5recent events actor/time/statuslink; activeholdscopesonly.
3. Moveledger/method diagnostics toDataReadiness; giữ đường dẫn tới lịch sử.
4. No duplicate historylist default.

**Assertion viết trước (đỏ rồi xanh):**

- 12events→latest5 stableorder; holdonlychosenactivezone named.
- Ledger/source/exportstillreachableDataReadiness; dashboard mặc định không ISO/nhãn kỹ thuật.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T24 -- node tests/e2e/remediation-T24.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T24>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T25 — Transfer oldreports before removal

**Mục tiêu:** Transfer oldreports before removal.

**Được sửa (4 tệp):** `frontend/src/hq/ControlCenter.jsx`, `frontend/src/hq/ProjectOverview.jsx`, `frontend/src/components/ExecutiveDashboard.jsx`, `tests/e2e/remediation-T25.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Inventory alllegacyreport/actions/exports; newProjectreportspanel destination.
3. Move actualfeatures không đổi hợp đồng.
4. Removelegacydump only coveragebijectionproven.

**Assertion viết trước (đỏ rồi xanh):**

- Everyoldaction has newroute/giữ API, đầu ra và quyền.
- Dashboard belowcards exactly4blocks, không khối cũ ẩn chứa hàng nghìn nút DOM.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T25 -- node tests/e2e/remediation-T25.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T25>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T26 — Attention workspace

**Mục tiêu:** Attention workspace.

**Được sửa (3 tệp):** `frontend/src/hq/Attention.jsx`, `backend/src/routes/jobs.js`, `tests/e2e/remediation-T26.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. B3filters/4KPI/clearcolumns/statusactions.
3. Serverpaging eachgroup, URLfilters/owner/age.
4. Loading/errornot0; empty no pager.

**Assertion viết trước (đỏ rồi xanh):**

- 31rows→20/11 total31; HIGHfilter4matchesSQL4.
- Viewalllinknotfixed5;503mã yêu cầu+retry; owner/statuspersist/audit.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T26 -- node tests/e2e/remediation-T26.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T26>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T27 — Incidents/detail workspace

**Mục tiêu:** Incidents/detail workspace.

**Được sửa (5 tệp):** `frontend/src/hq/Issues.jsx`, `frontend/src/hq/IssueDetail.jsx`, `frontend/src/i18n/vi.js`, `frontend/src/i18n/en.js`, `tests/e2e/remediation-T27.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. B3businesslabels/create/detail/evidence/history/assign/transitions.
3. Code/titleellipsis/tooltip, mobilecolumns readable.
4. Invalidrecord DataState hides actions.

**Assertion viết trước (đỏ rồi xanh):**

- Createassigntransition persist exactSQL/audit; invalidtransition422.
- Long310chartitle nooutside390overflow; focusid correctrow; invalidrecordkhông Download/write.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T27 -- node tests/e2e/remediation-T27.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T27>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T28 — Progress workspace

**Mục tiêu:** Progress workspace.

**Được sửa (4 tệp):** `frontend/src/hq/ProgressDetail.jsx`, `frontend/src/components/CompressPanel.jsx`, `frontend/src/hq/ProjectOverview.jsx`, `tests/e2e/remediation-T28.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. B3canonical≤4KPI/curve/queue/DRAFTactions/Datalink.
3. Localizedstatus/date/units; dependencyactivitynames+relationhelp.
4. Keep sourcedrill/createissue/compressiondetails.

**Assertion viết trước (đỏ rồi xanh):**

- Overduecounts sameSQL/dashboardpredicate, weighted43.75 invariant.
- Focuspage3 openscorrectid; dependencycycle rejected; issue source_idexact; VI mainnorawOVERDUE/BEHIND.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T28 -- node tests/e2e/remediation-T28.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T28>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T29 — Manpower/resources workspace

**Mục tiêu:** Manpower/resources workspace.

**Được sửa (4 tệp):** `frontend/src/hq/Manpower.jsx`, `frontend/src/components/ManualNorms.jsx`, `frontend/src/components/ResumeResources.jsx`, `tests/e2e/remediation-T29.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. B3resourcechart/labor/equipment/norm/productivitytabs.
3. HeadcountNULLreason/weekMondaydateformat; catalogSettingslinks.
4. Keep200rowslimit/approvednormversion.

**Assertion viết trước (đỏ rồi xanh):**

- Synthetic28NULL hash dòng trước/sau không đổi; UI28missing notzeros.
- Known labor/equipmentSQLtotals; rejectednormunused; resume ramp1 unchanged.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T29 -- node tests/e2e/remediation-T29.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T29>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T30 — QA/QC workspace

**Mục tiêu:** QA/QC workspace.

**Được sửa (4 tệp):** `frontend/src/hq/QaInspections.jsx`, `frontend/src/i18n/vi.js`, `frontend/src/i18n/en.js`, `tests/e2e/remediation-T30.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. B3filters/4KPIs/table/create evidence/resultform.
3. Blankresult, businesszone/type/state labels.
4. Hành động theo quyền/linkedissue/history preserved.

**Assertion viết trước (đỏ rồi xanh):**

- 2failed3pending4complete totalsacrosspages exactSQL.
- Missingresult không POST; validresult/evidenceexact; forbiddenwrite403buttonhidden.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T30 -- node tests/e2e/remediation-T30.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T30>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T31 — HQ report sharedform

**Mục tiêu:** HQ report sharedform.

**Được sửa (4 tệp):** `frontend/src/App.jsx`, `frontend/src/components/DailyReportForm.jsx`, `frontend/src/components/FieldShell.jsx`, `tests/e2e/remediation-T31.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. HQwrapperroute retainsHQshell usesexistingform.
3. Fieldroute retainsfieldnav/offline; onecontextpicker.
4. Nullrollupreason explicit result.

**Assertion viết trước (đỏ rồi xanh):**

- HQdaily tab keepsHQbreadcrumb/sidebar; fieldURLkeepsfieldnav.
- SubmittedSQLproject matchesheader; nhân lực chưa biết không thành0; exactwork/labor/equipmentrecords.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T31 -- node tests/e2e/remediation-T31.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T31>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T32 — Shop workspace

**Mục tiêu:** Shop workspace.

**Được sửa (3 tệp):** `frontend/src/hq/ShopList.jsx`, `backend/src/routes/shop.js`, `tests/e2e/remediation-T32.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. B3summaryserver/4KPI/statusdonut rawderiveddistinction.
3. Server search/filter/sort/page notclientcappedmetrics.
4. Keepsubmit/BQLlevels/revision/lịch sử nguồn.

**Assertion viết trước (đỏ rồi xanh):**

- 200DRAFTlegacydatefixtures không giảofficial29APPROVED; conflictbadgevisible.
- 2500rows summary2500/limit20rows20; chain2nolegacybypass; serverfilteroracleexact.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T32 -- node tests/e2e/remediation-T32.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T32>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T33 — Materials workspace

**Mục tiêu:** Materials workspace.

**Được sửa (3 tệp):** `frontend/src/hq/Materials.jsx`, `backend/src/routes/materials.js`, `tests/e2e/remediation-T33.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Statusdistribution notfirstwordpie.
3. Fullsummary/phân trang phía máy chủ queue thenexplicitactions/Datalink.
4. Keeprevisions/BIM/PO/evidenceT10T11.

**Assertion viết trước (đỏ rồi xanh):**

- 601rows beyond500 counted601; namechangesdontchangechartgroups.
- StatusgroupSUM601; tiến độ chưa biết có lý do; T10missingPO/resultsstillblocked.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T33 -- node tests/e2e/remediation-T33.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T33>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T34 — Payments workspace

**Mục tiêu:** Payments workspace.

**Được sửa (4 tệp):** `frontend/src/hq/Payment.jsx`, `frontend/src/i18n/vi.js`, `frontend/src/i18n/en.js`, `tests/e2e/remediation-T34.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. B3fourKPI/summary toàn bộ dữ liệu/flatqueue.
3. Onlyselectedcontractdetail open; AP/AR/retention/ERP/SFTP/log subtabspreserve.
4. NoNULLmoney0, localeVND.

**Assertion viết trước (đỏ rồi xanh):**

- 45pending displays45 acrosspages; exactpaidSQLamount/denominator.
- AllERPactions samecontract with externalnetworkmocked; one20rowqueue; nohorizontalpageoverflow.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T34 -- node tests/e2e/remediation-T34.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T34>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T35 — Field context/forms

**Mục tiêu:** Field context/forms.

**Được sửa (4 tệp):** `frontend/src/field/FieldStubs.jsx`, `frontend/src/components/FieldShell.jsx`, `frontend/src/field/DailyProgress.jsx`, `tests/e2e/remediation-T35.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Onepicker shell, blankinputs/localizedunits.
3. Reviewsourceproject validated/synccontext explicitly.
4. Offlineprogress andhành động theo quyềnretain.

**Assertion viết trước (đỏ rồi xanh):**

- Project2report+header1 cannotrender mixedcontext.
- SiteSQLwritesproject 1exact; không bộ chọn dự án thứ hai; NULLworkersreason; syncstatesVI/EN.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T35 -- node tests/e2e/remediation-T35.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T35>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T36 — OTD six completedmonths

**Mục tiêu:** OTD six completedmonths.

**Được sửa (4 tệp):** `frontend/src/hq/OTDPage.jsx`, `backend/src/routes/otd.js`, `frontend/src/hq/data-catalog-definitions.js`, `tests/e2e/remediation-T36.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Window6completedmonths server Start/end.
3. Progressbreadcrumb, oldroute/filterpreserve.
4. Correctnumerator/denominator/unknownexclude reason.

**Assertion viết trước (đỏ rồi xanh):**

- Now2026-10-09→Apr–Sep exactly6, noNov/Dec.
- Janwindowcrossyearcorrect; SQLmonthontimecountsexact; unknownfinishkhông thành0%.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T36 -- node tests/e2e/remediation-T36.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T36>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T37 — Data hub

**Mục tiêu:** Data hub.

**Được sửa (4 tệp):** `frontend/src/hq/DataCatalog.jsx`, `backend/src/routes/data-catalog.js`, `frontend/src/hq/data-catalog-definitions.js`, `tests/e2e/remediation-T37.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. B4cards fields/sourcequality/counts scoped.
3. Aggregate samepredicate astable noallrowsfetch.
4. Carddeepnavigate projectpreserve.

**Assertion viết trước (đỏ rồi xanh):**

- All13cards totals===SQL/APIheaders; hiddenrole totalskhông rò dữ liệu.
- Emptyknown0rows/unknownthời điểm dữ liệureason; errornot0; eachcardvalidtable.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T37 -- node tests/e2e/remediation-T37.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T37>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T38 — Data tables

**Mục tiêu:** Data tables.

**Được sửa (4 tệp):** `frontend/src/hq/DataCatalog.jsx`, `backend/src/routes/data-catalog.js`, `frontend/src/components/TablePagination.jsx`, `tests/e2e/remediation-T38.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. B4serverwhitelistedsearch/sort/readPage.
3. Fulltable Back/Openworkspace/date/null/source labels.
4. URLpage/sort/filter, CSVonlyexisting.

**Assertion viết trước (đỏ rồi xanh):**

- 31rows→20/11 total31; tiesstableID; limit-1/0/100000not500.
- FilteredSQLexact; empty không hiện phân trang; exportknownselectioncorrect.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T38 -- node tests/e2e/remediation-T38.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T38>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T39 — Uploads/review/readiness

**Mục tiêu:** Uploads/review/readiness.

**Được sửa (4 tệp):** `frontend/src/components/UploadWizard.jsx`, `frontend/src/hq/ReviewQueue.jsx`, `frontend/src/hq/DataReadiness.jsx`, `tests/e2e/remediation-T39.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. ONEconfigurepreviewcommitstep, khóa Hoàn tất khi thiếu dữ liệu/có lỗi.
3. Localizedreviewlabels, keepmultipart/sourceerrorrows/download.
4. Missingnorm/mapping explicit notautofill.

**Assertion viết trước (đỏ rồi xanh):**

- 3valid2invalid syntheticworkbook preview5/commit3 exactrowsaudit; replayidempotent.
- No fileFinishdisabledPOST0;503retrymã yêu cầu; bottomallerrorrowscontrolsreadable.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T39 -- node tests/e2e/remediation-T39.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T39>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T40 — BIM states

**Mục tiêu:** BIM states.

**Được sửa (3 tệp):** `frontend/src/hq/BimLibrary.jsx`, `frontend/src/hq/BimViewer.jsx`, `tests/e2e/remediation-T40.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Validminimalfixture model/filelookup code notID1.
3. DataStateinvalid/back; downloadonlyvalidfile.
4. Preserveviewer/annotation/version/sourcefeatures.

**Assertion viết trước (đỏ rồi xanh):**

- Invalididlocalized404 không Download; validfile200/modelbounds/metadata.
- Processing/loading/failed distinct; wrongmemberproject404 andtenantnoaccess.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T40 -- node tests/e2e/remediation-T40.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T40>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T41 — Settings navigation

**Mục tiêu:** Settings navigation.

**Được sửa (4 tệp):** `frontend/src/governance/Settings.jsx`, `frontend/src/governance/settings-pages.js`, `frontend/src/styles/global.css`, `tests/e2e/remediation-T41.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. B5desktopnav/mobilecompactsectiondrawer.
3. All14URLs/oldredirects; removeembeddedduplicateH1.
4. Keeppermissionvisibility.

**Assertion viết trước (đỏ rồi xanh):**

- 14sections reachable390without220 pxmenugap; oneH1.
- 9primary+4system+editor VI/ENtitles exact; hiddenrolebackendstill403.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T41 -- node tests/e2e/remediation-T41.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T41>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T42 — AI config effectivefree/key

**Mục tiêu:** AI config effectivefree/key.

**Được sửa (3 tệp):** `frontend/src/governance/AiConfig.jsx`, `backend/src/routes/ai.js`, `tests/e2e/remediation-T42.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Renderthứ tự free model đang có hiệu lực; lịch sử tuyến đã tắt nằm trong chi tiết thu gọn.
3. Write-onlykeyđể trống khi tải/maskedstatus; explicittestconnection.
4. Index/thời điểm dữ liệu/fallbackbusinessreason, không tự gọi provider khi tải trang.

**Assertion viết trước (đỏ rồi xanh):**

- Thứ tự Inkling → Ling → DOTS → Liquid khớp API; disablednvidianotactivefallback.
- GET/log/screenshot/save responsenoenteredkey; modeloffexternalHTTP0.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T42 -- node tests/e2e/remediation-T42.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T42>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T43 — Calendar/norm settings

**Mục tiêu:** Calendar/norm settings.

**Được sửa (4 tệp):** `frontend/src/governance/HealthConfig.jsx`, `frontend/src/components/HolidaysPanel.jsx`, `frontend/src/components/ManualNorms.jsx`, `tests/e2e/remediation-T43.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. B5calendarthenrules/normseparate.
3. Localizedmethods/units/technicaltooltip.
4. Approval/versionvalidation retain.

**Assertion viết trước (đỏ rồi xanh):**

- Holiday2026-10-10 noTZshift; invalidthreshold422.
- Norm1.5shows1,5VI/1.5EN explicitunit/version; missingnormunavailable; không tự duyệt định mức.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T43 -- node tests/e2e/remediation-T43.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T43>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T44 — Approvalrules/users settings

**Mục tiêu:** Approvalrules/users settings.

**Được sửa (5 tệp):** `frontend/src/governance/ChainConfig.jsx`, `frontend/src/governance/UsersPermissions.jsx`, `frontend/src/i18n/vi.js`, `frontend/src/i18n/en.js`, `tests/e2e/remediation-T44.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. B5businesschain/resource/defaultscope names.
3. Keepinheritance/levels/departments/usersassignment.
4. Noceorolechange.

**Assertion viết trước (đỏ rồi xanh):**

- Emptychain exactB5label;2levels persist2correctactors.
- Sitecannotedit; parentcycle rejected; reassignmentoldnewaudit; VI/ENtechnicalmainleaks0.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T44 -- node tests/e2e/remediation-T44.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T44>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T45 — Catalogs settings

**Mục tiêu:** Catalogs settings.

**Được sửa (4 tệp):** `frontend/src/governance/MasterDataList.jsx`, `frontend/src/governance/MasterDataEdit.jsx`, `frontend/src/governance/master-data-columns.js`, `tests/e2e/remediation-T45.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Distinguish vendor/supplier resources byactualschema.
3. Paged search/server totals/localizedemptyresource.
4. KeepAdd/Editvalidation/permissions.

**Assertion viết trước (đỏ rồi xanh):**

- 31rows20/11; filteroneexact; vendorssave doesn'ttouchsupplier.
- Empty no rawsubcontractors; dữ liệu không hợp lệ thì khóa Lưu; unauthorizedbackend403.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T45 -- node tests/e2e/remediation-T45.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T45>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T46 — Notifications/audit settings

**Mục tiêu:** Notifications/audit settings.

**Được sửa (4 tệp):** `frontend/src/hq/NotificationCenter.jsx`, `frontend/src/governance/AuditLog.jsx`, `frontend/src/components/BellDropdown.jsx`, `tests/e2e/remediation-T46.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. ≤4notificationKPI/filter/markread/sourceexacttarget.
3. Auditnamefilters/paging/Exportlabels/technicalIDsdetails.
4. Bell quickviewmột trang chính.

**Assertion viết trước (đỏ rồi xanh):**

- ReadmarkSQL+bellcount updatesonce; entitysafetextnotHTML.
- Audit31rows20/11, CSV/JSONselectionexactrole; noISO orEnglishauditlog/transitionVIempty.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T46 -- node tests/e2e/remediation-T46.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T46>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T47 — System/security/privacy settings

**Mục tiêu:** System/security/privacy settings.

**Được sửa (4 tệp):** `frontend/src/governance/SystemOverview.jsx`, `frontend/src/governance/Security.jsx`, `frontend/src/governance/DataSecurity.jsx`, `tests/e2e/remediation-T47.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. B5ready/migration/healthlinks.
3. TranslateaccentlessPDPL/MFA/SSO, technicaldetailscollapsed.
4. Keepprivacyexport/deletegates không thao tác ghi khi tải trang.

**Assertion viết trước (đỏ rồi xanh):**

- Tải trang chỉ gọi GET, không POSTbackup/retention.
- Health200ready503showsdegradedreason; sensitivesecretsmasked; tenant 2privacydenied.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T47 -- node tests/e2e/remediation-T47.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T47>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T48 — Operations/backups settings

**Mục tiêu:** Operations/backups settings.

**Được sửa (3 tệp):** `frontend/src/governance/Ops.jsx`, `frontend/src/governance/Backup.jsx`, `tests/e2e/remediation-T48.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Status/historypaging/explicitdangerousconfirm.
3. Verifiedrestore separatefromcreatedfile.
4. Onlyownedtesttmp, noownerpoolroute.

**Assertion viết trước (đỏ rồi xanh):**

- Pageopen doesn'trunjob; explicitbackupwritesonly thư mục tạm riêng.
- Missingbinary503withmã yêu cầu; cancelrestore0writes; noverifiedrestoreclaimifnone.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T48 -- node tests/e2e/remediation-T48.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T48>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T49 — Assistant ask layout

**Mục tiêu:** Assistant ask layout.

**Được sửa (5 tệp):** `frontend/src/hq/Assistant.jsx`, `frontend/src/hq/ai-guidance.js`, `frontend/src/i18n/vi.js`, `frontend/src/i18n/en.js`, `tests/e2e/remediation-T49.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. B3twozones/mobileinputfirst, chipsaskimmediately.
3. Typedresultcards/table/explanation/citations exactfocus.
4. Onepicker/no repeatedhints, source/time/fallback.

**Assertion viết trước (đỏ rồi xanh):**

- 3chips executeonceeach, citationscorrectresource/project.
- ModeloffmetricsSQLexact externalHTTP0; usefulresultkhông hiển thị thôJSON; một bộ chọn dự án.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T49 -- node tests/e2e/remediation-T49.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T49>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T50 — Assistant drafts/progress tabs

**Mục tiêu:** Assistant drafts/progress tabs.

**Được sửa (3 tệp):** `frontend/src/hq/Assistant.jsx`, `backend/src/routes/ai.js`, `tests/e2e/remediation-T50.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Validtabdrafts/projectfilter orclearallprojectlabel.
3. Progressold/new/source preview/sendDRAFT.
4. CEO/Adminapply/selfreason; rollbacktranslated/fingerprint.

**Assertion viết trước (đỏ rồi xanh):**

- Project1→2 clearsstaleresults/proposals; deepdraftsreloadworks.
- PMcreatesdraft dữ liệu chính thức không đổi; unauthorizedkhông có nút áp dụng; rollbackstale409.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T50 -- node tests/e2e/remediation-T50.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T50>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T51 — PlanChange realwizard

**Mục tiêu:** PlanChange realwizard.

**Được sửa (3 tệp):** `frontend/src/hq/PlanChange.jsx`, `frontend/src/components/WorkspaceTabs.jsx`, `tests/e2e/remediation-T51.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. ONEstep/clampURL/blankreason-target/phạm vi theo tên.
3. Resetabortproject, refreshcounterrefetch evenoffset0.
4. Unavailablecards detailedreasons, empty no pager.

**Assertion viết trước (đỏ rồi xanh):**

- reviewURLwithoutset→Inputonly; switchproject clearsoldsetandignoreslatefetch.
- Refreshrequestcount+1; empty noPrevNext; DEMO3drafts hash dữ liệu chính thức không đổi.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T51 -- node tests/e2e/remediation-T51.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T51>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T52 — Suspend/resume realwizard

**Mục tiêu:** Suspend/resume realwizard.

**Được sửa (3 tệp):** `frontend/src/hq/Suspensions.jsx`, `frontend/src/components/ResumeResources.jsx`, `tests/e2e/remediation-T52.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. B6scope/reason/freeze/confirm andresume4pillarreview.
3. Resetonproject/hold, lý do mới để trống, nameô chọn phạm vi.
4. Readonlypreviewbeforeapproval, lịch sử theo phạm vi có phân trang.

**Assertion viết trước (đỏ rồi xanh):**

- Onezonefreeze4pillars onlyzone, othersSQLhashunchanged.
- Switchhold resets; approvednormonly; insufficientgreyunavailable noDRAFT; finishnotresumedate.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T52 -- node tests/e2e/remediation-T52.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T52>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T53 — Planner centralapproval

**Mục tiêu:** Planner centralapproval.

**Được sửa (4 tệp):** `frontend/src/governance/PlannerApprovalQueue.jsx`, `frontend/src/components/DecisionSetPanel.jsx`, `backend/src/routes/decision-sets.js`, `tests/e2e/remediation-T53.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Sets/drafts totalsnamed, recommendationreasonbackend.
3. Onechosenradio+selfreason.
4. Atomiclock/fingerprint/audit/history andSUPERSEDED siblings.

**Assertion viết trước (đỏ rồi xanh):**

- 3drafts choose2→2APPROVED1/3SUPERSEDED oneofficialupdate/audit/history.
- Double409 stale409 auditthrowrollbackall; idempotent sameID; tenant 2noaccess.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T53 -- node tests/e2e/remediation-T53.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T53>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T54 — Prove/delete twoCSS only

**Mục tiêu:** Prove/delete twoCSS only.

**Được sửa (4 tệp):** `frontend/src/index.css`, `frontend/src/App.css`, `scripts/check-dead-assets.mjs`, `tests/e2e/remediation-T54.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Reverseimports/HTML/npm/tests/docs wholetrackedrepo excludesgeneratedZIPmanifest only.
3. Delete2CSS iff0consumers; keep documentedcomponents.
4. Comparecomputedstyles/build.

**Assertion viết trước (đỏ rồi xanh):**

- Syntheticnewimport/HTMLlink/docfeature causesdeleteguardfail.
- 0danglingimport;10workspacecomputedstylesunchanged; CursorTooltip/SubmittalHistoryremain.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T54 -- node tests/e2e/remediation-T54.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T54>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T55 — Restore badge/DOM assertions

**Mục tiêu:** Restore badge/DOM assertions.

**Được sửa (3 tệp):** `tests/e2e/demo-navigation.mjs`, `tests/e2e/phase2-dashboard.mjs`, `tests/e2e/remediation-T55.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Exact2badges/SQLtotals/icon/99+tooltip.
3. Keepactivityscope0 plusoriginalwholeDOM<3000 với fixture lớn.
4. Data-testid selectors plusbehavior.

**Assertion viết trước (đỏ rồi xanh):**

- Removebadge mutantfails, wrongtooltipfails; emptyeverycannotpass.
- 3001nodesfailsbudget; leakedactivityscopefailsseparately; validlazyunder3000.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T55 -- node tests/e2e/remediation-T55.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T55>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T56 — Restore visible source/modelorder tests

**Mục tiêu:** Restore visible source/modelorder tests.

**Được sửa (3 tệp):** `tests/e2e/phase5-dashboard.mjs`, `tests/e2e/readiness-ux.mjs`, `tests/e2e/remediation-T56.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. DatasetinvariantANDvisibleVI/ENsource.
3. APIorderANDUIbusinessorder/modelIDsdetail.
4. FixturesstableIDslookup.

**Assertion viết trước (đỏ rồi xanh):**

- HiddenSourcelabelfails; reorderedDOMfailsdespitecorrectAPI.
- Providerblockedreasonexplicit/model tắt vẫn xanh; không xóa assertion.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T56 -- node tests/e2e/remediation-T56.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T56>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T57 — Synthetic SKIP replacements group1

**Mục tiêu:** Synthetic SKIP replacements group1.

**Được sửa (4 tệp):** `tests/e2e/payment-ar.mjs`, `tests/e2e/step1-03-crosscheck.mjs`, `tests/tools/remediation-fixtures.mjs`, `tests/e2e/remediation-T57.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Generatethư mục tạm riêngAR/crosscheckworkbooks withindependentexpectedcells.
3. No realBTEfolder required; realbranchoptional distinctNOT_RUN.
4. Testduplicate1to1/advisory/notcompared.

**Assertion viết trước (đỏ rồi xanh):**

- AR1000000+2500000=3500000 datesexact.
- 2sourcevs1DB=>1unmatched; ambiguous1.234,5reject; requiredsyntheticSKIP0.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T57 -- node tests/e2e/remediation-T57.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T57>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T58 — Synthetic SKIP replacements group2

**Mục tiêu:** Synthetic SKIP replacements group2.

**Được sửa (5 tệp):** `tests/e2e/step1-04-msa-golden.mjs`, `tests/e2e/step1-06-bte-dashboard.mjs`, `tests/e2e/p5-golden.mjs`, `tests/tools/remediation-fixtures.mjs`, `tests/e2e/remediation-T58.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. MSA/shop/schedule/paymentworkbooks explicitcells/source.
3. Independentgolden notproductioncalculate itself.
4. Realcorpusoptional notrequiredPASS.

**Assertion viết trước (đỏ rồi xanh):**

- 2parents/categoriesexcluded andchildcountexact, parseddatevaluesnotjusterrors0.
- 42schedule/4approvedshop/3payment knownweighted oracleexact; syntheticSKIP0.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T58 -- node tests/e2e/remediation-T58.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T58>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T59 — Walkthrough/field no vacuousPASS

**Mục tiêu:** Walkthrough/field no vacuousPASS.

**Được sửa (4 tệp):** `tests/e2e/demo-walkthrough.mjs`, `tests/e2e/phase5-field.mjs`, `tests/tools/remediation-fixtures.mjs`, `tests/e2e/remediation-T59.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Seedmandatorycontrols alwayspresent.
3. Removeoktrue skippedcorebranches;persistSQLafterreport.
4. Cleanupglobaltitle/bodymatchesonexit/failure.

**Assertion viết trước (đỏ rồi xanh):**

- MissingConfirm/project/pillarlink failsrequiredstep.
- Report+1 exactproject/date/actor/evidence; cleanupallfixturetags0successandfailure.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T59 -- node tests/e2e/remediation-T59.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T59>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T60 — All API/button/link contracts

**Mục tiêu:** All API/button/link contracts.

**Được sửa (4 tệp):** `tests/e2e/remediation-route-actions.mjs`, `tests/tools/remediation-fixtures.mjs`, `scripts/check-api-contracts.mjs`, `tests/e2e/remediation-T60.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Resolve13dynamicwrappers methods/path/wizardmount.
3. Everymainbuttonlink fourroles×2tenants freshfixtures, destructivecloneonly/externalmock.
4. Registry expectedpositive/403/404/shape/SQLeffects.

**Assertion viết trước (đỏ rồi xanh):**

- Unexecutedrequiredaction failscoverage; mọi liên kết routeexists/contextpreserved.
- Wrongtenantwrites0, unknownAPI404JSONnotSPA, permissionholeunexpected403fail.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T60 -- node tests/e2e/remediation-T60.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T60>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T61 — Fullpage/text/scroll gate

**Mục tiêu:** Fullpage/text/scroll gate.

**Được sửa (4 tệp):** `tests/e2e/remediation-ui-audit.mjs`, `tests/tools/remediation-fixtures.mjs`, `scripts/check-ui-text.mjs`, `tests/e2e/remediation-T61.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Routeinventory actualtabs validrecords.
3. 8basevariants pluserror/loading; scrollnested/openlazyfixedpoint/nativebottomtiles.
4. NativeoverflowbeforeCSS; maintext/select/placeholder/accentless scan; revieweropensEVERYimage+blocknotes.

**Assertion viết trước (đỏ rồi xanh):**

- Route×8 coverage100% andreviewledger100% required; wrongtab/missingfixtureexcluded.
- Blockednetworkmã yêu cầu/retry, entities/ISO/blacklist/EnglishdatesVI fail; unknown không hiển thị 0; entityrendersliteralnotHTML.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T61 -- node tests/e2e/remediation-T61.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T61>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T62 — Dev dependency patch/minor

**Mục tiêu:** Dev dependency patch/minor.

**Được sửa (4 tệp):** `package.json`, `package-lock.json`, `frontend/package.json`, `tests/e2e/remediation-T62.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. npm auditbaseline/registrypatchedrange once.
3. Patch/minor chainfix shell-quote≥1.11.0/source-map-js≥1.2.2 noforce.
4. Documentnarrowoverride onlywhenupstreamminorunavailable.

**Assertion viết trước (đỏ rồi xanh):**

- npm ls actualfixedversions; commandnewlinefixture noexecution.
- Vitebuild/source-map/devownedport pass; auditIDsresolved, không bỏ qua advisory.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T62 -- node tests/e2e/remediation-T62.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T62>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T63 — Runtime proxy/IP patch/minor

**Mục tiêu:** Runtime proxy/IP patch/minor.

**Được sửa (3 tệp):** `backend/package.json`, `package-lock.json`, `tests/e2e/remediation-T63.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Patch/minor upstreamproxy-addr/ip-address fixedrange.
3. Trustproxy/rate-limit/authsettings unchanged.
4. Noexternalnetworksecurityfixtures.

**Assertion viết trước (đỏ rồi xanh):**

- IPv4mappedIPv6 cannotspooftrustedsubnet, crossfamily notallowlisted.
- Rate limitrespectsmax; JWT/SSE/readycontracts unchanged; cần nâng major thì BLOCKED.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T63 -- node tests/e2e/remediation-T63.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T63>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T64 — Demo guide/threehandover docs

**Mục tiêu:** Demo guide/threehandover docs.

**Được sửa (5 tệp):** `docs/DEMO_GUIDE.md`, `delivery/PMO_HANDOVER_2026-10-09/1_API_EVENT_CONTRACT.md`, `delivery/PMO_HANDOVER_2026-10-09/2_ARCHITECTURE_WORKFLOW.md`, `delivery/PMO_HANDOVER_2026-10-09/3_ENVIRONMENT_SETUP.md`, `tests/e2e/remediation-T64.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. PatchonlychangedIA/dashboard/draftchooseone/events.
3. Setupownscratch/migrationreadywarning/Node22/freeonly.
4. Demo8stabletestids/newimages andtruthfulUNVERIFIEDbranches.

**Assertion viết trước (đỏ rồi xanh):**

- Links actualAPI/routes; atomic/SUPERSEDED/source invariants.
- No drop pmo/defaulttest3000/pkillinstruction; imagepathsresolve.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T64 -- node tests/e2e/remediation-T64.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T64>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T65 — Sync delivery docs/package guard

**Mục tiêu:** Sync delivery docs/package guard.

**Được sửa (5 tệp):** `docs/delivery/1_API_EVENT_CONTRACT.md`, `docs/delivery/2_ARCHITECTURE_WORKFLOW.md`, `docs/delivery/3_ENVIRONMENT_SETUP.md`, `scripts/package-handover.py`, `tests/e2e/remediation-T65.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Bytecopy canonicalthree deliverydocs.
3. Exclude.env/key/runtimeDB/backups/uploads/node_modules/dist/tmp andhugeauditexceptexplicitdocimages.
4. Generatefreshmanifest/hash không dùng PASS cũ.

**Assertion viết trước (đỏ rồi xanh):**

- ThreeSHAequal; zipno forbiddenentries/canarysecrets.
- Expectedsource/tests/docs present; unknownsecret failspackage ratherthaninclude.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T65 -- node tests/e2e/remediation-T65.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T65>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T66 — Extract ZIP verification

**Mục tiêu:** Extract ZIP verification.

**Được sửa (3 tệp):** `scripts/verify-handover.mjs`, `delivery/PMO_HANDOVER_2026-10-09/PACKAGE_VERIFICATION.json`, `tests/e2e/remediation-T66.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Packagehandover ghi đè ZIP onlyafterpriorpasses.
3. Unzipthư mục tạm riêng/npmci/setup/start viaowncluster guards not3000/pmo.
4. Guided8PASS, hash mới/lệnh và kết quả thực tế, stoptiến trình do runner sở hữu.

**Assertion viết trước (đỏ rồi xanh):**

- Fresharchive cài đặt/ready/demo8PASS không dùng dịch vụ hệ thống hoặc key.
- Failednpmci/guard mustFAIL notkeepoldPASS; SHA trong manifest khớp ZIP thật.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T66 -- node tests/e2e/remediation-T66.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T66>` commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do task tạo; không reset/checkout tệp đang sửa.

### T67 — Final gate once

**Mục tiêu:** Final gate once.

**Được sửa (3 tệp):** `scripts/run-all-e2e.mjs`, `tests/e2e/remediation-final-gate.mjs`, `tests/e2e/remediation-T67.mjs`.

**CẤM:** mọi tệp ngoài danh sách; migrations đã áp, source data khách, .env/key, runtime DB/uploads/backups, dịch vụ vận hành. Artifacts chỉ ghi bằng chứng.

**Bước nhỏ:**

1. Đọc tệp/caller/mount thật, ghi preimage và viết test dưới đây trước sửa.
2. Requirebiên nhận mọi nhiệm vụ/guard/residuals/coverage green orexplicitBLOCKED.
3. Lint/build/affectedtasks thenfull suiteONCEscratch; chỉ chạy lại bài lỗi sau khi sửa.
4. Hiệu năng dashboard lạnh/nóng data/empty, fourroles/routes/readiness, secrets/packagehash.
5. Báo cáo thay đổi assertion và câu hỏi còn mở; không restart vận hành trong audit này.

**Assertion viết trước (đỏ rồi xanh):**

- FullsuiteexecCount1; rerunregistry onlyfailed; requiredsyntheticSKIP0, liveoptionalUNVERIFIED.
- GateNOT_ACCEPTED if image/APIcoverage incomplete; operatingDB/service untouched.

**Lệnh chỉ task:**

```bash
node scripts/with-test-db.mjs --task T67 -- node tests/e2e/remediation-T67.mjs
```

Một lượt đỏ phải từ đúng assertion và giá trị thật, không từ setup/port/fixture; sau sửa đúng một lượt xanh. T02 dùng hàm thuần và spies, không DB; sau T03 build T02 bằng `node scripts/with-test-db.mjs --task T02 --build-only`. Nhiệm vụ UI áp wireframe B; lưu và mở 8 biến thể cùng ảnh phần mở rộng/đáy trang.

**Đo xong:** các assertion trên xanh, build trong thư mục tạm xanh, guard DB/attestation xanh, git diff chỉ gồm tệp được phép; mọi ảnh UI đã mở và có nhận xét; commit nhỏ và dòng progress có task/SHA/assertion đỏ/exit code xanh/ảnh/trạng thái.

**DỪNG-VÀ-BÁO:** tệp/schema/hợp đồng khác bằng chứng, cần hơn 5 tệp hoặc nâng major, câu hỏi Q1–Q4/migration vận hành chưa được quyết định, guard/fixture chưa xanh. Ghi tệp:dòng, mã yêu cầu, giá trị kỳ vọng/thực tế vào artifacts/questions.md. Đánh BLOCKED phần phụ thuộc và làm tiếp nhiệm vụ độc lập. Không nới assertion hoặc thêm dữ liệu bịa.

**Rollback:** `git revert <SHA-T67>` tạo commit riêng; chạy đúng test nhiệm vụ trên scratch và dọn chỉ fixture do nhiệm vụ tạo; không reset/checkout tệp đang sửa.

## E. Bảng nghiệm thu yêu cầu 1–5

| Yêu cầu | Điều kiện đạt | Kiểm bằng gì |
|---|---|---|
|1. Giao diện logic; giữ hướng bốn thẻ và sửa mọi khối dưới|Bốn thẻ nhìn trọn ở1440×900; dưới đúng bốn khối B2; mỗi trang≤4KPI/≤6khối; số có đơn vị, phạm vi, nguồn, thời điểm; thiếu có lý do; không trùng thông tin|SQL oracle độc lập, kiểm thứ tự DOM, ảnh full-page mặc định/mở rộng/đáy; ghi nhận câu hỏi chính và từng khối, không chỉ crawler sạch|
|2. FE/BE tương thích, quyền và số liệu đúng|100% lời gọi kể cả wrapper động có contract; positive/negative bốn vai và hai tenant; GET/mutation dùng fixture hợp lệ; không unexpected4xx/5xx; atomic approval đầy đủ|Registry API/button thực thi, body/mã yêu cầu/shape thực tế, SQL before/after; race/stale/auditrollback/idempotence; sai dự án404, sai role403|
|3. Sidebar thu gọn/hover/focus/pin/mobile|Rail64 mặc định, overlay240, delay150/250 ms; hover không đổi content bounding box; keyboard/tooltip/pin; icon còn khi badge99+;10mục, no inner-scroll900 px; mobile drawer accessible|Fake-clock timer assertions, bounding boxes, focus/Esc/trap/restore, localStorage user isolation, SQLbadge totals, desktop/mobile screenshots|
|4. Xem hết mọi trang/thành phần|Đúng tab và record hợp lệ; tất cả route×8basevariants, error/loading; nested scroll/lazy children/bottom controls; mọi ảnh được mở và đọc với notes|Coverage100% và image-review-ledger100%; native bottom tiles đủ độ phân giải; từng main action có destination/persist assertion; thiếu fixture không tính là đã kiểm feature|
|5. Dọn thật sự không dùng|Chỉ xóa2CSS đã chứng minh; giữ documented components và public API không UI caller; chuyển report/features trước bỏ code cũ|Reverse import/HTML/npm/test/docs proof, computed styles trước/sau, build/tasktest; dead-code report DELETE/KEEP/REVIEW rõ|

### Báo cáo sau thực thi

- PASS/FAIL/SKIPPED/BLOCKED từng T02–T67, SHA, assertion đỏ với giá trị thật, lệnh xanh/exit code, ảnh và hạn chế.
- Full suite trên scratch **một lần**; chỉ rerun bài lỗi. Synthetic bắt buộc không SKIP; live provider/corpus khách UNVERIFIED nếu chưa chạy, không ghi PASS.
- Liệt kê mọi test đổi assertion, tách selector/fixture khỏi giảm hoặc bổ sung ý nghĩa assertion.
- ZIP: `/home/vutun/pmo_project_procore/delivery/PMO_HANDOVER_2026-10-09/PMO_PROJECT.zip`; manifest hash mới; giải nén/npm ci/setup/start/demo8PASS bằng own cluster.
- Ba tài liệu bàn giao đồng bộ byte-identical với docs/delivery; DEMO_GUIDE chỉ sửa phần thay đổi; ảnh trước/sau đầy đủ và questions nghiệp vụ còn mở.
- `/api/ready` là bằng chứng readiness. Không dùng service active hoặc health200 thay thế. Không restart/migrate DB vận hành trong lượt kiểm toán; triển khai vận hành cần phạm vi được giao riêng.
