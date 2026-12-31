import { Link } from 'react-router-dom';
import { BarChart3, Clock, ExternalLink, RotateCcw } from 'lucide-react';
import type { AuthUser, VODListItem } from '../../api/client';
import { buildVodPath } from '../../lib/customVodUrl';
import { formatDay, formatDuration, formatHMS, subjectColor } from '../../lib/format';
import { isVodWatched, runtimeSec } from '../../lib/libraryProgress';
import { Eye } from '../Eye';
import { getVodIncompleteLwod } from './chapterPreview';
import { HighlightText } from './HighlightText';
import { VODCardThumbnail } from './VODCardThumbnail';

export function VODCard({
  vod,
  idx,
  user,
  highlightTerms,
  setPreviewVod,
  handleClearProgress,
  handleToggleWatched,
}: {
  vod: VODListItem;
  idx: number;
  user: AuthUser | null;
  highlightTerms: string[];
  setPreviewVod: (value: VODListItem) => void;
  handleClearProgress: (vod: VODListItem) => void;
  handleToggleWatched: (vod: VODListItem) => void;
}) {
  const watched = isVodWatched(vod);
  const inProgress = !watched && vod.watchedSec > 0;
  const leftSec = inProgress && !vod.isLive ? runtimeSec(vod) - vod.watchedSec : 0;
  return (
    <div className="group flex flex-col">
      <VODCardThumbnail vod={vod} index={idx} watched={watched} />

      <div className="pt-3 flex-1 flex items-start gap-2.5">
        {!vod.isLive && (
          <button
            type="button"
            onClick={() => handleToggleWatched(vod)}
            title={
              watched
                ? 'Watched. Click to mark as unwatched (clears progress)'
                : inProgress
                  ? 'Started. Click to mark as watched'
                  : 'Not watched yet. Click to mark as watched'
            }
            aria-label={watched ? 'Mark as unwatched (clears progress)' : 'Mark as watched'}
            aria-pressed={watched}
            className="shrink-0 -m-1.5 p-1.5 rounded-lg text-zinc-500 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <Eye state={watched ? 'shut' : inProgress ? 'half' : 'open'} className="w-[42px] h-[30px]" />
          </button>
        )}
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
            {watched && <span>Watched</span>}
            {leftSec > 0 && <span>{formatDuration(leftSec)} left</span>}
            <div className="ml-auto flex items-center gap-1.5">
              {user?.isAdmin && vod.viewCount !== undefined && (
                <span className="inline-flex items-center gap-1 font-mono text-zinc-500 dark:text-zinc-400 mr-0.5" title="All-time VOD views (admin only)">
                  <BarChart3 className="w-3 h-3" /> {vod.viewCount.toLocaleString()}
                </span>
              )}
              {inProgress && (
                <button
                  type="button"
                  onClick={() => handleClearProgress(vod)}
                  title={`Clear watch progress (${formatHMS(vod.watchedSec)})`}
                  aria-label="Clear watch progress"
                  className="p-1 rounded text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-200 dark:hover:bg-zinc-800 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-all cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {vod.isLive && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-sm">
              <span className="text-red-600 dark:text-red-400 font-semibold mr-0.5">Watch live:</span>
              <a
                href="https://www.destiny.gg/bigscreen"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/25 text-sky-700 dark:text-sky-300 font-medium transition-colors"
              >
                destiny.gg
                <ExternalLink className="w-2.5 h-2.5" />
              </a>
              {vod.source === 'youtube' && (
                <a
                  href={`https://youtu.be/${encodeURIComponent(vod.externalId)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-500/15 hover:bg-red-500/25 text-red-700 dark:text-red-300 font-medium transition-colors"
                >
                  YouTube
                  <ExternalLink className="w-2.5 h-2.5" />
                </a>
              )}
              <a
                href={`https://kick.com/${encodeURIComponent(vod.linkedKick?.slug || 'destiny')}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#53FC18]/15 hover:bg-[#53FC18]/25 text-emerald-700 dark:text-[#53FC18] font-medium transition-colors"
              >
                Kick
                <ExternalLink className="w-2.5 h-2.5" />
              </a>
            </div>
          )}

          {vod.matchedChapters && vod.matchedChapters.length > 0 && (
            <div className="mt-2 -mx-1.5 space-y-0.5">
              {vod.matchedChapters.map((ch) => (
                <div key={ch.id} className="relative group/ch">
                  <Link
                    to={`${buildVodPath(vod, Boolean(vod.linkedKick))}?t=${ch.startSec}`}
                    title={ch.topic}
                    className="w-full text-left flex items-center gap-1.5 text-[13px] hover:bg-zinc-200 dark:hover:bg-zinc-800 rounded px-1.5 py-1 cursor-pointer no-underline"
                  >
                    <span className="tabular-nums font-semibold text-sky-600 dark:text-sky-400 shrink-0">{formatHMS(ch.startSec)}</span>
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
