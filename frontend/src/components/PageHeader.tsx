import type { ReactNode } from 'react';

export function PageHeader({ title, description, icon, actions }: { title: string; description?: string; icon: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-confirm/15 bg-confirm/10 text-link shadow-sm">{icon}</span>
      <div className="min-w-0 flex-1">
        <h1 className="text-balance text-[26px] font-bold leading-tight tracking-[-0.02em] text-ink">{title}</h1>
        {description ? <p className="mt-1.5 max-w-3xl text-sm leading-6 text-ink-dim">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}
