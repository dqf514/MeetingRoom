import { useState } from 'react';
import type { TrackReference } from '@livekit/components-react';
import { endAnnotationSession, sendChatFile } from '../api/endpoints';
import type { JoinResponse, Meeting } from '../api/types';
import { Button, ErrorText, Modal } from '../components/ui';
import { describeError } from '../lib/errors';
import { AnnotationStage } from './AnnotationStage';

export function ScreenShareView({ trackRef, code, join, meeting, hostToken, onMeetingChange, onSessionEnd }: { trackRef: TrackReference; code: string; join: JoinResponse; meeting: Meeting; hostToken: string; onMeetingChange: (meeting: Meeting) => void; onSessionEnd: (snapshot: string) => void }) {
  return <AnnotationStage trackRef={trackRef} code={code} join={join} meeting={meeting} hostToken={hostToken} onMeetingChange={onMeetingChange} onSessionEnd={onSessionEnd} />;
}

export function AnnotationSessionPrompt({ code, join, snapshot, onClose }: { code: string; join: JoinResponse; snapshot: string | null; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function finish(save: boolean) {
    setBusy(true);
    setError('');
    try {
      if (save && snapshot) {
        const name = `会议截图_${new Date().toISOString().replace(/[:.]/g, '-')}.jpg`;
        await sendChatFile(code, join.token, name, snapshot.slice(snapshot.indexOf(',') + 1));
      }
      await endAnnotationSession(code, join.token);
      onClose();
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={snapshot !== null} title="保存本次共享画面与标记？" onClose={() => { if (!busy) void finish(false); }} footer={<><Button variant="subtle" busy={busy} onClick={() => void finish(false)}>不保存，直接清空</Button><Button variant="confirm" busy={busy} disabled={!snapshot} onClick={() => void finish(true)}>保存为会议附件并清空</Button></>}>
      <p className="text-sm leading-6 text-ink-dim">共享已停止或正在切换。保存后，截图会进入会议聊天和会议历史，当前画面上的全部标记随后清空。</p>
      {snapshot ? <img src={snapshot} alt="本次共享画面与标记预览" className="mt-4 max-h-64 w-full rounded-xl border border-line object-contain" /> : <p className="mt-3 text-xs text-warn-ink">当前画面帧不可用，只能清空标记。</p>}
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}
