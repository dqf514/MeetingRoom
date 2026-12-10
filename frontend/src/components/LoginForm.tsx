import { CalendarPlus, CheckCircle2, FileVideo, Globe2, LayoutDashboard, LockKeyhole, LogIn, ShieldCheck, UserRound, Video } from 'lucide-react';
import { useId, useState } from 'react';
import { describeError } from '../lib/errors';
import { useAuth } from './AuthProvider';
import { Button, ErrorText, Field, PasswordInput, inputClass } from './ui';

export function AuthBrandPanel({ className = '' }: { className?: string }) {
  return (
    <aside className={`relative overflow-hidden bg-confirm/10 p-7 ${className}`}>
      <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-confirm/20 blur-3xl" />
      <div className="relative flex h-full flex-col">
        <div className="flex items-center gap-2.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-confirm shadow-lg shadow-confirm/20"><Video aria-hidden="true" className="h-5 w-5 text-white" /></span>
          <div><span className="block font-bold text-ink">MeetingRoom</span><span className="block text-[11px] text-ink-dim">企业视频协作</span></div>
        </div>
        <div className="my-auto py-10">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-link">Meeting workspace</p>
          <h2 className="mt-3 text-balance text-2xl font-bold leading-snug tracking-tight text-ink">一个账号，<br />掌控每一次协作</h2>
          <p className="mt-4 text-sm leading-6 text-ink-dim">从会议创建到录制归档，为你的团队提供清晰、安全的管理入口。</p>
          <ul className="mt-7 flex flex-col gap-4">
            {[
              [CalendarPlus, '创建会议并管理参会体验'],
              [FileVideo, '集中查找与归档会议录制'],
              [LayoutDashboard, '分级权限与系统统一管理'],
            ].map(([Icon, label]) => {
              const ItemIcon = Icon as typeof CalendarPlus;
              return <li key={label as string} className="flex items-center gap-3 text-sm text-ink-dim"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line/70 bg-panel/45 text-link"><ItemIcon aria-hidden="true" className="h-4 w-4" /></span>{label as string}</li>;
            })}
          </ul>
        </div>
        <div className="flex items-center gap-2 border-t border-line/60 pt-5 text-xs text-ink-dim"><Globe2 aria-hidden="true" className="h-4 w-4 text-success" />仅加入会议无需管理账号</div>
      </div>
    </aside>
  );
}

export function LoginForm({ onSuccess, heading = 'h1' }: { onSuccess?: () => void; heading?: 'h1' | 'h2' }) {
  const { login } = useAuth();
  const Heading = heading;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [capsLock, setCapsLock] = useState(false);
  const errorId = useId();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!username.trim() || !password) {
      setError('请输入用户名和密码');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await login(username.trim(), password);
      onSuccess?.();
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  function clearError() {
    if (error) setError('');
  }

  return (
    <form className="flex flex-col gap-5" onSubmit={submit} noValidate>
      <div>
        <div className="inline-flex items-center gap-2 rounded-full border border-confirm/30 bg-confirm/10 px-3 py-1 text-xs font-medium text-link"><ShieldCheck aria-hidden="true" className="h-3.5 w-3.5" />安全管理入口</div>
        <Heading className="mt-4 text-2xl font-bold tracking-tight text-ink">欢迎回来</Heading>
        <p className="mt-2 text-sm leading-6 text-ink-dim">登录管理控制台，继续你的会议与协作工作。</p>
      </div>
      <Field label="用户名">
        <span className="relative block">
          <UserRound aria-hidden="true" className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-ink-faint" />
          <input
            className={`${inputClass} pl-10`}
            value={username}
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={32}
            placeholder="请输入管理账号"
            disabled={busy}
            required
            aria-invalid={Boolean(error)}
            aria-describedby={error ? errorId : undefined}
            data-autofocus
            onChange={(event) => { setUsername(event.target.value); clearError(); }}
          />
        </span>
      </Field>
      <div className="flex flex-col gap-2">
        <Field label="密码">
          <span className="relative block">
            <LockKeyhole aria-hidden="true" className="pointer-events-none absolute left-3.5 top-3.5 z-10 h-4 w-4 text-ink-faint" />
            <PasswordInput
              className="pl-10"
              autoComplete="current-password"
              value={password}
              maxLength={128}
              placeholder="请输入账号密码"
              disabled={busy}
              required
              aria-invalid={Boolean(error)}
              aria-describedby={error ? errorId : undefined}
              onKeyDown={(event) => setCapsLock(event.getModifierState('CapsLock'))}
              onKeyUp={(event) => setCapsLock(event.getModifierState('CapsLock'))}
              onChange={(event) => { setPassword(event.target.value); clearError(); }}
            />
          </span>
        </Field>
        <div className="flex min-h-4 items-center justify-between gap-3 text-xs">
          <span className={capsLock ? 'text-warn-ink' : 'text-ink-faint'}>{capsLock ? '大写锁定已开启' : '支持密码管理器与粘贴'}</span>
          <span className="text-ink-faint">忘记密码请联系管理员</span>
        </div>
      </div>
      <div id={errorId}><ErrorText>{error}</ErrorText></div>
      <Button type="submit" variant="confirm" size="md" className="h-12 w-full" busy={busy} icon={<LogIn aria-hidden="true" className="h-4 w-4" />}>
        {busy ? '正在安全登录…' : '登录管理控制台'}
      </Button>
      <p className="flex items-start justify-center gap-1.5 text-center text-xs leading-5 text-ink-faint"><CheckCircle2 aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />登录会话仅保存在当前标签页，关闭标签页后清除</p>
    </form>
  );
}
