import { Brand } from '../Brand';
import './watch.css';

export function WatchSkeleton({
  theaterMode,
  chatSide,
}: {
  theaterMode: boolean;
  chatSide: 'left' | 'right';
}) {
  const nickWidths = ['w-12', 'w-16', 'w-10', 'w-14', 'w-12', 'w-16', 'w-11', 'w-14'];
  const msgWidths = ['w-44', 'w-32', 'w-52', 'w-28', 'w-48', 'w-36', 'w-40', 'w-56', 'w-24', 'w-44'];
  return (
    <div
      className={`h-dvh bg-zinc-50 dark:bg-page flex flex-col overflow-hidden ${theaterMode ? '' : 'watch-framed'}`}
      aria-busy="true"
      aria-label="Loading VOD"
    >
      {/* Top bar skeleton */}
      <div className={`${theaterMode ? 'hidden' : 'flex'} h-14 max-sm:h-[50px] max-lg:landscape:h-10 shrink-0 px-3.5 max-sm:px-2 items-center justify-between gap-3`}>
        <div className="flex items-center gap-4 max-sm:gap-2.5 min-w-0 flex-1">
          {/* In the place it has on the page, so that the eye doesn't come and go. */}
          <span data-tv-hide className="flex shrink-0">
            <Brand compact page="watch" />
          </span>
          <div className="h-4 w-56 max-w-full rounded skeleton-shimmer" />
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <div className="h-6 w-20 rounded-md skeleton-shimmer hidden sm:block" />
          <div className="h-6 w-6 rounded-md skeleton-shimmer" />
        </div>
      </div>

      {/* Main player + chat skeleton */}
      <div className={`flex-1 min-h-0 flex flex-col ${chatSide === 'left' ? 'max-lg:landscape:flex-row-reverse lg:flex-row-reverse' : 'max-lg:landscape:flex-row lg:flex-row'}`}>
        <div data-side={chatSide} className="watch-stage flex-1 max-lg:portrait:flex-none min-w-0 flex flex-col bg-black/95">
          <div className="watch-video flex-1 max-lg:portrait:aspect-video w-full skeleton-shimmer opacity-80" />
        </div>

        {!theaterMode && <div className="watch-divider hidden lg:flex" />}
        <div
          data-side={chatSide}
          className={`${theaterMode ? 'hidden' : 'flex'} watch-side w-full max-lg:portrait:flex-1 max-lg:landscape:w-[250px] lg:w-(--chat-width) shrink-0 flex-col overflow-hidden`}
        >
          <div className="h-20 shrink-0 px-4 flex items-center justify-between">
            <div className="h-4 w-24 rounded skeleton-shimmer" />
            <div className="flex items-center gap-1.5">
              <div className="h-5 w-5 rounded skeleton-shimmer" />
              <div className="h-5 w-5 rounded skeleton-shimmer" />
            </div>
          </div>
          <div className="flex-1 p-3 space-y-2.5 overflow-hidden">
            {Array.from({ length: 70 }).map((_, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <div className="h-3 w-9 rounded skeleton-shimmer shrink-0" />
                <div className={`h-3.5 ${nickWidths[idx % nickWidths.length]} rounded skeleton-shimmer shrink-0`} />
                <div className={`h-3.5 ${msgWidths[(idx * 3) % msgWidths.length]} max-w-full rounded skeleton-shimmer`} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
