import { Link2, Mail, Send, X } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import { listUserOptions, sendMeetingInvitations } from '../api/endpoints';
import type { Meeting, User } from '../api/types';
import { useAuth } from '../components/AuthProvider';
import { ParticipantPicker } from '../components/ParticipantPicker';
import { Button, CopyButton, CopyField, ErrorText, Field, Loading, Modal, inputClass } from '../components/ui';
import { useI18n } from '../i18n/I18nProvider';
import { describeError } from '../lib/errors';

type Props = {
  open: boolean;
  onClose: () => void;
  code: string;
  meeting: Meeting;
  invitationUrl: string;
  invitationPassword: string;
  invitationText: string;
};

function parseEmails(raw: string): string[] | null {
  const emails = raw.split(/[,，]/).map((email) => email.trim().toLowerCase()).filter(Boolean);
  return emails.length && emails.every((email) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) ? emails : null;
}

export function InviteDialog({ open, onClose, code, meeting, invitationUrl, invitationPassword, invitationText }: Props) {
  const { token: accessCode, user } = useAuth();
  const { t } = useI18n();
  const [tab, setTab] = useState<'link' | 'email'>('link');
  const [users, setUsers] = useState<User[]>([]);
  const [usersLoaded, setUsersLoaded] = useState(false);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [participantUserIds, setParticipantUserIds] = useState<string[]>([]);
  const [externalEmail, setExternalEmail] = useState('');
  const [externalEmails, setExternalEmails] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const linkPanelId = useId();
  const emailPanelId = useId();

  useEffect(() => {
    if (!open) return;
    setTab('link');
    setError('');
    setSuccess('');
  }, [open]);

  useEffect(() => {
    if (!open || tab !== 'email' || !accessCode || usersLoaded) return;
    setLoadingUsers(true);
    void listUserOptions(accessCode)
      .then((page) => setUsers(page.items))
      .catch((requestError) => setError(describeError(requestError)))
      .finally(() => {
        setUsersLoaded(true);
        setLoadingUsers(false);
      });
  }, [open, tab, accessCode, usersLoaded]);

  const contacts = useMemo(() => users.filter((account) => account.active && account.email && account.id !== user?.id), [users, user?.id]);

  function addExternalEmail(raw = externalEmail): boolean {
    const emails = parseEmails(raw);
    if (!emails) {
      setError(t('请输入有效邮箱，多个邮箱可用中文或英文逗号分隔'));
      return false;
    }
    setExternalEmails((current) => [...new Set([...current, ...emails])]);
    setExternalEmail('');
    setError('');
    setSuccess('');
    return true;
  }

  function changeExternalEmail(value: string) {
    if (!/[,，]$/.test(value)) {
      setExternalEmail(value);
      return;
    }
    const completed = value.slice(0, -1);
    if (!completed.trim() || addExternalEmail(completed)) setExternalEmail('');
  }

  async function sendInvitations() {
    let emails = externalEmails;
    if (externalEmail.trim()) {
      const pending = parseEmails(externalEmail);
      if (!pending) {
        setError(t('请输入有效邮箱，多个邮箱可用中文或英文逗号分隔'));
        return;
      }
      emails = [...new Set([...emails, ...pending])];
    }
    if (!participantUserIds.length && !emails.length) {
      setError(t('请选择内部参会人或输入外部参会邮箱'));
      return;
    }
    setSending(true);
    setError('');
    setSuccess('');
    try {
      const result = await sendMeetingInvitations(code, accessCode, { participant_user_ids: participantUserIds, external_emails: emails });
      setSuccess(result.invited_count ? t('已提交 {count} 封邀请邮件', { count: result.invited_count }) : t('所选参会人已在邀请名单中'));
      setParticipantUserIds([]);
      setExternalEmails([]);
      setExternalEmail('');
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setSending(false);
    }
  }

  const emailFooter = accessCode ? <><Button variant="subtle" onClick={onClose}>{t('取消')}</Button><Button variant="confirm" busy={sending} disabled={loadingUsers} icon={<Send aria-hidden="true" className="h-4 w-4" />} onClick={() => void sendInvitations()}>{t('发送邀请')}</Button></> : <Button variant="subtle" onClick={onClose}>{t('关闭')}</Button>;

  return (
    <Modal open={open} title={t('邀请加入会议')} width="max-w-2xl" onClose={onClose} footer={tab === 'link' ? <CopyButton value={invitationText} label={t('复制完整邀请')} /> : emailFooter}>
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-panel-2 p-1" role="tablist" aria-label={t('邀请方式')}>
        <button type="button" role="tab" id={`${linkPanelId}-tab`} aria-selected={tab === 'link'} aria-controls={linkPanelId} className={`flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium outline-none transition focus-visible:ring-2 focus-visible:ring-focus ${tab === 'link' ? 'bg-panel text-link shadow-sm' : 'text-ink-dim hover:text-ink'}`} onClick={() => { setTab('link'); setError(''); setSuccess(''); }}><Link2 aria-hidden="true" className="h-4 w-4" />{t('邀请链接')}</button>
        <button type="button" role="tab" id={`${emailPanelId}-tab`} aria-selected={tab === 'email'} aria-controls={emailPanelId} className={`flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-lg px-3 text-sm font-medium outline-none transition focus-visible:ring-2 focus-visible:ring-focus ${tab === 'email' ? 'bg-panel text-link shadow-sm' : 'text-ink-dim hover:text-ink'}`} onClick={() => { setTab('email'); setError(''); setSuccess(''); }}><Mail aria-hidden="true" className="h-4 w-4" />{t('邮件邀请')}</button>
      </div>

      {tab === 'link' ? <div id={linkPanelId} role="tabpanel" aria-labelledby={`${linkPanelId}-tab`} className="mt-5 flex flex-col gap-4">
        <p className="text-sm leading-6 text-ink-dim">{t('将以下信息发送给参会者，他们无需登录即可加入会议。')}</p>
        <div className="grid gap-3 sm:grid-cols-2"><CopyField label={t('会议号')} value={code} /><CopyField label={t('快速链接')} value={invitationUrl} mono={false} /></div>
        {meeting.password_required ? invitationPassword ? <CopyField label={t('会议密码')} value={invitationPassword} /> : <p className="rounded-xl border border-warn/30 bg-warn/10 p-3 text-xs leading-5 text-warn-ink">{t('当前浏览器未保存会议密码，请在控制台会议设置中重置后分享新密码。')}</p> : <p className="rounded-xl border border-go/30 bg-go/10 p-3 text-xs text-success">{t('本次会议无需密码')}</p>}
        <label className="flex flex-col gap-2"><span className="text-sm font-medium text-ink-dim">{t('完整会议信息')}</span><textarea readOnly className="min-h-40 w-full resize-none rounded-xl border border-line bg-bg p-3 text-sm leading-6 text-ink outline-none focus:border-focus" value={invitationText} onFocus={(event) => event.currentTarget.select()} aria-label={t('完整会议信息')} /></label>
      </div> : <div id={emailPanelId} role="tabpanel" aria-labelledby={`${emailPanelId}-tab`} className="mt-5 flex flex-col gap-4">
        {!accessCode ? <div className="rounded-xl border border-line bg-panel-2/40 p-5 text-center"><Mail aria-hidden="true" className="mx-auto h-6 w-6 text-ink-faint" /><h3 className="mt-3 text-sm font-semibold text-ink">{t('只有登录用户才能使用邮件邀请')}</h3><p className="mt-1 text-sm leading-6 text-ink-dim">{t('你仍可通过邀请链接分享会议，无需登录即可入会。')}</p></div> : <>
          <p className="text-sm leading-6 text-ink-dim">{t('邀请邮件将包含会议链接、时间及密码（如有），并显示你的姓名。')}</p>
          {loadingUsers ? <Loading label={t('正在加载通讯录…')} /> : <>
            <Field label={t('内部参会人')} hint={t('{count} 人已选', { count: participantUserIds.length })}><ParticipantPicker users={contacts} value={participantUserIds} onChange={(value) => { setParticipantUserIds(value); setSuccess(''); }} /></Field>
            <p className="-mt-2 text-xs text-ink-faint">{t('通讯录仅显示已配置邮箱的其他用户')}</p>
            <Field label={t('外部参会邮箱')} hint={t('回车或逗号确认')}>
              <div className="flex min-h-12 flex-wrap items-center gap-1.5 rounded-xl border border-line bg-panel px-2.5 py-1.5 transition focus-within:border-focus focus-within:ring-2 focus-within:ring-focus/15">
                {externalEmails.map((email) => <span key={email} className="inline-flex h-8 max-w-full items-center gap-0.5 rounded-lg bg-confirm/8 pl-2.5 pr-1 text-xs font-medium text-link"><span className="truncate">{email}</span><button type="button" className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-confirm/10" aria-label={t('移除 {name}', { name: email })} onClick={() => setExternalEmails((current) => current.filter((item) => item !== email))}><X aria-hidden="true" className="h-3.5 w-3.5" /></button></span>)}
                <input className={`${inputClass} h-9 min-w-[190px] flex-1 border-0 bg-transparent px-1 shadow-none focus:ring-0`} value={externalEmail} autoComplete="off" placeholder={externalEmails.length ? t('继续输入邮箱') : t('输入邮箱，多个邮箱用逗号分隔')} onChange={(event) => changeExternalEmail(event.target.value)} onBlur={() => { if (externalEmail.trim()) addExternalEmail(); }} onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ',' || event.key === '，') {
                    event.preventDefault();
                    if (externalEmail.trim()) addExternalEmail();
                  }
                  if (event.key === 'Backspace' && !externalEmail && externalEmails.length) setExternalEmails((current) => current.slice(0, -1));
                }} />
              </div>
            </Field>
          </>}
        </>}
        {error ? <ErrorText>{error}</ErrorText> : null}
        {success ? <p role="status" className="rounded-xl border border-go/30 bg-go/10 p-3 text-sm text-success">{success}</p> : null}
      </div>}
    </Modal>
  );
}
