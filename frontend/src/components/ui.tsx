import { Check, Copy, Loader2, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

/* ------------------------------------------------------------------ tokens */

export const panelClass = 'bg-panel border border-line rounded';
export const inputClass =
  'w-full h-7 px-2 text-xs bg-bg border border-line rounded text-ink placeholder:text-ink-faint ' +
  'focus:outline-none focus:border-confirm disabled:opacity-50';
export const labelClass = 'text-[11px] text-ink-dim leading-none';
export const tableClass = 'w-full border-collapse text-xs';
export const thClass =
  'text-left font-medium text-ink-dim px-2 py-1 border-b border-line whitespace-nowrap bg-panel-2';
export const tdClass = 'px-2 py-1 border-b border-line/60 align-middle whitespace-nowrap';

/* ------------------------------------------------------------------ button */

export type ButtonVariant = 'go' | 'danger' | 'confirm' | 'warn' | 'subtle' | 'ghost';
export type ButtonSize = 'xs' | 'sm' | 'md';

const VARIANTS: Record<ButtonVariant, string> = {
  // green: start / go / enable
  go: 'bg-go hover:bg-go-hover text-white border-transparent',
  // red: stop / danger / leave / delete
  danger: 'bg-danger hover:bg-danger-hover text-white border-transparent',
  // blue: neutral confirmation only (save / create)
  confirm: 'bg-confirm hover:bg-confirm-hover text-white border-transparent',
  warn: 'bg-warn hover:brightness-110 text-black border-transparent',
  subtle: 'bg-panel-2 hover:bg-line text-ink border-line',
  ghost: 'bg-transparent hover:bg-panel-2 text-ink-dim hover:text-ink border-transparent',
};

const SIZES: Record<ButtonSize, string> = {
  xs: 'h-5 px-1.5 text-[11px] gap-1',
  sm: 'h-6 px-2 text-xs gap-1',
  md: 'h-7 px-2.5 text-xs gap-1.5',
};

export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  busy?: boolean;
  icon?: ReactNode;
};

export function Button({
  variant = 'subtle',
  size = 'sm',
  busy = false,
  icon,
  className = '',
  children,
  disabled,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || busy}
      className={`inline-flex items-center justify-center rounded border font-medium whitespace-nowrap transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
      {...rest}
    >
      {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : icon}
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------- badge */

export type BadgeTone = 'ok' | 'warn' | 'danger' | 'info' | 'muted';

const TONES: Record<BadgeTone, string> = {
  ok: 'bg-go/15 text-go border-go/40',
  warn: 'bg-warn/15 text-warn border-warn/40',
  danger: 'bg-danger/15 text-danger border-danger/40',
  info: 'bg-confirm/15 text-confirm border-confirm/40',
  muted: 'bg-panel-2 text-ink-dim border-line',
};

export function Badge({ tone = 'muted', children }: { tone?: BadgeTone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center rounded border px-1 py-0.5 text-[11px] leading-none whitespace-nowrap ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------- field */

export function Field({
  label,
  hint,
  children,
  className = '',
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`flex flex-col gap-1 ${className}`}>
      <span className="flex items-center justify-between gap-2">
        <span className={labelClass}>{label}</span>
        {hint ? <span className="text-[11px] text-ink-faint">{hint}</span> : null}
      </span>
      {children}
    </label>
  );
}

export function Panel({
  title,
  actions,
  children,
  className = '',
  bodyClassName = 'p-2',
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={`${panelClass} flex flex-col min-h-0 ${className}`}>
      {title ? (
        <header className="flex items-center gap-2 px-2 py-1 border-b border-line bg-panel-2 rounded-t">
          <h2 className="text-xs font-medium text-ink">{title}</h2>
          {actions ? <div className="ml-auto flex items-center gap-1">{actions}</div> : null}
        </header>
      ) : null}
      <div className={`min-h-0 ${bodyClassName}`}>{children}</div>
    </section>
  );
}

/* -------------------------------------------------------------------- copy */

async function copyToClipboard(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // fall through to the legacy path
  }
  try {
    const area = document.createElement('textarea');
    area.value = value;
    area.setAttribute('readonly', 'true');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

export function CopyButton({
  value,
  label,
  className = '',
  variant = 'subtle',
  size = 'xs',
}: {
  value: string;
  label?: string;
  className?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  const [done, setDone] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <Button
      variant={variant}
      size={size}
      className={className}
      title={`复制：${value}`}
      icon={done ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
      onClick={async () => {
        const ok = await copyToClipboard(value);
        if (!ok) return;
        setDone(true);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setDone(false), 1400);
      }}
    >
      {done ? '已复制' : (label ?? '复制')}
    </Button>
  );
}

/** Read-only value with a one-click copy button. */
export function CopyField({
  label,
  value,
  mono = true,
  className = '',
}: {
  label?: string;
  value: string;
  mono?: boolean;
  className?: string;
}) {
  return (
    <div className={`flex items-center gap-1.5 ${className}`}>
      {label ? <span className={labelClass}>{label}</span> : null}
      <span
        className={`min-w-0 flex-1 truncate rounded border border-line bg-bg px-2 h-6 leading-6 text-xs text-ink ${
          mono ? 'font-mono tracking-wider' : ''
        }`}
        title={value}
      >
        {value}
      </span>
      <CopyButton value={value} />
    </div>
  );
}

/* ------------------------------------------------------------------- modal */

export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  width = 'max-w-md',
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`w-full ${width} rounded border border-line bg-panel shadow-xl`}>
        <header className="flex items-center gap-2 border-b border-line px-2 py-1">
          <h3 className="text-xs font-medium text-ink">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="ml-auto text-ink-dim hover:text-ink cursor-pointer"
            aria-label="关闭"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </header>
        <div className="p-2 text-xs text-ink-dim">{children}</div>
        {footer ? (
          <footer className="flex items-center justify-end gap-1 border-t border-line px-2 py-1.5">
            {footer}
          </footer>
        ) : null}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmText = '确认',
  cancelText = '取消',
  variant = 'confirm',
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmText?: string;
  cancelText?: string;
  variant?: ButtonVariant;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      footer={
        <>
          <Button variant="subtle" onClick={onCancel} disabled={busy}>
            {cancelText}
          </Button>
          <Button variant={variant} onClick={onConfirm} busy={busy}>
            {confirmText}
          </Button>
        </>
      }
    >
      <div className="leading-relaxed text-ink">{message}</div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ states */

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return <p className="text-[11px] leading-snug text-danger">{children}</p>;
}

export function EmptyHint({ children }: { children: ReactNode }) {
  return <div className="px-2 py-3 text-center text-[11px] text-ink-faint">{children}</div>;
}

export function Loading({ label = '加载中…' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-1.5 px-2 py-3 text-[11px] text-ink-dim">
      <Loader2 className="h-3 w-3 animate-spin" />
      {label}
    </div>
  );
}
