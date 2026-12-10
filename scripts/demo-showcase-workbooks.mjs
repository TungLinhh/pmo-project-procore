#!/usr/bin/env node
// Sinh workbook mẫu DEMO-01 cho buổi trình diễn ingest bằng file thật.
//
// Mỗi file bám đúng hàm locate* của ingestor thật trong backend:
//   1) 'Tien do DEMO-01.xlsx'      — construction_schedule (locateScheduleHeader):
//      dòng tiêu đề, header STT/Hạng mục lệch cột như fixture ingest-boundary,
//      ngày ghi chuỗi dd/mm/yyyy (lib/excel toDate hiểu định dạng này; chuỗi
//      ISO YYYY-MM-DD sẽ ra null).
//   2) 'Shopdrawing DEMO-01.xlsx'  — shop_drawing (locateShopHeader): sheet tên
//      bắt đầu bằng SHOP, cột Mã hiệu/Tên bản vẽ, khối Lần 1 + BQL phản hồi.
//   3) 'Vat tu DEMO-01.xlsx'       — material_supply (locateMaterialHeader):
//      Reference/Mô tả + khối giao hàng sau mốc "Thời gian giao".
//   4) 'Nhan luc DEMO-01.xlsx'     — manpower_master_plan qua generic_tabular:
//      header STT ở cột đầu, mỗi dòng một STT số.
//
// Dùng: node scripts/demo-showcase-workbooks.mjs [thư-mục-xuất]
// Mặc định ghi vào ./demo-workbooks/ ở gốc repo. Không có bước zip (không có
// thư viện zip được đảm bảo) — thư mục file xlsx đủ cho nạp từng file; muốn
// nạp theo lô thì zip tay thư mục này.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { needSync } from '../backend/src/lib/optional-dep.js';
import { businessToday, addDaysStr } from '../backend/src/lib/dates.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT_DIR = process.argv[2] || join(ROOT, 'demo-workbooks');
const xlsx = needSync('xlsx');

const today = businessToday();
const dOff = (off) => addDaysStr(today, off);
// YYYY-MM-DD → dd/mm/yyyy bằng cắt chuỗi thuần (không Date ⇒ không lệch múi giờ).
const vn = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const vd = (off) => vn(dOff(off));

mkdirSync(OUT_DIR, { recursive: true });

const written = [];
function writeBook(fileName, sheetName, aoa) {
  const ws = xlsx.utils.aoa_to_sheet(aoa);
  ws['!cols'] = aoa[0].map((_, i) => ({ wch: i === 1 ? 36 : 16 }));
  const wb = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(wb, ws, sheetName);
  const path = join(OUT_DIR, fileName);
  const buf = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });
  writeFileSync(path, buf);
  written.push(path);
  return path;
}

// 1) Tiến độ — locateScheduleHeader: nameCol khớp /hang muc/, STT ở phía trái
//    tên ≤2 cột, % hoàn thành + ngày bắt đầu/kết thúc cùng hàng header.
//    Cột bắt đầu/kết thúc có cột TT ngay bên phải (twin = thực tế).
writeBook('Tien do DEMO-01.xlsx', 'TĐ KHU A', [
  ['TIEN DO DEMO-01 — mau ingest (sinh boi scripts/demo-showcase-workbooks.mjs)'],
  [null, null, null, 'STT', null, 'Hạng mục', 'Ngày bắt đầu', 'TT', '% hoàn thành', 'Tình trạng', 'Ngày kết thúc', 'TT'],
  [null, null, null, '1', null, 'Đào đất móng khu A', vd(-40), null, 0.6, 'Đang thi công', vd(-27), null],
  [null, null, null, '2', null, 'Bê tông lót khu A', vd(-26), null, 0.5, 'Đang thi công', vd(-19), null],
  [null, null, null, '3', null, 'Cốt thép đài khu B', vd(-18), null, 0.3, 'Đang thi công', vd(-12), null],
  [null, null, null, '4', null, 'Đổ bê tông đài khu B', vd(-11), null, 0.2, 'Đang thi công', vd(-6), null],
  [null, null, null, '5', null, 'Lắp ống cấp nước khu C', vd(-20), null, 0.1, 'Đang thi công', vd(5), null],
  [null, null, null, '6', null, 'Sơn hoàn thiện khu C', vd(-35), vd(-30), 1, 'Hoàn thành', vd(-22), vd(-23)],
]);

// 2) Shop drawing — locateShopHeader: cần cột tên /ten ban ve/ và cột mã khớp
//    /^ma hieu|drawing code|...$/ sau norm; khối Lần 1 chứa BQL phản hồi + ngày;
//    ngày dự kiến/thực tế trình là cột tier-1 bên trái mốc Lần (biến thể MCR).
writeBook('Shopdrawing DEMO-01.xlsx', 'SHOP KHU A', [
  ['SHOPDRAWING DEMO-01 — mau ingest'],
  ['STT', 'Mã hiệu', 'Tên bản vẽ', 'Ngày dự kiến trình', 'Ngày thực tế trình', 'Lần 1', 'BQL phản hồi', 'Ngày phản hồi', 'Ngày phê duyệt', 'Ghi chú'],
  [1, 'DEMO-SHD-001', 'Bản vẽ kết cấu đài móng khu A', vd(-14), vd(-10), null, 'Chờ duyệt', null, null, 'Đang ở TVGS'],
  [2, 'DEMO-SHD-002', 'Bản vẽ thép đài móng khu B', vd(-13), vd(-10), null, 'Chờ duyệt', null, null, 'Đang ở TVGS'],
  [3, 'DEMO-SHD-003', 'Bản vẽ mặt bằng khu C', vd(-20), vd(-16), null, 'Đã duyệt', vd(-6), vd(-4), ''],
  [4, 'DEMO-SHD-004', 'Bản vẽ đường ống khu C', vd(-9), vd(-7), null, 'Yêu cầu sửa', vd(-3), null, 'Chờ bản sửa'],
  [5, 'DEMO-SHD-005', 'Bản vẽ điện chiếu sáng khu D', vd(-5), null, null, null, null, null, 'Chưa trình'],
]);

// 3) Vật tư — locateMaterialHeader: Reference (có chữ số) + Description bắt
//    buộc; các cột ngày giao phải nằm sau mốc "Thời gian giao" (deliveryAnchor).
writeBook('Vat tu DEMO-01.xlsx', 'VẬT TƯ DEMO-01', [
  ['VAT TU DEMO-01 — mau ingest'],
  ['Mã hiệu', 'Tên vật tư', 'Số HĐ', 'Nhà cung cấp', 'Nhãn hiệu', 'Yêu cầu số', 'Lần giao', 'Thời gian giao', 'Ngày yêu cầu', 'Ngày ký hợp đồng', 'Ngày dự kiến về', 'Ngày thực tế giao', 'Nghiem thu', 'Status', 'Ghi chú'],
  ['VT-DEMO-01', 'Thép cây D16', 'DEMO01-HD-01', 'Công ty Vật tư Demo', 'Hòa Phát', 'YCVT-01', 1, null, vd(-16), vd(-15), vd(-5), vd(-9), 'PASS', 'Đang vận chuyển', 'Đợt 1: đã nhận một phần'],
  ['VT-DEMO-02', 'Ống cấp nước DN110', 'DEMO01-HD-01', 'Công ty Vật tư Demo', 'Tiền Phong', 'YCVT-02', 1, null, vd(-12), vd(-11), vd(3), null, '', 'PO Issued', 'Chờ giao'],
  ['VT-DEMO-03', 'Đèn chiếu sáng LED', 'DEMO01-HD-01', 'Công ty Vật tư Demo', 'Rạng Đông', 'YCVT-03', 1, null, vd(-8), vd(-7), vd(6), null, '', 'Requested', ''],
  ['VT-DEMO-04', 'Sơn hoàn thiện nội thất', 'DEMO01-HD-01', 'Công ty Vật tư Demo', 'Jotun', 'YCVT-04', 1, null, vd(-20), vd(-19), vd(-24), vd(-25), 'PASS', 'Đã giao', ''],
  ['VT-DEMO-05', 'Cây cảnh quan', 'DEMO01-HD-01', 'Công ty Vật tư Demo', '', 'YCVT-05', 1, null, vd(-3), vd(-2), vd(10), null, '', 'Requested', ''],
]);

// 4) Nhân lực — manpower_master_plan đi qua generic_tabular: dòng dữ liệu đầu
//    là dòng đầu tiên có STT số ở cột 0 kèm tên ở cột 1 (findDataStart).
writeBook('Nhan luc DEMO-01.xlsx', 'NHÂN LỰC DEMO-01', [
  ['KE HOACH NHAN LUC DEMO-01 — mau ingest'],
  ['STT', 'Hạng mục', 'Khu vực', 'Thợ (người)', 'Phụ (người)', 'Chỉ huy', 'Tuần bắt đầu', 'Ghi chú'],
  [1, 'Đào đất móng', 'Khu A', 12, 3, 'Tổ trưởng A', vd(-7), 'CA1'],
  [2, 'Cốt thép đài', 'Khu B', 10, 2, 'Tổ trưởng B', vd(-7), 'CA1'],
  [3, 'Đổ bê tông đài', 'Khu B', 14, 4, 'Tổ trưởng B', vd(0), 'Tăng ca khi có vật tư'],
  [4, 'Lắp ống cấp nước', 'Khu C', 8, 2, 'Tổ trưởng C', vd(0), ''],
  [5, 'Sơn hoàn thiện', 'Khu C', 6, 2, 'Tổ trưởng C', vd(7), ''],
  [6, 'Cảnh quan', 'Khu D', 5, 3, 'Tổ trưởng D', vd(14), ''],
]);

for (const p of written) console.log(p);
console.log(`Đã sinh ${written.length} workbook DEMO-01 vào ${OUT_DIR} (ngày nghiệp vụ ${today}).`);
console.log('Nạp từng file qua wizard upload của dự án DEMO-01; muốn nạp theo lô thì zip tay thư mục trên.');
