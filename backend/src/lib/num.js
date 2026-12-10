// So sánh số lượng đọc từ NUMERIC.
//
// Cột khối lượng là NUMERIC(18,4) (xem drizzle/9999bn), nhưng driver `pg` trả về
// JS number (backend/src/db/index.js: setTypeParser(1700, parseFloat)) nên so
// sánh thô bằng float sai: 0.1 + 0.2 > 0.3 và 0.3 - 0.1 < 0.2 đều đúng.
// Quy về micro (×1e6) rồi so số nguyên; 1e6 thừa độ chính xác cho 4 chữ số
// thập phân của NUMERIC(18,4).
export const toMicros = (value) => Math.round(Number(value) * 1e6);

// Ngược của toMicros cho giá trị trả về/ghi xuống cột NUMERIC.
export const fromMicros = (micros) => Number(micros) / 1e6;

// NUMERIC(18,4) chỉ giữ 4 chữ số thập phân; Postgres tự làm tròn khi ghi. Làm
// tròn ở đây trước khi kiểm `> 0`/trần để giá trị đem so chính là giá trị sẽ lưu
// (0.00004 → 0.0000 rơi CHECK, phải bị từ chối 4xx thay vì 500).
export const quantize4 = (value) => Math.round(Number(value) * 1e4) / 1e4;
