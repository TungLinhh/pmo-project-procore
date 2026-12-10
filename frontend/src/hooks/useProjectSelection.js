import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getUser } from '../api/index.js';

const storageKey = () => `pmo_project_${getUser()?.id || 'guest'}`;
const subscribe = callback => {
  window.addEventListener('storage', callback);
  window.addEventListener('pmo:project', callback);
  return () => { window.removeEventListener('storage', callback); window.removeEventListener('pmo:project', callback); };
};
const snapshot = () => localStorage.getItem(storageKey()) || '';
export function useProjectSelection() {
  const [params, setParams] = useSearchParams();
  const saved = useSyncExternalStore(subscribe, snapshot);
  const raw = params.get('project') ?? saved;
  const value = raw === 'all' || !raw || !Number.isSafeInteger(Number(raw)) || Number(raw) <= 0 ? null : Number(raw);
  useEffect(() => {
    if (params.has('project') && (raw === 'all' || value !== null) && saved !== raw) {
      localStorage.setItem(storageKey(), raw);
      window.dispatchEvent(new Event('pmo:project'));
    }
  }, [params, raw, saved, value]);
  // Giá trị mới nhất đã biết, cập nhật NGAY trong setValue: hai lời gọi trong
  // cùng một tick (vd. effect đặt mặc định chạy sau khi người dùng vừa chọn dự
  // án) không được đọc lại `value` cũ của closure — bản cũ đè lựa chọn mới.
  const latest = useRef(value);
  useEffect(() => { latest.current = value; }, [value]);
  const setValue = useCallback(next => {
    const selected = typeof next === 'function' ? next(latest.current) : next;
    latest.current = selected;
    const rawValue = selected == null ? 'all' : String(selected);
    localStorage.setItem(storageKey(), rawValue);
    window.dispatchEvent(new Event('pmo:project'));
    setParams(previous => {
      const updated = new URLSearchParams(previous);
      updated.set('project', rawValue);
      return updated;
    }, { replace: true });
  }, [setParams]);
  return [value, setValue];
}
