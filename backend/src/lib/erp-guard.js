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
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname.endsWith('.localhost');
}

function isPrivateHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (isLoopbackHost(h) || h === '0.0.0.0' || h.endsWith('.local') || h === 'metadata.google.internal') return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || a === 127 || a === 0
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 169 && b === 254);
}

export function assertPublicOutboundUrl(raw, label = 'url') {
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
  return url;
}
