import { Save, Trash2, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { describeError } from '../lib/errors';
import { useI18n } from '../i18n/I18nProvider';
import { AvatarCropper } from './AvatarCropper';
import { useAuth } from './AuthProvider';
import { Button, ErrorText, Field, Modal, inputClass } from './ui';
import { UserAvatar } from './UserAvatar';

export function ProfileDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { user, updateProfile, updateAvatar } = useAuth();
  const { t } = useI18n();
  const fileRef = useRef<HTMLInputElement>(null);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [cropSource, setCropSource] = useState('');
  const [croppedAvatar, setCroppedAvatar] = useState('');
  const [removeAvatar, setRemoveAvatar] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !user) return;
    setDisplayName(user.display_name);
    setEmail(user.email);
    setPhone(user.phone);
    setCropSource('');
    setCroppedAvatar('');
    setRemoveAvatar(false);
    setError('');
  }, [open, user]);

  function selectFile(file: File | undefined) {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError(t('头像仅支持 PNG、JPEG 或 WebP 格式'));
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      setError(t('原始头像图片不能超过 8 MB'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setCropSource(String(reader.result || ''));
      setCroppedAvatar('');
      setRemoveAvatar(false);
      setError('');
    };
    reader.onerror = () => setError(t('无法读取头像图片'));
    reader.readAsDataURL(file);
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!displayName.trim()) {
      setError(t('姓名不能为空'));
      return;
    }
    if (cropSource && !croppedAvatar) {
      setError(t('头像仍在加载，请稍候'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      await updateProfile({ display_name: displayName.trim(), email: email.trim(), phone: phone.trim() });
      if (croppedAvatar) await updateAvatar(croppedAvatar);
      else if (removeAvatar) await updateAvatar(null);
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
        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-medium text-ink-dim">{t('个人头像')}</h3>
          {cropSource ? <AvatarCropper source={cropSource} onCrop={setCroppedAvatar} onError={() => { setCropSource(''); setError(t('无法读取头像图片')); }} /> : <div className="flex items-center gap-4"><UserAvatar name={user?.display_name || ''} src={removeAvatar ? '' : user?.avatar_url} className="h-20 w-20 text-2xl" /><div className="flex flex-wrap gap-2"><Button size="sm" icon={<Upload aria-hidden="true" className="h-4 w-4" />} onClick={() => fileRef.current?.click()}>{user?.avatar_url && !removeAvatar ? t('更换头像') : t('上传头像')}</Button>{user?.avatar_url && !removeAvatar ? <Button size="sm" variant="ghost" icon={<Trash2 aria-hidden="true" className="h-4 w-4" />} onClick={() => { setRemoveAvatar(true); setCroppedAvatar(''); }}>{t('移除头像')}</Button> : null}</div></div>}
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(event) => { selectFile(event.target.files?.[0]); event.target.value = ''; }} />
          {cropSource ? <Button size="sm" variant="ghost" className="self-start" icon={<Upload aria-hidden="true" className="h-4 w-4" />} onClick={() => fileRef.current?.click()}>{t('重新选择图片')}</Button> : <p className="text-xs leading-5 text-ink-faint">{t('支持 PNG、JPEG、WebP，上传后可拖动框选并缩放')}</p>}
        </section>
        <Field label={t('姓名')}><input className={inputClass} value={displayName} maxLength={100} autoComplete="name" required onChange={(event) => setDisplayName(event.target.value)} /></Field>
        <Field label={t('邮箱')} hint={t('用于邮件提醒和邮箱验证码登录')}><input className={inputClass} type="email" value={email} maxLength={320} autoComplete="email" placeholder="name@company.com" onChange={(event) => setEmail(event.target.value)} /></Field>
        <Field label={t('手机号')} hint={t('选填，短信功能暂未启用')}><input className={inputClass} type="tel" value={phone} maxLength={32} autoComplete="tel" placeholder="+86 13800138000" onChange={(event) => setPhone(event.target.value)} /></Field>
        <ErrorText>{error}</ErrorText>
      </form>
    </Modal>
  );
}
