import { X } from 'lucide-react';
import { formatDay } from '../../lib/format';
import { CATEGORY_CHIPS, SCOPE_LABELS, SORT_LABELS, WATCH_LABELS, type LibraryFilters } from './libraryFilters';

function dateLabel(from: string, to: string) {
  if (from && to) return `${formatDay(from)} to ${formatDay(to)}`;
  return from ? `From ${formatDay(from)}` : `Until ${formatDay(to)}`;
}

/** What the list is filtered by, so it stays clear while the filter panel is closed. */
export function ActiveFilterPills({ filters: f }: { filters: LibraryFilters }) {
  const pills: [label: string, remove: () => void][] = [];
  if (f.query.trim()) pills.push([`“${f.query.trim()}”`, () => f.setQuery('')]);
  if (f.anyOfText.trim()) pills.push([`Any of: ${f.anyOfText.trim()}`, () => f.setAnyOfText('')]);
  if (f.excludeText.trim()) pills.push([`Without: ${f.excludeText.trim()}`, () => f.setExcludeText('')]);
  if (f.searchScope !== 'all') pills.push([`In ${SCOPE_LABELS[f.searchScope].toLowerCase()}`, () => f.setSearchScope('all')]);
  if (f.watchStatus !== 'all') pills.push([WATCH_LABELS[f.watchStatus], () => f.setWatchStatus('all')]);
  for (const key of f.categories) {
    pills.push([CATEGORY_CHIPS.find((chip) => chip.key === key)?.label ?? key, () => f.toggleCategory(key)]);
  }
  if (f.dateFrom || f.dateTo) {
    pills.push([
      dateLabel(f.dateFrom, f.dateTo),
      () => {
        f.setDateFrom('');
        f.setDateTo('');
      },
    ]);
  }
  if (f.hasChaptersOnly) pills.push(['With chapters', () => f.setHasChaptersOnly(false)]);
  if (f.hasChatOnly) pills.push(['With DGG chat', () => f.setHasChatOnly(false)]);
  if (f.sortBy !== 'newest') pills.push([`${SORT_LABELS[f.sortBy]} first`, () => f.setSortBy('newest')]);

  return (
    <>
      {pills.map(([label, remove]) => (
        <button
          key={label}
          type="button"
          onClick={() => {
            remove();
            f.setPage(1);
          }}
          title="Remove this filter"
          className="inline-flex max-w-full items-center gap-1.5 h-9 pl-3.5 pr-2.5 rounded-full bg-white/70 hover:bg-white dark:bg-white/10 dark:hover:bg-white/20 cursor-pointer transition-colors"
        >
          <span className="truncate">{label}</span>
          <X className="w-3.5 h-3.5 shrink-0 opacity-70" />
        </button>
      ))}
      <button
        type="button"
        onClick={f.resetFilters}
        className="h-9 px-2.5 rounded-full text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white cursor-pointer"
      >
        Clear all
      </button>
    </>
  );
}
