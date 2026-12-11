import { Bell, CalendarClock, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { acknowledgeReminder, listReminders } from '../api/endpoints';
import type { MeetingReminder } from '../api/types';
import { showMeetingNotification } from '../lib/desktop';
import { formatDateTime } from '../lib/format';
import { useAuth } from './AuthProvider';
import { useI18n } from '../i18n/I18nProvider';
import { Button } from './ui';

export function ReminderCenter() {
  const { token, user } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();
  const [items, setItems] = useState<MeetingReminder[]>([]);
  const notified = useRef(new Set<string>());

  useEffect(() => {
    if (!token || !user) {
      setItems([]);
      notified.current.clear();
      return;
    }
    let active = true;
    async function load() {
      try {
        const page = await listReminders(token);
        if (!active) return;
        setItems((current) => {
          const merged = new Map(current.map((item) => [item.id, item]));
          page.items.forEach((item) => merged.set(item.id, item));
          return [...merged.values()].sort((a, b) => a.remind_at.localeCompare(b.remind_at)).slice(0, 10);
        });
        for (const item of page.items) {
          if (notified.current.has(item.id)) continue;
          notified.current.add(item.id);
          void showMeetingNotification(t('会议提醒：{title}', { title: item.title }), t('{time} · 会议号 {code}', { time: formatDateTime(item.scheduled_start_at), code: item.meeting_code })).catch(() => undefined);
        }
      } catch {
        return;
      }
    }
    void load();
    const timer = window.setInterval(() => void load(), 30000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [token, user]);

  async function dismiss(id: string) {
    setItems((current) => current.filter((item) => item.id !== id));
    if (token) await acknowledgeReminder(token, id).catch(() => undefined);
  }

  if (!items.length) return null;
  return (
    <aside aria-label="会议提醒" aria-live="polite" className="fixed right-4 top-20 z-50 flex w-[min(380px,calc(100vw-32px))] flex-col gap-3">
      {items.map((item) => <section key={item.id} className="rounded-2xl border border-confirm/30 bg-panel p-4 text-ink shadow-panel">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-confirm/10 text-link"><Bell aria-hidden="true" className="h-5 w-5" /></span>
          <div className="min-w-0 flex-1"><h2 className="truncate font-semibold">{item.title}</h2><p className="mt-1 flex items-center gap-1.5 text-xs text-ink-dim"><CalendarClock aria-hidden="true" className="h-3.5 w-3.5" />{formatDateTime(item.scheduled_start_at)}</p><p className="mt-1 font-mono text-xs tracking-wider text-ink-faint">{item.meeting_code}</p></div>
          <button type="button" className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl text-ink-dim transition-colors hover:bg-panel-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus" aria-label={`关闭 ${item.title} 提醒`} onClick={() => void dismiss(item.id)}><X aria-hidden="true" className="h-4 w-4" /></button>
        </div>
        <div className="mt-3 flex justify-end gap-2"><Button variant="ghost" size="sm" onClick={() => void dismiss(item.id)}>稍后</Button><Button variant="confirm" size="sm" onClick={() => { void dismiss(item.id); navigate(`/m/${item.meeting_code}`); }}>进入会议</Button></div>
      </section>)}
    </aside>
  );
}
