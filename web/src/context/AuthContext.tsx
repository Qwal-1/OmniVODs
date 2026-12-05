import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, type AuthUser } from '../api/client';
import { localStore } from '../lib/localStore';

interface AuthContextValue {
  user: AuthUser | null;
  providers: string[];
  siteContact: string;
  siteContactUrl: string;
  loading: boolean;
  loginModalOpen: boolean;
  openLoginModal: () => void;
  closeLoginModal: () => void;
  logout: () => Promise<void>;
  refreshAuth: () => Promise<void>;
  progressVersion: number;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [providers, setProviders] = useState<string[]>([]);
  const [siteContact, setSiteContact] = useState('');
  const [siteContactUrl, setSiteContactUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [progressVersion, setProgressVersion] = useState(0);

  const syncGuestProgressIfPresent = useCallback(async () => {
    const localMap = localStore.getAllProgress();
    const items = Object.entries(localMap)
      .filter(([, entry]) => entry.watchedSec >= 3)
      .map(([vodId, entry]) => ({
        vodId,
        watchedSec: entry.watchedSec,
        updatedAtMs: entry.updatedAtMs,
      }));
    if (items.length === 0) return;

    try {
      await api.mergeProgress(items);
      localStore.clearMergedProgress(items);
      setProgressVersion((v) => v + 1);
    } catch {
      // keep local progress intact if merge fails so user loses nothing
    }
  }, []);

  const refreshAuth = useCallback(async () => {
    try {
      const res = await api.getMe();
      setUser(res.user);
      setProviders(res.providers ?? []);
      setSiteContact(res.siteContact ?? '');
      setSiteContactUrl(res.siteContactUrl ?? '');
      if (res.user) {
        await syncGuestProgressIfPresent();
      }
    } catch {
      setUser(null);
      setProviders([]);
    } finally {
      setLoading(false);
    }
  }, [syncGuestProgressIfPresent]);

  useEffect(() => {
    void refreshAuth();
  }, [refreshAuth]);

  const logout = useCallback(async () => {
    await api.logout();
    setUser(null);
    setProgressVersion((v) => v + 1);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        providers,
        siteContact,
        siteContactUrl,
        loading,
        loginModalOpen,
        openLoginModal: () => setLoginModalOpen(true),
        closeLoginModal: () => setLoginModalOpen(false),
        logout,
        refreshAuth,
        progressVersion,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
