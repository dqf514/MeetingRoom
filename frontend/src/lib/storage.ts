import type { JoinResponse, LoginResponse } from '../api/types';
import { isDesktop } from './desktop';

const DISPLAY_NAME_KEY = 'mc_display_name';
const DEFAULT_HOST_TOKEN_KEY = 'mc_host_token_default';
const AUTH_SESSION_KEY = 'mc_auth_session';
const THEME_KEY = 'mc_theme';

export type Theme = 'light' | 'dark';

export function getTheme(): Theme {
  return safeGet(window.localStorage, THEME_KEY) === 'dark' ? 'dark' : 'light';
}

export function setTheme(theme: Theme): void {
  safeSet(window.localStorage, THEME_KEY, theme);
}

function safeGet(storage: Storage | undefined, key: string): string | null {
  try {
    return storage ? storage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSet(storage: Storage | undefined, key: string, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch {
    // Storage can be unavailable (private mode / sandboxed iframe).
  }
}

function safeRemove(storage: Storage | undefined, key: string): void {
  try {
    storage?.removeItem(key);
  } catch {
    // ignore
  }
}

export function getAuthSession(): LoginResponse | null {
  const desktop = isDesktop();
  const raw = safeGet(desktop ? window.localStorage : window.sessionStorage, AUTH_SESSION_KEY)
    ?? (desktop ? safeGet(window.sessionStorage, AUTH_SESSION_KEY) : null);
  if (!raw) return null;
  try {
    const session = JSON.parse(raw) as LoginResponse;
    if (!session.token || !session.user?.id || (!desktop && new Date(session.expires_at).getTime() <= Date.now())) return null;
    if (desktop) setAuthSession(session);
    return session;
  } catch {
    return null;
  }
}

export function setAuthSession(session: LoginResponse): void {
  const persistent = isDesktop();
  safeSet(persistent ? window.localStorage : window.sessionStorage, AUTH_SESSION_KEY, JSON.stringify(session));
  if (persistent) safeRemove(window.sessionStorage, AUTH_SESSION_KEY);
}

export function clearAuthSession(): void {
  safeRemove(window.localStorage, AUTH_SESSION_KEY);
  safeRemove(window.sessionStorage, AUTH_SESSION_KEY);
}

/* -------------------------------------------------------------- display name */

export function getLastDisplayName(): string {
  return safeGet(window.localStorage, DISPLAY_NAME_KEY) ?? '';
}

export function setLastDisplayName(name: string): void {
  if (name.trim()) safeSet(window.localStorage, DISPLAY_NAME_KEY, name.trim());
}

/* ---------------------------------------------------------------- host token */

export function hostTokenKey(code: string): string {
  return `mc_host_token_${code}`;
}

export function getHostToken(code: string): string {
  return safeGet(window.localStorage, hostTokenKey(code)) ?? safeGet(window.sessionStorage, hostTokenKey(code)) ?? '';
}

export function setHostToken(code: string, token: string): void {
  safeSet(window.localStorage, hostTokenKey(code), token);
  safeRemove(window.sessionStorage, hostTokenKey(code));
}

export function clearHostToken(code: string): void {
  safeRemove(window.localStorage, hostTokenKey(code));
  safeRemove(window.sessionStorage, hostTokenKey(code));
}

export function getDefaultHostToken(): string {
  return safeGet(window.sessionStorage, DEFAULT_HOST_TOKEN_KEY) ?? '';
}

export function setDefaultHostToken(token: string): void {
  if (token.trim()) safeSet(window.sessionStorage, DEFAULT_HOST_TOKEN_KEY, token.trim());
  else safeRemove(window.sessionStorage, DEFAULT_HOST_TOKEN_KEY);
}

/** Host token for a meeting: per-meeting token first, then the toolbar fallback. */
export function resolveHostToken(code: string): string {
  return getHostToken(code) || getDefaultHostToken();
}

/* --------------------------------------------------------------- join session */

export function joinSessionKey(code: string): string {
  return `mc_join_${code}`;
}

function tokenIsCurrent(token: string): boolean {
  try {
    const encoded = token.split('.')[1];
    if (!encoded) return false;
    const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(normalized)) as { exp?: number };
    return typeof payload.exp === 'number' && payload.exp > Date.now() / 1000 + 30;
  } catch {
    return false;
  }
}

export function getJoinSession(code: string): JoinResponse | null {
  const raw = safeGet(window.sessionStorage, joinSessionKey(code));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as JoinResponse;
    if (!parsed?.token || !parsed?.ws_url || parsed.meeting?.meeting_code !== code || !tokenIsCurrent(parsed.token)) {
      safeRemove(window.sessionStorage, joinSessionKey(code));
      return null;
    }
    return parsed;
  } catch {
    safeRemove(window.sessionStorage, joinSessionKey(code));
    return null;
  }
}

export function setJoinSession(code: string, data: JoinResponse): void {
  safeSet(window.sessionStorage, joinSessionKey(code), JSON.stringify(data));
}

export function clearJoinSession(code: string): void {
  safeRemove(window.sessionStorage, joinSessionKey(code));
}

/* --------------------------------------------------------- known passwords */

export function passwordKey(code: string): string {
  return `mc_password_${code}`;
}

/** Password is only known when this browser created the meeting. */
export function getKnownPassword(code: string): string {
  return safeGet(window.sessionStorage, passwordKey(code)) ?? '';
}

export function setKnownPassword(code: string, password: string): void {
  safeSet(window.sessionStorage, passwordKey(code), password);
}


const CLIENT_ID_KEY = 'mc_client_id';

export function getClientId(): string {
  const existing = safeGet(window.localStorage, CLIENT_ID_KEY);
  if (existing && /^[A-Za-z0-9_-]{16,64}$/.test(existing)) return existing;
  const value = globalThis.crypto?.randomUUID?.().replaceAll('-', '') ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
  safeSet(window.localStorage, CLIENT_ID_KEY, value);
  return value;
}
