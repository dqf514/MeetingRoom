import { ArrowRight, CalendarPlus, CheckCircle2, RefreshCw, Video, X, Zap } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { createMeeting, listMeetings, listUserOptions } from '../api/endpoints';
import type { Meeting, MeetingCreated, User } from '../api/types';
import { useAuth } from '../components/AuthProvider';
import { HostAccountInput } from '../components/HostAccountInput';
import { MeetingSettingsDialog } from '../components/MeetingSettingsDialog';
import { PageHeader } from '../components/PageHeader';
import { ParticipantPicker } from '../components/ParticipantPicker';
import { usePageTitle } from '../components/PageTitle';
import {
  Badge,
  Button,
  CopyButton,
  CopyField,
  EmptyHint,
  ErrorText,
  Field,
  Loading,
  Modal,
  Panel,
  inputClass,
  tableClass,
  tdClass,
  thClass,
} from '../components/ui';
import { describeError } from '../lib/errors';
import { addMinutesToLocal, defaultMeetingStart, formatDateTime, fromDateTimeLocal, todayISO } from '../lib/format';
import { meetingStatusMeta } from '../lib/status';
import { setHostToken, setKnownPassword, setLastDisplayName } from '../lib/storage';
import { useI18n } from '../i18n/I18nProvider';

const createInputClass = `${inputClass} create-meeting-input h-12 bg-panel text-[15px]`;

function requestKey(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function MeetingSwitch({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <div className={`flex min-h-14 items-center gap-3 rounded-xl border px-3.5 py-2 transition-colors ${checked ? 'border-confirm/25 bg-confirm/5' : 'border-line/80 bg-panel-2/35'}`}>
      <span className="min-w-0 flex-1 text-sm font-medium text-ink">{label}</span>
      <button type="button" role="switch" aria-label={label} aria-checked={checked} className="flex h-11 w-14 shrink-0 cursor-pointer items-center justify-center rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-focus" onClick={onChange}>
        <span className={`relative h-7 w-12 rounded-full transition-colors ${checked ? 'bg-confirm' : 'bg-line'}`}><span className={`absolute left-0 top-1 h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${checked ? 'translate-x-6' : 'translate-x-1'}`} /></span>
      </button>
    </div>
  );
}

export default function DashboardPage() {
  usePageTitle('会议控制台');
  const navigate = useNavigate();
  const { token: accessCode, user } = useAuth();
  const { t } = useI18n();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [hostUserId, setHostUserId] = useState('');
  const [users, setUsers] = useState<User[]>([]);
  const [participantUserIds, setParticipantUserIds] = useState<string[]>([]);
  const [externalEmail, setExternalEmail] = useState('');
  const [externalEmails, setExternalEmails] = useState<string[]>([]);
  const [maxParticipants, setMaxParticipants] = useState('');
  const [passwordRequired, setPasswordRequired] = useState(true);
  const [recordingEnabled, setRecordingEnabled] = useState(false);
  const [scheduledStart, setScheduledStart] = useState(() => defaultMeetingStart());
  const [scheduledEnd, setScheduledEnd] = useState(() => addMinutesToLocal(defaultMeetingStart(), 60));
  const [recurrence, setRecurrence] = useState<Meeting['recurrence']>('none');
  const [recurrenceUntil, setRecurrenceUntil] = useState(() => todayISO(90));
  const [reminderMinutes, setReminderMinutes] = useState(15);
  const [emailReminder, setEmailReminder] = useState(true);
  const [desktopReminder, setDesktopReminder] = useState(true);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [created, setCreated] = useState<MeetingCreated | null>(null);
  const [editingMeeting, setEditingMeeting] = useState<Meeting | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickTitle, setQuickTitle] = useState('');
  const [quickPasswordRequired, setQuickPasswordRequired] = useState(true);
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickError, setQuickError] = useState('');
  const quickKey = useRef<string | null>(null);
  const createKey = useRef<string | null>(null);
  const [recent, setRecent] = useState<Meeting[]>([]);
  const [recentLoading, setRecentLoading] = useState(false);
  const [recentError, setRecentError] = useState('');

  useEffect(() => {
    if (user) setHostUserId(user.id);
  }, [user]);

  useEffect(() => {
    if (!accessCode) return;
    void listUserOptions(accessCode).then((page) => setUsers(page.items)).catch((error) => setCreateError(describeError(error)));
  }, [accessCode]);

  function addExternalEmail(raw = externalEmail): boolean {
    const emails = raw.split(/[,，]/).map((email) => email.trim().toLowerCase()).filter(Boolean);
    if (!emails.length || emails.some((email) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))) {
      setCreateError('请输入有效邮箱，多个邮箱可用中文或英文逗号分隔');
      return false;
    }
    setExternalEmails((current) => [...new Set([...current, ...emails])]);
    setExternalEmail('');
    setCreateError('');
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

  function openQuickMeeting() {
    const name = user?.display_name.trim() || user?.username || '我';
    setQuickTitle(t('{name}的快速会议', { name }));
    setQuickPasswordRequired(true);
    setQuickError('');
    quickKey.current = null;
    setQuickOpen(true);
  }

  async function createQuickMeeting(event: React.FormEvent) {
    event.preventDefault();
    if (!quickTitle.trim() || !user) {
      setQuickError('请输入会议名称');
      return;
    }
    setQuickBusy(true);
    setQuickError('');
    const idempotencyKey = quickKey.current ?? requestKey();
    quickKey.current = idempotencyKey;
    try {
      const result = await createMeeting(accessCode, {
        title: quickTitle.trim(),
        host_user_id: user.id,
        password_required: quickPasswordRequired,
        recording_enabled: false,
      }, idempotencyKey);
      setHostToken(result.meeting_code, result.host_token);
      if (result.password) setKnownPassword(result.meeting_code, result.password);
      const displayName = user.display_name.trim() || user.username;
      setLastDisplayName(displayName);
      quickKey.current = null;
      setQuickOpen(false);
      navigate(`/m/${result.meeting_code}`, { state: { password: result.password, displayName } });
    } catch (requestError) {
      setQuickError(describeError(requestError));
    } finally {
      setQuickBusy(false);
    }
  }

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle || !hostUserId) {
      setCreateError('请填写会议标题并选择主持人');
      return;
    }
    const max = Number.parseInt(maxParticipants, 10);
    if (maxParticipants.trim() && (Number.isNaN(max) || max < 2 || max > 500)) {
      setCreateError('最大参会人数需为 2–500 之间的整数');
      return;
    }
    if (!scheduledStart || !scheduledEnd || new Date(scheduledEnd) <= new Date(scheduledStart)) {
      setCreateError('请填写有效的会议开始和结束时间');
      return;
    }
    if (recurrence !== 'none' && recurrenceUntil < scheduledStart.slice(0, 10)) {
      setCreateError('周期结束日期不能早于首次会议日期');
      return;
    }
    setCreating(true);
    setCreateError('');
    const idempotencyKey = createKey.current ?? requestKey();
    createKey.current = idempotencyKey;
    try {
      const result = await createMeeting(accessCode, {
        title: trimmedTitle,
        description: description.trim(),
        host_user_id: hostUserId,
        ...(maxParticipants.trim() ? { max_participants: max } : {}),
        password_required: passwordRequired,
        recording_enabled: recordingEnabled,
        participant_user_ids: participantUserIds,
        external_emails: externalEmails,
        scheduled_start_at: fromDateTimeLocal(scheduledStart),
        scheduled_end_at: fromDateTimeLocal(scheduledEnd),
        recurrence,
        ...(recurrence !== 'none' ? { recurrence_until: fromDateTimeLocal(`${recurrenceUntil}T23:59`) } : {}),
        reminder_minutes: [reminderMinutes],
        email_reminder: emailReminder,
        desktop_reminder: desktopReminder,
      }, idempotencyKey);
      setHostToken(result.meeting_code, result.host_token);
      if (result.password) setKnownPassword(result.meeting_code, result.password);
      setLastDisplayName(users.find((account) => account.id === hostUserId)?.display_name ?? result.host_name);
      setCreated(result);
      createKey.current = null;
      setTitle('');
      setDescription('');
      setParticipantUserIds([]);
      setExternalEmails([]);
      setScheduledStart(defaultMeetingStart());
      setScheduledEnd(addMinutesToLocal(defaultMeetingStart(), 60));
      setRecurrence('none');
      void loadRecent();
    } catch (error) {
      setCreateError(describeError(error));
    } finally {
      setCreating(false);
    }
  }

  const loadRecent = useCallback(async () => {
    if (!accessCode) return;
    setRecentLoading(true);
    setRecentError('');
    try {
      const [scheduled, active] = await Promise.all([
        listMeetings(accessCode, { status: 'scheduled', limit: 5 }),
        listMeetings(accessCode, { status: 'active', limit: 5 }),
      ]);
      setRecent([...scheduled.items, ...active.items].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 5));
    } catch (error) {
      setRecentError(describeError(error));
      setRecent([]);
    } finally {
      setRecentLoading(false);
    }
  }, [accessCode]);

  useEffect(() => {
    void loadRecent();
  }, [loadRecent]);

  return (
    <div className="page-shell gap-4 p-4 sm:p-5">
      <PageHeader title="会议" description="创建会议，或进入尚未结束的会议。" icon={<Video aria-hidden="true" className="h-6 w-6" />} />
      <Panel title={<span className="inline-flex items-center gap-2.5"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-confirm/10 text-link"><CalendarPlus aria-hidden="true" className="h-4 w-4" /></span>创建会议<Button variant="confirm" size="xs" className="ml-2" icon={<Zap aria-hidden="true" className="h-3.5 w-3.5" />} onClick={openQuickMeeting}>快速会议</Button></span>} className="border-confirm/15 shadow-panel" bodyClassName="p-4 sm:px-5">
        <form className="flex flex-col gap-4" onSubmit={handleCreate}>
          <div className="grid gap-5 xl:grid-cols-[minmax(0,1.45fr)_minmax(340px,.55fr)]">
            <div className="flex flex-col gap-4">
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-[minmax(0,1.4fr)_minmax(220px,.8fr)_120px]">
                <Field label="会议标题">
                  <input className={createInputClass} value={title} maxLength={200} autoComplete="off" placeholder="输入会议标题" onChange={(event) => setTitle(event.target.value)} />
                </Field>
                <Field label="主持人">
                  <HostAccountInput users={users} value={hostUserId} onChange={setHostUserId} className="create-meeting-input h-12 bg-panel text-[15px]" />
                </Field>
                <Field label="人数上限">
                  <input className={createInputClass} value={maxParticipants} inputMode="numeric" maxLength={3} placeholder="50" aria-label="人数上限，2 到 500 人" onChange={(event) => setMaxParticipants(event.target.value.replace(/[^\d]/g, ''))} />
                </Field>
              </div>
              <div className={`grid gap-4 sm:grid-cols-2 ${recurrence !== 'none' ? 'xl:grid-cols-5' : 'xl:grid-cols-4'}`}>
                <Field label="开始时间"><input className={createInputClass} type="datetime-local" value={scheduledStart} onChange={(event) => { setScheduledStart(event.target.value); if (scheduledEnd <= event.target.value) setScheduledEnd(addMinutesToLocal(event.target.value, 60)); }} /></Field>
                <Field label="结束时间" hint="不会自动关闭"><input className={createInputClass} type="datetime-local" min={scheduledStart} value={scheduledEnd} onChange={(event) => setScheduledEnd(event.target.value)} /></Field>
                <Field label="重复"><select className={createInputClass} value={recurrence} onChange={(event) => setRecurrence(event.target.value as Meeting['recurrence'])}><option value="none">单次会议</option><option value="weekly">每周同日</option><option value="monthly">每月同日</option></select></Field>
                {recurrence !== 'none' ? <Field label="周期结束日期"><input className={createInputClass} type="date" min={scheduledStart.slice(0, 10)} value={recurrenceUntil} onChange={(event) => setRecurrenceUntil(event.target.value)} /></Field> : null}
                <Field label="会议提醒" hint={recurrence !== 'none' ? '每场生效' : undefined}><select className={createInputClass} value={reminderMinutes} onChange={(event) => setReminderMinutes(Number(event.target.value))}><option value={0}>开始时</option><option value={5}>提前 5 分钟</option><option value={15}>提前 15 分钟</option><option value={30}>提前 30 分钟</option><option value={60}>提前 1 小时</option><option value={1440}>提前 1 天</option></select></Field>
              </div>
              <Field label="会议说明" hint={`${description.length}/2000`}>
                <textarea
                  className={`${inputClass} h-20 resize-none bg-panel py-3 text-[15px] leading-6`}
                  value={description}
                  maxLength={2000}
                  placeholder="输入会议议程或其他说明（选填）"
                  onChange={(event) => setDescription(event.target.value)}
                />
              </Field>
              <Field label="内部参会人" hint={`${participantUserIds.length} 人已选`}>
                <ParticipantPicker users={users} value={participantUserIds} onChange={setParticipantUserIds} />
              </Field>
              <Field label="外部参会邮箱" hint="回车或逗号确认">
                <div className="flex min-h-12 flex-wrap items-center gap-1.5 rounded-xl border border-line bg-panel px-2 py-1.5 transition focus-within:border-focus focus-within:ring-2 focus-within:ring-focus/15">
                  {externalEmails.map((email) => <span key={email} className="inline-flex h-8 items-center gap-0.5 rounded-lg bg-panel-2 pl-2.5 pr-1 text-xs text-ink-dim">{email}<button type="button" aria-label={`移除 ${email}`} className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md hover:bg-danger/10 hover:text-danger-soft" onClick={() => setExternalEmails((current) => current.filter((item) => item !== email))}><X aria-hidden="true" className="h-3.5 w-3.5" /></button></span>)}
                  <input className="h-9 min-w-[220px] flex-1 bg-transparent px-1 text-[15px] text-ink outline-none placeholder:text-ink-faint" type="email" multiple value={externalEmail} placeholder={externalEmails.length ? '继续输入邮箱' : 'guest@example.com，client@example.com'} onChange={(event) => changeExternalEmail(event.target.value)} onBlur={() => { if (externalEmail.trim()) addExternalEmail(); }} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); if (externalEmail.trim()) addExternalEmail(); } }} />
                </div>
              </Field>
            </div>
            <div className="flex flex-col gap-3 rounded-xl bg-panel-2/35 p-3.5">
              <div className="grid gap-3 md:grid-cols-4 xl:grid-cols-2">
                <MeetingSwitch label="会议密码" checked={passwordRequired} onChange={() => setPasswordRequired((current) => !current)} />
                <MeetingSwitch label="自动录制" checked={recordingEnabled} onChange={() => setRecordingEnabled((current) => !current)} />
                <MeetingSwitch label="邮件提醒" checked={emailReminder} onChange={() => setEmailReminder((current) => !current)} />
                <MeetingSwitch label="应用提醒" checked={desktopReminder} onChange={() => setDesktopReminder((current) => !current)} />
              </div>
              <div className="mt-auto border-t border-line/70 pt-3">
                <Button type="submit" variant="confirm" size="md" className="w-full" busy={creating}>{creating ? '创建中…' : '创建会议'}</Button>
              </div>
            </div>
          </div>
          <ErrorText>{createError}</ErrorText>
        </form>
      </Panel>

      {created ? (
        <section role="status" className="rounded-2xl border border-go/40 bg-go/10 p-4 shadow-panel sm:p-5">
          <div className="flex items-start gap-3">
            <CheckCircle2 aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-success" />
            <div className="min-w-0">
              <h2 className="font-semibold text-ink">会议已创建</h2>
              <p className="mt-1 truncate text-sm text-ink-dim">{created.title} · {created.host_name}</p>
              {created.invited_count ? <p className="mt-1 text-sm text-success">已添加 {created.invited_count} 位参会人，邀请邮件将自动发送。</p> : null}
            </div>
            <button type="button" className="ml-auto rounded-lg p-2 text-ink-dim hover:bg-panel-2 hover:text-ink" aria-label="收起创建结果" onClick={() => setCreated(null)}><X aria-hidden="true" className="h-4 w-4" /></button>
          </div>
          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            <CopyField label="会议号" value={created.meeting_code} />
            {created.password_required ? <CopyField label="密码" value={created.password} /> : null}
            <CopyField label="加入链接" value={created.join_url} mono={false} className="lg:col-span-2" />
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="go" icon={<ArrowRight aria-hidden="true" className="h-4 w-4" />} onClick={() => navigate(`/m/${created.meeting_code}`, { state: { password: created.password, displayName: created.host_name } })}>进入会议</Button>
            <CopyButton value={[`会议号：${created.meeting_code}`, ...(created.description ? [`会议说明：${created.description}`] : []), ...(created.password_required ? [`密码：${created.password}`] : []), `链接：${created.join_url}`].join('\n')} label="复制邀请" size="sm" />
          </div>
        </section>
      ) : null}

      <Panel
        title="会议列表"
        actions={
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="sm" className="w-10 px-0" icon={<RefreshCw aria-hidden="true" className="h-4 w-4" />} onClick={() => void loadRecent()} busy={recentLoading} aria-label="刷新会议列表" title="刷新" />
            <Link to="/console/history" className="text-link inline-flex min-h-10 items-center rounded-lg px-3 text-sm">全部</Link>
          </div>
        }
        bodyClassName="p-0"
      >
        {recentLoading && recent.length === 0 ? (
          <Loading label="正在加载会议列表…" />
        ) : recentError ? (
          <div className="p-5"><ErrorText>{recentError}<Button variant="ghost" size="xs" className="ml-2" onClick={() => void loadRecent()}>重试</Button></ErrorText></div>
        ) : recent.length === 0 ? (
          <EmptyHint>没有正在进行中的会议</EmptyHint>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className={tableClass}>
                <thead><tr>
                  <th className={thClass}>会议</th><th className={thClass}>状态</th><th className={thClass}>主持人</th>
                  <th className={thClass}>人数</th><th className={thClass}>会议时间</th><th className={`${thClass} text-right`}>操作</th>
                </tr></thead>
                <tbody>
                  {recent.map((meeting) => {
                    const status = meetingStatusMeta(meeting.status);
                    const canManage = user?.role === 'admin' || meeting.owner_id === user?.id;
                    return (
                      <tr key={meeting.id} className="transition-colors hover:bg-panel-2/40">
                        <td className={tdClass}>
                          <div className="max-w-72 truncate font-medium text-ink" title={meeting.title}>{meeting.title}</div>
                          <div className="mt-1 font-mono text-xs tracking-wider text-ink-faint">{meeting.meeting_code}</div>
                        </td>
                        <td className={tdClass}><div className="flex gap-2"><Badge tone={status.tone}>{status.label}</Badge>{meeting.password_required ? null : <Badge tone="muted">免密码</Badge>}{meeting.recurrence !== 'none' ? <Badge tone="muted">{meeting.recurrence === 'weekly' ? '每周' : '每月'}</Badge> : null}{meeting.locked ? <Badge tone="warn">已锁定</Badge> : null}</div></td>
                        <td className={tdClass}>{meeting.host_name}</td>
                        <td className={tdClass}>{meeting.max_participants}</td>
                        <td className={`${tdClass} text-ink-dim`}>{formatDateTime(meeting.scheduled_start_at)}</td>
                        <td className={tdClass}><div className="flex justify-end gap-2">
                          <Button variant={meeting.status === 'ended' ? 'subtle' : 'go'} size="xs" onClick={() => navigate(`/m/${meeting.meeting_code}`)}>{meeting.status === 'ended' ? '查看' : '进入'}</Button>
                          {meeting.status !== 'ended' && canManage ? <Button variant="subtle" size="xs" onClick={() => setEditingMeeting(meeting)}>编辑</Button> : null}
                          <CopyButton value={meeting.join_url} label="复制链接" />
                        </div></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="divide-y divide-line/70 md:hidden">
              {recent.map((meeting) => {
                const status = meetingStatusMeta(meeting.status);
                const canManage = user?.role === 'admin' || meeting.owner_id === user?.id;
                return (
                  <article key={meeting.id} className="p-4">
                    <div className="flex items-start gap-3">
                      <div className="min-w-0 flex-1"><h3 className="truncate font-semibold text-ink">{meeting.title}</h3><p className="mt-1 font-mono text-xs tracking-wider text-ink-faint">{meeting.meeting_code}</p></div>
                      <Badge tone={status.tone}>{status.label}</Badge>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-dim"><span>{meeting.host_name}</span><span>{formatDateTime(meeting.scheduled_start_at)}</span></div>
                    <div className="mt-4 flex gap-2">
                      <Button variant={meeting.status === 'ended' ? 'subtle' : 'go'} size="sm" className="flex-1" onClick={() => navigate(`/m/${meeting.meeting_code}`)}>{meeting.status === 'ended' ? '查看' : '进入'}</Button>
                      {meeting.status !== 'ended' && canManage ? <Button variant="subtle" size="sm" onClick={() => setEditingMeeting(meeting)}>编辑</Button> : null}
                      <CopyButton value={meeting.join_url} label="复制链接" size="sm" />
                    </div>
                  </article>
                );
              })}
            </div>
          </>
        )}
      </Panel>
      <Modal open={quickOpen} title="快速会议" onClose={() => { if (!quickBusy) setQuickOpen(false); }} footer={<><Button variant="subtle" disabled={quickBusy} onClick={() => setQuickOpen(false)}>取消</Button><Button variant="confirm" type="submit" form="quick-meeting-form" busy={quickBusy} icon={<Zap aria-hidden="true" className="h-4 w-4" />}>{quickBusy ? '正在进入会议…' : '进入会议'}</Button></>}>
        <form id="quick-meeting-form" className="flex flex-col gap-5" onSubmit={createQuickMeeting}>
          <Field label="会议名称"><input className={inputClass} value={quickTitle} maxLength={200} autoFocus disabled={quickBusy} onChange={(event) => setQuickTitle(event.target.value)} /></Field>
          <MeetingSwitch label="需要密码" checked={quickPasswordRequired} onChange={() => setQuickPasswordRequired((current) => !current)} />
          {quickBusy ? <p role="status" className="text-sm text-ink-dim">正在创建会议并建立安全连接，请稍候…</p> : null}
          <ErrorText>{quickError}</ErrorText>
        </form>
      </Modal>
      <MeetingSettingsDialog meeting={editingMeeting} users={users} open={Boolean(editingMeeting)} onClose={() => setEditingMeeting(null)} onUpdated={() => { setEditingMeeting(null); void loadRecent(); }} onEnded={() => { setEditingMeeting(null); void loadRecent(); }} />
    </div>
  );
}
