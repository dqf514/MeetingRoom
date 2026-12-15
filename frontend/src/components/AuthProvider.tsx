import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { changePassword as changePasswordRequest, getCurrentUser, login as loginRequest, loginWithEmail as emailLoginRequest, logout as logoutRequest, ssoExchange as ssoExchangeRequest, updateAvatar as updateAvatarRequest, updateProfile as updateProfileRequest } from '../api/endpoints';
import type { LoginResponse, User } from '../api/types';
import { ApiError } from '../api/client';
import { clearAuthSession, getAuthSession, setAuthSession } from '../lib/storage';

const SESSION_EXPIRED_EVENT = 'mc:session-expired';

type AuthContextValue = {
  user: User | null;
  token: string;
  loading: boolean;
  login: (username: string, password: string, captchaId: string, captchaAnswer: string) => Promise<void>;
  loginWithEmail: (email: string, code: string) => Promise<void>;
  loginWithSso: (ticket: string) => Promise<void>;
  logout: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  updateProfile: (profile: { display_name: string; email: string; phone: string }) => Promise<void>;
  updateAvatar: (contentBase64: string | null) => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<LoginResponse | null>(() => getAuthSession());
  const [loading, setLoading] = useState(() => Boolean(getAuthSession()));

  useEffect(() => {
    const current = getAuthSession();
    if (!current) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    void getCurrentUser(current.token)
      .then((user) => {
        if (cancelled) return;
        const next = { ...current, user };
        setAuthSession(next);
        setSession(next);
      })
      .catch((error: unknown) => {
        if (!cancelled && error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          clearAuthSession();
          setSession(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const expire = () => {
      clearAuthSession();
      setSession(null);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, expire);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, expire);
  }, []);

  const login = useCallback(async (username: string, password: string, captchaId: string, captchaAnswer: string) => {
    const next = await loginRequest(username, password, captchaId, captchaAnswer);
    setAuthSession(next);
    setSession(next);
  }, []);

  const loginWithEmail = useCallback(async (email: string, code: string) => {
    const next = await emailLoginRequest(email.trim().toLowerCase(), code.trim());
    setAuthSession(next);
    setSession(next);
  }, []);

  const loginWithSso = useCallback(async (ticket: string) => {
    const next = await ssoExchangeRequest(ticket);
    setAuthSession(next);
    setSession(next);
  }, []);

  const logout = useCallback(async () => {
    const current = session;
    clearAuthSession();
    setSession(null);
    if (current) await logoutRequest(current.token).catch(() => undefined);
  }, [session]);

  const changePassword = useCallback(async (currentPassword: string, newPassword: string) => {
    if (!session) throw new Error('请先登录');
    const user = await changePasswordRequest(session.token, currentPassword, newPassword);
    const next = { ...session, user };
    setAuthSession(next);
    setSession(next);
  }, [session]);

  const updateProfile = useCallback(async (profile: { display_name: string; email: string; phone: string }) => {
    if (!session) throw new Error('请先登录');
    const user = await updateProfileRequest(session.token, profile);
    const next = { ...session, user };
    setAuthSession(next);
    setSession(next);
  }, [session]);

  const updateAvatar = useCallback(async (contentBase64: string | null) => {
    if (!session) throw new Error('请先登录');
    const user = await updateAvatarRequest(session.token, contentBase64);
    const next = { ...session, user };
    setAuthSession(next);
    setSession(next);
  }, [session]);

  const value = useMemo<AuthContextValue>(() => ({
    user: session?.user ?? null,
    token: session?.token ?? '',
    loading,
    login,
    loginWithEmail,
    loginWithSso,
    logout,
    changePassword,
    updateProfile,
    updateAvatar,
  }), [session, loading, login, loginWithEmail, loginWithSso, logout, changePassword, updateProfile, updateAvatar]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth 必须在 AuthProvider 内使用');
  return value;
}
