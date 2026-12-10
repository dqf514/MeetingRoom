import {
  ArrowRight,
  CalendarPlus,
  CheckCircle2,
  Clock3,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
  Video,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { createMeeting, listMeetings, listUserOptions } from '../api/endpoints';
import type { Meeting, MeetingCreated, User } from '../api/types';
import { AuthDialog } from '../components/AuthDialog';
import { HostAccountInput } from '../components/HostAccountInput';
import { MeetingSettingsDialog } from '../components/MeetingSettingsDialog';
import { useAuth } from '../components/AuthProvider';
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
  Panel,
  inputClass,
  tableClass,
  tdClass,
  thClass,
} from '../components/ui';
import { describeError } from '../lib/errors';
import { formatDateTime } from '../lib/format';
import { meetingStatusMeta } from '../lib/status';
import { setHostToken, setKnownPassword, setLastDisplayName } from '../lib/storage';

function requestKey(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function MeetingSwitch({ label, description, checked, onChange }: { label: string; description: string; checked: boolean; onChange: () => void }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-line/80 bg-panel-2/35 p-4">
      <div className="min-w-0 flex-1"><span className="text-sm font-medium text-ink">{label}</span><p className="mt-1 text-xs leading-5 text-ink-dim">{description}</p></div>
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
  const [dialogOpen, setDialogOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [hostUserId, setHostUserId] = useState('');
  const [users, setUsers] = useState<User[]>([]);
  const [maxParticipants, setMaxParticipants] = useState('');
  const [passwordRequired, setPasswordRequired] = useState(true);
  const [screenShareEnabled, setScreenShareEnabled] = useState(true);
  const [recordingEnabled, setRecordingEnabled] = useState(true);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [created, setCreated] = useState<MeetingCreated | null>(null);
  const [editingMeeting, setEditingMeeting] = useState<Meeting | null>(null);
  const createKey = useRef<string | null>(null);
  const [recent, setRecent] = useState<Meeting[]>([]);
  const [recentLoading, setRecentLoading] = useState(false);
  const [recentError, setRecentError] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (user && !hostUserId) setHostUserId(user.id);
  }, [user, hostUserId]);

  useEffect(() => {
    if (!accessCode) return;
    void listUserOptions(accessCode).then((page) => setUsers(page.items)).catch((error) => setCreateError(describeError(error)));
  }, [accessCode]);

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    if (!accessCode) {
      setDialogOpen(true);
      return;
    }
    const trimmedTitle = title.trim();
    if (!trimmedTitle || !hostUserId) {
      setCreateError('请填写会议标题并从已有用户中选择主持人账号');
      return;
    }
    const max = Number.parseInt(maxParticipants, 10);
    if (maxParticipants.trim() && (Number.isNaN(max) || max < 2 || max > 500)) {
      setCreateError('最大参会人数需为 2–500 之间的整数');
      return;
    }
    setCreating(true);
    setCreateError('');
    const idempotencyKey = createKey.current ?? requestKey();
    createKey.current = idempotencyKey;
    try {
      const result = await createMeeting(accessCode, {
        title: trimmedTitle,
        host_user_id: hostUserId,
        ...(maxParticipants.trim() ? { max_participants: max } : {}),
        password_required: passwordRequired,
        screen_share_enabled: screenShareEnabled,
        recording_enabled: recordingEnabled,
      }, idempotencyKey);
      setHostToken(result.meeting_code, result.host_token);
      if (result.password) setKnownPassword(result.meeting_code, result.password);
      setLastDisplayName(users.find((account) => account.id === hostUserId)?.display_name ?? result.host_name);
      setCreated(result);
      createKey.current = null;
      setTitle('');
      void loadRecent();
    } catch (error) {
      setCreateError(describeError(error));
    } finally {
      setCreating(false);
    }
  }

  const loadRecent = useCallback(async () => {
    if (!accessCode) {
      setRecent([]);
      return;
    }
    setRecentLoading(true);
    setRecentError('');
    try {
      const page = await listMeetings(accessCode, { limit: 5 });
      setRecent(page.items ?? []);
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

  const filteredRecent = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return recent;
    return recent.filter((meeting) =>
      `${meeting.title} ${meeting.host_name} ${meeting.meeting_code}`.toLowerCase().includes(keyword),
    );
  }, [query, recent]);

  return (
    <div className="page-shell">
      <section className="relative overflow-hidden rounded-3xl border border-line bg-panel px-5 py-7 shadow-panel sm:px-8 sm:py-9">
        <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-32 h-80 w-80 rounded-full bg-confirm/20 blur-3xl" />
        <div className="relative max-w-3xl">
          <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-link">
            <Video aria-hidden="true" className="h-4 w-4" />
            Meeting console
          </div>
          <h1 className="text-balance text-2xl font-bold tracking-tight text-ink sm:text-3xl">会议控制台</h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-ink-dim sm:text-base">
            无需下载客户端，创建会议、分享邀请即可开始协作。会议录制与系统集成，也都在这里完成。
          </p>
        </div>
      </section>

      <div>
        <Panel
          title="创建新会议"
          description="生成专属会议号与邀请链接"
        >
          <form className="flex flex-col gap-5" onSubmit={handleCreate}>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="会议标题" className="sm:col-span-2">
                <input
                  className={inputClass}
                  value={title}
                  maxLength={200}
                  autoComplete="off"
                  placeholder="例如：产品周例会"
                  onChange={(event) => setTitle(event.target.value)}
                />
              </Field>
              <Field label="人数上限" hint="2–500 人">
                <input
                  className={inputClass}
                  value={maxParticipants}
                  inputMode="numeric"
                  maxLength={3}
                  placeholder="默认 50"
                  onChange={(event) => setMaxParticipants(event.target.value.replace(/[^\d]/g, ''))}
                />
              </Field>
            </div>
            <Field label="主持人账号" hint="从已有用户中搜索选择">
              <HostAccountInput users={users} value={hostUserId} onChange={setHostUserId} />
            </Field>

            <div className="grid gap-3 lg:grid-cols-3">
              <MeetingSwitch label="需要会议密码" description={passwordRequired ? '自动生成 6 位数字密码' : '获得会议号或链接即可加入'} checked={passwordRequired} onChange={() => setPasswordRequired((current) => !current)} />
              <MeetingSwitch label="允许屏幕共享" description="主持人可在会议中继续调整" checked={screenShareEnabled} onChange={() => setScreenShareEnabled((current) => !current)} />
              <MeetingSwitch label="自动录制会议" description="首次主持人入会时开始" checked={recordingEnabled} onChange={() => setRecordingEnabled((current) => !current)} />
            </div>

            {!accessCode ? (
              <div className="flex flex-col gap-3 rounded-xl border border-warn/30 bg-warn/10 p-3.5 text-sm text-warn-ink sm:flex-row sm:items-center">
                <div className="flex items-start gap-2">
                  <KeyRound aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>创建会议前，请先登录管理账号。</span>
                </div>
                <Button variant="warn" size="xs" className="sm:ml-auto" onClick={() => setDialogOpen(true)}>立即登录</Button>
              </div>
            ) : null}
            <ErrorText>{createError}</ErrorText>
            <div className="flex flex-col gap-3 border-t border-line/70 pt-4 sm:flex-row sm:items-center">
              <span className="flex items-center gap-1.5 text-xs text-ink-faint">
                <ShieldCheck aria-hidden="true" className="h-4 w-4" />{passwordRequired ? '会议密码与主持人令牌将自动生成' : '本次会议无需密码，主持人令牌仍将自动生成'}
              </span>
              <Button type="submit" variant="confirm" size="md" className="sm:ml-auto" busy={creating} icon={<Plus aria-hidden="true" className="h-4 w-4" />}>
                {creating ? '正在创建…' : '创建会议'}
              </Button>
            </div>
          </form>
        </Panel>

      </div>

      {created ? (
        <section role="status" className="rounded-2xl border border-go/40 bg-go/10 p-4 shadow-panel sm:p-5">
          <div className="flex items-start gap-3">
            <CheckCircle2 aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-success" />
            <div className="min-w-0">
              <h2 className="font-semibold text-ink">会议已创建，可以邀请参会者了</h2>
              <p className="mt-1 truncate text-sm text-ink-dim">{created.title} · 主持人 {created.host_name}</p>
            </div>
            <button type="button" className="ml-auto rounded-lg p-2 text-ink-dim hover:bg-panel-2 hover:text-ink" aria-label="收起创建结果" onClick={() => setCreated(null)}>
              <X aria-hidden="true" className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            <CopyField label="会议号" value={created.meeting_code} />
            {created.password_required ? <CopyField label="密码" value={created.password} /> : <div className="flex items-center gap-3"><span className="shrink-0 text-xs text-ink-dim">会议密码</span><span className="inline-flex min-h-9 flex-1 items-center gap-2 rounded-lg border border-go/30 bg-go/10 px-3 text-sm text-success"><CheckCircle2 aria-hidden="true" className="h-4 w-4" />无需密码，可直接加入</span></div>}
            <CopyField label="加入链接" value={created.join_url} mono={false} className="lg:col-span-2" />
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              variant="go"
              icon={<ArrowRight aria-hidden="true" className="h-4 w-4" />}
              onClick={() => navigate(`/m/${created.meeting_code}`, {
                state: { password: created.password, displayName: created.host_name },
              })}
            >进入会议</Button>
            <CopyButton
              value={[`会议号：${created.meeting_code}`, ...(created.password_required ? [`密码：${created.password}`] : []), `链接：${created.join_url}`].join('\n')}
              label="复制完整邀请"
              size="sm"
            />
          </div>
        </section>
      ) : null}

      <Panel
        title="近期会议"
        description={accessCode ? `最近 ${recent.length} 场会议，完整记录请前往会议历史` : '查看当前租户最近的会议'}
        actions={
          accessCode ? (
            <Button variant="ghost" size="xs" icon={<RefreshCw aria-hidden="true" className="h-4 w-4" />} onClick={() => void loadRecent()} busy={recentLoading}>
              刷新
            </Button>
          ) : null
        }
        bodyClassName="p-0"
      >
        {accessCode && recent.length > 0 ? (
          <div className="border-b border-line/70 p-4 sm:px-5">
            <label className="relative block max-w-sm">
              <span className="sr-only">搜索近期会议</span>
              <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-ink-faint" />
              <input className={`${inputClass} pl-10`} value={query} placeholder="搜索标题、主持人或会议号" onChange={(event) => setQuery(event.target.value)} />
            </label>
          </div>
        ) : null}

        {!accessCode ? (
          <EmptyHint>
            <div className="mx-auto flex max-w-md flex-col items-center gap-3">
              <KeyRound aria-hidden="true" className="h-6 w-6 text-ink-faint" />
              <span>登录后，即可查看和管理近期会议。</span>
              <Button variant="subtle" size="sm" onClick={() => setDialogOpen(true)}>立即登录</Button>
            </div>
          </EmptyHint>
        ) : recentLoading && recent.length === 0 ? (
          <Loading label="正在加载近期会议…" />
        ) : recentError ? (
          <div className="p-5"><ErrorText>{recentError}<Button variant="ghost" size="xs" className="ml-2" onClick={() => void loadRecent()}>重试</Button></ErrorText></div>
        ) : filteredRecent.length === 0 ? (
          <EmptyHint>
            <div className="flex flex-col items-center gap-2">
              <CalendarPlus aria-hidden="true" className="h-7 w-7 text-ink-faint" />
              {query ? '没有找到匹配的会议，请尝试其他关键词。' : '暂无会议，从上方创建第一场会议吧。'}
            </div>
          </EmptyHint>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className={tableClass}>
                <thead><tr>
                  <th className={thClass}>会议信息</th><th className={thClass}>状态</th><th className={thClass}>主持人</th>
                  <th className={thClass}>人数上限</th><th className={thClass}>创建时间</th><th className={`${thClass} text-right`}>操作</th>
                </tr></thead>
                <tbody>
                  {filteredRecent.map((meeting) => {
                    const status = meetingStatusMeta(meeting.status);
                    return (
                      <tr key={meeting.id} className="transition-colors hover:bg-panel-2/40">
                        <td className={tdClass}>
                          <div className="max-w-72 truncate font-medium text-ink" title={meeting.title}>{meeting.title}</div>
                          <div className="mt-1 font-mono text-xs tracking-wider text-ink-faint">{meeting.meeting_code}</div>
                        </td>
                        <td className={tdClass}><div className="flex gap-2"><Badge tone={status.tone}>{status.label}</Badge>{meeting.password_required ? null : <Badge tone="muted">免密码</Badge>}{meeting.locked ? <Badge tone="warn">已锁定</Badge> : null}</div></td>
                        <td className={tdClass}>{meeting.host_name}</td>
                        <td className={tdClass}><span className="inline-flex items-center gap-1.5"><Users aria-hidden="true" className="h-4 w-4 text-ink-faint" />{meeting.max_participants}</span></td>
                        <td className={tdClass}><span className="inline-flex items-center gap-1.5 text-ink-dim"><Clock3 aria-hidden="true" className="h-4 w-4" />{formatDateTime(meeting.created_at)}</span></td>
                        <td className={tdClass}><div className="flex justify-end gap-2">
                          <Button variant={meeting.status === 'ended' ? 'subtle' : 'go'} size="xs" onClick={() => navigate(`/m/${meeting.meeting_code}`)}>{meeting.status === 'ended' ? '查看' : '进入'}</Button>
                          {meeting.status !== 'ended' ? <Button variant="subtle" size="xs" onClick={() => setEditingMeeting(meeting)}>编辑</Button> : null}
                          <CopyButton value={meeting.join_url} label="复制链接" />
                        </div></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="divide-y divide-line/70 md:hidden">
              {filteredRecent.map((meeting) => {
                const status = meetingStatusMeta(meeting.status);
                return (
                  <article key={meeting.id} className="p-4">
                    <div className="flex items-start gap-3">
                      <div className="min-w-0 flex-1"><h3 className="truncate font-semibold text-ink">{meeting.title}</h3><p className="mt-1 font-mono text-xs tracking-wider text-ink-faint">{meeting.meeting_code}</p></div>
                      <Badge tone={status.tone}>{status.label}</Badge>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-dim"><span>主持人：{meeting.host_name}</span><span>{formatDateTime(meeting.created_at)}</span></div>
                    <div className="mt-4 flex gap-2">
                      <Button variant={meeting.status === 'ended' ? 'subtle' : 'go'} size="sm" className="flex-1" onClick={() => navigate(`/m/${meeting.meeting_code}`)}>{meeting.status === 'ended' ? '查看详情' : '进入会议'}</Button>
                      {meeting.status !== 'ended' ? <Button variant="subtle" size="sm" onClick={() => setEditingMeeting(meeting)}>编辑</Button> : null}
                      <CopyButton value={meeting.join_url} label="复制链接" size="sm" />
                    </div>
                  </article>
                );
              })}
            </div>
          </>
        )}
        <div className="flex items-center justify-between border-t border-line/70 px-4 py-3 text-xs text-ink-faint sm:px-5">
          <span>{query ? `筛选出 ${filteredRecent.length} 场` : '按创建时间倒序排列'}</span>
          <Link to="/console/history" className="text-link inline-flex items-center gap-1.5"><Link2 aria-hidden="true" className="h-3.5 w-3.5" />查看全部会议历史</Link>
        </div>
      </Panel>
      <MeetingSettingsDialog meeting={editingMeeting} users={users} open={Boolean(editingMeeting)} onClose={() => setEditingMeeting(null)} onUpdated={() => { setEditingMeeting(null); void loadRecent(); }} onEnded={() => { setEditingMeeting(null); void loadRecent(); }} />
      <AuthDialog open={dialogOpen} onClose={() => setDialogOpen(false)} />
    </div>
  );
}
