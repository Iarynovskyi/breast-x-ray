import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import {
  ApiError,
  apiFetch,
  PASSWORD_REQUIRED_EVENT,
  send,
  setCsrfToken,
  UNAUTHORIZED_EVENT,
} from '../api/client';
import type { Me, Role } from '../api/types';
import { applyLang, consumeChosenLang, isLang, type Lang, markLangChosen } from '../i18n';

export type SignedOutReason = 'expired' | 'logout' | null;

export interface AuthState {
  me: Me | null;
  loading: boolean;
  reason: SignedOutReason;
  login(login: string, password: string): Promise<Me>;
  logout(): Promise<void>;
  changePassword(currentPassword: string, newPassword: string): Promise<Me>;
  setMe(me: Me): void;
  refresh(): Promise<Me | null>;
  setLanguage(lang: Lang): Promise<void>;
  hasRole(...roles: Role[]): boolean;
}

const AuthContext = createContext<AuthState | null>(null);

export const ME_KEY = ['me'] as const;

export async function fetchMe(): Promise<Me | null> {
  try {
    const res = await apiFetch('/api/auth/me', { headers: { Accept: 'application/json' } }, false);
    return (await res.json()) as Me;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) return null;
    throw e;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const { data, isLoading, refetch } = useQuery({
    queryKey: ME_KEY,
    queryFn: fetchMe,
    staleTime: Infinity,
    retry: 1,
    refetchOnWindowFocus: false,
  });
  const me = data ?? null;
  const [reason, setReason] = useState<SignedOutReason>(null);

  useEffect(() => setCsrfToken(me?.csrfToken ?? ''), [me]);
  const profileLang = me?.user.locale;
  useEffect(() => {
    if (isLang(profileLang)) void applyLang(profileLang);
  }, [profileLang]);

  const signOut = useCallback(
    (why: SignedOutReason) => {
      setReason(why);
      setCsrfToken('');
      qc.setQueryData(ME_KEY, null);
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== ME_KEY[0] });
    },
    [qc],
  );

  useEffect(() => {
    const onUnauthorized = () => {
      if (qc.getQueryData(ME_KEY)) signOut('expired');
    };
    const onPassword = () => void refetch();
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    window.addEventListener(PASSWORD_REQUIRED_EVENT, onPassword);
    return () => {
      window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
      window.removeEventListener(PASSWORD_REQUIRED_EVENT, onPassword);
    };
  }, [qc, refetch, signOut]);

  const setMe = useCallback((m: Me) => qc.setQueryData(ME_KEY, m), [qc]);

  const value = useMemo<AuthState>(
    () => ({
      me,
      loading: isLoading,
      reason,
      async login(login, password) {
        let m = await send<Me>('POST', '/api/auth/login', { login, password }, { notify: false });
        setReason(null);
        setCsrfToken(m.csrfToken);
        const chosen = consumeChosenLang();
        if (chosen && chosen !== m.user.locale) {
          m = await send<Me>('PATCH', '/api/auth/me', { locale: chosen }).catch(() => m);
        }
        qc.setQueryData(ME_KEY, m);
        return m;
      },
      async logout() {
        try {
          await send('POST', '/api/auth/logout', undefined, { notify: false });
        } catch {}
        signOut('logout');
      },
      async changePassword(currentPassword, newPassword) {
        const m = await send<Me>('POST', '/api/auth/password', { currentPassword, newPassword });
        qc.setQueryData(ME_KEY, m);
        return m;
      },
      setMe,
      async refresh() {
        const m = await fetchMe();
        if (m) qc.setQueryData(ME_KEY, m);
        else if (qc.getQueryData(ME_KEY)) signOut('expired');
        return m;
      },
      async setLanguage(lang) {
        await applyLang(lang);
        if (!qc.getQueryData(ME_KEY)) {
          markLangChosen(lang);
          return;
        }
        const m = await send<Me>('PATCH', '/api/auth/me', { locale: lang }).catch(() => null);
        if (m) qc.setQueryData(ME_KEY, m);
        void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== ME_KEY[0] });
      },
      hasRole: (...roles) => Boolean(me?.user.roles.some((r) => roles.includes(r))),
    }),
    [me, isLoading, reason, qc, setMe, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth: no AuthProvider');
  return ctx;
}
