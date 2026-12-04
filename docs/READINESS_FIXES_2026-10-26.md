# Sửa lỗi AI, cuộn giao diện và an toàn target DB

Báo cáo này bổ sung cho `FULL_E2E_READINESS_2026-10-26.md`. Bằng chứng mới nằm trong `artifacts/readiness-fixes-2026-10-26/`; các lượt đỏ ban đầu được giữ nguyên.

## Kết quả chốt

**Ba nhóm lỗi được yêu cầu đã đạt kiểm tra lại. Release gate vẫn NOT_ACCEPTED vì thiếu corpus golden AR.** Hai file gate FAIL phản ánh cùng điều kiện thiếu bằng chứng, không phải hai lỗi sản phẩm mới.

Ma trận hợp nhất mới có **296 file: 292 runnable và 4 helper; 289 PASS, 2 FAIL gate, 1 SKIP**. Có thêm bài `db-io-boundary.mjs`, nên kiểm kê tăng một file so với báo cáo trước.

Trong lượt này đã kiểm tra lại **233 file runnable khác nhau**: 230 PASS, 2 gate FAIL và 1 SKIP. 59 bài remediation còn lại dùng receipt PASS của chiến dịch trước; không trình bày chúng như vừa chạy lại. Ma trận `summary.json` giữ nguồn và lịch sử từng file.

Full runner hiện chạy lại 218 file nghiệp vụ/giao diện: lượt đầu 214 PASS, 3 FAIL, 1 SKIP. Cả ba file đỏ (`demo-cli`, `demo-seed`, `p4-docker-verify`) đã được sửa và đạt ở lượt focused riêng. Các receipt đầu và sau sửa đều được giữ. 7 remediation trọng yếu, 5 file real-provider AI và bài boundary mới được kiểm riêng trên cluster do harness sở hữu.

Build/lint đạt; dịch vụ vận hành vẫn ready=200, watchdog systemd Result=success. Watchdog cũng đạt kiểm tra riêng với endpoint scratch; không dùng việc đóng service vận hành làm phép thử. Các thay đổi backend mới chưa được triển khai lên DB vận hành.

## Thay đổi và nguyên nhân

### AI theo vai trò

`/api/ai/ask` trước đây đưa mọi câu hỏi vào bộ metric, đồng thời bỏ narrative cho intent mặc định. Vì vậy câu hỏi về MSB, shopdrawing, retention hoặc việc cần xử lý thường chỉ nhận số liệu tổng quát. Đã bổ sung workflow evidence từ cùng transaction chỉ đọc, có predicate tenant/project và module được phép đọc, thay vì để model tự suy ra hồ sơ nghiệp vụ.

Các intent hiện chọn bản ghi phù hợp cho PM, PMO, Site, Procurement, Technical, Accounting và yêu cầu Ban điều hành. Bản ghi mang ID nguồn; bước tiếp theo được ghi rõ theo chính sách ứng dụng và trạng thái thực tế. Dữ liệu không chứng minh đã giao, đã chi hoặc đã mở gate thì câu trả lời không xác nhận các trạng thái đó. Câu hỏi về chỉ tiêu không được hỗ trợ được từ chối, không trả metric hiện tại như một dự báo.

Câu trả lời vẫn chịu schema, so khớp giá trị metric và kiểm citation. Workflow phải giữ đủ bằng chứng; model bỏ hồ sơ hoặc sửa thành thông tin không có trong nguồn sẽ bị từ chối. Thứ tự các narrative không làm thay đổi tính đúng của tập bằng chứng. Lý do validation được giữ lại và đưa vào lần sửa JSON, không chỉ báo lỗi chung. Bộ nhớ đệm bao gồm nội dung MSB; scope activity/department được áp dụng cả khi trả lời trực tiếp và khi worker xử lý hàng đợi.

Câu hỏi về một sự cố cụ thể, như van xả bị gì và ai cần kiểm tra, được tìm trong issue đã ghi nhận. Nó không bị từ chối chỉ vì không có tên metric. Câu hỏi đa dự án vẫn được trả lời trong phạm vi dự án người dùng đã chọn và nêu rõ giới hạn, không giả lập xếp hạng portfolio.

Fixture SRS riêng được bổ sung issue an toàn, MSB chờ, vật tư chưa có ngày giao, bản vẽ bị trả và payment request approved có retention. Tất cả là dữ liệu tổng hợp trong scratch. Không thay dữ liệu khách hàng để làm bài xanh.

### Cuộn giao diện

Rerun trước sửa có lỗi ở các trang khác với danh sách 8 trạng thái ban đầu. Có hai nguyên nhân: chiều cao flex container trên mobile không được giới hạn đúng, và phép kiểm bắt đầu trước khi trang/bố cục hoàn tất render.

Đã đặt chiều cao và min-height phù hợp cho shell-main/shell-content. Audit chờ shell, request và font; kiểm cả scrollingElement lẫn vùng nội dung sau khi kích thước ổn định. Tiêu chí tới đáy và không tràn ngang được giữ nguyên. Không tăng dung sai pixel để bỏ qua nội dung bị khuất.

### Guard an toàn DB

Scanner cũ miễn cả file chỉ vì thấy import guard. Đã bổ sung import thực thi boundary cho 211 entrypoint, xác nhận đường dẫn module guard thực và yêu cầu lời gọi guard trong code thực thi. Comment, import không dùng, tên module giả hoặc chuỗi tài liệu chứa lời gọi đều không được miễn.

Target test không được allowlist lại DB `pmo`, cổng PG 5432/5433 hoặc HTTP 3000. Tiện ích vận hành như setup/seed/export cần DATABASE_URL tường minh và các kênh nhất quán; không còn tự chọn DB vận hành ngầm. Watchdog được kiểm theo HTTP target riêng, giữ tương thích lời gọi systemd đang quản lý; test vẫn bị chặn thao tác service vận hành. Xem `TEST_TARGET_SAFETY.md` về cách chạy.

Kiểm cấu hình cha chưa đủ. Đã thêm boundary lúc mở raw pg/network và lúc spawn, truyền sang Node con bằng NODE_OPTIONS. Nó chặn kết nối DB vận hành và lệnh thay đổi service vận hành ngay cả khi target cha hợp lệ. Backend cũng chặn mở pool vận hành khi có TEST_NONCE. Đây là guard của chương trình kiểm thử, không phải sandbox chống mã cố tình vượt quyền.

Đã sửa hai đường thực tế bỏ qua target cha: bài DB_* trước đó spawn backend bằng shell ghim pmo:5433; bài reject flow ghim HTTP :3000. Các script audit cũ không được tải lại kết nối từ env của service. Docker HEALTHCHECK cũng bỏ port ghim cứng và dùng PORT; bài kiểm chạy đúng lệnh với port scratch sống và port chết, giữ cả hai chiều kiểm tra.

## Bằng chứng kiểm tra lại

- SRS AI với tiêu chí tăng thêm về model và bản ghi nghiệp vụ: **8/8 PASS**, 7 câu workflow có answer_source=model, câu thiếu dữ liệu từ chối xác định. Receipt `ai-coverage-recheck/ai-srs-evaluation.mjs.receipt.json`; provider ledger lưu cạnh đó. Một lượt trung gian có câu PM BLOCKED do fallback, được giữ trong `ai-verified/`; không tính fallback thành model PASS.
- Real-provider regression: embedding, typed issue citation, fallback provider, quyết định theo vai trò và thành phần workflow có log/receipt trong `live-regression/` và `live-recheck/`. Lỗi định tuyến câu hỏi sự cố ở lượt đầu đã được sửa và kiểm lại, không bỏ bài.
- Audit UI sau sửa: **1414/1414 PASS**, 64 screenshot; wrapper T61 cũng PASS. Bằng chứng `ui-after.log` và `isolated/remediation-T61.mjs.log`. Đã mở trực tiếp lại 64/64 ảnh hiện tại ở high detail, lưu ghi chú và SHA trong `visual-review.json`. Gate kiểm hash để note cũ không được dùng cho ảnh mới. Review này tập trung bố cục/điểm cuối cuộn; không thay thế UAT nghiệp vụ. Có các quan sát UX SITE về form cạnh lỗi quyền, empty-state giống thành công khi API bị từ chối, và nhãn kỹ thuật tiếng Anh; cần xử lý trong đợt UX/UAT kế tiếp.
- Scanner target: **0 finding**, xem `guard-after.json`. Negative cases ở `guard-negative.log` và `target-negative.log`, gồm allowlist pmo và port vận hành.
- Probe **211/211 entrypoint** thiếu cấu hình: từ chối trước network/subprocess I/O, xem `entry-guards.json` và `entry-guards-final.log`.
- Runtime boundary: raw pg sai port, raw pg DB pmo trên cluster riêng, HTTP vận hành, psql và systemctl đều bị chặn; SQL/HTTP scratch vẫn dùng được. Xem `io-boundary-final.log`.
- Hồi quy chống bịa/bỏ workflow evidence và scope quyền: **3/3 PASS**, xem `ai-regression-recheck.log`. Fixture SITE được cấp membership hợp lệ trước khi kiểm từ chối nguồn payment.
- Demo CLI/seed, DB_* bootstrap và reject flow đã kiểm lại qua `io-regression.json`, `io-final.json`; không giảm tiêu chí sau khi guard chặn sớm hơn.
- Build và lint exit 0; còn warning hook/bundle như đã ghi trước đó. Xem `build.log`, `lint.log`. Kiểm cú pháp 211 entrypoint có receipt riêng.

Bằng chứng cuối: `full.json`, `docker-recheck.json`, `io-final.json`, `gates.json` và `remediation-final-gate.mjs.final.log`. Gate cuối có blocked=[] và chỉ còn lý do `suite chưa được xác minh: p5-golden.mjs`. 64/64 hash review ảnh hiện tại khớp. Không suy từ một lượt model thành bảo đảm độ sẵn sàng liên tục của provider.

Tái tạo ma trận hợp nhất:

```bash
node scripts/summarize-full-e2e.mjs --strict --output=artifacts/readiness-fixes-2026-10-26 --updates-file=artifacts/readiness-fixes-2026-10-26/updates.json
```

Lệnh chạy từng nhóm nằm trong `TEST_TARGET_SAFETY.md`; `updates.json` liệt kê toàn bộ receipt được đưa vào kết quả, bao gồm các lượt FAIL trung gian. `visual-review.json` ghi rõ quan sát UX còn lại, không gọi những trạng thái đó là đã hoàn tất UAT.

## Corpus còn thiếu

`p5-golden.mjs` vẫn **SKIP/BLOCKED do corpus riêng**: bộ đối soát golden AR cần snapshot đủ 6 hợp đồng và dữ liệu liên quan, hiện không có trong demo đã commit. Không tạo corpus giả để thay thế oracle khách hàng, không đổi ngưỡng hoặc đánh dấu NOT_RUN là PASS. Các bài payment AR tổng hợp đạt chỉ xác minh tính toán/luồng trong fixture tổng hợp.

Đây là điều kiện nghiệm thu còn thiếu. SSO tổ chức, kênh gửi ngoài, tải thực và UAT người dùng cũng không được chứng nhận bởi chiến dịch scratch này. Gói ZIP đã xác minh trước đó không tự đại diện cho toàn bộ source sửa tiếp; phải đóng gói lại đúng revision khi phát hành.

Không commit/push, không reset hoặc ghi đè thay đổi có sẵn trong worktree. Không triển khai backend sửa mới lên DB vận hành trong chiến dịch này.
