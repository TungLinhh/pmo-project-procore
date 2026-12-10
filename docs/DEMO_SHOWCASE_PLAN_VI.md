# Kế hoạch demo Showcase — "Foundry-grade" cho PMO

Ngày lập: 10/12/2026. Nguồn nghiên cứu: Palantir Foundry/Gotham (docs chính thức
palantir.com + G-Cloud service definitions 2024/2026), Procore 360/Analytics,
Autodesk Insight Builder + Construction IQ, OpenSpace, ALICE, Oracle CEI —
chi tiết URL trong báo cáo nghiên cứu của từng subagent (lưu tại phiên làm việc
này). Tài liệu này chỉ chứa **kế hoạch**, chưa khẳng định tính năng nào đã có.

## 1. Định vị demo

Thứ khán giả (CEO/HĐQT, đối tác) phải cảm nhận trong 15 phút:

> "Nạp bất cứ dữ liệu dự án nào vào, hệ thống xử lý thành một lớp đối tượng
> truy vết được tới tận dòng nguồn, rồi mọi bề mặt — danh mục, mặt bằng,
> lịch, đồ thị nguyên nhân, AI — đều đọc từ cùng lớp đó với cùng một bộ lọc.
> AI đề xuất phương án, con người duyệt, tiền và tiến độ đi đúng chứng từ gốc."

Ba nguyên tắc trình diễn (học thẳng từ Foundry/Gotham, đã đối chiếu code hiện có):

1. **Một lớp đối tượng, nhiều bề mặt.** Mọi màn hình là cách trình bày khác nhau
   của cùng một tập thực thể đã lọc. Đổi bộ lọc ở một bề mặt thì các bề mặt còn
   lại cập nhật theo (filter state dùng chung gắn URL) — cảm giác Workshop.
2. **Mọi con số truy được về nguồn.** KPI → bảng bản ghi → file Excel gốc và
   dòng đã nạp. Độ tươi dữ liệu và phần thiếu dữ liệu hiện công khai.
3. **AI không bao giờ tự ghi.** AI chỉ xếp hạng/đề xuất trên phương án do engine
   xác định sinh ra; thẻ đề xuất có bằng chứng bấm được; người có quyền duyệt
   mới áp dụng, có audit — đúng staged-writes của AIP.

### Ranh giới trung thực (ghi ngay trong giao diện demo)

- Dữ liệu demo là **tổng hợp sinh bằng code** (script chạy tay, không seed lúc
  cài mới; DB sạch vẫn là hành vi mặc định của sản phẩm). Không dùng hồ sơ
  khách thật đã xóa khỏi repo.
- Lớp dự báo/what-if ghi nhãn **"mô phỏng"**; neo tiến độ theo **mặt bằng 2D**
  (SVG zones), không giả vờ BIM 3D nhận diện AI hay GIS thật.
- Không xây ontology engine, pipeline builder kéo-thả, streaming/CDC — ba thứ
  đó tốn chi phí kiến trúc mà không xuất hiện trên màn hình trình diễn.

## 2. Kiến trúc đích: pattern → hiện có → bổ sung

| Pattern (nguồn) | Đang có sẵn | Bổ sung cho demo |
|---|---|---|
| Dataset + transaction ledger (Foundry Dataset Preview) | Upload wizard configure→preview→commit, `file_uploads.report_json`, advisory-lock chống commit trùng, content-addressed storage `sha256.ext` | **Sổ ingest hiển thị**: job list theo file (status, ok/error rows, thời lượng, người nạp) tái dùng service sẵn có |
| Object Explorer: facet bấm-để-lọc (Foundry) | DataCatalog 13 dataset hard-code, tìm/lọc/sort/phân trang server, URL-state | **Entity registry mỏng** trên các bảng/view hiện có + facet charts (listogram/histogram/stat) bấm là lọc, pills And/Or; thêm entity = thêm dòng registry |
| Object View một bản ghi (Foundry/Gotham Browser) | Màn chi tiết rải rác từng module; `audit_log` before/after; metrics evidence `source_records` | **Drawer dùng chung**: prominent properties + tabs links (counts) + lịch sử sửa từ audit + nút hành động chuyển trạng thái qua `transitions.js` sẵn có |
| Workshop: biến dùng chung, cross-filter (Foundry) | Deep-link `?project=` khắp app; từng màn tự lọc riêng | **FilterContext duy nhất** cho màn Command Center: `selectedId` + cửa sổ thời gian điều khiển mặt bằng, Gantt, danh sách cảnh báo, thẻ đối tượng |
| COP một màn hình (Gotham Gaia + Workshop COP) | GuidedDashboard portfolio strip; ExecutiveDashboard 4 trụ; Ops đo hiệu năng | Màn **Command Center** mới với thanh Data Freshness, hàng scorecard, ma trận sức khỏe danh mục (ô bấm xuống đúng chiều), S-curve PV/EV/forecast |
| Map/choropleth theo vùng (Gaia/Map) | Zones mới là mã; tiến độ theo zone tính sẵn dạng bảng ở ProjectOverview | **Zone geometry tối giản** (polygon SVG theo lưới cục bộ) tô màu theo % hoàn thành/quá hạn; lớp bật/tắt: Tiến độ · Chất lượng · Mua hàng · An toàn · Hồ sơ chờ; vùng thiếu dữ liệu đánh dấu riêng, không tô 0 |
| Timeline + playback, fade ngoài cửa sổ (Vertex/Kairos) | CPM + baseline sẵn; chưa có Gantt (tiến độ hiện là bảng) | **Gantt SVG tự vẽ**: baseline vs forecast, đường "hôm nay" theo ngày nghiệp vụ VN, toggle đường găng, con trỏ thời gian kéo được, nút Play tuần-tuần, ngoài cửa sổ thì mờ |
| Graph "vì sao chậm" (Vertex Search Around) | API nodes+edges của `schedule_links` sẵn; CPM tính đường găng/float ở backend | **Layered DAG SVG** theo bậc topo (không layout lực), nút "Mở rộng nút chặn" duyệt ngược ≤3 bậc, cạnh găng tô đậm; mỗi node bấm mở Object drawer |
| Lineage file→dòng→metric→quyết định (Foundry Data Lineage) | Mảnh rải rác thật: `upload_id` trên dòng domain, `/api/uploads/:id/rows`, metrics `source_records`, `audit_log`, `project_history_events` | **Một endpoint + một view lineage** ghép các mảnh đó cho một bản ghi bất kỳ; node stale tô amber theo `built_at` so với upstream |
| Inbox nghĩa vụ (Gotham Inbox) | Cổng Cần xử lý 5 nhóm đã có + digest cron + leo thang ball-in-court | Biến thành **Inbox điều hành** trong Command Center: resolve/archive, gán người + hạn ngay trên dòng, watch một object cụ thể |
| Scenario what-if cách ly (Vertex/Ontology Scenarios) | Pillar-sim CTL-01→06 + schedule-compress preview→apply→rollback + fingerprint chống lệch nền | Đặt nút "What-if tăng tốc" ngay trong thẻ object chậm; so sánh baseline vs scenario cạnh nhau; trình duyệt qua approvals sẵn có |
| AI staged + citations (AIP) | `/ask` metric/documents chống bịa số + citation bấm được; ai_decisions audit; pillar-sim deterministic khi tắt AI | Thẻ phương án tăng tốc: engine sinh 3 phương án → AI chỉ xếp hạng/diễn đạt → chip bằng chứng bấm được (zoom zone, cuộn Gantt, mở chuỗi nhân quả) → Confirm mới ghi |
| Visual builder thu gọn (Procore 360 Visuals) | Donut/S-curve SVG tự vẽ; không chart lib | **Bộ nguyên tử chart dùng chung** (cột, chồng, donut, đường, scorecard) + builder tối thiểu cho 3 dataset mẫu: chọn dataset → kiểu chart → trục/màu/top-10; bấm cột ra bảng bản ghi gốc |
| Báo cáo phát hành (Procore Distribute) | Export HTML/xlsx sẵn; correspondence print HTML | Modal lên lịch gửi tuần (PDF snapshot của màn hiện tại) + ghi mốc "ảnh chụp lúc …" — phân biệt màn hình sống với bản đã gửi |
| Phân quyền theo view (Foundry/Gotham) | Ma trận quyền module/action/own/assigned; tenant RLS | Ba persona mẫu CEO/PM/Viewer chuyển tại chỗ: Viewer bị khóa widget chi phí kèm lý do quyền |

## 3. Các lát cắt xây dựng (theo thứ tự đòn bẩy trình diễn)

### Lát 0 — Dữ liệu demo tổng hợp (nền cho mọi màn sau)
- Script chạy tay `scripts/demo-showcase-seed.mjs` (idempotent theo tiền tố
  `DEMO-`, có `--clean` xóa sạch): tạo danh mục giả lập gồm nhiều dự án ở các
  mức sức khỏe khác nhau (một dự án đỏ rõ ràng để walkthrough), zones có
  polygon, BOQ/activities + links tạo đường găng thật, submittals trễ hạn có
  chủ giữ việc, PO quá hạn giao, NCR mở, khối lượng đã duyệt theo tuần (đủ để
  vẽ S-curve PV/EV), thanh toán + retention, daily reports gần đây để thanh
  độ tươi có ý nghĩa. Sinh thêm **01 workbook ZIP mẫu** (nhiều sheet theo các
  doc-type thật) để màn ingest trình diễn bằng file thật.
- Dùng lại `tests/tools/fixture-data.mjs` + `support/synthetic-workbooks.mjs`
  làm nền viết; không chạm `init.js` (DB cài mới vẫn rỗng đúng thiết kế).
- Nghiệm thu: seed xong chạy `npm test` vẫn xanh; `--clean` trả DB về trạng
  thái sạch; kiểm bằng truy vấn đếm theo tiền tố `DEMO-`.

### Lát 1 — Command Center (COP) cho danh mục
- Màn mới `/hq/command` (chỉ admin/CEO theo cổng hiện có): thanh Data
  Freshness (mốc cập nhật từng miền + nút làm mới + tạm dừng), hàng 5
  scorecard (KPI + giá trị so sánh + ngưỡng màu, bấm xuống bảng gốc),
  ma trận dự án × 4 chiều RAG, S-curve danh mục PV/EV + đường forecast từ tốc
  độ 4 tuần gần nhất (nhãn mô phỏng) + overlay phương án khôi phục.
- FilterContext dùng chung trên màn: chọn dự án/zone/object ở bất kỳ widget
  nào cập nhật các widget còn lại; trạng thái nằm trên URL (gửi link là mở
  đúng cảnh).
- Nghiệm thu: bài UI mới kiểm các tương tác trên; số liệu khớp
  `/dashboard/portfolio-kpi` hiện có từng con số.

### Lát 2 — Mặt bằng zone + Gantt + timeline (ba bề mặt một bộ lọc)
- Zone polygon SVG (hệ tọa độ cục bộ mặt bằng) tô màu choropleth theo % hoàn
  thành và số việc quá hạn; lớp bật/tắt 5 lớp; bấm zone mở Object drawer.
  Vùng thiếu nhật ký/ảnh tuần này hiện cờ "thiếu dữ liệu" riêng.
- Gantt SVG: baseline vs forecast, đường găng toggle, % hoàn thành bằng độ bão
  hòa màu, đường "hôm nay" ngày nghiệp vụ VN, thanh thời gian dưới cùng
  (kéo cửa sổ → bề mặt khác mờ đối tượng ngoài cửa sổ; Play chạy tuần-tuần).
- Lookahead 6 tuần: việc lệch master mang ký hiệu cảnh báo + lý do và người
  phụ trách khi bấm.
- Nghiệm thu: bài UI kiểm cross-filter (bấm zone → Gantt lọc; kéo cửa sổ →
  đối tượng ngoài mờ); tính toán đường găng đối chiếu CPM backend.

### Lát 3 — Đồ thị "vì sao chậm" + Inbox điều hành
- Layered DAG từ `schedule-links` API: mở rộng 2–3 bậc ngược từ milestone
  chậm, đọc thành chuỗi nhân quả người-đọc-được; node bấm mở Object drawer.
- Inbox từ `attention.js` hiện có: thêm resolve/archive, gán người xử lý +
  hạn ngay trên dòng (ghi audit), theo dõi một object (watch) sinh dòng mới
  khi trạng thái đổi.
- Nghiệm thu: chuỗi nhân quả của dự án demo đỏ khớp đường găng CPM tính tay;
  gán việc tạo audit và biến mất khỏi hàng đợi khi resolve.

### Lát 4 — Object Explorer-lite + Lineage
- Entity registry trên các bảng/vỉew hiện có; facet charts bấm-để-lọc
  (listogram/histogram/stat cards), filter pills, pivot qua link count.
- Mở rộng ingest CSV vào `generic_sheets` (hiện chỉ Excel): suy kiểu cột cơ
  bản, đăng ký dataset tự sinh xuất hiện trong DataCatalog mà không sửa code
  hai phía — đúng nghĩa "nạp bất cứ bảng nào".
- Lineage view: chọn một bản ghi/metric → đồ thị file nguồn → dòng đã nạp →
  bảng domain → metric → quyết định duyệt; node lỗi thời tô amber.
- Nghiệm thu: nạp một CSV lạ (không nằm trong 18 doc-type) từ UI tới khi hiện
  trong catalog và truy được về file gốc; lineage của một metric khớp
  `source_records` mà metrics engine đã trả.

### Lát 5 — AI staged trên Command Center + phát hành báo cáo
- Thẻ phương án tăng tốc trong Object drawer: engine (`compressSchedule`/
  pillar-sim) sinh tối đa 3 phương án; AI chỉ xếp hạng + diễn đạt kèm chip
  bằng chứng bấm được; nút "Chạy thử kịch bản" mở sandbox so sánh cạnh nhau;
  "Trình phê duyệt" qua approvals sẵn có; không ai tự duyệt bước cuối.
- Visual builder thu gọn cho 3 dataset mẫu + drill từ chart xuống bảng gốc.
- Lên lịch snapshot tuần (PDF) từ màn Command Center hiện tại.
- Persona Viewer khóa widget chi phí kèm lý do quyền.
- Nghiệm thu: hỏi AI một dự án đỏ → thẻ phương án có đủ bằng chứng bấm được
  nhảy đúng zone/dòng Gantt; tắt AI theo tenant → thẻ biến mất, số deterministic
  vẫn hiện; apply chỉ xảy ra sau duyệt và có audit đầy đủ.

## 4. Kịch bản walkthrough 15 phút

1. **(Phút 0–2) Nạp dữ liệu**: thả ZIP workbook mẫu vào wizard — phân loại tự
   động theo thư mục, preview từng sheet, commit hiện ok/error rows; mở
   DataCatalog thấy dataset mới với dòng/cảnh báo chất lượng.
2. **(2–5) Phòng điều hành**: thanh độ tươi chạy, scorecard bấm xuống bản ghi
   gốc, ma trận danh mục chỉ một dự án đỏ — bấm ô đỏ vào đúng chiều chậm.
3. **(5–9) Một dự án đỏ**: mặt bằng zone tô đỏ một góc; bấm zone → Gantt lọc
   theo zone, đường hôm nay cắt qua thanh găng đang trượt; bật Play chạy qua
   các tuần; bấm việc lệch trong lookahead thấy lý do + người giữ việc.
4. **(9–12) Vì sao chậm**: mở đồ thị từ mốc trễ → chuỗi nhân quả
   mốc ← hạng mục ← PO chưa giao ← submittal chờ duyệt quá hạn (có tên người
   giữ); giao việc ngay trên Inbox.
5. **(12–15) Tăng tốc có kỷ luật**: thẻ AI đề xuất 3 phương án kèm bằng chứng
   bấm được; chạy thử kịch bản thấy ngày đích rút bao nhiêu và cột trụ nào
   đạt/trượt; trình duyệt → áp dụng; kết bằng lên lịch gửi snapshot tuần cho
   HĐQT.

Ba thao tác tập diễn trước vì là khoảnh khắc "wow" tin cậy nhất với dữ liệu
giả lập: kéo cửa sổ thời gian (mọi bề mặt mờ theo), drill từ heatmap/cột
xuống đúng bản ghi, và overlay kịch bản trên S-curve.

## 5. Những gì cố ý không xây trong đợt demo này

- Ontology engine/index, action-type editor, generic pipeline/Workshop
  builder kéo-thả, scenario branching tổng quát, streaming/CDC, GIS thật
  (CRS/tile/spatial index), graph engine phía server, annotation thành object
  trên bản đồ thật, cộng tác thời gian thực đồng chỉnh sửa.
- Mọi thứ đó chỉ nên làm khi có khách thật trả tiền cho đúng nhu cầu đó
  (điều kiện vào P1 hiện tại), không làm trước cho đẹp.

## 6. Quyết định cần chốt trước khi dựng

1. **Chart lib hay tự vẽ tiếp?** Đề xuất: giữ SVG tự vẽ (đã có PieChart,
   SCurveChart, sparkline) và chỉ bổ sung nguyên tử cột/chồng/histogram —
   đồng nhất phong cách, không thêm phụ thuộc. Đổi ý chỉ khi Gantt/graph cần
   tương tác vượt khả năng SVG tĩnh.
2. **Mặt bằng demo**: polygon SVG theo lưới cục bộ dựng trong seed script —
   không cần tọa độ thật; nếu sau này có file `.dxf`/ảnh mặt bằng thật thì
   lớp này thay nền mà không đổi cấu trúc dữ liệu zone.
3. **Tên màn hình**: Command Center đặt tại `/hq/command`, mở bằng persona
   CEO/Admin; giữ nguyên các dashboard hiện tại cho luồng vận hành hằng ngày.
