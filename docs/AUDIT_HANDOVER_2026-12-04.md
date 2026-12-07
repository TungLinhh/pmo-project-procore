# Bàn giao đợt sửa lỗi ngày 04/12/2026

## Hoàn tất lint và chính sách Nemotron

Cập nhật tiếp ngày 04/12/2026. Phần này thay các mô tả model và số suite CI cũ bên dưới.

- Đã xử lý 124 cảnh báo lint. Lượt cuối ghi 0 cảnh báo, 0 lỗi trên frontend; backend kiểm cú pháp 179 file. Không tắt rule hay thêm chỉ thị bỏ qua lint.
- Tách context và helper khỏi file component. Chuyển tải dữ liệu sang hook có phạm vi theo request key, hủy request khi đổi phạm vi, giữ trạng thái lỗi và thử lại. Chặn phản hồi cũ và setter cũ sau khi chuyển A → B → A.
- Sửa phân trang chưa biết tổng để vẫn đi tiếp được; khi tổng giảm thì lưu giới hạn trang mới, không khôi phục lại trang cũ khi dữ liệu tăng.
- Chat chỉ dùng `nvidia/nemotron-3.5-lightning:free`; embed chỉ dùng `nvidia/nemotron-3.5-embed-1b:free`, 2048 chiều. Bộ lọc runtime, API cấu hình và catalog đều áp dụng chính sách này. Đã bỏ cơ chế thêm fallback từ biến môi trường. Tuyến cũ chỉ giữ làm lịch sử.
- Nemotron 3 Embed 1B cũ trả HTTP 410 trong phép thử thật. Đã chuyển sang bản 3.5 theo chấp thuận của chủ dự án. Không sửa SQL migration đã áp dụng.
- Sửa lượt repair JSON để dùng lại model duy nhất đã được phép, thay vì loại model đó rồi báo không còn tuyến. Vẫn kiểm số liệu, nguồn trích dẫn và giới hạn một lượt sửa. Tăng ngân sách đầu ra cho bản nháp đề xuất lịch từ 600 lên 3200 token sau khi ghi nhận lỗi cắt đầu ra.
- `scripts/configure-nemotron.mjs` mặc định chỉ xem trước; `--write` đòi tenant tường minh, chạy transaction, audit và idempotent. Đổi embed đánh dấu index cũ. Chỉ đã chạy ghi trên scratch trong đợt này.

Bằng chứng hiện hành nằm trong `artifacts/lint-nemotron-2026-12-04/` tại workspace và được cung cấp riêng cùng gói bàn giao:

| Kiểm tra | Kết quả có bằng chứng |
|---|---|
| Lint | `lint-final.log`: 0 warnings, 0 errors |
| CI | `ci-final.log`: 11/11 suite; schema 47/47 |
| Hồi quy UI và cấu hình AI | `final-regressions.json`: 28 PASS |
| Chat và embed thật | `live-ai-current.log` và `live-ai/`: Lightning, embed 3.5, vector 2048, citation và telemetry |
| Demo AI thật sau sửa | `live-current/demo-real-ai.mjs.log`: PASS |
| Nghiệp vụ AI thật sau sửa | `live-current/ai-srs-evaluation.mjs.receipt.json`: 8/8, gồm từ chối câu thiếu dữ liệu |
| Embedding và nháp SLA thật | `live-extra/workflow.json`: PASS, không gửi thông báo |
| Duyệt nháp thật theo vai trò | `live-extra/role-decisions/results.json`: kiểm UI, quyền duyệt và trạng thái lưu |
| Toàn bộ e2e cuối | Xem receipt riêng `CHECK_RESULTS.json`; không suy từ 28 bài hồi quy ra toàn bộ bộ kiểm |
| ZIP | Chỉ xác nhận build và clean install nếu `PACKAGE_VERIFICATION.json` có SHA của đúng ZIP, `verified_at` và các suite đã chạy |

Các lần AI lỗi trước sửa được giữ lại trong `live-extra` và `live-ai.log`. Chúng không được đổi nhãn thành PASS; receipt mới chỉ thay kết quả hiện hành của đúng bài đã chạy lại. Mọi kiểm AI thật ở đây dùng dữ liệu tổng hợp trên scratch, không phải dữ liệu khách hàng.

Database vận hành chưa được migrate, chưa đổi cấu hình AI và chưa lập lại chỉ mục theo quyết định cuối của chủ dự án. Lần đo read-only trả `/api/ready` 503 do 9 migration còn thiếu, dù kết nối database hoạt động. Không coi hệ thống vận hành đã sẵn sàng. Cần quyết định riêng trước khi gửi dữ liệu thực tới endpoint miễn phí. Các xác nhận dữ liệu/nghiệp vụ được giữ nguyên; báo cáo này không ký thay chủ dự án.

Bản này mô tả các thay đổi của đợt rà soát. Kết quả từng bài kiểm nằm trong
[`summary.json`](../artifacts/audit-2026-12-04/summary.json). Chạy lại lệnh sau để
tổng hợp từ các biên nhận gốc, không cộng một bài nhiều lần:

```bash
node artifacts/audit-2026-12-04/summarize.mjs
```

Lệnh tổng hợp dùng workspace có các biên nhận gốc. ZIP sản phẩm chỉ chứa mã nguồn,
test và tài liệu, không mang theo kho ảnh và artifact lịch sử. Báo cáo và receipt
xác minh ZIP được cung cấp riêng trong thư mục bàn giao cuối.

## Các lỗi đã sửa

| Nhóm | Lỗi và thay đổi | Bằng chứng chính |
|---|---|---|
| Tài khoản | Setup MFA không còn tắt factor đang bật. Bật MFA kiểm đúng secret đã xác thực. Login tôn trọng tenant được chọn. Refresh trả đầy đủ trạng thái tài khoản. | `auth-account-state.mjs` |
| Phiên | Xoay refresh và đăng xuất toàn bộ dùng transaction và cùng thứ tự khoá, tránh tạo phiên thay thế sau khi đã thu hồi. | `refresh-logout-race.mjs`, `refresh-reuse.mjs` |
| Kho và mua hàng | Kiểm project của warehouse và BOQ liên kết. Khoá chứng từ trong giao dịch. Chặn hai PO cùng lấy một MR, sửa chứng từ sau phát hành, và đua xuất kho với huỷ GRN. | `workflow-integrity.mjs`, `procurement.mjs` |
| Hồ sơ và chất lượng | Sửa lỗi duplicate review làm hỏng response. Kiểm liên kết work item và số cấp duyệt. Đóng NCR và sửa action dùng cùng khoá. Không ghi audit cho thao tác CAS thất bại. | `workflow-integrity.mjs`, `submittals.mjs`, `quality.mjs` |
| Giao diện nhập liệu | Lưu thất bại giữ nội dung form. Nhập 1% gửi 0.01. Đổi zone bỏ lựa chọn cũ. Ghi chú offline được giữ trong audit. | `frontend-form-recovery.mjs`, `field-progress-ui.mjs`, `sync-notes.mjs` |
| Dữ liệu offline | Mỗi bản ghi có storage key riêng theo tenant và user. Flush không ghi đè bản mới, không gửi dưới tài khoản khác. Queue cũ chưa rõ chủ được giữ lại. Lỗi quota được báo cho người dùng. | `frontend-transport.mjs` |
| Transport | Không khôi phục token sau logout hoặc phát lại request của tài khoản cũ bằng phiên mới. | `frontend-transport.mjs` |
| Dashboard và S-curve | Giữ ngày theo lịch địa phương. Giá trị nhận hàng tính theo từng GRN đã ghi sổ. Không nhân đôi BOQ có nhiều activity. Khối lượng VERIFIED một phần vào đường thực tế, có trần hợp đồng. Trọng số VALUE hoặc DURATION thống nhất với progress summary. | `control-curves-regressions.mjs`, `control-v2.mjs` |
| Nén lịch | Trừ ngày nghỉ khỏi ngân sách thời lượng, tính ngày nghỉ trùng một lần, giữ đủ lịch nghỉ thay vì cắt ở mười khoảng. | `schedule-calendar-budget.mjs`, `concurrency.mjs`, `cpm.mjs` |
| Health | Lưu ngưỡng `ncr_open` lấy direction từ `THRESHOLDS`, không còn 500 vì thiếu direction. | 35 ca `role-state-continuation.mjs`, kiểm dữ liệu đã lưu |
| Phân trang | Tôn trọng offset ở daily reports, work items, contracts, invoices, payments và notifications. Xoá ba GET handler trùng che mất route chính. | `pagination-offsets.mjs` |
| Ảnh nhật ký | SQL rollback không xoá content-addressed file đang được báo cáo khác tham chiếu. GC xử lý file không còn tham chiếu. | `daily-photo-dedupe.mjs` |
| Xử lý lỗi async | Bảo vệ cả router được import trước lúc cài safety net, nested router và router mới. Bỏ danh sách router viết tay dễ thiếu. | `async-router-safety.mjs` |
| Import và đối soát | Dừng header band trước dòng dữ liệu, tránh tên supplier làm mất hai dòng đầu. CLI nhận `--source-root`. Fixture synthetic chạy parse, commit và compare thật; đổi DB có chủ ý bị báo lệch. | `reconcile-values.mjs`, `step1-05-sp-ap.mjs`, `step1-06-bte-dashboard.mjs` |
| Harness | Server phục vụ đúng frontend vừa build trong thư mục tạm. Chọn cổng ngoài vùng ephemeral của máy. Loại `git stash/pop` khỏi phép thử trên workspace đang sửa. | `frontend-build-isolation.mjs`, các biên nhận harness |
| Bài kiểm cũ | Tự dựng tenant, account, membership, project, zone, ngày và workbook. Thay regex nhãn cũ bằng hợp đồng hiện hành và oracle dữ liệu. Không khôi phục demo hoặc dữ liệu khách hàng. | Các report `remediation-*`, `remaining-*` |

## Cách đọc kết quả

- `PASS` là bài đã thực thi thành công. Một bài chạy lại chỉ có một kết quả hiện hành.
- `FAIL` vẫn giữ nguyên trong biên nhận gốc. Report mới hơn thay kết quả trong bản tổng hợp.
- `SKIP` và `not_covered` không được tính là PASS.
- Dòng `UNVERIFIED` về pixel hoặc runtime trong một test kiểm source không phải bằng chứng trình duyệt. Các bài Playwright có biên nhận riêng.
- `ci-final.log` trong đợt lint ghi bộ CI 11 suite; `final-ci-after.log` là lượt lịch sử. `final-lint.log` ghi lỗi và cảnh báo lint, không gộp cảnh báo thành lỗi.

## Những phần không được coi là đã nghiệm thu

Các lời gọi provider AI thật cần cấu hình và lượt chạy thật. Mock không thay bằng
chứng nhận provider. Các bài cần workbook khách hàng hoặc snapshot private không
được khôi phục dữ liệu vào repo để làm xanh.

Lượt đầu tra HEAD không còn hai file CSS gốc nên chưa xác minh được. Bổ sung
05/12 đã lấy đúng Git blob từ parent của commit xóa và chạy lại so sánh trong
bản sao tạm, đủ 40 thuộc tính trên 10 workspace có đăng nhập. Không suy từ đó
ra toàn bộ pixel lịch sử. Cửa nghiệm thu lịch sử còn yêu cầu các biên
nhận ảnh, full-suite không có bài bỏ qua và manifest khớp gói. Chỉ đánh dấu ACCEPTED
khi các điều kiện thực sự được đáp ứng. Các lý do NOT_ACCEPTED phải nằm trong báo cáo.

Đợt này kiểm trên cluster, database, uploads và frontend build riêng. Chưa có
nghiệm thu triển khai production, TLS, backup restore trên production hoặc bảng
chữ ký quyết định nghiệp vụ còn trống trong `DATA_DECISIONS_REQUIRED.md` (17 mục đã
chốt solo; xem `ACCEPTANCE_STATUS_VI.md`).

## Trạng thái mã nguồn

Giữ nguyên các thay đổi chưa commit có trước đợt rà soát. Không commit, push hay
triển khai thay người dùng. Không khôi phục seed demo, không đưa `.env`, uploads,
database hoặc hồ sơ khách hàng vào gói bàn giao. Gói chỉ được gọi là đã xác minh
khi receipt có SHA-256 của chính ZIP đã giải nén và chạy kiểm tra.

## Chốt bổ sung ngày 05/12/2026

Lượt rộng có 318 file gồm hai helper. Receipt raw ghi 287 PASS, 24 FAIL, 5 SKIP. Không đổi nhãn các dòng raw sau khi sửa. `CHECK_RESULTS.json` đi kèm gói cuối ghép từng bài chạy lại với receipt riêng, không gọi đó là một lượt full-suite xanh mới.

Đã sửa thêm:

- Cô lập mỗi bài remediation vào scratch có nonce riêng; bài cấu hình chuỗi duyệt cũng có database riêng để không đổi cấu hình của bài sau. Các bài cần đếm đúng fixture không còn dùng chung project marker đã bị bài trước ghi thêm dữ liệu.
- Bài điều hướng dùng workspace ID, kiểm đường vào khối lượng thi công và tab lịch cũ, có fixture badge riêng và chờ tab mount. Bài tiền tệ có database riêng, kiểm cả 16 trường tiền, số thập phân và tổng JavaScript so với SQL; cleanup do scratch sở hữu.
- Review trùng cấp khi hồ sơ còn trong luồng trả 409 `DUPLICATE_REVIEW_LEVEL` trước khi engine xét cấp kế tiếp, dưới cùng khóa giao dịch. Hồ sơ đã đóng vẫn bị chặn 422 theo hợp đồng cũ.
- Phân loại sự cố rỗng hiển thị nhãn thiếu dữ liệu thay vì khóa dịch `g.`. Lỗi tải tiến độ không còn biến thành KPI và tổng số dòng bằng 0; hiển thị chưa xác định cùng nút thử lại.
- Mô tả màn cấu hình AI VI/EN ghi đúng hai model Nemotron đã chốt, không còn mô tả fallback sang danh sách model khác.

`project-scope-reset-ui.mjs` chạy trên Chromium để kiểm đổi dự án qua bộ chọn dùng chung, xóa câu trả lời AI và form tạm dừng cũ, mở đúng trang theo deep-link tiến độ, trạng thái tải lỗi và nhãn category rỗng. Các bài nguồn T28/T50/T52 được cập nhật theo cấu trúc hiện hành; bằng chứng runtime nằm trong bài Chromium này.

Đã mở trực tiếp đủ 64 ảnh của lượt audit, ghi note và SHA từng ảnh trong `visual-review.json`. Các ảnh này thuộc lượt rộng trước hai sửa UI muộn. Ảnh kiểm riêng sau sửa nằm ở `progress-error-current.png`, `issues-category-current.png` và `ai-config-current.png`. Review chỉ xác nhận bố cục và trạng thái nhìn thấy; không thay thế UAT nghiệp vụ hoặc so sánh toàn bộ pixel lịch sử. Một số thuật ngữ kỹ thuật và nhãn native của trình duyệt vẫn hiện nguyên bản.

Gói cuối được phát hành riêng dưới `delivery/PMO_FINAL_2026-12-05`. Chỉ dùng SHA và receipt của chính gói này. Không coi gói cũ đã kiểm là bằng chứng cho source mới. Không đánh dấu production PASS: lần đo gần nhất `/api/ready` vẫn 503 vì chín migration chưa được phép áp dụng.

### Bằng chứng CSS bổ sung

Đã khôi phục snapshot test từ parent của commit xóa `f83fbdb19c610a0498e5287f8f3e87587ad9c348`, lưu trong `tests/fixtures/dead-css-baseline.json`. Snapshot ghi Git blob và SHA-256; bài T54 kiểm lại cả hai trước khi dựng bản sao tạm. Hai file không được đưa lại vào cây frontend đang dùng.

Lượt T1028 đã kiểm 10 workspace có đăng nhập, API preview trỏ đúng scratch và bốn thuộc tính computed style mỗi workspace. Kết quả trước/sau bằng nhau, receipt `artifacts/remediation/dead-css-proof.json`. Đây là PASS của phạm vi 40 thuộc tính được đo; toàn bộ pixel lịch sử không được tuyên bố PASS.

Bài tìm kiếm bản vẽ loại request `limit=1` của tác vụ poll badge ra khỏi bộ đếm request do ô tìm kiếm sở hữu; vẫn giữ ngưỡng một list và một summary. Bài điều hướng đợi đủ badge theo dữ liệu đã dựng, không hạ ngưỡng số badge. Cả hai có receipt chạy lại riêng sau phép thử âm tính ban đầu.

Điều kiện còn thiếu để nghiệm thu toàn bộ vẫn được giữ: bộ workbook khách hàng và golden snapshot riêng không có trong repo; gate lịch sử yêu cầu không còn bài chưa xác minh. Các gate đó giữ NOT_ACCEPTED, không ép PASS bằng cách sửa ngưỡng hoặc nhập lại dữ liệu đã loại khỏi sản phẩm.

Nguồn điều kiện sử dụng endpoint miễn phí: [Nemotron 3.5 Lightning](https://openrouter.ai/nvidia/nemotron-3.5-lightning:free) và [Nemotron 3.5 Embed 1B](https://openrouter.ai/nvidia/nemotron-3.5-embed-1b:free). Chủ dự án cần quyết định phạm vi dữ liệu trước khi triển khai inference trên dữ liệu thật. Các phép thử ở đây chỉ dùng dữ liệu tổng hợp.


## Đóng 2 FAIL và 2 SKIP — bản R2, 05/12/2026

Gói R1 và log lỗi ban đầu được giữ nguyên. Bản R2 thay thế kết quả hiện hành từng bài bằng receipt mới; đây không phải một lượt chạy lại toàn bộ suite.

- Hai FAIL là `remediation-T67.mjs` và `remediation-final-gate.mjs`. Gate từng xét cả kết quả cũ của chính gate, gây phụ thuộc vòng. Đã tách bằng chứng sản phẩm khỏi hai gate tổng hợp. Thiếu bằng chứng trả `BLOCKED` với exit khác 0; lỗi sản phẩm, guard hoặc hash vẫn là FAIL. Test `release-evidence-policy.mjs` có các trường hợp âm tính để chặn việc đổi SKIP hoặc lỗi thật thành PASS.
- `demo-walkthrough.mjs` từng bị runner loại theo tên, nên nhận định workbook không có trên máy chưa được kiểm. Hai workbook cục bộ thực tế tồn tại trong thư mục bị Git bỏ qua. Bài mới chạy UI login → ZIP → classify → configure/preview → commit cho cả shop và lịch thi công, kiểm số dòng PostgreSQL dương theo đúng upload/project và bảy trang cùng dự án. Kết quả 5 dòng shop và 20 dòng lịch; không có lỗi JS hoặc HTTP 5xx. Chỉ chứng minh luồng với hai file nhận diện bằng SHA, không chứng nhận nguồn gốc hay tính đúng nghiệp vụ của toàn bộ workbook. Không đưa file hoặc ảnh chứa dữ liệu riêng vào gói.
- Thêm `synthetic-walkthrough.mjs`: cùng luồng UI với workbook tổng hợp, kiểm chính xác số dòng, giá trị và ngày lưu trong PostgreSQL. `private-evidence-prerequisites.mjs` kiểm file thiếu vẫn SKIP và lỗi truy vấn DB phải FAIL.
- `p5-golden.mjs`: tìm được backup cục bộ. Bản mới nhất không có dữ liệu AR, nên vẫn SKIP, không coi exit 0 là PASS. Kiểm metadata/count của 17 backup cho thấy bản bình thường gần nhất có đủ điều kiện là `pmo-20261008-174446.dump`, SHA-256 `16aa630a5ad1b2c009b504fbfef0dea1158b4149bf1c46efd4ebd61decface23`. Đã restore vào database riêng trên cluster scratch, áp migration hiện hành ở đó và chạy golden đủ 14/14 PASS. 77 AP, 248 PR, 6 AR, 72 dòng AR, tổng dossier tháng 10 là 5.072.449.241; các số không đổi trước/sau migrate scratch. Backup gốc không đổi. Không sửa dữ liệu để khớp oracle.
- Oracle mã dự án bị đổi thành mã fixture `TEST-PROJECT` trong commit `a93b464`. Đã khôi phục đúng chuỗi lịch sử từ parent của commit đó; giữ nguyên mọi ngưỡng số. Xác minh này chỉ áp dụng cho snapshot có SHA trên, không xác nhận nguồn gốc độc lập của backup hoặc số liệu hiện tại trên database vận hành.

Biên nhận mới nằm trong `artifacts/gate-closure-2026-12-05`. Gói R2 ghi rõ kết quả hai gate và SHA của ZIP sau khi kiểm chính bản giải nén. Giữ nguyên giới hạn nghiệm thu production, pixel lịch sử, bảng chữ ký quyết định nghiệp vụ còn trống (17 mục đã chốt solo) và chính sách gửi dữ liệu thật tới provider. Database vận hành chưa được migrate.

T67 còn mất `E2E_REPORT` khi runner dựng harness lồng nhau. Runner hiện truyền đường dẫn báo cáo qua `--report` sau dấu phân cách lệnh của harness. Môi trường vẫn được lọc; gate kiểm đúng báo cáo đã chọn. Lượt BLOCKED do đọc báo cáo rỗng được giữ trong bằng chứng trước sửa.

Gate cũng đối chiếu danh sách test thực tế với báo cáo: dòng bài kiểm bị thiếu là BLOCKED, dòng trùng là FAIL. Chính sách có phép thử âm tính cho cả hai trường hợp.
