# 04 — AI và công nghệ hiện trường trong xây dựng 2024–2026

**Loại:** nghiên cứu công nghệ, không sửa mã.
**Ngày truy cập toàn bộ nguồn:** 2026-12-10.
**Câu hỏi:** với một nền tảng PMO on-prem (1 tenant, nhiều dự án, đã có upload + phân loại tài liệu, BIM viewer, pgvector, AI routing có fallback), nên đầu tư gì tiếp theo?

---

## 0. Cách đọc báo cáo này

Ngành xây dựng có một vấn đề đo lường đặc thù: gần như toàn bộ con số ROI và độ chính xác đang lưu hành đều do hãng tự công bố. Một bài tổng hợp tháng 10/2026 kết luận thẳng: *"Nearly all published savings and accuracy numbers come from vendors or vendor-sponsored surveys; independent benchmarking of construction AI is close to nonexistent"* ([Punch List Pod, 21/10/2026](https://thepunchlistpod.com/blog/ai-in-construction)). Vì vậy mỗi khẳng định dưới đây được gắn nhãn bằng chứng:

| Nhãn | Nghĩa | Cách dùng |
|---|---|---|
| **A** | Nghiên cứu độc lập / bình duyệt / đo đạc công khai có phương pháp | Được phép dùng làm giả định đầu tư |
| **B** | Hãng công bố **+** khách hàng có tên xác nhận trong tài liệu của chính họ | Dùng làm định hướng, không dùng làm cam kết |
| **C** | Chỉ marketing của hãng, chưa kiểm chứng độc lập | Chỉ để biết hãng nói gì |

Quy tắc: **không** đưa số nhãn C vào bất kỳ bài toán đầu tư nào. Báo cáo này cố ý ghi rõ chỗ nào là C.

---

## 1. Bối cảnh: mức độ thâm nhập thật

Số liệu thâm nhập mâu thuẫn nhau vì đo những thứ khác nhau. Bảng dưới lấy từ bản tổng hợp có dẫn nguồn gốc ([Punch List Pod, 21/10/2026](https://thepunchlistpod.com/blog/ai-in-construction)):

| Cách đo | Con số | Nguồn gốc |
|---|---|---|
| Có dùng ở đâu đó trong công việc | ~2/3 số người trả lời ngành xây dựng | RICS Q1/2026, 3.148 người |
| Dùng thường xuyên | 19% (từ 12%) | RICS Q1/2026 |
| Đang chạy production | 28% doanh nghiệp AEC Mỹ | Bluebeam 7/2026, n=750 |
| Nhúng vào nhiều quy trình lõi | 7% | Bluebeam 7/2026 |
| Tích hợp đầy đủ | **dưới 1%** | RICS Q1/2026 |

Dùng theo chức năng: 45% cho hành chính/văn phòng, 23% cho dự toán, 20% cho thiết kế–tiền thi công ([AGC/Sage 2026 outlook](https://www.sage.com/en-us/blog/2026-construction-industry-outlook/)). Nghĩa là **AI đang thắng ở chỗ chữ nghĩa nhiều, trách nhiệm pháp lý thấp, kiểm tra dễ** — đúng loại việc một nền tảng PMO tài liệu làm được.

Rào cản đã dịch chuyển từ "không tin" sang "chi phí và kỹ năng": 50% nêu chi phí triển khai, 34% thiếu kỹ năng nội bộ, 22% nhân viên phản đối, 18% an ninh/tuân thủ, 15% khó tích hợp, chỉ **2%** nêu thiếu tin cậy vào đầu ra (Bluebeam 7/2026, qua [Punch List Pod](https://thepunchlistpod.com/blog/ai-in-construction)). Nhưng khảo sát Dodge/CMiC trên 235 nhà thầu lại cho 57% lo về **độ chính xác** và 54% lo về an toàn dữ liệu. Hai con số không xung đột: người ta vẫn dùng, chỉ là chi phí kiểm tra lại nằm ở chỗ khác ([Dodge/CMiC qua Construction Dive](https://www.constructiondive.com/news/builders-ai-transform-businesses-survey/807555/)).

**Hàm ý:** thị trường không thiếu người muốn thử. Thị trường thiếu thứ khiến việc thử trở nên rẻ và kiểm chứng được. Đó chính là chỗ một nền tảng on-prem kiểm soát được việc thử (kể cả khi đối thủ nội địa cũng on-prem).

---

## 2. Computer vision / hiện trường

### 2.1 Cơ chế thật của từng nhà

| Nhà | Cách biến ảnh → tiến độ | Yêu cầu dữ liệu đầu vào | Giá niêm yết | Bằng chứng |
|---|---|---|---|---|
| **OpenSpace** | Chụp 360 (camera, điện thoại, drone) → gắn ảnh vào bản vẽ/mô hình; Track (mua thêm, hợp tác Disperse từ 6/2025) chuyển ảnh thành mốc tiến độ có **người xác minh** | Bản vẽ hoặc BIM; lịch P6/MS Project/Asta/Excel cho Track | Không niêm yết; tính theo **sản lượng xây dựng/năm**, gói Core/Enterprise; Track là add-on | B |
| **Buildots** | Camera 360 gắn mũ bảo hộ, đi tuần theo nhịp tuần → định vị trong toà nhà (không GPS) → phân loại trạng thái lắp đặt từng cấu kiện → so với BIM + lịch trình → dự báo trễ | **Bắt buộc có BIM hiện hành + lịch trình được duy trì**; không có mô hình thì không có kết quả | Báo giá theo dự án (diện tích, thời lượng); phần cứng và xử lý gộp trong giá | B |
| **Doxel** | Camera/lidar + so với BIM | BIM + lịch trình | Báo giá riêng | C |
| **Disperse** | Đã bị OpenSpace mua 28/10/2025 | — | — | A (sự kiện) |
| **Reconstruct** | Đã bị Hexagon hấp thụ vào stack Leica | BIM | Báo giá | C |
| **EarthCam** | Camera công trường cố định/robot + AI gắn thẻ đối tượng, phân tích ảnh panorama | Không cần BIM cho phần an ninh/giám sát | Theo thiết bị + thuê bao | C |
| **vi.sualize** | Không tìm được tài liệu kỹ thuật hay đánh giá độc lập đủ tin cậy trong phạm vi tìm kiếm lần này | — | — | — |

Nguồn cơ chế: [OpenSpace mua Disperse (PR Newswire, 28/10/2025)](https://prnewswire.com/news-releases/openspace-acquires-construction-progress-tracking-leader-disperse-302596167.html); [Buildots teardown (Teardown, 27/07/2026)](https://www.teardown.ai/companies/buildots); [OpenSpace pricing (constructionaitools, 2026)](https://constructionaitools.com/tools/openspace); [EarthCam SolsticeCam + AI](https://www.earthcam.net/press-release/earthcam-launches-new-solsticecam-for-construction-now-with-earthcam-ai/).

### 2.2 Điểm cốt lõi: "đo được" là một chuỗi vận hành, không phải một mô hình

Buildots là ví dụ rõ nhất. Ba tầng chi phí ẩn:

1. **BIM hiện hành + lịch trình được duy trì.** Teardown ghi thẳng: *"all of it requires a current BIM model and a maintained schedule to align against. No model, no dots"* ([Teardown](https://www.teardown.ai/companies/buildots)).
2. **Người đi chụp.** Có dịch vụ kỹ thuật viên đi tuần hộ — nghĩa là một phần giá trị nằm trong lao động, không nằm trong AI, và nằm trong cost of revenue.
3. **Người xác minh.** Ngưỡng phát hành một phát hiện là ~99%; dưới ngưỡng đó được đẩy qua "integrated tracking" — người kiểm tra ([Teardown](https://www.teardown.ai/companies/buildots)).

OpenSpace đi hướng ngược lại: Track **không cần BIM**, đọc trực tiếp lịch P6/MS Project/Asta/Excel, và theo hãng thì theo dõi "700+ components across 200+ tasks, AI with human review" ([constructionaitools](https://constructionaitools.com/tools/openspace)). Đây là cạnh tranh về **ngưỡng dữ liệu tối thiểu**, không phải về chất lượng mô hình.

### 2.3 Độ chính xác: cái gì thực sự được kiểm chứng

| Khẳng định | Ai nói | Nhãn | Ghi chú |
|---|---|---|---|
| Buildots giúp NCC tăng 2,3× Percent Plan Complete, giảm 70% báo cáo thủ công | Buildots + NCC | **B** | Bricks & Bytes gọi con số này là "company-reported and not independently verified"; biểu đồ trong case study có đoạn rơi xuống 32–37% mà không nêu số dự án phía sau ([Construction Metrics, 31/10/2026](https://constructionmetrics.com/2026/10/31/ncc-buildots-preferred-supplier-plan-complete)) |
| Buildots giảm trễ tới 50% (2–3 tháng/dự án lớn) | Buildots | **C** | Teardown: "company-published best case, not an audited average" |
| OpenSpace: 275.000+ người dùng, 43 tỷ sq ft đã chụp (11/2025) | OpenSpace | **B** | Con số vận hành, không phải độ chính xác |
| Doxel doanh thu ~3,9 triệu USD | ước tính Latka | **C** | Ước tính của bên thứ ba, không phải số công bố |

Không tìm được **bất kỳ** nghiên cứu độc lập nào đo độ chính xác percent-complete của các nền tảng này trên cùng một bộ dữ liệu. Đây là khoảng trống lớn nhất của cả ngành, và cũng là lý do các hãng cạnh tranh bằng case study chứ không bằng benchmark.

### 2.4 Chi phí triển khai (số tham khảo, không phải báo giá)

| Nguồn | Con số | Nhãn |
|---|---|---|
| Softwr (so sánh, 01/09/2026) | OpenSpace từ **2.500 USD/tháng** | C |
| AI Building Tools (2026) | OpenSpace **3.000–5.000 USD/tháng/dự án**; Smartvid.io 2.000–4.000 | C |
| Buildots | Báo giá theo dự án, **không công khai**; trang pricing trả 404 (06/11/2026) | B (về cách tính giá) |

Nguồn: [Softwr](https://www.softwr.com/compare/openspace-ai-vs-buildots), [AI Building Tools](https://aibuildingtools.com/best-ai-for/site-monitoring), [Constructelligence](https://constructelligence.co/guides/buildots-vs-openspace).

**Kết luận mục 2:** CV tiến độ là bài toán **hệ thống vận hành + dữ liệu mô hình**, không phải bài toán mô hình thị giác. Với một nền tảng PMO không kiểm soát việc chụp ảnh và không có BIM đầy đủ cho phần lớn dự án, tự xây năng lực này là đầu tư sai thứ tự. Tích hợp sau thì hợp lý; tự làm thì không.

---

## 3. AI cho tài liệu và hợp đồng

Đây là vùng **duy nhất** trong toàn bộ khảo sát mà bằng chứng về giá trị khá chắc, vì việc cần làm (đọc – đối chiếu – trích dẫn) có thể kiểm tra từng bước.

### 3.1 Thị trường đã consolidate

| Sự kiện | Ngày | Ý nghĩa |
|---|---|---|
| Trimble công bố mua Document Crunch | 02/04/2026, dự kiến đóng Q2/2026 | Document Crunch đã triển khai trên **10.000+ dự án** (số của Trimble) ([Trimble IR](https://investor.trimble.com/news/news-details/2026/Trimble-to-Acquire-Document-Crunch-to-Add-AI-Powered-Risk-Management-and-Document-Compliance-to-Trimble-Construction-One-Project-Delivery-Ecosystem/default.aspx)) |
| Trunk Tools gọi vốn Series B 40 triệu USD (7/2025), tổng >70 triệu | 07/2025 | Triển khai toàn doanh nghiệp tại Gilbane ([BestCRE](https://bestcre.com/trunk-tools-review-cre-ai)) |
| Procore chặn Trunk Tools khỏi API, hoàn tiền booth Groundbreak | 09–10/2025 | Xem mục 6 |

Hệ quả chiến lược: **AI tài liệu đã trở thành tính năng của platform**, không còn là sản phẩm độc lập. Procore ra agent cho submittal/RFI/daily log/contract review, bán theo gói dùng lượng; Autodesk đưa Assistant vào Forma với agent tìm tài liệu, đánh giá submittal, xử lý bid ([Construction Perks, 2026](https://www.constructionperks.com/blog/procore-vs-autodesk-construction-cloud)).

### 3.2 Kiến trúc thực tế đang chạy (không phải slide)

Mô tả của chính các hãng cho thấy cùng một khuôn:

1. **Phân loại đầu vào** — submittal thuộc spec section nào, RFI thuộc hạng mục nào.
2. **Truy xuất có ràng buộc** — lấy đúng đoạn spec/điều khoản, không lấy cả file.
3. **So sánh có cấu trúc** — sản phẩm đề xuất so với yêu cầu spec; điều khoản so với playbook.
4. **Sinh bản nháp + trích dẫn về nguồn.**
5. **Người duyệt là bước cuối, luôn luôn.** Procore mô tả "citations back to source documents" và "human consent before actions are finalized"; các agent GA 23/07/2026 vẫn yêu cầu một người phê duyệt bản nháp trước khi thành bản ghi chính thức ([Construction AI Brief](https://construction-ai-brief.vercel.app/seo/ai-construction-rfi-submittal-change-order-guide)).

Case được trích nhiều nhất: Haskell cắt thời gian review submittal từ **7 ngày xuống 10 phút** bằng Submittals agent (số của Procore/Businesswire, nhãn **C** — một khách hàng, do hãng công bố).

### 3.3 Con số thật về độ chính xác — và chúng thấp hơn marketing

Đây là phần quan trọng nhất của báo cáo, vì nó quyết định thiết kế sản phẩm.

| Bài toán | Kết quả đo | Nguồn | Nhãn |
|---|---|---|---|
| Trích xuất điều khoản hợp đồng (CUAD) | Model tốt nhất ~**F1 0,64** | [Sygnet AI benchmark](https://sygnet.ai/blog/benchmarking-llm-contract-review-accuracy-efficiency) | B |
| Trích "deal point" hợp đồng, LLM out-of-the-box | chỉ nhận **65–70%** điểm hợp lệ | [Harvey AI](https://www.harvey.ai/blog/contract-intelligence-benchmark) | B |
| Phân loại điều khoản có bằng chứng, SLM | zero-shot **35,8%** acc / **31,4%** macro-F1; có evidence grounding lên **47,8% / 51,7%** | [EACL 2026 NLLP](https://aclanthology.org/2026.nllp-1.7.pdf) | **A** |
| Thêm hướng dẫn của reviewer có cấu trúc | tăng **10–15%** độ chính xác trên mọi model thử | [WorldCC](https://www.worldcc.com/resource/when-we-took-a-data-driven-look-at-large-language-models-llms-in-contract-review-we-found-a-few-noteworthy-insights.html) | B |
| Hallucination của công cụ pháp lý có retrieval grounding | **17%** (Lexis+ AI) đến **33%** (Westlaw AI) | [Stanford HAI](https://hai.stanford.edu/news/ai-trial-legal-models-hallucinate-1-out-6-queries) | **A** |
| Hệ quả pháp lý khi không kiểm tra | 1.397 án Mỹ liên quan nội dung bịa, tính đến 06/05/2026; phạt ~86.000 USD (S.D. Florida 8/2025) và 10.000 USD (California 9/2025) | [Punch List Pod dẫn nguồn toà](https://thepunchlistpod.com/blog/ai-hallucination-construction) | A |

Ba bài học kỹ thuật rút ra, đều đã được đo chứ không phải cảm nhận:

- **Grounding không xoá hallucination.** Retrieval chỉ giảm, không triệt tiêu. 17–33% là con số của công cụ *được thiết kế riêng* cho miền hẹp có trích dẫn.
- **Citation đúng nguồn nhưng sai thực thể là failure mode riêng**, vô hình với các kiểm tra chất lượng thông thường. Benchmark có kiểm soát trên 13 model ghi nhận "deceptive grounding" từ 8% đến 87% ở điều kiện đối kháng, cao nhất ở model chuyên miền ([AuthorityOn AI, 07/2026](https://www.authorityon.ai/pulse/2026/07/rag-entity-attribution-failure-benchmark)) — tức model được chuyên hoá lại là model dễ bị tin nhất.
- **Có cấu trúc thì tăng mạnh hơn đổi model.** +10–15 điểm từ hướng dẫn reviewer có cấu trúc, và gần +20 điểm từ evidence grounding, lớn hơn khoảng cách giữa nhiều thế hệ model.

Thiết kế đúng vì thế là: **trích dẫn tới đơn vị đoạn (chunk) + tách câu trả lời thành claim nguyên tử + người duyệt theo mức rủi ro**. Khung đánh giá claim-level (claim extraction → support check → correctness check) đã được chuẩn hoá ([LatticeFlow Atlas](https://latticeflow.ai/atlas/evaluation/atlas-rag-hallucination-text-documents), [GaRAGe, arXiv 06/2025](https://www.alphaxiv.org/abs/2506.07671v1)).

### 3.4 Mức kiểm tra theo rủi ro (áp dụng được ngay)

| Tầng | Ví dụ đầu ra | Kiểm tra tối thiểu |
|---|---|---|
| Thấp | Tóm tắt hồ sơ, biên bản họp nội bộ | Đọc lướt đối chiếu nguồn; người sở hữu tài liệu đọc trước khi gửi |
| Trung bình | Nháp RFI, thư gửi nhà thầu phụ | Xác minh **từng** tham chiếu spec/bản vẽ; người thứ hai cho phần hợp đồng |
| Cao | Tổng dự toán, thư phạm vi, kế hoạch an toàn, mọi thứ đóng dấu/ký | Kiểm tra độc lập toàn bộ số liệu và trích dẫn; ghi log đã kiểm gì |

Khung này lấy từ checklist review takeoff của ConstructConnect, bài học là **hiệu chỉnh theo rủi ro chứ không kiểm tra đều** ([ConstructConnect](https://www.constructconnect.com/blog/are-ai-takeoffs-accurate-in-2026), qua [Punch List Pod](https://thepunchlistpod.com/blog/ai-hallucination-construction)).

---

## 4. AI lập lịch và tiến độ

Hai loại việc khác nhau, hay bị gộp:

| Sản phẩm | Việc nó làm | Kết quả công bố | Nhãn | Điều kiện dữ liệu |
|---|---|---|---|---|
| **ALICE** | Sinh và so sánh **phương án** trình tự từ lịch đã có (optioneering) | giảm **17%** thời lượng, **14%** chi phí nhân công, **12%** thiết bị; 600 triệu lịch đã đánh giá; "$410B công trình đã triển khai" | **C** | Lịch có cấu trúc, resource-loaded, chất lượng cao; đường học |
| **nPlan** | So lịch hiện tại với **lịch sử** để dự báo rủi ro trễ theo từng hoạt động | 750.000–780.000 lịch lịch sử; "chính xác trong 10% với 80% dự án trong tập huấn luyện" | **C** | Lịch P6/MSP + dữ liệu lịch sử cùng loại dự án |
| **ScheduleBuilder / Trunk Schedule Agent** | Tạo/kiểm tra lịch | không có số độc lập | C | như trên |

Nguồn: [ALICE](https://www.alicetechnologies.com/home), [blog ALICE](https://blog.alicetechnologies.com/news/revolutionising-construction-scheduling-with-alice-plan-ai-2d-visual-planning), [nPlan](https://www.nplan.io/nuclear-new-build), [Punch List Pod — scheduling](https://thepunchlistpod.com/blog/ai-construction-scheduling).

Ba điều đáng chú ý hơn con số:

1. **Ca nPlan ở Sizewell C là ca tốt nhất và vẫn không phải bằng chứng độc lập.** Chủ đầu tư £38 tỷ dùng nPlan **trước quyết định đầu tư** như một điểm so sánh độc lập cho business case, và hiện dùng như kiểm tra chéo bên cạnh phương pháp cũ ([nPlan](https://www.nplan.io/nuclear-new-build)). Đây là mô hình đúng: AI không thay lịch, nó **phản biện** lịch.
2. **Case Darden của nPlan là hồi cứu**, không phải dự báo trực tiếp — nhìn lại dự án đã xong, nên không kiểm tra được năng lực dự báo ([Punch List Pod](https://thepunchlistpod.com/blog/ai-construction-scheduling)).
3. **Không có benchmark độc lập nào** cho AI lập lịch tính đến 2026 (kết luận của cùng bài tổng hợp). Bài báo trên IJNIET nói AI lập lịch đạt "15–25% độ chính xác dự báo cao hơn" ([IJNIET 2026](http://www.ijniet.org/wp-content/uploads/2026/03/3.pdf)) nhưng đây là bài tổng quan có chọn lọc, không phải thử nghiệm có đối chứng.

**Điều kiện tiên quyết bị bỏ qua nhiều nhất:** cả hai hướng đều cần **lịch sử lịch trình của chính mình**. nPlan bán được vì có 780.000 lịch; một nền tảng mới có 0. Không có dữ liệu lịch sử thì "AI lập lịch" chỉ là giao diện đẹp cho CPM.

---

## 5. An toàn và QA/QC

### 5.1 Phát hiện PPE: con số cao trên giấy, thấp trên công trường

| Nghiên cứu | Kết quả | Điều kiện |
|---|---|---|
| Frontiers 2020, YOLOv3, 2.509 ảnh | acc **96,92%**, recall 0,95, F1 0,96 trên tập mới | Ảnh thu từ video nhiều công trường, có kiểm soát |
| PMC 2022 | precision **0,93**, recall **0,73** (ngưỡng 0,5) cho người; PPE precision 0,89, recall 0,72 | Cùng ngưỡng |
| IJCRT 2025, YOLOv12 | precision 94%, recall 90%, ~30 FPS | "điều kiện thử có kiểm soát" |
| IJERT 2026 | acc 85–92% điều kiện thường | Ghi rõ recall tụt vì che khuất, ánh sáng, chồng lấn |

Nguồn: [Frontiers](https://www.frontiersin.org/journals/built-environment/articles/10.3389/fbuil.2020.00136/full), [PMC](https://pmc.ncbi.nlm.nih.gov/articles/PMC9863726), [IJCRT](https://www.ijcrt.org/papers/IJCRT2511208.pdf), [IJERT](https://www.ijert.org/research/computer-vision-for-construction-site-safety-and-progress-IJERTV15IS050025.pdf).

Khoảng cách 0,96 F1 trên tập thử và vận hành thật được mô tả thẳng: *"this figure reflects controlled test conditions; on a real site, factors such as dust, lighting and camera angle can reduce performance"* ([DAA Engineering, 30/11/2026](https://www.daaeng.com/en/insights/warned-300-times-before-the-accident-what-does-ai-see)).

### 5.2 Giới hạn vật lý của camera — danh sách kiểm tra trước khi hứa gì

Bài trên liệt kê những gì camera **không** thấy được một cách đáng tin:

- Dây an toàn có móc vào điểm neo hay không (móc thường khuất).
- Công nhân che khuất nhau, che khuất cốp pha/máy.
- Tầng ngoài trường nhìn, tầng hầm, không gian kín.
- Đo khoảng cách tin cậy trong bụi, mưa, sương, tối, ngược sáng.
- Rủi ro sức khoẻ và khuyết tật kết cấu (liên kết giàn giáo, cường độ cốp pha).

Và bài học vận hành quan trọng nhất: **báo động giả là vấn đề lớn nhất**. Một bài trên tạp chí tư vấn nêu Smartvid.io tạo **50–100 báo động giả mỗi ngày** ([Redex Consulting](https://redexconsulting.com/ai-construction-safety/) — nguồn tư vấn, nhãn C, nhưng khớp với cơ chế "alarm fatigue" được mô tả độc lập). Vì thế thiết kế đúng là: không phải mọi phát hiện đều thành cảnh báo; ngưỡng chỉnh theo công trường; phân hạng theo rủi ro; ca không chắc chuyển cho người.

### 5.3 Dự báo tai nạn: 1/5 số vụ, không phải 4/5

Ca được trích nhiều nhất là "Vinnie" của Suffolk với Smartvid.io: dự báo được **khoảng 1 trong 5** sự cố với **81% độ chính xác**, sau đó bổ sung dữ liệu bảng lương, quan sát hiện trường, sự cố, thời tiết. Newmetrix sau đó bị Oracle mua ([DAA Engineering](https://www.daaeng.com/en/insights/warned-300-times-before-the-accident-what-does-ai-see)).

Đọc đúng: mô hình bỏ sót 4/5. Giá trị nằm ở chỗ 1/5 kia đến sớm, không phải ở chỗ "dự báo được tai nạn". Và theo tổng hợp của Punch List Pod, **không có nguồn nào liên kết một công cụ AI với việc giảm thương tích đo được** — trong khi BLS ghi 1.032 ca tử vong ngành xây dựng/khai thác năm 2024 ([BLS](https://www.bls.gov/news.release/cfoi.nr0.htm)).

### 5.4 QA/QC và NCR

Vùng này chín hơn về mặt kỹ thuật nhưng ít sản phẩm thương mại:

- Phát hiện khuyết tật mặt dựng bằng drone: acc 95%, precision 94%, recall 92% ([Preprints 2025](https://www.preprints.org/manuscript/202509.1064)) — nhãn B, chưa bình duyệt.
- Tổng quan hệ thống gồm 123 công bố về phát hiện khuyết tật hạ tầng bằng ML ([Talebi et al., 2025](https://ira.lib.polyu.edu.hk/bitstream/10397/114178/1/Talebi_Infrastructure_Automated_Defect_Detection.pdf)) — nhãn A, kết luận chung: CNN mạnh trên vết nứt/ăn mòn nhưng phụ thuộc dữ liệu huấn luyện từng loại kết cấu.
- Phân loại **báo cáo** khuyết tật bằng văn bản (không phải ảnh) là bài toán nhẹ hơn nhiều và dùng được ngay với dữ liệu NCR sẵn có ([Wang & Zhang, interpretable ML cho báo cáo chất lượng](https://www.semanticscholar.org/paper/Interpretable-Machine-Learning-Based-Text-Method-Wang-Zhang/0fd68b45e8cc0506a1675785064f6ac55ae19574)).

Với một nền tảng đã có bảng `ncrs`, `qa_inspection_items`, `hse_incidents`: giá trị thực tế không nằm ở vision mà ở **phân loại – gom nhóm – phát hiện lặp lại** trên dữ liệu chữ mình đã có.

---

## 6. Bài học thất bại

### 6.1 Thất bại ở tầng dự án (phổ biến nhất)

| Nguyên nhân | Bằng chứng | Nhãn |
|---|---|---|
| Chọn công cụ trước khi hiểu quy trình; không có người sở hữu; dùng tắt sau pilot | RICS 2025: rào cản hàng đầu là thiếu người có kỹ năng (46%), tích hợp hệ thống (37%), chất lượng dữ liệu (30%) — **không cái nào là về AI** ([Contracts Connected](https://contractsconnected.com/research/why-construction-ai-projects-fail)) | B |
| 42% doanh nghiệp bỏ phần lớn sáng kiến AI năm 2025 (từ 17% năm 2024); chi phí chìm trung bình 4,2 triệu EUR/dự án bị bỏ | S&P Global/Deloitte qua [CloudServus](https://www.cloudservus.com/blog/why-did-42-of-companies-abandon-the-majority-of-their-ai-initiatives-in-2025) | B (báo cáo thứ cấp) |
| 4 nguyên nhân gốc: không có kết quả đo được; dữ liệu chưa sẵn sàng; quản trị muộn; chi phí không kiểm soát | cùng nguồn; and Gartner dự báo ≥30% (7/2024) rồi thực tế ≥50% (1/2026) | B |
| ~95% pilot GenAI không tạo tác động P&L đo được; mua từ nhà cung cấp thành công ~67% so với ~1/3 khi tự xây | MIT NANDA qua [Fortune, 18/08/2025](https://fortune.com/2025/08/18/mit-report-95-percent-generative-ai-pilots-at-companies-failing-cfo/) | B |
| >40% dự án agentic AI sẽ bị huỷ trước cuối 2027; chỉ ~130 trong hàng nghìn nhà cung cấp "agentic" là thật (6/2025) | [Gartner](https://www.gartner.com/en/newsroom/press-releases/2025-06-25-gartner-predicts-over-40-percent-of-agentic-ai-projects-will-be-canceled-by-end-of-2027) | B (dự báo, không phải đo) |

Con số 67% so với ~1/3 đáng chú ý cho quyết định của chúng ta: **mua/tích hợp thắng tự xây** khi bài toán không phải lợi thế cốt lõi. Và ngược lại: tự xây chỉ thắng khi dữ liệu và quy trình là của mình.

### 6.2 Thất bại ở tầng sản phẩm

**Builder.ai (2016 – 5/2025, 445 triệu USD đã đốt).** Bị WSJ phát hiện từ 2019 là chủ yếu dùng kỹ sư người thật ở Ấn Độ trong khi marketing là "AI tự động"; gần nửa đội kỹ thuật nghỉ trong 2024; sụp vì "AI washing" cộng nợ và quản trị ([Rest of World](https://restofworld.org/2025/builderai-ai-apps-downfall/), [Killed by AI](https://killedbyai.net/dead/builder-ai/)). Bài học không phải "AI không work" mà là: **khoảng cách giữa demo và sản phẩm bị lấp bằng lao động người, và chi phí đó không scale**.

**Doxel — công ty đúng hướng nhưng bị kẹp.** Phát minh thể loại CV-so-BIM, nhưng 4 năm sau: OpenSpace mua Disperse và bán "good enough" xuống phân khúc dưới, Hexagon mua Reconstruct, Buildots gọi thêm 166 triệu USD, và Procore/Autodesk nhúng AI vào chính nơi lưu lịch trình. Teardown đặt câu hỏi sống còn: *"Does element-level, forecast-grade tracking command a durable premium once ... Procore and Autodesk bundle AI into the systems that already host the schedule?"* ([Teardown — Doxel](https://www.teardown.ai/companies/doxel)). Bài học: **lớp phân tích đứng giữa người dùng và system-of-record rất dễ bị nuốt**.

**Disperse bị mua, Reconstruct bị mua, StructionSite bị DroneDeploy mua, Smartvid.io/Newmetrix bị Oracle mua, Document Crunch bị Trimble mua, Pype bị mua.** Sáu trong bảy cái tên trong phạm vi đề bài đã bị thâu tóm. Đây không phải dấu hiệu thị trường thất bại — đây là dấu hiệu **giá trị nằm ở lớp tích hợp, không ở lớp mô hình**.

### 6.3 Rủi ro nền tảng: bài học Procore chặn Trunk Tools

Tháng 9/2025 Procore từ chối quyền truy cập API của Trunk Tools và hoàn tiền gian hàng tại Groundbreak; lý do nêu ra là "formalizing security and data usage standards for third parties" ([ENR](https://www.enr.com/articles/61789-trunk-tools-removed-from-procore-api-access-groundbreak-attendance-refunded)). Trunk Tools mất quyền truy cập dữ liệu của khách hàng mình, và phải làm bộ kết nối thay thế trong 3 tháng.

Đây là lập luận mạnh nhất cho **on-prem + dữ liệu thuộc về khách**: một nền tảng chạy trong hạ tầng của chủ đầu tư, đọc dữ liệu trên đĩa của chính họ, không thể bị bên thứ ba cắt API. Câu của Trunk Tools gửi khách — *"your data is yours — no third party should limit your access and use of your own data"* — là câu chúng ta có thể nói mà không cần xin phép ai — so với nền tảng SaaS phụ thuộc API bên thứ ba.

---

## 7. Lớp hạ tầng cần có để làm AI nghiêm túc on-prem

### 7.1 Vector DB: pgvector đủ cho quy mô của chúng ta — với điều kiện biết trần

| Thuộc tính | Thực tế | Nguồn |
|---|---|---|
| Quy mô hợp lý | **1–10 triệu vector** trên hạ tầng sẵn có là "no-brainer"; 50–100 triệu vẫn ổn nếu chấp nhận vận hành | [Tool Academy AI](https://www.toolacademy.ai/tools/pgvector), [Zylos](https://zylos.ai/research/pgvector-optimization-2025) |
| Trần cứng | Index HNSW thuần vector **giới hạn 2.000 chiều** (model 3.072 chiều phải giảm chiều hoặc dùng halfvec) | [Tool Academy AI](https://www.toolacademy.ai/tools/pgvector) |
| Chi phí build | Build HNSW vài triệu vector có thể ăn **10 GB+ RAM** trên chính DB production | cùng nguồn |
| Lọc theo metadata | Điểm yếu cố hữu; 0.8.0 (đầu 2025) thêm iterative scan, nhanh ~9× cho truy vấn có filter | [Zylos](https://zylos.ai/research/pgvector-optimization-2025) |
| Mở rộng | Chỉ theo chiều dọc | [Tool Academy AI](https://www.toolacademy.ai/tools/pgvector) |

Với 1 tenant, nhiều dự án, tài liệu chủ yếu là PDF/Word/Excel: tổng chunk của vài chục dự án nhiều khả năng ở mức 10⁵–10⁶. **pgvector là đủ và đúng** — thêm một hệ vector riêng là thêm một thứ để vận hành sai. Nhưng phải: (a) chọn embedding ≤2.000 chiều hoặc dùng `halfvec`; (b) build index ngoài giờ hoặc trên replica; (c) **luôn** lọc `tenant_id`/`project_id` bằng cột thường + index, không dựa vào vector.

### 7.2 OCR tiếng Việt: số đo thật, không phải quảng cáo

Bảng dưới là đo đạc công khai ngày 01/05/2026 trên bộ dữ liệu công khai ([Nôm — OCR tiếng Việt](https://nom-vn.nrl.ai/tasks/ocr), mã nguồn [nrl-ai/nom](https://github.com/nrl-ai/nom)):

| Engine | Giấy phép | In sạch (CER) | In nhiễu | Quét kém | Viết tay | p50 |
|---|---|---|---|---|---|---|
| **Tesseract 5 + `vie`** | Apache 2.0 | **0,00%** | **0,70%** | 30,34% | 69,34% | **80 ms** |
| **VietOCR** `vgg_transformer` | Apache 2.0 | 1,41% | 3,37% | **29,00%** | **31,82%** | 240 ms |
| EasyOCR | Apache 2.0 | 1,42% | 4,87% | 87,09% | 71,52% | 35–60 ms |
| PaddleOCR PP-OCRv5 | Apache 2.0 | 24,70% | 31,33% | 86,13% | 59,43% | — |

Kết luận vận hành:

- **Văn bản in sạch (hợp đồng, spec, bản vẽ PDF xuất text)**: Tesseract `vie` gần như hoàn hảo và nhanh gấp 3 — nhưng **chỉ khi PDF không có lớp text**, nếu có thì trích text trực tiếp, đừng OCR.
- **Bản scan cũ, mực phai**: VietOCR nhỉnh hơn rất ít (29,00% vs 30,34% CER) — cả hai đều tệ. Cách xử lý đúng là **giữ ảnh để đối chiếu**, không phải đổi engine ([quasa.io phân tích](https://quasa.io/vi/media/tesseract-hay-vietocr-chu-in-va-chu-viet-tay-dao-nguoc-ket-qua)).
- **Chữ viết tay** (biên bản hiện trường, phiếu nghiệm thu ký tay): VietOCR giảm 37,5 điểm phần trăm CER so với Tesseract (69,34 → 31,82). Nhưng 31,82% vẫn là **sai gần 1/3 ký tự** — nghĩa là dùng để *tìm* chứ không dùng để *trích xuất số liệu* mà không có người xác nhận.
- Mẫu biểu có nhãn in + nội dung viết tay: **tách hai vùng**, Tesseract cho nhãn, VietOCR cho nét bút, ghép theo toạ độ.

### 7.3 Embedding đa ngữ: BGE-M3 chưa đủ cho tiếng Việt

Đây là phát hiện kỹ thuật có hệ quả trực tiếp và ít người biết:

| Model | P@1 | P@5 | MRR@10 |
|---|---|---|---|
| Vietnamese_Reranker | **0,7944** | 0,9537 | **0,8672** |
| Vietnamese_Embedding_v2 (fine-tune từ BGE-M3) | 0,7262 | 0,9268 | 0,8149 |
| Vietnamese-bi-encoder (BKAI) | 0,7109 | 0,9014 | 0,7951 |
| **BGE-M3 (gốc)** | **0,5682** | 0,8382 | **0,6822** |

Nguồn: [AITeamVN/Vietnamese_Embedding trên Hugging Face](https://huggingface.co/AITeamVN/Vietnamese_Embedding) — nhãn B (hãng tự công bố, nhưng có bảng so sánh nhiều model và tái lập được).

Chênh lệch P@1 là **+15,8 điểm phần trăm** chỉ bằng cách fine-tune trên tiếng Việt. Trên miền pháp lý, nghiên cứu EACL 2026 xác nhận encoder chuyên tiếng Việt + BM25 vượt cả OpenAI `text-embedding-3-large` và BGE-M3 (ZaloLegalQA: P@1 = 87,40, MRR@10 = 91,67) ([EACL 2026 findings](https://aclanthology.org/anthology-files/anthology-files/pdf/findings/2026.findings-eacl.110v1.pdf)) — nhãn **A**.

Ba hệ quả:

1. **Đừng mặc định dùng model đa ngữ lớn.** Với văn bản tiếng Việt, model nhỏ fine-tune thắng model lớn đa ngữ, và chạy on-prem rẻ hơn nhiều.
2. **Luôn lai BM25 + dense + rerank.** Cả hai nguồn độc lập đều thấy hybrid thắng dense thuần; BGE-M3 hỗ trợ sẵn 3 chế độ (dense/sparse/multi-vector) ([BGE-M3](https://www.codesota.com/model/bge-m3)).
3. **Rerank là nơi đáng đầu tư nhất** — Vietnamese_Reranker đạt P@1 0,79 trong khi embedder 0,73.

### 7.4 Hàng đợi job: Postgres là đủ, và có một cái bẫy phải biết

`pg-boss` chạy trên `SKIP LOCKED`, có priority queue, dead-letter + redrive, retry backoff, cron, và **tạo job trong cùng transaction với dữ liệu nghiệp vụ** ([npm pg-boss](https://www.npmjs.com/package/pg-boss), [Encore](https://encore.dev/articles/bullmq-alternatives)). Với on-prem, đây là lựa chọn đúng: không thêm Redis, backup đi cùng backup của DB.

Nhưng có một failure mode đã được ghi lại: **pg-boss trả `null` khi từ chối enqueue, không ném lỗi**. Một policy `stately` không có `singletonKey` khiến 92% job biến mất mà không có lỗi nào — job "không thất bại, chỉ là chưa bao giờ được ghi" ([Basedash](https://www.basedash.com/blog/what-we-learned-running-background-jobs-on-postgres)). Với hệ thống AI chạy nền (OCR, embedding, sinh tóm tắt), đây là kiểu lỗi tệ nhất: im lặng.

Quy tắc: **luôn kiểm giá trị trả về của enqueue, luôn đếm job rơi, và size pool theo giây cao điểm chứ không theo trung bình** (cùng nguồn: pool max=5 → 56 acquire timeout trong một lượt 200 job; max=10 → 0).

### 7.5 Chi phí token: khi nào tự host có nghĩa

| Kịch bản | Điểm hoà vốn | Nguồn |
|---|---|---|
| Server GPU 96 GB giá 1.656 USD/tháng vs model 2 USD/10 USD mỗi triệu token | ~**414 triệu token/tháng** | [MassiveGrid](https://massivegrid.com/blog/self-hosted-llm-vs-api-cost-break-even/) |
| Cùng server vs model flagship 10/50 | ~**83 triệu token/tháng** | cùng nguồn |
| 1× H100 thuê 2.110 USD/tháng vs Llama 3.3 70B ở 1,04 USD/triệu | ~**2 tỉ token/tháng** | [rakibulinux](https://www.rakibulinux.com/blogs/self-hosted-llm-vs-api-cost-break-even) |
| TCO thật của self-host | **3–5× giá thuê GPU thô** sau khi tính nhân sự, cập nhật model, depreciation, công suất nhàn rỗi | [Marka](https://www.marka-development.com/news/self-hosted-llm-vs-api-the-real-cost-and-security-trade-offs-for-enterprise-in-2026/) |

Với quy mô một chủ đầu tư / một nhà thầu Việt Nam, lượng token/tháng nhiều khả năng dưới 50 triệu. Nghĩa là **về mặt tiền, API rẻ hơn**. Lý do duy nhất để tự host là **chính sách dữ liệu**, không phải chi phí. Và nếu tự host, đúng bài là: GPU nhỏ (24–48 GB) chạy model 27–32B lượng tử hoá 4-bit cho tác vụ hẹp, không phải cố chạy model lớn.

### 7.6 Bộ đánh giá (eval set) và log quyết định AI

Không có eval set thì mọi cải tiến là cảm tính. Khung tối thiểu, dựa trên các benchmark đã chuẩn hoá:

| Thành phần | Nội dung | Tham chiếu |
|---|---|---|
| Bộ câu hỏi có đáp án | 100–150 câu trên hồ sơ **thật** của mình, có trích dẫn vàng (spec section, trang, điều khoản) | HAGRID: 1.922 mẫu có citation vàng ([CEU 2025](https://www.etd.ceu.edu/2025/zheng_ying.pdf)) |
| Đo retrieval | Recall@k, MRR@10 | như trên |
| Đo trả lời | Claim-level: tách claim → kiểm có được đoạn trích hỗ trợ không → kiểm có đúng không | [LatticeFlow](https://latticeflow.ai/atlas/evaluation/atlas-rag-hallucination-text-documents) |
| Bộ đối chứng âm | Câu hỏi **không có đáp án trong hồ sơ** — hệ thống phải nói "không tìm thấy", không được bịa | GaRAGe: đo hành vi "deflect khi grounding không đủ" ([arXiv 2506.07671](https://www.alphaxiv.org/abs/2506.07671v1)) |
| Log | Mỗi lần AI trả lời: model, phiên bản prompt, chunk ID đã dùng, điểm tin cậy, người duyệt, quyết định | Yêu cầu audit nội bộ |
| Nhật ký sai | Ghi lỗi theo (tool, loại việc) — sau vài tuần có tỉ lệ lỗi của chính mình | [Punch List Pod](https://thepunchlistpod.com/blog/ai-hallucination-construction) |

Điểm quan trọng: **bộ đối chứng âm** là thứ phân biệt hệ thống nghiêm túc với demo. Một hệ chỉ được đo trên câu hỏi có đáp án sẽ học cách luôn trả lời.

### 7.7 Chính sách dữ liệu và con người duyệt cuối

| Yêu cầu | Cách làm on-prem | Vì sao |
|---|---|---|
| Dữ liệu khách không ra ngoài | Model chạy trong hạ tầng khách; không gọi API ngoài cho hồ sơ dự án; nếu buộc phải gọi, dùng endpoint zero-data-retention | 30% người trả lời RICS nêu lo ngại riêng tư/an ninh, tăng từ 22% ([Punch List Pod](https://thepunchlistpod.com/blog/ai-in-construction)) |
| Người duyệt cuối | Mọi đầu ra ảnh hưởng phạm vi/giá/an toàn/hợp đồng phải có người ký | Procore/Autodesk/Trunk Tools đều giữ bước này ở mọi agent GA ([Construction AI Brief](https://construction-ai-brief.vercel.app/seo/ai-construction-rfi-submittal-change-order-guide)) |
| Không tự hành | Agent chỉ **soạn**, không **gửi** | Gartner: >40% dự án agentic bị huỷ trước 2027 |
| Ghi audit | `audit_log` sẵn có của hệ thống phải ghi cả quyết định AI, không chỉ CRUD | Yêu cầu truy vết khi có tranh chấp |
| Chính sách bằng văn bản | 1 trang: việc được phép, dữ liệu cấm, mức kiểm theo tầng, ai ký | 43% người trả lời RICS chưa align với chuẩn AI của RICS (hiệu lực 3/2026) |

---

## 8. Hàm ý cho nền tảng PMO on-prem

### 8.1 Bảng quyết định

| Năng lực | Giá trị cho chủ đầu tư / nhà thầu VN | Chi phí kỹ thuật | Rủi ro | Quyết định |
|---|---|---|---|---|
| **Trợ lý hồ sơ có trích dẫn** (hỏi đáp trên toàn bộ tài liệu dự án, trả về đoạn + trang) | Cao, tức thì: cắt thời gian tìm kiếm của kỹ sư; không đòi hỏi thay đổi quy trình | **Thấp–TB**: pgvector đã có, OCR đã cần, thêm chunking + rerank + UI | Hallucination 17–33% nếu không có trích dẫn; tiếng Việt yếu nếu dùng embedding đa ngữ gốc | **LÀM NGAY** |
| **Trích xuất điều khoản hợp đồng → playbook** (thanh toán, bảo lãnh, phạt, thời hạn thông báo) | Cao: đây là chỗ mất tiền thật, và hồ sơ hợp đồng đã được upload | **TB**: cần playbook do người soạn, không phải model tự nghĩ | F1 ~0,64 trên CUAD ⇒ 1/3 điều khoản sai/thiếu nếu không có người soát | **THÍ ĐIỂM** (chỉ gắn cờ, không kết luận) |
| **Đối chiếu spec ↔ submittal** | Cao với chủ đầu tư; là điểm đau lớn nhất của khâu duyệt | **TB–Cao**: cần chuẩn hoá spec, OCR bảng, ánh xạ spec section | False negative nguy hiểm hơn false positive; Procore/Haskell 7 ngày→10 phút là nhãn C | **THÍ ĐIỂM** trên 1 dự án, 1 bộ môn |
| **Tóm tắt hồ sơ / nháp RFI / biên bản tuần có trích dẫn** | Cao, rủi ro thấp, dùng hàng ngày | **Thấp**: dùng lại hạ tầng của mục 1 | Không có gì nghiêm trọng nếu bắt buộc trích dẫn | **LÀM NGAY** |
| **Phân loại NCR / sự cố AT–VS** (text, không phải ảnh) | TB: giúp gom nhóm lặp lại, phát hiện nhà thầu phụ có hệ thống lỗi | **Thấp**: dữ liệu `ncrs`/`hse_incidents` đã có | Dữ liệu NCR thật của khách thường ít và lộn xộn; phân loại sai làm báo cáo sai | **LÀM NGAY** (chỉ gợi ý nhãn, người chọn) |
| **OCR tiếng Việt + trích bảng** (hạ tầng) | Nền cho mọi thứ khác; hồ sơ VN nhiều bản scan và viết tay | **Thấp**: Tesseract + VietOCR, Apache 2.0 | Bản scan cũ CER ~30%; viết tay ~32% ⇒ **không bao giờ** tự động ghi số liệu từ chữ viết tay | **LÀM NGAY** |
| **Eval set + log quyết định AI + hàng đợi** (hạ tầng) | Không thấy được nhưng là thứ khiến 5 dòng trên kiểm chứng được | **Thấp–TB**: pg-boss, bảng `ai_eval_runs`, `ai_decisions` | Bẫy `null` của pg-boss; eval set mục nát nếu không ai chủ | **LÀM NGAY** |
| **Đo tiến độ từ ảnh 360** (CV) | Cao về lý thuyết, nhưng chỉ khi có BIM hiện hành + lịch trình được duy trì + kỷ luật chụp tuần | **Rất cao**: phần cứng, quy trình chụp, mô hình thị giác, người xác minh, lao động | Không BIM ⇒ vô dụng (Buildots); ngưỡng 99% chỉ đạt được *nhờ* người xác minh | **KHÔNG TỰ LÀM** — tích hợp/đối tác sau |
| **Phát hiện PPE từ camera** | TB: an toàn là ưu tiên, nhưng giá trị đo được chưa được chứng minh ở đâu | **Cao**: camera, GPU, hiệu chỉnh theo công trường | Báo động giả 50–100/ngày; giám sát nhân viên; **không nguồn nào chứng minh giảm thương tích** | **KHÔNG LÀM NGAY** (chỉ khi khách trả tiền riêng) |
| **AI lập lịch / dự báo trễ bằng ML** (nPlan/ALICE) | Chỉ có giá trị khi có ≥20 dự án lịch sử cùng loại | **Cao** và **không khả thi**: 0 lịch sử ⇒ không có gì để học | Bán "AI dự báo trễ" khi chưa có dữ liệu là nói dối | **KHÔNG LÀM** — thay bằng phân tích trễ tất định trên dữ liệu mình có |
| **Agent tự gửi RFI / tự phê duyệt** | Nghe hấp dẫn, giá trị biên thấp | TB | Trách nhiệm pháp lý; Gartner >40% bị huỷ; không ai trong ngành đang chạy thật | **KHÔNG LÀM** |

### 8.2 Ba việc nên làm trong một quý

**1. "Trợ lý hồ sơ có trích dẫn" + eval set 100 câu trên hồ sơ thật.**
Đây là việc duy nhất vừa tạo giá trị nhìn thấy được vừa tạo hạ tầng đo cho mọi thứ sau. Phạm vi: PDF có lớp text → trích trực tiếp; PDF scan → Tesseract `vie`; chunk theo cấu trúc tài liệu (spec section, điều khoản), không theo độ dài ký tự; embedding **fine-tune tiếng Việt** (không dùng BGE-M3 gốc); BM25 + dense + rerank; trả lời **luôn** kèm `document_id`, `page`, `section`, `chunk_id`. Bắt buộc có bộ câu hỏi **không có đáp án** để đo hành vi "không tìm thấy". Đo bằng claim-level hallucination rate, không bằng "cảm giác hữu ích".

**2. Playbook hợp đồng chạy trên hợp đồng khách đã upload.**
Không phải "AI đọc hợp đồng hộ bạn". Là: 12–15 điều khoản chuẩn của hợp đồng xây dựng VN (tạm ứng, giữ lại bảo hành, phạt chậm, bảo lãnh, thời hạn thông báo sự kiện, điều chỉnh giá, bất khả kháng) — mỗi điều khoản một **truy vấn có cấu trúc** trả về đoạn văn + vị trí, kèm cờ "không tìm thấy". Người soát, không phải máy kết luận. Giá trị hiển thị được ngay: "hợp đồng này không có điều khoản điều chỉnh giá" là một phát hiện đáng tiền. Đây cũng là nơi +10–15% từ **hướng dẫn reviewer có cấu trúc** phát huy tác dụng, lớn hơn đổi model.

**3. Hạ tầng đo: `ai_decisions` + `ai_eval_runs` + hàng đợi pg-boss.**
Mỗi lần AI sinh ra nội dung: lưu model, prompt version, chunk đã dùng, điểm tin cậy, người duyệt, quyết định cuối, thời gian. Mỗi lần đổi prompt/model: chạy lại eval set, lưu kết quả, so với lần trước. Hàng đợi dùng pg-boss nhưng **kiểm `null`**, đếm job rơi, và tách queue theo loại việc (OCR nặng vs tóm tắt nhẹ) để một job kẹt không chặn cả hệ. Đây là việc không ai khen, nhưng thiếu nó thì 6 tháng sau không ai biết hệ thống tốt lên hay tệ đi.

### 8.3 Ba việc không nên làm

**1. Không tự xây đo tiến độ từ ảnh 360.**
Cần BIM hiện hành + lịch trình được duy trì + người đi chụp + người xác minh. Ba trong bốn thứ đó là **vận hành**, không phải code. Và ngay cả nhà dẫn đầu cũng chỉ đạt ngưỡng 99% *nhờ* con người ([Teardown](https://www.teardown.ai/companies/buildots)). Nếu khách cần, tích hợp OpenSpace/Buildots hoặc một đối tác chụp ảnh nội địa. Nguồn lực đó nên đổ vào mục 8.2.

**2. Không hứa "AI dự báo trễ" khi chưa có dữ liệu lịch sử.**
nPlan có 780.000 lịch; ALICE có 600 triệu phương án. Chúng ta có 0. Một mô hình dự báo trễ huấn luyện trên 3 dự án là một mô hình học thuộc lòng 3 dự án. Làm đúng thay thế: phân tích trễ **tất định** (đường găng, trễ thực tế vs kế hoạch theo từng hoạt động, cảnh báo ngưỡng) — cái này đã đủ giá trị và giải thích được với chủ đầu tư. Khi nào tích luỹ đủ 20+ dự án có lịch trình sạch, hãy nói lại.

**3. Không để AI tự gửi hoặc tự duyệt bất cứ thứ gì.**
Không phải vì model yếu. Vì (a) trách nhiệm pháp lý vẫn thuộc người ký, (b) chưa có ai trong ngành vận hành thật sự autonomous nhiều agent, (c) Gartner dự báo >40% dự án agentic bị huỷ trước cuối 2027 vì chi phí, giá trị không rõ và kiểm soát rủi ro yếu. Mọi nút "gửi" phải là người bấm. Điều này cũng là lợi thế bán hàng: một hệ thống nói được "AI soạn, người ký, có log" dễ bán cho chủ đầu tư hơn một hệ thống hứa tự động hoá.

### 8.4 Một điểm bối cảnh Việt Nam đáng đưa vào lộ trình

Quyết định 258/QĐ-TTg (17/03/2023) đặt lộ trình BIM: giai đoạn 2 **từ 2025** bắt buộc BIM với công trình cấp II trở lên của dự án đầu tư xây dựng mới dùng vốn đầu tư công; và từ 2027 xem xét mở rộng ra toàn bộ dự án mới dùng vốn công ([Bộ Xây dựng](https://moc.gov.vn/vn/_layouts/15/NCS.Webpart.MOC/mt_poup/Intrangweb.aspx?IdNews=85621), [toàn văn 258/QĐ-TTg](https://bim.gxd.vn/van-ban/quyet-dinh-258-2023-QD-TTg)).

Hệ quả: lượng dự án **có BIM** sẽ tăng trong 2–3 năm tới. Đó là thời điểm năng lực "ảnh → tiến độ" trở nên khả thi về dữ liệu. Nhưng nó cũng có nghĩa: **xây BIM viewer + liên kết cấu kiện ↔ hạng mục ↔ tiến độ ngay bây giờ là đầu tư đúng**, còn xây mô hình thị giác ngay bây giờ là đầu tư sớm một nhịp. Chuẩn bị dữ liệu trước, mô hình sau.

---

## 9. Tóm tắt một trang

| Câu hỏi | Trả lời |
|---|---|
| CV tiến độ có chín không? | Chín về vận hành, **không** chín về bằng chứng: không có benchmark độc lập nào. Và nó cần BIM + lịch trình + người chụp + người xác minh. |
| AI tài liệu có đáng làm không? | **Có, đây là chỗ đáng làm nhất.** Giá trị đo được, việc cần làm kiểm tra được, và nó đúng thế mạnh on-prem. |
| Độ chính xác thật là bao nhiêu? | Trích điều khoản ~F1 0,64; LLM out-of-box bỏ 30–35% deal point; công cụ pháp lý có grounding vẫn hallucinate 17–33%. Thiết kế phải giả định **có sai**. |
| AI lập lịch? | Không, cho đến khi có dữ liệu lịch sử của chính mình. nPlan/ALICE không có đánh giá độc lập. |
| An toàn/PPE? | Kỹ thuật chạy được, giá trị chưa được chứng minh (không nguồn nào liên kết với giảm thương tích). Báo động giả là vấn đề thật. |
| Hạ tầng on-prem? | pgvector đủ (nhớ trần 2.000 chiều); DB nhúng: Tesseract cho in, VietOCR cho viết tay; embedding **phải** fine-tune tiếng Việt (+15,8 điểm P@1); pg-boss cho queue (nhớ bẫy `null`); self-host chỉ vì chính sách dữ liệu, không vì tiền. |
| On-prem tránh phụ thuộc API bên thứ ba thế nào? | Procore cắt API Trunk Tools 9/2025. Một hệ chạy trên đĩa của khách không ai cắt được. |

---

## 10. Nguồn

- AI in Construction: The State of the Industry in 2026 — https://thepunchlistpod.com/blog/ai-in-construction — truy cập 2026-12-10
- AI Hallucination Risk in Construction — https://thepunchlistpod.com/blog/ai-hallucination-construction — truy cập 2026-12-10
- AI in Construction Scheduling: What Tools Exist and What They Can't Do Yet — https://thepunchlistpod.com/blog/ai-construction-scheduling — truy cập 2026-12-10
- AI on Trial: Legal Models Hallucinate in 1 out of 6 (or More) Benchmarking Queries (Stanford HAI) — https://hai.stanford.edu/news/ai-trial-legal-models-hallucinate-1-out-6-queries — truy cập 2026-12-10
- 2026 construction industry outlook (AGC/Sage) — https://www.sage.com/en-us/blog/2026-construction-industry-outlook/ — truy cập 2026-12-10
- Dodge/CMiC contractor AI survey coverage (Construction Dive) — https://www.constructiondive.com/news/builders-ai-transform-businesses-survey/807555/ — truy cập 2026-12-10
- Gartner: Over 40% of agentic AI projects will be canceled by end of 2027 — https://www.gartner.com/en/newsroom/press-releases/2025-06-25-gartner-predicts-over-40-percent-of-agentic-ai-projects-will-be-canceled-by-end-of-2027 — truy cập 2026-12-10
- MIT report: 95% of generative AI pilots at companies are failing (Fortune) — https://fortune.com/2025/08/18/mit-report-95-percent-generative-ai-pilots-at-companies-failing-cfo/ — truy cập 2026-12-10
- Why Did 42% of Companies Abandon the Majority of Their AI Initiatives in 2025 — https://www.cloudservus.com/blog/why-did-42-of-companies-abandon-the-majority-of-their-ai-initiatives-in-2025 — truy cập 2026-12-10
- Enterprise AI Abandonment in 2025 (Pertama Partners) — https://www.pertamapartners.com/insights/enterprise-ai-abandonment-2025 — truy cập 2026-12-10
- Why Construction AI Projects Fail (Contracts Connected) — https://contractsconnected.com/research/why-construction-ai-projects-fail — truy cập 2026-12-10
- OpenSpace Acquires Construction Progress Tracking Leader Disperse (PR Newswire) — https://prnewswire.com/news-releases/openspace-acquires-construction-progress-tracking-leader-disperse-302596167.html — truy cập 2026-12-10
- OpenSpace Launches Comprehensive Progress Tracking Solution — https://www.openspace.ai?p=5670 — truy cập 2026-12-10
- OpenSpace pricing, plans and AI features — https://constructionaitools.com/tools/openspace — truy cập 2026-12-10
- OpenSpace: business model, traction, outlook (Teardown) — https://www.teardown.ai/companies/openspace — truy cập 2026-12-10
- Buildots: business model, traction, outlook (Teardown) — https://www.teardown.ai/companies/buildots — truy cập 2026-12-10
- Doxel AI: business model, traction, outlook (Teardown) — https://www.teardown.ai/companies/doxel — truy cập 2026-12-10
- NCC makes Buildots a preferred supplier (Construction Metrics, 2026-10-31) — https://constructionmetrics.com/2026/10/31/ncc-buildots-preferred-supplier-plan-complete — truy cập 2026-12-10
- NCC case study: 230% boost via Buildots — https://buildots.com/case-studies/ncc-partners-with-buildots — truy cập 2026-12-10
- Buildots vs OpenSpace pricing (Softwr, 2026-09-01) — https://www.softwr.com/compare/openspace-ai-vs-buildots — truy cập 2026-12-10
- Buildots vs OpenSpace (Constructelligence) — https://constructelligence.co/guides/buildots-vs-openspace — truy cập 2026-12-10
- Best AI Site Monitoring Tools 2026 (AI Building Tools) — https://aibuildingtools.com/best-ai-for/site-monitoring — truy cập 2026-12-10
- EarthCam Launches New SolsticeCam With EarthCam AI — https://www.earthcam.net/press-release/earthcam-launches-new-solsticecam-for-construction-now-with-earthcam-ai/ — truy cập 2026-12-10
- EarthCam AI-Powered Robotic Camera for Interior Construction — https://www.globenewswire.com/de/news-release/2025/10/08/3163550/0/en/earthcam-launches-ai-powered-robotic-camera-for-interior-construction.html — truy cập 2026-12-10
- Trimble to Acquire Document Crunch (Trimble IR, 2026-04-02) — https://investor.trimble.com/news/news-details/2026/Trimble-to-Acquire-Document-Crunch-to-Add-AI-Powered-Risk-Management-and-Document-Compliance-to-Trimble-Construction-One-Project-Delivery-Ecosystem/default.aspx — truy cập 2026-12-10
- AI contract review for construction, explained (Trunk Tools) — https://trunktools.com/blog/ai-contract-review-for-construction-explained — truy cập 2026-12-10
- Trunk Tools Review (BestCRE) — https://bestcre.com/trunk-tools-review-cre-ai — truy cập 2026-12-10
- Trunk Tools Removed From Procore API Access (ENR) — https://www.enr.com/articles/61789-trunk-tools-removed-from-procore-api-access-groundbreak-attendance-refunded — truy cập 2026-12-10
- Procore vs Autodesk Construction Cloud (Construction Perks, 2026) — https://www.constructionperks.com/blog/procore-vs-autodesk-construction-cloud — truy cập 2026-12-10
- AI for RFIs, submittals, and change orders: what it actually does in 2026 — https://construction-ai-brief.vercel.app/seo/ai-construction-rfi-submittal-change-order-guide — truy cập 2026-12-10
- Benchmarking LLM Contract Review (Sygnet AI) — https://sygnet.ai/blog/benchmarking-llm-contract-review-accuracy-efficiency — truy cập 2026-12-10
- Contract Intelligence: A Scaled Benchmark (Harvey AI) — https://www.harvey.ai/blog/contract-intelligence-benchmark — truy cập 2026-12-10
- Evidence-Grounded Contract Clause Classification with Small Language Models (EACL 2026 NLLP) — https://aclanthology.org/2026.nllp-1.7.pdf — truy cập 2026-12-10
- LLMs in contract review: benchmarking accuracy and efficiency (WorldCC) — https://www.worldcc.com/resource/when-we-took-a-data-driven-look-at-large-language-models-llms-in-contract-review-we-found-a-few-noteworthy-insights.html — truy cập 2026-12-10
- GaRAGe: A Benchmark with Grounding Annotations for RAG Evaluation — https://www.alphaxiv.org/abs/2506.07671v1 — truy cập 2026-12-10
- RAG Hallucination (Text Documents) — LatticeFlow Atlas — https://latticeflow.ai/atlas/evaluation/atlas-rag-hallucination-text-documents — truy cập 2026-12-10
- RAG passes hallucination checks while citing the wrong entity (AuthorityOn AI) — https://www.authorityon.ai/pulse/2026/07/rag-entity-attribution-failure-benchmark — truy cập 2026-12-10
- Evaluating citation hallucination in RAG pipelines (CEU, 2025) — https://www.etd.ceu.edu/2025/zheng_ying.pdf — truy cập 2026-12-10
- ALICE — AI Construction Project Planning and Scheduling — https://www.alicetechnologies.com/home — truy cập 2026-12-10
- Revolutionising Construction Scheduling with Alice Plan AI (ALICE blog) — https://blog.alicetechnologies.com/news/revolutionising-construction-scheduling-with-alice-plan-ai-2d-visual-planning — truy cập 2026-12-10
- nPlan — On a nuclear new build, the schedule drives the cost — https://www.nplan.io/nuclear-new-build — truy cập 2026-12-10
- AI in Construction 2026 / scheduling claims (The Power of AI) — https://the-power-of.ai/industry/construction-architecture/smart-construction-planning-and-scheduling — truy cập 2026-12-10
- AI-Driven Scheduling in Construction (IJNIET, 2026) — http://www.ijniet.org/wp-content/uploads/2026/03/3.pdf — truy cập 2026-12-10
- Detection of PPE Compliance on Construction Site Using CV (Frontiers, 2020) — https://www.frontiersin.org/journals/built-environment/articles/10.3389/fbuil.2020.00136/full — truy cập 2026-12-10
- Construction Site Safety Management: A Computer Vision and Deep Learning Approach (PMC) — https://pmc.ncbi.nlm.nih.gov/articles/PMC9863726 — truy cập 2026-12-10
- AI System For Detecting Safety Gear (IJCRT, 2025) — https://www.ijcrt.org/papers/IJCRT2511208.pdf — truy cập 2026-12-10
- Computer Vision for Construction Site Safety and Progress (IJERT, 2026) — https://www.ijert.org/research/computer-vision-for-construction-site-safety-and-progress-IJERTV15IS050025.pdf — truy cập 2026-12-10
- Warned 300 Times Before the Accident: What Does AI See? (DAA Engineering, 2026-11-30) — https://www.daaeng.com/en/insights/warned-300-times-before-the-accident-what-does-ai-see — truy cập 2026-12-10
- AI Construction Safety (Redex Consulting) — https://redexconsulting.com/ai-construction-safety/ — truy cập 2026-12-10
- National Census of Fatal Occupational Injuries in 2024 (BLS) — https://www.bls.gov/news.release/cfoi.nr0.htm — truy cập 2026-12-10
- Automated Defect Detection in High-Rise Façades Using AI and Drone-Based Inspection (Preprints, 2025) — https://www.preprints.org/manuscript/202509.1064 — truy cập 2026-12-10
- Infrastructure automated defect detection with ML: a systematic review (Talebi et al., 2025) — https://ira.lib.polyu.edu.hk/bitstream/10397/114178/1/Talebi_Infrastructure_Automated_Defect_Detection.pdf — truy cập 2026-12-10
- Interpretable ML-Based Text Classification for Construction Quality Defect Reports — https://www.semanticscholar.org/paper/Interpretable-Machine-Learning-Based-Text-Method-Wang-Zhang/0fd68b45e8cc0506a1675785064f6ac55ae19574 — truy cập 2026-12-10
- Inside the collapse of Builder.ai: Was it even an AI company? (Rest of World, 2025) — https://restofworld.org/2025/builderai-ai-apps-downfall/ — truy cập 2026-12-10
- Builder.ai — Killed by AI (funding burned) — https://killedbyai.net/dead/builder-ai/ — truy cập 2026-12-10
- pgvector — AI Tool Review 2026 (Tool Academy AI) — https://www.toolacademy.ai/tools/pgvector — truy cập 2026-12-10
- pgvector Performance & Optimization 2025 (Zylos Research) — https://zylos.ai/research/pgvector-optimization-2025 — truy cập 2026-12-10
- Scaling pgvector to Billion Vector Workloads (Muhammad Amal) — https://muhammadamal.my.id/blog/scaling-pgvector-to-billion-vector-workloads — truy cập 2026-12-10
- OCR tiếng Việt — chọn engine theo loại ảnh (Nôm, đo 2026-05-01) — https://nom-vn.nrl.ai/tasks/ocr — truy cập 2026-12-10
- nrl-ai/nom — Vietnamese AI toolkit (GitHub) — https://github.com/nrl-ai/nom — truy cập 2026-12-10
- Tesseract và VietOCR: chữ in, chữ viết tay đổi kết quả (quasa.io) — https://quasa.io/vi/media/tesseract-hay-vietocr-chu-in-va-chu-viet-tay-dao-nguoc-ket-qua — truy cập 2026-12-10
- VietOCR — Development Plan / Usage — https://vietocr.sourceforge.net/developers.html — truy cập 2026-12-10
- AITeamVN/Vietnamese_Embedding (Hugging Face) — https://huggingface.co/AITeamVN/Vietnamese_Embedding — truy cập 2026-12-10
- Which Works Best for Vietnamese? Information Retrieval across Domains (EACL 2026 Findings) — https://aclanthology.org/anthology-files/anthology-files/pdf/findings/2026.findings-eacl.110v1.pdf — truy cập 2026-12-10
- BGE-M3 — model card & benchmarks (CodeSOTA) — https://www.codesota.com/model/bge-m3 — truy cập 2026-12-10
- BGE-M3: Unified Multilingual Retrieval Model (Emergent Mind) — https://www.emergentmind.com/topics/bge-m3 — truy cập 2026-12-10
- pg-boss (npm) — https://www.npmjs.com/package/pg-boss — truy cập 2026-12-10
- What we learned running background jobs on Postgres (Basedash) — https://www.basedash.com/blog/what-we-learned-running-background-jobs-on-postgres — truy cập 2026-12-10
- BullMQ Alternatives in 2026 (Encore) — https://encore.dev/articles/bullmq-alternatives — truy cập 2026-12-10
- Self-Hosted LLM vs API: Where the Break-Even Really Is (MassiveGrid) — https://massivegrid.com/blog/self-hosted-llm-vs-api-cost-break-even/ — truy cập 2026-12-10
- Self-Hosted LLM vs API: The Real Break-Even 2026 (rakibulinux) — https://www.rakibulinux.com/blogs/self-hosted-llm-vs-api-cost-break-even — truy cập 2026-12-10
- Self-Hosted LLM vs API: When Does Self-Hosting Pay Off (OpenRouter) — https://openrouter.ai/blog/insights/self-hosted-llm-vs-api/ — truy cập 2026-12-10
- Self-Hosted LLM vs API: Real Cost & Security Trade-offs for Enterprise 2026 (Marka) — https://www.marka-development.com/news/self-hosted-llm-vs-api-the-real-cost-and-security-trade-offs-for-enterprise-in-2026/ — truy cập 2026-12-10
- Are AI Takeoffs Accurate in 2026? (ConstructConnect) — https://www.constructconnect.com/blog/are-ai-takeoffs-accurate-in-2026 — truy cập 2026-12-10
- Quyết định 258/QĐ-TTg — lộ trình áp dụng BIM — https://bim.gxd.vn/van-ban/quyet-dinh-258-2023-QD-TTg — truy cập 2026-12-10
- Ứng dụng BIM trong thẩm định, cấp phép, quản lý dự án (Bộ Xây dựng) — https://moc.gov.vn/vn/_layouts/15/NCS.Webpart.MOC/mt_poup/Intrangweb.aspx?IdNews=85621 — truy cập 2026-12-10
- Lộ trình áp dụng BIM trong hoạt động xây dựng (EVN) — https://www.evn.com.vn/d6/news/Lo-trinh-ap-dung-Mo-hinh-thong-tin-cong-trinh-BIM-trong-hoat-dong-xay-dung-0-10-119387.aspx — truy cập 2026-12-10
