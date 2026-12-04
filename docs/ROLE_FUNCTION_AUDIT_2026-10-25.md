# Kiểm tra chức năng theo vai trò — 25/10/2026

## Kết quả và phạm vi

Đã sửa các lỗi tìm được và kiểm tra lại trên PostgreSQL/server riêng. Kết quả cuối của từng trường hợp: **46/46 suite nghiệp vụ, 49/49 kịch bản trình duyệt trên 8 vai trò**. Đây là kết quả tích lũy qua các lượt sửa và chạy lại, không phải một lượt chạy toàn bộ repo. Chỉ mục máy đọc được: [summary.json](../artifacts/role-workflows/summary.json), có đường dẫn nguồn cho từng kết quả.

AI thực tế đã kiểm tra ba câu hỏi số liệu, một lượt giải thích kế hoạch, tạo embedding và sinh bản nháp nhắc SLA. Toàn bộ đầu vào gửi provider là dữ liệu tổng hợp; dùng model miễn phí đã xác minh. Không coi câu trả lời dự phòng theo quy tắc là bằng chứng model thành công.

Dịch vụ đang phục vụ tại cổng 3000 được kiểm tra lại bằng GET và phiên SQL READ ONLY. Các thao tác ghi trong trình duyệt kiểm tra vận hành bị chặn. `/api/ready` trả 200 sau khi nạp bản sửa backend. Không chạy suite ghi trên DB vận hành `pmo`.

## Tinh gọn Project Control Center

- Mặc định giữ tình trạng dự án, bốn trụ cột và danh sách ưu tiên cần xử lý.
- Đưa S-curve, tổng hợp tuần, lịch sử quyết định, sổ chỉ số và báo cáo cũ vào một nhóm **Phân tích và lịch sử** đóng sẵn; chỉ dựng khi mở.
- Bỏ Control Center thứ hai bị dựng bên trong báo cáo cũ. Mở báo cáo vẫn chỉ có bốn trụ cột, còn bảng báo cáo và công cụ Excel/upload.
- Sửa nhãn nút upload trong báo cáo cũ từ “Download Excel” thành “Upload Excel” (VI: “Nhập Excel”) cho đúng hành động.
- Sửa thông báo sai “tất cả bản vẽ là nháp”: không có tồn đọng phê duyệt chưa đủ để kết luận là bản nháp. Chỉ hiển thị khi số bản nháp bằng tổng số bản vẽ.
- Avatar tài khoản ẩn khi sidebar thu gọn; kiểm tra trực tiếp trên dịch vụ đang chạy. Đã xem bố cục desktop và mobile.

## Lỗi quyền và điều hướng đã sửa

| Vấn đề | Hành vi sau sửa | Bằng chứng |
| --- | --- | --- |
| CEO nhận ma trận PMO từ `/me/permissions` | Dùng ma trận CEO; giữ đọc/phê duyệt/điều khiển, không cấp đặc quyền nhập liệu admin | HTTP + trình duyệt scratch; GET dịch vụ vận hành |
| Nút tạo issue, vật tư, as-built hoặc chỉ đạo hiện cho vai trò không được ghi | Nút/form theo ma trận quyền, kiểm tra cả API từ chối trực tiếp | `*-write-controls`, `*-related-controls` |
| SITE mở hub dữ liệu bị 403 toàn trang | Hub trả dữ liệu theo từng dataset; tổng của dataset không có quyền vẫn bị che | `data-catalog`, SITE browser + GET vận hành |
| Nút cài đặt dẫn tới trang AI không được phép | Mở workspace cài đặt và chọn trang đầu tiên có quyền; lỗi tải quyền có thao tác thử lại | `*-workspace-navigation`, PM GET vận hành |
| Sidebar gọi API thanh toán hoặc hiện khu điều khiển không đúng quyền | Chỉ gọi/hiện khi được đọc; số liệu chưa có không bị biến thành 0 | Các lượt kiểm tra vai trò |
| Trang định mức chỉ đọc gọi API danh sách thành viên bị cấm | Chỉ tải danh sách khi có quyền cần thiết | Suite/trình duyệt theo vai trò |

Tám vai trò đã kiểm tra: **admin, CEO, PM, PMO, SITE, technical, procurement, accounting**. Mỗi vai trò có kiểm tra điều hướng/cài đặt, nút ghi issue và vật tư, quyền API tương ứng, thao tác liên quan trong chi tiết tiến độ/as-built/chỉ đạo. Các vai trò ngoài admin có kiểm tra endpoint quản trị bị từ chối khi phù hợp.

## Nút và modal admin

Các kịch bản đã thực thi hành động, không chỉ kiểm tra nút có mặt:

| Luồng | Kiểm tra |
| --- | --- |
| Issue | Mở modal có tên truy cập được; tạo và xác nhận bản ghi SQL |
| Vật tư | Tạo vật tư; hủy PO không ghi; xác nhận PO có lưu |
| Nghiệm thu | Kết quả để trống không đổi trạng thái; chọn PASS và thêm bằng chứng mới sang ACCEPTED |
| Phê duyệt | Từ chối submittal có lý do, xác nhận trạng thái REJECTED trong DB |
| Thanh toán | Mở modal tạo, hủy xác nhận không trả tiền; đi qua xác nhận và kiểm tra chỉ ghi một lần |
| Tiến độ | Mở modal lồng nhau; Escape đóng đúng lớp; quyền tạo issue theo vai trò |
| As-built | Mở, lưu và kiểm tra dữ liệu |
| Upload | Mở bằng bàn phím, chọn tệp thật, staging; Escape hoạt động; kiểm tra modal trong báo cáo cũ |
| Backup | Qua xác nhận, tạo archive thật và thấy trong danh sách |
| Mobile | Ba modal chính vừa màn hình, không tràn ngang |

Sửa nền modal chung: tiêu đề liên kết với dialog bằng ID ổn định, điểm focus dự phòng, giữ cơ chế trap/hoàn trả focus và Escape theo lớp. Upload Wizard chuyển sang modal chung, nút đóng có nhãn; vùng chọn file hỗ trợ Enter/Space. Không thêm cơ chế xác nhận mới vào luồng người dùng.

Tìm kiếm shop drawing được debounce 300 ms, vẫn giữ phân trang và tổng KPI theo dự án. Kiểm thử dựng 45 bản vẽ tổng hợp, tìm được đúng 7 bản, kiểm tra số request và xóa tìm kiếm trả lại trang đầu 20 dòng/tổng 45.

## AI thực tế: lỗi, sửa và đo lại

### Câu hỏi số liệu

Lượt đầu câu hỏi “What is delayed?” thất bại vì JSON model bị cắt ở giới hạn output; transport trước đó vẫn ghi thành công. Đã truyền `finishReason` từ các adapter, nhận diện kết thúc do hết token thành `AI_OUTPUT_TRUNCATED`, để cơ chế thử model tiếp theo xử lý. Tăng ngân sách output của metric QA từ 1600 lên 3200 token; giữ kiểm tra số liệu, nguồn trích dẫn, deadline và chính sách miễn phí. Regression cho output bị cắt đã đỏ trước sửa và xanh sau sửa.

| Câu hỏi | Oracle | Kết quả cuối | Model |
| --- | --- | --- | --- |
| What is delayed? | Chậm 2 ngày | PASS, qua giao diện Assistant thật; số và citation hợp lệ | `recursive/flint-v1.0:free` |
| Why is the project late? | Chậm 2 ngày | PASS, số và citation hợp lệ | `liquid/lfm-2.5-2.6b:free` |
| Status of each pillar | Earned progress 43.75% | PASS, số và citation hợp lệ | `liquid/lfm-2.5-2.6b:free` |

Ba kết quả đến từ các lượt riêng. Giữ nguyên [lượt lỗi ban đầu](../artifacts/phase1/role-live.json), [lượt sửa ngân sách output](../artifacts/phase1/role-live-output-budget.json), và [lượt qua trình duyệt](../artifacts/phase1/role-live-browser.json).

### Các thành phần khác

- **Giải thích kế hoạch:** một request thực tế, HTTP 200, `nvidia/nemotron-3.5-lightning:free`, provider báo cost 0. [Receipt](../artifacts/role-workflows/planner-live.json).
- **Embedding:** backfill hai đoạn tổng hợp, vector thật 2048 chiều, `nvidia/nemotron-3-embed-1b:free`, có generation ID và cost 0.
- **SLA:** model thật tạo bản nháp nêu đúng submittal tổng hợp quá hạn hai ngày. Bản nháp giữ `pending`, trạng thái nghiệp vụ giữ `SUBMITTED`, số thông báo gửi = 0. [Receipt embedding và SLA](../artifacts/role-workflows/live-components.json).

Telemetry vẫn giữ model không còn khả dụng và lỗi provider trước khi fallback. Những lần thành công này không chứng minh mọi provider ổn định hoặc mọi dạng câu hỏi đều đúng.

## Độ tin cậy của kiểm thử

Đã sửa các fixture/lệnh kiểm thử cũ khiến kết quả sai phạm vi: tenant PILOT không giả định ID=2; kiểm thử chuyển trạng thái vật tư cung cấp PO để thực sự chạm nhánh xung đột; cảnh báo shop dùng bản vẽ SUBMITTED quá hạn thay vì DRAFT; backup không escape thêm bcrypt khi truyền argv và dùng đúng binary `pg_restore`. Chỉ backup role trong cluster scratch có BYPASSRLS; app role vẫn không superuser và không bypass RLS.

Các suite có AI mock chỉ chứng minh hành vi nghiệp vụ/contract. Chúng được tách khỏi receipt AI thật ở trên. SSO suite dùng IdP kiểm thử, không phải SSO doanh nghiệp đang hoạt động.

Build và lint frontend hoàn tất exit 0; lint backend đã kiểm tra cú pháp 171 tệp. Vẫn có cảnh báo hook/unused và bundle lớn hiện hữu. `git diff --check` đạt. Log giữ tại `artifacts/role-workflows/runs/`; các lỗi ban đầu vẫn được giữ để đối chiếu với lượt sửa.

## Chạy lại và đọc bằng chứng

```bash
# Cluster riêng + fixture + 46 suite được chọn
node scripts/with-test-db.mjs --task T90 --ui -- node scripts/verify-business-workflows.mjs

# Hành vi theo tám vai trò, modal và ghi SQL trong scratch
node scripts/with-test-db.mjs --task T91 --ui -- node tests/e2e/admin-role-workflows.mjs --output=artifacts/role-workflows/new-browser

# Tổng hợp lại đúng các receipt của đợt này
node scripts/summarize-role-verification.mjs

# Chỉ đọc dịch vụ vận hành; chặn mutation trong browser
node scripts/verify-production-role-reads.mjs
```

Receipt chính: [49 kịch bản và 46 suite](../artifacts/role-workflows/summary.json), [GET vận hành](../artifacts/role-workflows/production/receipt.json), [ảnh Control Center](../artifacts/role-workflows/production/control-center-lower.png), [ảnh mobile](../artifacts/role-workflows/production/control-center-mobile-lower.png). Manifest `artifacts/remediation/with-test-db-T*.json` ghi nonce, target và dọn cluster của từng lượt.

## Phần chưa kết luận

Chưa kiểm tra mọi tổ hợp nút × vai trò × trạng thái × dữ liệu trong toàn repo. Các vai trò legacy DATA_ADMIN/EDITOR/VIEWER chưa được chạy UI riêng. Không coi 46 suite được chọn là toàn bộ bộ e2e, không coi model trả lời đúng vài mẫu là nghiệm thu toàn bộ AI. Chưa xác minh SSO doanh nghiệp, mọi dịch vụ ngoài hoặc khả năng chịu tải qua đợt này. Không thực hiện push/deploy bên ngoài máy dev.
