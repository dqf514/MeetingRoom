import {
  Lock,
  LockOpen,
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  Square,
  Users,
  Video,
  VideoOff,
  Circle,
  RefreshCw,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  LiveKitRoom,
  ParticipantTile,
  RoomAudioRenderer,
  useLocalParticipant,
  useParticipants,
  useRoomContext,
  useTracks,
} from '@livekit/components-react';
import { Track } from 'livekit-client';
import { endMeeting, getMeeting, patchMeeting } from '../api/endpoints';
import type { JoinResponse, Meeting } from '../api/types';
import { Badge, Button, ConfirmDialog, ErrorText } from '../components/ui';
import { describeError } from '../lib/errors';
import { formatDuration } from '../lib/format';
import { resolveHostToken } from '../lib/storage';
import { isRecordingLive, useRecording } from './useRecording';

type Props = {
  code: string;
  join: JoinResponse;
  meeting: Meeting | null;
  onMeetingChange: (meeting: Meeting) => void;
  onLeave: () => void;
  onEnded: (reason: string) => void;
};

const LAYOUT_OPTIONS = [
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

/* ------------------------------------------------------------------ stage */

function Stage() {
  const tracks = useTracks([
    Track.Source.Camera,
    Track.Source.ScreenShare,
    Track.Source.ScreenShareAudio,
  ]);

  const screenShare = useMemo(
    () => tracks.find((t) => t.source === Track.Source.ScreenShare && t.publication?.track),
    [tracks],
  );
  const cameras = useMemo(
    () => tracks.filter((t) => t.source === Track.Source.Camera),
    [tracks],
  );

  if (screenShare) {
    return (
      <div className="flex h-full min-h-0 gap-1 p-1">
        <div className="min-h-0 min-w-0 flex-1 overflow-hidden rounded border border-line bg-panel">
          <ParticipantTile trackRef={screenShare} className="h-full w-full" />
        </div>
        {cameras.length > 0 ? (
          <div className="flex w-40 shrink-0 flex-col gap-1 overflow-y-auto xl:w-56">
            {cameras.map((ref) => (
              <div
                key={`${ref.participant.identity}-${ref.source}`}
                className="aspect-video shrink-0 overflow-hidden rounded border border-line bg-panel"
              >
                <ParticipantTile trackRef={ref} className="h-full w-full" />
              </div>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div
      className="grid h-full min-h-0 gap-1 p-1"
      style={{ gridTemplateColumns: gridColumns(cameras.length) }}
    >
      {cameras.length === 0 ? (
        <div className="col-span-full flex items-center justify-center text-[11px] text-ink-faint">
          暂无视频画面，点击下方按钮开启摄像头或共享屏幕
        </div>
      ) : (
        cameras.map((ref) => (
          <div
            key={`${ref.participant.identity}-${ref.source}`}
            className="min-h-0 min-w-0 overflow-hidden rounded border border-line bg-panel"
          >
            <ParticipantTile trackRef={ref} className="h-full w-full" />
          </div>
        ))
      )}
    </div>
  );
}

/* -------------------------------------------------------------- side panel */

function ParticipantsPanel() {
  const participants = useParticipants();

  return (
    <aside className="flex w-52 shrink-0 flex-col border-l border-line bg-panel">
      <header className="flex items-center gap-1 border-b border-line bg-panel-2 px-2 py-1">
        <Users className="h-3 w-3 text-ink-dim" />
        <span className="text-xs font-medium text-ink">参会者</span>
        <span className="ml-auto text-[11px] text-ink-dim">{participants.length}</span>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {participants.map((p) => {
          const role = parseRole(p.metadata);
          return (
            <div
              key={p.identity}
              className="flex items-center gap-1.5 border-b border-line/60 px-2 py-1 text-[11px]"
            >
              <span className="min-w-0 flex-1 truncate text-ink" title={p.name || p.identity}>
                {p.name || p.identity}
              </span>
              {role === 'host' ? <Badge tone="info">主持</Badge> : null}
              {p.isScreenShareEnabled ? <Badge tone="ok">共享</Badge> : null}
              {p.isMicrophoneEnabled ? (
                <Mic className="h-3 w-3 shrink-0 text-ink-dim" />
              ) : (
                <MicOff className="h-3 w-3 shrink-0 text-danger" />
              )}
              {p.isCameraEnabled ? (
                <Video className="h-3 w-3 shrink-0 text-ink-dim" />
              ) : (
                <VideoOff className="h-3 w-3 shrink-0 text-ink-faint" />
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
}

/* ------------------------------------------------------------ control bar */

function ControlBar({
  code,
  join,
  meeting,
  onMeetingChange,
  onLeave,
  onEnded,
  showPanel,
  onTogglePanel,
}: Props & { showPanel: boolean; onTogglePanel: () => void }) {
  const room = useRoomContext();
  const { localParticipant, isMicrophoneEnabled, isCameraEnabled, isScreenShareEnabled } =
    useLocalParticipant();
  const participants = useParticipants();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [layout, setLayout] = useState('grid');
  const [confirmEnd, setConfirmEnd] = useState(false);

  const isHost = join.participant.role === 'host';
  const hostToken = resolveHostToken(code);
  const recording = useRecording(code, hostToken, isHost);

  const toggleMic = useCallback(async () => {
    try {
      await localParticipant?.setMicrophoneEnabled(!isMicrophoneEnabled);
    } catch (err) {
      setError(describeError(err));
    }
  }, [localParticipant, isMicrophoneEnabled]);

  const toggleCam = useCallback(async () => {
    try {
      await localParticipant?.setCameraEnabled(!isCameraEnabled);
    } catch (err) {
      setError(describeError(err));
    }
  }, [localParticipant, isCameraEnabled]);

  const toggleScreen = useCallback(async () => {
    try {
      await localParticipant?.setScreenShareEnabled(!isScreenShareEnabled, { audio: true });
    } catch (err) {
      setError(describeError(err));
    }
  }, [localParticipant, isScreenShareEnabled]);

  const toggleLock = useCallback(async () => {
    if (!meeting || !hostToken) return;
    setBusy(true);
    setError('');
    try {
      const updated = await patchMeeting(code, hostToken, { locked: !meeting.locked });
      onMeetingChange(updated);
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }, [code, hostToken, meeting, onMeetingChange]);

  const handleEnd = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      if (hostToken) await endMeeting(code, hostToken);
      setConfirmEnd(false);
      onEnded('主持人已结束会议');
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }, [code, hostToken, onEnded]);

  const leave = useCallback(async () => {
    try {
      await room.disconnect();
    } catch {
      // already disconnected
    }
    onLeave();
  }, [room, onLeave]);

  const live = isRecordingLive(recording.recording);

  return (
    <footer className="flex flex-col border-t border-line bg-panel">
      {error || recording.error ? (
        <div className="flex items-center gap-2 border-b border-line px-2 py-1">
          <ErrorText>{error || recording.error}</ErrorText>
          <button
            type="button"
            className="ml-auto text-[11px] text-ink-faint hover:text-ink cursor-pointer"
            onClick={() => {
              setError('');
            }}
          >
            关闭
          </button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-1 px-2 py-1">
        <Button
          variant={isMicrophoneEnabled ? 'subtle' : 'danger'}
          icon={isMicrophoneEnabled ? <Mic className="h-3 w-3" /> : <MicOff className="h-3 w-3" />}
          onClick={toggleMic}
        >
          {isMicrophoneEnabled ? '静音' : '取消静音'}
        </Button>
        <Button
          variant={isCameraEnabled ? 'subtle' : 'danger'}
          icon={isCameraEnabled ? <Video className="h-3 w-3" /> : <VideoOff className="h-3 w-3" />}
          onClick={toggleCam}
        >
          {isCameraEnabled ? '关闭摄像头' : '开启摄像头'}
        </Button>
        <Button
          variant={isScreenShareEnabled ? 'confirm' : 'subtle'}
          icon={<MonitorUp className="h-3 w-3" />}
          onClick={toggleScreen}
        >
          {isScreenShareEnabled ? '停止共享' : '共享屏幕'}
        </Button>

        {isHost ? (
          <>
            <span className="mx-1 h-4 w-px bg-line" />
            {live ? (
              <Button
                variant="danger"
                busy={recording.busy}
                icon={<Square className="h-3 w-3" />}
                onClick={() => void recording.stop()}
              >
                停止录制 {formatDuration(recording.elapsed)}
              </Button>
            ) : (
              <>
                <select
                  className="h-6 rounded border border-line bg-bg px-1 text-[11px] text-ink"
                  value={layout}
                  onChange={(e) => setLayout(e.target.value)}
                  aria-label="录制布局"
                >
                  {LAYOUT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <Button
                  variant="go"
                  busy={recording.busy}
                  icon={<Circle className="h-3 w-3" />}
                  onClick={() => void recording.start(layout)}
                >
                  开始录制
                </Button>
              </>
            )}
            <Button
              variant="subtle"
              busy={busy}
              icon={meeting?.locked ? <Lock className="h-3 w-3" /> : <LockOpen className="h-3 w-3" />}
              onClick={() => void toggleLock()}
            >
              {meeting?.locked ? '解除锁定' : '锁定会议'}
            </Button>
            <Button variant="danger" busy={busy} onClick={() => setConfirmEnd(true)}>
              结束会议
            </Button>
          </>
        ) : null}

        <div className="ml-auto flex items-center gap-1">
          {live ? <Badge tone="danger">录制中 {formatDuration(recording.elapsed)}</Badge> : null}
          <Button
            variant={showPanel ? 'confirm' : 'subtle'}
            icon={<Users className="h-3 w-3" />}
            onClick={onTogglePanel}
          >
            参会者 {participants.length}
          </Button>
          <Button
            variant="danger"
            icon={<PhoneOff className="h-3 w-3" />}
            onClick={() => void leave()}
          >
            离开
          </Button>
        </div>
      </div>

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

export function RoomView({ code, join, meeting, onMeetingChange, onLeave, onEnded }: Props) {
  const [showPanel, setShowPanel] = useState(false);
  const [disconnected, setDisconnected] = useState('');
  const [attempt, setAttempt] = useState(0);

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
      <div className="flex h-full items-center justify-center p-2">
        <div className="flex w-full max-w-sm flex-col gap-2 rounded border border-line bg-panel p-3">
          <div className="text-xs text-ink">{disconnected}</div>
          <div className="flex items-center gap-1">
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
      audio={false}
      video={false}
      onDisconnected={() => void handleDisconnected()}
      className="flex h-full min-h-0 flex-col bg-bg"
    >
      <div className="flex min-h-0 flex-1">
        <div className="min-h-0 min-w-0 flex-1">
          <Stage />
        </div>
        {showPanel ? <ParticipantsPanel /> : null}
      </div>
      <ControlBar
        code={code}
        join={join}
        meeting={meeting}
        onMeetingChange={onMeetingChange}
        onLeave={onLeave}
        onEnded={onEnded}
        showPanel={showPanel}
        onTogglePanel={() => setShowPanel((v) => !v)}
      />
      <RoomAudioRenderer />
    </LiveKitRoom>
  );
}
