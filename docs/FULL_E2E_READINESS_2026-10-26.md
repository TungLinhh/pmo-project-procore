# Kết quả kiểm thử toàn bộ và đánh giá sẵn sàng — 26/10/2026

> Bản cập nhật sau sửa AI, scroll và guard DB: [READINESS_FIXES_2026-10-26.md](READINESS_FIXES_2026-10-26.md). Báo cáo dưới đây giữ kết quả của lượt trước.

**Kết luận: NOT_READY — chưa đủ bằng chứng để công nhận sản phẩm sẵn sàng.** Đã hoàn thành lượt chạy, sửa lỗi xác định được và kiểm tra lại. Các điểm đỏ còn lại được giữ nguyên trong kết quả; không hạ tiêu chí để làm xanh báo cáo.

## Phạm vi và cách đếm

Kiểm kê hiện tại có **295 file `.mjs`: 291 file chạy được và 4 helper**. Phân nhóm: 218 file qua full runner, 67 bài remediation dùng harness riêng, 5 bài AI thực tế và 1 final gate. Đây là kiểm kê hiện tại, thay cho con số cũ trong AGENTS.md.

Kết quả mới nhất theo từng filename: **285 PASS, 5 FAIL, 1 SKIP, 4 HELPER; không còn PENDING**. Một file có thể chứa nhiều khẳng định. Số file PASS không có nghĩa tất cả chức năng sản phẩm đã được UAT.

Lượt full runner đầu có 191 PASS / 27 FAIL / 3 SKIP / 4 HELPER; nhóm 67 remediation ban đầu có 58 PASS / 9 FAIL. Các lượt sửa và kiểm tra lại được lưu riêng, không ghi đè bằng chứng ban đầu. Bộ tổng hợp giữ lịch sử từng file và lấy receipt mới nhất; bỏ qua nhãn RERUN-SKIPPED khi bài không được chọn chạy lại.

Bài `p5-golden.mjs` in NOT_RUN do thiếu corpus nhưng runner cũ tính PASS. Đã sửa cách nhận diện và bộ tổng hợp: kết quả cuối là **SKIP**, không phải PASS.

## Kết quả chưa đạt và còn thiếu

| File | Trạng thái | Bằng chứng / giới hạn |
|---|---|---|
| ai-srs-evaluation.mjs | FAIL | 8 tình huống AI thực tế: 1 PASS, 7 FAIL theo tiêu chí SRS hiện hành. |
| remediation-ui-audit.mjs | FAIL | 1406/1414 khẳng định đạt; 8 kiểm tra cuộn tới đáy chưa đạt. |
| remediation-T61.mjs | FAIL | Wrapper audit giao diện trước đó timeout; audit trực tiếp mới nhất vẫn đỏ. |
| remediation-T67.mjs | FAIL | Wrapper final gate trả NOT_ACCEPTED. |
| remediation-final-gate.mjs | FAIL | Phản ánh AI/UI chưa đạt, golden chưa xác minh và guard target còn đỏ. |
| p5-golden.mjs | SKIP | Thiếu corpus riêng gồm 6 hợp đồng AR; bài dữ liệu tổng hợp không thay thế được. |

**5 file FAIL không phải 5 lỗi sản phẩm độc lập:** T61, T67 và final gate có phần lặp lại các blocker của bài gốc.

Guard `scripts/check-test-targets.mjs` còn **1070 finding trên 426 file**. Đây là quét văn bản về default DB/port, spawn và đường truyền cấu hình, cần phân loại theo call path thực tế. Không thể gọi toàn bộ là lỗi có thể khai thác, cũng không thể bỏ qua toàn bộ như false positive. Final gate vẫn chặn chấp nhận.

### AI thực tế

Đã chạy cả 5 file AI thực tế bằng provider, dữ liệu tổng hợp và route miễn phí: **4 file PASS, 1 file FAIL**. Các bài đạt gồm `ai-live-openrouter`, `demo-real-ai`, `live-role-decisions`, `live-workflow-components`. Có receipt model/generation và ledger provider; mock không được tính vào nhóm này.

`ai-srs-evaluation` còn 7/8 tình huống chưa đạt: câu trả lời thiếu nội dung điều phối nghiệp vụ mà bộ đánh giá yêu cầu, nhiều câu trở thành bản tóm tắt metric chung. Receipt cho thấy HTTP 200 và citation không đủ chứng minh câu trả lời hữu ích theo vai trò. Fixture tổng hợp còn mỏng và scorer có kiểm từ khóa nghiệp vụ; cần đánh giá riêng độ đầy đủ fixture, tiêu chí chấm và chất lượng đầu ra trước khi quy tất cả cho model. Không chèn từ khóa hoặc hạ ngưỡng để đóng lỗi. Không có thay đổi nghiệp vụ ngoài ý muốn trong lượt này.

### Giao diện

Audit mới nhất hoàn tất với 64 ảnh và 1414 khẳng định; còn 8 lỗi “scroll tới đáy”:

- `/hq/settings/ai-models`: vi-desktop-admin, vi-mobile-admin, en-desktop-admin, en-mobile-admin.
- `/hq`: vi-mobile-admin, en-desktop-admin, en-mobile-admin.
- `/hq/payment`: vi-mobile-admin.

Đã sửa cách chờ request, font, locale và chọn scroll container trong audit. Chưa có bằng chứng đủ để kết luận cả 8 đều là clipping thật hoặc đều là lỗi timing. Một ảnh hiện tại đã được mở kiểm tra trực tiếp; các review note cũ không được coi là đã duyệt thủ công lại toàn bộ 64 ảnh mới. Cần tái hiện từng trạng thái và duyệt ảnh hiện tại trước khi đóng blocker.

## Phần đã đạt và các sửa đổi

- Các bài hồi quy sau sửa đã đạt lại cho nhập dữ liệu, thanh toán AR tổng hợp, tenant isolation, điều hướng sidebar, luồng demo 8 bước, pipeline, planner và các luồng admin theo vai trò/trạng thái đã được kiểm tra.
- Sửa lỗi sản phẩm ở `DecisionSetPanel`: radio dùng giá trị boolean cho checked, loại bỏ chuyển uncontrolled sang controlled.
- Sửa fixture và oracle bị lệch hợp đồng: trạng thái attention, nhánh all-draft dashboard, phân quyền SITE, dữ liệu PILOT riêng, thời gian fixture OTD, reason bắt buộc và chờ tải quyền CEO. Không thay quyền nghiệp vụ chỉ để bài kiểm thử xanh.
- Sửa hạ tầng kiểm thử: truyền đồng bộ owner/app/backup DB cho child process, endpoint server vừa spawn, cleanup process group, xuất log đầy đủ và phân biệt NOT_RUN với PASS.
- Sửa lifecycle xác minh gói: cleanup và chờ child thoát tường minh. `remediation-T66` đã PASS trong khoảng 50 giây: giải nén mới, npm ci, dựng demo, khởi động, ready, luồng 8 bước và kiểm hash.
- Cập nhật dependency tương thích: npm audit từ 4 lỗ hổng về **0**. Không đổi phạm vi phiên bản khai báo để né audit.
- **Build PASS; lint PASS theo exit code.** Vẫn có warning hook/unused, bundle lớn và dynamic import không tách chunk; đây không phải bằng chứng hiệu năng đạt.
- **4 suite CI cuối cùng đều PASS**: api, payment-sla, shop-approval, schema, sau cập nhật dependency.
- Kiểm tra vận hành trên dịch vụ local đang phục vụ: **7 kiểm tra chỉ đọc PASS**, có chặn browser business writes và SQL READ ONLY. Đây không phải UAT production. `/api/ready` trả 200 sau build/khởi động lại.

## An toàn dữ liệu và giới hạn bằng chứng

Các lượt ghi nghiệp vụ dùng DB scratch; DB vận hành `pmo` không là target ghi nghiệp vụ. Các harness remediation có cluster/cổng riêng và manifest. Tuy nhiên, kiểm tra đã phát hiện child script cũ từng truyền thiếu cấu hình, thử kết nối nhầm cluster; verifier cũ còn tạo 2 DB xác minh riêng trên cluster dev `:5433`. Hai DB do lượt này sở hữu (`pmo_guided_verify_0429fd6e`, `pmo_guided_verify_b1424b0c`) đã được dọn có receipt. `pmo` không là đối tượng cleanup.

Đã sửa chuyển tiếp private host/port và các URL, thêm cleanup đúng process group rồi kiểm tra lại. Không suy rộng `operationalTouched: []` của manifest cha thành chứng nhận mọi child luôn được cô lập trong toàn bộ lịch sử. Không gửi email/Zalo ra ngoài; kiểm tra notification dùng nội bộ scratch. Không reset, stash, commit hoặc push worktree đang có thay đổi.

## Điều kiện trước khi công nhận sẵn sàng

| Hạng mục | Đánh giá hiện tại | Việc còn cần |
|---|---|---|
| Bộ chức năng tự động đã chạy | PASS trong phạm vi receipt | Duy trì hồi quy sau sửa blocker. |
| AI theo SRS và vai trò | FAIL | Làm rõ fixture/scorer, sửa hành vi trả lời thiếu nghiệp vụ, chạy lại 8 tình huống bằng provider thật. |
| UI admin VI/EN desktop/mobile | FAIL | Tái hiện và xử lý 8 trạng thái scroll, duyệt lại ảnh mới. |
| Private golden AR | SKIP | Cung cấp corpus có quyền sử dụng và đối soát theo oracle nghiệp vụ. |
| Guard an toàn target | FAIL | Triage các finding, kiểm call path và đóng các đường có thể ghi nhầm DB. |
| Gói bàn giao sạch | PASS kiểm tra gói | Receipt gói không thay thế final acceptance; source sửa tiếp cần đóng gói lại khi phát hành. |
| SSO tổ chức, kênh ngoài, tải thực, UAT người dùng | NOT_VERIFIED trong chiến dịch này | Cấu hình môi trường đại diện và ký nghiệm thu; không suy từ mock hoặc local smoke. |
| Bảng chữ ký quyết định dữ liệu còn trống (17 mục đã chốt solo) | NOT_VERIFIED | Giữ quy trình chủ dữ liệu phê duyệt trong DATA_DECISIONS_REQUIRED.md; trạng thái ba tầng ở ACCEPTANCE_STATUS_VI.md. |

## Bằng chứng và tái lập

Tất cả đường dẫn dưới đây tính từ root repo:

- `artifacts/full-e2e-2026-10-26/inventory.json`, `summary.json`: kiểm kê, kết quả mới nhất và lịch sử từng file.
- `artifacts/full-e2e-2026-10-26/full-initial.json`, `isolated/report.json`: lượt đầu; các receipt `*-recheck`, `last-functional.json`, `ci-final.json`, `final-isolated/report.json` lưu lượt xác minh sau sửa.
- `artifacts/full-e2e-2026-10-26/real-ai/ai-srs-evaluation.mjs.receipt.json`, `real-ai/*.provider-ledger.json`, `final-isolated/ai-live-openrouter.mjs.answer.json`: output và provenance AI.
- `artifacts/full-e2e-2026-10-26/ui-accepted.json`, `artifacts/ui-audit/ledger.json`: audit và ảnh hiện tại; tên file ui-accepted không có nghĩa kết quả PASS.
- `artifacts/full-e2e-2026-10-26/gate-report.json`, `remediation-final-gate.mjs.final.log`, `remediation-T67.mjs.final.log`: gate cuối NOT_ACCEPTED.
- `artifacts/full-e2e-2026-10-26/test-target-scan-final.json`, `legacy-verify-cleanup.json`: giới hạn an toàn và cleanup.
- `artifacts/full-e2e-2026-10-26/package-confirm/report.json`, `delivery/PMO_HANDOVER_2026-10-09/PACKAGE_VERIFICATION.json`: xác minh gói.
- `artifacts/full-e2e-2026-10-26/npm-audit-after.json`, `build-final.log`, `lint-final.log`, `production-read-only/receipt.json`: dependency/build/lint/vận hành.

Lệnh tái lập (chạy từ repo, giữ cấu hình scratch của harness; receipt AI yêu cầu credential provider được nạp an toàn):

```bash
node scripts/with-test-db.mjs --task T901 --ui -- node scripts/verify-business-workflows.mjs --all --report=artifacts/full-reproduction.json
node scripts/run-isolated-e2e.mjs --filter=remediation-T --output=artifacts/isolated-reproduction
node scripts/run-isolated-e2e.mjs --files=ai-live-openrouter.mjs,demo-real-ai.mjs,ai-srs-evaluation.mjs,live-role-decisions.mjs,live-workflow-components.mjs --output=artifacts/live-reproduction
node scripts/summarize-full-e2e.mjs --strict
```

Bộ tổng hợp hiện tại đọc các receipt được khai báo của chiến dịch 26/10; receipt tái lập ở thư mục mới phải được đưa vào nguồn tổng hợp trước khi dùng làm kết luận mới. Không chạy lại trực tiếp trên DB vận hành chỉ vì một bài có default URL.
