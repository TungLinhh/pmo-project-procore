// Smart tooltip & cursor-tracking popover.
// Backwards-compatible with the legacy CursorTooltip API:
//   <CursorTooltip anchor={event} visible={true}>content</CursorTooltip>
// Also supports declarative hover/focus/click progressive disclosure:
//   <CursorTooltip content="Detailed explanation"><button>...</button></CursorTooltip>
import { useState, useRef, useEffect, useCallback, useId } from 'react';

function clampToViewport(x, y, width, height, pad = 8) {
  const vw = typeof window === 'undefined' ? 1440 : window.innerWidth;
  const vh = typeof window === 'undefined' ? 900 : window.innerHeight;
  return {
    x: Math.max(pad, Math.min(x, vw - width - pad)),
    y: Math.max(pad, Math.min(y, vh - height - pad)),
  };
}

function positionNearRect(rect, tipWidth, tipHeight, gap = 8) {
  const vw = typeof window === 'undefined' ? 1440 : window.innerWidth;
  const vh = typeof window === 'undefined' ? 900 : window.innerHeight;
  const spaceBelow = vh - rect.bottom;
  const placeAbove = spaceBelow < tipHeight + gap && rect.top > tipHeight + gap;
  const rawY = placeAbove ? rect.top - tipHeight - gap : rect.bottom + gap;
  const centeredX = rect.left + rect.width / 2 - tipWidth / 2;
  const clamped = clampToViewport(centeredX, rawY, tipWidth, tipHeight, 8);
  if (clamped.x < 8) clamped.x = 8;
  if (clamped.x + tipWidth > vw - 8) clamped.x = Math.max(8, vw - tipWidth - 8);
  return clamped;
}

export default function CursorTooltip({
  anchor,
  visible = true,
  children,
  content,
  offset = { x: 12, y: 12 },
  interactive = false,
  className = '',
}) {
  const tipId = useId();
  const isDeclarative = content !== undefined;
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ x: 8, y: 8 });
  const tipRef = useRef(null);
  const triggerRef = useRef(null);

  const updateCursorPos = useCallback((e) => {
    if (!e || typeof e.clientX !== 'number') return;
    const w = tipRef.current?.offsetWidth || 220;
    const h = tipRef.current?.offsetHeight || 80;
    const vw = typeof window === 'undefined' ? 1440 : window.innerWidth;
    const vh = typeof window === 'undefined' ? 900 : window.innerHeight;
    const ox = offset?.x ?? 12;
    const oy = offset?.y ?? 12;
    const x = e.clientX + ox + w > vw - 8 ? e.clientX - w - ox : e.clientX + ox;
    const y = e.clientY + oy + h > vh - 8 ? e.clientY - h - oy : e.clientY + oy;
    setPos(clampToViewport(x, y, w, h, 8));
  }, [offset?.x, offset?.y]);

  // Legacy anchor mode
  useEffect(() => {
    if (isDeclarative || !anchor) return undefined;
    updateCursorPos(anchor);
    const el = anchor.currentTarget || anchor.target;
    if (el && el.addEventListener) {
      el.addEventListener('mousemove', updateCursorPos);
      return () => el.removeEventListener('mousemove', updateCursorPos);
    }
    return undefined;
  }, [isDeclarative, anchor, updateCursorPos]);

  const placeFromTrigger = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const w = tipRef.current?.offsetWidth || 240;
    const h = tipRef.current?.offsetHeight || 64;
    setPos(positionNearRect(rect, w, h));
  }, []);

  useEffect(() => {
    if (!isDeclarative || !open) return undefined;
    const raf = requestAnimationFrame(placeFromTrigger);
    const onScrollOrResize = () => placeFromTrigger();
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('keydown', onKey);
    };
  }, [isDeclarative, open, placeFromTrigger]);

  if (!isDeclarative) {
    if (!visible) return null;
    return (
      <div
        ref={tipRef}
        className={`cursor-tooltip${className ? ` ${className}` : ''}`}
        role="tooltip"
        style={{
          position: 'fixed',
          top: pos.y,
          left: pos.x,
          zIndex: 'var(--z-popover, 200)',
          pointerEvents: interactive ? 'auto' : 'none',
        }}
      >
        {children}
      </div>
    );
  }

  return (
    <span
      ref={triggerRef}
      className="smart-tooltip-anchor"
      onMouseEnter={() => { setOpen(true); requestAnimationFrame(placeFromTrigger); }}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => { setOpen(true); requestAnimationFrame(placeFromTrigger); }}
      onBlur={() => setOpen(false)}
      aria-describedby={open && content ? tipId : undefined}
    >
      {children}
      {open && content && (
        <div
          id={tipId}
          ref={tipRef}
          role="tooltip"
          className={`cursor-tooltip${className ? ` ${className}` : ''}`}
          style={{
            position: 'fixed',
            top: pos.y,
            left: pos.x,
            zIndex: 'var(--z-popover, 200)',
            pointerEvents: interactive ? 'auto' : 'none',
          }}
        >
          {content}
        </div>
      )}
    </span>
  );
}
