import { ArrowLeft, CheckCircle2, LogIn, Mic, MicOff, Users, Video, VideoOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { getMeeting, joinMeeting, recoverHostSession } from '../api/endpoints';
import type { JoinResponse, Meeting } from '../api/types';
import { useAuth } from '../components/AuthProvider';
import { usePageTitle } from '../components/PageTitle';
import { Badge, Button, CopyField, ErrorText, Field, Loading, Panel, PasswordInput, inputClass } from '../components/ui';
import { describeError } from '../lib/errors';
import { isDesktop } from '../lib/desktop';
import { isMeetingCode } from '../lib/format';
import { meetingStatusMeta } from '../lib/status';
import {
  clearJoinSession,
  getJoinSession,
  getClientId,
  getKnownPassword,
  getLastDisplayName,
  resolveHostToken,
  setJoinSession,
  setHostToken,
  setKnownPassword,
  setLastDisplayName,
} from '../lib/storage';
import { RoomView } from '../meeting/RoomView';

type RouteState = { password?: string; displayName?: string };
type Phase = 'loading' | 'form' | 'room' | 'ended';

export default function MeetingPage() {
  const { code = '' } = useParams();
  const { token: accessCode, user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const state = (location.state ?? {}) as RouteState;
  const [phase, setPhase] = useState<Phase>('loading');
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [join, setJoin] = useState<JoinResponse | null>(null);
  const [error, setError] = useState('');
  const [endReason, setEndReason] = useState('');
  const [password, setPassword] = useState(state.password ?? getKnownPassword(code));
  const [displayName, setDisplayName] = useState(state.displayName || user?.display_name.trim() || user?.username || getLastDisplayName());
  const [joining, setJoining] = useState(false);
  const [initialAudio, setInitialAudio] = useState(false);
  const [initialVideo, setInitialVideo] = useState(false);
  const autoJoinTried = useRef(false);

  usePageTitle(meeting?.title ? meeting.title : `会议 ${code}`);

  useEffect(() => {
    if (user) setDisplayName(user.display_name.trim() || user.username);
  }, [user]);

  const doJoin = useCallback(async (pwd: string, name: string) => {
    setJoining(true);
    setError('');
    try {
      const hostToken = resolveHostToken(code);
      const result = await joinMeeting(code, {
        password: pwd,
        display_name: name,
        client: isDesktop() ? 'desktop' : 'web',
        client_id: getClientId(),
        ...(hostToken ? { host_token: hostToken } : {}),
      }, accessCode);
      if (result.host_token) setHostToken(code, result.host_token);
      const meetingPassword = result.meeting_password || pwd;
      if (meetingPassword) setKnownPassword(code, meetingPassword);
      setJoinSession(code, result);
      setLastDisplayName(name);
      setJoin(result);
      setMeeting(result.meeting);
      setPhase('room');
    } catch (requestError) {
      setError(describeError(requestError));
      setPhase('form');
    } finally {
      setJoining(false);
    }
  }, [code, accessCode]);

  useEffect(() => {
    let cancelled = false;
    autoJoinTried.current = false;
    async function bootstrap() {
      if (!isMeetingCode(code)) {
        setError('会议号格式不正确，应为 9 位数字');
        setPhase('form');
        return;
      }
      const cached = getJoinSession(code);
      const displayName = cached?.participant.display_name || getLastDisplayName();
      if ((cached || resolveHostToken(code)) && displayName) {
        if (cached) setMeeting(cached.meeting);
        if (cached && !resolveHostToken(code)) {
          try {
            const recovered = await recoverHostSession(code, cached.participant.identity, cached.token);
            setHostToken(code, recovered.host_token);
          } catch {
            // Regular participants and former hosts do not have host credentials to recover.
          }
        }
        if (!cancelled) await doJoin(getKnownPassword(code), displayName);
        return;
      }
      try {
        const current = await getMeeting(code);
        if (cancelled) return;
        setMeeting(current);
        setPhase(current.status === 'ended' ? 'ended' : 'form');
        if (current.status === 'ended') setEndReason('该会议已结束，感谢你的参与。');
      } catch (requestError) {
        if (cancelled) return;
        setError(describeError(requestError));
        setPhase('form');
      }
    }
    void bootstrap();
    return () => { cancelled = true; };
  }, [code]);

  useEffect(() => {
    const canAutoJoin = Boolean(accessCode && user) || Boolean(state.password) || meeting?.password_required === false;
    const autoJoinName = user?.display_name.trim() || user?.username || state.displayName || getLastDisplayName();
    if (phase !== 'form' || autoJoinTried.current || !canAutoJoin || !autoJoinName) return;
    autoJoinTried.current = true;
    void doJoin(state.password ?? '', autoJoinName);
  }, [phase, state.password, state.displayName, meeting?.password_required, doJoin, accessCode, user]);

  const handleLeave = useCallback(() => {
    clearJoinSession(code);
    navigate('/');
  }, [code, navigate]);

  const handleEnded = useCallback((reason: string) => {
    clearJoinSession(code);
    setEndReason(reason);
    setJoin(null);
    setPhase('ended');
  }, [code]);

  if (phase === 'loading' || joining) {
    return <div className="flex h-full items-center justify-center"><Loading label={joining ? '正在安全连接会议…' : '正在加载会议信息…'} /></div>;
  }

  if (phase === 'room' && join) {
    return <RoomView code={code} join={join} meeting={meeting} onMeetingChange={setMeeting} onLeave={handleLeave} onEnded={handleEnded} initialAudio={initialAudio} initialVideo={initialVideo} />;
  }

  if (phase === 'ended') {
    return (
      <div className="flex h-full items-center justify-center p-4">
        <Panel className="w-full max-w-lg border-go/20 shadow-panel" bodyClassName="p-6 text-center sm:p-8">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-go/15 text-success"><CheckCircle2 aria-hidden="true" className="h-7 w-7" /></span>
          <h1 className="mt-5 text-xl font-semibold text-ink">会议已结束</h1>
          <p className="mt-2 text-sm leading-6 text-ink-dim">{endReason || '会议已结束，连接已断开。'}</p>
          <div className="mt-6 flex flex-col justify-center gap-2 sm:flex-row">
            <Button variant="confirm" icon={<ArrowLeft aria-hidden="true" className="h-4 w-4" />} onClick={() => navigate('/')}>返回首页</Button>
            <Button variant="subtle" onClick={() => navigate('/console/history')}>查看会议录制</Button>
          </div>
        </Panel>
      </div>
    );
  }

  const status = meeting ? meetingStatusMeta(meeting.status) : null;
  const hasHostToken = Boolean(resolveHostToken(code));
  const passwordRequired = meeting?.password_required !== false && !hasHostToken;

  return (
    <div className="flex min-h-full items-start justify-center p-4 sm:items-center sm:p-6">
      <div className="w-full max-w-lg">
        <div className="mb-5 text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-confirm/15 bg-confirm/10 text-link shadow-sm"><VideoOff aria-hidden="true" className="h-7 w-7" /></span>
          <h1 className="mt-4 text-balance text-[28px] font-bold leading-tight tracking-[-0.02em] text-ink">{meeting?.title || '加入视频会议'}</h1>
          <p className="mt-2 text-sm text-ink-dim">会议号 <span className="font-mono tracking-widest text-ink">{code}</span></p>
        </div>
        <Panel title="参会信息" description="你的姓名会显示给其他参会者" className="border-confirm/15 shadow-panel">
          <form className="flex flex-col gap-4" onSubmit={(event) => {
            event.preventDefault();
            const name = displayName.trim();
            if (passwordRequired && !password.trim()) {
              setError('请输入会议密码');
              return;
            }
            if (!name) {
              setError('请输入你的姓名');
              return;
            }
            void doJoin(password, name);
          }}>
            <div className="flex flex-wrap items-center gap-2 rounded-xl bg-panel-2/50 p-3 text-sm">
              {status ? <Badge tone={status.tone}>{status.label}</Badge> : null}
              {meeting?.locked ? <Badge tone="warn">已锁定</Badge> : null}
              {meeting?.password_required === false ? <Badge tone="muted">无需密码</Badge> : null}
              {meeting ? <span className="inline-flex items-center gap-1.5 text-xs text-ink-dim"><Users aria-hidden="true" className="h-4 w-4" />最多 {meeting.max_participants} 人 · 主持人 {meeting.host_name}</span> : null}
            </div>
            <Field label="会议密码" hint={hasHostToken ? '本机已有主持人令牌，可留空' : meeting?.password_required === false ? '该会议无需密码' : undefined}>
              <PasswordInput autoComplete="current-password" value={password} data-autofocus placeholder="请输入会议密码" onChange={(event) => setPassword(event.target.value)} />
            </Field>
            <Field label="你的姓名">
              <input className={inputClass} value={displayName} maxLength={100} autoComplete="name" placeholder="显示在会议中的名称" onChange={(event) => setDisplayName(event.target.value)} />
            </Field>
            {hasHostToken ? <fieldset>
              <legend className="mb-2 text-sm font-medium text-ink-dim">入会设备</legend>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  aria-pressed={initialAudio}
                  className={`flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 text-sm outline-none transition focus-visible:ring-2 focus-visible:ring-focus ${initialAudio ? 'border-go/50 bg-go/15 text-success' : 'border-line bg-panel-2 text-ink-dim hover:text-ink'}`}
                  onClick={() => setInitialAudio((enabled) => !enabled)}
                >
                  {initialAudio ? <Mic aria-hidden="true" className="h-4 w-4" /> : <MicOff aria-hidden="true" className="h-4 w-4" />}
                  麦克风{initialAudio ? '开启' : '关闭'}
                </button>
                <button
                  type="button"
                  aria-pressed={initialVideo}
                  disabled={!meeting?.camera_enabled}
                  className={`flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 text-sm outline-none transition focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50 ${initialVideo ? 'border-go/50 bg-go/15 text-success' : 'border-line bg-panel-2 text-ink-dim hover:text-ink'}`}
                  onClick={() => setInitialVideo((enabled) => !enabled)}
                >
                  {initialVideo ? <Video aria-hidden="true" className="h-4 w-4" /> : <VideoOff aria-hidden="true" className="h-4 w-4" />}
                  摄像头{initialVideo ? '开启' : '关闭'}
                </button>
              </div>
              <p className="mt-2 text-xs text-ink-faint">{meeting?.camera_enabled ? '开启后，浏览器可能会在加入时请求设备权限' : '主持人已禁止此会议开启摄像头'}</p>
            </fieldset> : <p className="rounded-xl border border-line/70 bg-panel-2/50 p-3 text-xs leading-5 text-ink-dim">参会者默认静音并关闭摄像头，入会后可在控制栏自行开启。</p>}
            <ErrorText>{error}</ErrorText>
            <div className="flex flex-col gap-2 pt-1 sm:flex-row">
              <Button type="submit" variant="go" size="md" className="flex-1" busy={joining} icon={<LogIn aria-hidden="true" className="h-4 w-4" />}>加入会议</Button>
              <Button variant="ghost" size="md" onClick={() => navigate('/')}>返回首页</Button>
            </div>
            <p className="text-center text-xs leading-5 text-ink-faint">加入后可在会议内开启麦克风、摄像头或屏幕共享</p>
            {meeting ? <div className="border-t border-line pt-4"><CopyField label="邀请链接" value={meeting.join_url} mono={false} /></div> : null}
          </form>
        </Panel>
        <p className="mt-4 text-center text-xs text-ink-faint"><Link to="/" className="text-link">返回 MeetingRoom 首页</Link></p>
      </div>
    </div>
  );
}
