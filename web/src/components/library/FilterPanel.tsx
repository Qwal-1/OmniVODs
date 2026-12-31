import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { HelpCircle, Search, X } from 'lucide-react';
import { Eye } from '../Eye';
import { CATEGORY_CHIPS, SCOPE_LABELS, SORT_LABELS, WATCH_LABELS, type LibraryFilters } from './libraryFilters';

const fieldClass =
  'w-full h-11 rounded-xl bg-zinc-100 dark:bg-field px-3.5 text-[15px] placeholder:text-zinc-500 dark:placeholder:text-zinc-400 focus:outline-2 focus:outline-go';
const EYES = { unwatched: 'open', in_progress: 'half', watched: 'shut' } as const;

function Choice({ on, onClick, className = 'h-9 px-3.5 rounded-full', children }: {
  on: boolean;
  onClick: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`${className} cursor-pointer transition-colors ${
        on ? 'bg-go text-on-go font-semibold' : 'bg-zinc-100 hover:bg-zinc-200 dark:bg-white/10 dark:hover:bg-white/20'
      }`}
    >
      {children}
    </button>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <div className="mb-2 text-zinc-500 dark:text-zinc-400">{label}</div>
      <div className="flex flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}

/** Search and every filter in one place. The list behind it updates while you choose. */
export function FilterPanel({
  filters: f,
  searchInputRef,
  resultText,
  active,
  stayOpen,
  onClose,
  setShowSyntaxModal,
}: {
  filters: LibraryFilters;
  searchInputRef: RefObject<HTMLInputElement | null>;
  resultText: string;
  active: boolean;
  /** True while a dialog lies over the panel, so that using it doesn't close the panel. */
  stayOpen: boolean;
  onClose: () => void;
  setShowSyntaxModal: (value: boolean) => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // On a touch screen this would open the keyboard over the filters.
    if (window.matchMedia('(hover: hover)').matches) searchInputRef.current?.focus();
  }, [searchInputRef]);

  useEffect(() => {
    if (stayOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element;
      if (!panelRef.current?.contains(target) && !target.closest('[data-filter-toggle]')) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      onClose();
      document.querySelector<HTMLElement>('[data-filter-toggle]')?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [stayOpen, onClose]);

  /** Every change goes back to the first page. */
  const change = (apply: () => void) => {
    apply();
    f.setPage(1);
  };

  return (
    <div
      ref={panelRef}
      role="region"
      aria-label="Search and filter"
      className="absolute right-4 top-full z-50 w-[34rem] max-w-[calc(100%-2rem)] max-h-[calc(100dvh-5.5rem)] overflow-y-auto overscroll-contain rounded-2xl bg-white dark:bg-menu p-5 max-sm:p-4 shadow-2xl text-sm space-y-5"
    >
      <div className="space-y-2.5">
        <div className="relative">
          <Search className="w-[18px] h-[18px] text-zinc-500 dark:text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={f.query}
            onChange={(e) => change(() => f.setQuery(e.target.value))}
            placeholder="Search VOD titles, topics, guests"
            aria-label="Search"
            className={`${fieldClass} pl-10 pr-20`}
          />
          <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center text-zinc-500 dark:text-zinc-400">
            {f.query && (
              <button
                type="button"
                onClick={() => {
                  change(() => f.setQuery(''));
                  searchInputRef.current?.focus();
                }}
                aria-label="Clear search"
                title="Clear search"
                className="p-2 rounded-lg hover:text-zinc-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowSyntaxModal(true)}
              aria-label="Search syntax cheat sheet"
              title="Search syntax cheat sheet"
              className="p-2 rounded-lg hover:text-zinc-900 dark:hover:text-white cursor-pointer"
            >
              <HelpCircle className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <input
            type="text"
            value={f.anyOfText}
            onChange={(e) => change(() => f.setAnyOfText(e.target.value))}
            placeholder="Any of: chess, poker"
            aria-label="Any of these words, separated by commas"
            title="Any of these words, separated by commas"
            className={fieldClass}
          />
          <input
            type="text"
            value={f.excludeText}
            onChange={(e) => change(() => f.setExcludeText(e.target.value))}
            placeholder="Without: gaming"
            aria-label="Without these words, separated by commas"
            title="Without these words, separated by commas"
            className={fieldClass}
          />
        </div>
      </div>

      <Group label="Search in">
        {(['all', 'title', 'chapters'] as const).map((key) => (
          <Choice key={key} on={f.searchScope === key} onClick={() => change(() => f.setSearchScope(key))}>
            {SCOPE_LABELS[key]}
          </Choice>
        ))}
      </Group>

      <Group label="Show only">
        {(['unwatched', 'in_progress', 'watched'] as const).map((key) => (
          <Choice
            key={key}
            on={f.watchStatus === key}
            onClick={() => change(() => f.setWatchStatus(f.watchStatus === key ? 'all' : key))}
            className="flex-1 min-w-24 h-[74px] rounded-xl flex flex-col items-center justify-center gap-1"
          >
            <Eye state={EYES[key]} className="w-[42px] h-[30px]" />
            {WATCH_LABELS[key]}
          </Choice>
        ))}
      </Group>

      <Group label="Chapters about">
        {CATEGORY_CHIPS.map(({ key, label }) => (
          <Choice key={key} on={f.categories.includes(key)} onClick={() => f.toggleCategory(key)}>
            {label}
          </Choice>
        ))}
      </Group>

      <Group label="Between">
        <input
          type="date"
          value={f.dateFrom}
          onChange={(e) => change(() => f.setDateFrom(e.target.value))}
          aria-label="From date"
          className={`${fieldClass} flex-1 min-w-0 px-2.5`}
        />
        <input
          type="date"
          value={f.dateTo}
          onChange={(e) => change(() => f.setDateTo(e.target.value))}
          aria-label="To date"
          className={`${fieldClass} flex-1 min-w-0 px-2.5`}
        />
      </Group>

      <div className="grid sm:grid-cols-2 gap-5">
        <Group label="Sort by">
          {(['newest', 'oldest', 'longest'] as const).map((key) => (
            <Choice key={key} on={f.sortBy === key} onClick={() => change(() => f.setSortBy(key))}>
              {SORT_LABELS[key]}
            </Choice>
          ))}
        </Group>
        <Group label="Must have">
          <Choice on={f.hasChaptersOnly} onClick={() => change(() => f.setHasChaptersOnly(!f.hasChaptersOnly))}>
            Chapters
          </Choice>
          <Choice on={f.hasChatOnly} onClick={() => change(() => f.setHasChatOnly(!f.hasChatOnly))}>
            DGG chat
          </Choice>
        </Group>
      </div>

      <div className="flex items-center justify-between gap-3 min-h-9 text-zinc-500 dark:text-zinc-400">
        <span aria-live="polite">{resultText}</span>
        {active && (
          <button
            type="button"
            onClick={f.resetFilters}
            className="h-9 px-3 -mr-3 rounded-full hover:text-zinc-900 dark:hover:text-white cursor-pointer"
          >
            Reset filters
          </button>
        )}
      </div>
    </div>
  );
}
