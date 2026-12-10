# Procore — nghiên cứu đối thủ chuẩn mực

**Ngày nghiên cứu:** 2026-12-10 · **Phạm vi:** sản phẩm, đóng gói–giá, dịch vụ, công nghệ/AI, điểm yếu, hàm ý cho nền tảng PMO xây dựng on-prem của chúng tôi.
**Quy ước nguồn:** mọi khẳng định có số hiệu `[S#]`, tra ở mục 8. Số liệu tài chính lấy từ Form 10-K FY2025 (nộp 2026-02-24) — nguồn kiểm toán, đáng tin nhất. Giá là **không công bố chính thức** trừ khi ghi rõ "(công bố)"; các con số còn lại là nguồn thứ ba và được dán nhãn.

---

## 1. Tóm tắt 10 dòng

1. Procore là hệ điều hành thi công nhiều bên: bán **một nền tảng dùng chung cho chủ đầu tư – tổng thầu – thầu phụ**, không bán tool lẻ cho một phòng ban. Doanh thu FY2025 **1.322,5 triệu USD** (+14,8% so với 1.151,7), biên gộp **80%**, 4.421 nhân viên, 15% doanh thu ngoài Mỹ [S1].
2. Mô hình giá là **ACV (annual construction volume)** — phí năm cố định theo *khối lượng công trình chạy trên nền tảng*, **không tính theo seat**, không tính theo dự án, không hoàn tiền khối lượng chưa dùng [S1][S2]. Đây là lựa chọn chiến lược, không phải cách tính giá.
3. Tháng 2/2026 họ bỏ bán lẻ thuần tuý, chuyển sang **4 gói × 3 tier** (Essentials/Plus/Enterprise): Project Execution, Cost Management, Resource Management, Project Lifecycle Management [S1][S8].
4. Giá không công khai. Nguồn thứ ba (11/2026): từ ~4.500 USD/năm, phổ biến ~10.000 USD/năm, **15.000–30.000 USD/năm ở dải ACV 10–50 triệu**, 30.000–80.000 USD ở dải 50–200 triệu; gia hạn tăng 5–14%/năm [S4].
5. Dịch vụ triển khai **công bố giá thật**: CoreStart 5.000 USD, Expand Consult 5.000, Expand Deliver 8.000, ERP Launch 3.500 (bắt buộc), Analytics Launch 3.750, đào tạo onsite 7.000 USD/ngày, Project Execution Essentials 12.000 USD/12 tuần [S6].
6. Triển khai chuẩn **10–22 tuần** tuỳ gói [S6]. Đây là "phí gia nhập" về thời gian, và là điểm yếu chúng tôi có thể đánh.
7. Nền tảng: cloud multi-tenant, **16 trung tâm lưu trữ file**, uptime công bố 99,9%; SOC 1 & SOC 2 Type 2, ISO 27001:2022, FedRAMP Class C [S9][S10].
8. Data residency chỉ có **3 app zone: US, UK, EU (Đức)**; Pay, Lien Rights, Prequalification, các gói Digital Coworker **chỉ bán trong zone US** [S11].
9. Giao diện **13 ngôn ngữ, không có tiếng Việt** [S12]. Đây là khoảng trống thị trường rõ ràng nhất.
10. AI đã thành **SKU riêng** (Digital Coworker Starter/Pro/Enterprise, 5/20/20+ agent, tính bằng credit), agent chạy trong quyền của người dùng, mọi hành động cần người duyệt [S13][S14].

---

## 2. Danh mục sản phẩm / module

Procore tự chia 4 nhóm giải pháp: **Preconstruction, Project Execution, Resource Management, Financial Management** [S1]. Trang năng lực liệt kê 28 mục sản phẩm [S3]. Dưới đây gộp lại theo nghiệp vụ và bổ sung các tool nằm bên trong từng sản phẩm (lấy từ trang tool của Project Management / Financials / Quality-Safety) [S15][S16][S17].

### 2.1 Bảng tổng

| # | Module / tool | Nghiệp vụ cốt lõi | Người dùng chính | Luồng chuẩn | Điểm mạnh tuyệt đối |
|---|---|---|---|---|---|
| 1 | **Bid Management** (Preconstruction) | Mời thầu, phát hành bộ hồ sơ, thu bid, đo độ phủ nhà thầu | Precon manager, estimator, GC | Tạo bid package → mời sub → Q&A/addenda → nhận bid → so sánh → chọn → chuyển thành commitment | Vòng cung ứng thầu phụ nằm sẵn trong cùng account; "coverage" (bao nhiêu sub đã xem/đã bid) là chỉ số họ làm tốt hơn hẳn tool đấu thầu thuần |
| 2 | **Estimating** (Cost Management Enterprise) | Bóc khối lượng + lập dự toán trong cùng hệ | Estimator, QS | Takeoff trên bản vẽ → assemble giá → estimate → đẩy sang Budget | Takeoff gắn trực tiếp bản vẽ/rev và chảy thẳng vào budget, không xuất–nhập Excel |
| 3 | **Prequalification** | Sàng lọc năng lực/tài chính nhà thầu trước khi mời thầu | Procurement, risk | Gửi bảng câu hỏi → thu hồ sơ → chấm điểm → phê duyệt vào danh sách được mời | Biến "danh sách sub quen" thành dữ liệu có kiểm chứng; chỉ bán ở zone US [S11] |
| 4 | **Project Management** (bộ tool lõi) | Điều hành dự án hằng ngày | PM, superintendent, kỹ sư hiện trường, sub | Directory → Documents/Drawings → RFI/Submittal → Daily Log → Meetings/Tasks → Punch list → Closeout | **Một directory dùng chung nhiều công ty** (Procore Connect) là hạt nhân giữ chân: dữ liệu dự án sống tiếp sau khi dự án xong |
| 5 | **Drawings & Specifications** | Kiểm soát rev bản vẽ/spec | Document controller, PM, field | Upload bộ bản vẽ → tự đặt tên/tách sheet → đối chiếu rev → hyperlink spec ↔ sheet → field xem offline | Tự động hoá đặt tên sheet + hyperlink; field luôn mở đúng rev — đây là thứ giấy tờ không làm được |
| 6 | **Submittals** | Vòng duyệt tài liệu vật liệu/cấu kiện | PM, thiết kế, sub | Tạo submittal → gán người duyệt (ball-in-court) → duyệt trả lại/duyệt có điều kiện → rev mới → đóng | Mô hình **"ball in court" + ngày đến hạn + leo thang**; log submittal là bằng chứng pháp lý khi chậm tiến độ |
| 7 | **RFIs** | Câu hỏi kỹ thuật có vòng đời | PM, kỹ sư, thiết kế | Đặt RFI → gắn sheet/detail → trả lời → đóng → tự đính vào bản vẽ liên quan | Liên kết RFI ↔ bản vẽ ↔ chi phí thay đổi; biến câu hỏi rời thành hồ sơ |
| 8 | **Correspondence / Transmittals / Meetings / Emails / Tasks** | Hồ sơ giao dịch chính thức | PM, admin | Soạn thư → gửi có theo dõi → lưu vào hồ sơ dự án; biên bản họp → action items → task | "Mọi giao dịch đều thành bản ghi" — văn hoá hồ sơ, không phải tính năng |
| 9 | **Daily Log** | Nhật ký hiện trường có cấu trúc | Superintendent, field | Ghi nhân lực, thiết bị, thời tiết, vật tư đến, khách, sự cố, ảnh → nộp | Nhiều mục log chuẩn hoá + nhập offline + ảnh GPS; là nguồn cho claim sau này |
| 10 | **Photos & Videos / Maps** | Bằng chứng hình ảnh | Field, QA | Chụp → gắn vị trí/album → chia sẻ | Ảnh có ngữ cảnh (dự án, vị trí, thời điểm) chứ không phải thư viện ảnh |
| 11 | **Schedule** | Đưa tiến độ ra hiện trường | Planner, PM, field | Import P6/MS Project → chia sẻ → look-ahead → gắn task ↔ daily log/RFI | Cầu nối planner ↔ field; không phải công cụ lập lịch CPM mạnh (họ để P6 làm) |
| 12 | **Punch List / Closeout** | Danh sách tồn đọng → bàn giao | PM, QA, chủ đầu tư | Tạo punch item → gán → sửa → verify → đóng → closeout package | Vòng verify có ảnh; đóng dự án có bộ hồ sơ hoàn công |
| 13 | **Quality & Safety** (Inspections, Observations, Incidents, Forms, Action Plans) | QA/QC + AT/VS hiện trường | QA/QC, HSE, superintendent | Checklist inspection → item fail → observation → corrective action → verify → incident nếu có | **Action Plans**: chuỗi bước tuần tự có điểm kiểm tra xác nhận, dùng lại được như SOP — thứ đa số đối thủ không có |
| 14 | **BIM** | Đưa model 3D ra hiện trường | VDC, PM, field | Upload model → ghép với bản vẽ 2D → xem trên mobile → tạo coordination issue | Viewer nhẹ, không cần workstation; model đi cùng bản vẽ trong cùng tool |
| 15 | **Design Coordination** | Xử lý xung đột thiết kế | VDC, thiết kế, PM | Coordination issue → gán bên → họp → đóng có bằng chứng | Issue gắn model + người chịu trách nhiệm, thay họp miệng |
| 16 | **Budget** | Ngân sách dự án có phiên bản | Cost engineer, PM, finance | Lập budget → khoá dòng → điều chỉnh có phê duyệt → roll-up danh mục | Budget là **sổ cái một nguồn**, mọi thay đổi có vết |
| 17 | **Prime Contracts / Commitments** | Hợp đồng chủ–thầu chính và thầu phụ/PO | PM, QS, legal | Tạo hợp đồng → schedule of values → change order → invoice | SOV (bảng giá trị theo hạng mục) là xương sống thanh toán theo tiến độ — mô hình Mỹ rất mạnh |
| 18 | **Change Events → Change Orders** | Bắt thay đổi từ hiện trường trước khi thành tiền | Field → PM → finance | Sự kiện thay đổi (ảnh, mô tả) → ước tính → CO → duyệt → vào budget/commitment | **Bắt thay đổi tại thời điểm xảy ra** (mobile) thay vì cuối tháng; giảm thất thu |
| 19 | **Direct Costs / Invoice Management / Subcontractor Invoicing** | Chi phí trực tiếp và hoá đơn | Accounting, PM, sub | Sub nộp invoice → đối chiếu SOV/tiến độ → duyệt nhiều cấp → sync ERP | Sub tự nộp qua cổng của họ; chủ thầu không phải nhập lại |
| 20 | **Procore Pay** | Thanh toán GC ↔ sub + lien waiver | Finance, sub | Duyệt invoice → lệnh chi → waiver ký điện tử → chuyển tiền | Chỉ US; là **money transmitter có giấy phép** — rào cản pháp lý, không phải tính năng [S18][S1] |
| 21 | **Accounting Integrations (ERP connector)** | Đồng bộ AP/AR/job cost với ERP | Kế toán | Cấu hình connector → map cost code → sync hai chiều | Danh mục ERP phủ sâu thị trường Mỹ; **phí setup bắt buộc 3.500 USD** [S6] |
| 22 | **Capital Management / Portfolio (PLM)** | Kế hoạch vốn nhiều năm, nhiều nguồn | Chủ đầu tư, PMO | Ý tưởng → sandbox tính toán → phê duyệt vốn → gắn dự án → theo dõi giải ngân | Nối "đồng tiền được duyệt" với "công trình thực tế" — chỗ chủ đầu tư đau nhất |
| 23 | **Analytics** | Báo cáo hợp nhất đa dự án | Leadership, PMO | Connector → mô hình dữ liệu → Power BI → report template | Có **mô hình dữ liệu chuẩn** (không chỉ dashboard): khách tự viết báo cáo trên đó |
| 24 | **Insights** | Benchmark với ngành | Leadership | So chỉ số dự án với chuẩn ngành | Benchmark chéo khách hàng — lợi thế chỉ công ty nhiều dữ liệu mới có |
| 25 | **Resource Planning** (LaborChart) | Bố trí nhân lực/crew nhiều dự án | Ops manager, foreman | Nhu cầu crew → xem ai rảnh/ky năng → điều phối → thông báo cho thợ | **Điều phối người giữa các dự án**, không phải chấm công |
| 26 | **Resource Tracking / Timecard / Time & Material Tickets** | Năng suất lao động, giờ công, việc ngoài phạm vi | Field, payroll | Chấm công → sản lượng → năng suất → T&M ticket có chữ ký khách | Nối giờ công ↔ sản lượng ↔ hoá đơn T&M (thứ dễ mất tiền nhất) |
| 27 | **Equipment (+ telematics)** | Đội thiết bị nặng | Equipment manager | Gán thiết bị → giờ chạy → bảo trì → định vị → chi phí vào dự án | Telematics tích hợp — phân khúc hạ tầng/công nghiệp |
| 28 | **Materials** (Intelliwave) | Chuỗi cung vật tư tới lắp đặt | Procurement, kho | Đặt → nhận → vị trí lưu → cấp phát → đối chiếu lắp đặt | Quản lý vật tư theo **vị trí lắp đặt**, không chỉ theo kho |
| 29 | **Asset Management / Operational Readiness** | Bàn giao tài sản + hồ sơ vận hành | Chủ đầu tư, closeout | Gắn tài sản vào thiết bị thực → thu hồ sơ → xác nhận → bàn giao bộ dữ liệu | Bàn giao **dữ liệu số** chứ không phải thùng hồ sơ giấy |
| 30 | **Training Center** | SOP nội bộ ngay trong tool | Admin, L&D | Upload tài liệu → nhúng vào tool → người dùng tra tại chỗ | Học trong ngữ cảnh công việc, giảm phụ thuộc đào tạo tập trung |
| 31 | **AI (Digital Coworker)** | Agent nghiệp vụ | PM, precon, QA, finance | Chọn agent → chạy trên dữ liệu dự án → trích nguồn → người duyệt | Xem 5.2 |

### 2.2 Bốn gói bán (từ 02/2026) và tier

| Gói | SP trong gói | Tier | Ghi chú |
|---|---|---|---|
| **Project Execution** | Project Management, Quality & Safety, **Bid/Tender Management** (Plus trở lên), Asset Management (Plus), BIM (Enterprise), Training Center (Enterprise), Insights & Analytics for PE (Enterprise), Document Management (tuỳ chọn, UK/EU) | Essentials, Plus, Enterprise | Đây là gói "lõi" bán cho mọi GC/sub [S8] |
| **Cost Management** | Project Financials, Invoice Management (Plus); Estimating, Insights & Analytics for CM (Enterprise); add-on: Pay (US), Accounting Integrations | Plus, Enterprise | Không có tier Essentials [S8] |
| **Resource Management** | Equipment Telematics, Materials, Insights/Analytics for RM (Enterprise); add-on: Resource Tracking, Resource Planning | Enterprise + add-on | Bán như add-on nhiều hơn gói [S8] |
| **Project Lifecycle Management** | Portfolio/Capital Management + Project Management + Financial Management + Operational Readiness (asset) | — (bán theo thoả thuận) | Dành cho chủ đầu tư; trang sản phẩm không nêu tier [S19] |

**Lưu ý cách đọc tier:** bảng trên lấy từ trang Procore Zones (bảng SKU × tool × vùng) [S8], dùng tên **Essentials / Plus / Enterprise**. 10-K FY2025 lại viết *"Essentials, Base, and/or Enterprise"* [S1] ⇒ hai nguồn chính thức của chính Procore ghi tên tier khác nhau; coi tên tier là **nhãn đang đổi**, đừng trích như hằng số. Nội dung gói và ranh giới tool thì hai nguồn khớp nhau.

**Đọc vị chiến lược:** họ chuyển từ "mua tool" sang "mua gói + tier". Với khách, biên lợi nhuận tăng vì bán chéo trong cùng gói; với đối thủ, rào cản tăng vì phải so sánh ở cấp *bundle*, không còn so từng tool.

### 2.3 Sản phẩm có được nhờ mua lại

| Thời điểm | Đơn vị | Năng lực | Giá |
|---|---|---|---|
| 09/2018 | **BIManywhere** | BIM/3D viewer trên mobile | Không công bố [S20] |
| 10/2021 | **LaborChart** | Resource Planning (điều phối nhân lực) | Không công bố [S21] |
| 11/2021 | **Levelset** | Lien rights management (cơ chế lien của Mỹ) | ~500 triệu USD (báo chí) [S22] |
| 09/2023 | **Unearth** | GIS/asset mapping | Không công bố [S1] |
| 05/2024 | **Intelliwave** | Materials management | Không công bố [S1] |
| 01/2025 | **Novorender** | BIM rendering quy mô lớn | Không công bố [S1] |
| 01/2026 | **Datagrid (Toric Labs)** | Agentic AI + index đa phương thức | Không nêu trong 10-K [S1][S23] |
| 09/2026 | **DroneDeploy** | Reality capture, drone, robotics | **~845 triệu USD tiền mặt** (8-K) [S24] |

**Đính chính so với giả định ban đầu của đề bài:** **Avvir không thuộc Procore** — Avvir được Hexagon mua tháng 10/2022 [S25]. Không đưa Avvir vào danh mục Procore.

**Hệ quả cần lưu ý:** 7 thương vụ trong 5 năm, 2 thương vụ lớn nhất ở 2 năm gần nhất. 10-K tự ghi rủi ro "không tích hợp được acquisition" là rủi ro trọng yếu [S1]. Với người mua, nghĩa là danh mục tool chồng lấn và roadmap đổi nhanh — đây là điểm yếu chúng tôi có thể khai thác bằng thông điệp "một hệ, không mua lại ghép".

---

## 3. Đóng gói & giá

### 3.1 Cơ chế ACV — nguyên văn và hệ quả

Trích 10-K (dịch sát): *"giá thường dựa trên số lượng và hỗn hợp sản phẩm khách đăng ký, và **tổng khối lượng công trình theo hợp đồng chạy trên nền tảng hằng năm** — 'annual construction volume'. Chúng tôi không hoàn tiền cho khối lượng chưa dùng. Chúng tôi **thường không tính theo mức tiêu thụ hay theo dự án**"* [S1].

Ba biến thể hợp đồng [S1]:
- Hợp đồng 1 năm, khối lượng đo trong 1 năm.
- Hợp đồng nhiều năm, khối lượng đo theo từng năm kế tiếp.
- **Pooled volume**: phí cố định cho 2–3 năm, khối lượng đo trên cả giai đoạn.

Hệ quả trực tiếp, và đây là phần quan trọng nhất về mặt sản phẩm:

| Đặc điểm | Ý nghĩa với khách | Ý nghĩa với Procore |
|---|---|---|
| Không tính theo seat | Mời toàn bộ sub/architect/engineer vào không tốn thêm tiền | Tạo **hiệu ứng mạng**: collaborator dùng miễn phí → quen → trở thành khách trả tiền [S1] |
| Không tính theo dự án | Không bị phạt khi mở thêm công trình nhỏ | Khách đưa **toàn bộ backlog** lên nền tảng → dữ liệu đầy đủ hơn → khó rời |
| Không hoàn tiền khối lượng chưa dùng | Trả trước, dùng ít vẫn mất tiền | Doanh thu ổn định, nhưng đây là nguồn bực bội trong review |
| ACV tăng ⇒ phí tăng | Công ty tăng trưởng bị tăng giá | NRR 106% (2025) — tăng trưởng đến từ upsell/bán chéo, không từ giá thuần [S1] |
| Field Productivity tính theo **FTE** | Ngoại lệ duy nhất của mô hình "không seat" | Chính thức ghi ở chân trang bảng giá [S2] |

### 3.2 Giá — cái gì công khai, cái gì không

| Hạng mục | Trạng thái | Con số | Nguồn |
|---|---|---|---|
| Bảng giá sản phẩm | **Không công bố** — chỉ "request a custom quote" | — | [S2] |
| Mô hình tính giá | Công bố | Phí năm theo sản phẩm × ACV; unlimited users/data; 24/7 support | [S2][S1] |
| Giá khởi điểm thấp nhất | Nguồn thứ ba | ~4.500 USD/năm (một nguồn duy nhất, có thể chỉ 1 sản phẩm) | [S4] |
| Giá phổ biến | Nguồn thứ ba | ~10.000 USD/năm | [S4] |
| ACV 10–50 triệu USD | Nguồn thứ ba | 15.000–30.000 USD/năm | [S4] |
| ACV 50–200 triệu USD | Nguồn thứ ba | 30.000–80.000 USD/năm (nguồn khác: 50.000–150.000 cho 50–250 triệu) | [S4] |
| Tăng giá gia hạn | Nguồn thứ ba | 5–14%/năm (nguồn khác 5–15%) | [S4] |
| Dùng thử | Không có self-serve trial; chỉ demo | — | [S4] |
| Hợp đồng tối thiểu | Không công bố; hợp đồng năm là chuẩn, nhiều khách 2–3 năm | — | [S1] |
| Doanh thu bình quân/khách | Suy ra từ 10-K | 1.322,5 tr USD / 17.850 khách ≈ **74.000 USD/khách/năm** (trung bình, bị kéo bởi enterprise) | [S1] |
| Tập trung doanh thu | Công bố | 2.710 khách >100k ARR = **66% tổng ARR**; 115 khách >1 triệu ARR = 20% ARR | [S1] |

**Cảnh báo khi dùng số:** các dải giá trên là *ước tính của bên thứ ba*, nhiều bên là đối thủ (Planyard, Projul, Construction Company Software). Không có bảng giá nào của Procore bị rò rỉ công khai tính đến 2026-12-10. Khi cần con số trong tài liệu bán hàng, phải ghi "ước tính bên thứ ba, 11/2026".

### 3.3 Giá dịch vụ — công bố thật, trên trang support chính thức

Đây là phần hiếm hoi Procore niêm yết giá. Bảng USD (US/NAMER), trích [S6]:

| Dịch vụ | Thời lượng | Giá |
|---|---|---|
| CoreStart Professional Services | 12 tuần | **5.000 USD** (chỉ khách đủ ACV) |
| Expand Advise (khách mua thêm sản phẩm) | 6 tuần | 3.000 USD |
| Expand Consult | 10 tuần | 5.000 USD |
| Expand Deliver | 14 tuần | 8.000 USD |
| **ERP Launch Services** | — | **3.500 USD (bắt buộc)** |
| ERP Test Environment | — | 3.700 USD |
| Analytics Launch Services (Power BI) | — | 3.750 USD |
| QuickConnect Launch Services (1 hệ nguồn) | — | 3.750 USD |
| Training Center Plus Implementation | — | 3.000 USD |
| Project Execution Essentials Implementation (Builders) | 12 tuần | 12.000 USD |
| Project Execution Enterprise + Document Control | 22 tuần | 23.400 USD |
| Project Execution Implementation (chuẩn) | 14 tuần | Theo báo giá |
| Cost Management Implementation | 10 tuần | Theo báo giá |
| Resource Management Enterprise Implementation | 12–14 tuần | Theo báo giá |
| Procore Consulting Services | 5 giờ | 1.375 USD |
| Procore Custom Solutions (form/workflow riêng) | 5 giờ | 1.000 USD |
| Analytics Consulting | 5 giờ | 1.000 USD |
| **Đào tạo onsite** | 1 ngày (gồm đi lại) | **7.000 USD/ngày** |
| Premier Support Bronze | — | Theo báo giá (3 admin, 24/5) |
| Premier Support Silver | — | Theo báo giá (12 admin, 24/7) |

**Đọc vị:** giá dịch vụ công khai nhưng giá sản phẩm thì không — nghĩa là **doanh thu dịch vụ là phần "nhìn thấy được"**, còn phần lớn giá trị hợp đồng nằm trong phí năm. Với một khách 50 triệu ACV, dịch vụ 12.000–23.400 USD là 20–50% phí năm đầu, tức "phí vào cửa" thực tế cao hơn giá niêm yết.

### 3.4 Hàm ý cho sản phẩm on-prem giá cố định của chúng tôi

| Khía cạnh | Procore (ACV) | Chúng tôi nên làm | Lý do |
|---|---|---|---|
| Đơn vị tính | Khối lượng công trình/năm | **Tenant + số dự án đồng thời (concurrent)** + module | On-prem: chi phí biên gần như cố định; tính theo ACV là tự trói mình vào việc kiểm toán doanh thu khách — không khả thi ở VN |
| Người dùng | Unlimited | **Nội bộ theo vai trò; cộng tác viên ngoài (sub, TVTK, CĐT) miễn phí có giới hạn phạm vi** | Giữ được hiệu ứng mạng của họ mà không mất kiểm soát chi phí hỗ trợ |
| Dự án | Không tính theo dự án | Tính theo **dải dự án song song** (vd ≤5, ≤20, không giới hạn) | Khách VN hiểu ngay, không cần giải thích ACV; không cần khai báo doanh thu |
| Tăng giá | 5–14%/năm (báo cáo) | **Cam kết giá 3 năm + bảng trượt theo CPI công bố trước** | Biến điểm yếu của họ thành lời hứa của mình |
| Gói | 4 bundle × 3 tier | **3 gói rõ ràng**: Core (dự án/hiện trường), Control (tài chính/tiến độ/portfolio), Full (+AI, analytics nâng cao) | 12 SKU là quá nhiều cho thị trường VN; bán bằng lời, không bằng ma trận |
| Dịch vụ | 10–22 tuần, 5–23k USD | **Triển khai 5–10 ngày, giá đóng gói; có lộ trình tự triển khai** | Đây là đòn đánh trực diện: họ bán "chương trình chuyển đổi", chúng tôi bán "lên sóng trong tuần" |
| AI | Credit, 3 gói riêng | **Quota AI gộp trong gói, đồng hồ đo nội bộ** | Người mua VN không mua "credit"; họ mua "có AI" và "không phát sinh" |

---

## 4. Dịch vụ đi kèm

| Hạng mục | Procore có gì | Nguồn |
|---|---|---|
| Implementation | 4 gói triển khai theo bundle, 10–22 tuần, có "Project Team" riêng; khách không mua services thì đi **self-serve onboarding số** | [S6] |
| Tư vấn quy trình | Advise / Consult / Deliver (3 mức can thiệp), consulting theo giờ 1.375 USD/5h | [S6] |
| Đào tạo & chứng chỉ | **18 chứng chỉ theo vai trò, on-demand, miễn phí**; Procore Learning; đào tạo onsite 7.000 USD/ngày; chứng chỉ "Payor" cho Pay | [S2][S6] |
| Cộng đồng | 40.000+ thành viên theo khu vực/vai trò | [S2] |
| Hỗ trợ | 24/7 miễn phí cho **mọi người dùng trên dự án**; bán thêm Premier Support Bronze/Silver (SLA nhanh hơn, đầu mối riêng) | [S2][S6] |
| Marketplace | **400+ integration** (trang developer) / **"500+"** (trang sản phẩm) — hai con số khác nhau; 95% khách dùng ≥1 tích hợp, 80% ≥2, 50% ≥5 | [S26][S15] |
| API & developer | REST API, OAuth, webhook, rate limit theo giờ + theo spike 10s, tài liệu công khai, changelog | [S26] |
| Partner / GSI | Procore Network (thư mục nhà tư vấn/triển khai), chương trình partner cho app, co-marketing | [S26][S27] |
| Bảo mật | SOC 1 & SOC 2 Type 2, ISO 27001:2022, FedRAMP Class C (Procore for Government), trust center công khai, quy trình báo lỗ hổng | [S9][S10] |
| SLA / uptime | Công bố **99,9% availability**; 16 trung tâm lưu trữ file | [S9] |
| Data residency | 3 app zone (US, UK, EU-Đức); file storage nhiều vùng; **chuyển zone phải tạo company instance mới** | [S11] |

**Nhận xét:** gói dịch vụ của họ không phải "phụ lục" — nó là **cỗ máy chuyển đổi**: implementation tạo thói quen dùng đúng, Training Center giữ thói quen đó trong tool, chứng chỉ tạo người vận hành nội bộ, cộng đồng tạo áp lực đồng nghiệp. Đây là thứ chúng tôi chưa có và nên xây bằng chi phí thấp (xem 7.2).

---

## 5. Công nghệ & AI

### 5.1 Nền tảng (công bố chính thức)

| Năng lực | Chi tiết | Nguồn |
|---|---|---|
| Kiến trúc | Cloud multi-tenant; "Application Zones" + "File Storage Locations" tách riêng; ảnh hưởng: PDF/ZIP có thể tạm chuyển sang US để xử lý | [S11] |
| Mobile | iOS + Android; **offline mode** cho tài liệu đã cache (drawings, daily log, punch, inspections, RFI): tác vụ chạy offline rồi sync khi có mạng | [S28] |
| Desktop | **Procore Drive** (Windows): upload/download hàng loạt, check-out/check-in, kéo thả từ Outlook/desktop; **Procore Sync** (limited release) đồng bộ nền | [S29] |
| BIM | Viewer 3D trên mobile/web, ghép model ↔ bản vẽ 2D, tạo 2D view từ model, coordination issue | [S1][S17] |
| Tài liệu | Document Management có phiên bản, phân quyền; Drawings tự tách sheet/đặt tên/hyperlink; Specifications liên kết submittal | [S15] |
| Email | Tool Emails trong dự án + kéo thả email qua Drive; không phải email client đầy đủ | [S15][S29] |
| OCR | OCR dùng cho upload/đọc hợp đồng và bản vẽ (Contract Management, Drawings) | [S3] |
| Ký điện tử | Không phải năng lực lõi; đi qua **DocuSign** và app marketplace | [S16] |
| Phân quyền | Mẫu theo vai trò + cấu hình tới **cấp tool** cho từng user; quyền công ty và quyền dự án tách nhau | [S1] |
| Audit | Lịch sử thay đổi trên bản ghi; workflow approval có vết | [S1] |
| Tuỳ biến | Custom fields, custom forms, **custom workflows theo tool**, Custom Solutions (bán theo giờ) | [S1][S6] |
| Tích hợp | REST API + webhook + marketplace 400–500 app | [S26] |

### 5.2 AI (tính đến 12/2026)

| Hạng mục | Chi tiết | Nguồn |
|---|---|---|
| Thương hiệu | "Procore AI" (tiền thân Copilot), 3 gói **Digital Coworker** | [S13][S14] |
| Gói Starter | Hợp đồng 6 tháng, **giá cố định**, tối đa **3 dự án**, 5 agent: Deep Search, Submittal Review, RFI, Daily Log, Contract Review | [S13] |
| Gói Pro | 12 tháng, **tính credit**, 20 agent, video intelligence, scheduled automation | [S13] |
| Gói Enterprise | 12 tháng, credit, 20+ agent, **Agent Studio** (tự dựng agent), BI connection, deployment specialist | [S13] |
| Năng lực nền | Generative search, agentic memory, data sync 15 phút, voice agent, xử lý PDF/ảnh/file, "Procore Actions" (agent gọi hành động trong hệ) | [S13] |
| Model | Anthropic + Google (Starter); thêm OpenAI (Pro/Enterprise) — **không tự train model** | [S13] |
| Agent mở rộng 07/2026 | Site Safety Agent (phát hiện rủi ro từ ảnh/video/bản vẽ), Schedule Analyst Agent (soi sequencing/delay), Change Analysis Agent (soi phạm vi/chi phí/tiến độ) | [S14] |
| Cơ chế tin cậy | Mọi câu trả lời **trích nguồn tới file + số rev**; agent tuân theo **quyền của user**; **không hành động khi chưa có người duyệt**; cam kết không dùng dữ liệu khách để train | [S14][S13] |
| Quản trị | **Control Tower**: xem mức dùng credit theo agent/dự án/người | [S14] |
| "Skills" | Dạy agent quy trình riêng của công ty bằng prompt hoặc tài liệu SOP (rollout từ 08/2026) | [S14] |
| Benchmark | Tự công bố: thử trên **242 tác vụ xây dựng thật** so với model phổ thông | [S13] |
| Giới hạn địa lý | **Digital Coworker và Datagrid Standalone không bán ngoài zone US** | [S11] |

**Đánh giá:** đây là mức trưởng thành cao hơn "chatbot trong app" một bậc — họ bán **agent có hành động, có kiểm soát quyền, có đo lường**. Nhưng đồng thời họ tạo ra 3 SKU mới + credit + Control Tower, tức **tăng độ phức tạp mua bán** đúng lúc khách đang kêu giá đắt.

### 5.3 Mobile — năng lực và chất lượng thực tế

- Năng lực: offline có cache, sync; ảnh GPS; daily log, punch, inspection, timecard trên mobile [S28][S15].
- Chất lượng: **iOS 4,6 (47K đánh giá)** nhưng **Android 3,6 (3,3K đánh giá)** — chênh lệch rất lớn, cùng nguồn công bố trên trang chủ Procore [S2]. Đây là điểm yếu kỹ thuật đáng khai thác: field crew ở VN dùng Android giá rẻ là chủ yếu.
- Review độc lập cũng nêu "mobile app cảm giác hạn chế so với desktop" [S30].

### 5.4 Ngôn ngữ — khoảng trống lớn nhất

Procore web có **13 ngôn ngữ** (bảng liệt kê 15 biến thể, gồm 6 biến thể tiếng Anh, Pháp×2, Đức, Nhật, Tây Ban Nha×2, Trung giản thể, Ba Lan, Bồ Đào Nha) [S12].

**Không có tiếng Việt.** Không có trong menu ngôn ngữ của website, không có trong bảng dictionary của ứng dụng. Với một sản phẩm bán cho kỹ sư hiện trường Việt Nam, đây là bất lợi cấu trúc của họ và là lợi thế cấu trúc của chúng tôi — nhất là khi `th()`/`t()` của chúng tôi đã có VI/EN và quy ước "chữ Việt là khoá".

---

## 6. Review & điểm yếu thật

### 6.1 Điểm số công khai

| Nguồn | Điểm | Số review | Ghi chú |
|---|---|---|---|
| G2 | 4,6 | 4.709 | [S2] |
| Software Advice | 4,5 | 2.738 | [S2] |
| App Store | 4,6 | ~47K | [S2] |
| Google Play | **3,6** | 3.299 | [S2] |
| Capterra | ~4,5 tổng; **value for money 4,1** (thấp nhất trong các tiêu chí) | — | [S31] |

### 6.2 Sáu điểm yếu có bằng chứng

| # | Điểm yếu | Bằng chứng | Mức độ |
|---|---|---|---|
| 1 | **Giá và tăng giá** | Không có bảng giá; nguồn thứ ba: 15–30k USD ở ACV 10–50tr, gia hạn +5–14%/năm; review G2 gọi "absurd pricing structure"; value-for-money 4,1 thấp nhất | Nặng, cấu trúc |
| 2 | **Khó tuỳ biến** | G2 tổng hợp **66–68 lượt nêu** "insufficiently customizable — fields, reports, workflows, templates, project settings"; review Capterra: "forms are not customizable"; họ bán Custom Solutions 1.000 USD/5h như giải pháp vá | Nặng, cấu trúc |
| 3 | **Hiệu năng với khối dữ liệu lớn** | Review tổng hợp: chậm khi xử lý bid package lớn, bộ tài liệu lớn, dự án phức tạp; Capterra VN/UK: "the system can be quite slow and hard to navigate" | Trung bình |
| 4 | **Đường cong học + chi phí quản trị** | Nhiều review: quá nặng cho dự án nhỏ ("heavy administrative processes… slow down execution"), cần training mới dùng được; 10-K thừa nhận NRR chỉ 106% | Trung bình |
| 5 | **Tài chính Mỹ-hoá** | Pay **chỉ US** (và hợp đồng cấm dùng ngoài US); Lien Rights chỉ US; 6 sản phẩm không bán ngoài zone US; ERP connector phủ QuickBooks/Sage/Viewpoint/CMiC… — không có chuẩn VN | Nặng, với thị trường ta |
| 6 | **Thời gian triển khai** | Chính thức 10–22 tuần cho gói chuẩn [S6]; cộng 3.500 USD ERP setup bắt buộc | Trung bình |

Bổ sung:
- **Mobile Android yếu** (3,6 vs 4,6) — [S2].
- **Phụ thuộc mạng**: offline chỉ với item đã cache trước; không phải offline-first thật [S28].
- **Data residency hạn chế**: ngoài US/UK/EU phải tạo instance mới, PDF/ZIP có thể xử lý ở US [S11].
- **Rủi ro hệ sinh thái**: Procore tuyên bố không kiểm soát cách app marketplace xử lý dữ liệu [S11].
- **Rủi ro tích hợp acquisition**: 7 thương vụ/5 năm; 10-K xếp "không tích hợp được" vào nhóm rủi ro trọng yếu [S1].
- **Không có tiếng Việt** [S12].

### 6.3 Điều KHÔNG nên tin từ nguồn thứ ba

Các bài "Procore pricing 2026" đa số do **đối thủ viết** (Planyard, Projul, Fieldwire, Construction Company Software). Chúng dùng cùng một bộ số mà không ai dẫn được bảng giá gốc. Cách dùng đúng: coi đó là *khoảng*, không phải *giá*, và luôn ghi nguồn + tháng đo.

---

## 7. Hàm ý cho PMO của chúng tôi

Bối cảnh đối chiếu: nền tảng on-prem, một tenant/một khách, nhiều dự án; hiện có portfolio KPI, CPM + what-if, submittals/shop drawing, procurement + kho (MR/PO/GRN), QA/QC/NCR/HSE, báo cáo ngày + tiến độ, thanh toán/invoice, approval engine nhiều cấp, control center/S-curve/health, manpower plan, upload + phân loại tài liệu + BIM viewer, SSE, audit log, i18n VI/EN, AI routing, RLS đa tenant.

### 7.1 Bảng đối chiếu

| Hạng mục | Procore có gì | Chúng tôi có gì | Đề xuất |
|---|---|---|---|
| **RFI** | Tool riêng, ball-in-court, gắn bản vẽ, log xuất được | **Không có** (chỉ submittal) | **Xây ngay**. RFI là tool được dùng nhiều thứ 2 sau daily log; thiếu nó thì submittal một mình không đủ thành "hồ sơ dự án" |
| **Quản lý bản vẽ theo rev** | Tự tách sheet, đặt tên, đối chiếu rev, hyperlink spec, offline | Có upload + phân loại + BIM viewer; **chưa có sổ bản vẽ/rev + hyperlink** | Nâng upload thành **Drawing Register**: sheet, rev, ngày, trạng thái, link spec/submittal/RFI. Đây là nền cho mọi thứ khác |
| **Ball-in-court & quá hạn** | Trạng thái "ai đang giữ", ngày hẹn, leo thang, nhắc | Approval engine nhiều cấp có, nhưng theo *bản ghi*, chưa theo *đầu việc quá hạn* | Bổ sung **"ai đang giữ bóng"** + tuổi item + leo thang vào submittal/RFI/NCR/PO. Đây là *hành vi*, không phải màu sắc — và là thứ tạo giá trị hằng ngày |
| **Change event → change order → budget** | Chuỗi liên tục, bắt tại hiện trường | Có thanh toán/invoice, approval; **chưa có change event/CO gắn budget** | Xây **change event** nhẹ: ảnh + mô tả + ước lượng → CO → điều chỉnh budget/commitment. Đây là chỗ rò rỉ tiền lớn nhất của nhà thầu VN |
| **Bid / tender management** | Gói mời thầu, Q&A, so sánh, coverage | **Không có** | Cân nhắc mức tối thiểu: package → mời → nhận → so sánh. Không cần full portal sub |
| **Estimating / takeoff** | Takeoff trên bản vẽ → budget | **Không có** | **Không nên làm ngay.** Đây là sản phẩm riêng (cạnh tranh với QS, Excel, phần mềm dự toán VN). Ưu tiên: nhập/import dự toán, không tự bóc |
| **Daily log có cấu trúc** | Nhiều mục chuẩn (thời tiết, nhân lực, thiết bị, vật tư, khách, sự cố) | Báo cáo ngày + tiến độ | Mở rộng báo cáo ngày thành **log nhiều mục** + ảnh GPS + xuất PDF có chữ ký. Chi phí thấp, giá trị cao |
| **Punch list / closeout** | Punch item + verify + bộ hồ sơ bàn giao | QA/QC/NCR có, punch list **chưa** | Thêm punch list (đơn giản hơn NCR): vị trí, ảnh, người sửa, verify. Nối với closeout |
| **Action Plans** | Chuỗi bước tuần tự có checkpoint xác nhận, tái dùng như SOP | Không có | **Đáng copy về hành vi**: biến checklist rời thành quy trình có điểm xác nhận. Có thể làm trên nền approval engine sẵn có |
| **Resource planning (điều phối crew)** | LaborChart: ai rảnh, kỹ năng, điều phối nhiều dự án | Manpower plan (kế hoạch), **chưa có điều phối thực tế** | Nâng manpower plan thành **bảng điều phối**: nhu cầu ↔ người ↔ dự án, có xung đột. Rất hợp thị trường VN (nhà thầu đa công trường) |
| **Timecard / T&M ticket** | Giờ công, sản lượng, việc ngoài phạm vi có chữ ký khách | Có tiến độ theo khối lượng, chưa có giờ công/T&M | Ưu tiên **T&M ticket** (dễ mất tiền nhất) hơn timecard đầy đủ |
| **Vật tư & kho** | Materials: vị trí lắp đặt, procurement | Có MR/PO/GRN + tồn kho thật (view `stock_balances`) | Chúng tôi **mạnh hơn ở kho thật** (GRN POSTED/VOIDED, chặn xuất khi đã tiêu). Giữ và làm sâu: cấp phát theo hạng mục, đối chiếu lắp đặt |
| **Portfolio / capital plan** | Kế hoạch vốn nhiều năm, nguồn vốn, sandbox ý tưởng | Portfolio KPI + CPM what-if | Bổ sung **nguồn vốn + giải ngân theo năm** — đúng đối tượng chủ đầu tư VN, và nối được với what-if đã có |
| **Analytics có mô hình dữ liệu** | Procore Analytics trên Power BI, mô hình chuẩn | Dashboard nội bộ + S-curve/health | **Không copy Power BI**. Làm **export có schema ổn định** (view/API) để khách tự nối BI; kèm 5–8 báo cáo đóng gói sẵn |
| **Cộng tác viên ngoài** | Sub/TVTK vào miễn phí, giới hạn quyền, dữ liệu ở lại sau dự án | RLS đa tenant; chưa có mô hình "external collaborator" | **Cần thiết kế**: tài khoản ngoài, phạm vi dự án, hết hạn, không thấy portfolio. Đây là *hành vi* tạo hiệu ứng mạng |
| **API / tích hợp** | REST + webhook + 400–500 app | Có API nội bộ; chưa có webhook công bố/ecosystem | Làm **webhook + API token + tài liệu** cho 5 hệ khách hay dùng (ERP kế toán VN, chấm công, camera, BIM). Không làm marketplace |
| **Chứng chỉ & học** | 18 chứng chỉ vai trò, Training Center nhúng SOP | Chưa có | Làm **"Trường nội bộ" nhẹ**: 6–8 bài theo vai trò + chứng nhận nội bộ, nhúng help tại màn hình. Chi phí thấp, giảm tải support |
| **AI** | Agent có hành động, trích nguồn, theo quyền, có Control Tower | AI routing, chưa có agent/trích nguồn/đo lường | Làm **3 agent hẹp**: (a) hỏi–đáp trên tài liệu dự án có trích nguồn; (b) soát submittal với spec; (c) tóm tắt báo cáo ngày. Bắt buộc: trích nguồn + theo RLS + người duyệt + đo credit |

### 7.2 Nên copy — theo *hành vi*, không theo hình thức

1. **Ball-in-court + tuổi item + leo thang.** Procore thắng ở chỗ mọi bản ghi luôn trả lời được "ai đang giữ, bao lâu rồi, quá hạn chưa". Chúng tôi có approval engine nhưng chưa có *đồng hồ* trên từng item.
2. **Mọi thứ neo vào bản ghi, không neo vào chat.** RFI ↔ sheet ↔ CO ↔ budget. Chúng tôi có đủ mảnh nhưng chưa nối; nối là lợi thế vì dữ liệu đã nằm trong một DB.
3. **Cộng tác viên ngoài miễn phí, phạm vi hẹp.** Đây là bánh đà tăng trưởng của họ (10-K viết rất rõ: collaborator dùng free → quen → thành khách). Với on-prem, làm được bằng tài khoản ngoài có hạn.
4. **Triển khai có lộ trình, có mốc, có người chịu trách nhiệm.** Không copy độ dài 14 tuần; copy **cấu trúc**: discovery → cấu hình → dữ liệu mẫu → đào tạo vai trò → go-live → 30 ngày hậu kiểm. Đóng gói 5–10 ngày.
5. **Trích nguồn trong AI.** Họ biến "AI trả lời" thành "AI dẫn chứng": số rev, link file. Với PMO, đây là điều kiện để AI được dùng trong hồ sơ pháp lý.
6. **Đo mức dùng AI.** Control Tower theo agent/dự án/người. Không có số này thì không bán được AI cho khách on-prem.
7. **Chứng chỉ theo vai trò.** Rẻ, tạo người vận hành nội bộ, giảm support.

### 7.3 Không nên copy — sai mô hình on-prem hoặc sai thị trường VN

| Không copy | Lý do |
|---|---|
| **Giá theo ACV** | Cần kiểm toán doanh thu khách, không minh bạch với khách VN, và on-prem có chi phí biên cố định ⇒ tính theo ACV là tự bóp biên |
| **"Unlimited users" như trụ giá** | Đúng với SaaS (chi phí biên ~0), sai với on-prem (mỗi user là support, storage, training). Dùng "nội bộ theo vai trò + ngoài miễn phí có hạn" |
| **Procore Pay / lien waiver** | Là **sản phẩm tài chính có giấy phép money transmitter**, gắn luật Mỹ về lien. VN không có cơ chế lien tương đương; thanh toán đi qua ngân hàng/VietQR. Xây chỉ để "có" là đốt tiền |
| **Lien rights management** | Thuần luật Mỹ. Không có thị trường |
| **Marketplace + ecosystem** | Marketplace cần hai phía; ta không có 400 app và không nên có. Thay bằng API + webhook + import/export |
| **Power BI làm tầng analytics** | Buộc khách mua license ngoài, tăng TCO, và dữ liệu phải ra khỏi hệ. Thay bằng báo cáo nhúng + export có schema |
| **3 SKU AI + credit** | Quá phức tạp cho khách VN; credit tạo cảm giác bị bóp. Gộp quota vào gói, đo nội bộ |
| **Data zone / FedRAMP / SOC như điểm bán chính** | Với on-prem, khách đã giữ dữ liệu. Bán bằng **backup/restore đã kiểm, audit log, phân quyền, mã hoá** — không bán chứng chỉ cloud |
| **Equipment telematics, drone reality capture** | Phân khúc hạ tầng rất lớn, không phải khách của ta ở giai đoạn này |
| **Breadth "mọi thứ cho mọi người"** | 31 module là hệ quả của 20 năm + 7 thương vụ. Cố mở rộng bằng độ phủ sẽ chết ở độ sâu |

### 7.4 Ba đòn định vị + backlog ưu tiên

**Đòn 1 (so với Procore) — "Tiếng Việt, on-prem, không phụ thuộc mạng."**
Procore không có tiếng Việt [S12], không có app zone ở VN [S11], offline chỉ với item đã cache [S28], và bán AI ở zone US [S11]. Chúng tôi bán đúng ba thứ đó: giao diện Việt, dữ liệu trong nhà, chạy trong LAN.

**Đòn 2 — "Lên sóng trong 1 tuần, không phải 14 tuần."**
Đối thủ công bố 10–22 tuần + 3.500 USD phí ERP bắt buộc [S6]. Ta cam kết: cài đặt ≤2 ngày, dữ liệu mẫu ≤3 ngày, go-live ≤10 ngày. Đây là lời hứa đo được, không phải slogan.

**Đòn 3 — "Một hệ, không phải 7 thương vụ ghép lại."**
7 acquisition/5 năm [S1][S20]–[S24] tạo danh mục chồng lấn. Ta bán tính nhất quán: một mô hình dữ liệu, một phân quyền, một audit log, một bộ báo cáo.

**Backlog ưu tiên (theo tỉ lệ giá trị/chi phí):**

| Ưu tiên | Hạng mục | Vì sao | Ghi chú kỹ thuật |
|---|---|---|---|
| P0 | **RFI + Drawing Register (rev, hyperlink)** | Thiếu thì không thể gọi là "hồ sơ dự án"; là nền cho submittal/CO/AI | Bảng `rfis`, `drawing_sheets`, `drawing_revisions`; link tới `submittals`; RLS theo dự án |
| P0 | **Ball-in-court + tuổi item + leo thang** | Biến approval engine thành công cụ điều hành | Thêm `current_holder`, `due_at`, `escalated_at`; cron có `tenant_id` (bài học `9999as`) |
| P1 | **Change event → CO → budget** | Nơi rò rỉ tiền; nối được invoice sẵn có | `change_events` → `change_orders` → điều chỉnh budget; dùng `toMicros/fromMicros`, không cộng float |
| P1 | **Tài khoản cộng tác viên ngoài** | Bánh đà tăng trưởng; khác biệt với on-prem "đóng" | Vai trò `collaborator`, scope dự án, hết hạn, không vào portfolio |
| P1 | **AI có trích nguồn + đo credit** | Bán được AI, giữ được hồ sơ | Trả `citations[]` (file, rev, trang); log `ai_calls` theo tenant/dự án/agent |
| P2 | **Punch list + closeout package** | Giá trị cuối dự án, dễ demo | Tái dùng mô hình NCR; xuất PDF có chữ ký |
| P2 | **Điều phối nhân lực (từ manpower plan)** | Khác biệt thị trường VN (đa công trường) | Xung đột người ↔ dự án; cảnh báo khi một người bị gán >100% |
| P2 | **T&M ticket** | Việc ngoài phạm vi hay mất tiền | Chữ ký khách trên mobile; nối invoice |
| P3 | **Bid management tối thiểu** | Mở rộng lên preconstruction | Chỉ package → mời → nhận → so sánh |
| P3 | **Webhook + API token công bố** | Tích hợp ERP/chấm công VN | Chữ ký HMAC, retry, idempotency key |
| Không làm | Estimating/takeoff, Pay, lien, marketplace, drone | Xem 7.3 | — |

---

## 8. Nguồn

- [S1] Procore Technologies, Inc. — Form 10-K FY2025 (fiscal year ended 2025-12-31), SEC EDGAR — https://content.edgar-online.com/ExternalLink/EDGAR/0001628280-26-011055.html?dest=pcor-fy25x10xkxexx103_htm — truy cập 2026-12-10
- [S2] Procore — Pricing (trang chính thức, FAQ, chân trang "Field Productivity priced based on FTE", điểm review iOS/Android/G2/Software Advice) — https://www.procore.com/pricing — truy cập 2026-12-10
- [S3] Procore — Explore capabilities (danh mục 28 năng lực) — https://www.procore.com/products — truy cập 2026-12-10
- [S4] Construction Company Software — "Procore pricing (2026): how it's priced, costs and what you'll really pay" (tổng hợp nguồn thứ ba, checked 11/2026) — https://construction-company-software.com/pricing/procore — truy cập 2026-12-10
- [S5] Helonic — "Procore Pricing 2026: Cost and Quote Drivers" (xác nhận tier Essentials/Base/Enterprise và cấu trúc bundle) — https://helonic.com/blog/procore-pricing — truy cập 2026-12-10
- [S6] Procore Support — "Professional Services and Support Offerings" (bảng giá dịch vụ USD/AUD/CAD/GBP, thời lượng triển khai) — https://en-ca.support.procore.com/customer-success/professional-services-and-support-offerings — truy cập 2026-12-10
- [S7] Procore — Project Execution (nội dung gói: Bid Management, Project Management, Quality & Safety, BIM, Analytics, Training Center) — https://www.procore.com/project-execution — truy cập 2026-12-10
- [S8] Procore Support — "What are Procore Zones?" (bảng SKU package × tier × app zone; danh sách sản phẩm không bán ngoài US) — https://support.procore.com/faq/what-are-procore-zones — truy cập 2026-12-10
- [S9] Procore — Trust and Security (99,9% availability, 16 file storage centers, FedRAMP Class C) — https://www.procore.com/trust-and-security — truy cập 2026-12-10
- [S10] Procore Trust Center — "Procore is SSAE 18, SOC 1 & 2 Type 2 compliant and ISO 27001 Certified" — https://trust.procore.com — truy cập 2026-12-10
- [S11] Procore Support — Procore Zones (app zone US/UK/EU, giới hạn chuyển zone, PDF/ZIP xử lý tại US) — https://support.procore.com/faq/what-are-procore-zones — truy cập 2026-12-10
- [S12] Procore Support — "What languages are available in Procore?" (13 ngôn ngữ, bảng dictionary; không có tiếng Việt) — https://support.procore.com/faq/what-languages-are-available-in-procore — truy cập 2026-12-10
- [S13] Procore — AI plans (Digital Coworker Starter/Pro/Enterprise, credit, model dùng, tính năng) — https://www.procore.com/ai/plans — truy cập 2026-12-10
- [S14] Procore — AI overview + "Procore AI Agents" (5 agent lõi, trích nguồn, quyền, không train trên dữ liệu khách) — https://www.procore.com/ai — truy cập 2026-12-10
- [S15] Procore — Project Management (danh sách tool: Drawings, Specs, Submittals, RFIs, Meetings, Transmittals, Correspondence, Schedule, Daily Log, Punch List, Timecard…) — https://www.procore.com/project-management — truy cập 2026-12-10
- [S16] Procore — Project Financials (Budget, Prime Contracts, Commitments, Change Events, Change Orders, Direct Costs, Workflows) — https://www.procore.com/project-financials — truy cập 2026-12-10
- [S17] Procore — Quality & Safety (Inspections, Observations, Incidents, Forms, Action Plans) — https://www.procore.com/quality-safety — truy cập 2026-12-10
- [S18] Procore Support — "Which countries and currencies are supported by Procore Pay?" (chỉ US) — https://support.procore.com/products/online/user-guide/company-level/payments/faq/which-countries-and-currencies-are-supported-by-procore-pay — truy cập 2026-12-10
- [S19] Procore — Project Lifecycle Management (Portfolio, Project Management, Financial Management, Operational Readiness) — https://www.procore.com/project-lifecycle-management — truy cập 2026-12-10
- [S20] Procore Press — "Procore Acquires BIManywhere…" (2018-09-25) — https://procore.com/press/procore-acquires-bimanywhere — truy cập 2026-12-10
- [S21] Procore Investor Relations — "Procore Acquires LaborChart…" (2021-10-22) — https://investors.procore.com/news/news-details/2021/Procore-Acquires-LaborChart-to-Improve-Construction-Workforce-Management/default.aspx — truy cập 2026-12-10
- [S22] The Construction Broadsheet — "Procore buys LaborChart…" (Levelset ~500 triệu USD: 425 tiền mặt + 75 cổ phiếu) — https://theconstructionbroadsheet.com/procore-buys-laborchart-in-latest-acquisition-p444-174.htm — truy cập 2026-12-10
- [S23] Procore Press — "Procore Acquires Datagrid to Accelerate AI Strategy…" — https://procore.com/press/procore-acquires-datagrid — truy cập 2026-12-10
- [S24] SEC — Form 8-K Procore/DroneDeploy (2026-07-27, hoàn tất 2026-09-09, ~845 triệu USD tiền mặt) — https://www.sec.gov/Archives/edgar/data/1611052/000119312526323800/d119085d8k.htm — truy cập 2026-12-10
- [S25] CB Insights — Avvir company profile ("In October 2022, Avvir was acquired by Hexagon") — https://cbinsights.com/company/avvir — truy cập 2026-12-10
- [S26] Procore Developers — trang chủ + Partner Program (400+ integrations; 95% khách dùng ≥1, 80% ≥2, 50% ≥5) + Rate Limit Increase — https://developers.procore.com — truy cập 2026-12-10
- [S27] Procore Network — thư mục nhà tư vấn/triển khai (Implementation Services, Design Coordination Services) — https://network.procore.com — truy cập 2026-12-10
- [S28] Procore Support — FAQ "Can I use Procore's mobile application in offline mode?" (cache trước, sync sau) — https://dev.support.procore.com/faq-can-i-use-procores-mobile-application-offline — truy cập 2026-12-10
- [S29] Procore Support — "About Procore Drive" (desktop Windows, check-out/check-in, email drag-drop) — https://support.procore.com/products/procore-drive/about-procore-drive — truy cập 2026-12-10
- [S30] The Digital Project Manager — "Procore Review: Pros, Cons, Features, and Pricing" (cập nhật 2026-08-31) — https://thedigitalprojectmanager.com/tools/procore-review/ — truy cập 2026-12-10
- [S31] Helonic — "Is Procore Worth It? An Honest Procore Review for GCs (2026)" (value for money 4,1 vs ease of use 4,4, customer service 4,5) — https://helonic.com/blog/is-procore-worth-it — truy cập 2026-12-10
- [S32] G2 — Procore pros & cons (tổng hợp 66–68 lượt nêu "insufficiently customizable") — https://www.g2.com/products/procore/reviews?qs=pros-and-cons — truy cập 2026-12-10
- [S33] Procore Press — "Procore Introduces Digital Coworker Packages… " (2026-07-23; 20 agent, Skills, Control Tower, Agent Studio) — https://procore.com/press/procore-introduces-digital-coworker-packages-expands-ai-agent-library-and-previews-skills-to-help-construction-teams-put-ai-to-work — truy cập 2026-12-10
- [S34] Procore — Cost Management (gói gồm Project Financials, Invoice Management, Estimating, Analytics, Insights; Capital Management) — https://www.procore.com/cost-management — truy cập 2026-12-10
