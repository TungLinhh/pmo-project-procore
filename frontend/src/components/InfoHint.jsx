import { useEffect, useId, useRef, useState } from 'react';
import { ICON } from '../icons.jsx';
import { t, useLang } from '../i18n/index.js';

/**
 * Compact progressive-disclosure info trigger (`i` icon).
 * Opens on hover, keyboard focus, or tap/click on mobile; closes on Escape or outside click.
 */
export default function InfoHint({ content, label, className = '', tone = 'neutral' }) {
  useLang();
  const tipId = useId();
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const btnRef = useRef(null);
  const popRef = useRef(null);

  const visible = open || pinned;
  const ariaLabel = label || t('ui.more_info');

  useEffect(() => {
    if (!visible) return undefined;
    const place = () => {
      const btn = btnRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const w = popRef.current?.offsetWidth || 260;
      const h = popRef.current?.offsetHeight || 80;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const placeAbove = vh - rect.bottom < h + 12 && rect.top > h + 12;
      const top = Math.max(8, Math.min(placeAbove ? rect.top - h - 8 : rect.bottom + 8, vh - h - 8));
      const left = Math.max(8, Math.min(rect.left + rect.width / 2 - w / 2, vw - w - 8));
      setPos({ top, left });
    };
    const raf = requestAnimationFrame(place);
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setPinned(false);
      }
    };
    const onOutside = (e) => {
      if (btnRef.current?.contains(e.target) || popRef.current?.contains(e.target)) return;
      setPinned(false);
      setOpen(false);
    };
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onOutside);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onOutside);
    };
  }, [visible]);

  if (!content) return null;

  return (
    <span className={`info-hint-wrap${className ? ` ${className}` : ''}`}>
      <button
        ref={btnRef}
        type="button"
        className={`info-hint-btn tone-${tone}`}
        aria-label={ariaLabel}
        aria-expanded={visible}
        aria-controls={visible ? tipId : undefined}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={(e) => {
          e.stopPropagation();
          setPinned((prev) => !prev);
        }}
      >
        <ICON.info size={13} aria-hidden="true" />
      </button>
      {visible && (
        <div
          id={tipId}
          ref={popRef}
          role="tooltip"
          className="cursor-tooltip info-hint-popover"
          style={{ position: 'fixed', top: pos.top, left: pos.left, zIndex: 'var(--z-popover, 200)' }}
          onClick={(e) => e.stopPropagation()}
        >
          {content}
        </div>
      )}
    </span>
  );
}
