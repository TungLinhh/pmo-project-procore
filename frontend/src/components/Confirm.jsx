// Confirm modal - dùng chung cho Approve/Reject/...
// Cách dùng:
//   const confirm = useConfirm();
//   const ok = await confirm({ title: '...', message: '...', confirmText: 'Duyệt' });
//   if (!ok) return;
//   const res = await confirm({ requireReason: true, title: '...', message: '...' });
//   if (res) reason = res.reason;
//   const res = await confirm({ input: { label: '...', defaultValue: '...', validate } });
//   if (res) value = res.value;
import { useState, useRef, useCallback } from 'react';
import Modal from './Modal.jsx';
import { t } from '../i18n/index.js';
import { ConfirmContext } from './confirm-context.js';

export function ConfirmProvider({ children }) {
  // Hàng đợi, không phải một ô: hai lời gọi confirm() liên tiếp (một hành động
  // mở hộp xác nhận trong lúc hộp trước còn mở) từng ghi đè state, làm hộp dưới
  // biến mất và promise của nó không bao giờ resolve. Giờ hộp thứ hai chờ hộp
  // đầu đóng rồi mới hiện.
  const [queue, setQueue] = useState([]);
  const [reason, setReason] = useState('');
  const [inputDraft, setInputDraft] = useState(null);
  const cancelRef = useRef(null);
  const nextId = useRef(1);
  const state = queue[0] || null;
  // Ô nhập gắn theo id của hộp đang mở: hộp kế tiếp trong hàng đợi tự nhận
  // giá trị mặc định riêng mà không cần effect setState sau khi render.
  const input = inputDraft?.id === state?.id
    ? inputDraft
    : { id: state?.id, value: state?.input?.defaultValue ?? '', error: '' };

  const confirm = useCallback((opts) => {
    return new Promise((resolve) => {
      setQueue((q) => [...q, {
        id: nextId.current++,
        requireReason: !!opts.requireReason,
        input: opts.input || null,
        title: opts.title || t('cf.default_title'),
        message: opts.message || t('cf.default_message'),
        confirmText: opts.confirmText || t('cf.default_title'),
        cancelText: opts.cancelText || t('cf.default_cancel'),
        confirmStyle: opts.confirmStyle || 'primary',  // primary | danger
        resolve,
      }]);
    });
  }, []);

  function close(result) {
    state?.resolve?.(result);
    setQueue((q) => q.slice(1));
    // Hộp kế tiếp (nếu có) mở với ô lý do trống; ô nhập tự lấy mặc định của nó.
    setReason('');
    setInputDraft(null);
  }

  function accept() {
    if (!state) return;
    if (state.input) {
      const raw = String(input.value ?? '');
      const value = raw.trim();
      if (state.input.required !== false && !value) {
        setInputDraft({ id: state.id, value: raw, error: state.input.requiredMessage || t('cf.input_required') });
        return;
      }
      const err = state.input.validate ? state.input.validate(value) : null;
      if (err) { setInputDraft({ id: state.id, value: raw, error: err }); return; }
      close({ value });
      return;
    }
    if (state.requireReason) {
      if (!reason.trim()) return;
      close({ reason: reason.trim() });
      return;
    }
    close(true);
  }

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {state && (
        // Focus khởi đầu rơi vào Hủy: một lần Enter phản xạ không bao giờ chạy
        // hành động không hoàn tác được. Modal lo phần còn lại (Escape, trap
        // Tab, trả focus về nút đã mở). Hộp nhập có ô điền liền trước nút nên
        // focus vào ô là đúng ý người dùng.
        <Modal
          onClose={() => close(false)}
          maxWidth={420}
          labelledBy="confirm-title"
          describedBy="confirm-message"
          initialFocusRef={state.input ? undefined : cancelRef}
        >
          <h3 id="confirm-title" style={{ marginTop: 0 }}>{state.title}</h3>
          <p id="confirm-message" style={{ color: 'var(--c-text-2)', marginBottom: 16, fontSize: 13 }}>{state.message}</p>
          {state.requireReason && <label>{t('approval.reason')}<textarea data-testid="approval-reason" value={reason} maxLength={2000} onChange={e => setReason(e.target.value)} required /></label>}
          {state.input && (
            <label style={{ display: 'block', marginBottom: 16 }}>
              <span style={{ display: 'block', marginBottom: 4, color: 'var(--c-text-2)', fontSize: 13 }}>{state.input.label}</span>
              <input
                className="input"
                data-testid="confirm-input"
                type={state.input.type || 'text'}
                inputMode={state.input.inputMode}
                placeholder={state.input.placeholder}
                value={input.value}
                aria-invalid={input.error ? 'true' : undefined}
                aria-describedby={input.error ? 'confirm-input-error' : undefined}
                onChange={e => setInputDraft({ id: state.id, value: e.target.value, error: '' })}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); accept(); } }}
                style={{ width: '100%' }}
              />
              {input.error && <span id="confirm-input-error" role="alert" style={{ display: 'block', marginTop: 4, color: 'var(--c-critical)', fontSize: 12 }}>{input.error}</span>}
            </label>
          )}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button ref={cancelRef} className="btn btn-secondary" onClick={() => close(false)}>
              {state.cancelText}
            </button>
            <button
              data-testid="confirm-accept"
              className="btn"
              style={state.confirmStyle === 'danger' ? { background: 'var(--c-critical)', color: 'var(--c-text-inverse)' } : {}}
              disabled={state.requireReason && !reason.trim()}
              onClick={accept}
            >
              {state.confirmText}
            </button>
          </div>
        </Modal>
      )}
    </ConfirmContext.Provider>
  );
}
