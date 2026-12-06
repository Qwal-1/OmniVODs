import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, type AuthUser, type UserPreferences } from '../api/client';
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
  updatePreferences: (patch: Partial<UserPreferences>) => Promise<void>;
  progressVersion: number;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readLocalPreferences(): UserPreferences {
  const out: UserPreferences = {};
  try {
    const ts = window.localStorage.getItem('omnivods:chat-show-timestamps');
    if (ts !== null) out.showTimestamps = ts === 'true';
    const hd = window.localStorage.getItem('omnivods:chat-highlight-destiny');
    if (hd !== null) out.highlightDestiny = hd === 'true';
    const hn = window.localStorage.getItem('omnivods:chat-hide-nsfw');
    if (hn !== null) out.hideNsfw = hn === 'true';
    const hl = window.localStorage.getItem('omnivods:chat-hide-nsfl');
    if (hl !== null) out.hideNsfl = hl === 'true';
    const ig = window.localStorage.getItem('omnivods:chat-ignored-users');
    if (ig) out.ignoredUsers = ig;
    const hi = window.localStorage.getItem('omnivods:chat-harsh-ignore');
    if (hi !== null) out.harshIgnore = hi === 'true';
    const ml = window.localStorage.getItem('omnivods:chat-max-lines');
    if (ml !== null) {
      const n = Number.parseInt(ml, 10);
      if (Number.isFinite(n)) out.maxLines = n;
    }
    const cbp = window.localStorage.getItem('omnivods:chapter-bar-pos');
    if (cbp === 'video' || cbp === 'sidebar') out.chapterBarPos = cbp;
  } catch {
    // ignore
  }
  return out;
}

function writeLocalPreferences(prefs: UserPreferences) {
  try {
    if (prefs.showTimestamps !== undefined) {
      window.localStorage.setItem('omnivods:chat-show-timestamps', String(prefs.showTimestamps));
    }
    if (prefs.highlightDestiny !== undefined) {
      window.localStorage.setItem('omnivods:chat-highlight-destiny', String(prefs.highlightDestiny));
    }
    if (prefs.hideNsfw !== undefined) {
      window.localStorage.setItem('omnivods:chat-hide-nsfw', String(prefs.hideNsfw));
    }
    if (prefs.hideNsfl !== undefined) {
      window.localStorage.setItem('omnivods:chat-hide-nsfl', String(prefs.hideNsfl));
    }
    if (prefs.ignoredUsers !== undefined) {
      window.localStorage.setItem('omnivods:chat-ignored-users', prefs.ignoredUsers);
    }
    if (prefs.harshIgnore !== undefined) {
      window.localStorage.setItem('omnivods:chat-harsh-ignore', String(prefs.harshIgnore));
    }
    if (prefs.maxLines !== undefined) {
      window.localStorage.setItem('omnivods:chat-max-lines', String(prefs.maxLines));
    }
    if (prefs.chapterBarPos === 'video' || prefs.chapterBarPos === 'sidebar') {
      window.localStorage.setItem('omnivods:chapter-bar-pos', prefs.chapterBarPos);
    }
  } catch {
    // ignore
  }
}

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
      setProviders(res.providers ?? []);
      setSiteContact(res.siteContact ?? '');
      setSiteContactUrl(res.siteContactUrl ?? '');
      if (res.user) {
        const serverPrefs = res.user.preferences ?? {};
        if (Object.keys(serverPrefs).length > 0) {
          writeLocalPreferences(serverPrefs);
          setUser(res.user);
        } else {
          // First sign-in with no saved server preferences: migrate any local guest settings up.
          const localPrefs = readLocalPreferences();
          if (Object.keys(localPrefs).length > 0) {
            const merged = await api.updatePreferences(localPrefs).catch(() => null);
            setUser({ ...res.user, preferences: merged ?? localPrefs });
          } else {
            setUser(res.user);
          }
        }
        await syncGuestProgressIfPresent();
      } else {
        setUser(null);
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

  const updatePreferences = useCallback(
    async (patch: Partial<UserPreferences>) => {
      writeLocalPreferences(patch);
      setUser((prev) =>
        prev ? { ...prev, preferences: { ...(prev.preferences ?? {}), ...patch } } : prev
      );
      if (!user) return;
      try {
        await api.updatePreferences(patch);
      } catch {
        // local copy is already saved
      }
    },
    [user]
  );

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
        updatePreferences,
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
