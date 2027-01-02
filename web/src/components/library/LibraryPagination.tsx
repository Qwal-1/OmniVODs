import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLocation } from 'react-router-dom';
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
  const { pathname, search } = useLocation();
  const pageHref = (target: number) => {
    const params = new URLSearchParams(search);
    if (target > 1) params.set('page', String(target));
    else params.delete('page');
    const query = params.toString();
    return query ? `${pathname}?${query}` : pathname;
  };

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
          // A link, so that search engines find the older VODs and a page can open in a new tab.
          <a
            key={entry}
            href={pageHref(entry)}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              goToPage(entry);
            }}
            aria-current={entry === page ? 'page' : undefined}
            className="page-button"
          >
            {entry}
          </a>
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
