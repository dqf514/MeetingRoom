import { useEffect, useState } from 'react';

export function UserAvatar({ name, src, className = '' }: { name: string; src?: string | null; className?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  const initial = name.trim().slice(0, 1).toUpperCase() || '?';
  return (
    <span className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-confirm/20 bg-confirm/10 font-bold text-link ${className}`} aria-hidden="true">
      {src && !failed ? <img src={src} alt="" className="h-full w-full object-cover" onError={() => setFailed(true)} /> : initial}
    </span>
  );
}
