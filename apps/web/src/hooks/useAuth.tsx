import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AuthResponse, CurrentUser, LoginInput, RegisterInput } from '@nexus/shared';
import { api, authLogin, refreshSession, setAccessToken, subscribeAuth } from '@/services/api';

interface AuthState {
  user: CurrentUser | null;
  status: 'loading' | 'authenticated' | 'anonymous';
  login: (input: LoginInput) => Promise<CurrentUser>;
  register: (input: RegisterInput) => Promise<CurrentUser>;
  logout: () => Promise<void>;
  setUser: (u: CurrentUser) => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<CurrentUser | null>(null);
  const [status, setStatus] = useState<AuthState['status']>('loading');
  const qc = useQueryClient();

  useEffect(() => {
    subscribeAuth((auth: AuthResponse | null) => {
      setUserState(auth?.user ?? null);
      setStatus(auth ? 'authenticated' : 'anonymous');
    });
    refreshSession().then((r) => { if (!r) setStatus('anonymous'); });
  }, []);

  // Proactively refresh shortly before the access token expires.
  useEffect(() => {
    if (status !== 'authenticated') return;
    const t = setInterval(() => void refreshSession(), 12 * 60 * 1000);
    return () => clearInterval(t);
  }, [status]);

  const login = useCallback(async (input: LoginInput) => {
    const res = await api.post<AuthResponse>('/auth/login', input);
    authLogin(res);
    qc.invalidateQueries();
    return res.user;
  }, [qc]);

  const register = useCallback(async (input: RegisterInput) => {
    const res = await api.post<AuthResponse>('/auth/register', input);
    authLogin(res);
    qc.invalidateQueries();
    return res.user;
  }, [qc]);

  const logout = useCallback(async () => {
    await api.post('/auth/logout').catch(() => {});
    setAccessToken(null);
    setUserState(null);
    setStatus('anonymous');
    qc.clear();
  }, [qc]);

  const value = useMemo(() => ({ user, status, login, register, logout, setUser: setUserState }), [user, status, login, register, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
