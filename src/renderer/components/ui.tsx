// JESTA component primitives. Composed from design tokens; no third-party component library.

import { forwardRef, memo, useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode, type InputHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';
import { useApp } from '../stores/app';
import './ui.css';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: 'sm' | 'md' | 'lg';
  icon?: string;
  iconRight?: string;
  loading?: boolean;
  tip?: string;
  tipPlacement?: 'top' | 'bottom';
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon, iconRight, loading, children, className = '', tip, tipPlacement, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      className={`btn btn-${variant} btn-${size} ${children ? '' : 'btn-icon-only'} ${className}`}
      data-tip={tip}
      data-tip-placement={tipPlacement}
      {...rest}
      disabled={rest.disabled || loading}
    >
      {loading ? <Spinner size={14} /> : icon ? <Icon name={icon} size={size === 'sm' ? 14 : 16} /> : null}
      {children && <span className="btn-label">{children}</span>}
      {iconRight && <Icon name={iconRight} size={14} className="btn-icon-right" />}
    </button>
  );
});

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: string;
  label: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  active?: boolean;
  tipPlacement?: 'top' | 'bottom' | 'right';
  shortcut?: string;
  iconSize?: number;
}

export const IconButton = memo(
  forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton({ icon, label, size = 'md', active, tipPlacement, shortcut, iconSize, className = '', ...rest }, ref) {
    const px = iconSize ?? (size === 'xs' ? 13 : size === 'sm' ? 15 : size === 'lg' ? 18 : 16);
    return (
      <button
        ref={ref}
        aria-label={label}
        data-tip={shortcut ? `${label}\u2003${shortcut}` : label}
        data-tip-placement={tipPlacement}
        className={`icon-btn icon-btn-${size} ${active ? 'is-active' : ''} ${className}`}
        {...rest}
      >
        <Icon name={icon} size={px} />
      </button>
    );
  }),
);

export function Kbd({ keys }: { keys: string }) {
  const parts = keys.split('+').filter(Boolean);
  return (
    <span className="kbd-group">
      {parts.map((k, i) => (
        <kbd key={i} className="kbd">
          {k === 'Left' ? '←' : k === 'Right' ? '→' : k === 'Up' ? '↑' : k === 'Down' ? '↓' : k}
        </kbd>
      ))}
    </span>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return <span className="spinner" style={{ width: size, height: size }} role="progressbar" aria-label="Loading" />;
}

export function Skeleton({ w, h, r }: { w?: number | string; h?: number | string; r?: number }) {
  return <span className="skeleton" style={{ width: w ?? '100%', height: h ?? 12, borderRadius: r ?? 4 }} />;
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    <button role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={`switch ${checked ? 'is-on' : ''}`} onClick={() => onChange(!checked)}>
      <span className="switch-thumb" />
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange, size = 'md' }: { value: T; options: { value: T; label?: string; icon?: string; tip?: string }[]; onChange: (v: T) => void; size?: 'sm' | 'md' }) {
  return (
    <div className={`segmented segmented-${size}`} role="radiogroup">
      {options.map((o) => (
        <button key={o.value} role="radio" aria-checked={value === o.value} aria-label={o.label ?? o.tip} data-tip={o.tip} className={`segment ${value === o.value ? 'is-selected' : ''}`} onClick={() => onChange(o.value)}>
          {o.icon && <Icon name={o.icon} size={14} />}
          {o.label && <span>{o.label}</span>}
        </button>
      ))}
    </div>
  );
}

export function Select<T extends string>({ value, options, onChange, width }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; width?: number }) {
  return (
    <span className="select" style={{ width }}>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <Icon name="chevron-down" size={14} className="select-chevron" />
    </span>
  );
}

export const TextField = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { icon?: string; trailing?: ReactNode; fieldSize?: 'sm' | 'md' | 'lg' }>(function TextField(
  { icon, trailing, className = '', fieldSize = 'md', ...rest },
  ref,
) {
  return (
    <label className={`field field-${fieldSize} ${className}`}>
      {icon && <Icon name={icon} size={15} className="field-icon" />}
      <input ref={ref} spellCheck={false} {...rest} />
      {trailing}
    </label>
  );
});

export function EmptyState({ icon, title, body, children, compact }: { icon: string; title: string; body?: ReactNode; children?: ReactNode; compact?: boolean }) {
  return (
    <div className={`empty ${compact ? 'empty-compact' : ''}`}>
      <div className="empty-icon">
        <Icon name={icon} size={compact ? 18 : 22} strokeWidth={1.5} />
      </div>
      <h3 className="empty-title">{title}</h3>
      {body && <p className="empty-body">{body}</p>}
      {children && <div className="empty-actions">{children}</div>}
    </div>
  );
}

/** Image with graceful fallback (icon or lettermark) when it fails to load. */
export const Thumb = memo(function Thumb({ src, alt, fallbackIcon = 'file', letter, className = '', fit = 'cover', size }: { src?: string | null; alt: string; fallbackIcon?: string; letter?: boolean; className?: string; fit?: 'cover' | 'contain'; size?: number }) {
  const [failed, setFailed] = useState(!src);
  useEffect(() => setFailed(!src), [src]);
  if (failed || !src) {
    if (letter) {
      const ch = (alt.trim()[0] ?? '?').toUpperCase();
      let h = 0;
      for (const c of alt) h = (h * 31 + c.charCodeAt(0)) >>> 0;
      return (
        <span className={`thumb thumb-letter ${className}`} style={{ ['--hue' as string]: String(h % 360), width: size, height: size }}>
          {ch}
        </span>
      );
    }
    return (
      <span className={`thumb thumb-fallback ${className}`} style={{ width: size, height: size }}>
        <Icon name={fallbackIcon} size={size ? Math.round(size * 0.5) : 18} strokeWidth={1.5} />
      </span>
    );
  }
  return <img className={`thumb ${className}`} src={src} alt={alt} loading="lazy" decoding="async" draggable={false} style={{ objectFit: fit, width: size, height: size }} onError={() => setFailed(true)} />;
});

export const Favicon = memo(function Favicon({ src, url, size = 16, loading }: { src?: string | null; url?: string; size?: number; loading?: boolean }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (loading) return <Spinner size={size - 2} />;
  if (src && !failed) return <img src={src} width={size} height={size} className="favicon" alt="" draggable={false} onError={() => setFailed(true)} />;
  let letter = '';
  try {
    letter = url && /^https?:/.test(url) ? new URL(url).hostname.replace(/^www\./, '')[0]?.toUpperCase() ?? '' : '';
  } catch {
    /* ignore */
  }
  return letter ? (
    <span className="favicon favicon-letter" style={{ width: size, height: size, fontSize: Math.round(size * 0.62) }}>
      {letter}
    </span>
  ) : (
    <Icon name="globe" size={size - 2} className="favicon favicon-globe" />
  );
});

// ── Floating layers ──────────────────────────────────────────────────────────

/** Registers a floating layer; while any is open the live web page is replaced by a static snapshot so UI can overlap it. */
export function useLayer(open: boolean) {
  const push = useApp((s) => s.pushLayer);
  const pop = useApp((s) => s.popLayer);
  useEffect(() => {
    if (!open) return;
    push();
    return () => pop();
  }, [open, push, pop]);
}

export interface MenuItem {
  id: string;
  label: string;
  icon?: string;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  checked?: boolean;
  separator?: boolean;
  onSelect?: () => void;
}

export function Popover({ anchor, open, onClose, children, placement = 'bottom-start', width, className = '', offset = 6 }: {
  anchor: HTMLElement | { x: number; y: number } | null; open: boolean; onClose: () => void; children: ReactNode; placement?: 'bottom-start' | 'bottom-end' | 'top-start' | 'right-start'; width?: number; className?: string; offset?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayer(open);
  useLayoutEffect(() => {
    if (!open || !anchor) return;
    const el = ref.current;
    const r = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y, width: 0, height: 0 };
    const w = el?.offsetWidth ?? width ?? 220;
    const h = el?.offsetHeight ?? 200;
    let left = placement === 'bottom-end' ? r.right - w : placement === 'right-start' ? r.right + offset : r.left;
    let top = placement === 'top-start' ? r.top - h - offset : placement === 'right-start' ? r.top : r.bottom + offset;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    if (top + h > window.innerHeight - 8) top = Math.max(8, (placement === 'right-start' ? window.innerHeight - h - 8 : r.top - h - offset));
    setPos({ left, top });
  }, [open, anchor, placement, width, offset]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current?.contains(e.target as Node)) return;
      if (anchor instanceof HTMLElement && anchor.contains(e.target as Node)) return;
      onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    const onBlur = () => onClose();
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [open, onClose, anchor]);
  if (!open) return null;
  return createPortal(
    <div ref={ref} className={`popover ${className}`} style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, width }} role="dialog">
      {children}
    </div>,
    document.body,
  );
}

export function Menu({ items, onClose, ...p }: { anchor: HTMLElement | { x: number; y: number } | null; open: boolean; onClose: () => void; items: MenuItem[]; placement?: 'bottom-start' | 'bottom-end' | 'top-start'; width?: number }) {
  const [hi, setHi] = useState(-1);
  const actionable = items.filter((i) => !i.separator && !i.disabled);
  useEffect(() => setHi(-1), [p.open]);
  useEffect(() => {
    if (!p.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setHi((h) => (h + (e.key === 'ArrowDown' ? 1 : -1) + actionable.length) % Math.max(1, actionable.length));
      } else if (e.key === 'Enter' && hi >= 0) {
        e.preventDefault();
        actionable[hi]?.onSelect?.();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [p.open, hi, actionable, onClose]);
  return (
    <Popover {...p} onClose={onClose} className="menu" width={p.width ?? 228}>
      <div role="menu">
        {items.map((it) =>
          it.separator ? (
            <div key={it.id} className="menu-sep" role="separator" />
          ) : (
            <button
              key={it.id}
              role="menuitem"
              disabled={it.disabled}
              className={`menu-item ${it.danger ? 'is-danger' : ''} ${actionable[hi]?.id === it.id ? 'is-hi' : ''}`}
              onPointerEnter={() => setHi(actionable.indexOf(it))}
              onClick={() => {
                it.onSelect?.();
                onClose();
              }}
            >
              <span className="menu-icon">{it.checked ? <Icon name="check" size={14} /> : it.icon ? <Icon name={it.icon} size={15} /> : null}</span>
              <span className="menu-label ellipsis">{it.label}</span>
              {it.shortcut && <span className="menu-shortcut">{it.shortcut}</span>}
            </button>
          ),
        )}
      </div>
    </Popover>
  );
}

/** Context-menu helper: returns props to attach and the menu element to render. */
export function useContextMenu(build: () => MenuItem[]) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [items, setItems] = useState<MenuItem[]>([]);
  return {
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setItems(build());
      setAt({ x: e.clientX, y: e.clientY });
    },
    open: (x: number, y: number) => {
      setItems(build());
      setAt({ x, y });
    },
    element: <Menu anchor={at} open={!!at} onClose={() => setAt(null)} items={items} />,
  };
}

export function Dialog({ open, onClose, title, children, footer, width = 440 }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; width?: number }) {
  useLayer(open);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="dialog-scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" style={{ width }} role="dialog" aria-modal aria-label={title}>
        <header className="dialog-header">
          <h2>{title}</h2>
          <IconButton icon="x" label="Close" size="sm" onClick={onClose} />
        </header>
        <div className="dialog-body">{children}</div>
        {footer && <footer className="dialog-footer">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

/** Global tooltip: any element with data-tip shows a delayed, positioned tooltip. */
export function TooltipLayer() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number; place: 'top' | 'bottom' | 'right' } | null>(null);
  useEffect(() => {
    let timer: number | null = null;
    let current: HTMLElement | null = null;
    const hide = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      current = null;
      setTip(null);
    };
    const over = (e: PointerEvent) => {
      const el = (e.target as HTMLElement).closest?.('[data-tip]') as HTMLElement | null;
      if (el === current) return;
      hide();
      if (!el || !el.dataset.tip) return;
      current = el;
      timer = window.setTimeout(() => {
        const r = el.getBoundingClientRect();
        const place = (el.dataset.tipPlacement as 'top' | 'bottom' | 'right') ?? (r.bottom + 40 > window.innerHeight ? 'top' : 'bottom');
        if (place === 'right') setTip({ text: el.dataset.tip!, x: r.right + 8, y: r.top + r.height / 2, place });
        else setTip({ text: el.dataset.tip!, x: r.left + r.width / 2, y: place === 'top' ? r.top - 6 : r.bottom + 6, place });
      }, 550);
    };
    window.addEventListener('pointerover', over);
    window.addEventListener('pointerdown', hide, true);
    window.addEventListener('keydown', hide, true);
    window.addEventListener('blur', hide);
    return () => {
      window.removeEventListener('pointerover', over);
      window.removeEventListener('pointerdown', hide, true);
      window.removeEventListener('keydown', hide, true);
      window.removeEventListener('blur', hide);
    };
  }, []);
  if (!tip) return null;
  const [label, shortcut] = tip.text.split('\u2003');
  return createPortal(
    <div className={`tooltip tooltip-${tip.place}`} style={{ left: tip.x, top: tip.y }}>
      {label}
      {shortcut && <span className="tooltip-kbd">{shortcut}</span>}
    </div>,
    document.body,
  );
}

export function ProgressBar({ value, indeterminate }: { value?: number; indeterminate?: boolean }) {
  return (
    <div className={`progress ${indeterminate ? 'is-indeterminate' : ''}`} role="progressbar" aria-valuenow={value}>
      <div className="progress-fill" style={indeterminate ? undefined : { width: `${Math.max(0, Math.min(100, (value ?? 0) * 100))}%` }} />
    </div>
  );
}

export function SectionHeader({ title, children, count }: { title: string; children?: ReactNode; count?: number }) {
  return (
    <div className="section-header">
      <h2 className="section-title">
        {title}
        {count !== undefined && <span className="section-count tnum">{count}</span>}
      </h2>
      <div className="section-actions">{children}</div>
    </div>
  );
}
