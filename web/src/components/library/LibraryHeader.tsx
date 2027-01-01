import type { Dispatch, RefObject, SetStateAction } from 'react';
import { Link } from 'react-router-dom';
import { Menu, Search } from 'lucide-react';
import type { BackfillStatus, SyncTarget } from '../../api/client';
import { Menu as OpenMenu } from '../Appear';
import { AuthMenu } from '../AuthMenu';
import { Brand } from '../Brand';
import { pokeBrandEye } from '../brandEye';
import { ThemeToggle } from '../ThemeToggle';
import { LibraryToolItem, type LibraryTool } from './LibraryTools';

const buttonClass =
  'inline-flex items-center gap-2 h-10 px-2.5 rounded-lg text-[15px] whitespace-nowrap cursor-pointer transition-colors hover:bg-zinc-200 dark:hover:bg-white/10';

export function LibraryHeader({
  tools,
  onHome,
  showFilters,
  toggleFilters,
  activeFilterCount,
  mobileMenuRef,
  showMobileMenu,
  setShowMobileMenu,
  handleSync,
  syncingTarget,
  backfill,
}: {
  tools: LibraryTool[];
  onHome: () => void;
  showFilters: boolean;
  toggleFilters: () => void;
  activeFilterCount: number;
  mobileMenuRef: RefObject<HTMLDivElement | null>;
  showMobileMenu: boolean;
  setShowMobileMenu: Dispatch<SetStateAction<boolean>>;
  handleSync: (target?: SyncTarget) => Promise<void>;
  syncingTarget: string | null;
  backfill: BackfillStatus | null;
}) {
  return (
    <header className="sticky top-0 z-40">
      <div className="max-w-7xl mx-auto px-4 max-sm:px-3 py-2 flex items-center justify-between gap-3 max-sm:gap-1">
        <Link
          to="/"
          onClick={(event) => {
            onHome();
            // With one of these the link opens somewhere else.
            if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) pokeBrandEye();
          }}
          className="shrink-0 rounded-lg"
        >
          <Brand page="home" />
        </Link>

        <div className="flex items-center gap-1 max-sm:gap-0 shrink-0">
          <nav aria-label="Tools" className="hidden min-[1080px]:flex items-center gap-1 text-zinc-500 dark:text-zinc-400">
            {tools.map((tool) => (
              <LibraryToolItem
                key={tool.label}
                tool={tool}
                className={`${buttonClass} hover:text-zinc-900 dark:hover:text-white`}
              />
            ))}
          </nav>

          <button
            type="button"
            data-filter-toggle
            onClick={toggleFilters}
            aria-expanded={showFilters}
            title="Search and filter"
            className={`${buttonClass} relative ${showFilters ? 'bg-zinc-200 dark:bg-white/15' : ''}`}
          >
            <Search className="w-[18px] h-[18px]" />
            <span className="max-sm:sr-only">Search</span>
            {activeFilterCount > 0 && (
              <span className="min-w-5 px-1.5 max-sm:absolute max-sm:top-0 max-sm:right-0 max-sm:min-w-4 max-sm:px-1 rounded-full bg-go text-on-go text-xs max-sm:text-[10px] font-bold leading-5 max-sm:leading-4 text-center">
                {activeFilterCount}
              </span>
            )}
          </button>

          <div ref={mobileMenuRef} className="relative min-[1080px]:hidden">
            <button
              type="button"
              onClick={() => setShowMobileMenu((v) => !v)}
              aria-expanded={showMobileMenu}
              aria-haspopup="menu"
              className={buttonClass}
            >
              <Menu className="w-[18px] h-[18px]" />
              <span className="max-sm:sr-only">Menu</span>
            </button>
            {showMobileMenu && (
              <OpenMenu
                role="menu"
                className="origin-top-right absolute right-0 mt-1.5 rounded-xl bg-white dark:bg-menu shadow-xl py-1.5 z-50 text-[15px]"
              >
                {tools.map((tool) => (
                  <LibraryToolItem
                    key={tool.label}
                    tool={tool}
                    role="menuitem"
                    onUse={() => setShowMobileMenu(false)}
                    className="w-full px-4 py-2.5 flex items-center gap-2.5 whitespace-nowrap text-left hover:bg-zinc-100 dark:hover:bg-white/10 cursor-pointer"
                  />
                ))}
              </OpenMenu>
            )}
          </div>

          <ThemeToggle />
          <AuthMenu onSync={handleSync} syncingTarget={syncingTarget} backfillRunning={Boolean(backfill?.running)} />
        </div>
      </div>
    </header>
  );
}
