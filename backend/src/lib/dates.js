// Date-only helpers shared by backend modules. The frontend has its own
// equivalents (frontend/src/utils/datetime.js `todayLocal`/`mondayLocal`)
// because it cannot import backend code without pulling `pg` into the bundle.
//
// A business date is a CALENDAR DAY, not an instant. `toISOString()` reads the
// UTC fields of an instant, so in a positive-offset zone (Vietnam, +07) a Date
// at local midnight 2026-12-07 serializes as `2026-12-06T17:00:00.000Z` and
// slicing it returns the PREVIOUS day. Every display/key/fingerprint that means
// "the day the user meant" must read LOCAL components instead.
//
// Keep `toISOString()` where the value really is an instant: audit timestamps,
// `expires_at`, cache keys over instants, or filenames that must be unique in
// UTC. This module is for date-only columns (`date`, `DATE`), not timestamps.

const pad2 = (n) => String(n).padStart(2, '0');

// Múi giờ nghiệp vụ của sản phẩm. Ngày nghiệp vụ là ngày lịch ở đây, KHÔNG phải
// ngày của máy chủ (Postgres thường chạy UTC) và cũng không phải ngày theo TZ
// của tiến trình Node (có thể là UTC khi deploy).
export const BUSINESS_TIMEZONE = 'Asia/Ho_Chi_Minh';

// "Hôm nay" của nghiệp vụ, bất biến với TZ của tiến trình.
export function businessToday(value = new Date()) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: BUSINESS_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d);
}

// Cùng ngày đó viết bằng SQL, bất biến với timezone của session Postgres:
// CURRENT_DATE đọc theo TZ session nên trên máy chủ UTC nó là "hôm qua" lúc
// 00:00–07:00 giờ VN. Dùng cho mọi truy vấn nghiệp vụ so với "hôm nay".
export const BUSINESS_TODAY_SQL = `timezone('${BUSINESS_TIMEZONE}', now())::date`;

// A calendar day is valid only if Date.UTC round-trips it: 2026-02-30 would
// silently become 2026-03-02 otherwise, and the row would be counted `ok`.
function validYmd(y, mo, d) {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

// YYYY-MM-DD from LOCAL components. `value` may be a Date, a timestamp
// string/number, or an already-date-only string (returned unchanged: parsing
// `2026-12-07` as UTC midnight would shift it in negative-offset zones).
export function localDateStr(value = new Date()) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) return value.trim();
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

// Date-only normalizer for mixed DB/JSON values: a Date keeps its calendar day
// (local components), a string keeps its first 10 characters as before.
export function dateOnly(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date) return localDateStr(value);
  return String(value).slice(0, 10);
}

// Ghi một ngày nghiệp vụ (date-only) vào cột timestamptz: chọn 00:00 UTC để cả
// múi giờ VN (+07) lẫn UTC đều đọc ra đúng ngày đó.
export function dateOnlyToInstant(value) {
  const day = dateOnly(value);
  return day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? `${day}T00:00:00.000Z` : null;
}

// Strict YYYY-MM-DD parser. Returns { y, mo, d } only for a real calendar day,
// so `2026-02-30` and `2026-13-01` are refused instead of rolled over.
export function parseDateOnly(value) {
  if (typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return validYmd(y, mo, d) ? { y, mo, d } : null;
}

// Pure calendar arithmetic on a date-only string. Done in UTC because UTC has
// no DST; the result is a calendar day, never a local instant.
export function addDaysStr(value, days) {
  const parsed = parseDateOnly(typeof value === 'string' ? value.slice(0, 10) : '');
  const n = Number(days);
  if (!parsed || !Number.isFinite(n)) return null;
  const d = new Date(Date.UTC(parsed.y, parsed.mo - 1, parsed.d) + Math.round(n) * 86400000);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

// Accepts a Date, ISO `YYYY-MM-DD` (optionally with a time suffix) and
// `dd/mm/yyyy` (or `dd-mm-yyyy`). Anything else is null.
//
// Why the Date branch reads UTC sometimes and local other times: xlsx serial
// dates land on 00:00 UTC, while dates the app builds with `new Date(y, m, d)`
// land on local midnight. `toISOString()` turned local midnight in +07 into the
// PREVIOUS day (measured: 15/01 → 14/01). Reading each representation in the
// calendar it was written in keeps the day the author meant.
export function toDate(v) {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    const utcMidnight = v.getUTCHours() === 0 && v.getUTCMinutes() === 0
      && v.getUTCSeconds() === 0 && v.getUTCMilliseconds() === 0;
    const [y, mo, d] = utcMidnight
      ? [v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate()]
      : [v.getFullYear(), v.getMonth() + 1, v.getDate()];
    return `${y}-${pad2(mo)}-${pad2(d)}`;
  }
  // Ô ngày dạng số serial Excel (file thư viện sinh không gắn kiểu Date):
  // 20000..80000 tương ứng khoảng 1954..2119 từ mốc 1899-12-30. Ngoài khoảng
  // là số thường, không đoán.
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || v < 20000 || v > 80000) return null;
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000);
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  }
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s) return null;
  let y, mo, d;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/);
  if (m) {
    [, y, mo, d] = m;
  } else {
    // dd/mm/yyyy or dd-mm-yyyy. A two-digit year is refused, not guessed.
    m = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
    if (!m) return null;
    [, d, mo, y] = m;
  }
  [y, mo, d] = [Number(y), Number(mo), Number(d)];
  if (!validYmd(y, mo, d)) return null;
  return `${y}-${pad2(mo)}-${pad2(d)}`;
}

// Separator-aware number parser. Both `1.234,5` (vi) and `1,234.5` (en) mean
// 1234.5; the OLD code replaced the first comma and returned 1.234, silently
// wrong for money and quantities. Spaces are thousands separators here.
//
// Ambiguous input is REFUSED (null) instead of guessed: `1.234` is either
// 1234 (vi thousands) or 1.234 (en decimal), and no locale is known at this
// layer. `1,5` and `1234.5` stay unambiguous.
export function toFloat(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.replace(/\u00a0/g, ' ').trim().replace(/\s+/g, '');
  if (!s) return null;
  // Scientific notation has no thousands separator to confuse.
  if (/^[+-]?\d+(?:\.\d+)?[eE][+-]?\d+$/.test(s)) {
    const exp = Number(s);
    return Number.isFinite(exp) ? exp : null;
  }
  if (!/^[+-]?[\d.,]+$/.test(s)) return null;
  const sign = s.startsWith('-') ? -1 : 1;
  const body = s.replace(/^[+-]/, '');
  const lastDot = body.lastIndexOf('.');
  const lastComma = body.lastIndexOf(',');
  let normalized;
  if (lastDot >= 0 && lastComma >= 0) {
    // Both present: the LAST one is the decimal separator, the other groups
    // thousands. Grouping must be well-formed or we refuse.
    const decSep = lastDot > lastComma ? '.' : ',';
    const thouSep = decSep === '.' ? ',' : '.';
    const parts = body.split(decSep);
    if (parts.length !== 2) return null;
    const [intPart, fracPart] = parts;
    if (!/^\d+$/.test(fracPart)) return null;
    const groups = intPart.split(thouSep);
    if (!groups.every((g) => /^\d+$/.test(g))) return null;
    if (groups.length > 1 && (groups[0].length < 1 || groups[0].length > 3 || !groups.slice(1).every((g) => g.length === 3))) return null;
    normalized = `${groups.join('')}.${fracPart}`;
  } else if (lastDot >= 0 || lastComma >= 0) {
    const sep = lastDot >= 0 ? '.' : ',';
    const parts = body.split(sep);
    if (parts.length === 2) {
      let [a, b] = parts;
      // `.5` / `5.` are unambiguous decimals, not grouping.
      const leading = a === '';
      if (leading) a = '0';
      if (a === '' && b === '') return null;
      if (!/^\d+$/.test(a) || (b !== '' && !/^\d+$/.test(b))) return null;
      // 1.234 / 1,234: a thousands group and a decimal look identical.
      if (!leading && b.length === 3 && a.length <= 3) return null;
      normalized = b === '' ? a : `${a}.${b}`;
    } else {
      // Several separators of one kind: they can only be thousands groups.
      if (!parts.every((p) => /^\d+$/.test(p))) return null;
      if (parts[0].length < 1 || parts[0].length > 3 || !parts.slice(1).every((p) => p.length === 3)) return null;
      normalized = parts.join('');
    }
  } else {
    normalized = body;
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? sign * n : null;
}
