import { Fragment, Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  BarChart3,
  Crown,
  Database,
  FileSpreadsheet,
  LogIn,
  LogOut,
  Radio,
  RefreshCw,
  Smile,
  User as UserIcon,
} from 'lucide-react';
import { api, type SyncTarget } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { useTvMode } from '../context/TvModeContext';
import { importAdminStatsModal } from '../lib/preload';
import './watch/watch.css';
import './account-menu.css';
import { Menu } from './Appear';
import { DggLogo, DiscordLogo, GoogleLogo, KickMark, YouTubeMark } from './BrandLogos';
import { resetDggAssetsCache } from './chat/dggAssets';
import { dialogIntro, dialogTitle } from './library/dialogStyles';
import { LibraryDialog } from './library/LibraryDialog';
import { TvLoginModal } from './tv/TvLoginModal';

const AdminStatsModal = lazy(() =>
  importAdminStatsModal().then((m) => ({ default: m.AdminStatsModal }))
);

const PROVIDER_META: Record<
  string,
  { label: string; bg: string; badge: string; icon?: ReactNode }
> = {
  dgg: {
    label: 'Continue with Destiny.gg',
    bg: 'bg-[#1a2230] hover:bg-[#222d40] border-sky-500/40 text-sky-100',
    badge: 'DGG',
    icon: <DggLogo className="w-4 h-4 shrink-0" />,
  },
  discord: {
    label: 'Continue with Discord',
    bg: 'bg-[#5865F2]/90 hover:bg-[#5865F2] border-[#5865F2] text-white',
    badge: 'Discord',
    icon: <DiscordLogo className="w-4 h-4 shrink-0" />,
  },
  google: {
    label: 'Continue with Google',
    bg: 'bg-zinc-100 hover:bg-white border-zinc-300 text-zinc-900',
    badge: 'Google',
    icon: <GoogleLogo className="w-4 h-4 shrink-0" />,
  },
};

/** What admins can start from the menu. */
const ADMIN_SYNCS: {
  heading: string;
  backfill?: boolean;
  items: { target: SyncTarget; label: string; title: string; icon: ReactNode }[];
}[] = [
  {
    heading: 'Sync',
    items: [
      { target: 'all', label: 'Sync All', icon: <RefreshCw />, title: 'Sync Kick (Live & VODs), YouTube (Live & OmniBased RSS), LWOD chapters, DGG emotes/flairs, and prune expired links' },
      { target: 'sheets', label: 'Sync LWOD Chapters', icon: <FileSpreadsheet />, title: 'Fetch the latest LWOD Google Sheet chapters (current week & recent edits) and match them to VODs' },
      { target: 'youtube', label: 'Sync YouTube VODs (OmniBased)', icon: <YouTubeMark />, title: 'Fetch recent @OmniBased YouTube RSS uploads and hand over finished live streams' },
      { target: 'youtube_live', label: 'Sync YouTube Live (@destiny)', icon: <Radio />, title: 'Check @destiny/live on YouTube for an active livestream and link it to Kick' },
      { target: 'kick', label: 'Sync Kick (Live & VODs)', icon: <KickMark />, title: 'Fetch active Kick livestream and recent Kick VODs, match to YouTube VODs, and prune expired Kick mirrors' },
      { target: 'assets', label: 'Sync DGG Emotes & Flairs', icon: <Smile />, title: 'Refresh cached DGG chat emotes and subscriber flairs' },
    ],
  },
  {
    heading: 'Full archive backfill',
    backfill: true,
    items: [
      { target: 'backfill_all', label: 'Backfill All (OmniBased + LWOD)', icon: <Database />, title: 'Full historical import of all @OmniBased YouTube uploads and all LWOD archive sheets in the background' },
      { target: 'backfill_omnibased', label: 'Backfill OmniBased (All Uploads)', icon: <YouTubeMark />, title: 'Paginate and import the entire @OmniBased YouTube upload history in the background' },
      { target: 'backfill_lwod', label: 'Backfill LWOD (All Chapters)', icon: <FileSpreadsheet />, title: 'Discover and import all historical LWOD Google Sheets chapters in the background' },
    ],
  },
];

export function AuthMenu({
  compact = false,
  onSync,
  syncingTarget: externalSyncingTarget,
  backfillRunning: externalBackfillRunning,
}: {
  compact?: boolean;
  onSync?: (target: SyncTarget) => void | Promise<void>;
  syncingTarget?: string | null;
  backfillRunning?: boolean;
}) {
  const { user, providers, loading, loginModalOpen, openLoginModal, closeLoginModal, logout } = useAuth();
  const { isTvMode } = useTvMode();
  const [menuOpen, setMenuOpen] = useState(false);
  const [showStatsModal, setShowStatsModal] = useState(false);
  const [internalSyncingTarget, setInternalSyncingTarget] = useState<string | null>(null);
  const [internalBackfillRunning, setInternalBackfillRunning] = useState(false);
  const [syncToast, setSyncToast] = useState<string | null>(null);
  const syncToastTimerRef = useRef<number | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  const syncingTarget = onSync ? (externalSyncingTarget ?? null) : internalSyncingTarget;
  const backfillRunning = onSync ? Boolean(externalBackfillRunning) : internalBackfillRunning;

  const showToast = useCallback((msg: string, ms = 4000) => {
    setSyncToast(msg);
    if (syncToastTimerRef.current !== null) {
      window.clearTimeout(syncToastTimerRef.current);
    }
    syncToastTimerRef.current = window.setTimeout(() => {
      syncToastTimerRef.current = null;
      setSyncToast(null);
    }, ms);
  }, []);

  useEffect(() => {
    return () => {
      if (syncToastTimerRef.current !== null) {
        window.clearTimeout(syncToastTimerRef.current);
      }
    };
  }, []);

  const handleAdminSync = useCallback(
    async (target: SyncTarget) => {
      if (onSync) {
        await onSync(target);
        return;
      }
      setInternalSyncingTarget(target);
      try {
        const res = await api.triggerSync(target);
        if (res.backfill) {
          setInternalBackfillRunning(res.backfill.running);
          showToast(res.backfill.running ? 'Archive backfill started in background' : 'Archive backfill completed');
          return;
        }
        if (target === 'all' || target === 'assets') {
          resetDggAssetsCache();
        }
        if (target === 'assets') {
          showToast('DGG emotes & flairs refreshed');
        } else if (target === 'sheets' && res.stats) {
          showToast(`Synced ${res.stats.sheetsVods} sheet VODs`);
        } else if (target === 'youtube' && res.stats) {
          showToast(`Synced ${res.stats.youtubeVods} YouTube VODs`);
        } else if (target === 'youtube_live' && res.stats) {
          showToast(
            res.stats.youtubeVods > 0 ? 'Synced active YouTube livestream' : 'No active YouTube livestream found'
          );
        } else if (target === 'kick' && res.stats) {
          showToast(`Synced ${res.stats.kickVods} Kick VODs`);
        } else if (res.stats) {
          showToast(
            `Synced ${res.stats.youtubeVods} YouTube, ${res.stats.kickVods} Kick, ${res.stats.sheetsVods} sheet VODs`
          );
        }
      } catch (err) {
        showToast(err instanceof Error ? `Sync failed: ${err.message}` : 'Sync failed', 5000);
      } finally {
        setInternalSyncingTarget(null);
      }
    },
    [onSync, showToast]
  );

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!loginModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeLoginModal();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [loginModalOpen, closeLoginModal]);

  if (loading) {
    return null;
  }

  // If no OAuth providers are configured on the server and not logged in, hide sign-in UI.
  if (!user && providers.length === 0) {
    return null;
  }

  const returnTo = `${window.location.pathname}${window.location.search}`;

  return (
    <>
      {user ? (
        <div ref={menuContainerRef} className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((o) => !o)}
            aria-expanded={menuOpen}
            className={
              compact
                ? 'watch-action'
                : 'inline-flex items-center gap-1.5 h-10 px-2.5 rounded-lg hover:bg-zinc-200 text-zinc-700 dark:hover:bg-white/10 dark:text-zinc-100 text-[15px] font-medium cursor-pointer'
            }
            title={`Signed in as ${user.displayName}`}
          >
            {user.avatarUrl ? (
              <img
                src={user.avatarUrl}
                alt={user.displayName}
                className="w-5 h-5 rounded-full object-cover shrink-0"
                referrerPolicy="no-referrer"
              />
            ) : (
              <span data-keep className="w-5 h-5 rounded-full bg-go/25 text-(--menu-accent) flex items-center justify-center shrink-0">
                <UserIcon className="w-3 h-3" />
              </span>
            )}
            <span data-keep className="hidden sm:inline max-w-[110px] truncate">{user.displayName}</span>
            {user.isAdmin && <Crown className="w-3.5 h-3.5 text-(--menu-accent) shrink-0" />}
          </button>

          {menuOpen && (
            <Menu className="watch-menu account-menu">
              <div className="account-menu-user">
                <strong className="truncate">{user.displayName}</strong>
                <span>{PROVIDER_META[user.provider]?.badge ?? user.provider}{user.isAdmin && ', admin'}</span>
              </div>
              {user.isAdmin && (
                <>
                  <h3>Admin</h3>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      setShowStatsModal(true);
                    }}
                  >
                    <BarChart3 />
                    Site Stats
                  </button>
                  {ADMIN_SYNCS.map((group) => (
                    <Fragment key={group.heading}>
                      <h3>{group.heading}</h3>
                      {group.items.map(({ target, label, title, icon }) => (
                        <button
                          key={target}
                          type="button"
                          title={title}
                          disabled={group.backfill ? backfillRunning : Boolean(syncingTarget)}
                          onClick={() => {
                            setMenuOpen(false);
                            void handleAdminSync(target);
                          }}
                        >
                          {target === 'all' && syncingTarget ? <RefreshCw className="animate-spin" /> : icon}
                          {target === 'all' && syncingTarget ? 'Syncing...' : label}
                        </button>
                      ))}
                    </Fragment>
                  ))}
                  <hr />
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void logout();
                }}
              >
                <LogOut />
                Sign out
              </button>
            </Menu>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={openLoginModal}
          className={
            compact
              ? 'watch-action'
              : 'inline-flex items-center justify-center gap-1.5 h-11 px-4 max-sm:h-10 max-sm:px-3 rounded-xl bg-go hover:bg-go-hover font-bold text-on-go text-[15px] cursor-pointer'
          }
          title="Sign in to sync watch progress and chat settings across devices"
          aria-label="Sign in"
        >
          <LogIn className={compact ? 'w-5 h-5' : 'w-3.5 h-3.5 max-sm:hidden'} />
          <span data-keep className={compact ? 'hidden sm:inline' : ''}>Sign in</span>
        </button>
      )}

      {loginModalOpen && isTvMode && <TvLoginModal open={loginModalOpen} onClose={closeLoginModal} />}

      {loginModalOpen &&
        !isTvMode &&
        createPortal(
          <LibraryDialog
            label="Sign in"
            closeLabel="Close"
            width="max-w-sm"
            onClose={closeLoginModal}
            heading={
              <>
                <h2 className={dialogTitle}>Sign in</h2>
                <p className={dialogIntro}>
                  Your watch progress and chat settings are saved in this browser. Sign in to have them on your other devices too.
                </p>
              </>
            }
          >
            <div className="px-6 pb-6 max-sm:px-4 max-sm:pb-4 space-y-2.5">
              {providers.map((p) => {
                const meta = PROVIDER_META[p] ?? {
                  label: `Continue with ${p}`,
                  bg: 'bg-zinc-800 hover:bg-zinc-700 border-zinc-700 text-zinc-100',
                  badge: p,
                };
                return (
                  <a
                    key={p}
                    href={`/api/auth/login/${encodeURIComponent(p)}?returnTo=${encodeURIComponent(returnTo)}`}
                    className={`w-full flex items-center justify-center gap-2.5 h-11 px-4 rounded-full border text-[15px] font-semibold transition-colors ${meta.bg}`}
                  >
                    {meta.icon}
                    <span>{meta.label}</span>
                  </a>
                );
              })}
            </div>
          </LibraryDialog>,
          document.body
        )}

      {showStatsModal &&
        user?.isAdmin &&
        createPortal(
          <Suspense fallback={null}>
            <AdminStatsModal onClose={() => setShowStatsModal(false)} />
          </Suspense>,
          document.body
        )}

      {syncToast &&
        !onSync &&
        createPortal(
          <div className="fixed bottom-4 right-4 z-50 rounded-full bg-(--menu-surface) text-(--menu-ink) px-4 py-2.5 text-sm font-medium shadow-xl">
            {syncToast}
          </div>,
          document.body
        )}
    </>
  );
}
