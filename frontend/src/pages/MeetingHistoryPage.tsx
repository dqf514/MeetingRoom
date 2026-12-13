import { BarChart3, CalendarClock, ChevronDown, ChevronUp, Eye, FileText, FileVideo, MessageSquare, RefreshCw, Search, UserCheck, Users, Vote } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { listMeetingActivities, listMeetingRecordings, listMeetings, listUserOptions } from '../api/endpoints';
import type { Meeting, MeetingActivity, Recording, User } from '../api/types';
import { useAuth } from '../components/AuthProvider';
import { AttachmentView } from '../components/AttachmentView';
import { MeetingSettingsDialog } from '../components/MeetingSettingsDialog';
import { PageHeader } from '../components/PageHeader';
import { usePageTitle } from '../components/PageTitle';
import { Badge, Button, CopyButton, EmptyHint, ErrorText, Field, Loading, Panel, inputClass } from '../components/ui';
import { describeError } from '../lib/errors';
import { formatBytes, formatDateTime, formatDuration } from '../lib/format';
import { meetingStatusMeta, recordingStatusMeta } from '../lib/status';
import { resolveHostToken } from '../lib/storage';
import { useI18n } from '../i18n/I18nProvider';

const PAGE_SIZE = 10;

function activityText(activity: MeetingActivity): string {
  const payload = activity.payload;
  if (activity.kind === 'chat' || activity.kind === 'chat_file') return String(payload.content ?? payload.file_name ?? '');
  if (activity.kind === 'poll') return String(payload.question ?? '发起投票');
  if (activity.kind === 'poll_vote') return `选择选项 ${Number(payload.option_index ?? 0) + 1}`;
  if (activity.kind === 'annotation') return `添加共享画面标记（${String(payload.annotation_kind ?? 'Mark')}）`;
  if (activity.kind === 'checkin') return '发起签到点名';
  if (activity.kind === 'checkin_response') return '完成签到';
  return activity.kind;
}

export default function MeetingHistoryPage() {
  usePageTitle('会议历史');
  const { token: accessCode, user } = useAuth();
  const { language, t } = useI18n();
  const navigate = useNavigate();
  const [items, setItems] = useState<Meeting[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [stack, setStack] = useState<(string | null)[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState('');
  const [recordings, setRecordings] = useState<Recording[]>([]);
  const [activities, setActivities] = useState<MeetingActivity[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [editingMeeting, setEditingMeeting] = useState<Meeting | null>(null);

  const load = useCallback(async (cursorValue: string | null) => {
    setLoading(true);
    setError('');
    try {
      const page = await listMeetings(accessCode, { limit: PAGE_SIZE, status: status || undefined, cursor: cursorValue ?? undefined });
      setItems(page.items);
      setNextCursor(page.next_cursor);
      setCursor(cursorValue);
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setLoading(false);
    }
  }, [accessCode, status]);

  useEffect(() => {
    void load(null);
    void listUserOptions(accessCode).then((page) => setUsers(page.items)).catch(() => undefined);
  }, [load]);

  useEffect(() => {
    if (!items.some((meeting) => meeting.ai_summary_status === 'queued' || meeting.ai_summary_status === 'processing')) return;
    const timer = window.setInterval(() => void load(cursor), 5000);
    return () => window.clearInterval(timer);
  }, [items, cursor, load]);

  async function toggleDetails(meeting: Meeting) {
    if (expanded === meeting.id) {
      setExpanded('');
      return;
    }
    setExpanded(meeting.id);
    setDetailLoading(true);
    setDetailError('');
    try {
      const [recordingPage, activityPage] = await Promise.all([
        listMeetingRecordings(meeting.meeting_code, resolveHostToken(meeting.meeting_code), accessCode),
        listMeetingActivities(meeting.meeting_code, resolveHostToken(meeting.meeting_code), accessCode),
      ]);
      setRecordings(recordingPage.items);
      setActivities(activityPage.items.slice().reverse());
    } catch (requestError) {
      setDetailError(describeError(requestError));
      setRecordings([]);
      setActivities([]);
    } finally {
      setDetailLoading(false);
    }
  }

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return keyword ? items.filter((meeting) => `${meeting.title} ${meeting.host_name} ${meeting.meeting_code} ${(meeting.participant_names ?? []).join(' ')}`.toLowerCase().includes(keyword)) : items;
  }, [items, query]);

  return (
    <div className="page-shell">
      <PageHeader title="会议历史" description="统一查看会议、录制文件，以及聊天、投票和签到活动记录。" icon={<CalendarClock aria-hidden="true" className="h-6 w-6" />} actions={<Button variant="subtle" busy={loading} icon={<RefreshCw aria-hidden="true" className="h-4 w-4" />} onClick={() => void load(cursor)}>刷新</Button>} />

      <Panel title="筛选历史会议">
        <form className="grid items-end gap-3 sm:grid-cols-[minmax(220px,1fr)_180px_auto]" onSubmit={(event) => { event.preventDefault(); setStack([]); void load(null); }}>
          <Field label="搜索"><span className="relative block"><Search aria-hidden="true" className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-ink-faint" /><input className={`${inputClass} pl-10`} value={query} placeholder="标题、主持人或会议号" onChange={(event) => setQuery(event.target.value)} /></span></Field>
          <Field label="会议状态"><select className={inputClass} value={status} onChange={(event) => setStatus(event.target.value)}><option value="">全部状态</option><option value="scheduled">未开始</option><option value="active">进行中</option><option value="ended">已结束</option></select></Field>
          <Button type="submit" variant="confirm" size="md" busy={loading}>查询</Button>
        </form>
        {error ? <div className="mt-3"><ErrorText>{error}</ErrorText></div> : null}
      </Panel>

      {loading && items.length === 0 ? <Loading label="正在加载会议历史…" /> : filtered.length === 0 ? <Panel><EmptyHint><div className="flex flex-col items-center gap-2"><CalendarClock aria-hidden="true" className="h-8 w-8 text-ink-faint" /><span>没有找到匹配的会议</span></div></EmptyHint></Panel> : <div className="flex flex-col gap-4">{filtered.map((meeting) => {
        const meta = meetingStatusMeta(meeting.status);
        const canManage = user?.role === 'admin' || meeting.owner_id === user?.id;
        const isExpanded = expanded === meeting.id;
        const participantNames = meeting.participant_names ?? [];
        return <Panel key={meeting.id} bodyClassName="p-0" className="overflow-hidden transition-shadow hover:shadow-panel">
          <div className="flex flex-col gap-4 p-4 sm:p-5 lg:flex-row lg:items-center">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2"><h2 className="truncate text-base font-bold tracking-[-0.01em] text-ink">{meeting.title}</h2><Badge tone={meta.tone}>{meta.label}</Badge>{meeting.password_required ? null : <Badge tone="muted">免密码</Badge>}{meeting.recurrence !== 'none' ? <Badge tone="muted">{meeting.recurrence === 'weekly' ? '每周会议' : '每月会议'}</Badge> : null}</div>
              <p className="mt-1 text-xs text-ink-dim"><span className="font-mono tracking-wider">{meeting.meeting_code}</span> · 主持人 {meeting.host_name} · 计划 {formatDateTime(meeting.scheduled_start_at)}</p>
              {meeting.can_view_details ? <p className="mt-2 flex items-start gap-1.5 text-xs text-ink-dim"><Users aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-faint" /><span className="leading-5"><span className="font-medium text-ink">{t('参会人员')} ({participantNames.length})</span>{participantNames.length ? `: ${participantNames.join(language === 'zh' ? '、' : ', ')}` : `: ${t('暂无参会记录')}`}</span></p> : null}
            </div>
            <div className="flex flex-wrap gap-2">
              {meeting.ai_minutes_recording_id && meeting.ai_summary_status === 'completed' ? <Button size="xs" variant="confirm" icon={<FileText aria-hidden="true" className="h-4 w-4" />} onClick={() => navigate(`/recordings/${meeting.ai_minutes_recording_id}/minutes`)}>查看AI总结</Button> : null}
              {meeting.ai_minutes_recording_id && (meeting.ai_summary_status === 'queued' || meeting.ai_summary_status === 'processing') ? <Button size="xs" variant="subtle" busy>AI总结生成中</Button> : null}
              {meeting.ai_minutes_recording_id && meeting.ai_summary_status === 'failed' ? <Button size="xs" variant="subtle" icon={<FileText aria-hidden="true" className="h-4 w-4" />} onClick={() => navigate(`/recordings/${meeting.ai_minutes_recording_id}`, { state: { hostToken: resolveHostToken(meeting.meeting_code) } })}>AI总结失败，去重试</Button> : null}
              {meeting.can_view_details ? <Button size="xs" variant="subtle" icon={isExpanded ? <ChevronUp aria-hidden="true" className="h-4 w-4" /> : <ChevronDown aria-hidden="true" className="h-4 w-4" />} onClick={() => void toggleDetails(meeting)}>{isExpanded ? '收起' : '录制与记录'}</Button> : null}
              {meeting.status !== 'ended' && canManage ? <Button size="xs" variant="subtle" onClick={() => setEditingMeeting(meeting)}>编辑</Button> : null}
              <CopyButton value={meeting.join_url} label="复制链接" size="xs" />
            </div>
          </div>
          {isExpanded ? <div className="grid gap-5 border-t border-line bg-panel-2/20 p-4 sm:p-5 xl:grid-cols-2">
            {detailLoading ? <div className="xl:col-span-2"><Loading label="正在加载录制与活动记录…" /></div> : detailError ? <div className="xl:col-span-2"><ErrorText>{detailError}</ErrorText></div> : <>
              <section><h3 className="flex items-center gap-2 text-sm font-semibold text-ink"><FileVideo aria-hidden="true" className="h-4 w-4 text-link" />录制文件<span className="text-xs font-normal text-ink-faint">{recordings.length} 个</span></h3>
                {recordings.length === 0 ? <p className="mt-3 rounded-xl border border-dashed border-line p-4 text-sm text-ink-dim">暂无录制文件</p> : <div className="mt-3 flex flex-col gap-2">{recordings.map((recording) => { const recordingMeta = recordingStatusMeta(recording.status); return <article key={recording.id} className="flex items-center gap-3 rounded-xl border border-line bg-panel p-3"><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><Badge tone={recordingMeta.tone}>{recordingMeta.label}</Badge><span className="text-xs text-ink-dim">{formatDuration(recording.duration_sec)} · {formatBytes(recording.size_bytes)}</span></div><p className="mt-1 text-xs text-ink-faint">{formatDateTime(recording.started_at)}</p></div><Button size="xs" variant="go" icon={<Eye aria-hidden="true" className="h-4 w-4" />} onClick={() => navigate(`/recordings/${recording.id}`, { state: { hostToken: resolveHostToken(meeting.meeting_code) } })}>查看</Button></article>; })}</div>}
              </section>
              <section><h3 className="flex items-center gap-2 text-sm font-semibold text-ink"><FileText aria-hidden="true" className="h-4 w-4 text-link" />活动记录<span className="text-xs font-normal text-ink-faint">{activities.length} 条</span></h3>
                {activities.length === 0 ? <p className="mt-3 rounded-xl border border-dashed border-line p-4 text-sm text-ink-dim">暂无聊天、投票或签到记录</p> : <div className="mt-3 max-h-96 flex flex-col gap-2 overflow-y-auto pr-1">{activities.map((activity) => { const Icon = activity.kind.startsWith('chat') ? MessageSquare : activity.kind.startsWith('poll') ? Vote : activity.kind.startsWith('checkin') ? UserCheck : BarChart3; return <article key={activity.id} className="flex gap-3 rounded-xl border border-line bg-panel p-3"><Icon aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-link" /><div className="min-w-0 flex-1"><p className="text-sm text-ink">{activity.actor_name || '系统'}<span className="ml-2 text-xs text-ink-dim">{activityText(activity)}</span></p><p className="mt-1 text-xs text-ink-faint">{formatDateTime(activity.created_at)}</p><AttachmentView activity={activity} /></div></article>; })}</div>}
              </section>
            </>}
          </div> : null}
        </Panel>;
      })}</div>}

      <div className="flex items-center justify-between text-xs text-ink-faint"><span>{t('第 {page} 页 · 每页 {count} 场', { page: stack.length + 1, count: PAGE_SIZE })}</span><div className="flex gap-2"><Button size="xs" variant="subtle" disabled={stack.length === 0 || loading} onClick={() => { const previous = stack[stack.length - 1]; setStack((current) => current.slice(0, -1)); void load(previous); }}>上一页</Button><Button size="xs" variant="subtle" disabled={!nextCursor || loading} onClick={() => { setStack((current) => [...current, cursor]); void load(nextCursor); }}>下一页</Button></div></div>
      <MeetingSettingsDialog meeting={editingMeeting} users={users} open={Boolean(editingMeeting)} onClose={() => setEditingMeeting(null)} onUpdated={() => { setEditingMeeting(null); void load(cursor); }} onEnded={() => { setEditingMeeting(null); void load(cursor); }} />
    </div>
  );
}
