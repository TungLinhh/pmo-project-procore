// NotFound — đường dẫn không tồn tại.
//
// Vì sao có file này: tuyến `*` cũ điều hướng mọi URL lạ về `/login`. Người đã
// đăng nhập mở bookmark cũ (`/hq/control`) hoặc gõ sai một chữ sẽ thấy lại màn
// đăng nhập, tưởng mình bị đăng xuất, và đăng nhập lần nữa — tạo phiên mới mà
// không có thông báo nào về việc đường dẫn sai. Trang 404 nói đúng chuyện đang
// xảy ra và chỉ đường về, không đụng tới phiên.
import { Link } from 'react-router-dom';
import { t } from '../i18n/index.js';

export default function NotFound({ home = '/hq', homeLabel }) {
  const path = typeof window !== 'undefined' ? window.location.pathname : '';
  return (
    <div className="page" data-testid="not-found">
      <div className="card" style={{ maxWidth: 560, margin: '48px auto', padding: 24 }}>
        <h1 style={{ marginTop: 0 }}>{t('app.not_found_title')}</h1>
        <p className="muted" style={{ marginBottom: 8 }}>{t('app.not_found_hint')}</p>
        {path && (
          <p style={{ marginTop: 0 }}>
            <code data-testid="not-found-path">{path}</code>
          </p>
        )}
        <Link to={home} className="btn primary" data-testid="not-found-home">
          {homeLabel || t('app.not_found_home')}
        </Link>
      </div>
    </div>
  );
}
