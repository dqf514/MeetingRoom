import { Check, CircleAlert, Copy, Eye, EyeOff, Loader2, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import { useI18n } from '../i18n/I18nProvider';

export const panelClass = 'rounded-2xl border border-line/90 bg-panel shadow-sm';
export const inputClass =
  'h-11 w-full rounded-xl border border-line bg-panel px-3.5 text-sm text-ink shadow-sm outline-none transition ' +
  'placeholder:text-ink-faint hover:border-ink-faint/70 focus:border-focus focus:ring-2 focus:ring-focus/20 disabled:opacity-50';
export const labelClass = 'text-sm font-medium leading-5 text-ink-dim';
export const tableClass = 'w-full border-collapse text-sm [font-variant-numeric:tabular-nums]';
export const thClass =
  'whitespace-nowrap border-b border-line bg-panel-2/60 px-4 py-3 text-left text-xs font-semibold uppercase tracking-wide text-ink-dim';
export const tdClass = 'whitespace-nowrap border-b border-line/60 px-4 py-3.5 align-middle';

export type ButtonVariant = 'go' | 'danger' | 'confirm' | 'warn' | 'subtle' | 'ghost';
export type ButtonSize = 'xs' | 'sm' | 'md';

const VARIANTS: Record<ButtonVariant, string> = {
  go: 'border-transparent bg-go text-white shadow-sm hover:bg-go-hover active:bg-go-hover',
  danger: 'border-transparent bg-danger text-white shadow-sm hover:bg-danger-hover active:bg-danger-hover',
  confirm: 'border-transparent bg-confirm text-white shadow-sm shadow-confirm/20 hover:bg-confirm-hover active:bg-confirm-hover',
  warn: 'border-transparent bg-warn text-black shadow-sm hover:brightness-110',
  subtle: 'border-line bg-panel text-ink shadow-sm hover:border-ink-faint/70 hover:bg-panel-2',
  ghost: 'border-transparent bg-transparent text-ink-dim hover:bg-panel-2 hover:text-ink',
};

const SIZES: Record<ButtonSize, string> = {
  xs: 'h-8 gap-1.5 px-2.5 text-xs',
  sm: 'h-10 gap-2 px-3.5 text-sm',
  md: 'h-11 gap-2 px-4 text-sm',
};

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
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
      aria-busy={busy || undefined}
      className={`ui-button inline-flex shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-xl border font-semibold outline-none transition duration-200 focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-panel disabled:cursor-not-allowed disabled:opacity-50 ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
      {...rest}
    >
      {busy ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : icon}
      {children}
    </button>
  );
}

export type BadgeTone = 'ok' | 'warn' | 'danger' | 'info' | 'muted';

const TONES: Record<BadgeTone, string> = {
  ok: 'border-go/35 bg-go/15 text-success',
  warn: 'border-warn/35 bg-warn/15 text-warn-ink',
  danger: 'border-danger/40 bg-danger/15 text-danger-soft',
  info: 'border-link/35 bg-link/10 text-link',
  muted: 'border-line bg-panel-2 text-ink-dim',
};

export function Badge({ tone = 'muted', children }: { tone?: BadgeTone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold leading-none ${TONES[tone]}`}>
      {children}
    </span>
  );
}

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
    <label className={`flex flex-col gap-2 ${className}`}>
      <span className="flex min-h-5 items-center justify-between gap-2">
        <span className={labelClass}>{label}</span>
        {hint ? <span className="text-xs text-ink-faint">{hint}</span> : null}
      </span>
      {children}
    </label>
  );
}

export function PasswordInput({ className = '', ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);
  return (
    <span className="relative block">
      <input {...props} type={visible ? 'text' : 'password'} className={`${inputClass} pr-12 ${className}`} />
      <button
        type="button"
        tabIndex={-1}
        aria-label={visible ? t('隐藏内容') : t('显示内容')}
        aria-pressed={visible}
        title={visible ? t('隐藏内容') : t('显示内容')}
        className="absolute right-1 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg text-ink-dim outline-none transition hover:bg-panel-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-focus"
        onClick={() => setVisible((current) => !current)}
      >
        {visible ? <EyeOff aria-hidden="true" className="h-4 w-4" /> : <Eye aria-hidden="true" className="h-4 w-4" />}
      </button>
    </span>
  );
}

export function Panel({
  title,
  description,
  actions,
  children,
  className = '',
  bodyClassName = 'p-4 sm:p-5',
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={`${panelClass} flex min-h-0 min-w-0 flex-col ${className}`}>
      {title ? (
        <header className="flex min-h-16 flex-wrap items-center gap-3 rounded-t-2xl border-b border-line/80 bg-panel-2/45 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2 className="text-[15px] font-bold tracking-[-0.01em] text-ink">{title}</h2>
            {description ? <p className="mt-0.5 text-xs text-ink-dim">{description}</p> : null}
          </div>
          {actions ? <div className="ml-auto flex items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      <div className={`min-h-0 min-w-0 ${bodyClassName}`}>{children}</div>
    </section>
  );
}

async function copyToClipboard(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Use the legacy path when Clipboard API permission is unavailable.
  }
  const area = document.createElement('textarea');
  try {
    area.value = value;
    area.setAttribute('readonly', 'true');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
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
  const { t } = useI18n();
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const text = state === 'done' ? t('已复制') : state === 'failed' ? t('复制失败') : (label ?? t('复制'));
  return (
    <Button
      variant={variant}
      size={size}
      className={className}
      title={`${t('复制')}：${value}`}
      icon={state === 'done' ? <Check aria-hidden="true" className="h-4 w-4" /> : <Copy aria-hidden="true" className="h-4 w-4" />}
      onClick={async () => {
        const ok = await copyToClipboard(value);
        setState(ok ? 'done' : 'failed');
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setState('idle'), 1800);
      }}
    >
      <span aria-live="polite">{text}</span>
    </Button>
  );
}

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
    <div className={`flex items-center gap-2 ${className}`}>
      {label ? <span className="shrink-0 text-xs text-ink-dim">{label}</span> : null}
      <span
        className={`h-9 min-w-0 flex-1 truncate rounded-lg border border-line bg-bg px-3 text-sm leading-9 text-ink ${mono ? 'font-mono tracking-wider' : ''}`}
        title={value}
      >
        {value}
      </span>
      <CopyButton value={value} />
    </div>
  );
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  width = 'max-w-lg',
  bodyClassName = 'p-5 text-sm leading-relaxed text-ink-dim',
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
  bodyClassName?: string;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const frame = window.requestAnimationFrame(() => {
      const dialog = dialogRef.current;
      const preferred = dialog?.querySelector<HTMLElement>('[data-autofocus]');
      const first = dialog?.querySelector<HTMLElement>(FOCUSABLE);
      (preferred ?? first ?? dialog)?.focus();
    });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (element) => element.getClientRects().length > 0,
      );
      if (items.length === 0) {
        event.preventDefault();
        dialogRef.current.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [open]);

  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`modal-enter max-h-[calc(100dvh-2rem)] w-full overflow-auto rounded-2xl border border-line bg-panel shadow-2xl outline-none ${width}`}
      >
        <header className="flex items-center gap-3 border-b border-line/80 bg-panel-2/35 px-5 py-4">
          <h2 id={titleId} className="text-lg font-bold tracking-[-0.01em] text-ink">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="ml-auto inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl text-ink-dim outline-none transition hover:bg-panel-2 hover:text-ink focus-visible:ring-2 focus-visible:ring-focus"
            aria-label={t('关闭弹窗')}
          >
            <X aria-hidden="true" className="h-5 w-5" />
          </button>
        </header>
        <div className={bodyClassName}>{children}</div>
        {footer ? <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line/80 bg-panel-2/25 px-5 py-4">{footer}</footer> : null}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmText,
  cancelText,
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
  const { t } = useI18n();
  return (
    <Modal
      open={open}
      title={title}
      onClose={() => { if (!busy) onCancel(); }}
      footer={
        <>
          <Button variant="subtle" onClick={onCancel} disabled={busy}>{cancelText ?? t('取消')}</Button>
          <Button variant={variant} onClick={onConfirm} busy={busy} data-autofocus>{confirmText ?? t('确认')}</Button>
        </>
      }
    >
      <div className="text-ink">{message}</div>
    </Modal>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="flex items-start gap-2 rounded-xl border border-danger/25 bg-danger/10 px-3 py-2.5 text-sm leading-snug text-danger-soft">
      <CircleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

export function EmptyHint({ children }: { children: ReactNode }) {
  return <div className="px-4 py-8 text-center text-sm text-ink-dim">{children}</div>;
}

export function Loading({ label }: { label?: string }) {
  const { t } = useI18n();
  return (
    <div role="status" className="flex items-center justify-center gap-2 px-4 py-8 text-sm text-ink-dim">
      <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
      {label ?? t('加载中…')}
    </div>
  );
}
