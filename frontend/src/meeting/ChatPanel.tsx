import { FileText, Link2, Loader2, Paperclip, Send, Smile, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { listChat, sendChat, sendChatFile } from '../api/endpoints';
import type { ChatMessage, JoinResponse } from '../api/types';
import { Button, ErrorText } from '../components/ui';
import { describeError } from '../lib/errors';
import { formatBytes } from '../lib/format';
import { inputClass as formInputClass } from '../components/ui';
import { useI18n } from '../i18n/I18nProvider';

const EMOJIS = ['😀', '😂', '😊', '😍', '👍', '👏', '🙏', '🎉', '🔥', '❤️', '👌', '🤝', '💡', '✅', '❓', '😢'];

function RichText({ content }: { content: string }) {
  const parts = content.split(/(https?:\/\/[^\s<>"']+)/gi);
  const nodes: ReactNode[] = parts.map((part, index) => {
    if (!/^https?:\/\//i.test(part)) return part;
    return <a key={index} href={part} target="_blank" rel="noopener noreferrer nofollow" className="break-all text-link underline underline-offset-2"><Link2 aria-hidden="true" className="mr-1 inline h-3.5 w-3.5" />{part}</a>;
  });
  return <span className="whitespace-pre-wrap break-words">{nodes}</span>;
}

function timeLabel(value: string, language: 'zh' | 'en'): string {
  return new Date(value).toLocaleTimeString(language === 'zh' ? 'zh-CN' : 'en-US', { hour: '2-digit', minute: '2-digit' });
}

export function ChatPanel({ code, join, onClose }: { code: string; join: JoinResponse; onClose: () => void }) {
  const { t, language } = useI18n();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [content, setContent] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const fileRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const lastIdRef = useRef('');

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const page = await listChat(code, join.token, lastIdRef.current || undefined);
        if (cancelled || page.items.length === 0) {
          if (!cancelled) setLoading(false);
          return;
        }
        lastIdRef.current = page.items[page.items.length - 1].id;
        setMessages((current) => {
          const existing = new Set(current.map((item) => item.id));
          return [...current, ...page.items.filter((item) => !existing.has(item.id))];
        });
        setError('');
        setLoading(false);
      } catch (requestError) {
        if (!cancelled) {
          setError(describeError(requestError));
          setLoading(false);
        }
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [code, join.token]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length]);

  function append(message: ChatMessage) {
    lastIdRef.current = message.id;
    setMessages((current) => [...current, message]);
  }

  async function submit(event?: React.FormEvent) {
    event?.preventDefault();
    const value = content.trim();
    if (!value || busy) return;
    setBusy(true);
    setError('');
    try {
      append(await sendChat(code, join.token, value));
      setContent('');
      setEmojiOpen(false);
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
    }
  }

  async function upload(file: File | undefined) {
    if (!file || busy) return;
    setBusy(true);
    setError('');
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('无法读取所选文件'));
        reader.readAsDataURL(file);
      });
      append(await sendChatFile(code, join.token, file.name, dataUrl.slice(dataUrl.indexOf(',') + 1)));
    } catch (requestError) {
      setError(describeError(requestError));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  return (
    <aside aria-label="会议聊天" className="absolute inset-y-0 right-0 z-20 flex w-[min(24rem,92vw)] shrink-0 flex-col border-l border-line bg-panel shadow-2xl md:static md:w-80 md:shadow-none">
      <header className="flex h-16 items-center gap-2 border-b border-line/80 bg-panel-2/45 px-4">
        <span className="text-sm font-semibold text-ink">会议聊天</span>
        <span className="text-xs text-ink-faint">{t('{count} 条消息', { count: messages.length })}</span>
        <button type="button" aria-label="关闭聊天" className="ml-auto rounded-lg p-2 text-ink-dim hover:bg-panel hover:text-ink" onClick={onClose}><X aria-hidden="true" className="h-4 w-4" /></button>
      </header>
      <div role="log" aria-live="polite" aria-relevant="additions" className="min-h-0 flex-1 overflow-y-auto p-3">
        {loading ? <div className="flex h-24 items-center justify-center text-ink-dim"><Loader2 aria-label="加载聊天" className="h-5 w-5 animate-spin" /></div> : null}
        {!loading && messages.length === 0 ? <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 text-center text-sm text-ink-dim"><Smile aria-hidden="true" className="h-7 w-7 text-ink-faint" /><p>还没有消息，向大家问个好。</p></div> : null}
        <div className="flex flex-col gap-3">
          {messages.map((message) => {
            const own = message.author_identity === join.participant.identity;
            return (
              <article key={message.id} className={`flex flex-col ${own ? 'items-end' : 'items-start'}`}>
                <div className="mb-1 flex items-center gap-2 text-[11px] text-ink-faint"><span>{own ? t('你') : message.author_name}</span><time dateTime={message.created_at}>{timeLabel(message.created_at, language)}</time></div>
                <div className={`max-w-[90%] rounded-2xl px-3 py-2 text-sm leading-6 shadow-sm ${own ? 'rounded-br-md bg-confirm text-white shadow-confirm/15' : 'rounded-bl-md border border-line/60 bg-panel-2 text-ink'}`}>
                  {message.kind === 'file' && message.download_url ? (
                    <div className="flex min-w-0 flex-col gap-2">
                      {message.mime_type?.startsWith('image/') ? <img src={message.download_url} alt={message.file_name || '聊天图片'} className="max-h-56 rounded-lg object-contain" /> : null}
                      <a href={message.download_url} target="_blank" rel="noopener noreferrer" className={`flex items-center gap-2 ${own ? 'text-white underline' : 'text-link'}`}><FileText aria-hidden="true" className="h-4 w-4 shrink-0" /><span className="min-w-0 break-all">{message.file_name}</span><span className="shrink-0 text-xs opacity-80">{formatBytes(message.file_size)}</span></a>
                    </div>
                  ) : <RichText content={message.content} />}
                </div>
              </article>
            );
          })}
        </div>
        <div ref={bottomRef} />
      </div>
      <div className="border-t border-line p-3">
        {error ? <div className="mb-2"><ErrorText>{error}</ErrorText></div> : null}
        {emojiOpen ? <div className="mb-2 grid grid-cols-8 gap-1 rounded-xl border border-line bg-bg p-2">{EMOJIS.map((emoji) => <button key={emoji} type="button" className="flex h-9 cursor-pointer items-center justify-center rounded-lg text-xl hover:bg-panel-2" aria-label={`发送表情 ${emoji}`} onClick={() => { setContent((current) => `${current}${emoji}`); setEmojiOpen(false); }}>{emoji}</button>)}</div> : null}
        <form className="flex flex-col gap-2" onSubmit={submit}>
          <label className="sr-only" htmlFor="chat-message">输入会议聊天消息</label>
          <textarea id="chat-message" className={`${formInputClass} min-h-20 resize-none py-2`} value={content} maxLength={2000} placeholder="发送消息、表情或 https:// 链接" onChange={(event) => setContent(event.target.value)} onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void submit();
            }
          }} />
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" aria-label="选择表情" title="选择表情" icon={<Smile aria-hidden="true" className="h-4 w-4" />} onClick={() => setEmojiOpen((current) => !current)} />
            <Button size="sm" variant="ghost" aria-label="发送文件" title="格式和大小由管理员配置" busy={busy} icon={<Paperclip aria-hidden="true" className="h-4 w-4" />} onClick={() => fileRef.current?.click()} />
            <input ref={fileRef} type="file" className="hidden" onChange={(event) => void upload(event.target.files?.[0])} />
            <Button type="submit" size="sm" variant="confirm" className="ml-auto" busy={busy} disabled={!content.trim()} icon={<Send aria-hidden="true" className="h-4 w-4" />}>发送</Button>
          </div>
        </form>
      </div>
    </aside>
  );
}
