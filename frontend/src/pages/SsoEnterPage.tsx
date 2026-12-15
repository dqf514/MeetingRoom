import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../components/AuthProvider';
import { ErrorText, Loading } from '../components/ui';
import { useI18n } from '../i18n/I18nProvider';
import { describeError } from '../lib/errors';

/**
 * One-way SSO landing page (bizSys → MeetingRoom).
 * Reads the one-time ticket from the query string, exchanges it for a local
 * session and lands on the home page. The ticket is stripped from the address
 * bar immediately (it is single-use and short-lived).
 */
export default function SsoEnterPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { loginWithSso } = useAuth();
  const { t } = useI18n();
  const [error, setError] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const ticket = searchParams.get('ticket')?.trim() ?? '';
    // Never leave the ticket in the address bar / history.
    window.history.replaceState(window.history.state, '', window.location.pathname);
    if (!ticket) {
      setError(t('缺少登录票据，请返回业务系统重新进入'));
      return;
    }
    void loginWithSso(ticket)
      .then(() => navigate('/', { replace: true }))
      .catch((requestError: unknown) => setError(describeError(requestError)));
  }, [loginWithSso, navigate, searchParams, t]);

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <div className="flex w-full max-w-sm flex-col items-center gap-4 rounded-2xl border border-line bg-panel p-8 text-center">
        {error ? (
          <>
            <p className="text-sm font-medium text-ink">{t('进入会议系统失败')}</p>
            <ErrorText>{error}</ErrorText>
            <Link to="/?tab=login" className="text-sm text-link hover:underline">{t('返回登录')}</Link>
          </>
        ) : (
          <Loading label={t('正在统一身份系统登录…')} />
        )}
      </div>
    </div>
  );
}
