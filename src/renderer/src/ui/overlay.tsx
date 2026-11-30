// One overlay primitive (portal + scrim + focus trap + focus restore + motion) reused by
// every dialog, the task sheet, the command palette and the approval sheet.
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react';
import { cx } from '../lib/format';
import { fade, fadeFast, spring } from '../lib/motion';
import { dismissToast, useStore } from '../lib/store';
import { Button, IconButton } from './kit';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  variant?: 'center' | 'sheet' | 'palette';
  size?: 'sm' | 'md' | 'lg';
  /** false: no Esc / scrim dismissal (approvals). */
  dismissible?: boolean;
  initialFocus?: RefObject<HTMLElement | null>;
  className?: string;
  hideClose?: boolean;
  labelledBy?: string;
}

export function Dialog({ open, ...rest }: DialogProps) {
  return createPortal(<AnimatePresence>{open && <DialogInner key="d" {...rest} />}</AnimatePresence>, document.body);
}

function DialogInner({ onClose, title, description, children, footer, variant = 'center', size = 'md', dismissible = true, initialFocus, className, hideClose, labelledBy }: Omit<DialogProps, 'open'>) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = initialFocus?.current ?? panel.current?.querySelector<HTMLElement>('[data-autofocus]') ?? panel.current;
    el?.focus({ preventScroll: true });
    const own = panel.current;
    // Restore focus only if it is still ours: the exit animation delays unmount, and by then
    // something else (an inline approval prompt) may have rightly taken focus.
    return () => {
      const now = document.activeElement;
      if (!now || now === document.body || (own && own.contains(now))) prev?.focus?.({ preventScroll: true });
    };
  }, [initialFocus]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && dismissible) {
      e.stopPropagation();
      onClose();
    }
    if (e.key !== 'Tab' || !panel.current) return;
    const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
    if (!items.length) return e.preventDefault();
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  const sheet = variant === 'sheet';
  return (
    <div className={cx('overlay', `overlay-${variant}`)} onKeyDown={onKeyDown}>
      <motion.div
        className="scrim"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={fade}
        onClick={dismissible ? onClose : undefined}
      />
      <motion.div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy ?? (title ? titleId : undefined)}
        tabIndex={-1}
        className={cx('panel', `panel-${variant}`, `panel-${size}`, className)}
        initial={sheet ? { opacity: 0, x: 32 } : { opacity: 0, scale: 0.97, y: 8 }}
        animate={sheet ? { opacity: 1, x: 0 } : { opacity: 1, scale: 1, y: 0 }}
        exit={sheet ? { opacity: 0, x: 24, transition: fadeFast } : { opacity: 0, scale: 0.98, transition: fadeFast }}
        transition={spring}
      >
        {title && (
          <header className="panel-head">
            <div>
              <h2 id={titleId} className="panel-title">{title}</h2>
              {description && <p className="panel-desc">{description}</p>}
            </div>
            {!hideClose && dismissible && <IconButton icon={X} label="Close" size="sm" onClick={onClose} tooltip={false} />}
          </header>
        )}
        <div className="panel-body">{children}</div>
        {footer && <footer className="panel-foot">{footer}</footer>}
      </motion.div>
    </div>
  );
}

export function ConfirmDialog({ open, onClose, title, body, confirmLabel, tone = 'danger', onConfirm }: {
  open: boolean; onClose: () => void; title: string; body: ReactNode; confirmLabel: string; tone?: 'danger' | 'primary'; onConfirm: () => Promise<unknown> | void;
}) {
  const [busy, setBusy] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      initialFocus={cancel}
      footer={
        <>
          <Button ref={cancel} variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant={tone}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              await onConfirm();
              setBusy(false);
              onClose();
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="confirm-body">{body}</div>
    </Dialog>
  );
}

const TOAST_ICON = { info: Info, success: CircleCheck, warn: TriangleAlert, error: CircleAlert };
export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts" aria-live="polite">
      <AnimatePresence initial={false}>
        {toasts.map((t) => {
          const Icon = TOAST_ICON[t.level];
          return (
            <motion.div
              key={t.id}
              layout
              className="toast"
              data-level={t.level}
              role={t.level === 'error' ? 'alert' : 'status'}
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96, transition: fadeFast }}
              transition={spring}
            >
              <Icon size={16} strokeWidth={2} className="toast-icon" aria-hidden />
              <span className="toast-msg">{t.message}</span>
              {t.action && (
                <button type="button" className="toast-action" onClick={() => { t.action!.run(); dismissToast(t.id); }}>
                  {t.action.label}
                </button>
              )}
              <button type="button" className="toast-x" aria-label="Dismiss" onClick={() => dismissToast(t.id)}>
                <X size={13} />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
