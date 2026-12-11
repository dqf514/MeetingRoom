import { Video } from 'lucide-react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../components/AuthProvider';
import { JoinForm } from '../components/JoinForm';
import { DesktopServerSettings } from '../components/DesktopServerSettings';
import { DesktopDownloadLink } from '../components/DesktopDownloadLink';
import { LoginForm } from '../components/LoginForm';
import { usePageTitle } from '../components/PageTitle';
import { Loading } from '../components/ui';

export default function HomePage() {
  const { user, loading } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const mode = searchParams.get('tab') === 'join' ? 'join' : 'login';
  usePageTitle(mode === 'join' ? '加入会议' : '登录');

  const requested = (location.state as { from?: unknown } | null)?.from;
  const destination = typeof requested === 'string' && requested.startsWith('/') && !requested.startsWith('//') ? requested : '/console';

  if (loading) {
    return <div className="flex min-h-full items-center justify-center p-6"><Loading label="正在验证登录状态…" /></div>;
  }
  if (user) return <Navigate to={destination} replace />;

  return (
    <div className="flex min-h-full items-center justify-center px-4 py-8 sm:px-6">
      <DesktopDownloadLink className="fixed right-5 top-5 z-20" />
      <div className="relative w-full max-w-[440px]">
        <DesktopServerSettings />
        <div className="flex items-center justify-center gap-3 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-confirm text-white shadow-lg shadow-confirm/20"><Video aria-hidden="true" className="h-6 w-6" /></span>
          <span className="text-[28px] font-bold tracking-[-0.03em] text-ink">MeetingRoom</span>
        </div>
        <div className="mt-7 min-h-[560px] rounded-2xl border border-confirm/15 bg-panel p-5 shadow-panel sm:p-7">
          <div className="mb-6 grid grid-cols-2 rounded-xl bg-panel-2 p-1" role="tablist" aria-label="访问方式">
            {(['login', 'join'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                role="tab"
                id={`tab-${tab}`}
                aria-selected={mode === tab}
                aria-controls={`panel-${tab}`}
                tabIndex={mode === tab ? 0 : -1}
                className={`min-h-11 cursor-pointer rounded-lg px-4 text-sm font-semibold outline-none transition focus-visible:ring-2 focus-visible:ring-focus ${mode === tab ? 'bg-panel font-semibold text-link shadow-sm ring-1 ring-confirm/10' : 'text-ink-dim hover:text-ink'}`}
                onClick={() => setSearchParams(tab === 'join' ? { tab: 'join' } : {}, { replace: true })}
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                  event.preventDefault();
                  const next = mode === 'login' ? 'join' : 'login';
                  setSearchParams(next === 'join' ? { tab: 'join' } : {}, { replace: true });
                  document.getElementById(`tab-${next}`)?.focus();
                }}
              >
                {tab === 'login' ? '登录' : '加入会议'}
              </button>
            ))}
          </div>
          <div role="tabpanel" id={`panel-${mode}`} aria-labelledby={`tab-${mode}`}>
            {mode === 'login' ? <LoginForm key="login" onSuccess={() => navigate(destination, { replace: true })} /> : <JoinForm key="join" />}
          </div>
        </div>
      </div>
    </div>
  );
}
