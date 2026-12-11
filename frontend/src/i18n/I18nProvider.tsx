import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { I18nObserver } from './I18nObserver';
import { setCurrentLanguage, translate, type Language } from './core';

export type { Language } from './core';
export { translate, translateError } from './core';

type Values = Record<string, string | number>;
type I18nContextValue = {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (text: string, values?: Values) => string;
};

const I18nContext = createContext<I18nContextValue>({ language: 'zh', setLanguage: () => {}, t: translate });

export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>(() => window.localStorage.getItem('mc_language') === 'en' ? 'en' : 'zh');

  useEffect(() => {
    setCurrentLanguage(language);
    document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';
    window.localStorage.setItem('mc_language', language);
  }, [language]);

  const setLanguage = useCallback((next: Language) => setLanguageState(next), []);
  const t = useCallback((text: string, values?: Values) => translate(text, values, language), [language]);
  const value = useMemo(() => ({ language, setLanguage, t }), [language, setLanguage, t]);
  return <I18nContext.Provider value={value}><I18nObserver language={language} />{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
