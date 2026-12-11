import { lookup } from 'node:dns/promises';

// Chốt chặn ERP outbound (audit B2): profile chỉ được tham chiếu biến môi
// trường dành riêng cho ERP và chỉ gọi tới URL công khai https. Chặn hai
// đường lạm dụng: (1) secret_env trỏ vào secret hệ thống (OPENROUTER_API_KEY,
// JWT_SECRET...) rồi gửi ra base_url tùy ý; (2) SSRF qua base_url/webhook
// tới IP nội bộ/metadata. Loopback chỉ mở ở test (NODE_ENV=test hoặc
// ERP_ALLOW_LOOPBACK=1) để stub trong bài e2e còn chạy được.

export const ERP_SECRET_ENV_RE = /^(ERP|FAST|SFTP|WEBHOOK)_[A-Z0-9_]+$/;

export function assertErpSecretEnv(name) {
  const allowlist = String(process.env.ERP_SECRET_ALLOWLIST || '')
    .split(',').map((s) => s.trim()).filter(Boolean);
  if (!ERP_SECRET_ENV_RE.test(String(name || '')) && !allowlist.includes(String(name || ''))) {
    throw Object.assign(
      new Error(`secret_env '${name}' không được phép: chỉ biến dành riêng ERP (ERP_*/FAST_*/SFTP_*/WEBHOOK_*) hoặc tên trong ERP_SECRET_ALLOWLIST`),
      { status: 422 },
    );
  }
}

function isLoopbackHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.localhost');
}

function ipv4MappedPrivate(hostname) {
  // ::ffff:7f00:0001 / ::ffff:127.0.0.1 — dạng hostname URL trả cho IPv4-mapped.
  const m = /^::ffff:(.+)$/.exec(hostname);
  if (!m) return false;
  const tail = m[1];
  if (/^\d+\.\d+\.\d+\.\d+$/.test(tail)) return isPrivateHost(tail);
  const hex = tail.split(':');
  if (hex.length === 2) {
    const hi = parseInt(hex[0], 16), lo = parseInt(hex[1], 16);
    return isPrivateHost(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  return false;
}

function isPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (isLoopbackHost(h) || h === '0.0.0.0' || h.endsWith('.local') || h === 'metadata.google.internal') return true;
  if (h.includes(':')) {
    // IPv6 literal (hostname đã bỏ ngoặc []): loopback/unspecified, ULA
    // fc00::/7, link-local fe80::/10, IPv4-mapped.
    if (h === '::1' || h === '::') return true;
    if (ipv4MappedPrivate(h)) return true;
    const first = parseInt(h.split(':')[0] || '0', 16);
    return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
  }
  // Hostname một nhãn (không có dấu chấm) ngoài localhost là host nội bộ.
  if (!h.includes('.')) return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || a === 127 || a === 0
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 169 && b === 254);
}

export async function assertPublicOutboundUrl(raw, label = 'url') {
  let url;
  try { url = new URL(String(raw || '')); } catch {
    throw Object.assign(new Error(`${label} không phải URL hợp lệ`), { status: 422 });
  }
  const loopbackAllowed = process.env.ERP_ALLOW_LOOPBACK === '1' || process.env.NODE_ENV === 'test';
  if (url.protocol !== 'https:' && !(loopbackAllowed && isLoopbackHost(url.hostname))) {
    throw Object.assign(new Error(`${label} phải là https (http chỉ cho loopback khi test)`), { status: 422 });
  }
  if (isPrivateHost(url.hostname) && !loopbackAllowed && process.env.ERP_ALLOW_PRIVATE_HOSTS !== '1') {
    throw Object.assign(new Error(`${label} trỏ tới host nội bộ — bị chặn (SSRF guard)`), { status: 422 });
  }
  if (isPrivateHost(url.hostname) && isLoopbackHost(url.hostname) && !loopbackAllowed) {
    throw Object.assign(new Error(`${label} trỏ tới loopback — bị chặn ngoài môi trường test`), { status: 422 });
  }
  // Hostname phân giải sang IP nội bộ (DNS rebinding/đặt tên công khai trỏ
  // vào trong): kiểm mọi địa chỉ trả về, fail-closed khi không phân giải được.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const isIpLiteral = host.includes(':') || /^\d+\.\d+\.\d+\.\d+$/.test(host);
  if (!isIpLiteral && !loopbackAllowed && process.env.ERP_ALLOW_PRIVATE_HOSTS !== '1') {
    let addresses;
    try {
      addresses = await lookup(host, { all: true, verbatim: true });
    } catch {
      throw Object.assign(new Error(`${label} không phân giải được host — bị chặn (SSRF guard)`), { status: 422 });
    }
    if (!addresses.length || addresses.some((a) => isPrivateHost(a.address))) {
      throw Object.assign(new Error(`${label} phân giải tới host nội bộ — bị chặn (SSRF guard)`), { status: 422 });
    }
  }
  return url;
}
