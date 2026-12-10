# Autodesk Construction Cloud & Oracle Construction & Engineering — nghiên cứu chuẩn so sánh

**Ngày: 2026-12-10** · Phạm vi: nghiên cứu sản phẩm (không sửa mã) · Mọi số liệu có nguồn ở mục 6, đánh số `[n]` tại chỗ.
**Quy ước độ tin cậy:** ✅ = tài liệu chính chủ (Autodesk/Oracle) · 🟡 = bên thứ ba đọc từ trang bán hàng, có ngày đọc · 🔴 = không công bố / chưa xác minh được, đã ghi rõ đã thử nguồn nào.

> **Cảnh báo bắt buộc đọc trước:** ngày **24/03/2026** Autodesk đổi tên toàn bộ ACC thành **Autodesk Forma**. Autodesk Docs → **Forma Data Management**, Autodesk Build → **Forma Build**, BIM Collaborate Pro → **Forma Design Collaboration**, Takeoff → **Forma Takeoff**, Estimate → **Forma Estimate**, ACC Connect → **Forma Construction Connect** ✅ [1][2]. Autodesk khẳng định không có migration dữ liệu, không đổi licensing, API/integration giữ nguyên ✅ [1]. Mọi tài liệu bán hàng, hợp đồng và cả bài viết này vẫn dùng tên cũ trong ngoặc để tra cứu được.

---

## 1. Tóm tắt

1. **Autodesk không bán "một nền tảng", bán một chồng module theo ghế.** Giá công bố (Mỹ, 12/11/2026, trước thuế): Data Management **540 USD/người/năm**, Design Collaboration **925**, Build Essentials **800**, Takeoff **1.290**, Build **1.400** 🟡 [3]. Takeoff và Build đã bao gồm Data Management; ba gói bundle và gói "unlimited users" chỉ báo giá ✅ [3][4].
2. **Autodesk mạnh nhất ở nơi có BIM thật**: CDE + model coordination + clash + issue + takeoff từ model, và từ 2026 là lớp AI agent gắn vào ontology dự án (Autodesk Assistant, Submittal Evaluation Agent, Bid Proposal Agent) ✅ [5][6]. **Autodesk yếu đúng chỗ chúng ta mạnh**: không có engine CPM, không có EVM, không có delay/TIA analysis, không có transmittal theo chuẩn hợp đồng. Lịch trong Forma Build là *nhập và theo dõi* lịch từ P6/MS Project, không phải *tính* lịch.
3. **Oracle bán đúng thứ chúng ta đang xây, nhưng bằng 4 sản phẩm rời và giá theo hợp đồng.** Aconex (document control + correspondence + field + Connected Cost), P6 (CPM/EVM/baseline), Unifier (cost/contract/business process/no-code uDesigner), Textura (payment/lien waiver/ACH), CIC (ML dự báo trễ + DCMA 14-point) ✅ [7][8][9][10].
4. **Điểm sống còn với chúng ta: Oracle vẫn bán on-prem.** P6 EPPM on-premises là SKU thật trên Oracle Store: **4.240 USD/người vĩnh viễn + 932,80 USD support năm đầu** (22%) ✅ [11]; P6 Professional 3.880 + 853,60 ✅ [12]. Primavera Unifier on-prem vẫn được tài liệu hoá, nhưng nhịp phát hành đã tách: cloud 2 lần/năm, on-prem 1 lần/năm, và **bản 26.4 là cloud-only** ✅ [13][14]. Aconex thì **không có on-prem** — chỉ cloud, ISO 27001, FedRAMP Moderate + DISA IL4 cho bản Defense ✅ [15][16].
5. **Mô hình giá Oracle tạo ra ba cái bẫy hợp đồng mà on-prem của chúng ta tránh được**: (a) Aconex tính theo **Project Value Allowance** — dự án tăng giá trị (change order, variation) là **trigger true-up**; (b) **guest user bị tính là Hosted Named User**, tức mọi nhà thầu/tư vấn bên ngoài đều đội tiền; (c) chồng module — một người chạm P6 và Unifier là hai license ✅ [17]. Đây là lập luận bán hàng mạnh nhất của chúng ta, mạnh hơn mọi so sánh tính năng.
6. **Cả hai đều không công bố giá thương mại đầy đủ.** Autodesk công bố giá seat Mỹ nhưng bundle/EBA thì "contact sales" ✅ [3]; Oracle **không có bảng giá công khai** cho Aconex/Unifier/P6 cloud/CIC — chỉ có tham chiếu public-sector (Aconex ~58 USD/hosted named user, Connected Cost ~350) do bên thứ ba đọc từ danh sách giá Mỹ 21/05/2026 🔴 [18][19].
7. **Hai điểm yếu người dùng thật nói nhiều nhất**: Autodesk = giá leo thang + độ phức tạp setup + UX "vá từ nhiều thương vụ mua lại" + mobile kém 🟡 [20][21][22]; Oracle = chi phí, UI cũ, học dốc, hiệu năng lúc tải, và báo cáo workflow ít tuỳ biến 🟡 [23][24].
8. **Hệ quả chiến lược**: đừng cố đánh Autodesk ở BIM/model; đánh ở **kiểm soát dự án theo hợp đồng** (EVM, baseline nhiều tầng, delay/TIA, transmittal, retention/bảo lãnh) và ở **chủ quyền dữ liệu + on-prem**. Autodesk tự nhận dữ liệu định danh và hub vẫn nằm ở Mỹ kể cả khi chọn region lưu trữ nội dung ✅ [25]; đó là lỗ hổng ta lấp được bằng RLS + một tenant trên hạ tầng của khách — so với Autodesk; không dùng làm khác biệt với đối thủ on-prem trong nước.

---

## 2. Autodesk (Autodesk Construction Cloud → Autodesk Forma)

### 2.1 Danh mục sản phẩm và việc đổi tên

| Tên trước 24/03/2026 | Tên hiện tại | Bản chất |
|---|---|---|
| Autodesk Construction Cloud (ACC) | **Autodesk Forma** | Nền tảng industry cloud AECO (gộp design + construction) ✅ [1] |
| Autodesk Docs | Forma Data Management | CDE: file, revision, approval, metadata workflow, Insights, API ✅ [1][3] |
| Autodesk Docs (bản nhẹ) | Forma Data Management **Essentials** | Kèm AutoCAD/Revit/Civil 3D standalone từ 25/03/2026; **không** có approval/metadata workflow/Insights/API ✅ [3] |
| Autodesk Build | Forma Build | RFI, submittal, cost, field, schedule, quality/safety ✅ [1][6] |
| — | Forma Build **Essentials** | Bản field-only rẻ hơn, có offline ✅ [3] |
| BIM Collaborate / Pro | Forma Design Collaboration | Clash, model coordination, Revit/Civil 3D cloud worksharing ✅ [1] |
| Autodesk Takeoff | Forma Takeoff | Bóc tiên lượng 2D + 3D từ model ✅ [1] |
| Autodesk Estimate | Forma Estimate | Báo giá trên cloud (chỉ bán trong bundle Preconstruction) ✅ [1][3] |
| ACC Connect | Forma Construction Connect | Tích hợp Forma ↔ hệ thống khác ✅ [1] |
| BuildingConnected, Assemble, ProEst, Pype | giữ tên | Preconstruction: bid, takeoff/assembly, estimate, AutoSpecs ✅ [6] |

**Lịch sử mua lại (đã kiểm chứng từng cái, để hiểu vì sao UX vá víu):** PlanGrid **875 triệu USD** (đóng 12/2018) và BuildingConnected **275 triệu USD** (2018) 🟡 [26]; Assemble, ProEst, Pype được liệt kê trong portfolio Forma ✅ [6]; **Payapps** (payment management) mua trong FY2025 ✅ [27]; **Rhumbix** (resource management/field productivity) mới là *thoả thuận đã ký, chưa đóng* tính đến 24/03/2026 ✅ [1].

> **Đính chính so với đề bài:** không có thương vụ "Plexos" của Autodesk. "Plexos" là sản phẩm 4D/5D BIM của một công ty Tây Ban Nha (Plexos Project) và PLEXOS là phần mềm mô phỏng thị trường điện của Energy Exemplar — cả hai đều không thuộc Autodesk. Nguồn gốc Cost Management của Autodesk là sản phẩm nội bộ + Payapps, không phải Plexos 🟡 [28][29].

### 2.2 Giá công bố (seat, Mỹ, trước thuế)

Đọc từ trang bán hàng Mỹ ngày **12/11/2026** 🟡 [3]:

| Sản phẩm | Năm / 1 người | Tháng | Hạn mức |
|---|---|---|---|
| Forma Data Management Essentials | 0 (kèm Revit/AutoCAD/Civil 3D) | — | Không bán lẻ |
| Forma Data Management | **540 USD** | 70 USD | — |
| Forma Site Design | 700 USD | 85 USD | — |
| Forma Build Essentials | **800 USD** | 100 USD | Field-only, có offline |
| Forma Design Collaboration | **925 USD** | 115 USD | Mỗi người sửa model chung cần 1 ghế |
| Forma Takeoff | **1.290 USD** | 160 USD | Đã gồm Data Management |
| Forma Build | **1.400 USD** | 175 USD | Đã gồm Data Management |
| Build/Takeoff unlimited users, 3 bundle | "Contact sales" | — | Không công bố 🔴 |

Ghi chú đọc giá:
- **Kỳ hạn 3 năm không rẻ hơn**: Data Management 3 năm = 1.620 = đúng 3×540; Build 3 năm 4.205 > 3×1.400. Autodesk bán "khoá giá", không bán chiết khấu ✅ [3].
- **Trả tháng chỉ thắng dưới ~8 tháng** thuê: 8 tháng Data Management = 560 > 540/năm ✅ [3].
- Giá trên là **giá niêm yết Mỹ**; đại lý chiết khấu theo lô (1 ghế ~945 → 100 ghế ~693 cho BIM Collaborate Pro, tức −27%) 🟡 [30].
- Giá tham chiếu khác lệch nhau vài %: Build 1.400–1.625, Docs 500–540, Takeoff 1.250–1.290 🟡 [31][32]. **Đừng trích một con số duy nhất như giá hợp đồng.**
- **AEC Collection 3.675 USD/năm** đã gồm Data Management (bản đầy đủ) 🟡 [33].

**Mô hình Flex token** (khác với subscription theo ghế): Flex là "tiền ảo" mua trước, tiêu theo ngày dùng hoặc theo job; **tối thiểu 100 token/lần mua, hết hạn sau 1 năm**, có chiết khấu theo khối lượng ✅ [34][35]. Với Autodesk Platform Services (APS, tên cũ Forge) từ 12/2025 có **3 tầng: Free / Prepay bằng Flex / Pay-as-you-go** ✅ [35]. Từ **06/10/2026** giá trị dữ liệu AEC Data Model API bắt đầu tính tiền: chỉ tính **Data Out** (MB dữ liệu trả về, không phải số query); Data In và thao tác quản trị miễn phí; subscription Forma Build được kèm **100 MB/tháng**, Build Essentials **25 MB**, Construction Operations **350 MB**, phần vượt mua bằng Flex hoặc PayGo ✅ [36]. Đây là **rủi ro chi phí mới** mà hợp đồng 2024 không có.

### 2.3 Năng lực theo miền nghiệp vụ

| Miền | Autodesk có gì | Giới hạn thực tế |
|---|---|---|
| **Lập lịch / CPM** | Forma Build có "Schedule Management": nhập lịch, hiển thị activity, theo dõi tiến độ, liên kết với cost ✅ [37] | **Không có engine tính CPM, không có calendar/constraint/lag logic, không có resource levelling.** Người dùng vẫn lập lịch trong P6/MS Project rồi đẩy vào |
| **Baseline / EVM** | Không có EVM; Cost Management có budget/forecast/actual, "Calculated Final Budget/Cost" theo date range ✅ [6] | **Không có PV/EV/AC, CPI/SPI, EAC/ETC chuẩn.** Không thay được PMI/EVMS |
| **What-if / delay / TIA** | Không có công cụ kịch bản lịch | Toàn bộ nằm ngoài sản phẩm (P6, Excel, tư vấn) |
| **Kiểm soát tài liệu** | CDE mạnh: revision, approval workflow, metadata, Bridge chia sẻ chéo hub, so sánh bản vẽ, sheet/spec extraction, AutoSpecs ✅ [3][38] | Mô hình "thư mục + quyền" thiên về design/CDE; **transmittal hình thức và correspondence register theo hợp đồng không phải trọng tâm** |
| **Submittal / RFI** | Có, kèm AI quick-create RFI và **Submittal Evaluation Agent** (đối chiếu model với spec) ✅ [5][6] | Quy trình 1 cấp ± cấu hình; không có "trình tự duyệt theo điều kiện hợp đồng FIDIC/NEC" |
| **Cost & hợp đồng** | Cost Management: budget, main contract, supplier contract, SOV, commitment, change order (PCO/SCO/OCO), expense, payment application (budget + cost), retention, overbilling, foreign currency, forecast ✅ [37][39][40] | Mạnh cho GC thương mại Mỹ; **yếu hơn Unifier/Textura ở chiều sâu EPC** (CBS nhiều tầng, allocation, accrual) |
| **Thanh toán** | Payment application + **GCPay** (SOV, lien waiver, ACH) qua mô hình "Cost Management in the Middle"; Payapps trong hệ sinh thái ✅ [41][27] | Lien waiver là thể chế Mỹ; không có bảo lãnh/thư tín dụng kiểu VN/Trung Đông |
| **Hiện trường** | Field Management: daily log, issue/punch, form, ảnh, offline (Build Essentials) ✅ [3] | Review nói mobile hay crash/thiếu tính năng so với desktop 🟡 [22] |
| **QA/QC – AT/VS** | Quality/safety trong Build (inspection, checklist) ✅ [6] | Không có ITP có cấu trúc và liên kết chứng cứ như Aconex Field |
| **Analytics** | **Insight Builder** (dashboard tự dựng, template theo vai trò), Data Connector (đẩy sang Power BI), Cost data fields ✅ [6][42] | Không phải lớp điều khiển dự án; không có S-curve/health index chuẩn |
| **Tích hợp ERP** | 2 đường: "ERP in the middle" (qua Agave/partner) và "Cost Management in the middle" (GCPay); core data: vendor, project, cost code, budget, commitment, change order, pay app ✅ [41][43] | Mỗi tích hợp là một dự án riêng; không có gateway chuẩn kiểu Primavera Gateway |

### 2.4 Công nghệ, hệ sinh thái, tuân thủ

- **BIM-first, thật**: model là nguồn của takeoff, clash, submittal evaluation; Revit/Civil 3D/Plant 3D co-authoring trên cloud ✅ [1][3]. Đây là hào kinh tế không thể sao chép bằng tính năng.
- **APS (Forge)**: API cho Model Derivative, Automation, AEC Data Model, Reality Capture; **Free tier + Flex Prepay + PayGo** ✅ [35][36]. Hệ sinh thái đối tác/ATC/Partner Finder có phân hạng accreditation (Skill, Technical Capability, Specialized) ✅ [44].
- **AI 2026**: Autodesk Assistant (agent cấp dự án, trả lời trên RFI/submittal/issue/change order/schedule/spec, dựng dashboard), **Autodesk Context** (đồ thị quan hệ dữ liệu–người–quyết định, kèm *why* và *when*), **Autodesk Assistant Builder** (nối agent của khách và của đối tác qua MCP), agent dọc workflow: Document, Submittal Evaluation, Bid Proposal ✅ [5][6]. Đây là mức "AI-native" thật, không phải chatbot gắn ngoài.
- **Dữ liệu & tuân thủ**: 8 region lưu trữ nội dung chính (US, EU-Ireland, Australia, UK, Germany, Canada, India, Japan) ✅ [25]; **nhưng**: dữ liệu cá nhân, hub, identity vẫn ở Mỹ, và nội dung có thể bị xử lý ngoài region cho render/translation/support ✅ [25]. SOC 2 + SOC 3 (6 tháng và 12 tháng) phủ Forma Build gồm **Cost Management, Field Management, Correspondence, Insight** ✅ [45]. Không có on-prem.

### 2.5 Dịch vụ triển khai, đào tạo, chứng chỉ

- **Professional Services** bán theo gói giờ, công bố *nội dung* nhưng **không công bố giá** 🔴: Onboarding, Adoption, Consulting theo giờ; các gói cụ thể: Quick Start Hybrid (12h remote + 2 ngày onsite), Construction Ops Implementation (25h), **Cost Management Implementation (24h)**, **Cost Management + ERP Integration (40h)**, VDC Implementation (7h), Onsite Add-On (1 ngày) ✅ [46].
- **Đào tạo/chứng chỉ**: Authorized Training Center (ATC), Autodesk Certified Instructor, certification + digital badge; tìm qua Partner Finder ✅ [44][47].
- **Hệ quả**: với Autodesk, "mua phần mềm" chỉ là ~40% tổng chi phí năm đầu; phần còn lại là consultant + thời gian. Nhiều review nói thẳng: cần consultant mới lên được 🟡 [21][22].

### 2.6 Điểm yếu thật (từ review/case, không phải suy đoán)

| Điểm yếu | Bằng chứng |
|---|---|
| Giá leo thang, khó dự toán, trả cho module không dùng | "cost seems to just keep getting more and more expensive"; "paying for a suite of tools they only partially use" 🟡 [20][32] |
| Sản phẩm ghép từ mua lại ⇒ UX không liền, module "như nhiều sản phẩm khác nhau" | 🟡 [21] |
| Triển khai 2–4 tháng + consultant; TCO vượt license | 🟡 [21][48] |
| Mobile/field yếu: crash, chậm, thiếu tính năng, pin/bộ nhớ | 🟡 [22] |
| Học dốc, tài liệu/đào tạo khó tìm | "Very difficult to learn and training is hard to find" 🟡 [20] |
| Xử lý file lớn chậm, cấu trúc thư mục rối, batch kém | 🟡 [20][22] |
| Không phù hợp GC nhiều workflow/nhiều bên | "If you are a General Contractor … ACC is just not worthy" 🟡 [20] |
| **Mới**: API Data Model tính tiền theo MB từ 10/2026 ⇒ tích hợp tự dựng có thể thành hoá đơn biến đổi | ✅ [36] |
| Không có CPM/EVM/transmittal ⇒ **không phải hệ thống kiểm soát dự án**, là hệ thống thực thi + CDE | ✅ [6][37] |

Điểm mạnh đáng học: tốc độ ship tính năng (70+ update/tháng 3/2026 ✅ [6]), chất lượng self-serve tài liệu/help, cách đóng gói "Essentials" để hạ ngưỡng vào, và cách dùng ontology dự án làm nền cho AI.

---

## 3. Oracle Construction & Engineering (Smart Construction Platform)

### 3.1 Cấu trúc sản phẩm

| Thành phần | Vai trò | On-prem? |
|---|---|---|
| **Primavera P6 EPPM / P6 Professional** | CPM, resource, portfolio, baseline, EVM | **Có** (perpetual, per Application User) ✅ [11][49] |
| **Primavera Unifier** (+ Unifier Essentials) | Cost/contract/change, business process no-code (uDesigner), SOV, payment application, asset mgmt | **Có**, nhưng on-prem phát hành **1 lần/năm**, 26.4 là cloud-only ✅ [13][14] |
| **Oracle Aconex** | CDE, document register, transmittal, mail/correspondence, workflow, Field (ITP, defect, safety), Model Coordination, Connected Cost, Handover, Defects Liability, Insights | **Không** — cloud only ✅ [7][15][50] |
| **Oracle Textura Payment Management** | Hoa hồng thanh toán nhà thầu phụ: G702/703, lien waiver, ACH, payment accelerator, ERP integration | Không (cloud, OCI) ✅ [9] |
| **Construction Intelligence Cloud (CIC) Advisor / Analytics** | ML dự báo trễ, DCMA 14-point, key factor recommendation, dashboard KPI | Không ✅ [8] |
| **Primavera Cloud (OPC)** | Bản SaaS mới: schedule, resource, risk, portfolio, capital planning | Không ✅ [51] |
| **Primavera Gateway / PIF / Oracle Integration Cloud** | Tích hợp P6↔Unifier↔ERP; OIC bundled với Primavera Cloud (2 triệu message/tháng) | Có (Gateway) ✅ [51][52] |
| **Oracle Fusion Cloud ERP** | ERP tài chính; Unifier đẩy PR/PO/payment, nhận actuals | Không ✅ [52] |

Bán theo **"Smart Construction Platform"**: một "Lobby" chung + Project Integration Framework nối dữ liệu giữa các app ✅ [10]. Nhưng **license không gộp**: một người dùng P6 và Unifier cần hai license ✅ [17].

### 3.2 Giá & mô hình license (phần quan trọng nhất với chúng ta)

**P6 (công bố, mua được ngay trên Oracle Store)** — đọc 20/11/2026 ✅ [11]:

| SKU | Giá license | Support năm 1 | Metric |
|---|---|---|---|
| P6 EPPM **on-premises** | **4.240 USD/người** | 932,80 USD (22%) | Application User, perpetual ✅ [11][53] |
| P6 Professional **on-premises** | **3.880 USD/người** | 853,60 USD (22%) | Application User, perpetual ✅ [12][53] |
| P6 EPPM Cloud | ~**244 GBP/người/tháng, tối thiểu 25 user** (Oracle UK G-Cloud 15, 1/2026) 🟡 | gồm | Hosted Named User |
| Primavera Cloud (OPC) | ~**104 GBP/người/tháng, tối thiểu 5** 🟡 | gồm | Hosted Named User |
| P6 Progress Reporter Cloud | ~26 GBP/người/tháng 🟡 | gồm | Hosted Named User |

**Aconex (không công bố)** 🔴. Cấu trúc metric theo *Service Descriptions and Metrics* chính chủ (10/09/2026) ✅ [18]:
- **Hosted Named User** — "cá nhân được phép truy cập, bất kể ai mời và có đang dùng hay không"; **Aconex Guest Users được tính là Hosted Named User** ✅ [18].
- **1M of Project Value** (một dự án) và **1M of Project Value Allowance** (danh mục, tiêu theo straight-line trong thời hạn dự án tới trước giai đoạn defects liability) — **tăng Project Value là phải ký amendment và trả thêm** ✅ [18].
- Add-on tách SKU: Connected Cost, Model Coordination, Handover, Scheduled Archive, Defects Liability ✅ [18].
- Tham chiếu public-sector Mỹ 21/05/2026 do bên thứ ba đọc: **Aconex ~58 USD/hosted named user, Connected Cost ~350, Model Coordination ~11, Handover ~10, Archive ~5, Defects ~4** — *không rõ kỳ hạn*, **chưa xác minh** 🔴 [18][19].

**Unifier:** không công bố. Tham chiếu đại lý: **~10.450 USD/người + 22% support**, bán theo **module** (Project Controls, Facilities & Asset Management) 🟡 [17].

**CIC:** là cloud service riêng trong danh mục service descriptions/CAIQ; **giá không công bố**, và theo hướng dẫn triển khai phải mua *cả* license CI analytics *và* subscription của hệ nguồn (P6/Unifier/Aconex) để có pipeline dữ liệu 🟡 [54].

**Ba bẫy hợp đồng cần nhớ** (tổng hợp từ service descriptions + phân tích bên thứ ba):
1. Project Value true-up khi dự án tăng giá trị ✅ [18].
2. Guest user = named user ⇒ nhà thầu phụ, tư vấn, supplier đều tốn ghế ✅ [18].
3. Chồng module/người dùng; và **Primavera P6 Peripheral Access** cho truy cập gián tiếp qua API/ETL/tích hợp ✅ [53].

### 3.3 Năng lực kiểm soát dự án (nơi Oracle thực sự đáng học)

| Năng lực | Chi tiết đã kiểm chứng |
|---|---|
| **Baseline nhiều tầng** | Không giới hạn số baseline lưu; **hiển thị tối đa 4** (Project Baseline + Primary/Secondary/Tertiary của người dùng); baseline có *type* (initial, what-if, customer sign-off, midproject); chọn baseline nào dùng cho **tính EVM** trong project preferences ✅ [49] |
| **EVM** | EV = Performance % Complete × BAC; chọn **technique** tính performance % và ETC theo từng WBS; phân tích được ở activity/nhóm activity/nhiều dự án ✅ [49] |
| **What-if** | Project status **What If** trong EPS; **Capacity Planning** với waterline analysis, net availability, đổi forecast date bằng đồ thị ✅ [49] |
| **Reflection** | Bản "reflection" của dự án what-if, merge ngược thay đổi vào nguồn ✅ [55] |
| **Delay / TIA** | *Không có "nút TIA"*: TIA là phương pháp, thực thi bằng what-if/reflection + baseline + so sánh, và đọc bằng **CIC Advisor**: xác suất trễ >20% planned duration, dự báo ở P10/P60/P90, activity gây trễ, **DCMA 14-point schedule assessment**, key factor recommendation; mô hình **random forest** học từ dữ liệu tổ chức ✅ [8] |
| **Connected Cost (Aconex)** | Cost worksheet kiểu Excel trên database có audit; WBS → control account → control element; baseline budget khoá; CPI/SPI; forecast; **sync P6 EPPM/ERP**; Cost Activity Stream ✅ [56] |
| **Unifier cost/contract** | CBS nhiều tầng (phase/area/work package/activity) → map xuống COA của ERP (nhiều dòng CBS → 1 dòng COA); change order BP tự cập nhật cost sheet + SOV; payment application; **retention management**; uDesigner no-code; web services/CSV import ✅ [52][57][58] |
| **Textura** | Hoa hồng thanh toán: tự sinh G702/703 từ SOV, thu lien waiver điện tử (conditional/unconditional, sub-tier), **payment hold tự động khi thiếu compliance**, ACH, early-pay program, **tích hợp ERP không tính thêm phí**, version control + audit ✅ [9] |
| **Document control (Aconex)** | Mỗi tổ chức một **document register riêng** — không chia sẻ đến khi *transmit*; document bất biến sau khi đăng ký; **Revision (chữ/số, người dùng kiểm soát) + Version (số, tự tăng)**; transmittal cập nhật register người nhận; **Mail** cho correspondence/Notice (không vào register nếu không upload riêng); workflow template + sub-workflow, review matrix tự động theo metadata, comment management, so sánh PDF 2 phiên bản; event log ai tải/sửa/gửi khi nào ✅ [7][56][59] |
| **Field / QA / AT-VS** | Aconex Field: inspection, ITP workflow, issue/defect/punch list, daily report, safety observation, mobile app hợp nhất với document/mail/model ✅ [7][50] |
| **Model** | Model Explore + Model Coordination: viewer, federation, clash tự động, BCF 2.x, IFC 2x3/4, plug-in authoring, point cloud, DWG/DGN overlay ✅ [50][60] |
| **Handover/closeout** | Handover + Defects Liability + Scheduled Archive: gói bàn giao, bảo hành, archive read-only dài hạn ✅ [7][18] |

### 3.4 Triển khai, đào tạo, tuân thủ, on-prem

- **Đào tạo**: MyLearn miễn phí **300+ video**, caption 14 ngôn ngữ, badge; Aconex **Accredited** assessment miễn phí từ 08/09 (theo trang Oracle Store); learning subscription theo sản phẩm (P6, Aconex) ✅ [61][62][63].
- **Bảo mật**: Aconex **ISO 27001**, chọn region host dữ liệu, replicate sang DR cùng region; **FedRAMP Moderate + DISA Impact Level 4** cho Aconex for Defense; 2FA, mã hoá transit/at-rest ✅ [15][16]. Oracle Industries áp ISO 27001/27018, SOC 1/SOC 2 cho các service trong phạm vi ✅ [64][65].
- **On-prem (điểm quyết định)**: P6 EPPM on-prem vẫn là SKU đang bán, có tài liệu cài đặt/upgrade riêng, license perpetual ✅ [11][66]. Unifier on-prem vẫn được hỗ trợ nhưng **chậm hơn cloud một nhịp** và bản 26.4 không có on-prem ✅ [13][14]. Aconex/CIC/Textura: **không on-prem, không bàn cãi** ✅ [7][9][8].
- **Hệ quả cho khách on-prem**: Oracle cho một *phần* (P6, Unifier) chứ không cho *cả chuỗi*. Muốn "một hệ thống, dữ liệu không ra ngoài" thì Oracle không bán được — đây là khe hở của họ.

### 3.5 Điểm yếu thật

| Điểm yếu | Bằng chứng |
|---|---|
| Giá cao và mờ; không có bảng giá thương mại | "Oracle publishes no commercial Aconex price"; đánh giá G2: "considered expensive" 🟡 [19][23] |
| UI cũ, không responsive, mobile kém | "Platform is dated. Mobile access is bad. Web platform is not responsive" 🟡 [23] |
| Học dốc, metadata nhập tay lặp lại | "steep learning curve… interface may feel complex"; "metadata … everything must be slowly added in triplicate" 🟡 [23] |
| Hiệu năng tải | nhiều review 2018–2019 về upload/workflow chậm, crash; vẫn còn trong review 2026 🟡 [23] |
| Báo cáo workflow ít tuỳ biến, admin bị giới hạn | "workflow reporting is limited"; "can't remove users from a project, can't change labels" 🟡 [23] |
| Aconex Field bị chê nặng | "Field is a terrible defect management App… takes too long to add defects" 🟡 [23] |
| Tích hợp là dự án riêng, không phải bật công tắc | OIC/PIF/Gateway + mapping CBS→COA từng khách ✅ [52] |
| On-prem lệch nhịp phát hành | 26.4 cloud-only ✅ [13] |

Điểm mạnh đáng học: **transmittal/mail/revision register** (mô hình bằng chứng pháp lý), **Connected Cost worksheet** (Excel-like nhưng có audit), **CIC** biến DCMA 14-point thành sản phẩm, và **Textura** biến compliance thanh toán thành workflow có hold tự động.

---

## 4. Bảng so sánh ba cột

### 4.1 Kiểm soát dự án

| Hạng mục | Autodesk (Forma) | Oracle | Chúng tôi (hiện có) | Đề xuất |
|---|---|---|---|---|
| CPM, calendar, constraint, resource levelling | Không có engine; chỉ import/theo dõi ✅ [37] | P6: chuẩn công nghiệp ✅ [49] | Có CPM + kịch bản what-if (nén lịch/trễ) | **Giữ & làm sâu**: so sánh được với P6 ở mức "đủ dùng cho PMO nội bộ" |
| Baseline nhiều tầng | Không | Không giới hạn lưu, hiển thị 4, có type ✅ [49] | 1 baseline/không rõ | **LÀM P0**: baseline có *type* (hợp đồng, tái lập, what-if), chọn baseline cho EVM |
| EVM (PV/EV/AC, CPI/SPI, EAC/ETC) | Không ✅ [6] | Đầy đủ, chọn technique theo WBS ✅ [49] | Chưa có (chỉ S-curve/health) | **LÀM P0** — đây là "hào" của on-prem: EVM cần dữ liệu chi phí thật, khách không muốn đưa lên cloud |
| Delay analysis / TIA | Không | Phương pháp thủ công + CIC dự báo/DCMA ✅ [8] | Kịch bản trễ rời rạc | **LÀM P0/P1**: window analysis + as-planned vs as-built + xuất báo cáo tranh chấp có audit trail (dữ liệu lưu tại hạ tầng khách — thuộc tính on-prem chung, CIC cũng có) |
| DCMA 14-point / schedule quality | Không | Có trong CIC ✅ [8] | Chưa | **LÀM P1** (rẻ, thuần tính toán, tạo khác biệt ngay) |
| What-if / capacity planning | Không | What-if project, reflection, waterline ✅ [49] | Có what-if nén lịch/trễ | LÀM thêm: capacity/waterline theo manpower plan |

### 4.2 Tài liệu & phê duyệt

| Hạng mục | Autodesk | Oracle | Chúng tôi | Đề xuất |
|---|---|---|---|---|
| Revision + version + audit bất biến | Có (CDE) ✅ [3] | Có, register riêng từng tổ chức, không xoá ✅ [59] | Có submittals/shop drawing + audit log | **HỌC**: tách Revision (người dùng) vs Version (hệ thống) |
| **Transmittal** | Không phải trọng tâm | Có, cập nhật register người nhận ✅ [59] | **Chưa có** | **LÀM P0** — chi phí thấp, giá trị hợp đồng cao nhất trong mọi tính năng còn thiếu |
| **Correspondence / Mail / Notice** | Correspondence có (SOC2 phủ) ✅ [45] | Mail là module hạng nhất, đánh số, thread, làm bằng chứng ✅ [56] | Chưa | **LÀM P0** (cùng transmittal: một "sổ bằng chứng") |
| Workflow duyệt nhiều cấp | Có, có duyệt điều kiện ✅ [37] | Aconex workflow + review matrix; Unifier uDesigner no-code ✅ [7][57] | **Có approval engine nhiều cấp** (mạnh hơn cả hai ở tính "snapshot cấu hình") | Giữ; bổ sung "review matrix theo metadata" kiểu Aconex |
| Review comment trên bản vẽ | Có mark-up/issue | Comment management + review matrix, so sánh PDF ✅ [7] | Chưa rõ | HỌC P2 |
| ITP / nghiệm thu có chứng cứ | Checklist đơn giản | Aconex Field ITP + workflow ✅ [50] | QA/QC + NCR + HSE | **LÀM P1**: ITP gắn submittal ↔ NCR ↔ hồ sơ bàn giao |

### 4.3 Chi phí, hợp đồng, thanh toán

| Hạng mục | Autodesk | Oracle | Chúng tôi | Đề xuất |
|---|---|---|---|---|
| Budget / commitment / change order | Có (budget, main/supplier contract, PCO/SCO/OCO, forecast) ✅ [37][39] | Unifier: CBS nhiều tầng, BP no-code, cost sheet realtime ✅ [57][58] | Có procurement + PO + hóa đơn/thanh toán | **LÀM P1**: change order có "schedule impact (days)" + revised completion date như Unifier ✅ [58] |
| SOV & payment application | Có (budget + cost pay app, billing period) ✅ [40] | Có (SOV, payment application, summary) ✅ [57] | Có invoice/thanh toán | **LÀM P1**: SOV theo CBS + pay app theo kỳ + retention |
| **Retention / bảo lãnh** | Có retention (release) ✅ [40] | Unifier "retention management" ✅ [52] | Chưa | **LÀM P0** (VN/EPC dùng nặng; cả hai đối thủ đều coi là tính năng hạng nhất) |
| Lien waiver / compliance hold | Qua GCPay ✅ [41] | Textura: hold tự động, waiver sub-tier ✅ [9] | Không | **KHÔNG làm** lien waiver (thể chế Mỹ); **HỌC cơ chế "hold khi thiếu chứng từ"** áp cho bảo lãnh/BHXH/nghiệm thu |
| Đối chiếu ERP | Agave/GCPay, core object list ✅ [43] | Gateway + OIC + mapping CBS→COA ✅ [52] | Chưa có connector | **LÀM P1**: connector ERP nội địa (MISA/Fast/Bravo…) — đây là lợi thế địa phương không ai đánh lại |

### 4.4 Hiện trường, dữ liệu, nền tảng

| Hạng mục | Autodesk | Oracle | Chúng tôi | Đề xuất |
|---|---|---|---|---|
| Daily report / field | Có, có offline ✅ [3] | Aconex Field + Mobile ✅ [50] | Có báo cáo ngày + progress entry | Giữ; thêm offline (P2) |
| QA/QC – NCR – HSE | Có quality/safety | Field + ITP + safety observation ✅ [50] | Có NCR/HSE + transition rules | Giữ (chúng ta chặt hơn ở luật chuyển trạng thái) |
| Analytics / dashboard | Insight Builder + Power BI template ✅ [6][42] | CIC Analytics + Insights ✅ [8] | Portfolio KPI, control center, S-curve, health index | Giữ; thêm "dashboard tự dựng" (P2) |
| AI | Assistant + Context + agent theo workflow ✅ [5] | CIC ML dự báo trễ; Unifier AI invoice intake; Textura Assistant ✅ [8][67][68] | AI routing (chat) | **HỌC cách làm**: agent *có ngữ cảnh dữ liệu dự án* (document agent, submittal-vs-spec, invoice intake) — nhưng chạy bằng LLM nội bộ/được kiểm soát |
| API / tích hợp | APS (Free/Flex/PayGo), Data Model API tính MB ✅ [36] | REST + Gateway + OIC ✅ [51] | Chưa có API công khai | **LÀM P2** (API + webhook, có rate limit & audit) |
| On-prem | **Không** | Một phần (P6, Unifier) ✅ [11][13] | **Có, một tenant riêng** | **lợi thế so với Autodesk/Oracle trong bảng này; CIC/MekongSoft cũng on-prem (xem 03-pmis-midmarket.md)** — bán bằng chứng cứ, không bán khẩu hiệu |
| Chủ quyền dữ liệu | Region nội dung, nhưng identity/hub ở Mỹ ✅ [25] | Region OCI; Aconex có FedRAMP/IL4 ✅ [16] | Dữ liệu ở hạ tầng khách | **LỢI THẾ** — đặc biệt hồ sơ tranh chấp, dữ liệu chi phí, dữ liệu cá nhân |
| i18n | Đa ngôn ngữ UI; tài liệu chủ yếu EN | EN + một số (Textura có FR từ 5/2026) ✅ [9] | VI/EN + `th()` | Giữ; VI là lợi thế thực dụng |
| Audit log | Có (SOC2 phủ) | Aconex audit bất biến, event log ✅ [59] | Có audit_log + txAudit | Giữ; bổ sung "immutable evidence" cho transmittal/mail |

---

## 5. Đề xuất ưu tiên

### 5.1 Nguyên tắc chọn

1. **Không đánh vào BIM.** Autodesk có 20 năm Revit + model ontology; ta có viewer. Đủ để *đọc* model, không đủ để *tranh*.
2. **Đánh vào chỗ dữ liệu nhạy cảm + pháp lý.** EVM, delay/TIA, transmittal, correspondence, retention — đây là nơi khách hàng (a) cần lưu vết, (b) không muốn dữ liệu ra nước ngoài, (c) sẵn sàng trả tiền vì liên quan tranh chấp/thanh toán.
3. **Học cách đóng gói, không học tính năng.** Autodesk dạy: chia tier để hạ ngưỡng vào (Essentials), bán theo giá trị (unlimited/EBA). Oracle dạy: biến *phương pháp* thành *sản phẩm* (DCMA 14-point thành CIC; lien waiver thành Textura).
4. **Đừng copy mô hình license của họ.** Per-seat × module × project-value là lý do khách ghét họ. Một tenant, giá theo dự án/quy mô, không true-up.

### 5.2 Lộ trình

**P0 — làm ngay (3 tháng), vì vừa rẻ vừa là "hào":**
1. **EVM chuẩn**: PV/EV/AC, CPI/SPI, CV/SV, EAC/ETC với ≥3 technique chọn theo WBS (giống P6 ✅ [49]); hiển thị theo kỳ và theo WBS; khoá sổ kỳ (period close) để số không đổi sau khi báo cáo.
2. **Baseline nhiều tầng có type** + chọn baseline cho EVM + so sánh 2 baseline cùng lúc (P6 cho 4, hiển thị 2 — ta làm 2 là đủ, đúng nhu cầu).
3. **Transmittal + Correspondence register**: đánh số duy nhất, thread trả lời, đính kèm bất biến, "ai gửi–gửi cho ai–khi nào–mã bản vẽ", xuất PDF có con dấu thời gian. Đây là tính năng **đắt giá nhất trên mỗi giờ code** trong danh sách.
4. **Retention/bảo lãnh**: giữ lại % theo hợp đồng, giải phóng theo mốc (nghiệm thu, hết bảo hành), sổ theo dõi bảo lãnh/thư tín dụng có ngày hết hạn + cảnh báo.

**P1 — 3–9 tháng:**
5. **Delay analysis / TIA**: nhập as-planned + as-built + updated, chạy window analysis, xuất báo cáo "sự kiện → ngày → hệ quả ngày" có audit trail; đây là chỗ dữ liệu tại chỗ có giá trị vì hồ sơ tranh chấp.
6. **DCMA 14-point + schedule quality score** (thuần tính toán, dùng lại được cho mọi dự án; CIC bán đúng thứ này ✅ [8]).
7. **Change order có schedule impact + revised completion date + version** (học field set của Unifier ✅ [58]); nối change order ↔ tiến độ ↔ thanh toán.
8. **SOV + payment application theo kỳ** gắn CBS, có "previous applications" và "materials billed".
9. **ITP**: inspection & test plan gắn submittal, sinh NCR khi fail, gộp vào hồ sơ bàn giao (học Aconex Field ✅ [50]).
10. **Connector ERP nội địa** (MISA/Fast/Bravo hoặc API khách): vendor, project, cost code, budget, commitment, change order, pay app — đúng danh sách core object Autodesk dùng ✅ [43], nhưng map sang chart of accounts Việt Nam.

**P2 — 9–18 tháng:**
11. Insight Builder nội bộ: dashboard tự dựng theo vai trò, template chia sẻ (học Autodesk ✅ [6]).
12. AI có ngữ cảnh: (a) document agent tìm trên tài liệu+metadata, (b) đối chiếu submittal với spec, (c) OCR hoá đơn → payment application (Unifier làm bằng OCI AI ✅ [67]). Chạy trên LLM được kiểm soát, có trích nguồn, có audit — khác biệt so với "chatbot".
13. API + webhook có rate limit, ký HMAC, log; **không** tính tiền theo MB (đừng lặp lại lỗi APS Data Model ✅ [36]).
14. Offline cho field (PWA + queue) — Autodesk có, ta chưa.

**KHÔNG làm (và nói rõ lý do với khách):**
- **BIM authoring / clash engine chuyên sâu**: đã có viewer + issue; clash thật cần geometry kernel. Tích hợp IFC/BCF là đủ.
- **Takeoff/estimating chuyên sâu**: Autodesk Takeoff + ProEst chiếm chỗ này; ta làm "nhập tiên lượng từ Excel/IFC" là đủ.
- **Marketplace/partner network**: cần quy mô; không có mạng thì marketplace vô nghĩa.
- **Lien waiver kiểu Mỹ**: thể chế không tồn tại ở VN.
- **Bán "neutral CDE" đa tổ chức**: Aconex thắng nhờ tính trung lập giữa các bên; ta bán cho *một chủ đầu tư/PMO*, nên tính năng "register riêng từng tổ chức" là thừa — chỉ cần phân quyền theo tổ chức trong một tenant.

### 5.3 Nơi nền tảng on-prem so với vendor cloud quốc tế có thể thắng

| Vũ khí | Vì sao đối thủ không theo được |
|---|---|
| **EVM + dữ liệu chi phí thật** | Autodesk không có EVM; Oracle có nhưng phải lên cloud. EVM đòi chi phí, lương, thầu phụ — dữ liệu doanh nghiệp không đưa ra ngoài |
| **Delay analysis / TIA** | Hồ sơ tranh chấp thường bị cấm lưu ngoài lãnh thổ/ngoài hệ thống của chủ đầu tư; Autodesk không có công cụ, Oracle Aconex buộc phải cloud |
| **Transmittal + correspondence như bằng chứng** | Aconex làm tốt nhưng **chỉ cloud**; lưu transmittal tại chỗ là thuộc tính dữ liệu, đối thủ VN on-prem cũng làm được (đặc biệt dự án có tranh chấp, dự án nhà nước) |
| **Retention/bảo lãnh + hold khi thiếu chứng từ** | Textura làm, nhưng là SaaS Mỹ + lien waiver; mô hình bảo lãnh VN không có sản phẩm nào phục vụ |
| **ERP nội địa** | Autodesk bán qua Agave/GCPay (hệ sinh thái Mỹ); Oracle qua Fusion/OIC. Không ai map MISA/Fast/Bravo |
| **Không true-up, không guest-seat** | Aconex tính guest là named user và tăng Project Value là tăng tiền ✅ [18]; ta bán một tenant, không đếm lại |
| **Chủ quyền dữ liệu tuyệt đối** | Autodesk: identity/hub ở Mỹ, nội dung có thể xử lý ngoài region ✅ [25]. Oracle: region OCI nhưng vẫn là cloud của họ |
| **i18n VI thật** | Cả hai đều "EN-first"; tài liệu, nhãn, báo cáo tiếng Việt là lợi thế triển khai |

---

## 6. Nguồn

Tất cả truy cập **2026-12-10**.

**Autodesk**
1. Autodesk — *Autodesk Construction Cloud is now Autodesk Forma* (24/03/2026) — https://adsknews.autodesk.com/en/news/autodesk-construction-cloud-is-now-autodesk-forma/ ✅
2. Autodesk — *Forma Rename* ghi trong Digital Builder, tháng 3/2026 — https://www.autodesk.com/blogs/construction/autodesk-forma-march-2026-construction-releases-built-for-whats-next/ ✅
3. AIBIMTool — *Autodesk Forma Pricing 2026* (đọc giá trên store Mỹ/Đức/Anh ngày 12/11/2026) — https://aibimtool.com/blog/autodesk-forma-pricing 🟡
4. Autodesk — *Forma Build product details / buy page* — https://www.autodesk.com/products/forma-build/overview ✅
5. Autodesk — *Meet Autodesk Assistant: AI-native intelligence in Forma* (25/03/2026, cập nhật 03/06/2026) — https://www.autodesk.com/blogs/construction/meet-autodesk-assistant-ai-native-intelligence-in-forma/ ✅
6. Autodesk — *Forma March 2026 Construction Releases* (70+ update) — https://www.autodesk.com/blogs/construction/autodesk-forma-march-2026-construction-releases-built-for-whats-next/ ✅
7. Oracle — *Aconex Construction Project Management Software* — https://www.oracle.com/construction-engineering/aconex/ ✅
8. Oracle — *Scheduling Insights Reference Guide (CIC Advisor)* — https://docs.oracle.com/cd/F33532_01/English/user/cic_ref_scheduling/cic_reference.pdf ✅
9. Oracle — *Textura Payment Management* + *Textura Mid-Year Roundup 2026* — https://www.oracle.com/construction-engineering/textura-construction-payment-management/ · https://www.oracle.com/customer-hub/construction-engineering/textura/roundups/july-2026/ ✅
10. Oracle — *Smart Construction Platform* — https://www.oracle.com/customer-hub/construction-engineering/smart-construction-platform/ ✅
11. Oracle Store — *Primavera P6 EPPM (On-Premises)*, 4.240 USD + 932,80 USD support — https://shop.oracle.com/pls/ostore/f?p=DSTORE:6:::::RP,6:P6_LPI,P6_PROD_HIER_ID:2873631014842000575190,2873671251822000742809 ✅
12. Taradigm — *Primavera Application Differences Datasheet* (P6 Professional 3.880 / EPPM 4.240) — https://www.taradigm.com/wp-content/uploads/2025/06/Taradigm-Primavera-Differences-Datasheet.pdf 🟡
13. Oracle — *Unifier Version 26 — On-Premises Guides* ("26.4 là cloud-only") — https://docs.oracle.com/en/industries/construction-engineering/primavera-unifier/26/onpremises.html ✅
14. Oracle — *Unifier 26 FAQ* (cloud 2 lần/năm, on-prem 1 lần/năm) — https://docs.oracle.com/en/industries/construction-engineering/primavera-unifier/26/faq.html ✅
15. Oracle — *What you should know before talking to your IT team about Aconex* (ISO 27001, chọn region, DR) — https://help.aconex.com/implementation/what-you-should-know-before-talking-to-your-it-team-about-aconex/ ✅
16. Oracle — *Aconex for Defense (FedRAMP Moderate, DISA IL4)* — https://www.oracle.com/construction-engineering/aconex-fedramp-construction-software/ ✅
17. Redress Compliance — *Oracle Construction & Engineering Licensing: Unifier, Aconex, P6 EPPM Decoded* (23/07/2026) — https://redresscompliance.com/oracle-primavera-unifier-aconex-licensing-2026 🟡 (số Unifier ~10.450 USD là **tham chiếu đại lý**, không phải giá Oracle công bố)
18. Oracle — *Aconex Cloud Services — Service Descriptions and Metrics* (10/09/2026) — https://www.oracle.com/contracts/docs/oracle-aconex-cloud-services-service-descriptions.pdf ✅
19. CostLoop — *Aconex Pricing 2026* (đọc danh sách giá public-sector Mỹ 21/05/2026) — https://costloop.app/blog/aconex-pricing/ 🔴 (giá thương mại không công bố; số 58 USD không rõ kỳ hạn)
20. Capterra — *Autodesk Forma (formerly ACC) Reviews* (4,3 · 2.216 review, cập nhật 26/11/2026) — https://www.capterra.com/p/218046/Autodesk-Construction-Cloud/reviews/ 🟡
21. Constructable — *ACC Reviews, Pricing, Alternatives* (20/04/2026) — https://constructable.ai/blog/autodesk-construction-cloud-reviews-pricing-alternatives 🟡
22. Software Advice — *ACC Pros and Cons* (phân tích 2.216 review) — https://www.softwareadvice.com/construction/autodesk-construction-cloud-profile/ 🟡
23. Capterra — *Oracle Aconex Reviews* (4,4 · 217 review, cập nhật 21/10/2026) + G2 — https://www.capterra.com/p/220249/Oracle-Aconex/reviews/ · https://www.g2.com/products/oracle-aconex/reviews?qs=pros-and-cons 🟡
24. G2 — *Compare Procore vs Oracle Aconex* — https://www.g2.com/compare/oracle-aconex-vs-procore 🟡
25. Autodesk — *Regional Offerings FAQ* (8 region; dữ liệu cá nhân/hub ở Mỹ) — https://help.autodesk.com/cloudhelp/ENU/Docs-About-ACC/files/Regional_Data_Storage.html ✅
26. BDC Network — *Autodesk mua PlanGrid 875 triệu USD, BuildingConnected 275 triệu USD* (20/12/2018) — https://www.bdcnetwork.com/building-technology/news/55162211/autodesk-is-spending-115-billion-to-acquire-two-construction-tech-providers 🟡
27. Autodesk — *Form 10-K FY2026* (mua Payapps trong FY2025) — https://investors.autodesk.com/static-files/b3be800e-0806-43a4-b40a-9a770dc85d54 ✅
28. BIMserver.center — *Plexos Project 2021* (sản phẩm Tây Ban Nha, không thuộc Autodesk) — https://store.bimserver.center/en/app/244/plexos_project_2021 🟡
29. Energy Exemplar — *PLEXOS early days* (phần mềm mô phỏng thị trường điện) — https://www.energyexemplar.com/blog/plexos-early-days 🟡
30. AlterSquare — *BIM 360 & ACC Pricing: Real Cost Breakdown* (20/07/2026; chiết khấu theo lô) — https://altersquare.io/blog/autodesk-bim-360-acc-pricing-cost-breakdown 🟡
31. ERP Research — *ACC Pricing 2026* — https://www.erpresearch.com/erp-add-ons/construction/autodesk-construction-cloud/pricing 🟡
32. Struvia — *ACC Pricing: Is It Worth the Cost?* (10/07/2026) — https://struvia.co/blog/autodesk-construction-cloud-pricing 🟡
33. Helonic — *ACC Pricing 2026* (AEC Collection 3.675 USD, 01/11/2026) — https://helonic.com/blog/autodesk-construction-cloud-pricing 🟡
34. Autodesk — *Terms of Use — Offering Types (Flex)* (13/11/2026) — https://www.autodesk.com/company/terms-of-use/en/offering-types-and-benefits ✅
35. Autodesk Platform Services — *APS Business Model Evolution* (Free/Prepay Flex/PayGo; tối thiểu 100 token, hết hạn 1 năm) — https://aps.autodesk.com/blog/aps-business-model-evolution ✅
36. Autodesk Platform Services — *Data Model APIs included with subscriptions* (AEC Data Model tính giá từ 06/10/2026, Data Out theo MB; hạn mức 100/25/350 MB) — https://aps.autodesk.com/blog/data-model-apis-included-subscriptions-plus-flexible-ways-scale ✅
37. Autodesk — *Forma Build* (cost, change order, payment application, workflow) — https://www.autodesk.com/products/forma-build/overview ✅
38. Autodesk — *Customer value / ACC roadmap* (portfolio: Build, Data Management, Takeoff, Operations, Preconstruction, Model Management, BuildingConnected, Assemble, ProEst, Pype) — https://www.autodesk.com/customer-value/aec/acc ✅
39. Autodesk — *Construction Expense and Cost Tracking* — https://construction.autodesk.com/tools/expense-and-cost-tracking/ ✅
40. Autodesk Help — *Payments / Cost Payment Application* (SOV, billing period, retention, overbilling, foreign currency) — https://help.autodesk.com/cloudhelp/ENU/Build-Cost/files/Cost_About_Payments.html · https://help.autodesk.com/cloudhelp/ENU/Build-Cost/files/payments/create-payment-applications/Create_Cost_Payments.html ✅
41. Autodesk — *Forma Build + GCPay: Cost Management in the Middle* (20/05/2026) — https://www.autodesk.com/blogs/construction/autodesk-forma-build-gcpay-a-new-integration-connecting-field-and-finance-is-here/ ✅
42. Autodesk — *January 2026 ACC Releases* (Data Connector, report templates, approval workflow) — https://www.autodesk.com/blogs/construction/january-2026-autodesk-construction-cloud-releases-built-for-whats-next/ ✅
43. Autodesk — *Connecting ERP Integration Series, Part 1 & 2* (Agave; core data: vendor/project/cost code/budget/commitment/change order/pay app) — https://www.autodesk.com/blogs/construction/connecting-erp-integration-series-part-1-connecting-forma-build-to-your-erp-with-agave/ · https://www.autodesk.com/blogs/construction/connecting-erp-integration-series-part-2-a-walkthrough-of-core-cost-management-workflows/ ✅
44. Autodesk — *Partner Finder* (accreditation, Specialized, ATC) — https://www.autodesk.com/support/partners ✅
45. Autodesk Trust Center — *Compliance (SOC 2 / SOC 3 coverage list)* — https://www.autodesk.com/trust/compliance ✅
46. Autodesk — *Professional Services* (gói giờ: Cost Management 24h, +ERP 40h, Quick Start 12h+2 ngày…) — https://construction.autodesk.com/services/ · https://learnacc.autodesk.com/page/training ✅
47. Autodesk — *Learning and Training Partners / Certification* — https://www.autodesk.com/partners/learning ✅
48. Banamind — *ACC Review* (triển khai 2–4 tháng, hợp đồng 15–60k USD) — https://banamind.ai/construction-progress-tracking/autodesk-construction-cloud-review-features-pricing-alternatives 🟡

**Oracle**
49. Oracle — *P6 EPPM Help* (baseline nhiều tầng, 4 baseline hiển thị, EVM = % × BAC, technique theo WBS, what-if, capacity planning) — https://docs.oracle.com/en/industries/construction-engineering/primavera-p6-project/26/p6-help/p6-eppm-help.pdf ✅
50. Oracle — *Aconex Model Coordination Datasheet* + *Aconex Field/ITP* (trong trang Aconex) — https://www.oracle.com/construction-engineering/aconex/model-coordination-datasheet/ ✅
51. Oracle — *Primavera Cloud* (OIC bundled 2 triệu message/tháng; sync Unifier↔P6 CBS) — https://www.oracle.com/construction-engineering/primavera-cloud-project-management/ ✅
52. Oracle — *Fusion Cloud ERP ↔ Primavera Unifier integration datasheet* (mapping CBS→COA, retention, PR/PO/payment) — https://www.oracle.com/a/ocom/docs/industries/construction-engineering/ce-integrated-fusion-cloud-primavera-unifier-ds.pdf ✅
53. Oracle — *P6 EPPM Licensing Information User Manual* (G57483-01, 10/2026; Peripheral Access; restricted-use WebLogic/WebCenter…) — https://docs.oracle.com/en/industries/construction-engineering/primavera-p6-project/26/p6-license/p6-eppm-licensing-information-user-manual.pdf ✅
54. Project Partners — *Using AI to Unlock Your Project Controls in Primavera* (cần cả CI analytics license và subscription hệ nguồn) — https://www.projectp.com/ppblog/2025/09/18/using-ai-to-unlock-your-project-controls-in-primavera/ 🟡
55. Oracle — *What is a reflection* (P6 Professional) — https://docs.oracle.com/en/industries/construction-engineering/primavera-p6-professional/26/pro-user/whatisareflection-21142a.html ✅
56. Aconex Solution Overview (bản PDF của đối tác, mô tả document register/transmittal/mail/Connected Cost) + imHORA *Document Control and Cost on Aconex* — https://prmyazilim.com/docs/aconex/Aconex_Solution_Overview.pdf · https://imhora.com/disciplines/qs-and-commercial/software-and-digital-qs/s7-3-document-control-and-cost-on-aconex/ 🟡
57. Oracle — *Unifier Business Processes User Guide* (uDesigner, SOV, payment application, change commit) — https://docs.oracle.com/en/industries/construction-engineering/primavera-unifier/26/business-process/business-processes-user-guide.pdf ✅
58. Oracle — *Change Order Business Process* (schedule impact days, revised completion date, financial summary) — https://docs.oracle.com/en/industries/construction-engineering/primavera-unifier/26/accelerator-user/changeorderbusinessprocess-10296629a.html ✅
59. Oracle Aconex — *Licensing/Implementation help* + *Solution Overview* (revision vs version, event log, transmittal cập nhật register) — https://help.aconex.com/tos/licensed-softwares/ ✅
60. Oracle Aconex — *Release notes January 2026 / February 2026* (Model viewer DWG/DGN, point cloud, ITP, comment management) — https://help.aconex.com/release-notes/january-2026/ ✅
61. Oracle — *P6 EPPM Training* (MyLearn: 300+ video, 14 ngôn ngữ) — https://docs.oracle.com/en/industries/construction-engineering/primavera-p6-project/26/training.html ✅
62. Oracle — *Aconex Accredited Professional Learning Subscription* / *Aconex Accredited* (assessment miễn phí từ 08/09) — https://learn.oracle.com/ols/home/aconex-accredited-professional-learning-subscription/80533 · https://shop.oracle.com/apex/f?p=DSTORE:2:::::RIR,RP,2:PROD_HIER_ID:38264394029109930365506637 ✅
63. Oracle — *Construction & Engineering Training and Certification* — https://oracle.com/education/training/construction/ ✅
64. Oracle — *CAIQ v4.0 for Primavera and Aconex Cloud Services* (10/2025) — https://www.oracle.com/a/ocom/docs/caiq-primavera-aconex-cloud-service.pdf ✅
65. Oracle — *Industries Cloud Services Pillar Document* (08/2026; audit, Aconex maintenance window, termination/deletion) — https://www.oracle.com/contracts/docs/gbu_cloud_services_pillar_0618_4492732.pdf ✅
66. Oracle — *P6 EPPM Installation and Configuration for On-Premises* — https://docs.oracle.com/en/industries/construction-engineering/ (nhánh P6 EPPM) ✅
67. Oracle — *Primavera Unifier AI-Driven Invoice Intake datasheet* (LLM + OCI AI Services, map tới CBS) — https://www.oracle.com/a/ocom/docs/industries/construction-engineering/ce-ai-driven-invoice-intake-ds.pdf ✅
68. Oracle — *Oracle AI Enables More Connected, Compliant Capital Projects* (14/04/2026; workflow summarization, OIC, safety advisor) — https://www.oracle.com/news/announcement/oracle-ai-enables-more-connected-compliant-capital-projects-2026-04-14/ ✅
69. Oracle — *Aconex Cloud Service Datasheet* (Mobile, Field, model coordination, no file size limit) — https://www.oracle.com/latam/a/ocom/docs/industries/construction-engineering/ce-aconex-cloud-service-ds.pdf ✅
70. Oracle — *Public Cloud Regions* (50+ region, 28 quốc gia) — https://www.oracle.com/cloud/public-cloud-regions/ ✅
71. SchedulePeek — *Primavera P6 price 2026* (P6 EPPM cloud 244 GBP/user/tháng, min 25; OPC 104 GBP, min 5; nguồn: Oracle UK G-Cloud 15, 01/2026) — https://schedulepeek.com/primavera-p6-price 🟡
72. Skyhigh PMO — *Primavera P6: three types* (perpetual vs SaaS; named user, không concurrent) — https://skyhighpmo.com.au/licensing-procurement/primavera-p6 🟡
73. Flexi-Project — *Primavera P6 cost* (giá Oracle Store 20/11/2026; support 22%) — https://flexi-project.com/primavera-p6-cost/ 🟡
74. Tested Intelligence — *Oracle Smart Construction Platform Review 2026* (không có rate card công khai, bán theo named-user SaaS) — https://testedintelligence.com/oracle-smart-construction-review/ 🟡

**Ghi chú về nguồn 🔴 (đã thử, không có số công khai):**
- **Giá thương mại Aconex / Unifier / P6 cloud / CIC / Textura**: không có bảng giá công khai. Đã thử trang sản phẩm Oracle (chỉ "Contact us"), Oracle Store (chỉ có P6 on-prem), *Service Descriptions and Metrics* (chỉ có metric, không có giá), danh sách giá public-sector Mỹ 21/05/2026 (bên thứ ba đọc lại, không rõ kỳ hạn).
- **Giá bundle/unlimited/EBA của Autodesk**: "Contact sales", không công bố.
- **Giá gói Professional Services của Autodesk**: công bố *phạm vi giờ*, không công bố *đơn giá*.
