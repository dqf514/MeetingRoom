import { invoke, isTauri } from '@tauri-apps/api/core';
import { translateError } from '../i18n/core';

const SERVER_ORIGIN_KEY = 'meetingroom_server_origin';

export function isDesktop(): boolean {
  return isTauri();
}

export function normalizeServerOrigin(value: string): string {
  const url = new URL(value.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error(translateError('请输入有效的 HTTP 或 HTTPS 服务器地址'));
  return url.origin;
}

export function getDesktopServerOrigin(): string {
  if (!isDesktop()) return '';
  const saved = window.localStorage.getItem(SERVER_ORIGIN_KEY);
  return (saved || import.meta.env.VITE_DESKTOP_SERVER_ORIGIN || 'https://vc.hmvic.cn').replace(/\/+$/, '');
}

export function setDesktopServerOrigin(value: string): void {
  window.localStorage.setItem(SERVER_ORIGIN_KEY, normalizeServerOrigin(value));
}

export function getMeetingWebOrigin(): string {
  return getDesktopServerOrigin() || window.location.origin;
}

export async function openDesktopAnnotations(): Promise<void> {
  if (isDesktop()) await invoke('open_annotation_tools');
}

export async function closeDesktopAnnotations(): Promise<void> {
  if (isDesktop()) await invoke('close_annotation_tools');
}


export async function showMeetingNotification(title: string, body: string): Promise<void> {
  if (isDesktop()) {
    await invoke('show_meeting_notification', { title, body });
    return;
  }
  if ('Notification' in window && Notification.permission === 'granted') {
    const notification = new Notification(title, { body, icon: '/favicon.png' });
    notification.onclick = () => window.focus();
  }
}
