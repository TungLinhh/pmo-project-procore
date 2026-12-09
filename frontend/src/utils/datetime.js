// Parse timestamps returned by PostgreSQL in one place. `timestamp without
import { getLang, t } from '../i18n/index.js';
// time zone` values are UTC in this app; date-only values stay calendar dates.
export function parseApiDate(value) {
  if (value instanceof Date) return value;
  if (value == null || value === '') return null;
  const raw = String(value).trim();
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw);
  if (dateOnly) {
    const [, year, month, day] = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const localDate = new Date(Number(year), Number(month) - 1, Number(day));
    return Number.isNaN(localDate.getTime()) ? null : localDate;
  }
  const hasZone = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(raw);
  const normalized = hasZone ? raw : `${raw.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

const activeLocale = () => getLang() === 'vi' ? 'vi-VN' : 'en-GB';

// A few imported reference fields contain Date.toString() output instead of
// an identifier. Keep malformed source values out of business labels.
export function isLegacyDateText(value) {
  return typeof value === 'string' && /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2} \d{4} \d{2}:\d{2}:\d{2} GMT[+-]\d{4} \(Coordinated Universal Time\)$/.test(value);
}

export function formatApiDate(value, locale = activeLocale()) {
  const date = parseApiDate(value);
  if (!date) return t('g.no_data');
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || '').trim())
    ? date.toLocaleDateString(locale)
    : date.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
}

// Calendar date only, no clock time.
//
// Tồn tại vì `report_date` là cột `date` nhưng API trả về chuỗi ISO đầy đủ
// (`2026-09-27T00:00:00.000Z`). In thẳng ra UI thì người công nhân thấy
// "2026-09-27T00:00:00.000Z" — không phải thứ ai đọc được ngoài đời.
//
// Dùng hàm này thay vì `String(x).slice(0, 10)`: cắt chuỗi là cách làm thô, bỏ qua
// múi giờ người xem và bỏ qua ngôn ngữ.
export function formatApiDay(value, locale = activeLocale()) {
  const date = parseApiDate(value);
  return date ? date.toLocaleDateString(locale) : t('g.no_data');
}

export function formatApiTime(value, locale = activeLocale()) {
  const date = parseApiDate(value);
  return date ? date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) : t('g.no_data');
}

export function formatApiNumber(value, options = {}, locale = activeLocale()) {
  if (value == null || value === '' || !Number.isFinite(Number(value))) return t('g.no_data');
  return new Intl.NumberFormat(locale, options).format(Number(value));
}

export function formatApiCurrency(value, currency = 'VND', locale = activeLocale()) {
  if (value == null || value === '' || !Number.isFinite(Number(value))) return t('g.no_data');
  return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 0 }).format(Number(value));
}

export function formatApiDuration(value, unit = 'days', locale = activeLocale()) {
  if (value == null || value === '' || !Number.isFinite(Number(value))) return t('g.no_data');
  const units = { days: t('datetime.days'), weeks: t('datetime.weeks'), hours: t('datetime.hours') };
  return `${formatApiNumber(value, {}, locale)} ${units[unit] || unit}`;
}

// Format a business metric with its localized unit in one place. Unknown
// machine units are omitted from visible labels instead of leaking raw codes.
export function formatApiMetric(metric, locale = activeLocale()) {
  if (!metric || metric.value == null) return t('g.no_data');
  const value = Array.isArray(metric.value)
    ? metric.value.map((part) => formatApiNumber(part, {}, locale)).join(', ')
    : formatApiNumber(metric.value, { maximumFractionDigits: 2 }, locale);
  if (metric.unit === 'VND') return formatApiCurrency(metric.value, 'VND', locale);
  if (metric.unit === '%') return `${value}%`;
  if (metric.unit === 'count') return `${value} ${t(!Array.isArray(metric.value) && Number(metric.value) === 1 ? 'metrics.unit.item_one' : 'metrics.unit.items')}`;
  if (metric.unit === 'calendar-days' || metric.unit === 'days') return formatApiDuration(metric.value, 'days', locale);
  if (metric.unit === 'ratio') return `${value}×`;
  if (metric.unit === 'pp') return `${value} ${t('dashboard.unit.pp')}`;
  const unitKey = `dashboard.unit.${metric.unit}`;
  const translatedUnit = t(unitKey);
  return translatedUnit === unitKey ? value : `${value} ${translatedUnit}`;
}

const EMBEDDED_ENGLISH_DATE = /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:day)?[,]?\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2})(?:,?\s+(\d{4}))?\b/gi;
const ENGLISH_MONTH_NUMBER = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

// Notification text can contain a short date formatted by older producers with
// Date.toDateString(). Keep the stored message intact and localize only that
// recognizable date when it is rendered.
export function formatEmbeddedDates(value, locale = activeLocale()) {
  if (value == null || value === '') return '';
  return String(value).replace(EMBEDDED_ENGLISH_DATE, (_match, monthName, day, year) => {
    const month = ENGLISH_MONTH_NUMBER[monthName.slice(0, 3).toLowerCase()];
    const date = new Date(Number(year || 2000), month, Number(day));
    const options = locale === 'vi-VN'
      ? { day: '2-digit', month: '2-digit', ...(year ? { year: 'numeric' } : {}) }
      : { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) };
    return date.toLocaleDateString(locale, options);
  });
}

const TEXT_ENTITIES = [
  [/&amp;|&#0*38;|&#x0*26;/gi, '&'],
  [/&lt;|&#0*60;|&#x0*3c;/gi, '<'],
  [/&gt;|&#0*62;|&#x0*3e;/gi, '>'],
  [/&quot;|&#0*34;|&#x0*22;/gi, '"'],
  [/&apos;|&#0*39;|&#x0*27;/gi, "'"],
];

// Notification producers predate the current UI and some store HTML entities,
// internal route paths, or English labels in otherwise Vietnamese messages.
// Keep the source record intact; normalize only the text shown to people.
export function formatNotificationText(value, locale = activeLocale()) {
  if (value == null || value === '') return '';
  let text = String(value);
  for (const [pattern, replacement] of TEXT_ENTITIES) text = text.replace(pattern, replacement);
  text = formatEmbeddedDates(text, locale);
  if (locale === 'vi-VN') {
    text = text
      .replace(/\[ESCALATE\]/gi, '[CẦN XỬ LÝ]')
      .replace(/\[CEO\]/gi, '[LÃNH ĐẠO]')
      .replace(/\bsubmittals?\b/gi, 'hồ sơ trình duyệt')
      .replace(/\bPM\b/g, 'quản lý dự án')
      .replace(/\bcritical\b/gi, 'nghiêm trọng')
      .replace(/\bwarning\b/gi, 'cảnh báo');
  }
  return text;
}

// Internal URLs are useful when diagnosing a notification, but are not a
// useful summary for a project team. The complete message remains expandable.
export function notificationPreview(value, locale = activeLocale()) {
  return formatNotificationText(value, locale)
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\/(?:hq|field)(?:\/[^\s]*)?/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function relativeTime(value) {
  const date = parseApiDate(value);
  if (!date) return t('g.no_data');
  const seconds = (Date.now() - date.getTime()) / 1000;
  if (seconds < 60) return t('time.just_now');
  if (seconds < 3600) return `${formatApiNumber(Math.floor(seconds / 60))} ${t('datetime.minutes_ago')}`;
  if (seconds < 86400) return `${formatApiNumber(Math.floor(seconds / 3600))} ${t('datetime.hours_ago')}`;
  if (seconds < 604800) return `${formatApiNumber(Math.floor(seconds / 86400))} ${t('datetime.days_ago')}`;
  return formatApiDay(date);
}

export const relativeTimeVi = relativeTime;

// Calendar date in the viewer's own timezone, as YYYY-MM-DD.
// `new Date().toISOString().slice(0,10)` returns the UTC date, which is
// yesterday for any user east of UTC (Vietnam, UTC+7) between 00:00 and 07:00
// local — so field crews logged into the wrong day's daily report and payments
// were stamped with yesterday's paid_date.
export function todayLocal(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// Calendar day of an API timestamp, in the viewer's timezone, as YYYY-MM-DD.
// `report_date` is a `date` column but JSON carries it as a full ISO timestamp
// (`2026-12-08` at +07 becomes `2026-12-07T17:00:00.000Z`); slicing the string
// yields yesterday and made the field app fail to find today's report.
export function localDay(value) {
  const date = parseApiDate(value);
  return date ? todayLocal(date) : '';
}

// Monday of the week containing `date`, as YYYY-MM-DD (local).
export function mondayLocal(date = new Date()) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const dow = (d.getDay() + 6) % 7; // 0 = Monday
  d.setDate(d.getDate() - dow);
  return todayLocal(d);
}
