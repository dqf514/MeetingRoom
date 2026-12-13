import {
  Link2,
  Maximize2,
  Minimize2,
  Mic,
  MicOff,
  MonitorUp,
  Users,
  Video,
  Vote,
  VideoOff,
  Circle,
  MessageSquare,
  RefreshCw,
  Settings,
  WifiOff,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  LiveKitRoom,
  ParticipantTile,
  RoomAudioRenderer,
  useConnectionQualityIndicator,
  useConnectionState,
  useLocalParticipant,
  useParticipants,
  useRoomContext,
  useTracks,
} from '@livekit/components-react';
import { ConnectionQuality, RoomEvent, Track, VideoQuality, type Participant as LiveKitParticipant } from 'livekit-client';
import { endMeeting, getMeeting, patchMeeting } from '../api/endpoints';
import { apiRequest } from '../api/client';
import type { JoinResponse, Meeting } from '../api/types';
import { Badge, Button, ConfirmDialog, ErrorText, Field, Modal, inputClass } from '../components/ui';
import { useAuth } from '../components/AuthProvider';
import { useBrand } from '../components/BrandProvider';
import { useI18n } from '../i18n/I18nProvider';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
import { UserAvatar } from '../components/UserAvatar';
import { describeError } from '../lib/errors';
import { getMeetingWebOrigin, isDesktop } from '../lib/desktop';
import { formatDuration } from '../lib/format';
import { clearHostToken, getKnownPassword, resolveHostToken } from '../lib/storage';
import { getMediaAccessIssue, getMeetingAudioCaptureOptions, getMeetingRoomOptions, getScreenShareCaptureOptions, getScreenSharePublishOptions, MEETING_CONNECT_OPTIONS, useMeetingMediaPolicy } from './mediaPolicy';
import { MediaSettingsDialog } from './MediaSettingsDialog';
import { HostTransferButton, HostTransferListener, MicrophoneInvitationListener, MicrophoneInviteButton, transferHostToParticipant } from './mediaPermissions';
import { ChatPanel } from './ChatPanel';
import { CollaborationPanel } from './CollaborationPanel';
import { CollaborationPrompts } from './CollaborationPrompts';
import { DeviceDropdown, ShareModeDropdown } from './ControlDropdown';
import { InviteDialog } from './InviteDialog';
import { isRecordingLive, useRecording } from './useRecording';
import { useUnreadActivity } from './useUnreadActivity';
import { AnnotationSessionPrompt, ScreenShareView } from './ScreenShareView';

type Props = {
  code: string;
  join: JoinResponse;
  meeting: Meeting | null;
  onMeetingChange: (meeting: Meeting) => void;
  onLeave: () => void;
  onEnded: (reason: string) => void;
  initialAudio: boolean;
  initialVideo: boolean;
};

type ViewLayout = 'grid' | 'speaker' | 'single-speaker';

const VIEW_OPTIONS: { value: ViewLayout; label: string }[] = [
  { value: 'grid', label: '网格' },
  { value: 'speaker', label: '演讲者' },
  { value: 'single-speaker', label: '单画面' },
];

function gridColumns(count: number): string {
  if (count <= 1) return '1fr';
  if (count <= 4) return 'repeat(2, minmax(0, 1fr))';
  if (count <= 9) return 'repeat(3, minmax(0, 1fr))';
  return 'repeat(4, minmax(0, 1fr))';
}

function parseRole(metadata: string | undefined): string {
  if (!metadata) return '';
  try {
    const parsed = JSON.parse(metadata) as { role?: string };
    return parsed.role ?? '';
  } catch {
    return '';
  }
}

function parseAvatarUrl(metadata: string | undefined): string {
  if (!metadata) return '';
  try {
    const parsed = JSON.parse(metadata) as { avatar_url?: string };
    return parsed.avatar_url ?? '';
  } catch {
    return '';
  }
}

/* ------------------------------------------------------------------ stage */

function AudioParticipantCard({ participant, compact = false }: { participant: LiveKitParticipant; compact?: boolean }) {
  const name = participant.name || participant.identity;
  return (
    <div aria-label={`${name}，纯语音参会`} className={`flex min-h-0 flex-col items-center justify-center overflow-hidden rounded-xl border border-line/90 bg-panel text-center shadow-sm ${compact ? 'aspect-video w-36 shrink-0 p-2 md:w-full' : 'min-h-40 p-4'}`}>
      <UserAvatar name={name} src={parseAvatarUrl(participant.metadata)} className={compact ? 'h-8 w-8 text-sm' : 'h-20 w-20 text-2xl'} />
      <span className={`mt-3 max-w-full truncate font-semibold text-ink ${compact ? 'mt-2 text-xs' : 'text-base'}`} title={name}>{name}</span>
      <span className={`mt-1 inline-flex items-center gap-1 text-ink-faint ${compact ? 'text-[11px]' : 'text-xs'}`}>
        {participant.isMicrophoneEnabled ? <Mic aria-hidden="true" className="h-3.5 w-3.5 text-success" /> : <MicOff aria-hidden="true" className="h-3.5 w-3.5 text-danger-soft" />}
        {participant.isMicrophoneEnabled ? '麦克风已开启' : '已静音'}
      </span>
    </div>
  );
}

function NetworkSignal() {
  const state = useConnectionState();
  const { localParticipant } = useLocalParticipant();
  const { quality } = useConnectionQualityIndicator({ participant: localParticipant });
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [ping, setPing] = useState<number | null>(null);
  const [pinging, setPinging] = useState(false);
  const [pingError, setPingError] = useState('');
  const connected = state === 'connected';
  const weak = quality === ConnectionQuality.Poor || quality === ConnectionQuality.Lost;
  const bars = !connected ? 0 : weak ? 1 : quality === ConnectionQuality.Unknown ? 2 : 3;
  const label = !connected ? '网络未连接' : weak ? '网络较弱，音频优先' : quality === ConnectionQuality.Unknown ? '网络检测中' : '网络连接正常';
  const color = !connected ? 'text-danger-soft' : weak ? 'text-warn-ink' : 'text-success';

  const measure = useCallback(async () => {
    setPinging(true);
    setPingError('');
    const started = performance.now();
    try {
      await apiRequest('/ping', { timeoutMs: 5000 });
      setPing(Math.max(1, Math.round(performance.now() - started)));
    } catch {
      setPing(null);
      setPingError('检测失败，请检查网络连接');
    } finally {
      setPinging(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void measure();
    const outside = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open, measure]);

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button type="button" className={`flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl outline-none transition-colors hover:bg-panel-2 focus-visible:ring-2 focus-visible:ring-focus ${color}`} aria-label={`${label}，点击查看服务器延迟`} aria-expanded={open} aria-controls="network-signal-popover" title={label} onClick={() => setOpen((current) => !current)}>
        <span aria-hidden="true" className="flex h-5 items-end gap-1">
          {[2, 3.5, 5].map((height, index) => <span key={height} className={`w-1 rounded-sm ${index < bars ? 'bg-current' : 'bg-line'}`} style={{ height: `${height * 4}px` }} />)}
        </span>
      </button>
      {open ? <section id="network-signal-popover" className="absolute left-0 top-[calc(100%+8px)] z-40 w-64 rounded-xl border border-line bg-panel p-4 shadow-panel">
        <h2 className="text-sm font-semibold text-ink">{label}</h2>
        <button type="button" className="mt-1 min-h-8 cursor-pointer px-0 text-left text-xs text-link hover:underline" onClick={() => void measure()}>点击检查网络</button>
        <dl className="mt-2 flex items-center justify-between gap-3 border-t border-line/70 pt-3 text-xs"><dt className="text-ink-dim">服务器延迟</dt><dd className="font-mono font-medium tabular-nums text-ink">{pinging ? '检测中…' : ping !== null ? `${ping} ms` : '—'}</dd></dl>
        {pingError ? <p role="alert" className="mt-2 text-xs text-danger-soft">{pingError}</p> : null}
      </section> : null}
    </div>
  );
}

function MeetingClock() {
  const { language } = useI18n();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  const date = language === 'zh'
    ? `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日星期${weekdays[now.getDay()]}`
    : now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', weekday: 'short' });
  const time = now.toLocaleTimeString(language === 'zh' ? 'zh-CN' : 'en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return <time dateTime={now.toISOString()} aria-label={`当前时间 ${date} ${time}`} className="flex items-center gap-2 whitespace-nowrap text-sm font-medium tabular-nums text-ink"><span>{date}</span><span>{time}</span></time>;
}

function MeetingDuration({ startedAt }: { startedAt: string | null }) {
  const { t } = useI18n();
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const update = () => setSeconds(startedAt ? Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000)) : 0);
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  const remaining = seconds % 60;
  return <span aria-label={t('会议持续时间 {hours} 小时 {minutes} 分钟 {seconds} 秒', { hours, minutes, seconds: remaining })} className="font-mono text-xs tabular-nums text-ink-faint">{String(hours).padStart(2, '0')}:{String(minutes).padStart(2, '0')}:{String(remaining).padStart(2, '0')}</span>;
}

function RecordingNotice({ active }: { active: boolean }) {
  const previous = useRef<boolean | null>(null);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (previous.current === null) {
      if (active) setMessage('本次会议正在录制，会议画面和声音将被记录。');
    } else if (active !== previous.current) {
      setMessage(active ? '主持人已开始录制，会议画面和声音将被记录。' : '本次会议录制已结束。');
    }
    previous.current = active;
  }, [active]);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(''), 6000);
    return () => window.clearTimeout(timer);
  }, [message]);

  if (!message) return null;
  return (
    <div role="status" aria-live="polite" className="fixed inset-x-4 top-4 z-40 mx-auto flex max-w-lg items-start gap-3 rounded-2xl border border-danger/35 bg-panel p-4 shadow-2xl">
      <Circle aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 fill-danger text-danger" />
      <div className="min-w-0 flex-1"><p className="text-sm font-semibold text-ink">会议录制通知</p><p className="mt-1 text-sm leading-6 text-ink-dim">{message}</p></div>
      <button type="button" aria-label="关闭录制通知" className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink-dim hover:bg-panel-2 hover:text-ink" onClick={() => setMessage('')}><X aria-hidden="true" className="h-4 w-4" /></button>
    </div>
  );
}

function MeetingSettingsSync({ code, onMeetingChange }: { code: string; onMeetingChange: (meeting: Meeting) => void }) {
  const room = useRoomContext();
  useEffect(() => {
    const receive = (_payload: Uint8Array, _participant: unknown, _kind: unknown, topic: string | undefined) => {
      if (topic !== 'meeting-settings') return;
      void getMeeting(code).then(onMeetingChange).catch(() => undefined);
    };
    room.on(RoomEvent.DataReceived, receive);
    return () => { room.off(RoomEvent.DataReceived, receive); };
  }, [room, code, onMeetingChange]);
  return null;
}

function Stage({ code, join, meeting, hostToken, onMeetingChange, layout, onSessionEnd }: { code: string; join: JoinResponse; meeting: Meeting; hostToken: string; onMeetingChange: (meeting: Meeting) => void; layout: ViewLayout; onSessionEnd: (snapshot: string) => void }) {
  const participants = useParticipants();
  const tracks = useTracks([Track.Source.Camera, Track.Source.ScreenShare, Track.Source.ScreenShareAudio]);
  const screenShare = useMemo(() => tracks.find((track) => track.source === Track.Source.ScreenShare && track.publication?.track), [tracks]);
  const cameras = useMemo(() => tracks.filter((track) => track.source === Track.Source.Camera), [tracks]);
  const audioOnly = useMemo(() => {
    const cameraOwners = new Set(cameras.map((track) => track.participant.identity));
    return participants.filter((participant) => !cameraOwners.has(participant.identity));
  }, [cameras, participants]);
  const visibleCount = cameras.length + audioOnly.length;

  if (screenShare) {
    return (
      <div className="flex h-full min-h-0 flex-col gap-2 p-2 md:flex-row">
        <div className="min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border border-line bg-panel"><ScreenShareView key={screenShare.publication?.trackSid ?? screenShare.participant.identity} trackRef={screenShare} code={code} join={join} meeting={meeting} hostToken={hostToken} onMeetingChange={onMeetingChange} onSessionEnd={onSessionEnd} /></div>
        {layout !== 'single-speaker' && visibleCount > 0 ? (
          <div className="flex max-h-32 shrink-0 gap-2 overflow-x-auto md:max-h-none md:w-44 md:flex-col md:overflow-y-auto xl:w-56">
            {cameras.map((reference) => (
              <div key={`${reference.participant.identity}-${reference.source}`} className="aspect-video w-36 shrink-0 overflow-hidden rounded-xl border border-line bg-panel md:w-full"><ParticipantTile trackRef={reference} className="h-full w-full" /></div>
            ))}
            {audioOnly.map((participant) => <AudioParticipantCard key={participant.identity} participant={participant} compact />)}
          </div>
        ) : null}
      </div>
    );
  }

  if (layout !== 'grid' && visibleCount > 0) {
    const primaryCamera = cameras.find((track) => track.participant.isSpeaking) ?? cameras[0];
    const primaryAudio = primaryCamera ? undefined : audioOnly.find((participant) => participant.isSpeaking) ?? audioOnly[0];
    const primaryIdentity = primaryCamera?.participant.identity ?? primaryAudio?.identity;
    const secondaryCameras = primaryCamera ? cameras.filter((track) => track !== primaryCamera) : cameras;
    const secondaryAudio = audioOnly.filter((participant) => participant.identity !== primaryIdentity);
    const primaryTile = primaryCamera ? <ParticipantTile trackRef={primaryCamera} className="h-full w-full" /> : primaryAudio ? <div className="h-full [&>div]:h-full"><AudioParticipantCard participant={primaryAudio} /></div> : null;
    if (layout === 'single-speaker') {
      return <div className="h-full min-h-0 overflow-hidden rounded-xl border border-line bg-panel p-2">{primaryTile}</div>;
    }
    return (
      <div className="flex h-full min-h-0 flex-col gap-2 p-2 md:flex-row">
        <div className="min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border border-line bg-panel">{primaryTile}</div>
        {secondaryCameras.length + secondaryAudio.length > 0 ? <div className="flex max-h-32 shrink-0 gap-2 overflow-x-auto md:max-h-none md:w-44 md:flex-col md:overflow-y-auto xl:w-56">
          {secondaryCameras.map((reference) => <div key={`${reference.participant.identity}-${reference.source}`} className="aspect-video w-36 shrink-0 overflow-hidden rounded-xl border border-line bg-panel md:w-full"><ParticipantTile trackRef={reference} className="h-full w-full" /></div>)}
          {secondaryAudio.map((participant) => <AudioParticipantCard key={participant.identity} participant={participant} compact />)}
        </div> : null}
      </div>
    );
  }

  return (
    <div className="participant-grid grid h-full min-h-0 gap-2 overflow-auto p-2" data-count={visibleCount} style={{ gridTemplateColumns: gridColumns(visibleCount) }}>
      {visibleCount === 0 ? (
        <div className="col-span-full flex h-full min-h-48 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-line bg-panel/40 p-6 text-center text-sm text-ink-dim">
          <span className="flex h-14 w-14 items-center justify-center rounded-2xl border border-confirm/15 bg-confirm/10 text-link"><VideoOff aria-hidden="true" className="h-7 w-7 shrink-0" /></span>
          <div><p className="font-medium text-ink">画面已准备就绪</p><p className="mt-1 text-xs">使用下方控制栏开启摄像头或共享屏幕</p></div>
        </div>
      ) : (
        <>
          {cameras.map((reference) => (
            <div key={`${reference.participant.identity}-${reference.source}`} className="min-h-0 min-w-0 overflow-hidden rounded-xl border border-line bg-panel"><ParticipantTile trackRef={reference} className="h-full w-full" /></div>
          ))}
          {audioOnly.map((participant) => <AudioParticipantCard key={participant.identity} participant={participant} />)}
        </>
      )}
    </div>
  );
}

/* -------------------------------------------------------------- side panel */

function ParticipantsPanel({ onClose, code, hostToken, isHost }: { onClose: () => void; code: string; hostToken: string; isHost: boolean }) {
  const participants = useParticipants();
  const { localParticipant } = useLocalParticipant();
  const actualIsHost = parseRole(localParticipant?.metadata) === 'host' || (!localParticipant?.metadata && isHost);

  return (
    <aside aria-label="参会者列表" className="absolute inset-y-0 right-0 z-20 flex w-[min(20rem,85vw)] shrink-0 flex-col border-l border-line bg-panel shadow-2xl md:static md:w-64 md:shadow-none">
      <header className="flex h-16 items-center gap-2 border-b border-line/80 bg-panel-2/45 px-4">
        <Users aria-hidden="true" className="h-4 w-4 text-ink-dim" />
        <span className="text-sm font-semibold text-ink">参会者</span>
        <span className="rounded-full bg-panel px-2 py-0.5 text-xs text-ink-dim">{participants.length}</span>
        <button type="button" aria-label="关闭参会者列表" className="ml-auto rounded-lg p-2 text-ink-dim hover:bg-panel hover:text-ink" onClick={onClose}>
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {participants.map((participant) => {
          const role = parseRole(participant.metadata);
          return (
            <div key={participant.identity} className="flex min-h-14 flex-wrap items-center gap-2 border-b border-line/60 px-4 py-3 text-sm">
              <UserAvatar name={participant.name || participant.identity} src={parseAvatarUrl(participant.metadata)} className="h-8 w-8 text-xs" />
              <span className="min-w-0 flex-1 truncate text-ink" title={participant.name || participant.identity}>{participant.name || participant.identity}</span>
              {role === 'host' ? <Badge tone="info">主持</Badge> : null}
              {participant.isScreenShareEnabled ? <Badge tone="ok">共享</Badge> : null}
              <span title={participant.isMicrophoneEnabled ? '麦克风已开启' : '麦克风已静音'}>
                {participant.isMicrophoneEnabled ? <Mic aria-label="麦克风已开启" className="h-4 w-4 shrink-0 text-ink-dim" /> : <MicOff aria-label="麦克风已静音" className="h-4 w-4 shrink-0 text-danger-soft" />}
              </span>
              <span title={participant.isCameraEnabled ? '摄像头已开启' : '摄像头已关闭'}>
                {participant.isCameraEnabled ? <Video aria-label="摄像头已开启" className="h-4 w-4 shrink-0 text-ink-dim" /> : <VideoOff aria-label="摄像头已关闭" className="h-4 w-4 shrink-0 text-ink-faint" />}
              </span>
              {actualIsHost && role !== 'host' ? <div className="mt-1 flex w-full flex-wrap gap-2"><MicrophoneInviteButton code={code} hostToken={hostToken} identity={participant.identity} displayName={participant.name || participant.identity} /><HostTransferButton code={code} hostToken={hostToken} identity={participant.identity} displayName={participant.name || participant.identity} /></div> : null}
            </div>
          );
        })}
      </div>
    </aside>
  );
}

/* ------------------------------------------------------------ control bar */

function UnreadBadge({ count }: { count: number }) {
  if (count === 0) return null;
  return <span key={count} aria-hidden="true" className="unread-badge absolute -right-1 -top-1 z-10 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-panel bg-danger px-1 text-[10px] font-bold leading-none text-white shadow-sm">{count > 99 ? '99+' : count}</span>;
}

function MeetingControlButton({ label, icon, active = false, danger = false, pressed, busy = false, disabled = false, ariaLabel, title, onClick, children }: { label: string; icon: ReactNode; active?: boolean; danger?: boolean; pressed?: boolean; busy?: boolean; disabled?: boolean; ariaLabel?: string; title?: string; onClick: () => void; children?: ReactNode }) {
  return (
    <Button
      variant="ghost"
      size="md"
      className={`h-11 shrink-0 gap-2 rounded-lg px-3 text-sm font-medium sm:px-3.5 ${active ? 'bg-panel text-link shadow-sm hover:bg-panel' : danger ? 'text-danger-soft hover:bg-danger/10 hover:text-danger-soft' : 'text-ink-dim hover:bg-panel hover:text-ink'}`}
      icon={icon}
      busy={busy}
      disabled={disabled}
      aria-label={ariaLabel ?? label}
      aria-pressed={pressed}
      title={title}
      onClick={onClick}
    >
      {label}{children}
    </Button>
  );
}

function ControlBar({
  code,
  join,
  meeting,
  onMeetingChange,
  onLeave,
  onEnded,
  showPanel,
  showChat,
  showCollaboration,
  chatUnread,
  collaborationUnread,
  onTogglePanel,
  onToggleChat,
  onToggleCollaboration,
}: Omit<Props, 'initialAudio' | 'initialVideo'> & {
  showPanel: boolean;
  showChat: boolean;
  showCollaboration: boolean;
  chatUnread: number;
  collaborationUnread: number;
  onTogglePanel: () => void;
  onToggleChat: () => void;
  onToggleCollaboration: () => void;
}) {
  const room = useRoomContext();
  const mediaPolicy = useMeetingMediaPolicy();
  const mediaAccessIssue = getMediaAccessIssue();
  const { token: accessCode } = useAuth();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled, isScreenShareEnabled } =
    useLocalParticipant();
  const participants = useParticipants();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [leaveMenuOpen, setLeaveMenuOpen] = useState(false);
  const [confirmTransfer, setConfirmTransfer] = useState(false);
  const [confirmStopRecording, setConfirmStopRecording] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [shareModeBusy, setShareModeBusy] = useState(false);
  const [transferIdentity, setTransferIdentity] = useState('');
  const leaveMenuRef = useRef<HTMLDivElement>(null);

  const currentRole = parseRole(localParticipant?.metadata) || join.participant.role;
  const isHost = currentRole === 'host';
  const [hostToken, setHostToken] = useState(() => resolveHostToken(code));
  const recording = useRecording(code, hostToken, isHost && Boolean(hostToken));
  const handleHostToken = useCallback((token: string) => setHostToken(token), []);
  useEffect(() => {
    if (isHost) return;
    clearHostToken(code);
    setHostToken('');
  }, [code, isHost]);
  const { quality } = useConnectionQualityIndicator({ participant: localParticipant });

  useEffect(() => {
    if (!leaveMenuOpen) return;
    const outside = (event: PointerEvent) => { if (!leaveMenuRef.current?.contains(event.target as Node)) setLeaveMenuOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setLeaveMenuOpen(false); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [leaveMenuOpen]);

  useEffect(() => {
    if (!error && !recording.error) return;
    const timer = window.setTimeout(() => {
      setError('');
      recording.clearError();
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [error, recording.error]);

  useEffect(() => {
    const videoTrack = localParticipant?.getTrackPublication(Track.Source.Camera)?.videoTrack;
    if (!videoTrack) return;
    const weak = quality === ConnectionQuality.Poor || quality === ConnectionQuality.Lost;
    videoTrack.setPublishingQuality(weak ? VideoQuality.LOW : VideoQuality.HIGH);
  }, [localParticipant, quality, isCameraEnabled]);

  const toggleMic = useCallback(async () => {
    try {
      await localParticipant?.setMicrophoneEnabled(!isMicrophoneEnabled, getMeetingAudioCaptureOptions());
    } catch (err) {
      setError(describeError(err));
    }
  }, [localParticipant, isMicrophoneEnabled]);

  const toggleCam = useCallback(async () => {
    if (!meeting?.camera_enabled) {
      setError('主持人已禁止此会议开启摄像头');
      return;
    }
    try {
      await localParticipant?.setCameraEnabled(!isCameraEnabled);
    } catch (err) {
      setError(describeError(err));
    }
  }, [localParticipant, isCameraEnabled, meeting?.camera_enabled]);

  useEffect(() => {
    if (meeting?.camera_enabled || !isCameraEnabled) return;
    void localParticipant?.setCameraEnabled(false).catch((requestError) => setError(describeError(requestError)));
  }, [meeting?.camera_enabled, isCameraEnabled, localParticipant]);

  useEffect(() => {
    if (meeting?.screen_share_enabled || isHost || !isScreenShareEnabled) return;
    void localParticipant?.setScreenShareEnabled(false).catch((requestError) => setError(describeError(requestError)));
  }, [meeting?.screen_share_enabled, isHost, isScreenShareEnabled, localParticipant]);

  const toggleScreen = useCallback(async () => {
    try {
      await localParticipant?.setScreenShareEnabled(!isScreenShareEnabled, getScreenShareCaptureOptions(mediaPolicy), getScreenSharePublishOptions(mediaPolicy));
    } catch (err) {
      if (err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError')) {
        setError('');
        return;
      }
      setError(describeError(err));
    }
  }, [localParticipant, isScreenShareEnabled, mediaPolicy]);

  const changeShareMode = useCallback(async (allowAll: boolean) => {
    if (!meeting) return;
    setShareModeBusy(true);
    setError('');
    try {
      const updated = await patchMeeting(code, hostToken, { screen_share_enabled: allowAll }, accessCode);
      onMeetingChange(updated);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setShareModeBusy(false);
    }
  }, [meeting, code, hostToken, accessCode, onMeetingChange]);

  const handleEnd = useCallback(async () => {
    if (!hostToken && !accessCode) {
      setError('主持人凭据正在同步，暂时无法结束会议');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await endMeeting(code, hostToken, accessCode);
      setConfirmEnd(false);
      onEnded('主持人已结束会议');
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }, [code, hostToken, accessCode, onEnded]);

  const leave = useCallback(async () => {
    setBusy(true);
    try {
      await room.disconnect();
    } catch {
      // already disconnected
    } finally {
      setBusy(false);
    }
    setConfirmLeave(false);
    onLeave();
  }, [room, onLeave]);

  const live = isRecordingLive(recording.recording);
  const transferCandidates = participants.filter((participant) => participant.identity !== localParticipant?.identity);
  const requestLeave = useCallback(() => {
    if (isHost && transferCandidates.length > 0) {
      setTransferIdentity(transferCandidates[0].identity);
      setConfirmTransfer(true);
    } else {
      setConfirmLeave(true);
    }
  }, [isHost, transferCandidates]);
  const transferAndLeave = useCallback(async () => {
    if (!transferIdentity) return;
    setBusy(true);
    setError('');
    try {
      await transferHostToParticipant(room, code, hostToken, transferIdentity);
      setConfirmTransfer(false);
      await leave();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }, [room, code, hostToken, transferIdentity, leave]);

  return (
    <footer className="z-10 flex flex-col border-t border-line/80 bg-panel shadow-lg">
      <HostTransferListener code={code} onHostToken={handleHostToken} />
      <MicrophoneInvitationListener code={code} join={join} />
      {mediaAccessIssue ? <div role="alert" className="border-b border-line px-3 py-2"><ErrorText>{mediaAccessIssue}</ErrorText></div> : null}
      {error || recording.error ? (
        <div className="flex items-center gap-2 border-b border-line px-2 py-1">
          <ErrorText>{error || recording.error}</ErrorText>
          <button
            type="button"
            className="ml-auto min-h-8 cursor-pointer rounded-lg px-2 text-xs text-ink-dim hover:bg-panel-2 hover:text-ink"
            onClick={() => {
              setError('');
              recording.clearError();
            }}
          >
            关闭
          </button>
        </div>
      ) : null}

      <div className="meeting-controls flex flex-wrap items-center justify-center gap-1 px-2 py-2 sm:px-3">
        <div className="flex max-w-full flex-wrap items-center justify-center gap-0.5 rounded-xl border border-line/80 bg-panel-2/50 p-1 shadow-sm">
          <div className="flex shrink-0 items-start"><MeetingControlButton
            label="麦克风"
            icon={isMicrophoneEnabled ? <Mic aria-hidden="true" className="h-4.5 w-4.5" /> : <MicOff aria-hidden="true" className="h-4.5 w-4.5" />}
            danger={!isMicrophoneEnabled}
            pressed={isMicrophoneEnabled}
            onClick={() => void toggleMic()}
            disabled={Boolean(mediaAccessIssue)}
            ariaLabel={isMicrophoneEnabled ? '静音' : '取消静音'}
            title={mediaAccessIssue || (isMicrophoneEnabled ? '点击静音，不影响收听会议' : '点击开启麦克风')}
          /><DeviceDropdown kind="audioinput" disabled={Boolean(mediaAccessIssue)} onError={setError} /></div>
          <div className="flex shrink-0 items-start"><MeetingControlButton
            label="摄像头"
            icon={isCameraEnabled ? <Video aria-hidden="true" className="h-4.5 w-4.5" /> : <VideoOff aria-hidden="true" className="h-4.5 w-4.5" />}
            danger={!isCameraEnabled}
            pressed={isCameraEnabled}
            onClick={() => void toggleCam()}
            disabled={Boolean(mediaAccessIssue) || !meeting?.camera_enabled}
            ariaLabel={isCameraEnabled ? '关闭摄像头' : '开启摄像头'}
            title={mediaAccessIssue || (!meeting?.camera_enabled ? '主持人已禁止此会议开启摄像头' : isCameraEnabled ? '点击关闭摄像头' : '点击开启摄像头')}
          /><DeviceDropdown kind="videoinput" disabled={Boolean(mediaAccessIssue)} onError={setError} /></div>
          <div className="flex shrink-0 items-start"><MeetingControlButton
            label={isScreenShareEnabled ? '停止共享' : '共享屏幕'}
            icon={<MonitorUp aria-hidden="true" className="h-4.5 w-4.5" />}
            active={isScreenShareEnabled}
            pressed={isScreenShareEnabled}
            onClick={() => void toggleScreen()}
            disabled={Boolean(mediaAccessIssue) || (!isHost && meeting?.screen_share_enabled === false)}
            title={mediaAccessIssue || (isHost || meeting?.screen_share_enabled !== false ? '共享当前屏幕或窗口' : '当前仅主持人可共享')}
          />{isHost ? <ShareModeDropdown allAllowed={meeting?.screen_share_enabled !== false} disabled={shareModeBusy || (!hostToken && !accessCode)} onChange={(allowAll) => void changeShareMode(allowAll)} /> : null}</div>
          {isHost ? <MeetingControlButton
            label={live ? '停止录制' : '录制'}
            icon={<Circle aria-hidden="true" className={`h-4 w-4 ${live ? 'fill-current' : ''}`} />}
            danger
            busy={recording.busy}
            disabled={!hostToken}
            onClick={live ? () => setConfirmStopRecording(true) : () => void recording.start()}
            ariaLabel={live ? `停止录制，已录制 ${formatDuration(recording.elapsed)}` : '开始录制'}
            title={hostToken ? live ? `停止并保存录制 · ${formatDuration(recording.elapsed)}` : '开始会议录制' : '正在同步主持人凭据'}
          /> : null}
          <MeetingControlButton
            label="协作"
            icon={<Vote aria-hidden="true" className="h-4.5 w-4.5" />}
            active={showCollaboration}
            pressed={showCollaboration}
            onClick={onToggleCollaboration}
            ariaLabel={`${showCollaboration ? '关闭' : '打开'}投票与签到${collaborationUnread ? `，${collaborationUnread} 项未读活动` : ''}`}
            title={collaborationUnread ? `${collaborationUnread} 项未读投票或签到` : '投票与签到'}
          ><UnreadBadge count={collaborationUnread} /></MeetingControlButton>
          <MeetingControlButton
            label="聊天"
            icon={<MessageSquare aria-hidden="true" className="h-4.5 w-4.5" />}
            active={showChat}
            pressed={showChat}
            onClick={onToggleChat}
            ariaLabel={`${showChat ? '关闭' : '打开'}会议聊天${chatUnread ? `，${chatUnread} 条未读消息` : ''}`}
            title={chatUnread ? `${chatUnread} 条未读消息` : '会议聊天'}
          ><UnreadBadge count={chatUnread} /></MeetingControlButton>
          <MeetingControlButton
            label={`参会者 ${participants.length}`}
            icon={<Users aria-hidden="true" className="h-4.5 w-4.5" />}
            active={showPanel}
            pressed={showPanel}
            onClick={onTogglePanel}
            ariaLabel={`${showPanel ? '关闭' : '打开'}参会者列表，当前 ${participants.length} 人`}
          />
          <MeetingControlButton label="设置" icon={<Settings aria-hidden="true" className="h-4.5 w-4.5" />} onClick={() => setSettingsOpen(true)} title="摄像头、麦克风与输出设备" />
          <div ref={leaveMenuRef} className="relative shrink-0">
            <Button variant="danger" size="md" className="h-11 rounded-lg px-4 text-sm" busy={busy} aria-haspopup="menu" aria-expanded={leaveMenuOpen} onClick={() => setLeaveMenuOpen((current) => !current)}>离开</Button>
            {leaveMenuOpen ? <div role="menu" aria-label="离开会议选项" className="absolute bottom-[calc(100%+10px)] right-0 z-40 flex w-56 flex-col gap-2 rounded-xl border border-line bg-panel p-3 shadow-panel">
              {isHost ? <Button variant="danger" size="md" role="menuitem" disabled={!hostToken && !accessCode} onClick={() => { setLeaveMenuOpen(false); setConfirmEnd(true); }}>全员结束会议</Button> : null}
              <Button variant="subtle" size="md" role="menuitem" onClick={() => { setLeaveMenuOpen(false); requestLeave(); }}>离开会议</Button>
              <Button variant="ghost" size="sm" role="menuitem" onClick={() => setLeaveMenuOpen(false)}>取消</Button>
            </div> : null}
          </div>
        </div>
      </div>
      {meeting ? <MediaSettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} code={code} meeting={meeting} hostToken={hostToken} isHost={isHost} onMeetingChange={onMeetingChange} /> : null}

      <Modal
        open={confirmTransfer}
        title="离开前转让主持人"
        onClose={() => { if (!busy) setConfirmTransfer(false); }}
        footer={<><Button variant="subtle" disabled={busy} onClick={() => setConfirmTransfer(false)}>取消</Button><Button variant="confirm" busy={busy} disabled={!transferIdentity || !hostToken} onClick={() => void transferAndLeave()}>转让并离开</Button></>}
      >
        <div className="flex flex-col gap-4">
          <p className="text-sm leading-6 text-ink-dim">会议仍将继续。请选择一位参会者接任主持人，新主持人会立即获得管理权限。</p>
          <Field label="新主持人">
            <select className={inputClass} value={transferIdentity} onChange={(event) => setTransferIdentity(event.target.value)}>
              {transferCandidates.map((participant) => <option key={participant.identity} value={participant.identity}>{participant.name || participant.identity}</option>)}
            </select>
          </Field>
        </div>
      </Modal>
      <ConfirmDialog
        open={confirmLeave}
        title="离开当前会议？"
        message="只有你会离开，其他参会者不受影响。之后可以通过邀请链接重新加入。"
        confirmText="离开会议"
        variant="danger"
        busy={busy}
        onConfirm={() => void leave()}
        onCancel={() => setConfirmLeave(false)}
      />
      <ConfirmDialog
        open={confirmStopRecording}
        title="停止录制"
        message="停止后将保存当前录制文件。确认停止录制？"
        confirmText="停止录制"
        variant="danger"
        busy={recording.busy}
        onConfirm={() => {
          setConfirmStopRecording(false);
          void recording.stop();
        }}
        onCancel={() => setConfirmStopRecording(false)}
      />
      <ConfirmDialog
        open={confirmEnd}
        title="结束会议"
        message="结束后所有参会者将被移出会议，进行中的录制会停止并保存。确认结束？"
        confirmText="结束会议"
        variant="danger"
        busy={busy}
        onConfirm={() => void handleEnd()}
        onCancel={() => setConfirmEnd(false)}
      />
    </footer>
  );
}

/* ------------------------------------------------------------------- view */

export function RoomView({ code, join, meeting, onMeetingChange, onLeave, onEnded, initialAudio, initialVideo }: Props) {
  const { t } = useI18n();
  const brand = useBrand();
  const mediaPolicy = useMeetingMediaPolicy();
  const roomOptions = useMemo(() => getMeetingRoomOptions(mediaPolicy), [mediaPolicy]);
  const mediaAccessIssue = getMediaAccessIssue();
  const [showPanel, setShowPanel] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const [showCollaboration, setShowCollaboration] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [fallbackFullscreen, setFallbackFullscreen] = useState(false);
  const [annotationSnapshot, setAnnotationSnapshot] = useState<string | null>(null);
  const [viewLayout, setViewLayout] = useState<ViewLayout>(() => {
    const saved = window.localStorage.getItem('meeting_view_layout');
    return saved === 'speaker' || saved === 'single-speaker' ? saved : 'grid';
  });
  const [disconnected, setDisconnected] = useState('');
  const [attempt, setAttempt] = useState(0);
  const { chatUnread, collaborationUnread, collaborationState } = useUnreadActivity(
    code,
    join.token,
    join.participant.identity,
    showChat,
    showCollaboration,
  );
  const unreadAnnouncement = [
    chatUnread ? `${chatUnread} 条未读聊天消息` : '',
    collaborationUnread ? `${collaborationUnread} 项未读投票或签到` : '',
  ].filter(Boolean).join('，');
  const invitationPassword = join.meeting_password || getKnownPassword(code);
  const invitationUrl = meeting?.join_url ?? `${getMeetingWebOrigin()}/m/${code}`;
  const invitationPasswordText = meeting?.password_required ? invitationPassword || t('请在会议设置中查看或重置') : t('无需密码');
  const invitationText = [
    t('您好，邀请您参加 {brand} 视频会议。', { brand: brand.name }),
    t('会议主题：{title}', { title: meeting?.title || t('会议 {code}', { code }) }),
    ...(meeting?.description.trim() ? [t('会议说明：{description}', { description: meeting.description })] : []),
    t('会议号：{code}', { code }),
    t('会议密码：{password}', { password: invitationPasswordText }),
    t('快速加入：{url}', { url: invitationUrl }),
  ].join('\n');

  useEffect(() => {
    const update = () => setFullscreen(Boolean(document.fullscreenElement) || fallbackFullscreen);
    document.addEventListener('fullscreenchange', update);
    return () => document.removeEventListener('fullscreenchange', update);
  }, [fallbackFullscreen]);

  useEffect(() => {
    if (!fallbackFullscreen) return;
    const exit = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setFallbackFullscreen(false);
      setFullscreen(false);
    };
    window.addEventListener('keydown', exit);
    return () => window.removeEventListener('keydown', exit);
  }, [fallbackFullscreen]);

  const toggleFullscreen = useCallback(async () => {
    if (fallbackFullscreen) {
      setFallbackFullscreen(false);
      setFullscreen(false);
      return;
    }
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      setFallbackFullscreen(true);
      setFullscreen(true);
    }
  }, [fallbackFullscreen]);

  const handleDisconnected = useCallback(async () => {
    let status = '';
    try {
      const current = await getMeeting(code);
      status = current.status;
    } catch {
      // network problem: treat as a transient disconnect
    }
    if (status === 'ended') onEnded('主持人已结束会议');
    else setDisconnected('与服务器的连接已断开');
  }, [code, onEnded]);

  /* keep the meeting record fresh while the room is live */
  useEffect(() => {
    const timer = window.setInterval(() => {
      void getMeeting(code)
        .then((m) => {
          onMeetingChange(m);
          if (m.status === 'ended') onEnded('主持人已结束会议');
        })
        .catch(() => undefined);
    }, 15000);
    return () => window.clearInterval(timer);
  }, [code, onMeetingChange, onEnded]);

  if (disconnected) {
    return (
      <div className="flex h-full items-center justify-center p-4">
        <div role="alert" className="flex w-full max-w-md flex-col items-center gap-4 rounded-2xl border border-line bg-panel p-6 text-center shadow-panel">
          <WifiOff aria-hidden="true" className="h-8 w-8 shrink-0 text-warn-ink" />
          <div><h2 className="font-semibold text-ink">连接已中断</h2><p className="mt-1 text-sm text-ink-dim">{disconnected}，请检查网络后重试。</p></div>
          <div className="flex flex-wrap justify-center gap-2">
            <Button
              variant="go"
              icon={<RefreshCw className="h-3 w-3" />}
              onClick={() => {
                setDisconnected('');
                setAttempt((n) => n + 1);
              }}
            >
              重新连接
            </Button>
            <Button variant="subtle" onClick={onLeave}>
              离开会议
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <LiveKitRoom
      key={attempt}
      token={join.token}
      serverUrl={join.ws_url}
      connect
      audio={!mediaAccessIssue && join.participant.role === 'host' && initialAudio}
      video={!mediaAccessIssue && join.meeting.camera_enabled && join.participant.role === 'host' && initialVideo}
      options={roomOptions}
      connectOptions={MEETING_CONNECT_OPTIONS}
      onDisconnected={() => void handleDisconnected()}
      className={`${fallbackFullscreen ? 'fixed inset-0 z-50' : ''} flex h-full min-h-0 flex-col bg-bg`}
    >
      <header className="relative z-10 flex min-h-16 shrink-0 items-center gap-3 border-b border-line/80 bg-panel px-3 py-2 shadow-sm sm:px-4">
        <div className="min-w-0">
          <h1 className="truncate text-[15px] font-bold tracking-[-0.01em] text-ink">{meeting?.title || `会议 ${code}`}</h1>
          <div className="mt-0.5 flex items-center gap-2"><span className="font-mono text-xs tracking-wider text-ink-faint">{code}</span><MeetingDuration startedAt={meeting?.started_at ?? null} /></div>
        </div>
        <NetworkSignal />
        <div className="pointer-events-none absolute left-1/2 top-1/2 hidden -translate-x-1/2 -translate-y-1/2 xl:block"><MeetingClock /></div>
        {meeting?.locked ? <Badge tone="warn">已锁定</Badge> : null}
        {meeting?.recording_active ? <Badge tone="danger"><Circle aria-hidden="true" className="h-2 w-2 fill-current" />正在录制</Badge> : null}
        <select className="ml-auto h-9 shrink-0 rounded-xl border border-line bg-panel-2/50 px-2.5 text-xs font-medium text-ink-dim outline-none transition focus:border-focus focus:ring-2 focus:ring-focus/20" aria-label={t('会议视图')} value={viewLayout} onChange={(event) => { const value = event.target.value as ViewLayout; setViewLayout(value); window.localStorage.setItem('meeting_view_layout', value); }}>
          {VIEW_OPTIONS.map((option) => <option key={option.value} value={option.value}>{t(option.label)}</option>)}
        </select>
        <div className="ml-2 hidden items-center gap-2 sm:flex">
          <LanguageSwitcher compact />
          {!isDesktop() ? <Button variant="ghost" size="sm" icon={fullscreen ? <Minimize2 aria-hidden="true" className="h-4 w-4" /> : <Maximize2 aria-hidden="true" className="h-4 w-4" />} onClick={() => void toggleFullscreen()} title={fullscreen ? '退出全屏（Esc）' : '全屏显示（Esc 退出）'}>{fullscreen ? '退出全屏' : '全屏'}</Button> : null}
          {meeting ? <Button variant="subtle" size="sm" icon={<Link2 aria-hidden="true" className="h-4 w-4" />} onClick={() => setInviteOpen(true)}>邀请</Button> : null}
        </div>
      </header>
      <RecordingNotice active={Boolean(meeting?.recording_active)} />
      <MeetingSettingsSync code={code} onMeetingChange={onMeetingChange} />
      <CollaborationPrompts code={code} join={join} poll={collaborationState.active_poll} checkin={collaborationState.active_checkin} suppressed={showCollaboration} />
      <AnnotationSessionPrompt code={code} join={join} snapshot={annotationSnapshot} onClose={() => setAnnotationSnapshot(null)} />
      <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">{unreadAnnouncement}</span>
      <div className="relative flex min-h-0 flex-1">
        <div className="min-h-0 min-w-0 flex-1"><Stage code={code} join={join} meeting={meeting ?? join.meeting} hostToken={resolveHostToken(code)} onMeetingChange={onMeetingChange} layout={viewLayout} onSessionEnd={setAnnotationSnapshot} /></div>
        {showPanel || showChat || showCollaboration ? (
          <>
            <button type="button" tabIndex={-1} aria-label="关闭侧边面板" className="absolute inset-0 z-10 bg-black/50 md:hidden" onClick={() => { setShowPanel(false); setShowChat(false); setShowCollaboration(false); }} />
            {showPanel ? <ParticipantsPanel onClose={() => setShowPanel(false)} code={code} hostToken={resolveHostToken(code)} isHost={join.participant.role === 'host'} /> : null}
            {showChat ? <ChatPanel code={code} join={join} onClose={() => setShowChat(false)} /> : null}
            {showCollaboration ? <CollaborationPanel code={code} join={join} isHost={join.participant.role === 'host'} hostToken={resolveHostToken(code)} onClose={() => setShowCollaboration(false)} /> : null}
          </>
        ) : null}
      </div>
      {meeting ? <InviteDialog open={inviteOpen} onClose={() => setInviteOpen(false)} code={code} meeting={meeting} invitationUrl={invitationUrl} invitationPassword={meeting.password_required ? invitationPassword : ''} invitationText={invitationText} /> : null}
      <ControlBar
        code={code}
        join={join}
        meeting={meeting}
        onMeetingChange={onMeetingChange}
        onLeave={onLeave}
        onEnded={onEnded}
        showPanel={showPanel}
        showChat={showChat}
        showCollaboration={showCollaboration}
        chatUnread={chatUnread}
        collaborationUnread={collaborationUnread}
        onTogglePanel={() => { setShowChat(false); setShowCollaboration(false); setShowPanel((v) => !v); }}
        onToggleChat={() => { setShowPanel(false); setShowCollaboration(false); setShowChat((v) => !v); }}
        onToggleCollaboration={() => { setShowPanel(false); setShowChat(false); setShowCollaboration((v) => !v); }}
      />
      <RoomAudioRenderer />
    </LiveKitRoom>
  );
}
