// Confirm modal - dùng chung cho Approve/Reject/...
// Cách dùng:
//   const confirm = useConfirm();
//   const ok = await confirm({ title: '...', message: '...', confirmText: 'Duyệt' });
//   if (!ok) return;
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
  const cancelRef = useRef(null);
  const state = queue[0] || null;

  const confirm = useCallback((opts) => {
    return new Promise((resolve) => {
      setQueue((q) => [...q, {
        requireReason: !!opts.requireReason,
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
    // Hộp kế tiếp trong hàng đợi mở với ô lý do trống, không mang lý do của
    // hộp vừa đóng sang.
    setReason('');
  }

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {state && (
        // Focus khởi đầu rơi vào Hủy: một lần Enter phản xạ không bao giờ chạy
        // hành động không hoàn tác được. Modal lo phần còn lại (Escape, trap
        // Tab, trả focus về nút đã mở).
        <Modal
          onClose={() => close(false)}
          maxWidth={420}
          labelledBy="confirm-title"
          describedBy="confirm-message"
          initialFocusRef={cancelRef}
        >
          <h3 id="confirm-title" style={{ marginTop: 0 }}>{state.title}</h3>
          <p id="confirm-message" style={{ color: 'var(--c-text-2)', marginBottom: 16, fontSize: 13 }}>{state.message}</p>
          {state.requireReason && <label>{t('approval.reason')}<textarea data-testid="approval-reason" value={reason} maxLength={2000} onChange={e => setReason(e.target.value)} required /></label>}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button ref={cancelRef} className="btn btn-secondary" onClick={() => close(false)}>
              {state.cancelText}
            </button>
            <button
              data-testid="confirm-accept"
              className="btn"
              style={state.confirmStyle === 'danger' ? { background: 'var(--c-critical)', color: 'var(--c-text-inverse)' } : {}}
              disabled={state.requireReason && !reason.trim()}
              onClick={() => close(state.requireReason ? { reason: reason.trim() } : true)}
            >
              {state.confirmText}
            </button>
          </div>
        </Modal>
      )}
    </ConfirmContext.Provider>
  );
}
