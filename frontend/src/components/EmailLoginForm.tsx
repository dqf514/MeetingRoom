import { useEffect, useState } from 'react';
import { requestEmailCode } from '../api/endpoints';
import { describeError } from '../lib/errors';
import { useAuth } from './AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { Button, ErrorText, Field, inputClass } from './ui';

export function EmailLoginForm({ onSuccess }: { onSuccess?: () => void }) {
  const { loginWithEmail } = useAuth();
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (countdown <= 0) return;
    const timer = window.setInterval(() => setCountdown((current) => Math.max(0, current - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [countdown]);

  async function sendCode() {
    if (!email.trim()) {
      setError(t('请输入邮箱'));
      return;
    }
    setSending(true);
    setError('');
    setMessage('');
    try {
      const result = await requestEmailCode(email.trim().toLowerCase());
      setMessage(t(result.detail));
      setCountdown(60);
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setSending(false);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!email.trim() || code.trim().length !== 6) {
      setError(t('请输入邮箱和 6 位验证码'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await loginWithEmail(email, code);
      onSuccess?.();
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
      <h1 className="sr-only">{t('邮箱验证码登录')}</h1>
      <Field label={t('邮箱')}>
        <input className={`${inputClass} h-12 bg-panel text-[15px]`} type="email" value={email} autoComplete="email" maxLength={320} placeholder="name@company.com" disabled={busy} required data-autofocus onChange={(event) => { setEmail(event.target.value); setError(''); }} />
      </Field>
      <Field label={t('邮箱验证码')}>
        <div className="flex gap-2">
          <input className={`${inputClass} h-12 min-w-0 flex-1 bg-panel font-mono text-base tracking-[0.18em]`} value={code} inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder={t('6 位数字')} disabled={busy} required onChange={(event) => { setCode(event.target.value.replace(/[^\d]/g, '')); setError(''); }} />
          <Button type="button" variant="subtle" className="h-12 w-32" busy={sending} disabled={busy || countdown > 0 || !email.trim()} onClick={() => void sendCode()}>{countdown > 0 ? t('{seconds} 秒后重发', { seconds: countdown }) : t('获取验证码')}</Button>
        </div>
      </Field>
      {message ? <p role="status" className="text-sm text-success">{message}</p> : null}
      <ErrorText>{error}</ErrorText>
      <Button type="submit" variant="confirm" size="md" className="h-12 w-full" busy={busy} disabled={code.length !== 6}>{t('登录')}</Button>
    </form>
  );
}
