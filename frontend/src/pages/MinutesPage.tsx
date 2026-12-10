import { BarChart3, FileText, MessageSquare, Search, UserCheck, Vote } from 'lucide-react';
import { useState } from 'react';
import { listMeetingActivities } from '../api/endpoints';
import type { MeetingActivity } from '../api/types';
import { useAuth } from '../components/AuthProvider';
import { AttachmentView } from '../components/AttachmentView';
import { PageHeader } from '../components/PageHeader';
import { usePageTitle } from '../components/PageTitle';
import { Button, EmptyHint, ErrorText, Field, Panel, inputClass, tableClass, tdClass, thClass } from '../components/ui';
import { describeError } from '../lib/errors';
import { formatBytes, formatDateTime, isMeetingCode } from '../lib/format';
import { getDefaultHostToken } from '../lib/storage';

function activityView(activity: MeetingActivity): { title: string; detail: string } {
  const payload = activity.payload;
  switch (activity.kind) {
    case 'chat': return { title: '发送聊天消息', detail: String(payload.content ?? '') };
    case 'chat_file': return { title: '分享会议文件', detail: `${payload.file_name ?? '文件'} · ${formatBytes(payload.file_size as number | null)}` };
    case 'poll': return { title: '发起投票', detail: `${payload.question ?? ''}（${(payload.options as string[] | undefined)?.join(' / ') ?? ''}）` };
    case 'poll_vote': return { title: '参与投票', detail: `选择了选项 ${Number(payload.option_index ?? 0) + 1}` };
    case 'annotation': return { title: '共享画面标记', detail: String(payload.text || payload.annotation_kind || 'Mark 标记') };
    case 'checkin': return { title: '发起签到点名', detail: `截止时间：${formatDateTime(payload.deadline as string)}` };
    case 'checkin_response': return { title: '完成签到', detail: '签到已记录' };
    default: return { title: activity.kind, detail: '' };
  }
}

export default function MinutesPage() {
  usePageTitle('会议记录');
  const { token: accessCode } = useAuth();
  const [code, setCode] = useState('');
  const [items, setItems] = useState<MeetingActivity[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function load(event?: React.FormEvent) {
    event?.preventDefault();
    if (!isMeetingCode(code.trim())) {
      setError('请输入 9 位数字会议号');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const page = await listMeetingActivities(code.trim(), getDefaultHostToken(), accessCode);
      setItems(page.items);
    } catch (requestError) {
      setError(describeError(requestError));
      setItems([]);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="page-shell">
      <PageHeader title="会议记录" description="查看聊天、文件、投票与签到点名等活动时间线。" icon={<FileText aria-hidden="true" className="h-6 w-6" />} />
      <Panel title="查询会议" className="border-confirm/10">
        <form className="flex flex-col items-end gap-3 sm:flex-row" onSubmit={load}>
          <Field label="会议号" className="w-full sm:max-w-xs"><input className={`${inputClass} font-mono tracking-wider`} value={code} inputMode="numeric" maxLength={9} placeholder="9 位数字" onChange={(event) => setCode(event.target.value.replace(/[^\d]/g, ''))} /></Field>
          <Button type="submit" variant="confirm" size="md" busy={loading} icon={<Search aria-hidden="true" className="h-4 w-4" />}>查询记录</Button>
        </form>
        {error ? <div className="mt-4"><ErrorText>{error}</ErrorText></div> : null}
      </Panel>
      <Panel title="活动时间线" description={items.length ? `共 ${items.length} 条记录` : '聊天、投票和签到按发生时间排序'} bodyClassName="p-0">
        {items.length === 0 ? <EmptyHint><div className="flex flex-col items-center gap-2"><FileText aria-hidden="true" className="h-8 w-8 text-ink-faint" /><span>输入会议号查询活动记录</span></div></EmptyHint> : (
          <div className="overflow-x-auto"><table className={tableClass}><thead><tr><th className={thClass}>时间</th><th className={thClass}>类型</th><th className={thClass}>成员</th><th className={thClass}>活动内容</th></tr></thead><tbody>{items.map((activity) => {
            const view = activityView(activity);
            const Icon = activity.kind.startsWith('chat') ? MessageSquare : activity.kind.startsWith('poll') ? Vote : activity.kind.startsWith('checkin') ? UserCheck : BarChart3;
            return <tr key={activity.id}><td className={`${tdClass} text-ink-dim`}>{formatDateTime(activity.created_at)}</td><td className={tdClass}><span className="inline-flex items-center gap-2"><Icon aria-hidden="true" className="h-4 w-4 text-link" />{view.title}</span></td><td className={tdClass}>{activity.actor_name || '系统'}</td><td className={`${tdClass} max-w-xl whitespace-normal break-words text-ink-dim`}>{view.detail}<AttachmentView activity={activity} /></td></tr>;
          })}</tbody></table></div>
        )}
      </Panel>
    </div>
  );
}
