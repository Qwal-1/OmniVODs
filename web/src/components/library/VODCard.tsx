import { Link } from 'react-router-dom';
import { BarChart3, Clock } from 'lucide-react';
import type { AuthUser, VODListItem } from '../../api/client';
import { buildVodPath } from '../../lib/customVodUrl';
import { formatDay, formatDuration, formatHMS, subjectColor } from '../../lib/format';
import { isVodWatched } from '../../lib/libraryProgress';
import { getVodIncompleteLwod } from './chapterPreview';
import { CardLids } from './CardLids';
import { HighlightText } from './HighlightText';
import { VODCardThumbnail } from './VODCardThumbnail';
import { WatchedEye } from './WatchedEye';
import { WatchLiveLine } from './WatchLiveLine';

export function VODCard({
  vod,
  idx,
  user,
  wakes = false,
  highlightTerms,
  setPreviewVod,
  handleToggleWatched,
}: {
  vod: VODListItem;
  idx: number;
  user: AuthUser | null;
  /** The stream has just gone live, so its picture opens like an eye. */
  wakes?: boolean;
  highlightTerms: string[];
  setPreviewVod: (value: VODListItem) => void;
  handleToggleWatched: (vod: VODListItem) => void;
}) {
  const watched = isVodWatched(vod);
  return (
    <div data-vod={vod.id} className="vod-card group flex flex-col">
      <div className="isolate relative">
        <VODCardThumbnail vod={vod} index={idx} watched={watched} />
        {/* All-time views, for admins. The top right is the one corner no logo or live badge uses. */}
        {user?.isAdmin && vod.viewCount !== undefined && (
          <span
            data-view-count
            className="pointer-events-none absolute top-2 right-2 z-30 inline-flex items-center gap-1 rounded-md bg-black/65 px-1.5 py-0.5 text-xs font-medium tabular-nums text-white"
          >
            <BarChart3 className="w-3 h-3" aria-hidden="true" /> {vod.viewCount.toLocaleString()}
            <span className="sr-only"> views</span>
          </span>
        )}
        {wakes && <div className="card-wake" aria-hidden="true"><CardLids /></div>}
      </div>

      <div className="pt-3 flex-1 flex items-start gap-2.5">
        {!vod.isLive && <WatchedEye vod={vod} onToggleWatched={handleToggleWatched} />}
        <div className="flex-1 min-w-0">
          <Link
            to={buildVodPath(vod)}
            data-tv-focusable
            data-tv-card
            data-tv-autofocus={idx === 0 ? '' : undefined}
            className="font-bold text-lg leading-snug text-zinc-900 dark:text-white hover:underline decoration-2 underline-offset-2 line-clamp-2 mb-1"
          >
            <HighlightText text={vod.title} terms={highlightTerms} />
          </Link>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-sm text-zinc-500 dark:text-zinc-400">
            <span title={vod.date || undefined}>{vod.date ? formatDay(vod.date) : 'Unknown date'}</span>
            {vod.chapterCount > 0 && (() => {
              const cardIncompleteLwod = getVodIncompleteLwod(vod);
              return (
                <button
                  type="button"
                  onClick={() => setPreviewVod(vod)}
                  title="Preview chapters"
                  className="inline-flex items-center gap-1 hover:text-zinc-900 dark:hover:text-white underline decoration-dotted underline-offset-4 transition-colors cursor-pointer"
                >
                  {vod.chapterCount} {vod.chapterCount === 1 ? 'chapter' : 'chapters'}
                  {cardIncompleteLwod && (
                    <span
                      className="inline-flex text-zinc-400 dark:text-zinc-500"
                      title={
                        vod.isLive
                          ? 'LWOD in progress — chapters auto-refresh every 5 min'
                          : `LWOD chapters currently end at ${formatHMS(cardIncompleteLwod.coveredUntilSec)}`
                      }
                    >
                      <Clock className="w-3 h-3" />
                    </span>
                  )}
                </button>
              );
            })()}
            {!vod.isLive && vod.durationSec > 0 && <span>{formatDuration(vod.durationSec)}</span>}
          </div>

          {vod.isLive && <WatchLiveLine vod={vod} />}

          {vod.matchedChapters && vod.matchedChapters.length > 0 && (
            <div className="mt-2 -mx-1.5 space-y-0.5">
              {vod.matchedChapters.map((ch) => (
                <div key={ch.id} className="relative group/ch">
                  <Link
                    to={`${buildVodPath(vod, Boolean(vod.linkedKick))}?t=${ch.startSec}`}
                    title={ch.topic}
                    className="w-full text-left flex items-center gap-1.5 text-[13px] hover:bg-zinc-200 dark:hover:bg-zinc-800 rounded px-1.5 py-1 cursor-pointer no-underline"
                  >
                    <span className="tabular-nums font-semibold text-go shrink-0">{formatHMS(ch.startSec)}</span>
                    {ch.subject && (
                      <span className={`px-1 rounded border text-[10px] shrink-0 ${subjectColor(ch.subject)}`}>
                        {ch.subject}
                      </span>
                    )}
                    <span className="text-zinc-700 dark:text-zinc-300 truncate">
                      <HighlightText text={ch.topic} terms={highlightTerms} />
                    </span>
                  </Link>
                  <div className="pointer-events-none hidden group-hover/ch:block absolute left-0 right-0 bottom-full mb-1 z-30 rounded-lg bg-zinc-900/95 dark:bg-field/95 border border-zinc-700/90 px-2.5 py-2 shadow-xl text-[11px] leading-snug text-zinc-100 whitespace-normal break-words">
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <span className="font-mono text-sky-400">{formatHMS(ch.startSec)}</span>
                      {ch.subject && (
                        <span className={`px-1 rounded border text-[10px] ${subjectColor(ch.subject)}`}>
                          {ch.subject}
                        </span>
                      )}
                    </div>
                    <HighlightText text={ch.topic} terms={highlightTerms} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
