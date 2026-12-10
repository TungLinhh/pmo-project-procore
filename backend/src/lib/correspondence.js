// Sổ văn bản (P0-6) — thuần: hằng số vòng đời + định dạng mã số.
// Seq cấp trong transaction có advisory lock ở route (routes/correspondence.js).

export const CORRESPONDENCE_KINDS = ['LETTER', 'NOTICE', 'REPLY', 'TRANSMITTAL', 'OTHER'];
export const CORRESPONDENCE_METHODS = ['EMAIL', 'HAND', 'POST', 'PLATFORM', 'OTHER'];

export function correspondenceCode(seq) {
  return `CV-${String(Number(seq)).padStart(4, '0')}`;
}

const esc = (v) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/**
 * Bản in thư (print-HTML như project-report: trình duyệt tự lưu PDF).
 * Kèm dấu thời gian xuất và hash từng file đính kèm — bằng chứng tại thời
 * điểm in, không phải file PDF ký số byte-level.
 */
export function buildCorrespondencePrintHtml({ letter, files = [], exportedAt, legalLine } = {}) {
  const row = (k, v) => (v ? `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>` : '');
  const fileRows = files.map((f) => `<li>${esc(f.original_filename || f.storage_key || f.upload_id || '')} — sha256: ${esc(f.file_hash || '—')}</li>`).join('');
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${esc(letter?.code || 'Văn bản')}</title>
<style>body{font-family:system-ui,sans-serif;margin:40px;color:#111}table{border-collapse:collapse}th,td{border:1px solid #999;padding:6px 10px;text-align:left;vertical-align:top}th{background:#eee;width:180px}pre{white-space:pre-wrap}</style></head>
<body>
<h1>${esc(letter?.subject || '')}</h1>
<table>
${row('Số văn bản', letter?.code)}
${row('Loại / chiều', `${letter?.kind || ''} / ${letter?.direction || ''}`)}
${row('Đối tác', [letter?.counterparty_org, letter?.counterparty_name, letter?.counterparty_email].filter(Boolean).join(' — '))}
${row('Phương thức gửi', letter?.method)}
${row('Ngày gửi', letter?.sent_at)}
${row('Ngày giao nhận', letter?.delivered_at)}
${row('Xác nhận đã nhận', letter?.acknowledged_at)}
${row('Số chứng từ giao nhận', letter?.proof_no)}
${row('Trả lời văn bản', letter?.parent_code)}
${row('Luật áp dụng', legalLine)}
</table>
<pre>${esc(letter?.body || '')}</pre>
${files.length ? `<h2>File đính kèm</h2><ul>${fileRows}</ul>` : ''}
<p><small>Xuất lúc ${esc(exportedAt || '')} — bản in từ sổ văn bản, hash file là snapshot tại thời điểm gắn.</small></p>
</body></html>`;
}
