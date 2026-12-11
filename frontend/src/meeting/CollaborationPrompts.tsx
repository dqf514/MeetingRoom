import { CheckCircle2, UserCheck, Vote } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLocalParticipant, useRoomContext } from '@livekit/components-react';
import { RoomEvent, type RemoteParticipant } from 'livekit-client';
import { respondCheckIn, votePoll } from '../api/endpoints';
import type { CheckInState, JoinResponse, PollState } from '../api/types';
import { Badge, Button, ErrorText, Modal } from '../components/ui';
import { describeError } from '../lib/errors';

function roleOf(metadata: string | undefined, fallback: string): string {
  try {
    return JSON.parse(metadata || '{}').role || fallback;
  } catch {
    return fallback;
  }
}

function dismissedKey(code: string): string {
  return `mc_collaboration_dismissed_${code}`;
}

function loadDismissed(code: string): Set<string> {
  try {
    const values = JSON.parse(window.localStorage.getItem(dismissedKey(code)) ?? '[]');
    return new Set(Array.isArray(values) ? values.filter((value): value is string => typeof value === 'string') : []);
  } catch {
    return new Set();
  }
}

export function CollaborationPrompts({ code, join, poll, checkin, suppressed }: { code: string; join: JoinResponse; poll: PollState | null; checkin: CheckInState | null; suppressed: boolean }) {
  const { localParticipant } = useLocalParticipant();
  const room = useRoomContext();
  const isHost = roleOf(localParticipant?.metadata, join.participant.role) === 'host';
  const [dismissed, setDismissed] = useState<Set<string>>(() => loadDismissed(code));
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function persistDismissed(next: Set<string>) {
    window.localStorage.setItem(dismissedKey(code), JSON.stringify([...next].slice(-100)));
  }

  useEffect(() => {
    const receive = (_payload: Uint8Array, _participant: RemoteParticipant | undefined, _kind: unknown, topic: string | undefined) => {
      if (topic === 'meeting-collaboration') window.dispatchEvent(new Event('meeting-collaboration-refresh'));
    };
    room.on(RoomEvent.DataReceived, receive);
    return () => {
      room.off(RoomEvent.DataReceived, receive);
    };
  }, [room]);

  useEffect(() => {
    setSelectedOption(null);
    setError('');
  }, [poll?.id]);

  useEffect(() => {
    if (!suppressed) return;
    setDismissed((current) => {
      const next = new Set(current);
      if (poll) next.add(poll.id);
      if (checkin) next.add(checkin.id);
      persistDismissed(next);
      return next;
    });
  }, [suppressed, poll, checkin]);

  const showPoll = Boolean(!isHost && !suppressed && poll && poll.user_vote === null && !dismissed.has(poll.id));
  const showCheckIn = Boolean(!showPoll && !isHost && !suppressed && checkin && !checkin.responded && !dismissed.has(checkin.id));

  function dismiss(id: string) {
    setDismissed((current) => {
      const next = new Set(current).add(id);
      persistDismissed(next);
      return next;
    });
    setSelectedOption(null);
    setError('');
  }

  async function submitVote() {
    if (!poll || selectedOption === null) return;
    setBusy(true);
    setError('');
    try {
      await votePoll(code, join.token, poll.id, selectedOption);
      dismiss(poll.id);
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  async function submitCheckIn() {
    if (!checkin) return;
    setBusy(true);
    setError('');
    try {
      await respondCheckIn(code, join.token, checkin.id);
      dismiss(checkin.id);
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Modal
        open={showPoll}
        title={selectedOption === null ? '主持人发起投票' : '确认投票选择'}
        onClose={() => { if (!busy && poll) selectedOption === null ? dismiss(poll.id) : setSelectedOption(null); }}
        footer={selectedOption === null ? <Button variant="ghost" onClick={() => poll && dismiss(poll.id)}>稍后处理</Button> : <><Button variant="subtle" disabled={busy} onClick={() => setSelectedOption(null)}>重新选择</Button><Button variant="confirm" busy={busy} icon={<CheckCircle2 aria-hidden="true" className="h-4 w-4" />} onClick={() => void submitVote()}>确认投票</Button></>}
      >
        {poll ? <div className="flex flex-col gap-4">
          <div className="flex items-center gap-2"><Vote aria-hidden="true" className="h-5 w-5 text-link" /><Badge tone={poll.anonymous ? 'muted' : 'info'}>{poll.anonymous ? '匿名投票' : '实名投票'}</Badge></div>
          <div><h2 className="text-base font-semibold text-ink">{poll.question}</h2><p className="mt-1 text-xs text-ink-dim">{poll.host_name} 发起 · 单选{poll.anonymous ? '，其他成员和主持人仅查看汇总' : ''}</p></div>
          {selectedOption === null ? <div className="flex flex-col gap-2">{poll.options.map((option, index) => <Button key={index} variant={index === poll.options.length - 1 ? 'ghost' : 'subtle'} className="w-full justify-start" onClick={() => setSelectedOption(index)}>{option}</Button>)}</div> : <div className="rounded-xl border border-confirm/30 bg-confirm/10 p-4"><p className="text-xs text-ink-dim">你的选择</p><p className="mt-1 font-semibold text-ink">{poll.options[selectedOption]}</p><p className="mt-2 text-xs leading-5 text-ink-dim">点击“确认投票”后才会提交，本次投票不可修改。</p></div>}
          <ErrorText>{error}</ErrorText>
        </div> : null}
      </Modal>

      <Modal
        open={showCheckIn}
        title="主持人发起签到"
        onClose={() => { if (!busy && checkin) dismiss(checkin.id); }}
        footer={<><Button variant="ghost" disabled={busy} onClick={() => checkin && dismiss(checkin.id)}>稍后</Button><Button variant="confirm" busy={busy} icon={<UserCheck aria-hidden="true" className="h-4 w-4" />} onClick={() => void submitCheckIn()}>确认签到</Button></>}
      >
        <div className="text-center"><UserCheck aria-hidden="true" className="mx-auto h-10 w-10 text-success" /><p className="mt-4 text-sm leading-6 text-ink-dim">{checkin?.host_name} 正在点名，请在截止时间前完成签到。</p><ErrorText>{error}</ErrorText></div>
      </Modal>
    </>
  );
}
