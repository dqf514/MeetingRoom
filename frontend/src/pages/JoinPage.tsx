import { ArrowLeft, ArrowRight, CheckCircle2, Globe2, KeyRound, Link2, ShieldCheck, UserRound, Video } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { usePageTitle } from '../components/PageTitle';
import { Button, Field, PasswordInput, inputClass } from '../components/ui';
import { isMeetingCode } from '../lib/format';
import { getLastDisplayName, setLastDisplayName } from '../lib/storage';

type JoinErrors = { code?: string; password?: string; name?: string };

export default function JoinPage() {
  usePageTitle('加入会议');
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState(() => getLastDisplayName());
  const [errors, setErrors] = useState<JoinErrors>({});

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const next: JoinErrors = {};
    const normalizedCode = code.trim();
    const normalizedName = displayName.trim();
    if (!isMeetingCode(normalizedCode)) next.code = '请输入主持人分享的 9 位数字会议号';
    if (!normalizedName) next.name = '请输入你的显示名称';
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setLastDisplayName(normalizedName);
    navigate(`/m/${normalizedCode}`, { state: { password, displayName: normalizedName } });
  }

  return (
    <div className="page-shell min-h-full items-center justify-center py-8 sm:py-12">
      <div className="w-full max-w-5xl">
        <div className="grid overflow-hidden rounded-3xl border border-line bg-panel shadow-2xl shadow-black/20 md:grid-cols-[0.92fr_1.08fr]">
          <aside className="relative hidden overflow-hidden bg-go/10 p-8 md:block lg:p-10">
            <div aria-hidden="true" className="pointer-events-none absolute -left-24 -top-24 h-72 w-72 rounded-full bg-go/10 blur-3xl" />
            <div className="relative flex h-full flex-col">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-go/15 text-success"><Video aria-hidden="true" className="h-6 w-6" /></span>
              <div className="my-auto py-10">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-success">Guest access</p>
                <h2 className="mt-3 text-2xl font-bold leading-snug tracking-tight text-ink">与他人相见，<br />只差一个邀请</h2>
                <p className="mt-4 text-sm leading-6 text-ink-dim">无需注册、无需下载。使用主持人分享的会议信息，即可在浏览器中安全加入。</p>
                <ol className="mt-8 flex flex-col gap-5">
                  {[
                    [Link2, '填写邀请信息', '会议号由主持人提供，密码按会议设置填写'],
                    [Globe2, '建立安全连接', '通过浏览器连接实时媒体服务'],
                    [CheckCircle2, '开始沟通协作', '会中按需开启麦克风与摄像头'],
                  ].map(([Icon, title, description], index) => {
                    const StepIcon = Icon as typeof Link2;
                    return <li key={title as string} className="flex gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line/70 bg-panel/45 text-success"><StepIcon aria-hidden="true" className="h-4 w-4" /></span><div><h3 className="text-sm font-semibold text-ink">{index + 1}. {title as string}</h3><p className="mt-1 text-xs leading-5 text-ink-dim">{description as string}</p></div></li>;
                  })}
                </ol>
              </div>
              <p className="flex items-center gap-2 border-t border-line/60 pt-5 text-xs text-ink-dim"><ShieldCheck aria-hidden="true" className="h-4 w-4 text-success" />公开入会与会议管理权限相互独立</p>
            </div>
          </aside>
          <div className="p-6 sm:p-9 lg:p-11">
            <div className="mb-7">
              <div className="inline-flex items-center gap-2 rounded-full border border-go/30 bg-go/10 px-3 py-1 text-xs font-medium text-success"><Globe2 aria-hidden="true" className="h-3.5 w-3.5" />访客入会 · 无需登录</div>
              <h1 className="mt-4 text-2xl font-bold tracking-tight text-ink">加入视频会议</h1>
              <p className="mt-2 text-sm leading-6 text-ink-dim">填写邀请信息，下一步将安全连接会议。</p>
            </div>
            <form className="flex flex-col gap-5" onSubmit={submit} noValidate>
              <Field label="会议号" hint="9 位数字">
                <input
                  className={`${inputClass} h-12 font-mono text-base tracking-[0.2em]`}
                  value={code}
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={9}
                  placeholder="000 000 000"
                  required
                  data-autofocus
                  aria-invalid={Boolean(errors.code)}
                  aria-describedby={errors.code ? 'join-code-error' : undefined}
                  onChange={(event) => { setCode(event.target.value.replace(/[^\d]/g, '')); setErrors((current) => ({ ...current, code: undefined })); }}
                />
              </Field>
              {errors.code ? <p id="join-code-error" role="alert" className="-mt-3 text-sm text-danger-soft">{errors.code}</p> : null}
              <Field label="会议密码" hint="免密码会议可留空">
                <PasswordInput
                  className="h-12"
                  autoComplete="current-password"
                  value={password}
                  maxLength={32}
                  placeholder="如会议设置了密码，请输入"
                  aria-invalid={Boolean(errors.password)}
                  aria-describedby={errors.password ? 'join-password-error' : undefined}
                  onChange={(event) => { setPassword(event.target.value); setErrors((current) => ({ ...current, password: undefined })); }}
                />
              </Field>
              {errors.password ? <p id="join-password-error" role="alert" className="-mt-3 text-sm text-danger-soft">{errors.password}</p> : null}
              <Field label="你的姓名" hint="其他参会者可见">
                <span className="relative block">
                  <UserRound aria-hidden="true" className="pointer-events-none absolute left-3.5 top-4 h-4 w-4 text-ink-faint" />
                  <input
                    className={`${inputClass} h-12 pl-10`}
                    value={displayName}
                    maxLength={100}
                    autoComplete="name"
                    placeholder="请输入显示名称"
                    required
                    aria-invalid={Boolean(errors.name)}
                    aria-describedby={errors.name ? 'join-name-error' : undefined}
                    onChange={(event) => { setDisplayName(event.target.value); setErrors((current) => ({ ...current, name: undefined })); }}
                  />
                </span>
              </Field>
              {errors.name ? <p id="join-name-error" role="alert" className="-mt-3 text-sm text-danger-soft">{errors.name}</p> : null}
              <Button type="submit" variant="confirm" size="md" className="mt-1 h-12 w-full" icon={<ArrowRight aria-hidden="true" className="h-4 w-4" />}>继续加入会议</Button>
            </form>
            <p className="mt-5 flex items-start gap-2 text-xs leading-5 text-ink-faint"><KeyRound aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />会议密码仅用于本次入会验证，请勿分享给无关人员。</p>
          </div>
        </div>
        <div className="mt-5 flex flex-col items-center justify-between gap-3 text-sm sm:flex-row">
          <Link to="/" className="text-link inline-flex min-h-11 items-center gap-2"><ArrowLeft aria-hidden="true" className="h-4 w-4" />返回产品首页</Link>
          <Link to="/console" className="text-link inline-flex min-h-11 items-center gap-2">需要创建会议？前往控制台<ArrowRight aria-hidden="true" className="h-4 w-4" /></Link>
        </div>
      </div>
    </div>
  );
}
