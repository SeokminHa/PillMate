import { createContext, useContext, useState, useEffect, useCallback, useMemo, ReactNode } from 'react';
import { apiRequest, getApiUrl } from '@/lib/query-client';
import { fetch } from 'expo/fetch';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { cancelAllNotifications, registerForPushNotificationsAsync } from '@/lib/notifications';
import { disablePush } from '@/lib/web-push';

const USER_KEY = 'pillmate_user';

const deviceTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  timezone: string;
  managed: boolean;
}

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string, displayName: string, timezone?: string) => Promise<void>;
  pair: (code: string) => Promise<void>;
  needsPairing: boolean;
  sessionLost: () => Promise<void>;
  logout: () => Promise<void>;
  updateProfile: (data: { displayName?: string; timezone?: string; username?: string }) => Promise<void>;
  pendingRequestCount: number;
  refreshPendingCount: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUserState] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [needsPairing, setNeedsPairing] = useState(false);
  const [pendingRequestCount, setPendingRequestCount] = useState(0);

  const setUser = useCallback((next: AuthUser | null) => {
    setUserState(next);
    (next ? AsyncStorage.setItem(USER_KEY, JSON.stringify(next)) : AsyncStorage.removeItem(USER_KEY)).catch(() => {});
  }, []);

  // A parent has no password, so a lost session leads back to the code screen.
  const sessionLost = useCallback(async () => {
    const saved = await AsyncStorage.getItem(USER_KEY).catch(() => null);
    if (saved && JSON.parse(saved).managed) {
      setNeedsPairing(true);
      setUserState(null);
    } else {
      setUser(null);
    }
  }, [setUser]);

  // Dose dates and reminders follow the timezone of the phone in use.
  const signedIn = useCallback(async (data: AuthUser) => {
    const timezone = deviceTimezone();
    if (timezone && timezone !== data.timezone) {
      try {
        data = await (await apiRequest('PUT', '/api/auth/profile', { timezone })).json();
      } catch {}
    }
    setUser(data);
  }, [setUser]);

  useEffect(() => {
    checkAuth();
  }, []);

  const registerPushToken = useCallback(async () => {
    try {
      const token = await registerForPushNotificationsAsync();
      if (token) {
        await apiRequest('POST', '/api/push-token', { token }).catch(() => {});
      }
    } catch {}
  }, []);

  const deregisterPushToken = useCallback(async () => {
    try {
      await apiRequest('DELETE', '/api/push-token').catch(() => {});
    } catch {}
  }, []);

  const refreshPendingCount = useCallback(async () => {
    try {
      const baseUrl = getApiUrl();
      const [connRes, groupRes] = await Promise.all([
        fetch(new URL('/api/connections/pending-count', baseUrl).toString(), { credentials: 'include' }),
        fetch(new URL('/api/groups/pending-count', baseUrl).toString(), { credentials: 'include' }),
      ]);
      let total = 0;
      if (connRes.ok) { const d = await connRes.json(); total += (d.count || 0); }
      if (groupRes.ok) { const d = await groupRes.json(); total += (d.count || 0); }
      setPendingRequestCount(total);
    } catch {}
  }, []);

  useEffect(() => {
    if (!user || user.managed) {
      setPendingRequestCount(0);
      return;
    }
    refreshPendingCount();
    const interval = setInterval(refreshPendingCount, 15000);
    return () => clearInterval(interval);
  }, [user, refreshPendingCount]);

  const checkAuth = async () => {
    try {
      const baseUrl = getApiUrl();
      const url = new URL('/api/auth/me', baseUrl);
      const res = await fetch(url.toString(), { credentials: 'include' });
      if (res.ok) {
        const data = await res.json();
        await signedIn(data);
        registerPushToken();
      } else if (res.status === 401) {
        await sessionLost();
      } else {
        throw new Error(`${res.status}`);
      }
    } catch {
      // Being offline is not being signed out.
      const saved = await AsyncStorage.getItem(USER_KEY).catch(() => null);
      if (saved) setUserState(JSON.parse(saved));
    } finally {
      setIsLoading(false);
    }
  };

  const login = useCallback(async (username: string, password: string) => {
    const res = await apiRequest('POST', '/api/auth/login', { username, password });
    const data = await res.json();
    await signedIn(data);
    registerPushToken();
  }, [registerPushToken, signedIn]);

  const register = useCallback(async (username: string, password: string, displayName: string, timezone: string = deviceTimezone()) => {
    const res = await apiRequest('POST', '/api/auth/register', { username, password, displayName, timezone });
    const data = await res.json();
    await signedIn(data);
    registerPushToken();
  }, [registerPushToken, signedIn]);

  const pair = useCallback(async (code: string) => {
    const res = await apiRequest('POST', '/api/care/pair', { code, timezone: deviceTimezone() });
    setUser(await res.json());
  }, [setUser]);

  const logout = useCallback(async () => {
    await deregisterPushToken();
    await disablePush().catch(() => {});
    await cancelAllNotifications().catch(() => {});
    await apiRequest('POST', '/api/auth/logout');
    setUser(null);
  }, [deregisterPushToken, setUser]);

  const updateProfile = useCallback(async (data: { displayName?: string; timezone?: string; username?: string }) => {
    const res = await apiRequest('PUT', '/api/auth/profile', data);
    const updated = await res.json();
    setUser(updated);
  }, [setUser]);

  const value = useMemo(() => ({
    user, isLoading, login, register, pair, needsPairing, sessionLost, logout, updateProfile,
    pendingRequestCount, refreshPendingCount,
  }), [user, isLoading, login, register, pair, needsPairing, sessionLost, logout, updateProfile, pendingRequestCount, refreshPendingCount]);

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
