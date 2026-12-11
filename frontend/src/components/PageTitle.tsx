import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useBrand } from './BrandProvider';
import { useI18n } from '../i18n/I18nProvider';

type PageTitleContextValue = { title: string; setTitle: (title: string) => void };

export const PageTitleContext = createContext<PageTitleContextValue>({ title: '', setTitle: () => {} });

export function PageTitleProvider({ children }: { children: ReactNode }) {
  const brand = useBrand();
  const { t } = useI18n();
  const [title, setTitle] = useState('');
  const set = useCallback((next: string) => setTitle(next), []);

  useEffect(() => {
    document.title = title ? `${t(title)} · ${brand.name}` : `${brand.name} · ${t('视频会议')}`;
  }, [title, brand.name, t]);

  const value = useMemo(() => ({ title, setTitle: set }), [title, set]);
  return <PageTitleContext.Provider value={value}>{children}</PageTitleContext.Provider>;
}

/** Publish the page title to the app top bar (the only place a page title is shown). */
export function usePageTitle(title: string): void {
  const { setTitle } = useContext(PageTitleContext);
  useEffect(() => {
    setTitle(title);
    return () => setTitle('');
  }, [title, setTitle]);
}
