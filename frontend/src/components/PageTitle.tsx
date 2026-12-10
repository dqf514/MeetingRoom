import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

type PageTitleContextValue = { title: string; setTitle: (title: string) => void };

export const PageTitleContext = createContext<PageTitleContextValue>({ title: '', setTitle: () => {} });

export function PageTitleProvider({ children }: { children: ReactNode }) {
  const [title, setTitle] = useState('');
  const set = useCallback((next: string) => setTitle(next), []);

  useEffect(() => {
    document.title = title ? `${title} · MeetingRoom` : 'MeetingRoom · 视频会议';
  }, [title]);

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
