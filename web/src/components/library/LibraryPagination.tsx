import { ChevronLeft, ChevronRight } from 'lucide-react';
import { getPaginationPages } from '../../lib/pagination';

export function LibraryPagination({
  className,
  page,
  totalPages,
  goToPage,
}: {
  className: string;
  page: number;
  totalPages: number;
  goToPage: (nextPage: number) => void;
}) {
  return totalPages > 1 ? (
    <nav aria-label="VOD pagination" className={className}>
      <button
        type="button"
        onClick={() => goToPage(page - 1)}
        disabled={page <= 1}
        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-zinc-100 dark:bg-[#14161b] dark:hover:bg-zinc-800 border border-zinc-300 dark:border-zinc-700/80 text-zinc-700 dark:text-zinc-200 font-medium disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
      >
        <ChevronLeft className="w-3.5 h-3.5" />
        Prev
      </button>

      {getPaginationPages(page, totalPages).map((entry, idx) =>
        entry === 'ellipsis' ? (
          <span key={`e-${idx}`} className="px-2 py-1.5 text-zinc-400 dark:text-zinc-500 select-none">
            …
          </span>
        ) : (
          <button
            key={entry}
            type="button"
            onClick={() => goToPage(entry)}
            aria-current={entry === page ? 'page' : undefined}
            className={`min-w-8 px-2.5 py-1.5 rounded-lg border font-medium cursor-pointer ${
              entry === page
                ? 'bg-sky-600 border-sky-600 text-white'
                : 'bg-white hover:bg-zinc-100 dark:bg-[#14161b] dark:hover:bg-zinc-800 border-zinc-300 dark:border-zinc-700/80 text-zinc-700 dark:text-zinc-200'
            }`}
          >
            {entry}
          </button>
        )
      )}

      <button
        type="button"
        onClick={() => goToPage(page + 1)}
        disabled={page >= totalPages}
        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-zinc-100 dark:bg-[#14161b] dark:hover:bg-zinc-800 border border-zinc-300 dark:border-zinc-700/80 text-zinc-700 dark:text-zinc-200 font-medium disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
      >
        Next
        <ChevronRight className="w-3.5 h-3.5" />
      </button>
    </nav>
  ) : null;
}
