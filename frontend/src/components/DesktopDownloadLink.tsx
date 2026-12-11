import { Download } from 'lucide-react';
import { isDesktop } from '../lib/desktop';

export function DesktopDownloadLink({ className = '' }: { className?: string }) {
  if (isDesktop()) return null;
  return (
    <a href="/downloads/MeetingRoom-Windows.exe" download="MeetingRoom-Windows.exe" className={`inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-line bg-panel px-3 text-sm font-medium text-ink-dim shadow-sm outline-none transition hover:border-confirm/30 hover:text-link focus-visible:ring-2 focus-visible:ring-focus ${className}`} title="下载 Windows 桌面客户端" aria-label="下载 Windows 桌面客户端">
      <Download aria-hidden="true" className="h-4 w-4" /><span className="hidden sm:inline">客户端</span>
    </a>
  );
}
