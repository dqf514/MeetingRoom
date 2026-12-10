import { BarChart3, Check, CheckCircle2, Clock3, Plus, Trash2, UserCheck, Vote, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useLocalParticipant } from '@livekit/components-react';
import { closePoll, createPoll, getCollaborationState, respondCheckIn, startCheckIn, votePoll } from '../api/endpoints';
import type { CollaborationState, JoinResponse } from '../api/types';
import { Badge, Button, ErrorText, Field, Modal, inputClass } from '../components/ui';
import { describeError } from '../lib/errors';

export function CollaborationPanel({ code, join, isHost: initialIsHost, hostToken, onClose }: { code: string; join: JoinResponse; isHost: boolean; hostToken: string; onClose: () => void }) {
  const { localParticipant } = useLocalParticipant();
  let role = initialIsHost ? 'host' : 'participant';
  try {
    role = JSON.parse(localParticipant?.metadata || '{}').role ?? role;
  } catch {
    // Use the join role when metadata is unavailable.
  }
  const isHost = role === 'host';
  const [state, setState] = useState<CollaborationState>({ active_poll: null, active_checkin: null });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pollOpen, setPollOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [duration, setDuration] = useState(60);
  const [anonymous, setAnonymous] = useState(false);
  const [selectedVote, setSelectedVote] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    try {
      setState(await getCollaborationState(code, join.token));
      setError('');
    } catch (requestError) {
      setError(describeError(requestError));
    }
  }, [code, join.token]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  async function run(action: () => Promise<unknown>): Promise<boolean> {
    setBusy(true);
    setError('');
    try {
      await action();
      await load();
      return true;
    } catch (requestError) {
      setError(describeError(requestError));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submitPoll(event: React.FormEvent) {
    event.preventDefault();
    await run(async () => {
      await createPoll(code, hostToken, question.trim(), options.map((option) => option.trim()), anonymous);
      setQuestion('');
      setOptions(['', '']);
      setPollOpen(false);
    });
  }

  const poll = state.active_poll;
  const checkin = state.active_checkin;
  const remaining = checkin ? Math.max(0, Math.ceil((new Date(checkin.deadline).getTime() - now) / 1000)) : 0;

  return (
    <aside aria-label="投票与签到" className="absolute inset-y-0 right-0 z-20 flex w-[min(24rem,92vw)] shrink-0 flex-col border-l border-line bg-panel shadow-2xl md:static md:w-80 md:shadow-none">
      <header className="flex h-16 items-center gap-2 border-b border-line/80 bg-panel-2/45 px-4">
        <Vote aria-hidden="true" className="h-4 w-4 text-link" /><span className="text-sm font-semibold text-ink">投票与签到</span>
        <button type="button" aria-label="关闭投票与签到" className="ml-auto rounded-lg p-2 text-ink-dim hover:bg-panel hover:text-ink" onClick={onClose}><X aria-hidden="true" className="h-4 w-4" /></button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {error ? <div className="mb-3"><ErrorText>{error}</ErrorText></div> : null}
        {isHost ? <div className="mb-4 grid grid-cols-2 gap-2"><Button size="sm" variant="confirm" icon={<Plus aria-hidden="true" className="h-4 w-4" />} onClick={() => setPollOpen(true)}>发起投票</Button><Button size="sm" variant="subtle" busy={busy} icon={<UserCheck aria-hidden="true" className="h-4 w-4" />} onClick={() => void run(() => startCheckIn(code, hostToken, duration))}>签到点名</Button></div> : null}

        {poll ? (
          <section className="rounded-2xl border border-confirm/20 bg-confirm/5 p-4 shadow-sm">
            <div className="flex items-center gap-2"><BarChart3 aria-hidden="true" className="h-4 w-4 text-link" /><Badge tone="info">投票中</Badge><Badge tone={poll.anonymous ? 'muted' : 'ok'}>{poll.anonymous ? '匿名' : '实名'}</Badge><span className="ml-auto text-xs text-ink-faint">{poll.total} 票</span></div>
            <h2 className="mt-3 font-semibold text-ink">{poll.question}</h2>
            <p className="mt-1 text-xs text-ink-dim">{poll.host_name} 发起 · 单选</p>
            <div className="mt-4 flex flex-col gap-2">
              {poll.options.map((option, index) => {
                const count = poll.votes[index] ?? 0;
                const percentage = poll.total ? Math.round(count / poll.total * 100) : 0;
                const voted = poll.user_vote === index;
                return poll.user_vote === null ? (
                  <Button key={index} variant={index === poll.options.length - 1 ? 'ghost' : 'subtle'} className="w-full justify-start" disabled={busy} onClick={() => setSelectedVote(index)}>{option}</Button>
                ) : (
                  <div key={index} className={`rounded-xl border p-3 ${voted ? 'border-confirm bg-confirm/10' : 'border-line bg-panel'}`}>
                    <div className="flex items-center gap-2 text-sm"><span className="min-w-0 flex-1">{option}</span>{voted ? <Check aria-hidden="true" className="h-4 w-4 text-success" /> : null}<span className="text-xs text-ink-dim">{count} 票 · {percentage}%</span></div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line"><div className="h-full rounded-full bg-confirm" style={{ width: `${percentage}%` }} /></div>
                  </div>
                );
              })}
            </div>
            {isHost && !poll.anonymous && poll.ballots.length > 0 ? <div className="mt-4 border-t border-line pt-3"><h3 className="text-xs font-semibold text-ink-dim">实名投票明细</h3><ul className="mt-2 flex flex-col gap-2">{poll.ballots.map((ballot) => <li key={ballot.identity} className="flex items-center justify-between gap-3 text-xs"><span className="truncate text-ink">{ballot.name}</span><span className="shrink-0 text-ink-dim">{poll.options[ballot.option_index] ?? '未知选项'}</span></li>)}</ul></div> : null}
            {isHost && poll.anonymous ? <p className="mt-3 text-xs leading-5 text-ink-faint">匿名投票仅显示各选项汇总，不展示个人选择。</p> : null}
            {isHost ? <Button size="sm" variant="ghost" className="mt-3" disabled={busy} onClick={() => void run(() => closePoll(code, hostToken, poll.id))}>终止投票</Button> : null}
          </section>
        ) : <div className="rounded-2xl border border-dashed border-line p-5 text-center text-sm text-ink-dim">当前没有进行中的投票</div>}

        <section className="mt-4 rounded-2xl border border-line/90 bg-panel p-4 shadow-sm">
          <div className="flex items-center gap-2"><UserCheck aria-hidden="true" className="h-4 w-4 text-success" /><h2 className="font-semibold text-ink">签到点名</h2>{checkin ? <Badge tone="ok">进行中</Badge> : null}</div>
          {checkin ? (
            <div className="mt-3">
              <p className="text-sm text-ink-dim">{checkin.host_name} 发起 · 剩余 {remaining} 秒</p>
              <p className="mt-2 text-xs text-ink-faint">已签到 {checkin.responses.length} 人</p>
              {!isHost ? <Button size="sm" variant={checkin.responded ? 'subtle' : 'go'} className="mt-3 w-full" disabled={checkin.responded || busy} icon={<CheckCircle2 aria-hidden="true" className="h-4 w-4" />} onClick={() => void run(() => respondCheckIn(code, join.token, checkin.id))}>{checkin.responded ? '已签到' : '立即签到'}</Button> : null}
              {isHost && checkin.responses.length > 0 ? <ul className="mt-3 flex flex-col gap-2 border-t border-line pt-3 text-xs text-ink-dim">{checkin.responses.map((response) => <li key={response.identity} className="flex items-center gap-2"><CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 text-success" />{response.name}</li>)}</ul> : null}
            </div>
          ) : <p className="mt-2 text-sm text-ink-dim">当前没有进行中的签到</p>}
          {isHost ? <div className="mt-3 flex items-center gap-2"><Clock3 aria-hidden="true" className="h-4 w-4 text-ink-faint" /><select className={inputClass} value={duration} aria-label="签到时长" onChange={(event) => setDuration(Number(event.target.value))}><option value={30}>30 秒</option><option value={60}>60 秒</option><option value={120}>120 秒</option></select></div> : null}
        </section>
      </div>

      <Modal open={pollOpen} title="发起会议投票" onClose={() => { if (!busy) setPollOpen(false); }} footer={<><Button variant="subtle" disabled={busy} onClick={() => setPollOpen(false)}>取消</Button><Button type="submit" form="poll-form" variant="confirm" busy={busy} disabled={!question.trim() || options.some((option) => !option.trim())}>发布投票</Button></>}>
        <form id="poll-form" className="flex flex-col gap-4" onSubmit={submitPoll}>
          <div role="group" aria-label="投票方式" className="grid grid-cols-2 gap-2"><Button type="button" variant={anonymous ? 'subtle' : 'confirm'} onClick={() => setAnonymous(false)}>实名投票</Button><Button type="button" variant={anonymous ? 'confirm' : 'subtle'} onClick={() => setAnonymous(true)}>匿名投票</Button></div>
          <p className="text-xs leading-5 text-ink-faint">发布后自动附加“弃权（都可以）”选项，表示不倾向任何选项。</p>
          <Field label="投票问题"><input className={inputClass} value={question} maxLength={200} placeholder="例如：下次评审安排在周几？" onChange={(event) => setQuestion(event.target.value)} data-autofocus /></Field>
          <div className="flex flex-col gap-3"><span className="text-sm font-medium text-ink-dim">选项（2–6 个，单选）</span>{options.map((option, index) => <div key={index} className="flex gap-2"><input className={inputClass} value={option} maxLength={100} placeholder={`选项 ${index + 1}`} onChange={(event) => setOptions((current) => current.map((item, itemIndex) => itemIndex === index ? event.target.value : item))} /><Button variant="ghost" aria-label={`删除选项 ${index + 1}`} disabled={options.length <= 2} icon={<Trash2 aria-hidden="true" className="h-4 w-4" />} onClick={() => setOptions((current) => current.filter((_, itemIndex) => itemIndex !== index))} /></div>)}</div>
          {options.length < 6 ? <Button variant="ghost" size="sm" icon={<Plus aria-hidden="true" className="h-4 w-4" />} onClick={() => setOptions((current) => [...current, ''])}>添加选项</Button> : null}
        </form>
      </Modal>

      <Modal open={selectedVote !== null && Boolean(poll)} title="确认投票选择" onClose={() => { if (!busy) setSelectedVote(null); }} footer={<><Button variant="subtle" disabled={busy} onClick={() => setSelectedVote(null)}>重新选择</Button><Button variant="confirm" busy={busy} onClick={() => void run(async () => { if (poll && selectedVote !== null) await votePoll(code, join.token, poll.id, selectedVote); }).then((completed) => { if (completed) setSelectedVote(null); })}>确认投票</Button></>}>
        {poll && selectedVote !== null ? <div className="rounded-xl border border-confirm/30 bg-confirm/10 p-4"><p className="text-xs text-ink-dim">你的选择</p><p className="mt-1 font-semibold text-ink">{poll.options[selectedVote]}</p><p className="mt-2 text-xs leading-5 text-ink-dim">点击“确认投票”后才会提交，本次投票不可修改。</p></div> : null}
      </Modal>
    </aside>
  );
}
