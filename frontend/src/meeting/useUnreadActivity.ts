import { useEffect, useRef, useState } from 'react';
import { getCollaborationState, listChat } from '../api/endpoints';
import type { CollaborationState } from '../api/types';

const POLL_INTERVAL_MS = 3000;

export function useUnreadActivity(
  code: string,
  participantToken: string,
  identity: string,
  chatVisible: boolean,
  collaborationVisible: boolean,
) {
  const [chatUnread, setChatUnread] = useState(0);
  const [collaborationUnread, setCollaborationUnread] = useState(0);
  const [collaborationState, setCollaborationState] = useState<CollaborationState>({ active_poll: null, active_checkin: null });
  const chatVisibleRef = useRef(chatVisible);
  const collaborationVisibleRef = useRef(collaborationVisible);
  const lastChatIdRef = useRef('');
  const seenCollaborationRef = useRef(new Set<string>());

  useEffect(() => {
    chatVisibleRef.current = chatVisible;
    if (chatVisible) setChatUnread(0);
  }, [chatVisible]);

  useEffect(() => {
    collaborationVisibleRef.current = collaborationVisible;
    if (collaborationVisible) setCollaborationUnread(0);
  }, [collaborationVisible]);

  useEffect(() => {
    let cancelled = false;
    lastChatIdRef.current = '';
    setChatUnread(0);

    const load = async () => {
      try {
        const page = await listChat(code, participantToken, lastChatIdRef.current || undefined);
        if (cancelled || page.items.length === 0) return;
        lastChatIdRef.current = page.items[page.items.length - 1].id;
        if (chatVisibleRef.current) {
          setChatUnread(0);
          return;
        }
        const incoming = page.items.filter((item) => item.author_identity !== identity).length;
        if (incoming > 0) setChatUnread((current) => current + incoming);
      } catch {
        return;
      }
    };

    void load();
    const timer = window.setInterval(() => void load(), POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [code, participantToken, identity]);

  useEffect(() => {
    let cancelled = false;
    seenCollaborationRef.current = new Set<string>();
    setCollaborationUnread(0);

    const load = async () => {
      try {
        const state = await getCollaborationState(code, participantToken);
        if (cancelled) return;
        setCollaborationState(state);
        const activeIds = [state.active_poll?.id, state.active_checkin?.id].filter((id): id is string => Boolean(id));
        const incoming = activeIds.filter((id) => !seenCollaborationRef.current.has(id));
        activeIds.forEach((id) => seenCollaborationRef.current.add(id));
        if (collaborationVisibleRef.current) {
          setCollaborationUnread(0);
        } else if (incoming.length > 0) {
          setCollaborationUnread((current) => current + incoming.length);
        }
      } catch {
        return;
      }
    };

    void load();
    window.addEventListener('meeting-collaboration-refresh', load);
    const timer = window.setInterval(() => void load(), POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.removeEventListener('meeting-collaboration-refresh', load);
      window.clearInterval(timer);
    };
  }, [code, participantToken]);

  return { chatUnread, collaborationUnread, collaborationState };
}
