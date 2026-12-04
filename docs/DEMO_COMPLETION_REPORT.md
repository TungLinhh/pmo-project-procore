# Báo cáo hoàn tất guided DEMO — 2026-10-09

> **TÀI LIỆU LỊCH SỬ — KHÔNG DÙNG ĐỂ CÀI ĐẶT.** Bộ dữ liệu demo và các lệnh
> `demo:*` đã bị xoá khỏi repo. Hướng dẫn cài hiện hành: [`GUIDE_VI.md`](GUIDE_VI.md).
> Thiết kế miền đích: [`REDESIGN_CORE.md`](REDESIGN_CORE.md).

Phạm vi: seed demo đã commit và fixture synthetic trên DB riêng/scratch. Không ghi/migrate DB vận hành `pmo`. Đây là bản demo cho dev, không phải nghiệm thu dữ liệu khách hàng hay chứng nhận production. Thiếu dữ liệu vẫn hiển thị unavailable; chứng nhận/owner synthetic chỉ thuộc DEMO-GUIDED.

## Kiểm thử và phiên bản

Lượt full duy nhất: commit `6381482659fe5661bdc890e48eae2bd799294ddd`, source SHA-256 `e83d6e6cd9bb8f5c5ca27675a562d4c22bacdf4ae7c36518d725e2daaa6c3af0`. Kết quả: **176 PASS / 22 FAIL / 8 SKIPPED / 4 helper**, 625,168 ms. Sau đó chỉ chạy lại suite thất bại; không có lượt full thứ hai. Chi tiết ban đầu: `artifacts/demo/final/full-suite.json`. Lint backend/frontend, build và schema audit PASS; lint có warnings.

Chạy lại đúng 22 bài thất bại: vòng 1 **16 PASS / 5 FAIL / 1 SKIPPED**; vòng 2 chỉ 5 bài còn đỏ **4 PASS / 1 FAIL**; vòng 3 chỉ `cross-tenant-guard` **PASS**. Đối soát cuối **197 PASS / 9 SKIPPED / 4 helper / 0 FAIL**; đây không phải full suite thứ hai trên source cuối. Xem `artifacts/demo/final/results-reconciled.json` để đọc từng lần đỏ/xanh.

Source cuối: commit `8087b773d3a6cda52fd06dfd1777cf7b482dc877`, SHA-256 `8835090518c6e0813129c277499c6326b557eb0081bb5387aad917e92846a748`. Phần sửa cuối chỉ có fixture/setup/selector. Scale fixture ba dự án × 5.001 hoạt động: metrics 1,59–1,67s, planner 1,45–1,70s, browser 1,33s; giữ nguyên ngưỡng 2s/3s/2s. Mọi scratch của các lượt chạy lại đã drop; dịch vụ local được phục hồi và `/api/ready` trả 200.

Dashboard, cùng snapshot demo 864 hoạt động và cùng backend: trước cold **1,601s**, warm **1,288s**; sau cold **1,639s**, warm **1,351s**. Tổng decoded JSON API khi mở trang giảm **2.391.073 → 38.713 bytes (98,38%)**; số JSON responses tăng 15 → 26. Đây là một cặp cold/warm, không phải p95 hay bằng chứng cải thiện latency: thời gian trang hiện tại hơi chậm hơn trong lượt đo này. Cold = server/context browser mới, warm = reload cùng context; dừng tại networkidle, gồm 500ms quiet window. Không flush cache PostgreSQL/OS. Dữ liệu là committed demo snapshot, không phải toàn bộ client/live DB. Chi tiết: `artifacts/demo/dashboard-performance.json`.

## Assertion đã thay đổi trong đợt 10 bước

Các thay đổi dưới đây xảy ra trước chỉ dẫn mới “fixtures only”; phần xử lý lỗi cuối chỉ sửa fixture/setup/selector, không đổi assertion nghiệp vụ hoặc nới ngưỡng.

| Test | Assertion thay đổi | Ý nghĩa/giới hạn |
|---|---|---|
| `readiness-ux.mjs` | Kiểm link AI Config đổi thành panel + đúng 4 tab; kiểm chữ Cài đặt đổi thành chữ AI ở tab đầu; chọn RESEQUENCE kiểm draft id 72 và chỉ 1 POST thay vì nhãn Selected option, biến option và 2 POST | Phù hợp contract decision-set/tab mới. Kiểm chữ AI không chứng minh bản dịch VI vì AI giống nhau ở hai ngôn ngữ; bằng chứng bilingual nằm ở các bài demo navigation/pages riêng. Không trình bày assertion này như bằng chứng dịch. |
| `demo-guided.mjs` (test mới) | SQL oracle progress đổi từ AVG float32 sang `sum(progress_pct::text::numeric * weight)/sum(weight)*100`; thêm kiểm pointer baseline policy | Giữ so sánh số chính xác với định nghĩa weighted progress/canonical decimal, không dùng epsilon để làm xanh. |
| `demo-resume-sets.mjs` (test mới) | Đọc result lưu trong SQL để kiểm compliance department/activity thay vì summary API đã bỏ các mảng đó | Vẫn kiểm mọi department/activity của từng phương án; không bỏ assertion compliance. |

`phase3-ui.mjs` và `phase4-ui.mjs`: thêm bước chọn draft trước khi duyệt, assertion giữ nguyên. `phase5-dashboard.mjs`: selector chờ heading thay vì chuỗi trùng heading/summary, vẫn chờ cùng tiêu đề VI. `phase6-scale.mjs`: migrate fixture sau pg_restore; giữ nguyên ngưỡng metrics <2s, planner <3s, browser <2s. Fixture legacy bổ sung tenant 2/PILOT, dự án rỗng, dòng AR/MSB synthetic, phòng ban/membership/ba hoạt động PILOT và hoạt động cũ để chạy rebase thật; không sửa số kỳ vọng. `p5-golden.mjs` giữ nguyên toàn bộ assertion, không được tính PASS khi thiếu snapshot.

## Tất cả suite SKIPPED

| Suite | Lý do |
|---|---|
| `ai-live-openrouter.mjs` | Live provider opt-in RUN_AI=1; đợt demo model-off không gọi nhà cung cấp. |
| `ai-srs-evaluation.mjs` | Live provider opt-in RUN_AI=1; không chứng minh accuracy/availability model live. |
| `demo-real-ai.mjs` | Live provider opt-in RUN_AI=1; luồng deterministic được kiểm riêng. |
| `demo-walkthrough.mjs` | Cần workbook khách hàng riêng; không dùng trong fixtures-only. Tám bước guided được kiểm riêng. |
| `step1-03-crosscheck.mjs` | Cần workbook khách hàng riêng; không có nguồn trong committed demo seed. |
| `step1-04-msa-golden.mjs` | Suite tích hợp cần workbook khách hàng riêng. |
| `step1-06-bte-dashboard.mjs` | Cần workbook khách hàng riêng. |
| `payment-ar.mjs` | Thiếu BTE_AR_DIR hoặc `1. Bãi Tràm.xlsx`. Dòng AR synthetic chỉ kiểm datatype, không thay nguồn ingest thật. |
| `p5-golden.mjs` | Lượt đầu FAIL; phân loại lại SKIPPED trong DEMO_ONLY vì snapshot đầy đủ (6 AR contracts, 72 AR lines, LVK/MCR) không có trong seed. Không dựng số giả và không đổi goldens. |

Bốn helper `lib`, `lib-cleanup`, `cleanup-demo`, `bte-files` không phải suite và không được tính PASS/SKIPPED.

## Bàn giao và giới hạn

Đọc `docs/DEMO_GUIDE.md`, giải nén `delivery/PMO_HANDOVER_2026-10-09/PMO_PROJECT.zip`, chạy `npm ci`, `npm run demo:setup`, `npm run demo:start`. Cần Node 22+, PostgreSQL 16/pgvector và Chromium để chạy browser test. ZIP không kèm dependencies, DB, uploads, API key hay private runtime. Ba tài liệu contract, kiến trúc/workflow và environment nằm cùng folder bàn giao.

DEMO-GUIDED chỉ có bốn hoạt động synthetic có trọng số/norm/calendar được khai báo; dự án demo cũ 864 hoạt động dùng xem bảng lớn. Thiếu actual cost nên CPI unavailable. Không suy ra productivity từ headcount NULL. Model-off PASS không đồng nghĩa live OpenRouter PASS. Các shared-state/page-frame đã kiểm routes/VI/EN/mobile; chưa có exhaustive empty/error matrix cho mọi màn và mọi vai trò. Một số rationale deterministic vẫn là raw English. Không thay đổi thêm UI ở bước chốt này. `npm ci` sạch báo 5 dependency vulnerabilities (1 moderate, 1 high, 3 critical), gồm cảnh báo deprecated Multer 1.x; chưa sửa dependency trong phạm vi fixtures-only. Demo PASS không phải security/production acceptance.

## Kết quả đóng gói cuối

**PASS**: giải nén vào thư mục mới → `npm ci` → `demo:setup` → `demo:start`/ready → `demo-guided` đủ **8/8 bước**. Bản source cuối giữ nguyên trong các lần kiểm; báo cáo cài sạch và SHA archive cụ thể được ghi trong `artifacts/demo/zip-install.json` và `delivery/PMO_HANDOVER_2026-10-09/PACKAGE_VERIFICATION.json`; receipt có SHA-256 của chính archive đã kiểm. Source cuối không thay đổi sau commit 8087b77. File manifest `ZIP_ENTRIES.json` liệt kê từng entry, byte và SHA-256.

Ảnh tham khảo: [dashboard](../artifacts/ui/after/guided-01-dashboard.png), [so sánh phương án](../artifacts/ui/after/guided-03-delay.png), [resume](../artifacts/ui/after/guided-07-resume.png), [model-off mobile](../artifacts/ui/after/guided-08-model-off-mobile.png).
