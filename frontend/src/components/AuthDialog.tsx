import { KeyRound, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { describeError } from '../lib/errors';
import { useAuth } from './AuthProvider';
import { AuthBrandPanel, LoginForm } from './LoginForm';
import { Badge, Button, ErrorText, Field, Modal, PasswordInput } from './ui';

export function AuthDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user, changePassword } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setCurrentPassword('');
    setNewPassword('');
    setError('');
  }, [open]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!user) return;
    setBusy(true);
    setError('');
    try {
      await changePassword(currentPassword, newPassword);
      onClose();
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      title={user ? '账号与密码' : '登录 MeetingRoom'}
      onClose={onClose}
      width={user ? 'max-w-lg' : 'max-w-4xl'}
      bodyClassName={user ? 'p-5 text-sm leading-relaxed text-ink-dim sm:p-6' : 'p-0'}
    >
      {user ? (
        <form className="flex flex-col gap-4" onSubmit={submit}>
          <div className="flex items-center gap-3 rounded-xl border border-line/70 bg-panel-2/60 p-3.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-confirm/15 text-link"><ShieldCheck aria-hidden="true" className="h-5 w-5" /></span>
            <div className="min-w-0 flex-1"><p className="truncate font-medium text-ink">{user.display_name}</p><p className="text-xs text-ink-dim">@{user.username}</p></div>
            <Badge tone={user.role === 'admin' ? 'info' : 'muted'}>{user.role === 'admin' ? '高级管理员' : '会议管理员'}</Badge>
          </div>
          {user.must_change_password ? <p className="rounded-xl border border-warn/30 bg-warn/10 p-3 text-xs leading-5 text-warn-ink">当前密码由管理员设置，建议立即修改为仅本人知晓的新密码。</p> : null}
          <Field label="当前密码"><PasswordInput autoComplete="current-password" value={currentPassword} required data-autofocus onChange={(event) => setCurrentPassword(event.target.value)} /></Field>
          <Field label="新密码" hint="至少 8 位"><PasswordInput autoComplete="new-password" minLength={8} maxLength={128} value={newPassword} required onChange={(event) => setNewPassword(event.target.value)} /></Field>
          <ErrorText>{error}</ErrorText>
          <div className="flex flex-col-reverse gap-2 border-t border-line/70 pt-4 sm:flex-row sm:justify-end">
            <Button variant="subtle" onClick={onClose} disabled={busy}>取消</Button>
            <Button type="submit" variant="confirm" busy={busy} icon={<KeyRound aria-hidden="true" className="h-4 w-4" />}>保存新密码</Button>
          </div>
        </form>
      ) : (
        <div className="grid md:grid-cols-[0.92fr_1.08fr]">
          <AuthBrandPanel className="hidden md:block" />
          <div className="p-6 sm:p-8"><LoginForm heading="h2" onSuccess={onClose} /></div>
        </div>
      )}
    </Modal>
  );
}
