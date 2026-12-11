import { Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import { describeError } from '../lib/errors';
import { useAuth } from './AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { Button, ErrorText, Field, Modal, inputClass } from './ui';

export function ProfileDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user, updateProfile } = useAuth();
  const { t } = useI18n();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !user) return;
    setDisplayName(user.display_name);
    setEmail(user.email);
    setPhone(user.phone);
    setError('');
  }, [open, user]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!displayName.trim()) {
      setError(t('姓名不能为空'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await updateProfile({ display_name: displayName.trim(), email: email.trim(), phone: phone.trim() });
      onClose();
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} title={t('个人信息')} onClose={() => { if (!busy) onClose(); }} footer={<><Button variant="subtle" disabled={busy} onClick={onClose}>{t('取消')}</Button><Button variant="confirm" type="submit" form="profile-form" busy={busy} icon={<Save aria-hidden="true" className="h-4 w-4" />}>{t('保存')}</Button></>}>
      <form id="profile-form" className="flex flex-col gap-4" onSubmit={save} noValidate>
        <Field label={t('姓名')}><input className={inputClass} value={displayName} maxLength={100} autoComplete="name" required onChange={(event) => setDisplayName(event.target.value)} /></Field>
        <Field label={t('邮箱')} hint={t('用于邮件提醒和邮箱验证码登录')}><input className={inputClass} type="email" value={email} maxLength={320} autoComplete="email" placeholder="name@company.com" onChange={(event) => setEmail(event.target.value)} /></Field>
        <Field label={t('手机号')} hint={t('选填，短信功能暂未启用')}><input className={inputClass} type="tel" value={phone} maxLength={32} autoComplete="tel" placeholder="+86 13800138000" onChange={(event) => setPhone(event.target.value)} /></Field>
        <ErrorText>{error}</ErrorText>
      </form>
    </Modal>
  );
}
