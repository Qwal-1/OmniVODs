import type { Dispatch, RefObject, SetStateAction } from 'react';
import { Link } from 'react-router-dom';
import { Bug, ChevronDown, HelpCircle, Menu, MessageSquare, Play, Search, SlidersHorizontal, Tv, X } from 'lucide-react';
import type { BackfillStatus, SyncTarget } from '../../api/client';
import { AuthMenu } from '../AuthMenu';
import { OmniVodsLogo } from '../BrandLogos';
import { ThemeToggle } from '../ThemeToggle';

export function LibraryHeader({
  query,
  setQuery,
  setPage,
  resetFilters,
  searchInputRef,
  setShowSyntaxModal,
  showFilters,
  setShowFilters,
  activeFilterCount,
  setShowCustomModal,
  setShowChatOnlyModal,
  openTvAppModal,
  issuesUrl,
  mobileMenuRef,
  showMobileMenu,
  setShowMobileMenu,
  handleSync,
  syncingTarget,
  backfill,
}: {
  query: string;
  setQuery: (value: string) => void;
  setPage: (value: number) => void;
  resetFilters: () => void;
  searchInputRef: RefObject<HTMLInputElement | null>;
  setShowSyntaxModal: (value: boolean) => void;
  showFilters: boolean;
  setShowFilters: Dispatch<SetStateAction<boolean>>;
  activeFilterCount: number;
  setShowCustomModal: (value: boolean) => void;
  setShowChatOnlyModal: (value: boolean) => void;
  openTvAppModal: () => void;
  issuesUrl: string;
  mobileMenuRef: RefObject<HTMLDivElement | null>;
  showMobileMenu: boolean;
  setShowMobileMenu: Dispatch<SetStateAction<boolean>>;
  handleSync: (target?: SyncTarget) => Promise<void>;
  syncingTarget: string | null;
  backfill: BackfillStatus | null;
}) {
  return (
    <header className="sticky top-0 z-40 bg-white/95 dark:bg-[#111216]/95 backdrop-blur border-b border-zinc-200 dark:border-zinc-800/90">
      <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap min-[1200px]:flex-nowrap items-center justify-between gap-3">
        <Link
          to="/"
          onClick={() => {
            setQuery('');
            resetFilters();
          }}
          className="flex items-center gap-2.5 group shrink-0"
        >
          <OmniVodsLogo className="w-8 h-8 shrink-0 transition-transform duration-200 group-hover:scale-105" />
          <div className="flex flex-col leading-none">
            <span className="font-bold text-lg tracking-tight text-zinc-900 dark:text-white">
              Omni<span className="text-sky-600 dark:text-sky-400">VODs</span>
            </span>
            <span className="hidden sm:block text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
              Destiny VODs · DGG chat replay · Chapters
            </span>
          </div>
        </Link>

        <div className="order-3 basis-full max-w-none min-[1200px]:order-none min-[1200px]:basis-auto min-[1200px]:flex-1 min-[1200px]:min-w-0 min-[1200px]:max-w-xl flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search VOD titles, topics, guests, chapters..."
              className="w-full bg-zinc-100 dark:bg-[#181a20] border border-zinc-300 dark:border-zinc-800 rounded-lg pl-9 pr-14 py-2 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-sky-500"
            />
            <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setPage(1);
                    searchInputRef.current?.focus();
                  }}
                  aria-label="Clear search"
                  title="Clear search"
                  className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-700/70 cursor-pointer transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowSyntaxModal(true)}
                aria-label="Search syntax cheat sheet"
                title="Search syntax cheat sheet"
                className="p-1 rounded-md text-zinc-400 hover:text-sky-600 dark:text-zinc-500 dark:hover:text-sky-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-700/70 cursor-pointer transition-colors"
              >
                <HelpCircle className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors shrink-0 ${
              showFilters || activeFilterCount > 0
                ? 'bg-sky-500/15 border-sky-500/40 text-sky-700 dark:text-sky-300'
                : 'bg-zinc-100 hover:bg-zinc-200 border-zinc-300 text-zinc-700 dark:bg-[#181a20] dark:hover:bg-zinc-800 dark:border-zinc-800 dark:text-zinc-300'
            }`}
            title="Toggle advanced filters"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Filters</span>
            {activeFilterCount > 0 && (
              <span className="px-1.5 py-0 rounded-full bg-sky-600 text-white text-[10px] font-bold leading-4">
                {activeFilterCount}
              </span>
            )}
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden min-[920px]:flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowCustomModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-100 hover:bg-zinc-200 border border-zinc-300 text-zinc-800 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:border-transparent dark:text-zinc-100 text-xs font-medium cursor-pointer whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              Custom VOD
            </button>
            <button
              type="button"
              onClick={() => setShowChatOnlyModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-100 hover:bg-zinc-200 border border-zinc-300 text-zinc-800 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:border-transparent dark:text-zinc-100 text-xs font-medium cursor-pointer whitespace-nowrap"
              title="Replay DGG chat logs from a specific date and time"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              Chat Only
            </button>
            <button
              type="button"
              onClick={openTvAppModal}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-100 hover:bg-zinc-200 border border-zinc-300 text-zinc-800 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:border-transparent dark:text-zinc-100 text-xs font-medium cursor-pointer whitespace-nowrap"
              title="Install OmniVODs on Android TV / Shield / Fire TV"
            >
              <Tv className="w-3.5 h-3.5 shrink-0" />
              <span>Android TV</span>
            </button>
            <a
              href={issuesUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center p-2 rounded-lg border transition-colors bg-zinc-100 hover:bg-zinc-200 border-zinc-300 text-zinc-700 dark:bg-zinc-800/90 dark:hover:bg-zinc-700 dark:border-zinc-700/80 dark:text-zinc-200"
              title="Report a bug or send feedback"
              aria-label="Report a bug or send feedback"
            >
              <Bug className="w-3.5 h-3.5" />
            </a>
          </div>

          <div ref={mobileMenuRef} className="relative min-[920px]:hidden">
            <button
              type="button"
              onClick={() => setShowMobileMenu((v) => !v)}
              aria-expanded={showMobileMenu}
              aria-haspopup="menu"
              className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-zinc-100 hover:bg-zinc-200 border border-zinc-300 text-zinc-800 dark:bg-zinc-800 dark:hover:bg-zinc-700 dark:border-zinc-700/80 dark:text-zinc-100 text-xs font-medium cursor-pointer"
            >
              <Menu className="w-3.5 h-3.5" />
              <span>Menu</span>
              <ChevronDown className={`w-3 h-3 opacity-70 transition-transform ${showMobileMenu ? 'rotate-180' : ''}`} />
            </button>
            {showMobileMenu && (
              <div
                role="menu"
                className="absolute right-0 mt-1.5 w-52 rounded-xl bg-white dark:bg-[#161922] border border-zinc-200 dark:border-zinc-700/90 shadow-xl py-1.5 z-50 text-xs"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowMobileMenu(false);
                    setShowCustomModal(true);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center gap-2 text-zinc-800 dark:text-zinc-100 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
                  Custom VOD
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowMobileMenu(false);
                    setShowChatOnlyModal(true);
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center gap-2 text-zinc-800 dark:text-zinc-100 cursor-pointer"
                >
                  <MessageSquare className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
                  Chat Only
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowMobileMenu(false);
                    openTvAppModal();
                  }}
                  className="w-full px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center gap-2 text-zinc-800 dark:text-zinc-100 cursor-pointer"
                >
                  <Tv className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
                  <span>Android TV</span>
                </button>
                <div className="my-1 border-t border-zinc-200 dark:border-zinc-800" />
                <a
                  href={issuesUrl}
                  target="_blank"
                  rel="noreferrer"
                  role="menuitem"
                  onClick={() => setShowMobileMenu(false)}
                  className="w-full px-3 py-2 text-left hover:bg-zinc-100 dark:hover:bg-white/10 flex items-center gap-2 text-zinc-700 dark:text-zinc-300"
                >
                  <Bug className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
                  Report Bug / Feedback
                </a>
              </div>
            )}
          </div>

          <ThemeToggle />
          <AuthMenu
            onSync={handleSync}
            syncingTarget={syncingTarget}
            backfillRunning={Boolean(backfill?.running)}
          />
        </div>
      </div>
    </header>
  );
}
