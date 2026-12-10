import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../components/AuthProvider';
import { AuthBrandPanel, LoginForm } from '../components/LoginForm';
import { usePageTitle } from '../components/PageTitle';
import { Loading } from '../components/ui';

export default function LoginPage() {
  usePageTitle('登录管理控制台');
  const { user, loading } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const requested = (location.state as { from?: unknown } | null)?.from;
  const destination = typeof requested === 'string' && requested.startsWith('/') && !requested.startsWith('//') ? requested : '/console';

  if (loading) {
    return <div className="flex min-h-full items-center justify-center p-6"><Loading label="正在验证登录状态…" /></div>;
  }
  if (user) return <Navigate to={destination} replace />;

  return (
    <div className="page-shell min-h-full items-center justify-center py-8 sm:py-12">
      <div className="w-full max-w-5xl">
        <div className="grid overflow-hidden rounded-3xl border border-line bg-panel shadow-2xl shadow-black/20 md:grid-cols-[0.92fr_1.08fr]">
          <AuthBrandPanel className="hidden md:block" />
          <div className="p-6 sm:p-9 lg:p-11"><LoginForm onSuccess={() => navigate(destination, { replace: true })} /></div>
        </div>
        <div className="mt-5 flex flex-col items-center justify-between gap-3 text-sm sm:flex-row">
          <Link to="/" className="text-link inline-flex min-h-11 items-center gap-2"><ArrowLeft aria-hidden="true" className="h-4 w-4" />返回产品首页</Link>
          <Link to="/join" className="text-link inline-flex min-h-11 items-center gap-2">仅加入会议，无需登录<ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>
        </div>
      </div>
    </div>
  );
}
