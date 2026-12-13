import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Crown, LogIn, LogOut, User as UserIcon, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTvMode } from '../context/TvModeContext';
import { DggLogo, DiscordLogo, GoogleLogo } from './BrandLogos';
import { TvLoginModal } from './tv/TvLoginModal';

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

export function AuthMenu({
  compact = false,
  menuItems,
}: {
  compact?: boolean;
  menuItems?: (closeMenu: () => void) => ReactNode;
}) {
  const { user, providers, loading, loginModalOpen, openLoginModal, closeLoginModal, logout } = useAuth();
  const { isTvMode } = useTvMode();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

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
            className={`inline-flex items-center gap-1.5 bg-zinc-100 hover:bg-zinc-200 border border-zinc-300 text-zinc-900 dark:bg-zinc-800/90 dark:hover:bg-zinc-700 dark:border-zinc-700/80 dark:text-zinc-100 text-xs font-medium cursor-pointer ${
              compact ? 'h-7 px-2 rounded' : 'px-2.5 py-1.5 rounded-lg'
            }`}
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
              <span className="w-5 h-5 rounded-full bg-sky-500/20 dark:bg-sky-600/30 text-sky-700 dark:text-sky-300 flex items-center justify-center shrink-0">
                <UserIcon className="w-3 h-3" />
              </span>
            )}
            <span className="hidden sm:inline max-w-[110px] truncate">{user.displayName}</span>
            {user.isAdmin && <Crown className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 shrink-0" />}
          </button>

          {menuOpen && (
            <div
              className={`absolute right-0 top-10 z-50 ${
                menuItems ? 'w-60' : 'w-52'
              } rounded-lg bg-white dark:bg-[#161920] border border-zinc-200 dark:border-zinc-700/90 py-1.5 shadow-xl dark:shadow-2xl text-xs`}
            >
              <div className="px-3 py-1.5 border-b border-zinc-200 dark:border-zinc-800">
                <div className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">{user.displayName}</div>
                <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                  <span>{PROVIDER_META[user.provider]?.badge ?? user.provider}</span>
                  {user.isAdmin && (
                    <span className="px-1.5 py-0.2 rounded bg-amber-500/15 dark:bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-[10px]">
                      Admin
                    </span>
                  )}
                </div>
              </div>
              {menuItems && (
                <div className="py-1 border-b border-zinc-200 dark:border-zinc-800">
                  {menuItems(() => setMenuOpen(false))}
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  void logout();
                }}
                className="w-full px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center gap-2 text-zinc-700 dark:text-zinc-200 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
                Sign out
              </button>
            </div>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={openLoginModal}
          className={`inline-flex items-center justify-center gap-1.5 bg-sky-600 hover:bg-sky-500 text-xs font-medium text-white cursor-pointer ${
            compact ? 'h-7 w-7 sm:w-auto sm:px-2.5 rounded' : 'px-3 py-2 rounded-lg'
          }`}
          title="Sign in to sync watch progress and chat settings across devices"
          aria-label="Sign in"
        >
          <LogIn className="w-3.5 h-3.5" />
          <span className={compact ? 'hidden sm:inline' : ''}>Sign in</span>
        </button>
      )}

      {loginModalOpen && isTvMode && <TvLoginModal open={loginModalOpen} onClose={closeLoginModal} />}

      {loginModalOpen &&
        !isTvMode &&
        createPortal(
          <div
            className="fixed inset-0 z-50 bg-black/60 dark:bg-black/75 flex items-center justify-center p-4"
            onClick={closeLoginModal}
          >
            <div
              className="w-full max-w-sm rounded-xl bg-white dark:bg-[#14161b] border border-zinc-200 dark:border-zinc-800 p-5 space-y-4 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h2 className="font-semibold text-zinc-900 dark:text-white text-sm">Sign in to OmniVODs</h2>
                <button
                  type="button"
                  onClick={closeLoginModal}
                  className="p-1 rounded text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-zinc-800 cursor-pointer"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Watch progress and chat settings are saved automatically in this browser. Sign in to
                sync them across devices.
              </p>

              <div className="space-y-2.5">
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
                      className={`w-full flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-lg border text-xs font-semibold transition-colors ${meta.bg}`}
                    >
                      {meta.icon}
                      <span>{meta.label}</span>
                    </a>
                  );
                })}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
