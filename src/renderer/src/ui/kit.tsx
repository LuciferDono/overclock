// Component kit. Every interactive piece has rest / hover / press / focus-visible / disabled
// (and loading where it can be busy). Styling lives in styles/kit.css.
import {
  useEffect, useId, useLayoutEffect, useRef, useState,
  type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactElement, type ReactNode,
  type Ref, type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Check, ChevronDown, Copy, Eye, EyeOff, LoaderCircle, type LucideIcon } from 'lucide-react';
import { cx } from '../lib/format';
import { fadeFast, springSnap } from '../lib/motion';
import { act, pushToast } from '../lib/store';

export type Tone = 'neutral' | 'accent' | 'ok' | 'warn' | 'danger' | 'info';

// ---- Spinner ------------------------------------------------------------------
export function Spinner({ size = 14 }: { size?: number }) {
  return <LoaderCircle className="spin" size={size} strokeWidth={2.25} aria-hidden />;
}

// ---- Button -------------------------------------------------------------------
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-soft';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  icon?: LucideIcon;
  iconRight?: LucideIcon;
  kbd?: string;
  ref?: Ref<HTMLButtonElement>;
};
export function Button({ variant = 'secondary', size = 'md', loading, icon: Icon, iconRight: IconR, kbd, children, className, disabled, ...rest }: ButtonProps) {
  const is = size === 'sm' ? 14 : size === 'lg' ? 17 : 15;
  return (
    <button
      type="button"
      {...rest}
      className={cx('btn', `btn-${variant}`, `btn-${size}`, className)}
      disabled={disabled || loading}
      data-loading={loading || undefined}
      aria-busy={loading || undefined}
    >
      <span className="btn-label">
        {Icon && <Icon size={is} strokeWidth={2} aria-hidden />}
        {children}
        {IconR && <IconR size={is} strokeWidth={2} aria-hidden />}
        {kbd && <Kbd tone={variant === 'primary' || variant === 'danger' ? 'inverse' : undefined}>{kbd}</Kbd>}
      </span>
      {loading && <span className="btn-spinner"><Spinner size={is} /></span>}
    </button>
  );
}

// ---- IconButton ---------------------------------------------------------------
type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: LucideIcon;
  label: string;
  size?: 'sm' | 'md';
  variant?: 'ghost' | 'secondary' | 'danger';
  loading?: boolean;
  tooltip?: boolean;
};
export function IconButton({ icon: Icon, label, size = 'md', variant = 'ghost', loading, tooltip = true, className, disabled, ...rest }: IconButtonProps) {
  const btn = (
    <button
      type="button"
      aria-label={label}
      {...rest}
      disabled={disabled || loading}
      className={cx('icon-btn', `icon-btn-${size}`, `icon-btn-${variant}`, className)}
    >
      {loading ? <Spinner size={size === 'sm' ? 13 : 15} /> : <Icon size={size === 'sm' ? 14 : 16} strokeWidth={2} aria-hidden />}
    </button>
  );
  return tooltip ? <Tooltip label={label}>{btn}</Tooltip> : btn;
}

// ---- Switch -------------------------------------------------------------------
export function Switch({ checked, onChange, disabled, label, id }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label?: string; id?: string }) {
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className="switch"
      data-on={checked || undefined}
      onClick={() => onChange(!checked)}
    >
      <motion.span className="switch-thumb" layout transition={springSnap} />
    </button>
  );
}

// ---- SegmentedControl -----------------------------------------------------------
export interface Segment<T extends string> { value: T; label: ReactNode; icon?: LucideIcon; tone?: Tone; disabled?: boolean }
export function SegmentedControl<T extends string>({ options, value, onChange, size = 'md', label, full }: {
  options: Segment<T>[]; value: T; onChange: (v: T) => void; size?: 'sm' | 'md'; label: string; full?: boolean;
}) {
  const id = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const enabled = options.filter((o) => !o.disabled);
    const i = enabled.findIndex((o) => o.value === value);
    const next = enabled[(i + (e.key === 'ArrowRight' ? 1 : -1) + enabled.length) % enabled.length];
    onChange(next.value);
    refs.current[options.indexOf(next)]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} className={cx('seg', `seg-${size}`, full && 'seg-full')} onKeyDown={onKey}>
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => void (refs.current[i] = el)}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            disabled={o.disabled}
            className="seg-item"
            data-on={on || undefined}
            data-tone={o.tone}
            onClick={() => onChange(o.value)}
          >
            {on && <motion.span layoutId={`seg-${id}`} className="seg-thumb" transition={springSnap} />}
            <span className="seg-label">
              {o.icon && <o.icon size={size === 'sm' ? 13 : 14} strokeWidth={2} aria-hidden />}
              {o.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ---- Inputs ---------------------------------------------------------------------
type InputProps = InputHTMLAttributes<HTMLInputElement> & { mono?: boolean; invalid?: boolean; icon?: LucideIcon; ref?: Ref<HTMLInputElement> };
export function Input({ mono, invalid, icon: Icon, className, ...rest }: InputProps) {
  const input = <input {...rest} className={cx('input', mono && 'mono', Icon && 'has-icon', className)} aria-invalid={invalid || undefined} />;
  if (!Icon) return input;
  return (
    <span className="input-wrap">
      <Icon size={15} strokeWidth={2} className="input-icon" aria-hidden />
      {input}
    </span>
  );
}

/** Text input that only reports on blur / Enter, so typing does not spam settings writes. */
export function CommitInput({ value, onCommit, ...rest }: Omit<InputProps, 'value' | 'onChange'> & { value: string; onCommit: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => draft !== value && onCommit(draft);
  return (
    <Input
      {...rest}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') setDraft(value);
      }}
    />
  );
}

/** Write-only secret: never shows the stored value, only whether one is saved. */
export function SecretInput({ saved, placeholder, onSave, label }: { saved: boolean; placeholder: string; onSave: (v: string) => Promise<unknown>; label: string }) {
  const [v, setV] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!v.trim()) return;
    setBusy(true);
    await onSave(v.trim());
    setBusy(false);
    setV('');
  };
  return (
    <div className="secret">
      <span className="input-wrap grow">
        <input
          className="input mono has-trail"
          type={show ? 'text' : 'password'}
          aria-label={label}
          value={v}
          placeholder={saved ? 'Saved. Type to replace' : placeholder}
          onChange={(e) => setV(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && save()}
          autoComplete="off"
          spellCheck={false}
        />
        <button type="button" className="input-trail" aria-label={show ? 'Hide' : 'Show'} onClick={() => setShow(!show)}>
          {show ? <EyeOff size={14} /> : <Eye size={14} />}
        </button>
      </span>
      {saved && !v && <Badge tone="ok" icon={Check}>Saved</Badge>}
      {v && <Button size="md" variant="primary" loading={busy} onClick={save}>Save</Button>}
    </div>
  );
}

export function Textarea({ mono, className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { mono?: boolean }) {
  return <textarea {...rest} className={cx('input textarea', mono && 'mono', className)} />;
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className={cx('select-wrap', className)}>
      <select {...rest} className="input select">{children}</select>
      <ChevronDown size={14} className="select-chevron" aria-hidden />
    </span>
  );
}

export function Field({ label, hint, error, children, htmlFor, inline }: { label: ReactNode; hint?: ReactNode; error?: string; children: ReactNode; htmlFor?: string; inline?: boolean }) {
  return (
    <div className={cx('field', inline && 'field-inline')}>
      <div className="field-text">
        <label className="field-label" htmlFor={htmlFor}>{label}</label>
        {hint && <div className="field-hint">{hint}</div>}
      </div>
      <div className="field-control">
        {children}
        {error && <div className="field-error" role="alert">{error}</div>}
      </div>
    </div>
  );
}

// ---- Badge / StatusDot / Kbd -----------------------------------------------------
export function Badge({ tone = 'neutral', children, icon: Icon, mono, className }: { tone?: Tone; children: ReactNode; icon?: LucideIcon; mono?: boolean; className?: string }) {
  return (
    <span className={cx('badge', `tone-${tone}`, mono && 'mono', className)}>
      {Icon && <Icon size={12} strokeWidth={2.25} aria-hidden />}
      {children}
    </span>
  );
}

export type DotState = 'off' | 'starting' | 'on' | 'error' | 'warn';
export function StatusDot({ state, size = 8, label }: { state: DotState; size?: number; label?: string }) {
  return (
    <span className="dot" data-state={state} style={{ '--dot': `${size}px` } as React.CSSProperties} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <span className="dot-core" />
    </span>
  );
}

export function Kbd({ children, tone }: { children: ReactNode; tone?: 'inverse' }) {
  return <kbd className={cx('kbd', tone === 'inverse' && 'kbd-inverse')}>{children}</kbd>;
}

// ---- Card / EmptyState / Skeleton --------------------------------------------------
export function Card({ children, className, title, actions, icon: Icon, count, pad = true }: {
  children: ReactNode; className?: string; title?: ReactNode; actions?: ReactNode; icon?: LucideIcon; count?: number; pad?: boolean;
}) {
  return (
    <section className={cx('card', className)}>
      {(title || actions) && (
        <header className="card-head">
          <h2 className="card-title">
            {Icon && <Icon size={15} strokeWidth={2} aria-hidden />}
            {title}
            {count !== undefined && count > 0 && <span className="card-count">{count}</span>}
          </h2>
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      <div className={cx(pad && 'card-body')}>{children}</div>
    </section>
  );
}

export function EmptyState({ icon: Icon, title, body, action, compact }: { icon: LucideIcon; title: string; body?: ReactNode; action?: ReactNode; compact?: boolean }) {
  return (
    <div className={cx('empty', compact && 'empty-compact')}>
      <span className="empty-icon"><Icon size={compact ? 16 : 20} strokeWidth={1.75} aria-hidden /></span>
      <div className="empty-title">{title}</div>
      {body && <div className="empty-body">{body}</div>}
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}

export function Skeleton({ w = '100%', h = 12, r }: { w?: number | string; h?: number; r?: number }) {
  return <span className="skeleton" style={{ width: w, height: h, borderRadius: r }} aria-hidden />;
}

// ---- CopyField ---------------------------------------------------------------------
export function CopyButton({ text, label = 'Copy', size = 'sm', toast = 'Copied to clipboard', withLabel }: { text: string; label?: string; size?: 'sm' | 'md'; toast?: string; withLabel?: boolean }) {
  const [done, setDone] = useState(false);
  const t = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(t.current), []);
  const onCopy = async () => {
    await act((a) => a.copyText(text));
    setDone(true);
    pushToast({ id: 'copied', level: 'success', message: toast });
    clearTimeout(t.current);
    t.current = setTimeout(() => setDone(false), 1600);
  };
  const icon = (
    <span className="tick-morph" aria-hidden>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={done ? 'done' : 'copy'}
          initial={{ opacity: 0, scale: 0.4, rotate: done ? -45 : 0 }}
          animate={{ opacity: 1, scale: 1, rotate: 0 }}
          exit={{ opacity: 0, scale: 0.4 }}
          transition={springSnap}
          style={{ display: 'grid' }}
        >
          {done ? <Check size={size === 'sm' ? 14 : 15} strokeWidth={2.5} className="tick" /> : <Copy size={size === 'sm' ? 14 : 15} strokeWidth={2} />}
        </motion.span>
      </AnimatePresence>
    </span>
  );
  if (withLabel) {
    return (
      <button type="button" className={cx('btn btn-secondary', `btn-${size}`)} onClick={onCopy} data-done={done || undefined}>
        <span className="btn-label">{icon}{done ? 'Copied' : label}</span>
      </button>
    );
  }
  return (
    <Tooltip label={done ? 'Copied' : label}>
      <button type="button" className={cx('icon-btn icon-btn-ghost', `icon-btn-${size}`)} aria-label={label} onClick={onCopy} data-done={done || undefined}>
        {icon}
      </button>
    </Tooltip>
  );
}

export function CopyField({ value, placeholder, large }: { value: string | null; placeholder?: string; large?: boolean }) {
  return (
    <div className={cx('copy-field', large && 'copy-field-lg')} data-empty={!value || undefined}>
      <span className="copy-field-value mono" title={value ?? undefined}>{value ?? placeholder ?? '—'}</span>
      {value && <CopyButton text={value} label="Copy" withLabel size={large ? 'md' : 'sm'} />}
    </div>
  );
}

// ---- Tooltip -----------------------------------------------------------------------
export function Tooltip({ label, children, side = 'bottom', disabled, className }: { label: ReactNode; children: ReactElement; side?: 'top' | 'bottom'; disabled?: boolean; className?: string }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = (delay: number) => {
    if (disabled) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(true), delay);
  };
  const hide = () => {
    clearTimeout(timer.current);
    setOpen(false);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  useLayoutEffect(() => {
    if (!open || !anchor.current) return;
    const r = anchor.current.getBoundingClientRect();
    setPos({ x: r.left + r.width / 2, y: side === 'bottom' ? r.bottom + 6 : r.top - 6 });
  }, [open, side]);
  return (
    <span
      ref={anchor}
      className={cx('tt-anchor', className)}
      onPointerEnter={() => show(450)}
      onPointerLeave={hide}
      onPointerDown={hide}
      onFocus={(e) => e.target.matches(':focus-visible') && show(150)}
      onBlur={hide}
    >
      {children}
      {createPortal(
        <AnimatePresence>
          {open && pos && (
            <motion.span
              role="tooltip"
              className="tooltip"
              data-side={side}
              style={{ left: pos.x, top: pos.y }}
              initial={{ opacity: 0, y: side === 'bottom' ? -2 : 2 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, transition: fadeFast }}
              transition={fadeFast}
            >
              {label}
            </motion.span>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </span>
  );
}

// ---- MidTruncate -------------------------------------------------------------------
// Middle ellipsis that keeps the end of a path (the file name) visible. Full value in a tooltip.
let canvas: HTMLCanvasElement | null = null;
function measure(text: string, font: string) {
  canvas ??= document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  ctx.font = font;
  return ctx.measureText(text).width;
}
export function midEllipsis(text: string, keep: number) {
  if (keep >= text.length) return text;
  const head = Math.ceil(keep * 0.4);
  return text.slice(0, head) + '…' + text.slice(text.length - (keep - head));
}
export function MidTruncate({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(text);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      const w = el.clientWidth;
      if (!w) return;
      const cs = getComputedStyle(el);
      const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      if (measure(text, font) <= w) return setShown(text);
      let lo = 1;
      let hi = text.length - 1;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (measure(midEllipsis(text, mid), font) <= w) lo = mid;
        else hi = mid - 1;
      }
      setShown(midEllipsis(text, lo));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text]);
  return (
    <Tooltip label={<span className="mono tt-mono">{text}</span>} disabled={shown === text} className="mid-anchor">
      <span ref={ref} className={cx('mid', className)}>{shown}</span>
    </Tooltip>
  );
}

// ---- Menu --------------------------------------------------------------------------
export interface MenuItem { label: string; icon?: LucideIcon; danger?: boolean; disabled?: boolean; hint?: string; run: () => void }
/** Popover menu at a viewport point (kebab button or right-click). Arrow keys, Enter, Esc, outside click. */
export function Menu({ at, items, onClose, label }: { at: { x: number; y: number } | null; items: MenuItem[]; onClose: () => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    if (!at || !ref.current) return setPos(null);
    const r = ref.current.getBoundingClientRect();
    setPos({ x: Math.min(at.x, innerWidth - r.width - 8), y: Math.min(at.y, innerHeight - r.height - 8) });
    ref.current.querySelector<HTMLElement>('[role=menuitem]:not([disabled])')?.focus();
  }, [at]);
  useEffect(() => {
    if (!at) return;
    const prev = document.activeElement as HTMLElement | null;
    const down = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    window.addEventListener('pointerdown', down, true);
    return () => { window.removeEventListener('pointerdown', down, true); prev?.focus?.({ preventScroll: true }); };
  }, [at, onClose]);
  const onKey = (e: React.KeyboardEvent) => {
    const els = [...(ref.current?.querySelectorAll<HTMLElement>('[role=menuitem]:not([disabled])') ?? [])];
    const i = els.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); els[(i + 1) % els.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); els[(i - 1 + els.length) % els.length]?.focus(); }
    else if (e.key === 'Tab') onClose();
  };
  return createPortal(
    <AnimatePresence>
      {at && (
        <motion.div
          ref={ref}
          role="menu"
          aria-label={label}
          className="menu"
          style={{ left: pos?.x ?? at.x, top: pos?.y ?? at.y, visibility: pos ? 'visible' : 'hidden' }}
          onKeyDown={onKey}
          initial={{ opacity: 0, scale: 0.97, y: -4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, transition: fadeFast }}
          transition={springSnap}
        >
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              className="menu-item"
              data-danger={it.danger || undefined}
              disabled={it.disabled}
              title={it.hint}
              onClick={() => { onClose(); it.run(); }}
            >
              {it.icon && <it.icon size={14} strokeWidth={2} aria-hidden />}
              <span>{it.label}</span>
            </button>
          ))}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
