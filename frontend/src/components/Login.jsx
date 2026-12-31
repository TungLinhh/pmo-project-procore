// UI-001: Login (HQ + Field). Không hiển thị tài khoản mẫu; đăng nhập bằng tài khoản do admin tạo.
// Task 10: song ngu VI/EN + nut SSO (IdP ngoai) + nhan sso_pending tu /sso/callback.
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { auth, sso, request, setToken, setRefreshToken, setUser } from '../api/index.js';
import { t, useLang, setLang, getLang } from '../i18n/index.js';
import { ICON } from '../icons.jsx';
import '../styles/login.css';

// Ô mật khẩu có nút mở/ẩn. Đổi `type` giữa password/text làm trình duyệt dựng lại
// phần hiển thị của input, nên phải tự chốt giá trị và vị trí con trỏ rồi trả lại
// sau khi đổi — nếu không người dùng đang gõ dở sẽ nhảy về cuối chuỗi.
function PasswordField({ label, value, onChange, autoComplete, testId }) {
  const [visible, setVisible] = useState(false);
  const inputId = useId();
  const inputRef = useRef(null);
  const selection = useRef(null);
  // `selection.current` giữ vùng chọn đọc được TRƯỚC khi cú click trên nút làm
  // input mất vùng chọn (mousedown đã thu hẹp về 0 dù focus được giữ).
  const captureSelection = () => {
    if (selection.current) return;
    const input = inputRef.current;
    if (input && typeof input.selectionStart === 'number') {
      selection.current = [input.selectionStart, input.selectionEnd];
    }
  };
  const toggle = () => {
    captureSelection();
    setVisible((v) => !v);
  };
  useLayoutEffect(() => {
    if (!selection.current) return undefined;
    const [start, end] = selection.current;
    selection.current = null;
    // Đặt lại sau khi trình duyệt xử lý xong cú click: trong chính lượt dispatch,
    // setSelectionRange đọc lại thì đúng nhưng bị reset về 0 ngay sau đó.
    const id = setTimeout(() => {
      const input = inputRef.current;
      if (!input) return;
      try { input.setSelectionRange(start, end); } catch { /* type không hỗ trợ selection */ }
    }, 0);
    return () => clearTimeout(id);
  }, [visible]);
  const action = visible ? t('login.hide_password') : t('login.show_password');
  return (
    <div className="login-field">
      <label htmlFor={inputId}>{label}</label>
      <div className="login-password">
        <input id={inputId} ref={inputRef} type={visible ? 'text' : 'password'} value={value} onChange={onChange}
          required autoComplete={autoComplete} />
        <button type="button" className="login-password-toggle" data-testid={testId}
          aria-pressed={visible} aria-label={action} title={action}
          onMouseDown={(e) => { e.preventDefault(); captureSelection(); }} onClick={toggle}>
          <ICON.eye size={14} />
        </button>
      </div>
    </div>
  );
}

// Không có tài khoản mẫu, không prefill. Người dùng nhập tài khoản do quản trị
// viên cấp sau khi cài đặt (`npm run setup` in ra email admin bootstrap).
export default function Login() {
  const nav = useNavigate();
  const loc = useLocation();
  const formId = useId();
  useLang();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [tenant, setTenant] = useState('');
  const [tenantChoices, setTenantChoices] = useState([]);
  // Forced rotation (Wave 2 A2): login answers 403 + token; collect the new
  // password on this screen instead of entering the app locked-out.
  const [forceChange, setForceChange] = useState(() => loc.state?.force_change || null); // { token, refresh_token, user, needs_old_password? }
  const [newPw1, setNewPw1] = useState('');
  const [newPw2, setNewPw2] = useState('');
  // SRS MFA: login answers 401 + mfa_required; collect the 6-digit code here.
  // Sau SSO tu /sso/callback: { email, sso_pending } (khong can password).
  const [mfaStep, setMfaStep] = useState(() => loc.state?.sso_pending
    ? { email: loc.state?.email || '', sso_pending: loc.state.sso_pending }
    : null);
  const [mfaCode, setMfaCode] = useState('');
  const isField = loc.pathname.startsWith('/field');

  function enterApp(user) {
    setUser(user);
    if (user?.locale === 'en' || user?.locale === 'vi') setLang(user.locale);
    // Site → /field, các role khác → /hq (DB seeds lowercase, constants uppercase)
    const isSiteRole = String(user.role || '').toLowerCase() === 'site';
    nav(isField || isSiteRole ? '/field' : '/hq', { replace: true });
  }

  async function submit(e) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const r = await auth.login(email, password, tenant);
      if (!r || !r.token) throw new Error(t('login.failed'));
      setToken(r.token);
      if (r.refresh_token) setRefreshToken(r.refresh_token);
      enterApp(r.user);
    } catch (e) {
      if (e.status === 403 && e.response?.must_change_password && e.response?.token) {
        setToken(e.response.token);
        if (e.response.refresh_token) setRefreshToken(e.response.refresh_token);
        setForceChange(e.response);
        setError(null);
      } else if (e.status === 401 && e.response?.mfa_required) {
        setMfaStep({ email, tenant });
        setMfaCode('');
        setError(null);
      } else if (e.status === 409 && e.response?.error === 'TENANT_REQUIRED') {
        const choices = Array.isArray(e.response.tenants) ? e.response.tenants : [];
        setTenantChoices(choices);
        setTenant('');
        setError(t('lg.multi_tenant'));
      } else {
        setError(e.message || t('login.failed'));
      }
    } finally {
      setBusy(false);
    }
  }

  // SSO: lay auth_url theo email roi chuyen browser sang IdP ngoai.
  async function submitSso() {
    setError(null);
    // The error box was showing the FIELD LABEL ("Email / Username") instead
    // of a reason. A validation message has to say what to do.
    if (!email || !/^\S+@\S+\.\S+$/.test(email.trim())) { setError(t('login.email_invalid')); return; }
    setBusy(true);
    try {
      const r = await sso.start(email.trim().toLowerCase(), tenant);
      if (!r?.auth_url) throw new Error(t('login.failed'));
      window.location.href = r.auth_url;
    } catch (e) {
      if (e.status === 409 && e.response?.error === 'TENANT_REQUIRED') {
        setTenantChoices(Array.isArray(e.response.tenants) ? e.response.tenants : []);
        setTenant('');
        setError(t('lg.multi_tenant_sso'));
      } else {
        setError(e.message || t('login.sso_unavailable'));
      }
    } finally {
      setBusy(false);
    }
  }

  async function submitMfa(e) {
    e.preventDefault();
    setError(null);
    if (!/^\d{6}$/.test(mfaCode.trim())) { setError(t('login.mfa_bad')); return; }
    setBusy(true);
    try {
      const r = mfaStep?.sso_pending
        ? await sso.mfaVerify(mfaStep.sso_pending, mfaCode.trim())
        : await auth.mfaVerify(mfaStep.email, password, mfaCode.trim(), mfaStep.tenant);
      if (!r || !r.token) throw new Error(t('login.mfa_failed'));
      setToken(r.token);
      if (r.refresh_token) setRefreshToken(r.refresh_token);
      enterApp(r.user);
    } catch (err) {
      if (err.status === 403 && err.response?.must_change_password && err.response?.token) {
        setToken(err.response.token);
        if (err.response.refresh_token) setRefreshToken(err.response.refresh_token);
        setForceChange(err.response);
        setMfaStep(null);
        setError(null);
      } else {
        setError(err.message || t('login.mfa_failed'));
      }
    } finally {
      setBusy(false);
    }
  }

  async function submitChange(e) {
    e.preventDefault();
    setError(null);
    if (newPw1 !== newPw2) { setError(t('login.pass_mismatch')); return; }
    if (newPw1.length < 10) { setError(t('login.pass_short')); return; }
    setBusy(true);
    try {
      const r = await request('/me/password', {
        method: 'POST', authToken: forceChange.token,
        body: { old_password: password, new_password: newPw1 },
      });
      // The server bumps token_version and revokes every refresh token as part
      // of the change, then hands back a FRESH pair. Not storing them left the
      // old (now dead) access token in place, so the very next API call 401'd
      // and tryRefresh() had nothing valid to use — the user was dumped into a
      // blank shell with no way back to /login.
      if (r.token) setToken(r.token);
      if (r.refresh_token) setRefreshToken(r.refresh_token);
      const changedUser = r.user || forceChange.user;
      setUser(changedUser);
      setForceChange(null);
      const isSiteRole = String(changedUser.role || '').toLowerCase() === 'site';
      nav(isField || isSiteRole ? '/field' : '/hq', { replace: true });
    } catch (err) {
      setError(err.message || t('login.change_failed'));
    } finally {
      setBusy(false);
    }
  }

  // Huỷ đổi mật khẩu bắt buộc = bỏ phiên vừa mở. Chỉ xoá state React thì token
  // (và refresh token) vẫn nằm trong localStorage, nên tab sau vẫn vào được app
  // bằng một phiên nửa vời. Phải thu hồi phía server rồi mới xoá token.
  async function cancelForceChange() {
    setBusy(true);
    try {
      await auth.logout();
    } finally {
      setForceChange(null);
      setError(null);
      setPassword('');
      setNewPw1('');
      setNewPw2('');
      setBusy(false);
      nav('/login', { replace: true });
    }
  }

  return (
    <div className="login-page">
      <div className="login-side">
        <div>
          <div className="brand-mark">O-NEXUS</div>
          <div className="brand-sub">{isField ? t('login.brand_field') : t('login.brand_hq')}</div>
        </div>
        <div>
          <div className="headline">{t('login.headline')}</div>
          <div className="caption">{t('login.caption')}</div>
        </div>
        <div className="legal">© 2026 O-Nexus · PMO MVP</div>
      </div>
      <div className="login-form">
        <div style={{ alignSelf: 'flex-end', marginBottom: 8 }}>
          <button type="button" className="demo-chip" onClick={() => setLang(getLang() === 'vi' ? 'en' : 'vi')} title="VI/EN">
            {getLang() === 'vi' ? 'EN' : 'VI'}
          </button>
        </div>
        {mfaStep ? (
          <form className="login-card" onSubmit={submitMfa}>
            <h2>{t('login.mfa_title')}</h2>
            <div className="sub">{t('login.mfa_account')} {mfaStep.email} {t('login.mfa_sub')}</div>
            <div className="login-field">
              <label htmlFor={`${formId}-mfa-code`}>{t('login.mfa_code')}</label>
              <input id={`${formId}-mfa-code`} inputMode="numeric" pattern="[0-9]*" maxLength={6} value={mfaCode} onChange={e => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))} required autoComplete="one-time-code" />
            </div>
            <button className="login-submit" type="submit" disabled={busy}>
              {busy ? t('login.busy') : t('login.mfa_confirm')}
            </button>
            <div className="login-forgot">
              <button type="button" className="btn-text" onClick={() => { setMfaStep(null); setError(null); }}>{t('login.mfa_back')}</button>
            </div>
            {error && <div className="login-error" role="alert">{error}</div>}
          </form>
        ) : forceChange ? (
          <form className="login-card" onSubmit={submitChange}>
            <h2>{t('login.change_title')}</h2>
            <div className="sub">{t('login.mfa_account')} {forceChange.user?.email} {t('login.change_sub')}</div>
            {forceChange.needs_old_password && (
              <PasswordField label={t('login.current_pass')} value={password}
                onChange={e => setPassword(e.target.value)} autoComplete="current-password"
                testId="password-visibility-toggle-current" />
            )}
            <PasswordField label={t('login.new_pass')} value={newPw1}
              onChange={e => setNewPw1(e.target.value)} autoComplete="new-password"
              testId="password-visibility-toggle-new" />
            <PasswordField label={t('login.new_pass2')} value={newPw2}
              onChange={e => setNewPw2(e.target.value)} autoComplete="new-password"
              testId="password-visibility-toggle-confirm" />
            <button className="login-submit" type="submit" disabled={busy}>
              {busy ? t('login.busy') : t('login.change_submit')}
            </button>
            {/* Without this the form is a dead end: the temporary password is
                still valid, so going back to sign-in and trying again works. */}
            <div className="login-alt">
              <button type="button" className="btn-text" data-testid="cancel-forced-change" onClick={cancelForceChange}>{t('login.mfa_back')}</button>
            </div>
            {error && <div className="login-error" role="alert">{error}</div>}
          </form>
        ) : (
        <form className="login-card" onSubmit={submit}>
          <h2>{t('login.title')}</h2>
          <div className="sub">{t('login.subtitle')}</div>
          <div className="login-field">
            <label htmlFor={`${formId}-email`}>{t('login.email')}</label>
            <input id={`${formId}-email`} type="email" value={email} onChange={(e) => { setEmail(e.target.value); setTenant(''); setTenantChoices([]); setError(null); }} required autoComplete="username" />
          </div>
          {tenantChoices.length > 0 && (
            <div className="login-field">
              <label htmlFor={`${formId}-tenant`}>{t('lg.lbl_tenant')}</label>
              <select id={`${formId}-tenant`} value={tenant} onChange={(e) => setTenant(e.target.value)} required>
                <option value="">{t('lg.pick_tenant')}</option>
                {tenantChoices.map((t) => <option key={t.id} value={t.code || t.id}>{t.name || t.code} ({t.code || `#${t.id}`})</option>)}
              </select>
            </div>
          )}
          <PasswordField label={t('login.password')} value={password}
            onChange={e => setPassword(e.target.value)} autoComplete="current-password"
            testId="password-visibility-toggle" />
          <button className="login-submit" type="submit" disabled={busy}>
            {busy ? t('login.busy') : t('login.submit')}
          </button>
          <button type="button" className="login-submit" onClick={submitSso} disabled={busy}
            title={t('login.sso_hint')}
            style={{ marginTop: 8, background: 'transparent', color: 'var(--c-text)', border: '1px solid var(--c-border)' }}>
            {t('login.sso')}
          </button>
          {error && <div className="login-error" role="alert">{error}</div>}
          <div className="login-forgot">
            {/* There is no self-service reset endpoint (only
                POST /api/admin/users/:id/reset-password), so this used to be a
                link that did nothing. Say who can actually reset it. */}
            {t('login.forgot')}
          </div>
        </form>
        )}
      </div>
    </div>
  );
}
