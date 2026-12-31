import { ChevronLeft, ChevronRight } from 'lucide-react';
import { getPaginationPages } from '../../lib/pagination';
import './library-list.css';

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
        className="page-button"
      >
        <ChevronLeft className="w-5 h-5" />
      </button>

      {getPaginationPages(page, totalPages).map((entry, idx) =>
        entry === 'ellipsis' ? (
          <span key={`e-${idx}`} className="px-2 py-1.5 select-none">
            …
          </span>
        ) : (
          <button
            key={entry}
            type="button"
            onClick={() => goToPage(entry)}
            aria-current={entry === page ? 'page' : undefined}
            className="page-button"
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
        className="page-button"
      >
        <ChevronRight className="w-5 h-5" />
      </button>
    </nav>
  ) : null;
}
