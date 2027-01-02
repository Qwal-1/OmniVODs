import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, type AuthUser, type UIDefaults, type UserPreferences } from '../api/client';
import {
  clearGuestPreferences,
  readGuestPreferences,
  writeGuestPreferences,
} from '../lib/guestPreferences';
import { localStore } from '../lib/localStore';

/** Saved by useAccountLook, also for accounts that never got the settings of a guest. */
const LOOK_KEYS = ['theme', 'palette', 'playerControls', 'eyes', 'corners'];

const FALLBACK_UI_DEFAULTS: UIDefaults = {
  chatDelaySec: 2,
  chatMaxLines: 180,
  chatShowTimestamps: false,
  chatHighlightDestiny: true,
  chatHideNsfw: false,
  chatHideNsfl: false,
  chapterBarPos: 'sidebar',
};

interface AuthContextValue {
  user: AuthUser | null;
  preferences: UserPreferences;
  defaults: UIDefaults;
  providers: string[];
  siteContact: string;
  siteContactUrl: string;
  loading: boolean;
  authRevision: number;
  loginModalOpen: boolean;
  openLoginModal: () => void;
  closeLoginModal: () => void;
  logout: () => Promise<void>;
  refreshAuth: () => Promise<void>;
  /** Applies the change at once. Resolves to false when the account could not save it. */
  updatePreferences: (patch: Partial<UserPreferences>) => Promise<boolean>;
  progressVersion: number;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const userRef = useRef<AuthUser | null>(null);
  userRef.current = user;
  const [guestPrefs, setGuestPrefs] = useState<UserPreferences>(() => readGuestPreferences());
  const [defaults, setDefaults] = useState<UIDefaults>(FALLBACK_UI_DEFAULTS);
  const [providers, setProviders] = useState<string[]>([]);
  const [siteContact, setSiteContact] = useState('');
  const [siteContactUrl, setSiteContactUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [authRevision, setAuthRevision] = useState(0);
  const hasHydratedRef = useRef(false);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [progressVersion, setProgressVersion] = useState(0);

  const syncGuestProgressIfPresent = useCallback(async () => {
    const localMap = localStore.getAllProgress();
    const items = Object.entries(localMap)
      .filter(([, entry]) => entry.watchedSec >= 3 || entry.completed)
      .map(([vodId, entry]) => ({
        vodId,
        watchedSec: entry.watchedSec,
        completed: Boolean(entry.completed),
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

  const guestEditSeqRef = useRef(0);

  const refreshAuth = useCallback(async () => {
    const prevUserId = userRef.current?.id ?? null;
    let nextUserId: string | null = null;
    try {
      const res = await api.getMe();
      setProviders(res.providers ?? []);
      setSiteContact(res.siteContact ?? '');
      setSiteContactUrl(res.siteContactUrl ?? '');
      if (res.defaults) {
        setDefaults({
          ...FALLBACK_UI_DEFAULTS,
          ...res.defaults,
          chapterBarPos: res.defaults.chapterBarPos === 'video' ? 'video' : 'sidebar',
        });
      }
      if (res.user) {
        nextUserId = res.user.id;
        const serverPrefs = res.user.preferences ?? {};
        if (Object.keys(serverPrefs).some((key) => !LOOK_KEYS.includes(key))) {
          // Never overwrite guest localStorage with signed-in account preferences.
          setUser(res.user);
        } else {
          // First sign-in with no saved server preferences: migrate only genuine guest preferences,
          // then clear guest storage so a subsequent account on a shared browser cannot inherit them.
          const seqBefore = guestEditSeqRef.current;
          const localGuestPrefs = readGuestPreferences();
          if (Object.keys(localGuestPrefs).length > 0) {
            const merged = await api.updatePreferences(localGuestPrefs).catch(() => null);
            if (merged && guestEditSeqRef.current === seqBefore) {
              clearGuestPreferences();
              setGuestPrefs({});
            }
            setUser({ ...res.user, preferences: merged ?? { ...serverPrefs, ...localGuestPrefs } });
          } else {
            setUser(res.user);
          }
        }
        await syncGuestProgressIfPresent();
      } else {
        setUser(null);
        setGuestPrefs(readGuestPreferences());
      }
    } catch {
      setUser(null);
      setProviders([]);
    } finally {
      if (hasHydratedRef.current && prevUserId !== nextUserId) {
        setAuthRevision((v) => v + 1);
      }
      hasHydratedRef.current = true;
      setLoading(false);
    }
  }, [syncGuestProgressIfPresent]);

  useEffect(() => {
    void refreshAuth();
  }, [refreshAuth]);

  const updatePreferences = useCallback(async (patch: Partial<UserPreferences>) => {
    if (!userRef.current) {
      guestEditSeqRef.current += 1;
      const next = writeGuestPreferences(patch);
      setGuestPrefs(next);
      return true;
    }
    setUser((prev) =>
      prev ? { ...prev, preferences: { ...(prev.preferences ?? {}), ...patch } } : prev
    );
    try {
      return (await api.updatePreferences(patch)) !== null;
    } catch {
      // state is already updated optimistically
      return false;
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // Clear local auth state even if network request fails.
    } finally {
      setUser(null);
      setGuestPrefs(readGuestPreferences());
      setAuthRevision((v) => v + 1);
      setProgressVersion((v) => v + 1);
    }
  }, []);

  const preferences = user ? (user.preferences ?? {}) : guestPrefs;

  return (
    <AuthContext.Provider
      value={{
        user,
        preferences,
        defaults,
        providers,
        siteContact,
        siteContactUrl,
        loading,
        authRevision,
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
