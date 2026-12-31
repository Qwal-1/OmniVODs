import { Link } from 'react-router-dom';
import { CheckCircle2, Clock, ExternalLink, Eye, ListVideo, RotateCcw } from 'lucide-react';
import type { AuthUser, VODListItem } from '../../api/client';
import { buildVodPath } from '../../lib/customVodUrl';
import { formatHMS, subjectColor } from '../../lib/format';
import { isVodWatched } from '../../lib/libraryProgress';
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
  return (
    <div
      className={`group rounded-xl bg-white dark:bg-[#14161b] border shadow-sm dark:shadow-none overflow-hidden flex flex-col transition-colors ${
        vod.isLive
          ? 'border-red-500/60 dark:border-red-500/50 hover:border-red-500 dark:hover:border-red-400'
          : 'border-zinc-200 dark:border-zinc-800/80 hover:border-zinc-300 dark:hover:border-zinc-700'
      }`}
    >
      <VODCardThumbnail vod={vod} index={idx} watched={watched} />

      <div className="p-3.5 flex-1 flex flex-col">
        <Link
          to={buildVodPath(vod)}
          data-tv-focusable
          data-tv-card
          data-tv-autofocus={idx === 0 ? '' : undefined}
          className="font-semibold text-sm text-zinc-900 dark:text-zinc-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 line-clamp-2 mb-1.5 transition-colors"
        >
          <HighlightText text={vod.title} terms={highlightTerms} />
        </Link>
        <div className="flex items-center gap-3 text-[11px] text-zinc-500 dark:text-zinc-400 mt-auto">
          <span className="inline-flex items-center gap-1">
            <Clock className="w-3 h-3" /> {vod.date || 'Unknown date'}
          </span>
          {vod.chapterCount > 0 && (() => {
            const cardIncompleteLwod = getVodIncompleteLwod(vod);
            return (
              <button
                type="button"
                onClick={() => setPreviewVod(vod)}
                title="Preview chapters"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 -mx-1 rounded hover:bg-sky-500/15 text-zinc-600 dark:text-zinc-400 hover:text-sky-600 dark:hover:text-sky-400 transition-colors cursor-pointer"
              >
                <ListVideo className="w-3 h-3" /> {vod.chapterCount} chapters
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
          <div className="ml-auto flex items-center gap-1.5">
            {user?.isAdmin && vod.viewCount !== undefined && (
              <span className="inline-flex items-center gap-1 font-mono text-zinc-500 dark:text-zinc-400 mr-0.5" title="All-time VOD views (admin only)">
                <Eye className="w-3 h-3" /> {vod.viewCount.toLocaleString()}
              </span>
            )}
            {inProgress && (
              <button
                type="button"
                onClick={() => handleClearProgress(vod)}
                title={`Clear watch progress (${formatHMS(vod.watchedSec)})`}
                aria-label="Clear watch progress"
                className="p-0.5 rounded text-zinc-400 hover:text-zinc-700 dark:text-zinc-500 dark:hover:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-all cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
            {!vod.isLive && (
              <button
                type="button"
                onClick={() => handleToggleWatched(vod)}
                title={watched ? 'Watched — click to mark as unwatched (clears progress)' : 'Mark as watched'}
                aria-label={watched ? 'Mark as unwatched (clears progress)' : 'Mark as watched'}
                aria-pressed={watched}
                className={`p-0.5 rounded transition-all cursor-pointer ${
                  watched
                    ? 'text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300 hover:bg-emerald-500/15'
                    : 'text-zinc-400 hover:text-emerald-600 dark:text-zinc-500 dark:hover:text-emerald-400 hover:bg-emerald-500/15 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {vod.isLive && (
          <div className="mt-2.5 pt-2 border-t border-zinc-200 dark:border-zinc-800/80 flex flex-wrap items-center gap-1.5 text-[11px]">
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
          <div className="mt-2.5 pt-2.5 border-t border-zinc-200 dark:border-zinc-800/80 space-y-1">
            {vod.matchedChapters.map((ch) => (
              <div key={ch.id} className="relative group/ch">
                <Link
                  to={`${buildVodPath(vod, Boolean(vod.linkedKick))}?t=${ch.startSec}`}
                  title={ch.topic}
                  className="w-full text-left flex items-center gap-1.5 text-[11px] hover:bg-zinc-100 dark:hover:bg-zinc-800/70 rounded px-1.5 py-1 cursor-pointer no-underline"
                >
                  <span className="font-mono text-sky-600 dark:text-sky-400 shrink-0">{formatHMS(ch.startSec)}</span>
                  {ch.subject && (
                    <span className={`px-1 rounded border text-[10px] shrink-0 ${subjectColor(ch.subject)}`}>
                      {ch.subject}
                    </span>
                  )}
                  <span className="text-zinc-700 dark:text-zinc-300 truncate">
                    <HighlightText text={ch.topic} terms={highlightTerms} />
                  </span>
                </Link>
                <div className="pointer-events-none hidden group-hover/ch:block absolute left-0 right-0 bottom-full mb-1 z-30 rounded-lg bg-zinc-900/95 dark:bg-[#0d0f14]/95 border border-zinc-700/90 px-2.5 py-2 shadow-xl text-[11px] leading-snug text-zinc-100 whitespace-normal break-words">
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
  );
}
