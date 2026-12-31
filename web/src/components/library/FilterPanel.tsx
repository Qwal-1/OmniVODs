import { HelpCircle } from 'lucide-react';
import { CATEGORY_CHIPS, YEAR_PRESETS, type LibraryFilters, type SortOption } from './libraryFilters';

export function FilterPanel({
  filters,
  activeFilterCount,
  setShowSyntaxModal,
}: {
  filters: LibraryFilters;
  activeFilterCount: number;
  setShowSyntaxModal: (value: boolean) => void;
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
    <div className="mb-4 rounded-xl bg-white dark:bg-[#14161b] border border-zinc-200 dark:border-zinc-800/90 p-4 space-y-3 text-xs shadow-sm dark:shadow-none">
      {/* Text Match Inputs (Any / Exclude / Search In) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div className="space-y-1">
          <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
            Any of these <span className="text-zinc-400 dark:text-zinc-500 font-normal">(OR, comma-separated)</span>
          </label>
          <input
            type="text"
            value={anyOfText}
            onChange={(e) => {
              setAnyOfText(e.target.value);
              setPage(1);
            }}
            placeholder="e.g. hasan, vaush, ben shapiro"
            className="w-full bg-zinc-50 dark:bg-[#0b0c0e] border border-zinc-300 dark:border-zinc-700 rounded-md px-2.5 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-sky-500"
          />
        </div>

        <div className="space-y-1">
          <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
            Exclude words <span className="text-zinc-400 dark:text-zinc-500 font-normal">(NOT, comma-separated)</span>
          </label>
          <input
            type="text"
            value={excludeText}
            onChange={(e) => {
              setExcludeText(e.target.value);
              setPage(1);
            }}
            placeholder="e.g. gaming, factorio, league"
            className="w-full bg-zinc-50 dark:bg-[#0b0c0e] border border-zinc-300 dark:border-zinc-700 rounded-md px-2.5 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-sky-500"
          />
        </div>

        <div className="space-y-1">
          <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
            Search in
          </label>
          <div className="grid grid-cols-3 rounded-md border border-zinc-300 dark:border-zinc-700 overflow-hidden bg-zinc-50 dark:bg-[#0b0c0e]">
            {(
              [
                { key: 'all', label: 'All' },
                { key: 'title', label: 'Titles' },
                { key: 'chapters', label: 'Chapters' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => {
                  setSearchScope(opt.key);
                  setPage(1);
                }}
                className={`py-1.5 text-[11px] font-medium cursor-pointer transition-colors ${
                  searchScope === opt.key
                    ? 'bg-sky-600 text-white'
                    : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2.5 border-t border-zinc-200/80 dark:border-zinc-800/80">
        {/* Date Range */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            Date
          </span>
          <div className="flex flex-wrap items-center gap-1">
            {YEAR_PRESETS.map((yr) => {
              const active = dateFrom === yr.from && dateTo === yr.to;
              return (
                <button
                  key={yr.label}
                  type="button"
                  onClick={() => {
                    if (active) {
                      setDateFrom('');
                      setDateTo('');
                    } else {
                      setDateFrom(yr.from);
                      setDateTo(yr.to);
                    }
                    setPage(1);
                  }}
                  className={`px-2 py-1 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                    active
                      ? 'bg-sky-600 border-sky-600 text-white'
                      : 'bg-zinc-50 hover:bg-zinc-100 dark:bg-zinc-900 dark:hover:bg-zinc-800 border-zinc-200 dark:border-zinc-700/80 text-zinc-700 dark:text-zinc-300'
                  }`}
                >
                  {yr.label}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setPage(1);
              }}
              aria-label="From date"
              className="bg-zinc-50 dark:bg-[#0b0c0e] border border-zinc-300 dark:border-zinc-700 rounded-md px-2 py-1 text-[11px] text-zinc-800 dark:text-zinc-200"
            />
            <span className="text-zinc-400">–</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setPage(1);
              }}
              aria-label="To date"
              className="bg-zinc-50 dark:bg-[#0b0c0e] border border-zinc-300 dark:border-zinc-700 rounded-md px-2 py-1 text-[11px] text-zinc-800 dark:text-zinc-200"
            />
          </div>
        </div>

        {/* Sort, Watch Status & Has Chapters */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
              Watch
            </span>
            <div className="inline-flex rounded-md border border-zinc-300 dark:border-zinc-700 overflow-hidden bg-zinc-50 dark:bg-[#0b0c0e]">
              {(
                [
                  { key: 'all', label: 'All' },
                  { key: 'unwatched', label: 'Unwatched' },
                  { key: 'in_progress', label: 'In progress' },
                  { key: 'watched', label: 'Watched' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => {
                    setWatchStatus(opt.key);
                    setPage(1);
                  }}
                  className={`px-2 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                    watchStatus === opt.key
                      ? 'bg-sky-600 text-white'
                      : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <label className="inline-flex items-center gap-1.5 cursor-pointer text-zinc-700 dark:text-zinc-300 select-none">
            <input
              type="checkbox"
              checked={hasChaptersOnly}
              onChange={(e) => {
                setHasChaptersOnly(e.target.checked);
                setPage(1);
              }}
              className="rounded border-zinc-300 dark:border-zinc-600 accent-sky-600"
            />
            With chapters
          </label>

          <label className="inline-flex items-center gap-1.5 cursor-pointer text-zinc-700 dark:text-zinc-300 select-none">
            <input
              type="checkbox"
              checked={hasChatOnly}
              onChange={(e) => {
                setHasChatOnly(e.target.checked);
                setPage(1);
              }}
              className="rounded border-zinc-300 dark:border-zinc-600 accent-sky-600"
            />
            With DGG chat
          </label>

          <div className="inline-flex items-center gap-1.5">
            <span className="text-[11px] text-zinc-500">Sort:</span>
            <select
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value as SortOption);
                setPage(1);
              }}
              className="bg-zinc-50 dark:bg-[#0b0c0e] border border-zinc-300 dark:border-zinc-700 rounded-md px-2 py-1 text-[11px] text-zinc-800 dark:text-zinc-200 cursor-pointer"
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="longest">Longest first</option>
            </select>
          </div>
        </div>
      </div>

      {/* Chapter Categories */}
      <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-zinc-200/80 dark:border-zinc-800/80">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 mr-1">
          Chapters
        </span>
        {CATEGORY_CHIPS.map((chip) => {
          const active = categories.includes(chip.key);
          return (
            <button
              key={chip.key}
              type="button"
              onClick={() => toggleCategory(chip.key)}
              className={`px-2 py-1 rounded-md border text-[11px] font-medium cursor-pointer transition-colors ${
                active
                  ? 'bg-sky-600 border-sky-600 text-white'
                  : 'bg-zinc-50 hover:bg-zinc-100 dark:bg-zinc-900 dark:hover:bg-zinc-800 border-zinc-200 dark:border-zinc-700/80 text-zinc-700 dark:text-zinc-300'
              }`}
            >
              {chip.label}
            </button>
          );
        })}

        <div className="ml-auto flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowSyntaxModal(true)}
            className="inline-flex items-center gap-1 text-[11px] text-sky-600 hover:text-sky-500 dark:text-sky-400 dark:hover:text-sky-300 cursor-pointer"
          >
            <HelpCircle className="w-3 h-3" />
            Query syntax guide
          </button>
          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={resetFilters}
              className="text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200 underline cursor-pointer"
            >
              Reset filters
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
