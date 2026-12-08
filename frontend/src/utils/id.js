// Idempotency keys and client ids.
//
// `crypto.randomUUID` chỉ tồn tại trong secure context (HTTPS hoặc localhost).
// Trên HTTP LAN — cách đội hiện trường mở app thường gặp nhất — nó là
// `undefined`, và thao tác chính (tạo hold, decision set, đề xuất AI, preview
// mapping) chết ngay ở dòng tạo key. Fallback giữ cùng hợp đồng: chuỗi duy nhất
// mỗi lần gọi, ưu tiên nguồn ngẫu nhiên mạnh nhất còn dùng được.
function uuidFromBytes(bytes) {
  // RFC 4122 version 4 để chuỗi fallback vẫn là UUID hợp lệ khi ai đó parse.
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function newId(cryptoImpl = globalThis.crypto) {
  if (typeof cryptoImpl?.randomUUID === 'function') return cryptoImpl.randomUUID();
  if (typeof cryptoImpl?.getRandomValues === 'function') {
    return uuidFromBytes(cryptoImpl.getRandomValues(new Uint8Array(16)));
  }
  // Last resort (no WebCrypto at all): unique enough for an idempotency key.
  return `tmp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
