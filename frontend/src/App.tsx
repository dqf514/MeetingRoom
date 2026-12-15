import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider } from './components/AuthProvider';
import { BrandProvider } from './components/BrandProvider';
import { ConsoleLayout } from './components/ConsoleLayout';
import { DesktopUpdater } from './components/DesktopUpdater';
import { EmbeddedBrowserNotice } from './components/EmbeddedBrowserNotice';
import { PageTitleProvider } from './components/PageTitle';
import { RequireAuth } from './components/RequireAuth';
import { ReminderCenter } from './components/ReminderCenter';
import { ThemeProvider } from './components/ThemeProvider';
import { I18nProvider, useI18n } from './i18n/I18nProvider';
import { TopBar } from './components/TopBar';
import { Loading } from './components/ui';
import HomePage from './pages/HomePage';

const AISummaryPage = lazy(() => import('./pages/AISummaryPage'));
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const GuidePage = lazy(() => import('./pages/GuidePage'));
const JoinPage = lazy(() => import('./pages/JoinPage'));
const LoginPage = lazy(() => import('./pages/LoginPage'));
const MeetingPage = lazy(() => import('./pages/MeetingPage'));
const MeetingHistoryPage = lazy(() => import('./pages/MeetingHistoryPage'));
const MinutesPage = lazy(() => import('./pages/MinutesPage'));
const RecordingDetailPage = lazy(() => import('./pages/RecordingDetailPage'));
const RecordingsPage = lazy(() => import('./pages/RecordingsPage'));
const SsoEnterPage = lazy(() => import('./pages/SsoEnterPage'));

function RouteFocus() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (!hash) {
      document.getElementById('main-content')?.focus({ preventScroll: true });
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      const target = document.getElementById(decodeURIComponent(hash.slice(1)));
      if (!target) return;
      target.scrollIntoView({ block: 'start' });
      target.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pathname, hash]);
  return null;
}

function Main() {
  const { pathname } = useLocation();
  const { t } = useI18n();
  const inMeeting = pathname.startsWith('/m/');
  return (
    <>
    <a href="#main-content" className="skip-link">{t('跳到主要内容')}</a>
    <main id="main-content" tabIndex={-1} className={`min-h-0 flex-1 overflow-auto outline-none ${inMeeting ? 'pb-0' : 'pb-20 md:pb-0'}`}>
      <Suspense fallback={<Loading label="正在加载页面…" />}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/sso/enter" element={<SsoEnterPage />} />
          <Route path="/join" element={<JoinPage />} />
          <Route element={<RequireAuth><ConsoleLayout /></RequireAuth>}>
            <Route path="/console" element={<DashboardPage />} />
            <Route path="/console/history" element={<MeetingHistoryPage />} />
            <Route path="/recordings/:id/minutes" element={<AISummaryPage />} />
            <Route path="/recordings/:id" element={<RecordingDetailPage />} />
            <Route path="/recordings" element={<RecordingsPage />} />
            <Route path="/minutes" element={<MinutesPage />} />
            <Route path="/guide" element={<GuidePage />} />
          </Route>
          <Route path="/m/:code" element={<MeetingPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </main>
    </>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
      <BrandProvider>
      <I18nProvider>
      <PageTitleProvider>
        <AuthProvider>
        <RouteFocus />
        <div className="flex h-full min-h-0 flex-col bg-bg text-ink">
          <TopBar />
          <ReminderCenter />
          <EmbeddedBrowserNotice />
          <DesktopUpdater />
          <Main />
        </div>
        </AuthProvider>
      </PageTitleProvider>
      </I18nProvider>
      </BrandProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}
