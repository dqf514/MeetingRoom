import { useEffect, useState } from 'react';
import { describeError } from '../lib/errors';
import { useAuth } from './AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { Button, ErrorText, Field, Modal, PasswordInput } from './ui';

export function AuthDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user, changePassword } = useAuth();
  const { t } = useI18n();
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

  if (!user) return null;

  return (
    <Modal open={open} title={t('修改密码')} onClose={onClose} width="max-w-md" bodyClassName="p-5 sm:p-6">
      <form className="flex flex-col gap-4" onSubmit={submit}>
        <Field label={t('当前密码')}><PasswordInput autoComplete="current-password" value={currentPassword} required data-autofocus onChange={(event) => setCurrentPassword(event.target.value)} /></Field>
        <Field label={t('新密码')} hint={t('至少 8 位')}><PasswordInput autoComplete="new-password" minLength={8} maxLength={128} value={newPassword} required onChange={(event) => setNewPassword(event.target.value)} /></Field>
        <ErrorText>{error}</ErrorText>
        <div className="flex flex-col-reverse gap-2 border-t border-line/70 pt-4 sm:flex-row sm:justify-end">
          <Button variant="subtle" onClick={onClose} disabled={busy}>{t('取消')}</Button>
          <Button type="submit" variant="confirm" busy={busy}>{t('保存')}</Button>
        </div>
      </form>
    </Modal>
  );
}
