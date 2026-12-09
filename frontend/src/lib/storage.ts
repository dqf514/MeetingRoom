import type { JoinResponse } from '../api/types';

const ACCESS_CODE_KEY = 'mc_access_code';
const DISPLAY_NAME_KEY = 'mc_display_name';
const DEFAULT_HOST_TOKEN_KEY = 'mc_host_token_default';

export const ACCESS_CODE_EVENT = 'mc:access-code-change';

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

/* --------------------------------------------------------------- access code */

export function getAccessCode(): string {
  return safeGet(window.localStorage, ACCESS_CODE_KEY) ?? '';
}

export function setAccessCode(code: string): void {
  safeSet(window.localStorage, ACCESS_CODE_KEY, code.trim());
  window.dispatchEvent(new CustomEvent(ACCESS_CODE_EVENT));
}

export function clearAccessCode(): void {
  safeRemove(window.localStorage, ACCESS_CODE_KEY);
  window.dispatchEvent(new CustomEvent(ACCESS_CODE_EVENT));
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
  return safeGet(window.sessionStorage, hostTokenKey(code)) ?? '';
}

export function setHostToken(code: string, token: string): void {
  safeSet(window.sessionStorage, hostTokenKey(code), token);
}

export function clearHostToken(code: string): void {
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

export function getJoinSession(code: string): JoinResponse | null {
  const raw = safeGet(window.sessionStorage, joinSessionKey(code));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as JoinResponse;
    if (!parsed?.token || !parsed?.ws_url || parsed.meeting?.meeting_code !== code) return null;
    return parsed;
  } catch {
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
