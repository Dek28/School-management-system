import { useEffect, useId, useRef, useState } from 'react';

/**
 * Button that opens a floating panel. Closes on outside click, Escape (focus returns to the
 * trigger) and after a menu item is chosen. `trigger` receives the toggle props to spread.
 */
export function Dropdown({ trigger, children, align = 'end', width = 'w-56', label }) {
  const [open, setOpen] = useState(false);
  const root = useRef(null);
  const button = useRef(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (!root.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const close = () => setOpen(false);
  return (
    <div ref={root} className="relative">
      {trigger({
        ref: button,
        'aria-expanded': open,
        'aria-controls': panelId,
        'aria-haspopup': 'true',
        onClick: () => setOpen((v) => !v),
      })}
      {open && (
        <div
          id={panelId}
          role="region"
          aria-label={label}
          className={`absolute top-full z-40 mt-1 ${width} ${align === 'end' ? 'end-0' : 'start-0'} rounded-lg border border-line bg-card py-1 text-ink shadow-lg`}
        >
          {typeof children === 'function' ? children(close) : children}
        </div>
      )}
    </div>
  );
}

/** A row inside a Dropdown. Renders a button, or wraps a link passed as `as`. */
export function MenuItem({ icon: Icon, children, onClick, danger, as: As = 'button', ...props }) {
  return (
    <As
      {...(As === 'button' ? { type: 'button' } : {})}
      onClick={onClick}
      className={`flex w-full items-center gap-2 px-3 py-2 text-start text-sm hover:bg-surface focus-visible:bg-surface focus-visible:outline-none ${danger ? 'text-danger' : 'text-ink'}`}
      {...props}
    >
      {Icon && <Icon className="size-4 text-muted" aria-hidden="true" />}
      {children}
    </As>
  );
}
