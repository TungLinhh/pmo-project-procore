# PMIS tầm trung/doanh nghiệp cho chủ đầu tư — khảo sát đối thủ nghiệp vụ

**Ngày:** 2026-12-10 · **Phạm vi:** Trimble (e-Builder/Unity Construct, ProjectSight, Viewpoint Vista/Spectrum, AppXchange), Kahua, CMiC, Acumatica Construction, Sage 300 CRE/Intacct, IFS, SAP S/4HANA PS, Buildertrend/CoConstruct, PMWeb, nhóm quản lý danh mục đầu tư (stage-gate), và nghiệp vụ "quản lý dự án đầu tư xây dựng" kiểu Việt Nam.
**Không phải:** khảo sát Procore/Autodesk/Oracle Unifier (đã có ở file khác), khảo sát giá thầu thực tế.

---

## 0. Mười phát hiện trước khi đọc chi tiết

1. **Không một sản phẩm nào trong nhóm này có giá niêm yết cho phân khúc owner.** e-Builder, Kahua, CMiC, PMWeb, Vista, IFS, SAP đều "quote-only". Số duy nhất kiểm chứng được là **hồ sơ mua sắm công của Mỹ**: Cook County trả **501.366 USD/năm** cho e-Builder (gia hạn 10/2026–9/2027), National Gallery of Art **9.527,29 USD/năm**; Kahua: U.S. Secret Service **421.000 USD** (năm tùy chọn 1, 9/2026), Department of Veterans Affairs **129.500,95 USD** (9/2026–8/2027). Biên độ 50× giữa hai khách hàng cùng sản phẩm cho thấy giá ở đây là **giá quan hệ + quy mô chương trình**, không phải giá phần mềm.
2. **Toàn bộ khung pháp lý hướng dẫn Luật Xây dựng của Việt Nam vừa bị thay cùng một ngày 01/7/2026.** NĐ 217/2026 thay 175/2024, NĐ 206/2026 thay 10/2021, NĐ 210/2026 thay 37/2015 + 50/2021, NĐ 207/2026 thay 06/2021, NĐ 212/2026 về năng lực hành nghề; NĐ 254/2025 đã thay 99/2021 từ 26/9/2025. Đây là **cửa sổ cơ hội lớn nhất trong một thập kỷ**: mọi tài liệu, mẫu biểu, đề xuất giá trị của đối thủ ngoại vừa lỗi thời về mặt tham chiếu pháp lý, còn phần mềm nội địa phải viết lại.
3. **Hai con số của NĐ 210/2026 đổi hành vi nghiệp vụ, không chỉ đổi câu chữ:** tạm ứng **tối đa 30%** giá hợp đồng (trước là 50%), thanh toán **tối đa 14 ngày làm việc** kể từ khi nhận đủ hồ sơ hợp lệ. Đây là hai đồng hồ đếm ngược mà phần mềm phải chạy được, và là hai chỉ số mà lãnh đạo chủ đầu tư sẽ hỏi.
4. **Điểm yếu cấu trúc của nhóm owner-side ngoại không phải tính năng mà là mẫu biểu.** e-Builder/Kahua/PMWeb xuất được báo cáo, nhưng không sinh được **Mẫu 03.a (bảng thanh toán)**, bộ **01–07/QTDA + 11/QTDA** (quyết toán), **02.a–05.a/TT** (Kho bạc), biên bản nghiệm thu theo Phụ lục NĐ 207/2026. Đây là nơi một sản phẩm Việt đúng luật thắng tuyệt đối trước khi nói tới giá.
5. **Đối thủ nội địa đã đứng đúng chỗ đó.** PMS-ABCD (CIC) công bố: 10 bước từ chủ trương đến vận hành, RACI + thời hạn xử lý, nghiệm thu theo **NĐ 207/2026**, đối chiếu **4 cấp TMĐT–dự toán–hợp đồng–thanh toán**, KBNN mẫu 25/26/27, quyết toán **01–07/QTDA + 11/QTDA theo TT 91/2025/TT-BTC**, BIM 4 trạng thái ISO 19650, **RLS PostgreSQL**, Docker **on-prem**, AI tiếng Việt. MekongSoft có GPMB theo **Luật Đất đai 2024 + NĐ 88/2024 + NĐ 49/2026**, kế hoạch vốn – giải ngân – tạm ứng, và on-prem.
6. **"On-prem + RLS" không còn là lợi thế độc quyền của chúng tôi.** Cả PMS-ABCD (Docker on-prem, RLS) và MekongSoft (máy chủ riêng) đều công bố. Lợi thế thật phải dời sang **mẫu biểu pháp lý + engine kiểm tra tính đầy đủ hồ sơ**, không phải hạ tầng.
7. **Mô hình đóng gói đáng học nhất đến từ thị trường nhà ở, không phải thị trường dự án.** Buildertrend bỏ bảng giá niêm yết, chuyển sang **quote theo doanh thu xây dựng/năm** (11 bậc), **unlimited users mọi gói**. Họ bán theo *năng lực của công ty mua*, không theo *số người dùng* — đúng thứ chủ đầu tư Việt Nam cần (nhiều nhà thầu, ít người dùng nội bộ).
8. **Acumatica là mô hình định giá ngược lại và cũng rất đáng học:** tính theo **khối lượng giao dịch (CTV) + tài nguyên**, **không giới hạn user**. Với chủ đầu tư có hàng trăm nhà thầu truy cập, tính theo user là tự bắn vào chân.
9. **Mobile offline là điểm gãy của e-Builder:** app e-Builder **chỉ còn chế độ bảo trì** (chỉ vá bảo mật, không thêm tính năng) từ 2026, thay bằng Trimble Unity Field (offline đầy đủ). Kahua Offline có nhưng phải **bật theo domain**. Đây là khoảng trống cho một sản phẩm có nhật ký thi công offline thật.
10. **AI năm 2026 ở nhóm này vẫn là "trợ lý trên bản ghi"**, không phải tự động hoá nghiệp vụ: PMWeb AI Assistant mở/tạo record theo quyền; e-Builder AI Assistant còn Beta; Kahua bán "AI agent" + kBuilder Canvas (no-code sinh app). Chưa ai làm được thứ có giá trị nhất với chủ đầu tư: **đọc hồ sơ đến, đối chiếu với luật hiện hành, và chỉ ra chỗ thiếu trước khi trình duyệt**.

---

## 1. Cách đọc báo cáo này

- **[C]** = nhà cung cấp công bố chính thức (trang sản phẩm/giá/tài liệu help).
- **[B]** = bên thứ ba (trang so sánh, tổng hợp giá, hiệu chỉnh). Số của [B] **không dùng để lập ngân sách**, chỉ dùng để sense-check.
- **[S]** = hồ sơ mua sắm công (số tiền có thật, có kỳ hạn, nhưng gắn với một khách hàng cụ thể).
- **"?"** = không tìm thấy công bố. **Không** có nghĩa là sản phẩm không có.
- Mọi giá ghi bằng USD như công bố gốc; không quy đổi VND vì tỷ giá và thuế nhập khẩu phần mềm làm con số vô nghĩa.

---

## 2. Bản đồ thị trường: năm nhóm, không phải một

| Nhóm | Sản phẩm tiêu biểu | Bán cho ai | Đơn vị bán | Nơi tiền thật nằm |
|---|---|---|---|---|
| **A. Owner PMIS / capital program** | e-Builder (Unity Construct), Kahua, PMWeb | Chủ đầu tư, cơ quan nhà nước, PM/CM | Chương trình (portfolio) | License + implementation + cấu hình |
| **B. Contractor PM** | ProjectSight, Buildertrend | Nhà thầu, builder nhà ở | Dự án/người dùng/doanh thu | Seat + module |
| **C. Construction ERP** | CMiC, Vista, Spectrum, Acumatica, Sage 300 CRE, Intacct | Nhà thầu $20M–$1B | Module + user + kế toán | Accounting seat + implementation |
| **D. Enterprise EPC** | IFS, SAP S/4HANA PS | Tổng thầu EPC, tập đoàn | Tập đoàn, đa quốc gia | TCO $200K–5M+ |
| **E. Nội địa Việt Nam** | PMS-ABCD (CIC), MekongSoft, Greensys, FastCons, IBOM | Chủ đầu tư/Ban QLDA, nhà thầu VN | Hợp đồng triển khai | Cấu hình + đào tạo + cập nhật luật |

Điểm quan trọng: **A và E mới là đối thủ trực tiếp của chúng tôi.** B/C/D bán cho nhà thầu hoặc tập đoàn, mô hình dữ liệu xoay quanh *job cost* và *pay app*, không xoay quanh *nguồn vốn – giải ngân – quyết toán*.

---

## 3. Hồ sơ từng sản phẩm

### 3.1 Trimble Unity Construct (e-Builder)

| Hạng mục | Nội dung |
|---|---|
| Định vị | PMIS cho chủ đầu tư quản lý **chương trình đầu tư** (capital program), không phải một dự án. Tiền thân e-Builder, đổi tên thành Trimble Unity Construct. |
| Module chính [C] | Capital planning (ưu tiên/duyệt dự án, quản lý dòng tiền), **Funding allocation** (phân bổ nguồn vốn), Bidding (đấu thầu số), Business process automation, Schedule, Document management, Cost management (ngân sách–cam kết–thay đổi–chi phí), Reports & dashboards, Asset handover. |
| Đóng gói [B] | Ba gói: **Starter / Professional / Elite**. Submittals, Cost, Schedule, Planning, Bidding, e-Signature, Trimble Unity Field **chỉ có từ Professional**; Elite thêm data warehouse + môi trường trial dùng chung. Giới hạn API 15.000 → 30.000 call/ngày giữa Professional và Elite. |
| Giá | **Không công bố** — Trimble không có rate card. [S] Cook County (IL): 501.366 USD/năm (gia hạn 1/10/2026–30/9/2027, "software license and service agreement"). [S] National Gallery of Art: 9.527,29 USD/năm (1/10/2025–30/9/2026, không nêu số license). Các con số ~349 USD/user/năm trên Capterra/Software Advice là **suy ra từ giá tháng**, không phải bảng giá Trimble. |
| Dịch vụ | Triển khai + cấu hình quy trình + đào tạo, **bán riêng** và thường tách khỏi license (hồ sơ PCC ghi rõ hai dòng tiền). Có chương trình certification riêng. |
| Công nghệ [C][B] | Cloud đa vùng, có **GovCloud** và Canada; SSO/SAML; API có hạn mức theo gói; Trimble Identity (TID) làm SSO chung toàn hệ sinh thái. App di động e-Builder **vào chế độ bảo trì 2026** (chỉ vá bảo mật), thay bằng **Trimble Unity Field** (offline đầy đủ, GIS, passkey/Face ID). |
| Điểm mạnh | (1) Nghiệp vụ **funding allocation** — thứ hầu như không ai có; (2) quy trình cấu hình được ở mức "business process automation"; (3) danh tiếng và đường vào khu vực công Mỹ; (4) hệ sinh thái Trimble (Tekla, Connect, Field) cho BIM/field. |
| Điểm yếu | (1) Nặng, đắt, thời gian triển khai dài; (2) UI cũ, app mobile di sản; (3) **không có mẫu biểu pháp lý nào ngoài Mỹ**; (4) module phải mua theo gói — chủ đầu tư nhỏ phải trả cho cả chương trình; (5) đổi tên gây nhầm lẫn thị trường (hai tên cùng tồn tại trên web). |
| Đáng học | **Tách "kế hoạch vốn" khỏi "chi phí dự án"** thành hai module. Chúng tôi đang gộp; chủ đầu tư Việt Nam thì kế hoạch vốn là vòng đời riêng (trung hạn → năm → quý → mã nguồn KBNN). |

### 3.2 Trimble ProjectSight

| Hạng mục | Nội dung |
|---|---|
| Định vị | PM cho **nhà thầu** (submittals, RFI, bản vẽ, punch list, daily report) trong hệ sinh thái Trimble. |
| Đóng gói/giá [B] | Free (≤3 dự án, 2 GB, unlimited user, có RFI/submittal/punch list) · **Go 29 USD/user/tháng** (349 USD/user/năm) — thêm dự án không giới hạn, 15 GB, daily report, custom field, phân quyền · Enterprise (báo giá) cho ≥30 user. **Budget + change order + tích hợp Vista/Spectrum là add-on của Enterprise.** |
| Công nghệ [B] | Cloud, iOS/Android, AI hỗ trợ tách sheet bản vẽ khi upload, offline mobile, ISO 27001/SOC 2/SSO. |
| Điểm mạnh | Giá vào thấp, free tier thật, offline tốt, app AI đọc bản vẽ. |
| Điểm yếu | **Không phải sản phẩm owner-side**: không có capital planning, không funding, không quyết toán. Chi phí thật nằm ở Enterprise. |
| Đáng học | Cách **dùng free tier làm phễu** và cách **AI tách/đánh phiên bản bản vẽ khi upload** — đúng bài toán "upload + phân loại" của chúng tôi, nhưng họ làm ở tầng sheet/version. |

### 3.3 Trimble Viewpoint Vista / Spectrum (+ Trimble Construction One)

| Hạng mục | Nội dung |
|---|---|
| Định vị | Construction ERP (job cost, kế toán, payroll, thiết bị) cho nhà thầu lớn. **Vista**: cấu hình sâu, nhiều pháp nhân, vẫn hỗ trợ **on-prem/hosted**; **Spectrum**: bản web-native trên **Azure** cho nhà thầu $20M–$250M. Cả hai thuộc Trimble Construction One (TC1). |
| Giá | Không công bố. [B] Vista/Spectrum thường được mô tả ở tầng "upper mid-market", ước vài chục đến vài trăm USD/user/tháng + phí triển khai; các con số lan truyền mâu thuẫn nhau và không ai ngoài hợp đồng kiểm chứng được. |
| Độ phủ module [B] | 11/20 module trong khung đánh giá: **có** cost control/budgeting, contracts & variations; **không thấy** estimating/BOQ, tendering, planning/scheduling. |
| Điểm mạnh | Kế toán công trình sâu (WIP, progress billing, retainage, payroll liên bang/công đoàn), đa pháp nhân. |
| Điểm yếu | Không có planning/scheduling native; bản địa hoá gắn chặt US/Canada; triển khai tính bằng quý; **Vista là client nặng, không phải SaaS tab**. |
| Đáng học | **Định vị theo hình thức pháp nhân** (một pháp nhân vs nhiều pháp nhân) thay vì theo số user — gợi ý cho việc đóng gói nhiều tenant của chúng tôi. |

### 3.4 Trimble App Xchange (trước là Ryvit)

| Hạng mục | Nội dung |
|---|---|
| Vai trò [C] | Lớp tích hợp low-code giữa PM ↔ ERP ↔ field. Cài agent trong môi trường ERP cloud của khách, map trigger/action, không cho app ngoài query thẳng DB. |
| Quy mô [C] | Trimble công bố "đã tác động tới **10 tỷ USD** khối lượng xây dựng". Tích hợp native sâu giữa Vista, Spectrum, ProjectSight, Unity Construct. |
| Đáng học | **Biến tích hợp thành sản phẩm, không phải dự án.** Chúng tôi hiện tích hợp bằng route + upload thủ công; một "connector registry" có version, log, retry, cảnh báo lệch số sẽ là tính năng bán được cho chủ đầu tư có ERP (Bravo, Fast, SAP). |

### 3.5 Kahua

| Hạng mục | Nội dung |
|---|---|
| Định vị | Nền tảng PMIS **cấu hình được** cho chủ đầu tư/cơ quan chính phủ và cả GC/sub, định hướng "asset-centric". |
| Module chính [C] | Portfolio & project, document/workflow (RFI, submittal, design review, meeting), cost & financial governance (ngân sách, hợp đồng, cam kết, thay đổi, hóa đơn, **pay application**), reporting; **specialty apps**: Capital Planning, **Sources of Funds** (nguồn vốn, phân bổ, dự trữ), Project Pipeline (capture → score → approve), Cashflow Forecasting, Kahua Analytics, Program Summary, eDiscovery, Asset-Centric PM, Commissioning, Closeout, Facility Conditions, KCappture (360°), Checklists, Inspections, Risk suite, CMMC readiness, Safety suite, Bid Management, Schedule (MS Project/P6), Healthcare risk. |
| Đóng gói/giá [C] | Ba nhóm người mua: **Owners & Program Managers**, **General Contractors**, **Specialty Contractors** (Essentials/Premium cho nhà thầu). Không có bảng giá — "package + specialty app + deployment". [S] USSS 421.000 USD/năm; VA 129.500,95 USD/năm (qua reseller Redhawk). |
| Công nghệ [C][B] | Cloud; **FedRAMP Authorized** (PMIS đầu tiên cho phép AI trong biên giới liên bang); **kBuilder** low-code (kBuilder Canvas: AI sinh app/workflow bằng ngôn ngữ tự nhiên, 2/2026); **Kahua Offline** phải bật theo domain; mobile iOS/Android miễn phí; EVM có brochure riêng (schedule + cost + budget + forecast trên một dashboard). Hosting AWS tách khỏi stack thương mại (theo nguồn thứ ba). |
| Điểm mạnh | (1) **Config bằng low-code, không cần vendor release** — đúng lợi thế cấu trúc trước pháp luật thay đổi; (2) phủ **nguồn vốn** (Sources of Funds) mà e-Builder chỉ làm một phần; (3) chứng chỉ FedRAMP mở cửa khu vực công; (4) EVM thật. |
| Điểm yếu | (1) Cấu hình nhiều = triển khai nặng, phụ thuộc đối tác; (2) giá theo chương trình, không có bậc cho đơn vị 5–20 dự án; (3) không có mẫu biểu ngoài Mỹ; (4) hệ sinh thái app rộng nhưng chất lượng không đều (nhiều app ở mức checklist). |
| Đáng học | **kBuilder là bài học chiến lược, không phải tính năng**: cho khách tự định nghĩa quy trình thì mỗi nghị định mới là cơ hội bán, không phải chi phí bảo trì. Và **Sources of Funds** là module chúng tôi thiếu hoàn toàn. |

### 3.6 CMiC

| Hạng mục | Nội dung |
|---|---|
| Định vị | Construction ERP **một cơ sở dữ liệu duy nhất** cho kế toán + project controls + HR + field. Khoảng **1/4 ENR Top 400** dùng [B]. |
| Module [B] | Project controls (ngân sách, dự báo, cam kết, progress billing, AIA-style application, retainage), Field (daily journal, timesheet, PO hiện trường, punch list, mobile), Equipment (chi phí, bảo trì, định mức nội bộ), Analytics, Portal cho owner/architect/sub. Finance & accounting, HR & payroll mạnh; supply chain/inventory/procurement ở mức trung bình; **BIM: không** theo bảng so sánh. |
| Giá | Không công bố. [B] **50.000–150.000+ USD/năm** trước dịch vụ; triển khai **6–18 tháng, 100K–500K USD**. Có **on-premise** (cùng SaaS/private cloud) — hiếm trong nhóm này. |
| Điểm mạnh | Một DB thật (không phải tích hợp), độ sâu job cost/WIP, chạy được on-prem, đã chứng minh ở quy mô lớn. |
| Điểm yếu | Không có estimating/takeoff native [B]; UI nặng; triển khai là dự án chuyển đổi tổ chức; **không có owner-side** (không có funding/quyết toán chủ đầu tư). |
| Đáng học | **"Một DB" là lập luận bán hàng mạnh**: mọi con số về cùng một nguồn. Chúng tôi cũng có một Postgres + RLS — hạ tầng ngang các đối thủ nội địa, không phải điểm khác biệt. |

### 3.7 Acumatica Construction Edition

| Hạng mục | Nội dung |
|---|---|
| Định vị | Cloud ERP tầm trung, construction là **edition** (không phải module gắn thêm). |
| Mô hình giá [B] | **Không tính theo user** — tính theo **tài nguyên + khối lượng giao dịch thương mại (CTV)**, user không giới hạn. Construction Edition ước **30.000–120.000 USD/năm**; Acumatica tự quảng cáo "từ dưới 1.500 USD/tháng"; triển khai 60.000–100.000+ USD. |
| Module [B] | Financials, Project accounting (budget, cost code, doanh thu, cam kết, billing, lợi nhuận), Construction management (change request/order, retainage, subcontract, compliance, joint payment), Field (daily report, issue, photo, drawing log, submittal, mobile). **BIM: không.** |
| Điểm mạnh | Giá theo giá trị sử dụng chứ không theo đầu người — rất hợp mô hình nhiều nhà thầu; cloud hiện đại; đa công ty không phụ phí. |
| Điểm yếu | Nghiệp vụ construction **Mỹ** (AIA billing, prevailing wage); không có tender/BOQ; không có EVM; vẫn cần đối tác triển khai. |
| Đáng học | **Định giá theo khối lượng giao dịch** là cách duy nhất để không trừng phạt khách hàng vì mời nhiều nhà thầu vào hệ thống. Nếu chúng tôi bán theo user, chủ đầu tư sẽ chỉ mua 5 account và tiếp tục dùng Excel cho nhà thầu. |

### 3.8 Sage 300 CRE / Sage Intacct Construction

| Hạng mục | Nội dung |
|---|---|
| Định vị | Sage 300 CRE: ERP Windows server cho nhà thầu $25M–$500M, mô-đun theo nhu cầu (core financials, property management, project management, service, estimating, document). **Sage đang hướng khách chuyển sang Intacct**. Intacct Construction: cloud-native financials + project accounting, mạnh multi-entity, AIA billing, retainage, WIP, percent-complete. |
| Giá [B] | Sage 300 CRE: thuê bao **~100–150 USD/user/tháng** hoặc vĩnh viễn 3.500–6.000 USD/user + bảo trì 18–22%/năm; triển khai 20K–100K. Intacct: báo giá thật của một đối tác — **Construction Essentials 14.400 USD/năm (1 accounting seat)**, +3.480 USD/user kế toán, +960 USD/PM-giám sát, +1.860 USD/10 field employee, +2.500 module Foundations, +2.280 license Web Services cho **mỗi** tích hợp, +10% phụ phí sandbox; đối tác hỗ trợ ~1.500 USD/tháng. |
| Điểm mạnh | Kế toán mạnh, đa thực thể, thị trường thứ cấp lớn (kế toán viên biết dùng). |
| Điểm yếu | 300 CRE là sản phẩm **hết vòng đời** (Sage tự khuyên chuyển); Intacct là "general ledger + construction gắn sau" [B]; **tính tiền theo từng tích hợp** — mô hình ngược với mở. |
| Đáng học | **Đóng gói theo "seat chức năng"** (accounting / PM / field) thay vì một loại seat: gợi ý cho bảng giá của chúng tôi (PM, kế toán, nhà thầu, lãnh đạo đọc). |

### 3.9 IFS Cloud (Construction & Engineering)

| Hạng mục | Nội dung |
|---|---|
| Định vị | ERP + EAM + field service cho **EPC/asset-intensive**. Vertical thiết kế sẵn, không phải ERP generic + module dự án. |
| Module [B][C] | 15/20 module: planning/scheduling, cost control/budgeting, contracts & variations, progress billing/IPC, procurement, subcontract, inventory, equipment. **Không thấy** estimating/BOQ, tendering. Project Cost Control gồm 4 khối: Schedule of Work, Project Management, **Project Budgeting & Forecasting**, Risk Management. EPC: quản lý hợp đồng/claim theo baseline lump-sum, mua thiết bị long-lead + expediting, **định giá tiến độ thầu phụ + payment application**, **EVM ở mức control account**, commissioning → handover sang EAM. |
| Giá [B] | Enterprise quote; chỉ số tham chiếu ~**100 USD/user/tháng**; **TCO 200K–1M+ USD**; go-live **6–14 tháng**. |
| Điểm mạnh | Duy nhất trong nhóm có **EVM thật + asset handover + EAM** trong một lõi; xử lý claim/compensation event như nghiệp vụ hạng nhất. |
| Điểm yếu | Không có estimating/tender → vẫn phải mua thêm; chi phí và thời gian chỉ hợp tập đoàn; bản địa hoá pháp lý VN = 0. |
| Đáng học | **"Schedule of Work" là cầu nối giữa hợp đồng và tiến độ** — đúng chỗ chúng tôi đang nối bằng BOQ + activity thủ công. Và mô hình **claim/compensation event** là thứ chủ đầu tư Việt Nam cần cho phụ lục điều chỉnh hợp đồng. |

### 3.10 SAP S/4HANA Project System (cho EPC)

| Hạng mục | Nội dung |
|---|---|
| Mô hình dữ liệu | **WBS element** là trung tâm: mọi chi phí (PO, lương, hóa đơn thầu phụ) treo vào WBS; **network/activity** cho tiến độ; **budget + availability control**; **settlement rule** đưa chi phí sang FI/asset; **milestone billing**; **percent-of-completion (ASC 606)**. Mọi bút toán vào **universal journal** (một bảng thật). |
| Giá [B] | "Pricing on request"; **TCO 500K–5M+ USD**. |
| Điểm mạnh | Mô hình chi phí–hợp đồng–tài sản chuẩn mực nhất thế giới; hợp nhất đa quốc gia/JV; tích hợp Primavera và engineering document control. |
| Điểm yếu | Không dùng được cho đơn vị < 500 người; mọi thay đổi = dự án tư vấn; **không có khái niệm "hồ sơ hoàn công"**. |
| Đáng học | **WBS + settlement rule**: một dự án đầu tư xây dựng VN kết thúc bằng việc hình thành tài sản cố định — chúng tôi chưa có đường đi từ chi phí dự án → tài sản → khấu hao. Đây là chỗ nối nghiệp vụ "quyết toán" với "vận hành". |

### 3.11 Buildertrend / CoConstruct (nhà ở)

| Hạng mục | Nội dung |
|---|---|
| Định vị | Quản lý kinh doanh builder nhà ở/remodel: báo giá – hợp đồng – lựa chọn vật liệu (selections) – tiến độ – trao đổi khách hàng – bảo hành. |
| Đóng gói/giá [B] | **Bỏ giá niêm yết** (2025–2026), chuyển **quote theo doanh thu xây dựng/năm, 11 bậc**. Bậc cuối niêm yết (12/2024, annual): Essential 449, Advanced 719, Complete 989 USD/tháng (month-to-month 499/799/1.099). **Unlimited user + unlimited dự án mọi gói.** Onboarding 400–1.500 USD. Ước tính 20 nhân sự, doanh thu 1–5M: 9.000–14.000 USD/năm. Từ 2026 có báo cáo giá tăng ~65% hậu sáp nhập. |
| CoConstruct | **Không còn bán cho khách mới**; khách cũ được thêm dự án đến **31/3/2027** rồi mặc định chuyển sang Buildertrend. Giá cũ khởi điểm ~99 USD/tháng (Active 199 / Plus 399 theo một nguồn). |
| Điểm mạnh | Sản phẩm cho **người mua không chuyên** (chủ nhà) — portal selections/approval là chuẩn mực; giá theo quy mô doanh nghiệp; unlimited user. |
| Điểm yếu | Chỉ nhà ở; tài chính nông; không BOQ/đấu thầu/EVM; đang bị ghét vì tăng giá sau sáp nhập (bài học về niềm tin giá). |
| Đáng học | (1) **Bán theo doanh thu/khối lượng công việc, không theo seat** — mô hình đúng cho chủ đầu tư có nhiều bên; (2) **selections** = "phê duyệt vật liệu có ảnh hưởng chi phí": chúng tôi có submittal nhưng không nối submittal → thay đổi giá trị hợp đồng; (3) bài học ngược: **bỏ giá niêm yết làm mất niềm tin và tạo cửa cho đối thủ công khai giá**. |

### 3.12 PMWeb

| Hạng mục | Nội dung |
|---|---|
| Định vị | "Lifecycle project management platform **purpose-built for owner-operators**" — 18+ năm, 20+ quốc gia; khách tham chiếu: Harvard, sân bay Atlanta, United Nations, Brookfield, Regions Bank. |
| Module/đóng gói [C][B] | Modular; **Quick Start 4 hoặc 8 tuần** cho các module cần trước; các gói "Portfolio Growth" (kiểm soát danh mục + phân tích + tích hợp chuẩn) và "Enterprise Owner-Operator" (đa danh mục, tự động hoá, success manager, hợp đồng nhiều năm). Multi-currency, planning 5+ năm, một SSO thay "hơn 25 giải pháp". |
| Giá | **Không công bố**, quote theo quy mô/module/kỳ hạn. |
| Công nghệ [C][B] | Cloud **hoặc on-prem/self-hosted, thậm chí "fully offline"** (qua đối tác APAC); **PMWEB 2026** (7/2026): AI Assistant trên mọi record page (tìm/mở/tạo record theo quyền), AI Document Summarization, bulk zip upload, SAML. Ghi chú quan trọng: **model AI gọi API ngoài, không chạy trong on-prem/sovereign cloud** — chủ đầu tư nhà nước cần biết điều này. |
| Điểm mạnh | Đúng phân khúc owner-operator nhất trong nhóm; on-prem + offline thật; lộ trình 4–8 tuần (nhanh hơn nhiều so với e-Builder/Kahua); giá thường được coi là mềm hơn ở cùng quy mô. |
| Điểm yếu | Không có estimating/field sâu; người dùng phản ánh **báo cáo phải xuất Excel mới dùng được** (đánh giá trên Capterra); không có pháp lý VN; app mobile yếu. |
| Đáng học | **Quick Start 4 tuần** là cách định giá dịch vụ thông minh: bán một phần trước, mở rộng sau. Và sự thật thà về "AI gọi API ngoài" là chuẩn minh bạch chúng tôi nên theo (nhất là với dữ liệu nhà nước). |

### 3.13 Nhóm quản lý danh mục đầu tư: stage-gate, gate review, funding, benefits

Đây là lớp **trước khi có dự án** — nơi chủ đầu tư quyết định tiêu tiền. Các sản phẩm:

| Sản phẩm/nhóm | Cơ chế cốt lõi | Liên hệ với chúng tôi |
|---|---|---|
| **Kahua Capital Planning + Project Pipeline + Sources of Funds** [C] | Ý tưởng → chấm điểm → duyệt → thành dự án có quản trị; nguồn vốn/appropriation/reserve đi từ ngân sách → cam kết → thanh toán. | Gần nhất với "portfolio KPI" của chúng tôi nhưng có **tiền** phía sau. |
| **e-Builder Capital Planning + Funding Allocation** [C] | Chuẩn hoá quy trình lập kế hoạch, ưu tiên/duyệt, quản lý dự báo dòng tiền, tránh thiếu hụt vốn. | Chúng tôi thiếu cả hai. |
| **IFS Copperleaf** [C] | Tối ưu phân bổ vốn theo ràng buộc tài nguyên/thời gian/rủi ro, đánh giá hàng nghìn tổ hợp đầu tư thay vì chấm điểm chủ quan. | Quá xa; nhưng khái niệm "tối ưu theo ràng buộc" đáng mượn cho what-if vốn. |
| **Finario** [C] | Mỗi đề xuất vốn có 3 phiên bản câu chuyện (xấu/chuẩn/tốt), chấm theo tiêu chí cấu hình (chi phí, ROI, rủi ro). | Rất hợp để làm "kịch bản vốn" — mở rộng tự nhiên của what-if CPM. |
| **capitalproject.ai** [B] | **Stage-gate readiness scoring**: mỗi dự án có điểm sẵn sàng theo yêu cầu của cổng kế tiếp (hoàn thiện thiết kế, tình trạng phép, cam kết nhà cung cấp). | Đúng thứ chúng tôi có thể làm tốt hơn vì đã có dữ liệu thật của dự án. |
| **Stage-Gate® (mô hình)** [C] | Cổng go/kill + phân bổ nguồn lực; chuẩn trong NPD, được bê sang capex. | Từ vựng để bán cho lãnh đạo: "cổng chuẩn bị đầu tư / cổng khởi công / cổng quyết toán". |

**Nhận định:** không ai trong nhóm này làm *gate review theo pháp luật Việt Nam* (thẩm định BCNCKT, thẩm định thiết kế, cấp phép, nghiệm thu). Cổng của họ là cổng **quản trị nội bộ**; cổng của chủ đầu tư VN là cổng **có văn bản pháp lý**. Đây là khoảng trống lớn: một "gate engine" gắn mỗi cổng với danh mục hồ sơ bắt buộc + thẩm quyền + thời hạn.

---

## 4. So sánh chéo

### 4.1 Ma trận năng lực

Ký hiệu: ● có/mạnh · ◐ có một phần · ○ không có/không thấy công bố · ? không tìm thấy thông tin.

| Sản phẩm | Owner-side | Contractor | On-prem | Giá công khai | EVM | Submittal / transmittal | ERP tích hợp | Tiếng Việt | AI | Mobile offline |
|---|---|---|---|---|---|---|---|---|---|---|
| Unity Construct (e-Builder) | ● | ○ | ○ | ○ | ○ | ● | ◐ (qua AppXchange) | ○ | ◐ (AI Assistant beta) | ◐ (app cũ bảo trì; Field thay thế) |
| ProjectSight | ○ | ● | ○ | ● (Free/Go 29 USD) | ○ | ● | ◐ (Vista/Spectrum, Enterprise) | ○ | ● (AI tách bản vẽ) | ● |
| Viewpoint Vista/Spectrum | ○ | ● | ● (Vista) | ○ | ○ | ◐ | ● (native TC1) | ○ | ? | ◐ |
| Kahua | ● | ● | ○ | ○ | ● | ● | ◐ | ○ (đa ngôn ngữ nói chung) | ● (AI agent, kBuilder Canvas) | ◐ (phải bật) |
| CMiC | ○ | ● | ● | ○ | ◐ (WIP/progress) | ◐ | ● (một DB) | ○ | ? | ◐ |
| Acumatica CE | ○ | ● | ● | ◐ (từ <1.500 USD/th) | ○ | ◐ | ● | ○ | ? | ◐ |
| Sage 300 CRE | ○ | ● | ● | ○ | ○ | ◐ | ● | ○ | ○ | ○ |
| Sage Intacct Constr. | ○ | ● | ○ | ○ | ○ | ◐ | ● | ○ | ◐ | ◐ |
| IFS Cloud | ◐ (EPC owner) | ● | ● | ○ | ● | ◐ | ● | ○ | ● | ◐ |
| SAP S/4HANA PS | ◐ | ● | ● | ○ | ● (progress analysis) | ○ (cần DMS ngoài) | ● | ○ | ● (Joule) | ○ |
| Buildertrend | ○ (chủ nhà) | ● (nhà ở) | ○ | ○ (bỏ 2025) | ○ | ◐ (selections) | ◐ (QBO/Xero) | ○ | ◐ | ● |
| PMWeb | ● | ○ | ● | ○ | ◐ | ● | ● | ○ | ● (AI Assistant 2026) | ◐ |
| PMS-ABCD (CIC) | ● | ◐ | ● (Docker) | ○ | ○ | ◐ | ○ | ● | ● | ◐ (PWA) |
| MekongSoft QLDA | ● | ○ | ● | ○ | ○ | ○ | ○ | ● | ● | ◐ |
| **Chúng tôi (PMO)** | ● | ◐ | ● | ○ | ◐ (S-curve/health, chưa BCWP) | ● | ◐ | ● (VI/EN) | ● (routing) | ? |

Ô "Tiếng Việt" của sản phẩm ngoại: **không nhà cung cấp nào công bố bản địa hoá tiếng Việt hoặc mẫu biểu pháp lý VN**. Đây là suy luận có căn cứ (họ chỉ công bố bản địa hoá Mỹ/Canada/Anh, hoặc "multi-language" chung chung không nêu VI), không phải khẳng định tuyệt đối.

### 4.2 Mô hình đóng gói — bảng so sánh cách tính tiền

| Mô hình | Ai dùng | Ưu cho nhà cung cấp | Ưu cho khách | Rủi ro |
|---|---|---|---|---|
| **Theo user** | ProjectSight, Intacct (theo loại seat), nhiều SaaS | Doanh thu tuyến tính với quy mô khách | Dễ hiểu | **Trừng phạt khách mời nhà thầu** → hệ thống chỉ có 5 người dùng, dữ liệu vẫn ở Excel |
| **Theo module** | e-Builder, CMiC, Sage 300 | Bán chéo, giá trị cao | Trả cho thứ dùng | Khóa chức năng thiết yếu ở gói cao (submittal chỉ từ Professional) |
| **Theo khối lượng giao dịch** | Acumatica (CTV), SAP (gián tiếp) | Bền vững, không phụ thuộc headcount | **User không giới hạn** | Khó dự báo chi phí khi tăng giao dịch |
| **Theo doanh thu khách hàng** | Buildertrend (11 bậc) | Bắt được giá trị khách nhận | Công bằng theo quy mô | Mất minh bạch, mở cửa đối thủ công khai giá |
| **Hợp đồng chương trình** | e-Builder, Kahua, PMWeb, IFS, SAP | Giá trị hợp đồng lớn, nhiều năm | Được tư vấn/cấu hình sâu | 50× biên độ giữa các khách; chu kỳ bán 6–18 tháng |
| **Triển khai + cập nhật luật** | PMS-ABCD, MekongSoft, Greensys | Doanh thu dịch vụ lặp lại | Đúng luật, đúng mẫu biểu | Phụ thuộc nhà cung cấp; khó mở rộng |

---

## 5. Nghiệp vụ "quản lý dự án đầu tư xây dựng" kiểu Việt Nam

### 5.1 Mô hình chủ thể (ai làm gì)

| Chủ thể | Vai trò pháp lý | Hệ thống phải phục vụ gì | Sản phẩm ngoại có? |
|---|---|---|---|
| **Người quyết định đầu tư** | Phê duyệt chủ trương, BCNCKT, tổng mức đầu tư, quyết toán | Cổng phê duyệt + bảng điều khiển danh mục + cảnh báo vượt trần | ◐ (capital planning, nhưng không theo thẩm quyền VN) |
| **Chủ đầu tư** | Chịu trách nhiệm toàn bộ; lập hồ sơ hoàn thành công trình (NĐ 207/2026 Điều 28) | Toàn bộ vòng đời + kho hồ sơ + mẫu biểu | ○ |
| **Ban QLDA / thuê tư vấn QLDA** (Điều 62 Luật Xây dựng 2014, sửa đổi bởi 62/2020/QH14) | Điều hành dự án theo uỷ quyền | Dashboard điều hành, RACI, thời hạn xử lý, giao việc | ◐ |
| **Tư vấn thiết kế / thẩm tra** | Sản phẩm thiết kế + báo cáo thẩm tra | Nộp/nhận hồ sơ, phiên bản, BIM | ◐ (document mgmt) |
| **Tư vấn giám sát (TVGS)** | Xác nhận khối lượng, chất lượng, ký nhật ký/nghiệm thu | Duyệt nhật ký, nghiệm thu, từ chối + lý do | ○ (không có vai trò TVGS) |
| **Nhà thầu** | Thi công, lập nhật ký, bản vẽ hoàn công, đề nghị thanh toán | Mobile offline, nhật ký, Mẫu 03.a, hồ sơ | ◐ (sub portal, nhưng mẫu Mỹ) |
| **Kho bạc Nhà nước** | Kiểm soát chi, thanh toán vốn đầu tư công | Hồ sơ gửi KBNN theo mẫu 02.a–05.a/TT; đối chiếu mã nguồn vốn | ○ |
| **Cơ quan chuyên môn về xây dựng** | Thẩm định, cấp phép, kiểm tra nghiệm thu | Nộp hồ sơ, trạng thái, BIM thay bản vẽ giấy | ○ |

### 5.2 Ba giai đoạn và điểm rơi dữ liệu

Chuẩn cũ (NĐ 15/2021) chia **chuẩn bị đầu tư → thực hiện đầu tư → kết thúc đầu tư và bàn giao**. Bộ 2026 giữ khung này nhưng đổi toàn bộ văn bản dưới nó (NĐ 217/2026 thay 175/2024, mà 175/2024 đã thay 15/2021).

| Giai đoạn | Công việc | Dữ liệu phát sinh | Hệ thống phải giữ |
|---|---|---|---|
| **Chuẩn bị** | Chủ trương → BCNCKT → thiết kế – dự toán → KHLCNT/kế hoạch vốn | TMĐT, dự toán, giá gói thầu, nguồn vốn, quyết định | Đối chiếu **TMĐT ≥ dự toán ≥ giá gói ≥ giá hợp đồng** ngay từ đầu |
| **Thực hiện** | Đấu thầu → hợp đồng → thi công → nghiệm thu → thanh toán | Hợp đồng + phụ lục, bảo lãnh, nhật ký, biên bản nghiệm thu, bảng thanh toán, giải ngân | Truy vết **một dòng khối lượng** từ nhật ký → nghiệm thu → Mẫu 03.a → chứng từ KBNN |
| **Kết thúc** | Nghiệm thu hoàn thành → hồ sơ hoàn công → quyết toán A-B → quyết toán dự án → bàn giao → bảo hành | Bản vẽ hoàn công, hồ sơ hoàn thành, báo cáo quyết toán, tài sản hình thành | Sinh **bộ mẫu quyết toán** + danh mục hồ sơ hoàn công + sổ tài sản |

### 5.3 Bản đồ văn bản pháp lý — trạng thái 2026 (quan trọng nhất của báo cáo này)

| Mảng nghiệp vụ | Văn bản **đang áp dụng** | Thay thế | Hiệu lực | Hệ quả cho phần mềm |
|---|---|---|---|---|
| Trình tự, thẩm định, cấp phép, quản lý thi công (thủ tục) | **NĐ 217/2026/NĐ-CP** | 175/2024 (trước đó là 15/2021) | 01/7/2026 | Toàn bộ "10 nấc pháp lý" phải vẽ lại theo 217 |
| Tổng mức đầu tư, dự toán, định mức, giá gói thầu | **NĐ 206/2026/NĐ-CP** + TT 36/2026, 37/2026, 38/2026/TT-BXD | 10/2021, TT 11/2021, TT 12/2021 + 09/2024 | 01/7/2026 | Bộ định mức mới ⇒ mọi bảng dự toán cũ sai số; đối chiếu 4 cấp phải theo cơ cấu chi phí mới |
| Hợp đồng: ký, tạm ứng, thanh toán đợt, quyết toán A-B | **NĐ 210/2026/NĐ-CP** | 37/2015 + 50/2021 | 01/7/2026 | **Tạm ứng trần 30%** (cũ 50%); **thanh toán ≤14 ngày làm việc**; quyết toán hợp đồng 60–120 ngày |
| Chất lượng, nhật ký, hồ sơ hoàn công, bảo trì | **NĐ 207/2026/NĐ-CP** | 06/2021 (+ 35/2023, 175/2024, 14/2026, 67/2026) | 01/7/2026 | Nhật ký theo **Phụ lục IIa**, bản vẽ hoàn công **IIb**; hồ sơ hoàn thành **Điều 28 + Phụ lục VII** |
| Năng lực hành nghề, CSDL quốc gia | **NĐ 212/2026/NĐ-CP** | — | 01/7/2026 | Cần registry chứng chỉ hành nghề/năng lực tổ chức cho nhà thầu & tư vấn |
| Thanh toán, quyết toán vốn đầu tư công | **NĐ 254/2025/NĐ-CP** | 99/2021 | 26/9/2025 | Mẫu biểu KBNN **02.a–05.a/TT**; quyết toán theo **TT 91/2025/TT-BTC** (01–07/QTDA, 11/QTDA) |
| BIM | **QĐ 258/QĐ-TTg** (17/3/2023) | — | 2023→ | Bắt buộc cấp I/đặc biệt từ 2023 (vốn đầu tư công, vốn nhà nước, PPP); cấp II trở lên từ 2025; vốn khác: cấp I/đặc biệt từ 2024, thêm cấp II từ 2026. **Tệp BIM là thành phần hồ sơ thiết kế và hồ sơ hoàn thành**; 217/2026 cho BIM giá trị pháp lý tương đương hồ sơ giấy |
| Luật nền | Luật Xây dựng 2014 (sửa đổi bởi **62/2020/QH14**); Luật Đầu tư công 58/2024/QH15; Luật Đất đai 31/2024/QH15 | — | — | Phân nhóm A/B/C, thẩm quyền quyết định đầu tư, GPMB |

**Chuyển tiếp:** hợp đồng thuộc dự án đầu tư công và PPP đã ký trước 01/7/2026 tiếp tục theo NĐ 37/2015 + 50/2021 đến khi kết thúc. Hồ sơ quyết toán đã nộp (hoặc đã ký hợp đồng kiểm toán độc lập) trước 26/9/2025 tiếp tục theo NĐ 99/2021.

**Đây là yêu cầu sản phẩm, không phải ghi chú:** hệ thống phải chạy **hai bộ luật song song** trong nhiều năm (dự án cũ theo luật cũ, dự án mới theo luật mới), và phải biết mỗi dự án đang ở bộ nào. Đó là một trường dữ liệu `legal_regime` + bộ rule theo phiên bản, không phải một lần sửa mẫu in.

### 5.4 Từng sản phẩm **không** đáp ứng gì ở Việt Nam

| Sản phẩm | Không đáp ứng (cụ thể) |
|---|---|
| **e-Builder / Unity Construct** | Không có khái niệm **nguồn vốn theo mã KBNN** (chỉ "funding source" chung). Không sinh Mẫu 03.a/01–07/QTDA. Không có vai trò **TVGS ký nhật ký**. Không có **bảo lãnh tạm ứng/thực hiện hợp đồng** với cảnh báo hết hạn — trần 30% và thu hồi tạm ứng theo NĐ 210 không có chỗ để cấu hình. Không có GPMB. Không có hồ sơ hoàn công theo Phụ lục VII. Không có bảng đối chiếu TMĐT–dự toán–hợp đồng–thanh toán 4 cấp. |
| **ProjectSight** | Không có phía chủ đầu tư: không funding, không quyết toán, không tài sản. Không có BOQ/đơn giá theo định mức VN. Không có hợp đồng theo NĐ 210 (chỉ "budget & change order" của nhà thầu). |
| **Vista / Spectrum** | Là kế toán nhà thầu: không có TMĐT, không có dự toán, không có quyết toán dự án, không có hồ sơ hoàn công. Không có planning/scheduling. Không có mẫu KBNN. Bản địa hoá thuế/payroll Mỹ-Canada. |
| **Kahua** | Gần nhất về khái niệm (có Sources of Funds) nhưng **appropriation/funding source kiểu Mỹ**, không map được mã nguồn vốn – kế hoạch vốn trung hạn – giải ngân theo quý của VN. Không có mẫu biểu VN, không có TVGS, không có GPMB, không có quyết toán A-B, không có hồ sơ hoàn công theo NĐ 207. |
| **CMiC** | Thuần nhà thầu: không có owner-side, không TMĐT/dự toán/quyết toán dự án. Không BIM. Không mẫu VN. |
| **Acumatica CE** | Project accounting kiểu Mỹ (AIA billing, retainage). Không tender/BOQ, không EVM, không BIM, không mẫu VN, không GPMB, không tài sản công. |
| **Sage 300 CRE / Intacct** | Kế toán, không phải PMIS. Không tiến độ, không submittal sâu (300 CRE có project management nhưng mỏng), không BIM, không mẫu VN. 300 CRE hết vòng đời. |
| **IFS** | Mạnh EPC nhưng không có estimating/BOQ/tender; không có khái niệm "hồ sơ hoàn công", "quyết toán A-B", "bảo lãnh tạm ứng theo NĐ 210", "mã nguồn KBNN". Chi phí/ thời gian không phù hợp đơn vị < 200 người. |
| **SAP S/4HANA PS** | Không có nghiệp vụ VN nào ở tầng giao diện; mọi thứ phải cấu hình qua tư vấn. Không có hồ sơ hoàn công/nghiệm thu theo NĐ 207. Không có đấu thầu theo Luật Đấu thầu VN. |
| **Buildertrend / CoConstruct** | Chỉ nhà ở phương Tây. Không BOQ, không đấu thầu, không TVGS, không quyết toán, không mẫu VN, không đa bên. |
| **PMWeb** | Gần owner-operator nhất và **có on-prem/offline** — nhưng vẫn không có mẫu biểu VN, không có mã nguồn vốn KBNN, không có GPMB, không có hồ sơ hoàn công theo NĐ 207, và **AI gọi API ngoài** (vấn đề với dữ liệu nhà nước). |
| **Nhóm stage-gate (Copperleaf, Finario, capitalproject.ai)** | Cổng của họ là cổng quản trị nội bộ; không map được cổng pháp lý VN (thẩm định BCNCKT, thẩm định thiết kế, cấp phép, kiểm tra nghiệm thu) và không có "hồ sơ bắt buộc tại cổng". |

---

## 6. Cạnh tranh nội địa — đối thủ thật, không phải sản phẩm ngoại

| Sản phẩm | Định vị & điểm mạnh công bố [C] | Mô hình triển khai | Điểm yếu quan sát được |
|---|---|---|---|
| **PMS-ABCD (CIC)** | 10 bước chủ trương → vận hành; 3 giai đoạn theo **NĐ 217/2026** + vận hành/bảo trì; **nghiệm thu theo NĐ 207/2026**; nhật ký → **Mẫu 03.a**; đối chiếu **4 cấp TMĐT–dự toán–hợp đồng–thanh toán**; KBNN **mẫu 25/26/27**; quyết toán **01–07/QTDA + 11/QTDA (TT 91/2025/TT-BTC)**; hợp đồng/bảo lãnh theo **NĐ 210/2026** cảnh báo trước 15–30 ngày; BIM **IFC trên trình duyệt**, 4D/5D, BCF, **ISO 19650 4 trạng thái**, IDS, chấm điểm chất lượng dữ liệu; sổ tài sản công; AI tiếng Việt (33 tool, RAG văn bản pháp luật, xuất Word theo NĐ 30/2020); **RLS PostgreSQL**; Docker on-prem hoặc cloud; 22 mẫu báo cáo. | On-prem (Docker) / Cloud | Chưa thấy công bố giá; phụ thuộc cấu hình từng đơn vị; ít bằng chứng quy mô dữ liệu lớn; hệ sinh thái tích hợp ngoài (ERP, kế toán) chưa rõ |
| **MekongSoft (QLDA)** | "Quản lý dự án, tiến độ, kế hoạch vốn, giải ngân, hồ sơ và **GPMB** trên một hệ thống"; 9 phân hệ; **GPMB chuyên sâu** (số hộ, phương án bồi thường, diện tích bàn giao, GIS); AI rà soát hồ sơ, AI pháp lý, AI cảnh báo rủi ro; cập nhật theo **NĐ 217/2026, 206/2026, 214/2025**; case study Ban QLDA Hóc Môn (đang vận hành). | Cloud hoặc **máy chủ riêng** | Giá không công bố; nghiệp vụ sâu về vốn/GPMB nhưng ít dấu hiệu về BIM/QA-QC/procurement sâu |
| **Greensys ERP** | ERP xây dựng 13 phân hệ (dự án, đấu thầu online, kho, mua/bán, kế toán quản trị, nhân sự, KPI, ngân sách); WBS chuẩn; tập khách doanh nghiệp xây dựng; có on-prem và cloud. | On-prem / Cloud | Trang `/pricing` hiện là **mẫu rỗng** (7/19/49 USD, nội dung "Sassly") ⇒ không có giá thật công bố; định vị doanh nghiệp nhà thầu hơn là chủ đầu tư |
| **FastCons (FastWork)**, **IBOM**, **PMS Đông Tây** | Quản lý dự án/ERP xây dựng cho doanh nghiệp; một số có cloud + on-prem. | Cả hai | Thông tin sản phẩm mỏng, ít chi tiết kỹ thuật công khai |

**Kết luận cạnh tranh:** ở phân khúc chủ đầu tư/Ban QLDA Việt Nam, chúng tôi **không** cạnh tranh với e-Builder hay Kahua trước — chúng tôi cạnh tranh với **CIC và MekongSoft**, và hai đơn vị này đã đi trước ở đúng ba chỗ: **mẫu biểu quyết toán/KBNN**, **GPMB**, và **BIM theo ISO 19650 có trạng thái phê duyệt**.

---

## 7. Hàm ý cho chúng tôi

Bối cảnh của chúng tôi: PMO **on-prem, một tenant, nhiều dự án**; đã có portfolio KPI, CPM + what-if, submittal/shop drawing, procurement + kho, QA/QC/NCR/HSE, báo cáo ngày + tiến độ, thanh toán/invoice, approval engine nhiều cấp, control center/S-curve/health, manpower plan, upload + phân loại + BIM viewer, SSE, audit log, i18n VI/EN, AI routing, RLS.

### 7.1 Bảng đối chiếu và đề xuất (xếp theo giá trị cho chủ đầu tư Việt Nam)

| # | Hạng mục | Họ có gì | Chúng tôi có gì | Đề xuất | Ưu tiên |
|---|---|---|---|---|---|
| 1 | **Mẫu biểu pháp lý & sinh văn bản** | Không ai (kể cả CIC công bố đủ bộ; MekongSoft có hồ sơ, chưa rõ mẫu) | Upload + phân loại, chưa sinh mẫu | **Template engine**: Mẫu 03.a, biên bản nghiệm thu (PL NĐ 207), bộ 01–07/QTDA + 11/QTDA, 02.a–05.a/TT, thể thức NĐ 30/2020; version theo `legal_regime` | **P0** |
| 2 | **Hai bộ luật song song + chuyển tiếp** | Không ai | Không | Trường `legal_regime` (pre/post 01-7-2026) ở dự án & hợp đồng; rule engine theo phiên bản; cảnh báo "hợp đồng này thuộc NĐ 37/2015" | **P0** |
| 3 | **Đồng hồ nghĩa vụ hợp đồng** | Không ai (NĐ 210 mới) | Payment có, chưa có SLA | Đếm ngược **14 ngày làm việc** thanh toán; trần **tạm ứng 30%** + thu hồi tạm ứng; hạn **quyết toán A-B 60–120 ngày**; cảnh báo trước hạn cho từng bên | **P0** |
| 4 | **Hồ sơ hoàn công / hồ sơ hoàn thành** | Kahua có closeout checklist; PMWeb có document | Upload + BIM viewer | **Checklist engine theo Điều 28 + Phụ lục VII NĐ 207/2026**, gắn từng mục với file/bản vẽ/BIM, tính "độ đầy đủ hồ sơ %", chặn nút "trình quyết toán" khi thiếu | **P0** |
| 5 | **Kế hoạch vốn & giải ngân** | e-Builder Funding Allocation, Kahua Sources of Funds, MekongSoft | Thanh toán/invoice (chi phí), không có kế hoạch vốn | Module **vốn**: kế hoạch trung hạn/năm/quý, mã nguồn vốn, cam kết chi, giải ngân, tỷ lệ giải ngân; tách khỏi chi phí dự án (bài học e-Builder) | **P0** |
| 6 | **Đối chiếu 4 cấp** | Không ai (CIC có) | Chưa | TMĐT ≥ dự toán ≥ giá gói/hợp đồng ≥ thanh toán, theo từng khoản mục; chặn cứng khi vượt trần, báo mềm khi lệch | **P0** |
| 7 | **Bảo lãnh & bảo đảm hợp đồng** | Không ai | Không | Registry bảo lãnh tạm ứng/thực hiện/bảo hành + cảnh báo hết hạn (CIC làm 15–30 ngày; ta nên làm 30/15/7 + leo thang) | **P1** |
| 8 | **BIM có trạng thái pháp lý** | Kahua/Kahua có CDE; PMWeb có document; CIC có ISO 19650 4 trạng thái | BIM viewer + upload | State machine **WIP → Shared → Approval → Published → Archived** (ISO 19650), hash SHA-256, không tự duyệt, audit; gắn phiên bản BIM với **hồ sơ thiết kế/hồ sơ hoàn thành** (QĐ 258 + NĐ 217) | **P1** |
| 9 | **Vai trò TVGS** | Không ai (họ không có TVGS) | Có approval engine, chưa có vai trò TVGS | Vai trò TVGS ký nhật ký/nghiệm thu/từ chối có lý do; **không cho người lập tự duyệt** (đã có ở approval engine — mở rộng sang nhật ký) | **P1** |
| 10 | **Đấu thầu & gói thầu** | e-Builder Bidding, Kahua Bid Mgmt, Greensys đấu thầu online | Không | KHLCNT → gói thầu → giá gói → kết quả → hợp đồng; tối thiểu nhập và liên kết, chưa cần đấu thầu qua mạng | **P1** |
| 11 | **GPMB** | MekongSoft (chuyên sâu), CIC (module) | Không | Sổ hộ, phương án bồi thường, diện tích bàn giao, tiến độ, GIS; tối thiểu bảng + tiến độ + ảnh | **P1** |
| 12 | **Năng lực nhà thầu** | Không ai mạnh (CMiC "not evidenced") | Không | Registry: chứng chỉ hành nghề/năng lực (NĐ 212/2026), số gói đang làm, lịch sử trúng thầu, điểm đánh giá, cảnh báo quá tải | **P2** |
| 13 | **Tài sản hình thành → khấu hao** | SAP (settlement rule), IFS (EAM) | Không | Từ quyết toán sinh sổ tài sản; nối chi phí dự án → tài sản → bảo trì (mở đường cho vận hành) | **P2** |
| 14 | **EVM thật (BCWP)** | Kahua, IFS, SAP | S-curve/health, chưa BCWP | Thêm EVM: PV/EV/AC, SPI/CPI, EAC/ETC trên chính dữ liệu đã có; đây là ngôn ngữ chung với IFS/SAP nên dễ được tin | **P2** |
| 15 | **Cấu hình không cần release** | Kahua kBuilder (điểm mạnh nhất của họ) | Quy trình cứng trong code | Cho admin định nghĩa **cổng + hồ sơ bắt buộc + người duyệt + thời hạn** bằng dữ liệu; mỗi nghị định mới thành cấu hình, không thành sprint | **P2 (nhưng là nền cho P0 #1–#4)** |
| 16 | **Mobile offline cho nhật ký** | ProjectSight ●, e-Builder đang mất, Kahua cần bật | Chưa có mobile | Nhật ký + ảnh + khối lượng offline, đồng bộ có xung đột rõ ràng; đây là chỗ e-Builder vừa bỏ trống | **P2** |
| 17 | **Tích hợp như sản phẩm** | AppXchange (10 tỷ USD khối lượng), Acumatica/Intacct API | Upload/integration thủ công | Connector registry (version, log, retry, cảnh báo lệch số) cho Bravo/Fast/SAP + ngân hàng | **P2** |
| 18 | **Minh bạch AI** | PMWeb nói rõ "AI gọi API ngoài" | AI routing, chưa công bố chính sách | Trang "AI & dữ liệu": cái gì ra khỏi máy chủ, cái gì không; chế độ **AI tắt hoàn toàn** cho đơn vị nhà nước | **P2** |

### 7.2 Ba quyết định chiến lược

**(a) Đừng bán "on-prem + RLS" như lợi thế chính.** CIC và MekongSoft đều có. Bán **"đúng luật, đúng mẫu, và biết luật đã đổi"** — đó là thứ chỉ giành được bằng công sức nội dung, không sao chép được.

**(b) Đổi mô hình giá trước khi đổi tính năng.** Nếu tính theo user, khách sẽ mua 5 account và nhà thầu tiếp tục gửi Excel — hệ thống chết vì thiếu dữ liệu vào. Đề xuất: **theo dự án/quy mô chương trình + user nội bộ không giới hạn + nhà thầu/TVGS miễn phí** (mượn Acumatica/Buildertrend). Đây là điều kiện để các tính năng P0 ở trên có dữ liệu mà chạy.

**(c) Cửa sổ 12–18 tháng.** Bộ nghị định 01/7/2026 vừa có hiệu lực; đối thủ ngoại không thể theo (họ không có mẫu VN), đối thủ nội đang viết lại. Ai có **bộ mẫu biểu + rule engine đúng luật mới** trước sẽ chiếm chuẩn. Sau 2027, việc "đúng luật" thành commodity và cuộc chơi quay về giá.

### 7.3 Rủi ro của chính kế hoạch này

| Rủi ro | Vì sao có thật | Cách chặn |
|---|---|---|
| Mẫu biểu thay đổi lần nữa | 175/2024 chỉ sống 1,5 năm; 15/2021 sống 3 năm | Mẫu là **dữ liệu + version**, không phải code; có "luật đang áp dụng" hiển thị trên từng bản in |
| Làm quá nhiều module, không cái nào đủ sâu | 18 hạng mục ở trên | Chốt P0 (6 mục) trong 2 quý; P1 sau khi có 2 khách thật dùng P0 |
| AI đọc hồ sơ sai → mất niềm tin | Hồ sơ scan, tiếng Việt không dấu, bảng biểu | AI **chỉ gợi ý + trích dẫn vị trí**, người xác nhận; không tự ghi |
| Dữ liệu nhà nước | NĐ 13/2023 về bảo vệ dữ liệu cá nhân; yêu cầu lưu trữ tại đơn vị | On-prem đã có; công bố rõ luồng AI; log đầy đủ (đã có audit) |
| Đối thủ nội địa copy nhanh | Mẫu biểu không phải bí mật | Lợi thế thật là **engine + dữ liệu tích luỹ** (đối chiếu 4 cấp, lịch sử nhà thầu), không phải file mẫu |

---

## 8. Câu hỏi mở (cần khảo sát thực địa, không giải được bằng web)

1. Ban QLDA cấp tỉnh thực sự dùng mẫu nào cho **bảng thanh toán**: Mẫu 03.a của KBNN hay mẫu riêng của chủ đầu tư? (Ảnh hưởng trực tiếp tới P0 #1.)
2. Tỷ lệ hồ sơ đến dưới dạng **scan PDF không OCR** là bao nhiêu? (Quyết định AI trích xuất là must-have hay nice-to-have.)
3. Chủ đầu tư có chấp nhận **ký số** trên hệ thống hay vẫn bắt ký giấy? (Quyết định giá trị của "hồ sơ hoàn công số".)
4. Ai là người thực sự bấm nút trong hệ thống: cán bộ Ban (25–45 tuổi) hay lãnh đạo (chỉ đọc)? (Quyết định thiết kế mobile.)
5. Ngân sách phần mềm một Ban QLDA cấp huyện/quận/năm là bao nhiêu? (Không có số công khai; cần hỏi trực tiếp.)

---

## 9. Nguồn

**Trimble — owner side**
- Trimble Unity Construct (e-Builder), trang sản phẩm — https://www.trimble.com/en/products/trimble-unity-construct — truy cập 2026-12-10
- Trimble Unity Construct: The Next Evolution of e-Builder — https://assetlifecycle.trimble.com/en/products/software/unity-construct — truy cập 2026-12-10
- e-Builder brochure: modules (Funding Allocation, Bidding, Contract Mgmt, Cost Mgmt, Asset Handover) — https://www.e-builder.net/wp-content/uploads/eb.sellsheet.InsidersClub_190520.pdf — truy cập 2026-12-10
- e-Builder pricing and cost across Trimble Unity Construct plans (Starter/Professional/Elite, API limits) — https://submittal.io/blog/e-builder-pricing — truy cập 2026-12-10
- Trimble Unity Construct (e-Builder) pricing & alternatives — public procurement records (Cook County 501.366 USD; National Gallery of Art 9.527,29 USD) — https://cresoftware.tech/products/trimble-unity-construct — truy cập 2026-12-10
- e-Builder pricing (no public rate card; why directories disagree) — https://www.ingenious.build/e-builder-alternative — truy cập 2026-12-10
- Trimble Unity Construct April 2026 Release Notes (e-Builder mobile in maintenance; Trimble Unity Field) — https://help.e-builder.net/Content/Release%20Notes/2026/April%202026%20Release%20Notes.htm — truy cập 2026-12-10
- E-Builder transitions to Trimble Unity Construct — https://trimble.com/en/blog/construction/article/what-happened-to-e-builder — truy cập 2026-12-10
- Trimble Unity Construct (e-Builder): pricing & alternatives — https://www.rfp.wiki/specialty-industries/construction-engineering/e-builder/trimble-projectsight — truy cập 2026-12-10

**Trimble — contractor & ERP**
- Trimble ProjectSight review (Free/Go 29 USD/user/mo, Enterprise) — https://www.itechguides.com/products/trimble-projectsight — truy cập 2026-12-10
- ProjectSight pricing (349 USD/user/yr; Enterprise add-ons for budget & change orders) — https://www.softwareadvice.com/construction/projectsight-profile — truy cập 2026-12-10
- ProjectSight plans as of Nov 2026 — https://constructable.ai/compare/projectsight — truy cập 2026-12-10
- Trimble Viewpoint Vista/Spectrum review (module coverage 11/20; deployment; no public pricing) — https://constructionerpindex.org/vendors/trimble — truy cập 2026-12-10
- Viewpoint Vista ERP overview (on-prem still supported; TC1) — https://www.erpresearch.com/en-us/trimble-viewpoint-vista — truy cập 2026-12-10
- Viewpoint Vista and Spectrum pricing: what drives cost — https://basgcorp.com/blog/viewpoint-vista-spectrum-pricing — truy cập 2026-12-10
- Viewpoint Spectrum review (Azure, mid-market) — https://fieldservicesoftware.io/software/viewpoint-spectrum — truy cập 2026-12-10
- Trimble App Xchange — https://appxchange.trimble.com — truy cập 2026-12-10
- App Xchange datasheet (native integrations, 10B USD) — https://appxchange.trimble.com/upload/Trimble-App-Xchange-Datasheet.pdf — truy cập 2026-12-10
- Welcome to App Xchange (help, 2026-08-19) — https://help.trimble.com/en/app-xchange/app-xchange — truy cập 2026-12-10
- ERP Cloud FAQ: AppXchange formerly Ryvit — https://sites.google.com/trimble.com/vista-cloud-faq/home/specific-integrations/flashtract-flash-prime-via-ryvit — truy cập 2026-12-10
- Arcoro + Viewpoint Vista via App Xchange (3/2026) — https://arcoro.com/resources/arcoro-enhances-integration-with-trimble-viewpoint-vista-erp-to-transform-construction-workforce-management — truy cập 2026-12-10

**Kahua**
- Kahua Pricing (packages by buyer type; specialty apps) — https://kahua.com/pricing — truy cập 2026-12-10
- Kahua Owner & Program Manager Pricing — https://kahua.com/pricing/owners/ — truy cập 2026-12-10
- Kahua EVM brochure — http://kahua.com/brochure/kahua-earned-value-management — truy cập 2026-12-10
- Kahua mobile / offline — https://kahua.com/brochure/kahua-on-the-go-kahua-mobile/ ; https://help.kahua.com/main/Content/2-Using-Kahua/Logging-In/mobile-host.htm — truy cập 2026-12-10
- Kahua kBuilder Canvas (AI no-code, 2026-02-17) — https://kahua.com/news/kahua-introduces-kbuilder-canvas-ai-assisted-no-code-solution ; https://www.prnewswire.com/news-releases/kahua-introduces-kbuilder-canvas-bringing-ai-assisted-no-code-solution-design-to-construction-project-management-302687773.html — truy cập 2026-12-10
- kBuilder (low-code platform) — https://hslp.kahua.com/kbuilder ; https://www.cdp-inc.com/content/kahua-difference — truy cập 2026-12-10
- Kahua pricing & public sector contract values (USSS 421.000; VA 129.500,95) — https://cresoftware.tech/products/kahua — truy cập 2026-12-10
- Kahua FedRAMP authorization + AI — https://finance.yahoo.com/sectors/technology/articles/kahua-first-fedramp-authorized-construction-130000363.html — truy cập 2026-12-10
- Kahua: what it does, who it's for, pricing and AI — https://www.constructionindustry.ai/tools/project-management/kahua — truy cập 2026-12-10
- 2026 Capital Program Maturity Report (94% quản lý ≥6 dự án; 62% > 500 triệu USD/năm; <4% hệ thống kết nối đầy đủ) — https://kahua.com/page/capital-program-maturity-report ; https://kahua.com/articles/scaling-capital-program-management — truy cập 2026-12-10
- RFP Playbook (platform fit: governance layer vs kBuilder) — https://kahua.com/wp-content/uploads/2026/08/RFP-Playbook-1.pdf — truy cập 2026-12-10

**ERP**
- CMiC pricing 2026 (50K–150K+/yr; drivers) — https://www.erpresearch.com/pricing/cmic — truy cập 2026-12-10
- CMiC ERP guide (¼ ENR Top 400; implementation 6–18 months, 100K–500K; on-prem) — https://www.erpresearch.com/en-us/cmic-erp — truy cập 2026-12-10
- CMiC module availability — https://www.erpresearch.com/erp-add-ons/construction/cmic — truy cập 2026-12-10
- Acumatica Construction Edition licensing (transaction volume; 60K–100K implementation) — https://blog.proteloinc.com/acumatica/construction-licensing — truy cập 2026-12-10
- Acumatica pricing guide (construction edition 30K–120K/yr) — https://multientityaccounting.com/acumatica-pricing-guide-multi-entity-2026 — truy cập 2026-12-10
- Acumatica Construction Edition fit & cost (unlimited users; <1.500 USD/mo) — https://www.contechindex.com/products/acumatica-construction — truy cập 2026-12-10
- Acumatica (module coverage 14/20; US-focused AIA billing) — https://constructionerpindex.org/vendors/acumatica — truy cập 2026-12-10
- Sage 300 CRE / Intacct (real partner quote: 14.400 + 3.480 + 960 + 1.860 per 10 field) — https://crewcost.com/crewcost-vs-sage-intacct — truy cập 2026-12-10
- Sage 300 CRE being steered to Intacct — https://crewcost.com/crewcost-vs-sage-300-cre — truy cập 2026-12-10
- Sage 100 vs 300 CRE vs Intacct (revenue fit, cost per user, implementation) — https://www.constructioncostaccounting.com/post/sage-100-vs-300-cre-vs-intacct-best-erp-for-construction — truy cập 2026-12-10
- Sage pricing 2026 (300: ~100–150 USD/user/mo; perpetual 3.500–6.000/user) — https://www.erpresearch.com/en-us/sage-pricing — truy cập 2026-12-10
- Sage Intacct for construction (fit by sub-segment) — https://www.erpresearch.com/en-us/sage-intacct-for-construction — truy cập 2026-12-10
- IFS Cloud (Construction & Engineering) — module coverage 15/20; enterprise quote — https://constructionerpindex.org/vendors/ifs — truy cập 2026-12-10
- IFS Cloud for Project Cost Control (4 core modules) — https://s3.ap-southeast-2.amazonaws.com/ifs.wiki/04_Solutions/02_Construction+&+Engineering/01_Engineering+&+Construction+(EPCI)/Documents/IFS+Cloud+for+Project+Cost+Control.pdf — truy cập 2026-12-10
- ERP for Engineering & EPC 2026 (IFS ~100 USD/user/mo, TCO 200K–1M; SAP TCO 500K–5M) — https://www.erpresearch.com/industries/construction-real-estate/engineering-epc — truy cập 2026-12-10
- SAP S/4HANA for EPC cost control (WBS, commitments, EAC) — https://2isolutions.com/sap-s4hana-for-epc-companies-cost-control-profitability — truy cập 2026-12-10
- SAP PS practice exam (WBS/networks/budget/settlement/milestone billing) — https://powerkram.com/exams/sap/s-4hana-project-systems — truy cập 2026-12-10

**Owner-operator & portfolio**
- PMWeb capital project management software (owner-operators; Quick Start 4/8 weeks; 20+ countries) — https://pmweb.com/capital-project-management-software — truy cập 2026-12-10
- PMWEB 2026 announcement (AI Assistant, July 2026) — https://pmweb.com/news/pmweb-introduces-pmweb-2026-a-future-facing-project-information-management-platform-built-for-the-era-of-ai-empowered-capital-management — truy cập 2026-12-10
- PMWEB 2026 release notes (AI Assistant on every record page) — https://d3nnga1mvusf7p.cloudfront.net/5f741678/PMWEB%202026.0%20Release%20Notes%201126.pdf — truy cập 2026-12-10
- PMWeb hosting: AWS SaaS, managed hosting, self-hosted on-premise — https://www.hka-tech.com/hosting — truy cập 2026-12-10
- PMWeb AI model is reached via external API (not on-prem) — https://hka-tech.com.au/knowledge-base — truy cập 2026-12-10
- PMWeb pricing (quote only) — https://www.itqlick.com/pmweb/pricing — truy cập 2026-12-10
- IFS Copperleaf capital allocation — https://copperleaf.com/solutions/capital-allocation-software — truy cập 2026-12-10
- Finario project prioritization (3 versions of the story) — https://finario.com/project-prioritization — truy cập 2026-12-10
- capitalproject.ai stage-gate readiness scoring — https://capitalproject.ai/capital-project-management-software — truy cập 2026-12-10
- Stage-Gate model overview — https://www.stage-gate.com/blog/the-stage-gate-model-an-overview/ — truy cập 2026-12-10

**Buildertrend / CoConstruct**
- Buildertrend pricing (no published rate card; third-party tiers; unlimited users) — https://buildworkpro.com/blog/buildertrend-pricing — truy cập 2026-12-10
- Buildertrend last published tiers (449/719/989 annual) — https://projul.com/blog/buildertrend-pricing-analysis-2026 — truy cập 2026-12-10
- Buildertrend pricing 2026 (volume-based quotes; onboarding 400–1.500) — https://saasrat.com/products/buildertrend — truy cập 2026-12-10
- CoConstruct no longer sold; add projects through 31/3/2027 — https://projul.com/blog/coconstruct-pricing-analysis-2026 — truy cập 2026-12-10
- Buildertrend vs CoConstruct (price history, 65% increase post-merger) — https://buildstackhub.com/compare/buildertrend-vs-coconstruct — truy cập 2026-12-10

**Pháp luật Việt Nam**
- NĐ 217/2026/NĐ-CP (quản lý hoạt động xây dựng; hiệu lực 01/7/2026, thay 175/2024) — https://vanban.chinhphu.vn/?pageid=27160&docid=218509 ; https://moc.gov.vn/vn/tin-tuc/1196/97095/hop-nhat-nghi-dinh-quy-dinh-chi-tiet-mot-so-dieu-cua-luat-xay-dung-ve-quan-ly-hoat-dong-xay-dung.aspx — truy cập 2026-12-10
- NĐ 206/2026/NĐ-CP (quản lý chi phí đầu tư xây dựng; thay 10/2021) — https://vanban.chinhphu.vn/?pageid=27160&docid=218454 ; https://moc.gov.vn/tl/tin-tuc/94805/quy-dinh-moi-ve-quan-ly-chi-phi-dau-tu-xay-dung.aspx — truy cập 2026-12-10
- NĐ 210/2026/NĐ-CP (hợp đồng xây dựng; tạm ứng ≤30%; thanh toán ≤14 ngày làm việc) — https://xaydungchinhsach.chinhphu.vn/nghi-dinh-so-210-2026-nd-cp-quy-dinh-chi-tiet-ve-hop-dong-xay-dung-119260616081631999.htm ; https://dautu.gxd.vn/van-ban/hop-dong/nghi-dinh-210-2026.html — truy cập 2026-12-10
- NĐ 207/2026/NĐ-CP (chất lượng, thi công, bảo trì; nhật ký PL IIa, bản vẽ hoàn công IIb; hồ sơ hoàn thành Điều 28 + PL VII) — https://vanban.chinhphu.vn/?pageid=27160&docid=218450 ; https://hticlaw.vn/tintuc/nhat-ky-thi-cong-ho-so-hoan-cong-nghi-dinh-207-2026-nd-cp-gia-tri-chung-cu — truy cập 2026-12-10
- NĐ 212/2026/NĐ-CP (năng lực hoạt động xây dựng, CSDL quốc gia) — https://vanban.chinhphu.vn/?pageid=27160&docid=218489 — truy cập 2026-12-10
- NĐ 254/2025/NĐ-CP (thanh toán, quyết toán vốn đầu tư công; thay 99/2021) — https://vanban.chinhphu.vn/?pageid=27160&docid=215446 — truy cập 2026-12-10
- Bảng tra thay thế nghị định xây dựng 2026 (217/206/210/207/212, TT 34–38/2026) — https://iic.huce.edu.vn/bai-viet/nghi-dinh-xay-dung-con-hieu-luc.html — truy cập 2026-12-10
- NĐ 37/2015/NĐ-CP và NĐ 50/2021/NĐ-CP (đã bị thay; dùng cho hợp đồng chuyển tiếp) — https://vanban.chinhphu.vn/?pageid=27160&docid=179655 ; https://thuvienphapluat.vn/van-ban/Xay-dung-Do-thi/Nghi-dinh-50-2021-ND-CP-sua-doi-Nghi-dinh-37-2015-ND-CP-huong-dan-hop-dong-xay-dung-393920.aspx — truy cập 2026-12-10
- NĐ 06/2021/NĐ-CP (đã bị thay bởi 207/2026; định nghĩa hồ sơ hoàn thành công trình) — https://caselaw.vn/van-ban-phap-luat/367805-nghi-dinh-so-06-2021-nd-cp-ngay-26-01-2021-cua-chinh-phu-huong-dan-ve-quan-ly-chat-luong-thi-cong-xay-dung-va-bao-tri-cong-trinh-xay-dung — truy cập 2026-12-10
- NĐ 15/2021/NĐ-CP (đã bị thay; ba giai đoạn dự án) — https://vanban.chinhphu.vn/?pageid=27160&docid=202756 — truy cập 2026-12-10
- Luật số 62/2020/QH14 sửa đổi Luật Xây dựng 2014 (Điều 62 hình thức quản lý dự án) — https://vanban.chinhphu.vn/?pageid=27160&docid=200450 — truy cập 2026-12-10
- QĐ 258/QĐ-TTg (lộ trình BIM; cấp I/đặc biệt từ 2023, cấp II từ 2025; BIM là thành phần hồ sơ thiết kế & hồ sơ hoàn thành) — https://baochinhphu.vn/lo-trinh-ap-dung-mo-hinh-thong-tin-cong-trinh-bim-trong-hoat-dong-xay-dung-102230317162615968.htm — truy cập 2026-12-10
- NĐ 214/2025/NĐ-CP (lựa chọn nhà thầu) — https://thuvienxaydung.com.vn/nghi-dinh-so-214-2025-nd-cp-co-diem-gi-moi — truy cập 2026-12-10

**Sản phẩm nội địa**
- PMS-ABCD (CIC): 10 bước, NĐ 217/2026 & 207/2026, Mẫu 03.a, TT 91/2025/TT-BTC, ISO 19650, RLS, Docker on-prem, AI tiếng Việt — https://quanlyduanxaydung.vn — truy cập 2026-12-10
- MekongSoft — phần mềm quản lý Ban QLDA (kế hoạch vốn, giải ngân, GPMB, GIS, on-prem, case study Hóc Môn) — https://qlda.mekongsoft.com.vn — truy cập 2026-12-10
- Greensys ERP (13 phân hệ, on-prem/cloud; trang pricing là mẫu rỗng) — https://greensys.vn/ ; https://greensys.vn/pricing/ — truy cập 2026-12-10
- FastCons (FastWork) — https://fastcons.fastwork.vn/phan-mem-fastcons-la-gi — truy cập 2026-12-10
- PMS Đông Tây — https://accgroup.vn/phan-mem-quan-ly-duan-dong-tay — truy cập 2026-12-10
- Tổng hợp phần mềm quản lý xây dựng 2026 (IBOM, cloud/on-prem) — https://topon.tech/vi/phan-mem-quan-ly-xay-dung — truy cập 2026-12-10
