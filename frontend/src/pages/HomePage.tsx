import { ArrowRight, Plus, RefreshCw, Users } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { createMeeting, listMeetings } from '../api/endpoints';
import type { Meeting, MeetingCreated } from '../api/types';
import { AccessCodeDialog, useAccessCode } from '../components/AccessCodeDialog';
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
import { formatDateTime, isMeetingCode } from '../lib/format';
import { meetingStatusMeta } from '../lib/status';
import { getLastDisplayName, setHostToken, setKnownPassword, setLastDisplayName } from '../lib/storage';

export default function HomePage() {
  usePageTitle('首页');
  const navigate = useNavigate();
  const accessCode = useAccessCode();
  const [dialogOpen, setDialogOpen] = useState(false);

  /* ------------------------------------------------------------ create */
  const [title, setTitle] = useState('');
  const [hostName, setHostName] = useState(() => getLastDisplayName());
  const [maxParticipants, setMaxParticipants] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [created, setCreated] = useState<MeetingCreated | null>(null);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!accessCode) {
      setDialogOpen(true);
      return;
    }
    const trimmedTitle = title.trim();
    const trimmedName = hostName.trim();
    if (!trimmedTitle || !trimmedName) {
      setCreateError('请填写会议标题和主持人姓名');
      return;
    }
    const max = Number.parseInt(maxParticipants, 10);
    if (maxParticipants.trim() && (Number.isNaN(max) || max < 2 || max > 1000)) {
      setCreateError('最大参会人数需为 2–1000 之间的整数');
      return;
    }
    setCreating(true);
    setCreateError('');
    try {
      const result = await createMeeting(accessCode, {
        title: trimmedTitle,
        host_name: trimmedName,
        ...(maxParticipants.trim() ? { max_participants: max } : {}),
      });
      setHostToken(result.meeting_code, result.host_token);
      setKnownPassword(result.meeting_code, result.password);
      setLastDisplayName(trimmedName);
      setCreated(result);
      setTitle('');
      void loadRecent();
    } catch (err) {
      setCreateError(describeError(err));
    } finally {
      setCreating(false);
    }
  }

  /* -------------------------------------------------------------- join */
  const [joinCode, setJoinCode] = useState('');
  const [joinPassword, setJoinPassword] = useState('');
  const [joinName, setJoinName] = useState(() => getLastDisplayName());
  const [joinError, setJoinError] = useState('');

  function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    const code = joinCode.trim();
    if (!isMeetingCode(code)) {
      setJoinError('请输入 9 位数字会议号');
      return;
    }
    if (!joinPassword.trim()) {
      setJoinError('请输入会议密码');
      return;
    }
    const name = joinName.trim();
    if (!name) {
      setJoinError('请输入你的姓名');
      return;
    }
    setJoinError('');
    setLastDisplayName(name);
    navigate(`/m/${code}`, { state: { password: joinPassword, displayName: name } });
  }

  /* ------------------------------------------------------------ recent */
  const [recent, setRecent] = useState<Meeting[]>([]);
  const [recentLoading, setRecentLoading] = useState(false);
  const [recentError, setRecentError] = useState('');

  const loadRecent = useCallback(async () => {
    if (!accessCode) {
      setRecent([]);
      return;
    }
    setRecentLoading(true);
    setRecentError('');
    try {
      const page = await listMeetings(accessCode, { limit: 12 });
      setRecent(page.items ?? []);
    } catch (err) {
      setRecentError(describeError(err));
      setRecent([]);
    } finally {
      setRecentLoading(false);
    }
  }, [accessCode]);

  useEffect(() => {
    void loadRecent();
  }, [loadRecent]);

  return (
    <div className="flex flex-col gap-2 p-2">
      <div className="grid gap-2 lg:grid-cols-2">
        {/* ------------------------------------------------ create panel */}
        <Panel title="创建会议">
          <form className="flex flex-col gap-2" onSubmit={handleCreate}>
            <div className="grid gap-2 sm:grid-cols-3">
              <Field label="会议标题" className="sm:col-span-2">
                <input
                  className={inputClass}
                  value={title}
                  placeholder="例如：周例会"
                  onChange={(e) => setTitle(e.target.value)}
                />
              </Field>
              <Field label="最大参会人数" hint="可选">
                <input
                  className={inputClass}
                  value={maxParticipants}
                  inputMode="numeric"
                  placeholder="默认"
                  onChange={(e) => setMaxParticipants(e.target.value.replace(/[^\d]/g, ''))}
                />
              </Field>
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <Field label="你的姓名" className="sm:col-span-2">
                <input
                  className={inputClass}
                  value={hostName}
                  placeholder="显示在会议中的名称"
                  onChange={(e) => setHostName(e.target.value)}
                />
              </Field>
              <div className="flex items-end">
                <Button
                  type="submit"
                  variant="confirm"
                  size="md"
                  className="w-full"
                  busy={creating}
                  icon={<Plus className="h-3.5 w-3.5" />}
                >
                  创建会议
                </Button>
              </div>
            </div>

            {!accessCode ? (
              <div className="flex items-center gap-2 rounded border border-warn/40 bg-warn/10 px-2 py-1 text-[11px] text-warn">
                创建会议需要内部访问码。
                <Button variant="warn" size="xs" onClick={() => setDialogOpen(true)}>
                  设置访问码
                </Button>
              </div>
            ) : null}
            <ErrorText>{createError}</ErrorText>
          </form>

          {created ? (
            <div className="mt-2 flex flex-col gap-1.5 rounded border border-go/40 bg-go/10 p-2">
              <div className="flex items-center gap-2">
                <Badge tone="ok">已创建</Badge>
                <span className="truncate text-xs font-medium text-ink">{created.title}</span>
                <span className="ml-auto text-[11px] text-ink-dim">主持人：{created.host_name}</span>
              </div>
              <div className="grid gap-1.5 sm:grid-cols-2">
                <CopyField label="会议号" value={created.meeting_code} />
                <CopyField label="密码" value={created.password} />
              </div>
              <CopyField label="加入链接" value={created.join_url} mono={false} />
              <div className="flex flex-wrap items-center gap-1">
                <Button
                  variant="go"
                  icon={<ArrowRight className="h-3 w-3" />}
                  onClick={() =>
                    navigate(`/m/${created.meeting_code}`, {
                      state: { password: created.password, displayName: hostName.trim() || created.host_name },
                    })
                  }
                >
                  进入会议
                </Button>
                <CopyButton
                  value={`会议号：${created.meeting_code}\n密码：${created.password}\n链接：${created.join_url}`}
                  label="复制邀请信息"
                />
                <Button variant="ghost" onClick={() => setCreated(null)}>
                  收起
                </Button>
              </div>
            </div>
          ) : null}
        </Panel>

        {/* -------------------------------------------------- join panel */}
        <Panel title="加入会议">
          <form className="flex flex-col gap-2" onSubmit={handleJoin}>
            <div className="grid gap-2 sm:grid-cols-3">
              <Field label="会议号" hint="9 位数字">
                <input
                  className={`${inputClass} font-mono tracking-wider`}
                  value={joinCode}
                  inputMode="numeric"
                  maxLength={9}
                  placeholder="000000000"
                  onChange={(e) => setJoinCode(e.target.value.replace(/[^\d]/g, ''))}
                />
              </Field>
              <Field label="会议密码">
                <input
                  className={inputClass}
                  type="password"
                  value={joinPassword}
                  placeholder="请输入密码"
                  onChange={(e) => setJoinPassword(e.target.value)}
                />
              </Field>
              <Field label="你的姓名">
                <input
                  className={inputClass}
                  value={joinName}
                  placeholder="显示在会议中的名称"
                  onChange={(e) => setJoinName(e.target.value)}
                />
              </Field>
            </div>
            <div className="flex items-center gap-2">
              <Button type="submit" variant="go" size="md" icon={<ArrowRight className="h-3.5 w-3.5" />}>
                加入会议
              </Button>
              <span className="text-[11px] text-ink-faint">会议号与密码由主持人提供</span>
            </div>
            <ErrorText>{joinError}</ErrorText>
          </form>
        </Panel>
      </div>

      {/* ---------------------------------------------------- recent list */}
      <Panel
        title="近期会议"
        actions={
          <>
            {accessCode ? (
              <Button
                variant="ghost"
                size="xs"
                icon={<RefreshCw className="h-3 w-3" />}
                onClick={() => void loadRecent()}
                busy={recentLoading}
              >
                刷新
              </Button>
            ) : null}
            <Link to="/recordings" className="text-[11px] text-confirm hover:underline">
              录制管理
            </Link>
          </>
        }
        bodyClassName="overflow-x-auto"
      >
        {!accessCode ? (
          <EmptyHint>设置内部访问码后可查看本租户的会议列表。</EmptyHint>
        ) : recentLoading && recent.length === 0 ? (
          <Loading />
        ) : recentError ? (
          <ErrorText>{recentError}</ErrorText>
        ) : recent.length === 0 ? (
          <EmptyHint>暂无会议</EmptyHint>
        ) : (
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>会议号</th>
                <th className={thClass}>标题</th>
                <th className={thClass}>主持人</th>
                <th className={thClass}>状态</th>
                <th className={thClass}>人数上限</th>
                <th className={thClass}>锁定</th>
                <th className={thClass}>创建时间</th>
                <th className={thClass}>操作</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((m) => {
                const status = meetingStatusMeta(m.status);
                return (
                  <tr key={m.id} className="hover:bg-panel-2/60">
                    <td className={`${tdClass} font-mono tracking-wider`}>{m.meeting_code}</td>
                    <td className={tdClass}>{m.title}</td>
                    <td className={tdClass}>{m.host_name}</td>
                    <td className={tdClass}>
                      <Badge tone={status.tone}>{status.label}</Badge>
                    </td>
                    <td className={tdClass}>
                      <span className="inline-flex items-center gap-1">
                        <Users className="h-3 w-3 text-ink-faint" />
                        {m.max_participants}
                      </span>
                    </td>
                    <td className={tdClass}>{m.locked ? <Badge tone="warn">已锁定</Badge> : '—'}</td>
                    <td className={tdClass}>{formatDateTime(m.created_at)}</td>
                    <td className={tdClass}>
                      <div className="flex items-center gap-1">
                        <Button
                          variant={m.status === 'ended' ? 'subtle' : 'go'}
                          size="xs"
                          onClick={() => navigate(`/m/${m.meeting_code}`)}
                        >
                          {m.status === 'ended' ? '查看' : '进入'}
                        </Button>
                        <CopyButton value={m.join_url} label="复制链接" />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Panel>

      <AccessCodeDialog open={dialogOpen} onClose={() => setDialogOpen(false)} />
    </div>
  );
}
