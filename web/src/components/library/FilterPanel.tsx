import { useEffect, type ReactNode, type RefObject } from 'react';
import { HelpCircle, Search, X } from 'lucide-react';
import { Eye } from '../Eye';
import { readAlong } from '../readAlong';
import { CATEGORY_CHIPS, SCOPE_LABELS, SORT_LABELS, WATCH_LABELS, type LibraryFilters } from './libraryFilters';

const fieldClass =
  'h-9 sm:h-10 min-w-0 rounded-lg bg-white/80 dark:bg-black/25 text-sm placeholder:text-zinc-500 dark:placeholder:text-zinc-400 focus:outline-2 focus:outline-go';
const EYES = { unwatched: 'open', in_progress: 'half', watched: 'shut' } as const;

function Choice({ on, onClick, className = '', children }: {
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
      className={`h-8 sm:h-9 px-2.5 sm:px-3 rounded-full text-[13px] sm:text-sm whitespace-nowrap ${className} cursor-pointer transition-colors ${
        on ? 'bg-go text-on-go font-semibold' : 'bg-white/70 hover:bg-white dark:bg-white/10 dark:hover:bg-white/20'
      }`}
    >
      {children}
    </button>
  );
}

function Group({ label, className = '', children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className={`flex flex-wrap items-center gap-1 sm:gap-1.5 ${className}`}>
      <span className="mr-1 text-[13px] sm:text-sm text-zinc-500 dark:text-zinc-400">{label}</span>
      {children}
    </div>
  );
}

/** Search and every filter in one place. The list behind it updates while you choose. */
export function FilterPanel({
  filters: f,
  searchInputRef,
  resultText,
  active,
  onClose,
  setShowSyntaxModal,
}: {
  filters: LibraryFilters;
  searchInputRef: RefObject<HTMLInputElement | null>;
  resultText: string;
  active: boolean;
  onClose: () => void;
  setShowSyntaxModal: (value: boolean) => void;
}) {
  useEffect(() => {
    // On a touch screen this would open the keyboard over the filters.
    if (window.matchMedia('(hover: hover)').matches) searchInputRef.current?.focus();
  }, [searchInputRef]);

  useEffect(() => (searchInputRef.current ? readAlong(searchInputRef.current) : undefined), [searchInputRef]);

  /** Every change goes back to the first page. */
  const change = (apply: () => void) => {
    apply();
    f.setPage(1);
  };

  return (
    <div
      role="region"
      aria-label="Search and filter"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        onClose();
        document.querySelector<HTMLElement>('[data-filter-toggle]')?.focus();
      }}
      className="mb-4 sm:mb-6 rounded-xl sm:rounded-2xl bg-white/50 dark:bg-white/[0.06] p-3 sm:p-5 text-sm space-y-2 sm:space-y-4"
    >
      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        <div className="relative basis-full lg:basis-0 lg:flex-1">
          <Search className="w-4 h-4 text-zinc-500 dark:text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={f.query}
            onChange={(e) => change(() => f.setQuery(e.target.value))}
            placeholder="Search VOD titles, topics, guests"
            aria-label="Search"
            className={`${fieldClass} w-full pl-9 pr-18`}
          />
          <div className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center text-zinc-500 dark:text-zinc-400">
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
        <input
          type="text"
          value={f.anyOfText}
          onChange={(e) => change(() => f.setAnyOfText(e.target.value))}
          placeholder="Any of: chess, poker"
          aria-label="Any of these words, separated by commas"
          title="Any of these words, separated by commas"
          className={`${fieldClass} px-3 flex-1 lg:flex-none lg:w-44`}
        />
        <input
          type="text"
          value={f.excludeText}
          onChange={(e) => change(() => f.setExcludeText(e.target.value))}
          placeholder="Without: gaming"
          aria-label="Without these words, separated by commas"
          title="Without these words, separated by commas"
          className={`${fieldClass} px-3 flex-1 lg:flex-none lg:w-38`}
        />
        <Group label="Between" className="max-sm:basis-full max-[380px]:*:first:hidden">
          <input
            type="date"
            value={f.dateFrom}
            onChange={(e) => change(() => f.setDateFrom(e.target.value))}
            aria-label="From date"
            className={`${fieldClass} flex-1 px-2`}
          />
          <input
            type="date"
            value={f.dateTo}
            onChange={(e) => change(() => f.setDateTo(e.target.value))}
            aria-label="To date"
            className={`${fieldClass} flex-1 px-2`}
          />
        </Group>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 max-sm:gap-x-1 gap-y-2 sm:gap-y-3">
        <Group label="Show only" className="max-sm:*:first:hidden">
          {(['unwatched', 'in_progress', 'watched'] as const).map((key) => (
            <Choice
              key={key}
              on={f.watchStatus === key}
              onClick={() => change(() => f.setWatchStatus(f.watchStatus === key ? 'all' : key))}
              className="inline-flex items-center gap-1.5 max-[380px]:px-1.5"
            >
              <Eye state={EYES[key]} className="w-[22px] h-4" />
              {WATCH_LABELS[key]}
            </Choice>
          ))}
        </Group>
        <Group label="Search in">
          {(['all', 'title', 'chapters'] as const).map((key) => (
            <Choice key={key} on={f.searchScope === key} onClick={() => change(() => f.setSearchScope(key))}>
              {SCOPE_LABELS[key]}
            </Choice>
          ))}
        </Group>
        <Group label="Sort by">
          {(['newest', 'oldest', 'longest'] as const).map((key) => (
            <Choice key={key} on={f.sortBy === key} onClick={() => change(() => f.setSortBy(key))}>
              {SORT_LABELS[key]}
            </Choice>
          ))}
        </Group>
        <Group label="Chapters about" className="xl:order-1">
          {CATEGORY_CHIPS.map(({ key, label }) => (
            <Choice key={key} on={f.categories.includes(key)} onClick={() => f.toggleCategory(key)}>
              {label}
            </Choice>
          ))}
        </Group>
        <Group label="Must have" className="xl:order-1">
          <Choice on={f.hasChaptersOnly} onClick={() => change(() => f.setHasChaptersOnly(!f.hasChaptersOnly))}>
            Chapters
          </Choice>
          <Choice on={f.hasChatOnly} onClick={() => change(() => f.setHasChatOnly(!f.hasChatOnly))}>
            DGG chat
          </Choice>
        </Group>
        <div className="ml-auto flex items-center text-[13px] text-zinc-500 dark:text-zinc-400">
          {/* Keeps its place while hidden, so the filters don't move when it appears. */}
          <button
            type="button"
            onClick={f.resetFilters}
            aria-label="Reset filters"
            className={`h-8 px-2 rounded-full hover:text-zinc-900 dark:hover:text-white cursor-pointer ${active ? '' : 'invisible'}`}
          >
            Reset
          </button>
          <span aria-live="polite">{resultText}</span>
        </div>
      </div>
    </div>
  );
}
