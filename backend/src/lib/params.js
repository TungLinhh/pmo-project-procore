// Parse tham số HTTP ở biên: một chỗ duy nhất quyết định "chuỗi nào là số".
//
// Vì sao cần: `Number(req.params.id)` trả `NaN` cho `'abc'`, rồi `NaN` đi thẳng
// vào câu SQL; Postgres báo `invalid input syntax for type integer` và route rơi
// vào `catch` chung ⇒ **500** cho một URL gõ sai. Người dùng thấy "lỗi máy chủ"
// và log đầy lỗi DB không phải lỗi hệ thống. Ở đây sai là 400 ngay, trước DB.
//
// Không nhận `'1.5'`, `'1e3'`, `''`, `'NaN'`, `'Infinity'`, chuỗi có NUL, hay số
// vượt int4 (Postgres cũng trả `out of range for type integer` → 500).

const INT4_MAX = 2147483647;

function invalidParam(name, value, reason) {
  return Object.assign(new Error(`Tham số ${name} không hợp lệ: ${reason}`), {
    status: 400,
    code: 'INVALID_PARAM',
    param: name,
    value: String(value),
  });
}

// Một số nguyên trong [min, max]. Mặc định là id dương kiểu int4.
export function intParam(value, { name = 'id', min = 1, max = INT4_MAX } = {}) {
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw invalidParam(name, value, 'thiếu giá trị');
  }
  const raw = String(value);
  if (!/^-?\d+$/.test(raw)) throw invalidParam(name, value, 'phải là số nguyên');
  const n = Number(raw);
  if (!Number.isSafeInteger(n)) throw invalidParam(name, value, 'số quá lớn');
  if (n < min || n > max) throw invalidParam(name, value, `phải trong khoảng ${min}..${max}`);
  return n;
}

// Query số: vắng mặt hoặc chuỗi rỗng = không truyền (route giữ mặc định);
// có giá trị thì phải là số nguyên hợp lệ. Truyền thêm { min: 0 } cho offset…
export function intQuery(value, opts = {}) {
  if (value === undefined || value === '') return undefined;
  return intParam(value, { name: 'query', ...opts });
}

// Ngày ở biên: chỉ nhận `YYYY-MM-DD` có thật trên lịch. `new Date('2026-02-31')`
// tự nhảy sang tháng 3 nên phải so lại từng thành phần, không tin constructor.
export function dateParam(value, { name = 'date' } = {}) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw invalidParam(name, value, 'phải là ngày YYYY-MM-DD');
  }
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw invalidParam(name, value, 'ngày không tồn tại');
  }
  return value;
}

export function dateQuery(value, opts = {}) {
  if (value === undefined || value === '') return undefined;
  return dateParam(value, { name: 'query', ...opts });
}
