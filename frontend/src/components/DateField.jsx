// Ô nhập ngày hiển thị dd/mm/yyyy.
//
// `<input type="date">` vẽ placeholder theo **locale của trình duyệt**, không
// theo ngôn ngữ ứng dụng (`lang` cũng không đổi được) — trên máy en-US người
// dùng Việt thấy mm/dd/yyyy. Ở đây dùng ô chữ với đúng định dạng của app và chỉ
// phát ra ISO (yyyy-mm-dd) khi chuỗi đã là một ngày hợp lệ.
import { useState } from 'react';
import { t } from '../i18n/index.js';

const isoToDisplay = (iso) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '';
};

function displayToIso(text) {
  const raw = String(text || '').trim();
  // Nhận cả ISO dán vào (yyyy-mm-dd) để không âm thầm mất giá trị khi paste.
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  const match = parts
    ? [raw, parts[3], parts[2], parts[1]]
    : /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export default function DateField({ value, onChange, testId, ...rest }) {
  // `draft` chỉ giữ chuỗi đang gõ dở; khi chuỗi hợp lệ (hoặc rời ô) thì bỏ nó và
  // hiển thị lại từ `value` do cha kiểm soát.
  const [draft, setDraft] = useState(null);
  const text = draft ?? isoToDisplay(value);

  return (
    <input
      {...rest}
      className="input"
      type="text"
      inputMode="numeric"
      autoComplete="off"
      placeholder={t('g.date_ph')}
      data-testid={testId}
      value={text}
      onChange={(event) => {
        const next = event.target.value;
        const iso = displayToIso(next);
        if (iso) {
          setDraft(null);
          onChange(iso);
        } else if (!next.trim()) {
          setDraft(null);
          onChange('');
        } else {
          setDraft(next);
        }
      }}
      onBlur={() => setDraft(null)}
    />
  );
}
