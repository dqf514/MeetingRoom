import { Download } from 'lucide-react';
import { isDesktop } from '../lib/desktop';
import { useI18n } from '../i18n/I18nProvider';

const DESKTOP_DOWNLOAD_URL = 'https://github.com/dqf514/MeetingRoom/releases/latest/download/MeetingRoom-Windows.exe';

export function DesktopDownloadLink({ className = '' }: { className?: string }) {
  const { t } = useI18n();
  if (isDesktop()) return null;
  return (
    <a href={DESKTOP_DOWNLOAD_URL} download="MeetingRoom-Windows.exe" className={`inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-xl border border-line bg-panel px-3 text-sm font-medium text-ink-dim shadow-sm outline-none transition hover:border-confirm/30 hover:text-link focus-visible:ring-2 focus-visible:ring-focus ${className}`} title={t('下载 Windows 桌面客户端')} aria-label={t('下载 Windows 桌面客户端')}>
      <Download aria-hidden="true" className="h-4 w-4" /><span className="hidden sm:inline">{t('客户端')}</span>
    </a>
  );
}
