import { Check, Mic, UserRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLocalParticipant, useRoomContext } from '@livekit/components-react';
import { RoomEvent, type RemoteParticipant, type Room } from 'livekit-client';
import { acceptMicrophoneInvitation, createMicrophoneInvitation, transferHost } from '../api/endpoints';
import type { JoinResponse } from '../api/types';
import { Button, ErrorText, Modal } from '../components/ui';
import { describeError } from '../lib/errors';
import { setHostToken as saveHostToken } from '../lib/storage';

const CONTROL_TOPIC = 'meeting-media-control';

export function MicrophoneInviteButton({ code, hostToken, identity, displayName }: { code: string; hostToken: string; identity: string; displayName: string }) {
  const room = useRoomContext();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  async function invite() {
    setBusy(true);
    setError('');
    try {
      const invitation = await createMicrophoneInvitation(code, hostToken, identity);
      const payload = new TextEncoder().encode(JSON.stringify({ type: 'microphone_invitation', token: invitation.token }));
      await room.localParticipant.publishData(payload, {
        reliable: true,
        topic: CONTROL_TOPIC,
        destinationIdentities: [identity],
      });
      setSent(true);
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span title={error || `邀请 ${displayName} 开启麦克风`}>
      <Button
        size="xs"
        variant={sent ? 'subtle' : 'confirm'}
        busy={busy}
        disabled={!hostToken}
        icon={sent ? <Check aria-hidden="true" className="h-3.5 w-3.5" /> : <Mic aria-hidden="true" className="h-3.5 w-3.5" />}
        onClick={() => void invite()}
        aria-label={`${sent ? '再次' : ''}邀请 ${displayName} 发言`}
      >{sent ? '再次邀请' : error ? '重试邀请' : '邀请发言'}</Button>
    </span>
  );
}

export function MicrophoneInvitationListener({ code, join }: { code: string; join: JoinResponse }) {
  const room = useRoomContext();
  const { localParticipant } = useLocalParticipant();
  const [invitationToken, setInvitationToken] = useState('');
  const [hostName, setHostName] = useState('主持人');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const receive = (payload: Uint8Array, participant: RemoteParticipant | undefined, _kind: unknown, topic: string | undefined) => {
      if (topic !== CONTROL_TOPIC || !participant) return;
      try {
        const message = JSON.parse(new TextDecoder().decode(payload)) as { type?: string; token?: string };
        if (message.type !== 'microphone_invitation' || !message.token) return;
        setHostName(participant.name || '主持人');
        setError('');
        setInvitationToken(message.token);
      } catch {
        // Ignore unrelated or malformed control messages.
      }
    };
    room.on(RoomEvent.DataReceived, receive);
    return () => {
      room.off(RoomEvent.DataReceived, receive);
    };
  }, [room]);

  async function accept() {
    setBusy(true);
    setError('');
    try {
      await acceptMicrophoneInvitation(code, join.participant.identity, invitationToken, join.token);
      await localParticipant.setMicrophoneEnabled(true);
      setInvitationToken('');
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={Boolean(invitationToken)}
      title="主持人邀请你发言"
      onClose={() => { if (!busy) setInvitationToken(''); }}
      footer={
        <>
          <Button variant="subtle" disabled={busy} onClick={() => setInvitationToken('')}>暂不发言</Button>
          <Button variant="confirm" busy={busy} icon={<Mic aria-hidden="true" className="h-4 w-4" />} onClick={() => void accept()}>接受并开启麦克风</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm leading-6 text-ink-dim"><span className="font-medium text-ink">{hostName}</span> 邀请你开启麦克风。确认后，浏览器可能会请求麦克风使用权限。</p>
        <p className="rounded-xl border border-line/70 bg-panel-2/50 p-3 text-xs leading-5 text-ink-dim">只会在本次确认后开启麦克风，摄像头仍保持关闭。你可以随时在会议控制栏重新静音。</p>
        <ErrorText>{error}</ErrorText>
      </div>
    </Modal>
  );
}


export async function transferHostToParticipant(room: Room, code: string, hostToken: string, identity: string): Promise<void> {
  const transferred = await transferHost(code, hostToken, identity);
  const payload = new TextEncoder().encode(JSON.stringify({ type: 'host_transfer', token: transferred.host_token }));
  await room.localParticipant.publishData(payload, {
    reliable: true,
    topic: CONTROL_TOPIC,
    destinationIdentities: [identity],
  });
}

export function HostTransferButton({ code, hostToken, identity, displayName }: { code: string; hostToken: string; identity: string; displayName: string }) {
  const room = useRoomContext();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function transfer() {
    setBusy(true);
    setError('');
    try {
      await transferHostToParticipant(room, code, hostToken, identity);
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span title={error || `将主持人转让给 ${displayName}`}>
      <Button size="xs" variant="subtle" busy={busy} disabled={!hostToken} icon={<UserRound aria-hidden="true" className="h-3.5 w-3.5" />} onClick={() => void transfer()} aria-label={`将主持人转让给 ${displayName}`}>转让主持</Button>
    </span>
  );
}

export function HostTransferListener({ code, onHostToken }: { code: string; onHostToken: (token: string) => void }) {
  const room = useRoomContext();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const receive = (payload: Uint8Array, _participant: RemoteParticipant | undefined, _kind: unknown, topic: string | undefined) => {
      if (topic !== CONTROL_TOPIC) return;
      try {
        const message = JSON.parse(new TextDecoder().decode(payload)) as { type?: string; token?: string };
        if (message.type !== 'host_transfer' || !message.token) return;
        saveHostToken(code, message.token);
        onHostToken(message.token);
        setVisible(true);
      } catch {
        // Ignore unrelated or malformed control messages.
      }
    };
    room.on(RoomEvent.DataReceived, receive);
    return () => {
      room.off(RoomEvent.DataReceived, receive);
    };
  }, [room, code, onHostToken]);

  useEffect(() => {
    if (!visible) return;
    const timer = window.setTimeout(() => setVisible(false), 6000);
    return () => window.clearTimeout(timer);
  }, [visible]);

  if (!visible) return null;
  return <div role="status" className="fixed bottom-24 left-1/2 z-40 -translate-x-1/2 rounded-xl border border-go/40 bg-panel px-4 py-3 text-sm font-medium text-success shadow-2xl">你已成为会议主持人</div>;
}
