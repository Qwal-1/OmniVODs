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
        aria-label="Previous page"
        title="Previous page"
        className="inline-flex items-center justify-center w-10 h-10 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-zinc-800 disabled:opacity-40 disabled:pointer-events-none cursor-pointer transition-colors"
      >
        <ChevronLeft className="w-5 h-5" />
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
            className={`min-w-10 h-10 px-2 rounded-lg tabular-nums cursor-pointer transition-colors ${
              entry === page
                ? 'bg-zinc-200 dark:bg-zinc-800 text-zinc-900 dark:text-white font-bold'
                : 'text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-zinc-800'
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
        aria-label="Next page"
        title="Next page"
        className="inline-flex items-center justify-center w-10 h-10 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-zinc-800 disabled:opacity-40 disabled:pointer-events-none cursor-pointer transition-colors"
      >
        <ChevronRight className="w-5 h-5" />
      </button>
    </nav>
  ) : null;
}
