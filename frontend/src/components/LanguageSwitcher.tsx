import { Languages } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider';

export function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
  const { language, setLanguage, t } = useI18n();
  const label = language === 'zh' ? t('切换为英文') : t('切换为中文');
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`flex min-h-10 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl border border-line bg-panel text-xs font-semibold text-ink-dim shadow-sm outline-none transition hover:border-confirm/30 hover:text-link focus-visible:ring-2 focus-visible:ring-focus ${compact ? 'w-10' : 'px-3'}`}
      onClick={() => setLanguage(language === 'zh' ? 'en' : 'zh')}
    >
      <Languages aria-hidden="true" className="h-4 w-4" />
      {compact ? null : <span>{language === 'zh' ? 'EN' : 'ZH'}</span>}
    </button>
  );
}
