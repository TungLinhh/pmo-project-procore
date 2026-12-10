# Kế hoạch cải tiến sản phẩm — sau nghiên cứu đối thủ 2026-12

**Ngày lập:** 2026-12-10 · **Nhánh:** `redesign/core-clean`
**Nguồn nghiên cứu:** `docs/research/2026-12/` — `01-procore.md` (402 dòng, 34 nguồn),
`02-autodesk-oracle.md` (388 dòng, 74 nguồn), `03-pmis-midmarket.md` (467 dòng, 70+ nguồn),
`04-ai-field-tech.md` (489 dòng, 77 nguồn), `05-packaging-vn-market.md` (295 dòng).
**Cách đọc:** tài liệu này **không** thay đổi trạng thái nghiệm thu. Trạng thái ba tầng vẫn ở
`docs/ACCEPTANCE_STATUS_VI.md` (A đã chốt dữ liệu / B UAT chưa ký / C production chưa đạt).

Quy ước bằng chứng: **[ĐO]** = đo được trong repo hôm nay; **[NC]** = kết luận từ nghiên cứu
đối thủ (có nguồn trong các file trên); **[SP]** = đã chốt (SP-1/SP-2, 2026-12-10, §7).

**Trạng thái quyết định:** D1–D8 **đã chốt 2026-12-10** (xem §7). Ba mục chốt khác khuyến nghị
của tôi và **đổi kế hoạch**: **D1 = (c)** bán cho cả chủ đầu tư và nhà thầu ⇒ thêm P0-7;
**D2 = (b)** tính giá theo số dự án, người dùng không giới hạn ⇒ thay công thức ở §5;
**D3 = (b)** luật sư rà toàn bộ trước ⇒ P0-1 bị chặn ở cửa pháp lý, nên P0-2/P0-7 làm trước.
Hai mục phụ đã chốt cùng ngày: **SP-1** (`paid_amount` importer S&P — phương án (a): importer
không tự ghi PAID) và **SP-2** (D1 = c **không** gồm bóc tiên lượng/dự toán).

---

## 1. Chẩn đoán: 6 kết luận

1. **[NC] Chúng ta không cạnh tranh ở tầng BIM, và không cần.**
   Autodesk có 20 năm Revit; ta có viewer. Nhưng Autodesk Forma **không có CPM, không có EVM,
   không có delay/TIA, không có transmittal** — họ chỉ *nhập* lịch từ P6/MS Project. Oracle có
   đủ những thứ đó nhưng Aconex/Textura/CIC **chỉ có cloud**. Phân khúc "kiểm soát dự án theo
   hợp đồng, dữ liệu không ra khỏi nhà" đang trống.

2. **[NC] Đối thủ thật là sản phẩm nội địa, không phải Procore/Trimble.**
   Procore không có tiếng Việt, không có app zone VN, chỉ bán AI ở zone US. Nhưng PMS-ABCD
   (CIC) đã có 10 bước theo NĐ 217/2026, đối chiếu 4 cấp, BIM ISO 19650, RLS PostgreSQL, Docker
   on-prem, AI tiếng Việt; MekongSoft có GPMB theo Luật Đất đai 2024.
   ⇒ **Bỏ câu "on-prem + RLS là lợi thế"** khỏi mọi tài liệu bán hàng. Nó không còn đúng.

3. **[NC] Cửa sổ lợi thế 12–18 tháng nằm ở nội dung pháp lý, không ở tính năng.**
   Toàn bộ nền nghị định hướng dẫn Luật Xây dựng bị thay từ **01/7/2026**: Luật 135/2025/QH15,
   NĐ 207/2026 (chất lượng — thay NĐ 06/2021), NĐ 210/2026 (hợp đồng — thay NĐ 37/2015 và
   50/2021), NĐ 206/2026 (chi phí — thay NĐ 10/2021), NĐ 217/2026 (quản lý dự án). Đã đối
   chiếu Công báo Chính phủ (`vanban.chinhphu.vn`, `xaydungchinhsach.chinhphu.vn`).
   Không đối thủ ngoại nào sinh được Mẫu 03.a, bộ 01–07/QTDA + 11/QTDA, 02.a–05.a/TT, biên bản
   nghiệm thu theo Phụ lục NĐ 207/2026. Đối thủ nội đang viết lại. Sau 2027 "đúng luật" thành
   commodity và cuộc chơi quay về giá.

4. **[NC] Hai con số đổi hành vi nghiệp vụ ngay, và chúng đòi dữ liệu chứ không đòi UI:**
   trần **tạm ứng 30%** (trước 50%) và thanh toán **≤14 ngày làm việc** (NĐ 210/2026). Hợp đồng
   ký trước 01/7/2026 vẫn theo luật cũ ⇒ hệ thống phải chạy **hai bộ luật song song nhiều năm**.

5. **[NC] Không tính theo ghế.** Đã chốt D2 = (b) ở §5: giá theo số dự án, người dùng không
   giới hạn — vì tính theo ghế, chủ đầu tư sẽ mua ít account, nhà thầu quay lại gửi Excel và
   hệ thống chết vì thiếu dữ liệu vào. (Các mô hình theo khối lượng/doanh thu ở nghiên cứu
   chỉ còn là bằng chứng cho "không ghế", không phải mô hình giá của ta.)

6. **[ĐO] Sản phẩm hiện tại mạnh ở nơi đối thủ yếu, nhưng thiếu đúng bốn thứ làm nên "hồ sơ dự án":**
   `rfis`, `drawing_sheets`/`drawing_revisions`, `correspondence`, `change_events`/`change_orders`,
   `legal_regime`, `guarantees` (bảo lãnh), `punch_list` — **đều không có bảng nào** trong
   `backend/drizzle/` (grep 0 kết quả). Đang có: `submittals` + `submittal_transmittals`,
   `retention_amount`/`retention_held` trong `payments`, approval engine, audit log.

---

## 2. Hiện trạng đo được (không phải tự đánh giá)

| Hạng mục | Trạng thái hôm nay | Bằng chứng |
|---|---|---|
| Kiểm soát tiến độ | CPM + kịch bản what-if (nén lịch, trễ, ACCEPT_DELAY), health/S-curve | `tests/e2e/pillar-sim.mjs`, `accept-delay.mjs`, `schedule-compress.mjs` |
| Kiểm soát chất lượng | QA/QC, NCR (không nhảy OPEN→CLOSED), HSE, hành động khắc phục | `tests/e2e/quality.mjs` |
| Hiện trường | Báo cáo ngày có khối lượng → `progress_entries`, khoá sau duyệt | `tests/e2e/field-input.mjs` |
| Mua hàng & kho | MR/PO/GRN, tồn kho là tổng `qty_delta`, chặn nhận vượt PO | `tests/e2e/procurement-invariants.mjs` |
| Tiền | Payment idempotent theo `(project_id, key)`, `paid_at` timestamptz, cộng micro nguyên | `tests/e2e/payment-idempotency-tenant.mjs`, `money-precision.mjs` |
| Phê duyệt | Nhiều cấp, snapshot chain, chặn tự duyệt bước cuối, leo thang TVGS | `tests/e2e/approval-engine.mjs` |
| Tài liệu | Upload + phân loại, content-addressed sha256, BIM viewer | `tests/e2e/storage-s3.mjs`, `step0-*` |
| Đa tenant | RLS qua GUC + `AsyncLocalStorage`, app role non-superuser | `tests/e2e/tenant-integrity-fk.mjs` |
| Pháp lý VN | **Không có** trường `legal_regime`, không mẫu biểu, không đồng hồ nghĩa vụ | grep 0 |
| RFI / sổ bản vẽ / change order | **Không có** | grep 0 |
| EVM (PV/EV/AC, CPI/SPI, EAC) | **Không có**; chỉ có S-curve kế hoạch vs thực tế | `lib/s-curves.js` |

---

## 3. Kế hoạch 3 tầng

Nguyên tắc xếp: **giá trị trên mỗi giờ code**, và mỗi tầng phải mở khoá tầng sau (không làm
song song 8 mục P0 nửa vời — bài học "làm quá nhiều module, không cái nào đủ sâu").

### Tầng P0 — 2 quý tới (0–6 tháng). Điều kiện vào: **đã thỏa** — D1–D8 chốt 2026-12-10 (§7); SP-2 đã chốt cùng ngày (không gồm dự toán) nên phạm vi P0 không còn phụ thuộc.

> **D1 = (c): bán cho cả chủ đầu tư và nhà thầu ngay.** Đây là lựa chọn khác khuyến nghị (a)
> và **có hệ quả phải nói rõ**: sản phẩm hiện tại là owner-side, nên "cả hai" không thể chỉ là
> đổi lời giới thiệu. Cách hiểu tôi đang dùng để lập kế hoạch — cần chủ dự án xác nhận lại
> đúng một dòng này: **nhà thầu là người dùng hạng nhất (có tài khoản, có dự án, có hồ sơ của
> mình), nhưng KHÔNG xây bóc tiên lượng/dự toán** (vẫn giữ ở mục "không làm" §4). Phần
> contractor-side đưa vào P0 là: tài khoản theo dự án, "Hồ sơ của tôi" (submittal/RFI/đề nghị
> thanh toán của mình), hợp đồng phụ và nhật ký hiện trường theo dự án được chia sẻ; T&M
> ticket có chữ ký khách vẫn ở tầng P2. **SP-2 đã chốt 2026-12-10: không gồm dự toán.** (Nếu
> đổi ý đưa dự toán vào, P0 dài thêm ~2 quý và phải cắt P0-3 hoặc P0-6.)

| # | Hạng mục | Vì sao đứng đây | Ghi chú kỹ thuật |
|---|---|---|---|
| P0-1 | **`legal_regime` + bộ mẫu biểu có version** | Không có thì mọi hạng mục pháp lý khác đều sai mẫu. Mẫu là **dữ liệu**, không phải code ⇒ nghị định sau thành cấu hình, không thành sprint | Cột `projects.legal_regime` + `contracts.legal_regime` (`pre_2026_07`/`post_2026_07`); bảng `legal_templates` (code, version, effective_from, file, biến); hiển thị "luật đang áp dụng" trên từng bản in; **cổng phát hành: ý kiến luật sư bằng văn bản (D3 = b)** |
| P0-2 | **Đồng hồ nghĩa vụ hợp đồng** | Trần tạm ứng 30% + thanh toán 14 ngày làm việc là hai con số khách bị phạt nếu sai; tính bằng ngày làm việc, không phải ngày lịch | `payment_due_at` theo `BUSINESS_TODAY_SQL` + lịch nghỉ; cảnh báo trước hạn; chặn tạm ứng vượt trần theo `legal_regime` |
| P0-3 | **RFI + Sổ bản vẽ theo rev** | Thiếu thì submittal đứng một mình, không thành hồ sơ dự án. Là nền cho AI trích dẫn sau này | `rfis` (đánh số, ball-in-court, link sheet/submittal); `drawing_sheets` + `drawing_revisions` (rev, ngày, trạng thái, hash) |
| P0-4 | **Ball-in-court + tuổi item + leo thang** | Đây là *hành vi* tạo giá trị hằng ngày, không phải màu sắc. Đã có leo thang TVGS (3 ngày) để tái dùng | Thêm `current_holder`, `due_at`, `escalated_at` cho submittal/RFI/NCR/PO; cron phải khoá `tenant_id` |
| P0-5 | **EVM chuẩn + baseline nhiều tầng + khoá kỳ** | Autodesk không có; Oracle có nhưng cloud. Dùng lại dữ liệu đã có (BOQ, progress VERIFIED, payments) | PV/EV/AC, CPI/SPI, CV/SV, EAC/ETC; `baselines` có `type`; period close để số không đổi sau báo cáo |
| P0-6 | **Transmittal + correspondence register** | Tính năng đắt giá nhất trên mỗi giờ code: là bằng chứng pháp lý khi tranh chấp | Đánh số duy nhất, thread trả lời, đính kèm bất biến (sha256), xuất PDF có dấu thời gian |
| P0-7 | **Cộng tác viên ngoài (D7 = a) + mặt bằng nhà thầu (D1 = c)** | **Nâng lên P0** vì D1 = c và D2 = b đều dựa trên việc nhà thầu vào được hệ thống | Tài khoản theo dự án, có `expires_at`, chỉ thấy dự án được mời; menu "Hồ sơ của tôi" gom submittal/RFI/thanh toán của chính nhà thầu; gồm hợp đồng phụ và nhật ký hiện trường theo dự án được chia sẻ |
| P0-8 | **AI trợ lý hồ sơ có trích dẫn + eval set (D6 = a)** | Nâng từ P1 lên vì D6 = a. Phải có hồ sơ đúng mẫu (P0-1) và đánh số (P0-3/P0-6) mới trích dẫn được | Trả `citations[]` (file, rev, trang), chạy theo RLS người hỏi, log `ai_decisions`, có công tắc tắt AI; eval 100 câu **có cả câu không có đáp án**. Xây trên schema P0-1/P0-3/P0-6 được ngay; chỉ phát hành khi P0-1 qua cửa luật sư |

**Không gộp P0-1 và P0-2**: mẫu biểu cần nội dung pháp lý (luật sư), đồng hồ nghĩa vụ chỉ cần
số học. Làm P0-2 trước để có giá trị trong 2–3 tuần, P0-1 chạy song song phần schema.

**D3 = (b): thuê luật sư rà toàn bộ trước khi phát hành.** Hệ quả: P0-1 bị chặn ở cửa "có ý kiến
luật sư bằng văn bản" trước khi giao khách đầu tiên, nên **P0-2 và P0-7 phải làm trước** để
không cả tầng P0 đứng chờ. Việc cần làm ngay: chọn luật sư, gửi bộ mẫu nháp + danh mục hồ sơ
(không chờ code xong mới gửi), và chốt câu chữ hợp đồng "cập nhật trong 15 ngày làm việc kể từ
khi có văn bản mới" — không cam kết "tuân thủ 100%".

### Tầng P1 — 6–12 tháng. Điều kiện vào: P0 đã có ít nhất **một khách thật dùng**.

| # | Hạng mục | Vì sao |
|---|---|---|
| P1-1 | **Retention thật + sổ bảo lãnh** (tạm ứng/thực hiện/bảo hành, cảnh báo 30/15/7 ngày) | `retention_amount` đã có nhưng chỉ là số trên payment; bảo lãnh chưa có registry. **D8 = (b): giữ nguyên kiểm tra `retention_held` phải bằng đúng `retention_amount` trên mỗi payment** ⇒ giải phóng từng mốc ghi đúng bằng số của mốc đó vào `retention_released_amount` (không sửa `retention_held`), chặn số âm/dư và ghi audit "ai giải phóng, mốc nào" |
| P1-2 | **Đối chiếu 4 cấp** (TMĐT ≥ dự toán ≥ giá gói/hợp đồng ≥ thanh toán) | CIC đã có; đây là thứ chủ đầu tư nhà nước kiểm tra đầu tiên |
| P1-3 | **Change event → change order → budget** | Nơi rò rỉ tiền lớn nhất; nối được invoice sẵn có. Cộng micro nguyên, không cộng float |
**Đã nâng lên P0:** cộng tác viên ngoài → P0-7 (D1/D7), AI trợ lý hồ sơ → P0-8 (D6). P1 còn P1-1–P1-3.

### Tầng P2 — 12–18 tháng. Chỉ mở khi P1-1–P1-3 xong.

Delay analysis/TIA · DCMA 14-point & schedule quality · punch list + closeout package ·
điều phối nhân lực từ manpower plan · T&M ticket có chữ ký khách · kế hoạch vốn & giải ngân ·
BIM state machine ISO 19650 (WIP→Shared→Approval→Published) · webhook + API token có HMAC ·
đấu thầu tối thiểu (package → mời → nhận → so sánh).

---

## 4. Danh sách "không làm" (và lý do nói với khách)

| Không làm | Lý do |
|---|---|
| Estimating / takeoff / bóc tiên lượng | Là sản phẩm riêng, cạnh tranh với QS và phần mềm dự toán VN. Ta chỉ **nhập** dự toán. **Lưu ý:** D1 = (c) đưa nhà thầu thành người dùng hạng nhất, nhưng SP-2 đã chốt 2026-12-10 là **không** gồm dự toán — nếu đổi ý thì P0 dài thêm ~2 quý và phải cắt P0-3 hoặc P0-6 |
| Procore Pay / lien waiver / lien rights | Sản phẩm tài chính có giấy phép *money transmitter*, gắn luật Mỹ. VN không có cơ chế lien tương đương |
| Marketplace / partner network | Cần hai phía; không có mạng thì vô nghĩa. Thay bằng API + webhook + import/export |
| Power BI làm tầng analytics | Buộc khách mua license ngoài, dữ liệu phải ra khỏi hệ. Thay bằng báo cáo nhúng + export có schema ổn định |
| BIM authoring / clash engine chuyên sâu | Cần geometry kernel. IFC/BCF + issue là đủ |
| Tự xây CV đo tiến độ từ ảnh | Là bài toán **vận hành** (BIM hiện hành + người chụp + người xác minh), không phải mô hình. 6/7 cái tên trong phạm vi đã bị thâu tóm |
| Tự host LLM để tiết kiệm | Hoà vốn ~83–414 triệu token/tháng, TCO thật 3–5× thuê GPU. Chỉ tự host vì chính sách dữ liệu |
| Hứa "AI dự báo trễ" | Chưa có lịch sử dự án; không có benchmark độc lập nào trong ngành |
| Bán chứng chỉ cloud (SOC2/FedRAMP) làm điểm chính | Với on-prem khách đã giữ dữ liệu. Bán bằng backup/restore đã kiểm, audit, phân quyền, mã hoá |

---

## 5. Đóng gói & định giá — ĐÃ CHỐT 2026-12-10: **D2 = (b) theo số dự án**

Chủ dự án chốt **tính theo số dự án, người dùng không giới hạn**. Công thức cũ
(`L × M × K × H`, hệ số theo khối lượng xây dựng/năm) **bị thay** — ghi lại để không ai đọc
nhầm thành quyết định hiện hành:

```
Giá license = G × M × H
  G = giá nền theo số dự án đang chạy (chốt theo bậc ở dòng dưới: 1–3 / 4–15 / >15 dự án)
  M = hệ số module (nền tảng tối thiểu = 1,0; mỗi module thêm ×1,15–1,3)
  H = hệ số triển khai (tại chỗ / từ xa / có di trú dữ liệu) — giá trị hệ số chưa chốt, chưa báo giá khi chưa có
Người dùng nội bộ: KHÔNG giới hạn, KHÔNG tính ghế
Nhà thầu/TVGS: miễn phí, có hạn, có phạm vi (D7 = a)
Bảo trì năm = 18% (A) · 20% (B) · 22% (C) × giá license — "cập nhật pháp lý", không phải "sửa lỗi"
Dịch vụ triển khai = 30–60% giá phần mềm (thấp hơn là bán rẻ năng lực)
```

Ba gói: A "Khởi đầu" (1–3 dự án) · B "Chuẩn" (4–15 dự án) · C "Doanh nghiệp" (>15 dự án,
đa công ty con).

**Định nghĩa "dự án" phải ghi trong hợp đồng** (nếu không sẽ tranh cãi lúc gia hạn): một dự án
= một mã dự án có chủ đầu tư + địa điểm + quyết định đầu tư riêng. Gói thầu/công trình con
thuộc cùng một dự án **không** tính thêm; công ty con có mã dự án riêng thì tính. Không
true-up giữa kỳ: dự án mở thêm trong năm thì tính từ kỳ gia hạn kế tiếp, không đòi bù.

> **Lưu ý nguồn:** `docs/research/2026-12/05-packaging-vn-market.md` §7 là đề xuất **trước** D2
> (công thức `L × M × K × H` với K theo tổng mức đầu tư, H theo số pháp nhân, trần người dùng
> theo gói) — đã bị §5 này thay thế; chỉ còn bảo trì 18/20/22% và dịch vụ triển khai 30–60%
> là còn khớp. Đọc research như tài liệu nghiên cứu, không đọc như quyết định hiện hành.

**Rủi ro đã biết của D2 = (b), phải chặn bằng hợp đồng chứ không bằng code:**
- Khách có thể gộp nhiều dự án nhỏ vào một mã để trả bậc thấp ⇒ mất doanh thu, và dữ liệu
  danh mục cũng sai. Đối phó: bậc giá đầu đủ cao + điều khoản "khai báo số dự án là nghĩa vụ
  của khách, kiểm tra quyền audit".
- Một nhà thầu chỉ có 1 dự án trả cùng bậc G như chủ đầu tư 3 dự án ⇒ khó bán. Đối phó: gói A giá
  thấp, và bán kèm dịch vụ triển khai (30–60%) để bù.
- **Không được viết bất kỳ logic chặn theo số người dùng trong sản phẩm.** Đếm dự án là việc
  của hợp đồng/giấy phép, không phải của `requireFeature`.

---

## 6. AI: làm gì, không làm gì (dựa trên số đo, không dựa trên marketing)

- **[NC] Độ chính xác thật thấp hơn marketing**: trích điều khoản hợp đồng F1 ~0,64 (CUAD);
  công cụ pháp lý *có* retrieval grounding vẫn hallucinate 17–33%. Thứ cải thiện mạnh nhất
  không phải đổi model mà là **hướng dẫn reviewer có cấu trúc (+10–15 điểm)** và
  **evidence grounding (+~20 điểm)**.
- **[NC] Embedding đa ngữ mặc định yếu với tiếng Việt**: BGE-M3 P@1 0,568 so với fine-tune
  Việt 0,726 (chênh 15,8 điểm). Nếu làm RAG tiếng Việt phải đo bằng bộ câu hỏi của chính mình.
- **[NC] OCR tiếng Việt**: `tesseract -l vie` CER 0,00% trên bản in sạch nhưng **69% trên chữ
  viết tay** ⇒ chữ viết tay chỉ dùng để *tìm*, không bao giờ tự ghi số liệu vào hồ sơ.
- **Thiết kế bắt buộc** cho mọi tính năng AI: trả `citations[]` (file, rev, trang), chạy theo
  RLS của người hỏi, **người duyệt cuối**, log `ai_decisions`, có chế độ **tắt AI hoàn toàn**
  cho đơn vị nhà nước, và một **eval set 100 câu có cả câu không có đáp án** (để đo "biết nói
  không biết").

---

## 7. Quyết định — **ĐÃ CHỐT 2026-12-10** (chủ dự án)

Bảng dưới giữ nguyên các lựa chọn và khuyến nghị cũ để đọc lại lý do; cột cuối là **quyết định
thực tế**, kèm hệ quả khi quyết định khác khuyến nghị.

| Mã | Quyết định | Lựa chọn | Khuyến nghị cũ | **ĐÃ CHỐT** | Hệ quả |
|---|---|---|---|---|---|
| **D1** | Đối tượng khách chính | (a) chủ đầu tư/ban QLDA · (b) nhà thầu · (c) cả hai ngay | (a) | **(c) cả hai** | Nhà thầu thành người dùng hạng nhất ⇒ thêm P0-7; SP-2 chốt 2026-12-10: "cả hai" **không** gồm dự toán/bóc tiên lượng (§3) |
| **D2** | Mô hình giá | (a) `L×M×K×H` theo khối lượng · (b) theo số dự án · (c) theo người dùng | (a) | **(b) theo số dự án**, người dùng không giới hạn | Thay công thức ở §5. Phải định nghĩa "dự án" trong hợp đồng + điều khoản khai báo/audit; **không** viết logic chặn theo số người dùng |
| **D3** | Mẫu biểu pháp lý NĐ 207/210/217-2026 | (a) tự làm 3 mẫu trước, luật sư rà sau · (b) thuê luật sư rà toàn bộ trước · (c) hoãn đến khi có khách trả tiền | (a) | **(b) luật sư rà toàn bộ trước** | P0-1 bị chặn ở cửa "có ý kiến luật sư bằng văn bản" ⇒ phải làm P0-2/P0-7 trước để tầng P0 không đứng chờ; chọn luật sư và gửi bộ nháp **ngay**, không chờ code |
| **D4** | Hai bộ luật song song (`legal_regime`) | (a) có · (b) chỉ luật mới | (a) | **(a) có**, cấp dự án + hợp đồng | Giữ nguyên P0-1/P0-2 như kế hoạch |
| **D5** | EVM trong P0 hay P2 | (a) P0 · (b) P2 | (a) | **(a) làm ngay**, trong P0 | Giữ P0-5. Bắt buộc kèm **khoá kỳ**: không khoá thì số đổi mỗi lần mở và mất uy tín |
| **D6** | AI quý này | (a) một agent hẹp có trích dẫn + eval · (b) hoãn · (c) nhiều agent | (a) | **(a)** | Nâng lên P0-8. Ràng buộc cứng: trích dẫn, người duyệt cuối, log `ai_decisions`, công tắc tắt AI, eval 100 câu có câu không có đáp án |
| **D7** | Cộng tác viên ngoài miễn phí | (a) có hạn + phạm vi · (b) tính phí | (a) | **(a)** | Nâng lên P0-7; tài khoản theo dự án + `expires_at` + không thấy portfolio |
| **D8** | `retention_held` phải đúng bằng `retention_amount` | (a) cho giải phóng một phần · (b) giữ "phải đúng bằng" | (a) | **(b) giữ nguyên** | Giữ kiểm tra `retention_held == retention_amount` trên mỗi payment (đã chặn 422 ở `routes/payment.js`); giải phóng từng mốc ghi vào `retention_released_amount` đúng bằng số của mốc, chặn âm/dư, ghi audit "ai giải phóng, mốc nào" (P1-1) |

**Hai mục phụ (không phải D1–D8) — ĐÃ CHỐT 2026-12-10:**
- **SP-1 = phương án (a)**: importer S&P không tự ghi PAID; dòng có `paid_date` thành lỗi
  đối soát tay (SP-1a), PR giữ `PENDING` để chi qua route thanh toán. Đã sửa ở
  `backend/src/services/ingest/sp_ap.js` + `tests/e2e/step1-05-sp-ap.mjs`.
- **SP-2**: D1 = (c) **không** bao gồm bóc tiên lượng/dự toán.

---

## 8. Rủi ro & cách chặn

| Rủi ro | Vì sao có thật | Cách chặn |
|---|---|---|
| Mẫu biểu lại thay | NĐ 175/2024 chỉ sống 1,5 năm; NĐ 15/2021 sống 3 năm | Mẫu là dữ liệu + version; in kèm "luật đang áp dụng" |
| Làm nhiều mục nửa vời | Đã có tiền lệ trong chính repo (nhiều module mỏng) | P0 chỉ 8 mục (P0-1–P0-8), đóng băng P1 đến khi có khách thật dùng P0 |
| AI đọc hồ sơ sai → mất niềm tin | Hồ sơ scan, tiếng Việt không dấu, bảng biểu | AI chỉ gợi ý + trích dẫn vị trí; người xác nhận; không tự ghi |
| Đối thủ nội copy mẫu nhanh | Mẫu không phải bí mật | Lợi thế thật là engine + dữ liệu tích luỹ (đối chiếu 4 cấp, lịch sử nhà thầu) |
| Tuyên bố vượt bằng chứng | Đã có tiền lệ (banner "đã lưu offline") | Mỗi mục trong tài liệu này phải có bài kiểm đỏ được hoặc số đo, nếu không thì ghi [NC]; chưa quyết thì ghi [SP] kèm mã |

---

## 9. Cách đo thành công (không đo bằng "đã xong task")

- **Dữ liệu vào**: % báo cáo ngày do nhà thầu nhập trực tiếp (không qua Excel) — mục tiêu >70%.
- **Hành vi**: tỷ lệ item có `current_holder` và quá hạn được leo thang tự động.
- **Pháp lý**: số hồ sơ xuất đúng mẫu đang hiệu lực, có version luật trên bản in.
- **Tiền**: chênh lệch giữa thanh toán ghi nhận và sổ phải trả; số ngày thanh toán so với hạn 14 ngày.
- **AI**: tỷ lệ câu trả lời có trích dẫn đúng chunk; tỷ lệ "không có đáp án" được nhận đúng.
- **Chất lượng kỹ thuật**: `npm test` 14 suite + `run-all-e2e --group=everything` không đỏ; migration
  mới phải có rank + `ADOPTION_CANARY`; mọi bảng mới phải `GRANT SELECT` cho `pmo_backup`.

---

## 10. Việc làm ngay trong repo (không đổi hành vi nghiệp vụ)

Chỉ những việc không đổi hành vi nghiệp vụ và không cần nội dung pháp lý:

1. Sửa mọi tài liệu còn viết "on-prem + RLS là lợi thế" (§1.2) — câu này không còn đúng.
2. Thêm mục "luật đang áp dụng" vào `docs/` và ghi rõ ngày hiệu lực 01/7/2026 (đã làm ở
   `docs/research/2026-12/05-packaging-vn-market.md`; cần nhắc lại ở tài liệu người dùng).
3. **Giữ D1–D8 ở tài liệu này**, không trộn vào `docs/DATA_DECISIONS_REQUIRED.md`: 17 mục ở đó
   là quyết định **dữ liệu** đã chốt solo 2026-10-11; D1–D8 là quyết định **sản phẩm/giá**
   và đã chốt 2026-12-10 (§7) — SP-1/SP-2 cũng đã chốt cùng ngày. Trộn vào sẽ làm sai câu
   "không còn mục nào chờ quyết" trong `docs/ACCEPTANCE_STATUS_VI.md`.
4. Không thêm module ngoài P0 đã chốt (P0-1–P0-8) cho đến khi P0 có khách thật dùng.
