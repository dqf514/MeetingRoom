import { useCallback, useEffect, useId, useState } from 'react';
import { getCaptcha } from '../api/endpoints';
import type { Captcha } from '../api/types';
import { describeError } from '../lib/errors';
import { useAuth } from './AuthProvider';
import { EmailLoginForm } from './EmailLoginForm';
import { Button, ErrorText, Field, PasswordInput, inputClass } from './ui';

export function LoginForm({ onSuccess, heading = 'h1' }: { onSuccess?: () => void; heading?: 'h1' | 'h2' }) {
  const { login } = useAuth();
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
      setError('请填写所有字段');
      return;
    }
    if (!captcha) {
      setError('验证码尚未加载，请刷新后重试');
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

  const methodTabs = <div className="grid grid-cols-2 rounded-xl bg-panel-2 p-1" role="tablist" aria-label="登录方式">{(['account', 'email'] as const).map((item) => <button key={item} type="button" role="tab" aria-selected={method === item} className={`min-h-10 cursor-pointer rounded-lg text-sm font-medium ${method === item ? 'bg-panel text-link shadow-sm' : 'text-ink-dim hover:text-ink'}`} onClick={() => setMethod(item)}>{item === 'account' ? '账号登录' : '邮箱登录'}</button>)}</div>;
  if (method === 'email') return <>{methodTabs}<EmailLoginForm onSuccess={onSuccess} /></>;

  return (
    <>{methodTabs}
    <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
      <Heading className="sr-only">登录</Heading>
      <Field label="用户名">
        <input
          className={`${inputClass} h-12 bg-panel text-[15px]`}
          value={username}
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={32}
          placeholder="用户名"
          disabled={busy}
          required
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          data-autofocus
          onChange={(event) => { setUsername(event.target.value); setError(''); }}
        />
      </Field>
      <div className="flex flex-col gap-2">
        <Field label="密码">
          <PasswordInput
            className="h-12 bg-panel text-[15px]"
            autoComplete="current-password"
            value={password}
            maxLength={128}
            placeholder="密码"
            disabled={busy}
            required
            aria-invalid={Boolean(error)}
            aria-describedby={error ? errorId : undefined}
            onKeyDown={(event) => setCapsLock(event.getModifierState('CapsLock'))}
            onKeyUp={(event) => setCapsLock(event.getModifierState('CapsLock'))}
            onChange={(event) => { setPassword(event.target.value); setError(''); }}
          />
        </Field>
        {capsLock ? <p className="text-xs text-warn-ink">大写锁定已开启</p> : null}
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor={captchaId} className="text-sm font-medium leading-5 text-ink-dim">验证码</label>
        <div className="flex gap-2">
          <input
            id={captchaId}
            className={`${inputClass} h-12 min-w-0 flex-1 bg-panel font-mono text-base uppercase tracking-[0.18em]`}
            value={captchaAnswer}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={5}
            placeholder="5 位字符"
            disabled={busy || captchaLoading}
            required
            aria-invalid={Boolean(error)}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => { setCaptchaAnswer(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '')); setError(''); }}
          />
          <button
            type="button"
            className="relative h-12 w-36 shrink-0 cursor-pointer overflow-hidden rounded-xl border border-line bg-panel-2 outline-none transition hover:border-focus focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-wait disabled:opacity-60"
            onClick={() => { setError(''); void refreshCaptcha(); }}
            disabled={captchaLoading || busy}
            aria-label="点击刷新验证码"
            title="点击刷新验证码"
          >
            {captcha ? <img className="h-full w-full" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(captcha.svg)}`} alt="验证码" /> : null}
          </button>
        </div>
      </div>
      <div id={errorId}><ErrorText>{error}</ErrorText></div>
      <Button type="submit" variant="confirm" size="md" className="h-12 w-full" busy={busy} disabled={!captcha || captchaLoading}>
        {busy ? '登录中…' : '登录'}
      </Button>
    </form>
    </>
  );
}
