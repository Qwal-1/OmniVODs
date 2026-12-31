import { X } from 'lucide-react';
import { CATEGORY_CHIPS, type LibraryFilters } from './libraryFilters';

export function ActiveFilterPills({
  filters,
}: {
  filters: LibraryFilters;
}) {
  const {
    anyOfText,
    setAnyOfText,
    excludeText,
    setExcludeText,
    searchScope,
    setSearchScope,
    dateFrom,
    setDateFrom,
    dateTo,
    setDateTo,
    categories,
    hasChaptersOnly,
    setHasChaptersOnly,
    hasChatOnly,
    setHasChatOnly,
    watchStatus,
    setWatchStatus,
    sortBy,
    setSortBy,
    toggleCategory,
    resetFilters,
    setPage,
  } = filters;

  return (
    <div className="mb-4 flex flex-wrap items-center gap-1.5 text-[11px]">
      {anyOfText.trim() && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/30 text-sky-700 dark:text-sky-300">
          OR: {anyOfText.trim()}
          <button type="button" onClick={() => { setAnyOfText(''); setPage(1); }} className="hover:text-sky-900 dark:hover:text-white cursor-pointer" aria-label="Remove OR filter">
            <X className="w-3 h-3" />
          </button>
        </span>
      )}
      {excludeText.trim() && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-500/15 border border-red-500/30 text-red-700 dark:text-red-300">
          Exclude: {excludeText.trim()}
          <button type="button" onClick={() => { setExcludeText(''); setPage(1); }} className="hover:text-red-900 dark:hover:text-white cursor-pointer" aria-label="Remove exclude filter">
            <X className="w-3 h-3" />
          </button>
        </span>
      )}
      {searchScope !== 'all' && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-200/80 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200">
          In: {searchScope === 'title' ? 'Titles' : 'Chapters'}
          <button type="button" onClick={() => { setSearchScope('all'); setPage(1); }} className="hover:text-zinc-900 dark:hover:text-white cursor-pointer" aria-label="Remove scope filter">
            <X className="w-3 h-3" />
          </button>
        </span>
      )}
      {(dateFrom || dateTo) && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-200/80 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 font-mono">
          {dateFrom || '…'} → {dateTo || '…'}
          <button type="button" onClick={() => { setDateFrom(''); setDateTo(''); setPage(1); }} className="hover:text-zinc-900 dark:hover:text-white cursor-pointer" aria-label="Remove date filter">
            <X className="w-3 h-3" />
          </button>
        </span>
      )}
      {categories.map((cat) => {
        const label = CATEGORY_CHIPS.find((c) => c.key === cat)?.label ?? cat;
        return (
          <span key={cat} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-500/30 text-sky-700 dark:text-sky-300">
            {label}
            <button type="button" onClick={() => toggleCategory(cat)} className="hover:text-sky-900 dark:hover:text-white cursor-pointer" aria-label={`Remove ${label} filter`}>
              <X className="w-3 h-3" />
            </button>
          </span>
        );
      })}
      {hasChaptersOnly && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-200/80 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200">
          With chapters
          <button type="button" onClick={() => { setHasChaptersOnly(false); setPage(1); }} className="hover:text-zinc-900 dark:hover:text-white cursor-pointer" aria-label="Remove chapters filter">
            <X className="w-3 h-3" />
          </button>
        </span>
      )}
      {hasChatOnly && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300">
          With DGG chat
          <button type="button" onClick={() => { setHasChatOnly(false); setPage(1); }} className="hover:text-emerald-900 dark:hover:text-white cursor-pointer" aria-label="Remove DGG chat filter">
            <X className="w-3 h-3" />
          </button>
        </span>
      )}
      {watchStatus !== 'all' && (
        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border ${
          watchStatus === 'watched'
            ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
            : watchStatus === 'in_progress'
              ? 'bg-amber-500/15 border-amber-500/30 text-amber-700 dark:text-amber-300'
              : 'bg-sky-500/15 border-sky-500/30 text-sky-700 dark:text-sky-300'
        }`}>
          {watchStatus === 'watched' ? 'Watched' : watchStatus === 'in_progress' ? 'In progress' : 'Unwatched'}
          <button type="button" onClick={() => { setWatchStatus('all'); setPage(1); }} className="hover:text-zinc-900 dark:hover:text-white cursor-pointer" aria-label="Remove watch status filter">
            <X className="w-3 h-3" />
          </button>
        </span>
      )}
      {sortBy !== 'newest' && (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-200/80 dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200">
          Sort: {sortBy === 'oldest' ? 'Oldest' : 'Longest'}
          <button type="button" onClick={() => { setSortBy('newest'); setPage(1); }} className="hover:text-zinc-900 dark:hover:text-white cursor-pointer" aria-label="Reset sort">
            <X className="w-3 h-3" />
          </button>
        </span>
      )}
      <button
        type="button"
        onClick={resetFilters}
        className="text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200 underline ml-1 cursor-pointer"
      >
        Clear all
      </button>
    </div>
  );
}
