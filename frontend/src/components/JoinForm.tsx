import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Field, PasswordInput, inputClass } from './ui';
import { isMeetingCode } from '../lib/format';
import { getLastDisplayName, setLastDisplayName } from '../lib/storage';

type JoinErrors = { code?: string; name?: string };

export function JoinForm() {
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
    if (!isMeetingCode(normalizedCode)) next.code = '请输入 9 位数字会议号';
    if (!normalizedName) next.name = '请输入姓名';
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setLastDisplayName(normalizedName);
    navigate(`/m/${normalizedCode}`, { state: { password, displayName: normalizedName } });
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
      <h1 className="sr-only">加入会议</h1>
      <div className="flex flex-col gap-1.5">
        <Field label="会议号">
          <input
            className={`${inputClass} h-12 bg-panel font-mono text-base tracking-[0.18em]`}
            value={code}
            inputMode="numeric"
            autoComplete="off"
            maxLength={9}
            placeholder="9 位数字"
            required
            data-autofocus
            aria-invalid={Boolean(errors.code)}
            aria-describedby={errors.code ? 'join-code-error' : undefined}
            onChange={(event) => { setCode(event.target.value.replace(/[^\d]/g, '')); setErrors((current) => ({ ...current, code: undefined })); }}
          />
        </Field>
        {errors.code ? <p id="join-code-error" role="alert" className="text-sm text-danger-soft">{errors.code}</p> : null}
      </div>
      <Field label="会议密码">
        <PasswordInput
          className="h-12 bg-panel text-[15px]"
          autoComplete="current-password"
          value={password}
          maxLength={32}
          placeholder="无密码可留空"
          onChange={(event) => setPassword(event.target.value)}
        />
      </Field>
      <div className="flex flex-col gap-1.5">
        <Field label="姓名">
          <input
            className={`${inputClass} h-12 bg-panel text-[15px]`}
            value={displayName}
            maxLength={100}
            autoComplete="name"
            placeholder="姓名"
            required
            aria-invalid={Boolean(errors.name)}
            aria-describedby={errors.name ? 'join-name-error' : undefined}
            onChange={(event) => { setDisplayName(event.target.value); setErrors((current) => ({ ...current, name: undefined })); }}
          />
        </Field>
        {errors.name ? <p id="join-name-error" role="alert" className="text-sm text-danger-soft">{errors.name}</p> : null}
      </div>
      <Button type="submit" variant="confirm" size="md" className="mt-1 h-12 w-full">加入会议</Button>
    </form>
  );
}
