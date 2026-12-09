import { ArrowLeft, LogIn, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { getMeeting, joinMeeting } from '../api/endpoints';
import type { JoinResponse, Meeting } from '../api/types';
import { usePageTitle } from '../components/PageTitle';
import { Badge, Button, CopyField, ErrorText, Field, Loading, Panel, inputClass } from '../components/ui';
import { describeError } from '../lib/errors';
import { isMeetingCode } from '../lib/format';
import { meetingStatusMeta } from '../lib/status';
import {
  clearJoinSession,
  getJoinSession,
  getKnownPassword,
  getLastDisplayName,
  resolveHostToken,
  setJoinSession,
  setLastDisplayName,
} from '../lib/storage';
import { RoomView } from '../meeting/RoomView';

type RouteState = { password?: string; displayName?: string };

type Phase = 'loading' | 'form' | 'room' | 'ended';

export default function MeetingPage() {
  const { code = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const state = (location.state ?? {}) as RouteState;

  const [phase, setPhase] = useState<Phase>('loading');
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [join, setJoin] = useState<JoinResponse | null>(null);
  const [error, setError] = useState('');
  const [endReason, setEndReason] = useState('');

  const [password, setPassword] = useState(state.password ?? getKnownPassword(code));
  const [displayName, setDisplayName] = useState(state.displayName ?? getLastDisplayName());
  const [joining, setJoining] = useState(false);
  const autoJoinTried = useRef(false);

  usePageTitle(meeting?.title ? `${meeting.title}` : `会议 ${code}`);

  const doJoin = useCallback(
    async (pwd: string, name: string) => {
      setJoining(true);
      setError('');
      try {
        const hostToken = resolveHostToken(code);
        const result = await joinMeeting(code, {
          password: pwd,
          display_name: name,
          client: 'web',
          ...(hostToken ? { host_token: hostToken } : {}),
        });
        setJoinSession(code, result);
        setLastDisplayName(name);
        setJoin(result);
        setMeeting(result.meeting);
        setPhase('room');
      } catch (err) {
        setError(describeError(err));
        setPhase('form');
      } finally {
        setJoining(false);
      }
    },
    [code],
  );

  /* bootstrap: reuse the session join token, otherwise show the join form */
  useEffect(() => {
    let cancelled = false;
    async function bootstrap() {
      if (!isMeetingCode(code)) {
        setError('会议号格式不正确，应为 9 位数字');
        setPhase('form');
        return;
      }
      const cached = getJoinSession(code);
      if (cached) {
        setJoin(cached);
        setMeeting(cached.meeting);
        setPhase('room');
        return;
      }
      try {
        const m = await getMeeting(code);
        if (cancelled) return;
        setMeeting(m);
        setPhase(m.status === 'ended' ? 'ended' : 'form');
        if (m.status === 'ended') setEndReason('该会议已结束');
      } catch (err) {
        if (cancelled) return;
        setError(describeError(err));
        setPhase('form');
      }
    }
    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [code]);

  /* auto-join when the home page handed over password + name */
  useEffect(() => {
    if (phase !== 'form' || autoJoinTried.current) return;
    if (!state.password || !state.displayName) return;
    autoJoinTried.current = true;
    void doJoin(state.password, state.displayName);
  }, [phase, state.password, state.displayName, doJoin]);

  const handleLeave = useCallback(() => {
    clearJoinSession(code);
    navigate('/');
  }, [code, navigate]);

  const handleEnded = useCallback(
    (reason: string) => {
      clearJoinSession(code);
      setEndReason(reason);
      setJoin(null);
      setPhase('ended');
    },
    [code],
  );

  if (phase === 'loading' || joining) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loading label={joining ? '正在加入会议…' : '正在加载会议信息…'} />
      </div>
    );
  }

  if (phase === 'room' && join) {
    return (
      <RoomView
        code={code}
        join={join}
        meeting={meeting}
        onMeetingChange={setMeeting}
        onLeave={handleLeave}
        onEnded={handleEnded}
      />
    );
  }

  if (phase === 'ended') {
    return (
      <div className="flex h-full items-center justify-center p-2">
        <Panel title="会议已结束" className="w-full max-w-md">
          <div className="flex flex-col gap-2">
            <p className="text-xs text-ink-dim">{endReason || '会议已结束，连接已断开。'}</p>
            <div className="flex items-center gap-1">
              <Link to="/">
                <Button variant="confirm" icon={<ArrowLeft className="h-3 w-3" />}>
                  返回首页
                </Button>
              </Link>
              <Button
                variant="subtle"
                icon={<RotateCcw className="h-3 w-3" />}
                onClick={() => {
                  clearJoinSession(code);
                  setError('');
                  setEndReason('');
                  setPhase('form');
                }}
              >
                重新加入
              </Button>
            </div>
          </div>
        </Panel>
      </div>
    );
  }

  /* ------------------------------------------------------------ join form */
  const status = meeting ? meetingStatusMeta(meeting.status) : null;

  return (
    <div className="flex h-full items-start justify-center p-2 sm:items-center">
      <Panel title="加入会议" className="w-full max-w-md">
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const name = displayName.trim();
            if (!password.trim()) {
              setError('请输入会议密码');
              return;
            }
            if (!name) {
              setError('请输入你的姓名');
              return;
            }
            void doJoin(password, name);
          }}
        >
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-mono tracking-wider text-ink">{code}</span>
            {meeting ? <span className="truncate text-ink">{meeting.title}</span> : null}
            {status ? <Badge tone={status.tone}>{status.label}</Badge> : null}
            {meeting?.locked ? <Badge tone="warn">已锁定</Badge> : null}
          </div>
          {meeting ? (
            <div className="text-[11px] text-ink-faint">
              主持人：{meeting.host_name} · 人数上限 {meeting.max_participants}
            </div>
          ) : null}

          <Field label="会议密码">
            <input
              className={inputClass}
              type="password"
              value={password}
              autoFocus
              placeholder="请输入会议密码"
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <Field label="你的姓名">
            <input
              className={inputClass}
              value={displayName}
              placeholder="显示在会议中的名称"
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </Field>

          <div className="flex items-center gap-1">
            <Button type="submit" variant="go" size="md" icon={<LogIn className="h-3.5 w-3.5" />}>
              加入会议
            </Button>
            <Link to="/">
              <Button variant="ghost" size="md">
                返回首页
              </Button>
            </Link>
          </div>
          <ErrorText>{error}</ErrorText>

          {meeting ? (
            <div className="mt-1 border-t border-line pt-2">
              <CopyField label="加入链接" value={meeting.join_url} mono={false} />
            </div>
          ) : null}
        </form>
      </Panel>
    </div>
  );
}
