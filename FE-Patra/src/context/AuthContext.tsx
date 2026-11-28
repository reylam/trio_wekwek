import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getStoredToken,
  onUnauthorized,
  setOfflinePreviewDemoKey,
  setStoredToken,
} from '@/lib/apiClient';
import { clearSavedCctvListViewState } from '@/lib/cameraThumbnailHelpers';
import { authApi, IS_BACKEND_ENABLED } from '@/services/api';
import { offlineMock } from '@/services/offlineMock';
import type { AuthUserDto } from '@/types';

interface AuthContextValue {
  user: AuthUserDto | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<AuthUserDto>;
  demoLogin: (demoKey: string) => Promise<AuthUserDto>;
  updatePhoneNumber: (noTelp: string) => Promise<AuthUserDto>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<AuthUserDto | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const resetSessionCaches = useCallback(() => {
    queryClient.clear();
    clearSavedCctvListViewState();
  }, [queryClient]);

  useEffect(() => {
    let active = true;

    async function hydrate() {
      const token = getStoredToken();
      if (!token) {
        if (active) setIsLoading(false);
        return;
      }

      if (!IS_BACKEND_ENABLED) {
        if (token.startsWith('mock:')) {
          const demoKey = token.slice('mock:'.length);
          if (active) {
            setUser(offlineMock.getUserByDemoKey(demoKey));
            setIsLoading(false);
          }
          return;
        }
        setStoredToken(null);
        if (active) setIsLoading(false);
        return;
      }

      try {
        const me = await authApi.me();
        if (active) setUser(me);
      } catch {
        setStoredToken(null);
        if (active) setUser(null);
      } finally {
        if (active) setIsLoading(false);
      }
    }

    onUnauthorized(() => {
      setStoredToken(null);
      setOfflinePreviewDemoKey(null);
      resetSessionCaches();
      setUser(null);
    });

    void hydrate();

    return () => {
      active = false;
      onUnauthorized(null);
    };
  }, [resetSessionCaches]);

  const login = useCallback(
    async (email: string, password: string) => {
      const data = await authApi.login(email, password);
      resetSessionCaches();
      setStoredToken(data.token);
      if (data.token.startsWith('mock:')) {
        setOfflinePreviewDemoKey(data.token.slice('mock:'.length));
      } else {
        setOfflinePreviewDemoKey(null);
      }
      setUser(data.user);
      return data.user;
    },
    [resetSessionCaches],
  );

  const demoLogin = useCallback(
    async (demoKey: string) => {
      const data = await authApi.demoLogin(demoKey);
      resetSessionCaches();
      setStoredToken(data.token);
      if (data.token.startsWith('mock:')) {
        setOfflinePreviewDemoKey(demoKey);
      } else {
        setOfflinePreviewDemoKey(null);
      }
      setUser(data.user);
      return data.user;
    },
    [resetSessionCaches],
  );

  const updatePhoneNumber = useCallback(async (noTelp: string) => {
    const updatedUser = await authApi.updatePhoneNumber(noTelp);
    setUser(updatedUser);
    return updatedUser;
  }, []);

  const logout = useCallback(async () => {
    await authApi.logout();
    setStoredToken(null);
    setOfflinePreviewDemoKey(null);
    resetSessionCaches();
    setUser(null);
  }, [resetSessionCaches]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isLoading,
      login,
      demoLogin,
      updatePhoneNumber,
      logout,
    }),
    [user, isLoading, login, demoLogin, updatePhoneNumber, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth harus digunakan di dalam AuthProvider.');
  }
  return ctx;
}
