import { useAsyncResource } from '../hooks/useAsyncResource.js';
import { useEffect, useRef, useState, useMemo, useId } from 'react';
import { projects as api } from '../api/index.js';
import { t, useLang } from '../i18n/index.js';

export default function ProjectPicker({ value, onChange, placeholder, allowAll = false }) {
  useLang();
  const resource = useAsyncResource('project-picker', async signal => {
    const list = await api.list({ signal });
    return [...list].sort((a, b) => (a.code || '').localeCompare(b.code || ''));
  }, []);
  const projects = resource.data;
  const loading = resource.loading;
  const error = resource.error?.message || '';
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);

  const ref = useRef(null);
  const listId = useId();
  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    return projects.filter(p => !q || [p.code, p.name_vi, p.name_en].some(s => String(s || '').toLowerCase().includes(q)));
  }, [search, projects]);
  const options = allowAll ? [{ id: null, code: '', name_vi: t('pp.lbl_all') }, ...filtered] : filtered;
  // `value` rỗng ('' hoặc null/undefined) là "tất cả dự án" khi allowAll bật;
  // quy về một giá trị chuẩn để so sánh, tránh Number('') === 0 làm sai lựa chọn.
  const valueId = value == null || value === '' ? null : Number(value);
  const selected = valueId == null ? null : projects.find(p => p.id === valueId);
  const isChosen = p => (p.id == null ? valueId == null : p.id === valueId);
  const inputValue = open ? search
    : selected ? `${selected.code} — ${selected.name_vi || selected.name_en || ''}`
      : allowAll && valueId == null ? t('pp.lbl_all') : '';
  useEffect(() => {
    const outside = e => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, []);
  const choose = id => { onChange(id); setOpen(false); setSearch(''); setHighlight(0); };
  const activeIndex = Math.min(highlight, Math.max(0, options.length - 1));
  const onKeyDown = e => {
    if (!open && ['Enter', 'ArrowDown'].includes(e.key)) { setOpen(true); e.preventDefault(); return; }
    if (!open) return;
    if (e.key === 'ArrowDown') { setHighlight(Math.min(activeIndex + 1, options.length - 1)); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { setHighlight(Math.max(activeIndex - 1, 0)); e.preventDefault(); }
    else if (e.key === 'Enter') { if (options[activeIndex]) choose(options[activeIndex].id); e.preventDefault(); }
    else if (e.key === 'Escape') { setOpen(false); e.preventDefault(); }
  };
  return <div className="project-picker" ref={ref}>
    <input type="text" className="project-picker-input" role="combobox" aria-label={placeholder || t('pp.pick_project_ph')}
      aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
      aria-activedescendant={open && options.length ? `${listId}-${activeIndex}` : undefined}
      value={inputValue}
      placeholder={loading ? t('pp.busy_loading') : placeholder || t('pp.pick_project_ph')}
      onChange={e => { setSearch(e.target.value); setOpen(true); setHighlight(0); }}
      onFocus={() => { setOpen(true); setSearch(''); }} onKeyDown={onKeyDown}
      onBlur={e => { if (!e.currentTarget.parentElement.contains(e.relatedTarget)) setOpen(false); }} disabled={loading} />
    {error && <div className="picker-error" role="alert">{t('opsui.load_failed')} <button type="button" className="btn-text" onClick={resource.reload}>{t('opsui.retry')}</button></div>}
    {open && <div className="project-picker-dropdown">
      <div id={listId} role="listbox" aria-label={t('g.project')}>
        {!error && !options.length && <div className="project-picker-empty">{t('pp.empty')}</div>}
        {options.map((p, index) => <div key={p.id ?? 'all'} id={`${listId}-${index}`} role="option"
          aria-selected={isChosen(p)}
          className={`project-picker-item${isChosen(p) ? ' active' : ''}${activeIndex === index ? ' highlight' : ''}`}
          onMouseDown={e => { e.preventDefault(); choose(p.id); }} onMouseEnter={() => setHighlight(index)}>
          {p.code && <span className="pp-code">{p.code}</span>}
          <span className="pp-name">{p.name_vi || p.name_en || p.code}</span>
        </div>)}
      </div>
      <div className="project-picker-footer">{t('opsui.project_count', { count: filtered.length, total: projects.length })}</div>
    </div>}
  </div>;
}
