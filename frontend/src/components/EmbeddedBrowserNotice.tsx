import { AlertTriangle, X } from 'lucide-react';
import { useState } from 'react';
import { useI18n } from '../i18n/I18nProvider';

type EmbeddedBrowser = 'wechat' | 'work' | null;

function detectEmbeddedBrowser(): EmbeddedBrowser {
  const userAgent = window.navigator.userAgent;
  if (/wxwork/i.test(userAgent)) return 'work';
  if (/MicroMessenger/i.test(userAgent)) return 'wechat';
  return null;
}

export function EmbeddedBrowserNotice() {
  const { t } = useI18n();
  const [browser] = useState<EmbeddedBrowser>(detectEmbeddedBrowser);
  const [dismissed, setDismissed] = useState(false);
  if (!browser || dismissed) return null;
  const name = browser === 'work' ? t('企业微信') : t('微信');
  return (
    <aside role="status" className="fixed right-3 top-3 z-[100] flex w-[min(23rem,calc(100vw-1.5rem))] items-start gap-3 rounded-2xl border border-warn/40 bg-panel p-3.5 text-ink shadow-2xl">
      <AlertTriangle aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-warn-ink" />
      <div className="min-w-0 flex-1"><h2 className="text-sm font-semibold">{t('请使用系统浏览器打开')}</h2><p className="mt-1 text-xs leading-5 text-ink-dim">{t('当前为{browser}内置浏览器，音视频功能可能受限。请点击右上角 ···，选择“在浏览器打开”。', { browser: name })}</p></div>
      <button type="button" className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink-dim hover:bg-panel-2 hover:text-ink" aria-label={t('关闭提示')} onClick={() => setDismissed(true)}><X aria-hidden="true" className="h-4 w-4" /></button>
    </aside>
  );
}
