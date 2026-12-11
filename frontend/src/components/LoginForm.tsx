import { useCallback, useEffect, useId, useState } from 'react';
import { getCaptcha } from '../api/endpoints';
import type { Captcha } from '../api/types';
import { describeError } from '../lib/errors';
import { useAuth } from './AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { EmailLoginForm } from './EmailLoginForm';
import { Button, ErrorText, Field, PasswordInput, inputClass } from './ui';

export function LoginForm({ onSuccess, heading = 'h1' }: { onSuccess?: () => void; heading?: 'h1' | 'h2' }) {
  const { login } = useAuth();
  const { t } = useI18n();
  const Heading = heading;
  const [method, setMethod] = useState<'account' | 'email'>('account');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [captcha, setCaptcha] = useState<Captcha | null>(null);
  const [captchaAnswer, setCaptchaAnswer] = useState('');
  const [captchaLoading, setCaptchaLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [capsLock, setCapsLock] = useState(false);
  const errorId = useId();
  const captchaId = useId();

  const refreshCaptcha = useCallback(async () => {
    setCaptchaLoading(true);
    try {
      setCaptcha(await getCaptcha());
      setCaptchaAnswer('');
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setCaptchaLoading(false);
    }
  }, []);

  useEffect(() => {
    if (method === 'account') void refreshCaptcha();
  }, [refreshCaptcha, method]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!username.trim() || !password || !captchaAnswer.trim()) {
      setError(t('请填写所有字段'));
      return;
    }
    if (!captcha) {
      setError(t('验证码尚未加载，请刷新后重试'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await login(username.trim(), password, captcha.id, captchaAnswer.trim());
      onSuccess?.();
    } catch (requestError) {
      setError(describeError(requestError));
      void refreshCaptcha();
    } finally {
      setBusy(false);
    }
  }

  const methodTabs = (
    <div className="mb-6 flex gap-6 border-b border-line/80" role="tablist" aria-label={t('登录方式')}>
      {(['account', 'email'] as const).map((item) => (
        <button
          key={item}
          type="button"
          role="tab"
          id={`login-method-${item}`}
          aria-selected={method === item}
          aria-controls={`login-panel-${item}`}
          tabIndex={method === item ? 0 : -1}
          className={`relative -mb-px min-h-11 cursor-pointer px-0.5 text-sm outline-none transition-colors after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:content-[''] focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-focus ${method === item ? 'font-semibold text-link after:bg-confirm' : 'font-medium text-ink-dim after:bg-transparent hover:text-ink'}`}
          onClick={() => setMethod(item)}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            const next = method === 'account' ? 'email' : 'account';
            setMethod(next);
            document.getElementById(`login-method-${next}`)?.focus();
          }}
        >{item === 'account' ? t('账号登录') : t('邮箱登录')}</button>
      ))}
    </div>
  );
  if (method === 'email') return <>{methodTabs}<div role="tabpanel" id="login-panel-email" aria-labelledby="login-method-email"><EmailLoginForm onSuccess={onSuccess} /></div></>;

  return (
    <>{methodTabs}
    <div role="tabpanel" id="login-panel-account" aria-labelledby="login-method-account">
    <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
      <Heading className="sr-only">{t('登录')}</Heading>
      <Field label={t('用户名')}>
        <input
          className={`${inputClass} h-12 bg-panel text-[15px]`}
          value={username}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={32}
          placeholder={t('用户名')}
          disabled={busy}
          required
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          data-autofocus
          onChange={(event) => { setUsername(event.target.value); setError(''); }}
        />
      </Field>
      <div className="flex flex-col gap-2">
        <Field label={t('密码')}>
          <PasswordInput
            className="h-12 bg-panel text-[15px]"
            autoComplete="current-password"
            value={password}
            maxLength={128}
            placeholder={t('密码')}
            disabled={busy}
            required
            aria-invalid={Boolean(error)}
            aria-describedby={error ? errorId : undefined}
            onKeyDown={(event) => setCapsLock(event.getModifierState('CapsLock'))}
            onKeyUp={(event) => setCapsLock(event.getModifierState('CapsLock'))}
            onChange={(event) => { setPassword(event.target.value); setError(''); }}
          />
        </Field>
        {capsLock ? <p className="text-xs text-warn-ink">{t('大写锁定已开启')}</p> : null}
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor={captchaId} className="text-sm font-medium leading-5 text-ink-dim">{t('验证码')}</label>
        <div className="flex gap-2">
          <input
            id={captchaId}
            className={`${inputClass} h-12 min-w-0 flex-1 bg-panel font-mono text-base uppercase tracking-[0.18em]`}
            value={captchaAnswer}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={5}
            placeholder={t('5 位字符')}
            disabled={busy || captchaLoading}
            required
            aria-invalid={Boolean(error)}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => { setCaptchaAnswer(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '')); setError(''); }}
          />
          <button
            type="button"
            tabIndex={-1}
            className="relative h-12 w-36 shrink-0 cursor-pointer overflow-hidden rounded-xl border border-line bg-panel-2 outline-none transition hover:border-focus focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-wait disabled:opacity-60"
            onClick={() => { setError(''); void refreshCaptcha(); }}
            disabled={captchaLoading || busy}
            aria-label={t('点击刷新验证码')}
            title={t('点击刷新验证码')}
          >
            {captcha ? <img className="h-full w-full" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(captcha.svg)}`} alt={t('验证码')} /> : null}
          </button>
        </div>
      </div>
      <div id={errorId}><ErrorText>{error}</ErrorText></div>
      <Button type="submit" variant="confirm" size="md" className="h-12 w-full" busy={busy} disabled={!captcha || captchaLoading}>
        {busy ? t('登录中…') : t('登录')}
      </Button>
    </form>
    </div>
    </>
  );
}
