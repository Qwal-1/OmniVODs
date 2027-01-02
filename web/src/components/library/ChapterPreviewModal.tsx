import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock, ExternalLink, Search, X } from 'lucide-react';
import { api, type Chapter, type VODListItem } from '../../api/client';
import { buildVodPath } from '../../lib/customVodUrl';
import { formatDay, formatDuration, formatHMS, subjectColor } from '../../lib/format';
import { formatApproxDuration } from '../chapters/ChapterPanel';
import { chapterPreviewCache, getVodIncompleteLwod } from './chapterPreview';
import { HighlightText } from './HighlightText';
import { LibraryDialog } from './LibraryDialog';

const timeClass = 'w-16 shrink-0 tabular-nums font-semibold';
const rowClass = 'flex items-baseline gap-3 px-3 py-2.5 rounded-xl';

export function ChapterPreviewModal({
  vod,
  highlightTerms,
  onClose,
  onJump,
}: {
  vod: VODListItem;
  highlightTerms: string[];
  onClose: () => void;
  onJump: (startSec: number) => void;
}) {
  const [chapters, setChapters] = useState<Chapter[]>(() => chapterPreviewCache.get(vod.id) ?? []);
  const [loading, setLoading] = useState(() => !chapterPreviewCache.has(vod.id));
  const [error, setError] = useState(false);
  const [filterText, setFilterText] = useState('');

  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // A wheel gesture can keep its original event target after the cursor moves.
    // Hit-test each delta so the current hover position selects the scroll area.
    const routeWheel = (event: WheelEvent) => {
      if (event.ctrlKey || !event.deltaY || !event.cancelable) return;
      const hovered = document.elementFromPoint(event.clientX, event.clientY);
      const list = listRef.current;
      const page = document.scrollingElement;
      if (!hovered || !list || !page) return;
      const inPreview = panelRef.current?.contains(hovered);
      if (inPreview && (!list.contains(hovered) || list.scrollHeight <= list.clientHeight)) {
        event.preventDefault();
        return;
      }
      const origin = event.target;
      if (!(origin instanceof Node)) return;
      if (inPreview ? list.contains(origin) : !panelRef.current?.contains(origin)) return;

      // Redirect only a gesture still targeting the previous scroll area.
      const target = inPreview ? list : page;
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? target.clientHeight
        : event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
      target.scrollBy({ top: event.deltaY * unit, behavior: 'instant' });
    };
    window.addEventListener('wheel', routeWheel, { passive: false, capture: true });
    return () => window.removeEventListener('wheel', routeWheel, true);
  }, []);

  useEffect(() => {
    const cached = chapterPreviewCache.get(vod.id);
    if (cached) {
      setChapters(cached);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(false);
    api
      .getVODChapters(vod.id)
      .then((res) => {
        if (cancelled) return;
        const list = res.chapters ?? [];
        if (chapterPreviewCache.size >= 100) {
          const oldestKey = chapterPreviewCache.keys().next().value;
          if (oldestKey !== undefined) chapterPreviewCache.delete(oldestKey);
        }
        chapterPreviewCache.set(vod.id, list);
        setChapters(list);
      })
      .catch(() => {
        if (cancelled) return;
        setError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [vod.id]);

  const trimmedFilter = filterText.trim().toLowerCase();
  const visibleChapters = trimmedFilter
    ? chapters.filter(
        (ch) =>
          ch.topic.toLowerCase().includes(trimmedFilter) ||
          ch.subject.toLowerCase().includes(trimmedFilter) ||
          formatHMS(ch.startSec).includes(trimmedFilter)
      )
    : chapters;

  const activeHighlightTerms = trimmedFilter
    ? [filterText.trim(), ...highlightTerms]
    : highlightTerms;

  const incompleteLwod = !loading && !error ? getVodIncompleteLwod(vod, chapters) : null;

  const chapterCount = chapters.length || vod.chapterCount;

  return (
    <LibraryDialog
      label={`Chapters of ${vod.title}`}
      closeLabel="Close chapter preview"
      onClose={onClose}
      panelRef={panelRef}
      // A long list keeps its height, so the window doesn't jump while filtering.
      className={chapterCount > 6 ? 'h-[44rem]' : ''}
      heading={
        <>
          <Link
            to={buildVodPath(vod)}
            onClick={onClose}
            className="text-2xl max-sm:text-xl font-bold leading-tight hover:text-go line-clamp-2"
          >
            {vod.title}
          </Link>
          <div className="mt-1 flex flex-wrap gap-x-3 text-[15px] text-zinc-500 dark:text-zinc-400">
            <span>{vod.date ? formatDay(vod.date) : 'Unknown date'}</span>
            <span>
              {chapterCount} {chapterCount === 1 ? 'chapter' : 'chapters'}
            </span>
            {vod.durationSec > 0 && <span>{formatDuration(vod.durationSec)}</span>}
          </div>
        </>
      }
    >
      {chapterCount > 6 && (
        <div className="relative mx-6 mb-3 max-sm:mx-4 shrink-0">
          <Search className="w-[18px] h-[18px] text-zinc-500 dark:text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Find a chapter"
            aria-label="Find a chapter"
            className="w-full h-11 rounded-xl bg-white/80 dark:bg-black/25 pl-10 pr-11 text-[15px] placeholder:text-zinc-500 dark:placeholder:text-zinc-400 focus:outline-2 focus:outline-go"
          />
          {filterText && (
            <button
              type="button"
              onClick={() => setFilterText('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 p-2 rounded-lg text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white cursor-pointer"
              aria-label="Clear"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {/* The margins keep the scrollbar clear of the window's rounded corner. */}
      <div
        ref={listRef}
        className="flex-1 mr-1 mb-2.5 pl-3 pr-2 pb-0.5 max-sm:pl-1 max-sm:pr-0 overflow-y-auto overscroll-y-contain text-[15px]"
      >
        {loading ? (
          <div aria-busy="true" aria-label="Loading chapters">
            {Array.from({ length: Math.min(8, Math.max(4, vod.chapterCount || 6)) }).map((_, idx) => (
              <div key={idx} className={rowClass}>
                <div className="h-4 w-16 rounded skeleton-shimmer shrink-0" />
                <div className={`h-4 rounded skeleton-shimmer ${idx % 3 === 0 ? 'w-3/4' : idx % 3 === 1 ? 'w-1/2' : 'w-2/3'}`} />
              </div>
            ))}
          </div>
        ) : error || visibleChapters.length === 0 ? (
          <p className="px-3 py-8 text-center text-zinc-500 dark:text-zinc-400">
            {error
              ? "The chapters couldn't be loaded. Close this window and try again."
              : trimmedFilter
                ? 'No chapter matches this.'
                : 'This VOD has no chapters yet.'}
          </p>
        ) : (
          <>
            {visibleChapters.map((ch) => (
              <a
                key={ch.id}
                href={`${buildVodPath(vod, Boolean(vod.linkedKick))}?t=${ch.startSec}`}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  onJump(ch.startSec);
                }}
                className={`${rowClass} hover:bg-white/60 dark:hover:bg-white/10 transition-colors`}
              >
                <span className={`${timeClass} text-go`}>{formatHMS(ch.startSec)}</span>
                <span className="min-w-0 flex-1 leading-snug break-words">
                  <span className="mr-2">
                    <HighlightText text={ch.topic || ch.subject || 'Untitled chapter'} terms={activeHighlightTerms} />
                  </span>
                  {ch.subject && ch.topic && (
                    <span className={`inline-block px-2 rounded-full text-[13px] leading-5 ${subjectColor(ch.subject)}`}>
                      {ch.subject}
                    </span>
                  )}
                </span>
                {ch.lengthLabel && (
                  <span className="shrink-0 text-sm tabular-nums text-zinc-500 dark:text-zinc-400">{ch.lengthLabel}</span>
                )}
              </a>
            ))}
            {incompleteLwod && !trimmedFilter && (
              <div className={`${rowClass} text-zinc-500 dark:text-zinc-400`}>
                <span className={timeClass}>{formatHMS(incompleteLwod.coveredUntilSec)}</span>
                <p className="min-w-0 flex-1 leading-snug">
                  <Clock className="inline w-4 h-4 mr-1.5 -mt-0.5" />
                  {vod.isLive
                    ? 'Still being written. New chapters show up every 5 minutes.'
                    : 'The rest of this VOD has no chapters on LWOD yet.'}
                  {vod.sheetUrl && (
                    <a
                      href={vod.sheetUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 ml-1.5 underline underline-offset-2 hover:text-zinc-900 dark:hover:text-white"
                    >
                      LWOD sheet
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </p>
                {incompleteLwod.missingSec > 0 && (
                  <span className="shrink-0 text-sm tabular-nums">{formatApproxDuration(incompleteLwod.missingSec)}</span>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </LibraryDialog>
  );
}
