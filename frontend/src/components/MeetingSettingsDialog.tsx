import { KeyRound, Save, ShieldCheck, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { endMeeting, patchMeeting, resetMeetingPassword } from '../api/endpoints';
import type { Meeting, User } from '../api/types';
import { useAuth } from './AuthProvider';
import { HostAccountInput } from './HostAccountInput';
import { Button, CopyField, ErrorText, Field, Modal, inputClass } from './ui';
import { describeError } from '../lib/errors';
import { fromDateTimeLocal, toDateTimeLocal } from '../lib/format';

export function MeetingSettingsDialog({ meeting, users, open, onClose, onUpdated, onEnded }: { meeting: Meeting | null; users: User[]; open: boolean; onClose: () => void; onUpdated: (meeting: Meeting) => void; onEnded: (meeting: Meeting) => void }) {
  const { token: accessCode } = useAuth();
  const [title, setTitle] = useState('');
  const [hostUserId, setHostUserId] = useState('');
  const [screenShare, setScreenShare] = useState(true);
  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [recording, setRecording] = useState(true);
  const [description, setDescription] = useState('');
  const [scheduledStart, setScheduledStart] = useState('');
  const [scheduledEnd, setScheduledEnd] = useState('');
  const [reminderMinutes, setReminderMinutes] = useState(15);
  const [emailReminder, setEmailReminder] = useState(true);
  const [desktopReminder, setDesktopReminder] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);

  useEffect(() => {
    if (!meeting || !open) return;
    setTitle(meeting.title);
    setHostUserId('');
    setScreenShare(meeting.screen_share_enabled);
    setCameraEnabled(meeting.camera_enabled);
    setRecording(meeting.recording_enabled);
    setDescription(meeting.description);
    setScheduledStart(toDateTimeLocal(meeting.scheduled_start_at));
    setScheduledEnd(toDateTimeLocal(meeting.scheduled_end_at));
    setReminderMinutes(meeting.reminder_minutes[0] ?? 15);
    setEmailReminder(meeting.email_reminder);
    setDesktopReminder(meeting.desktop_reminder);
    setError('');
    setNewPassword('');
    setConfirmReset(false);
    setConfirmEnd(false);
  }, [meeting, open]);

  if (!meeting) return null;

  async function save() {
    if (!title.trim()) {
      setError('会议标题不能为空');
      return;
    }
    if (!scheduledStart || !scheduledEnd || new Date(scheduledEnd) <= new Date(scheduledStart)) {
      setError('会议结束时间必须晚于开始时间');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const updated = await patchMeeting(meeting!.meeting_code, '', {
        title: title.trim(),
        ...(hostUserId ? { host_user_id: hostUserId } : {}),
        screen_share_enabled: screenShare,
        camera_enabled: cameraEnabled,
        recording_enabled: recording,
        description: description.trim(),
        scheduled_start_at: fromDateTimeLocal(scheduledStart),
        scheduled_end_at: fromDateTimeLocal(scheduledEnd),
        reminder_minutes: [reminderMinutes],
        email_reminder: emailReminder,
        desktop_reminder: desktopReminder,
      }, accessCode);
      onUpdated(updated);
      onClose();
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword() {
    setBusy(true);
    setError('');
    try {
      const result = await resetMeetingPassword(meeting!.meeting_code, accessCode);
      setNewPassword(result.password);
      setConfirmReset(false);
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  async function closeMeeting() {
    setBusy(true);
    setError('');
    try {
      const ended = await endMeeting(meeting!.meeting_code, '', accessCode);
      onEnded(ended);
      onClose();
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} title={`会议设置 · ${meeting.meeting_code}`} onClose={() => { if (!busy) onClose(); }} footer={<><Button variant="subtle" disabled={busy} onClick={onClose}>取消</Button><Button variant="confirm" busy={busy} icon={<Save aria-hidden="true" className="h-4 w-4" />} onClick={() => void save()}>保存设置</Button></>}>
      <div className="flex flex-col gap-5">
        <Field label="会议标题"><input className={inputClass} value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} /></Field>
        <Field label="主持人账号" hint="留空则保持当前主持人"><HostAccountInput users={users} value={hostUserId} onChange={setHostUserId} placeholder="搜索并更换主持人账号" /></Field>
        <Field label="会议说明"><textarea className={`${inputClass} h-20 resize-none py-3`} maxLength={2000} value={description} onChange={(event) => setDescription(event.target.value)} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="开始时间"><input className={inputClass} type="datetime-local" value={scheduledStart} onChange={(event) => setScheduledStart(event.target.value)} /></Field>
          <Field label="结束时间" hint="不会自动关闭会议"><input className={inputClass} type="datetime-local" min={scheduledStart} value={scheduledEnd} onChange={(event) => setScheduledEnd(event.target.value)} /></Field>
        </div>
        <Field label="会议提醒" hint={meeting.recurrence !== 'none' ? '仅修改当前场次；周期规则保持不变' : '修改后将重排未发送的提醒'}><select className={inputClass} value={reminderMinutes} onChange={(event) => setReminderMinutes(Number(event.target.value))}><option value={0}>开始时</option><option value={5}>提前 5 分钟</option><option value={15}>提前 15 分钟</option><option value={30}>提前 30 分钟</option><option value={60}>提前 1 小时</option><option value={1440}>提前 1 天</option></select></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="共享权限" hint="主持人始终可以共享"><select className={inputClass} value={screenShare ? 'all' : 'host'} onChange={(event) => setScreenShare(event.target.value === 'all')}><option value="all">所有人共享</option><option value="host">仅主持人共享</option></select></Field>
          <Field label="摄像头权限" hint="新会议默认禁止"><select className={inputClass} value={cameraEnabled ? 'allow' : 'deny'} onChange={(event) => setCameraEnabled(event.target.value === 'allow')}><option value="deny">禁止开启</option><option value="allow">允许开启</option></select></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex min-h-12 items-center gap-3 rounded-xl border border-line bg-panel-2/40 px-4 text-sm text-ink"><input type="checkbox" className="h-4 w-4 accent-confirm" checked={recording} onChange={(event) => setRecording(event.target.checked)} />自动录制会议</label>
          <label className="flex min-h-12 items-center gap-3 rounded-xl border border-line bg-panel-2/40 px-4 text-sm text-ink"><input type="checkbox" className="h-4 w-4 accent-confirm" checked={emailReminder} onChange={(event) => setEmailReminder(event.target.checked)} />邮件提醒</label>
          <label className="flex min-h-12 items-center gap-3 rounded-xl border border-line bg-panel-2/40 px-4 text-sm text-ink"><input type="checkbox" className="h-4 w-4 accent-confirm" checked={desktopReminder} onChange={(event) => setDesktopReminder(event.target.checked)} />客户端提醒</label>
        </div>

        <section className="rounded-xl border border-line p-4">
          <div className="flex items-start gap-3"><KeyRound aria-hidden="true" className="mt-0.5 h-4 w-4 text-link" /><div className="min-w-0 flex-1"><h3 className="text-sm font-semibold text-ink">重置会议密码</h3><p className="mt-1 text-xs leading-5 text-ink-dim">生成新的 6 位密码，旧邀请密码将立即失效，已入会成员不受影响。</p></div></div>
          {newPassword ? <div className="mt-3"><CopyField label="新密码" value={newPassword} /></div> : confirmReset ? <div className="mt-3 flex flex-wrap items-center gap-2"><span className="text-xs text-warn-ink">确认使旧密码失效？</span><Button size="xs" variant="warn" busy={busy} onClick={() => void resetPassword()}>确认重置</Button><Button size="xs" variant="ghost" disabled={busy} onClick={() => setConfirmReset(false)}>取消</Button></div> : <Button size="xs" variant="subtle" className="mt-3" disabled={busy} onClick={() => setConfirmReset(true)}>生成新密码</Button>}
        </section>

        <section className="rounded-xl border border-danger/25 bg-danger/5 p-4">
          <div className="flex items-start gap-3"><Trash2 aria-hidden="true" className="mt-0.5 h-4 w-4 text-danger-soft" /><div><h3 className="text-sm font-semibold text-ink">关闭会议</h3><p className="mt-1 text-xs leading-5 text-ink-dim">所有成员将被移出，进行中的录制会停止并保存。此操作不能撤销。</p></div></div>
          {confirmEnd ? <div className="mt-3 flex flex-wrap gap-2"><Button size="xs" variant="danger" busy={busy} onClick={() => void closeMeeting()}>确认关闭会议</Button><Button size="xs" variant="ghost" disabled={busy} onClick={() => setConfirmEnd(false)}>取消</Button></div> : <Button size="xs" variant="danger" className="mt-3" disabled={busy} onClick={() => setConfirmEnd(true)}>关闭会议</Button>}
        </section>
        <ErrorText>{error}</ErrorText>
        <p className="flex items-start gap-2 text-xs leading-5 text-ink-faint"><ShieldCheck aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />更换主持人账号后，新账号可在原主持人离线时接管会议；在线主持人的立即转让请在会议内操作。</p>
      </div>
    </Modal>
  );
}
