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
      className="h-dvh bg-zinc-50 dark:bg-[#0b0c0e] flex flex-col overflow-hidden"
      aria-busy="true"
      aria-label="Loading VOD"
    >
      {/* Top bar skeleton */}
      <div className={`${theaterMode ? 'hidden' : 'flex'} h-11 shrink-0 border-b border-zinc-200 dark:border-zinc-800/80 bg-white dark:bg-[#111318] px-3 items-center justify-between gap-3`}>
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div className="h-6 w-16 rounded-md skeleton-shimmer shrink-0" />
          <div className="h-4 w-56 max-w-full rounded skeleton-shimmer" />
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <div className="h-6 w-20 rounded-md skeleton-shimmer hidden sm:block" />
          <div className="h-6 w-6 rounded-md skeleton-shimmer" />
        </div>
      </div>

      {/* Main player + chat skeleton */}
      <div className={`flex-1 min-h-0 flex flex-col ${chatSide === 'left' ? 'lg:flex-row-reverse' : 'lg:flex-row'}`}>
        <div className="flex-1 min-w-0 flex flex-col bg-black/95">
          <div className="flex-1 w-full skeleton-shimmer opacity-80" />
          <div className={`${theaterMode ? 'hidden' : 'flex'} h-10 shrink-0 bg-white dark:bg-[#111318] border-t border-zinc-200 dark:border-zinc-800/80 px-3 items-center gap-3`}>
            <div className="h-4 w-16 rounded skeleton-shimmer" />
            <div className="h-4 w-64 max-w-[60%] rounded skeleton-shimmer" />
          </div>
        </div>

        <div
          className={`${theaterMode ? 'hidden' : 'flex'} w-full h-[38dvh] lg:h-auto lg:w-[340px] shrink-0 bg-white dark:bg-[#111318] border-t lg:border-t-0 ${
            chatSide === 'left' ? 'lg:border-r' : 'lg:border-l'
          } border-zinc-200 dark:border-zinc-800/80 flex-col overflow-hidden`}
        >
          <div className="h-10 shrink-0 border-b border-zinc-200 dark:border-zinc-800/80 px-3 flex items-center justify-between">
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
