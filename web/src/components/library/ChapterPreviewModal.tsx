import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Clock, ExternalLink, ListVideo, Play, Search, X } from 'lucide-react';
import { api, type Chapter, type VODListItem } from '../../api/client';
import { buildVodPath } from '../../lib/customVodUrl';
import { formatHMS, subjectColor } from '../../lib/format';
import { formatApproxDuration } from '../chapters/ChapterPanel';
import { chapterPreviewCache, getVodIncompleteLwod } from './chapterPreview';
import { HighlightText } from './HighlightText';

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
  const [error, setError] = useState<string | null>(null);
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
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    const cached = chapterPreviewCache.get(vod.id);
    if (cached) {
      setChapters(cached);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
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
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load chapters');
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

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 dark:bg-black/75 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        className="w-full max-w-xl max-h-[82vh] flex flex-col rounded-xl bg-white dark:bg-[#14161b] border border-zinc-200 dark:border-zinc-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400 mb-0.5 flex-wrap">
              <ListVideo className="w-3.5 h-3.5 text-sky-500 shrink-0" />
              <span>{vod.date || 'Unknown date'}</span>
              {vod.durationSec > 0 && (
                <>
                  <span>·</span>
                  <span className="font-mono">{formatHMS(vod.durationSec)}</span>
                </>
              )}
              <span>·</span>
              <span>{chapters.length || vod.chapterCount} chapters</span>
              {incompleteLwod && (
                <span
                  className="inline-flex items-center text-zinc-400 dark:text-zinc-500"
                  title={
                    vod.isLive
                      ? 'LWOD in progress — chapters auto-refresh every 5 min'
                      : `LWOD chapters currently end at ${formatHMS(incompleteLwod.coveredUntilSec)}`
                  }
                >
                  <Clock className="w-3 h-3" />
                </span>
              )}
            </div>
            <Link
              to={buildVodPath(vod)}
              onClick={onClose}
              className="font-semibold text-sm text-zinc-900 dark:text-white hover:text-sky-600 dark:hover:text-sky-400 line-clamp-2"
            >
              {vod.title}
            </Link>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer shrink-0"
            aria-label="Close chapter preview"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Quick filter when there are many chapters */}
        {chapters.length > 6 && (
          <div className="px-4 py-2 border-b border-zinc-200 dark:border-zinc-800/80 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Filter chapters..."
                className="w-full bg-zinc-50 dark:bg-[#0b0c0e] border border-zinc-300 dark:border-zinc-700/80 rounded-md pl-8 pr-7 py-1.5 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-sky-500"
              />
              {filterText && (
                <button
                  type="button"
                  onClick={() => setFilterText('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                  aria-label="Clear filter"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Chapter list */}
        <div ref={listRef} className="flex-1 overflow-y-auto overscroll-y-contain divide-y divide-zinc-200/70 dark:divide-zinc-800/70">
          {loading ? (
            <div className="divide-y divide-zinc-200/70 dark:divide-zinc-800/70" aria-busy="true" aria-label="Loading chapters">
              {Array.from({ length: Math.min(8, Math.max(4, vod.chapterCount || 6)) }).map((_, idx) => (
                <div key={idx} className="px-4 py-2.5 flex items-start gap-2.5">
                  <div className="h-3.5 w-12 rounded skeleton-shimmer shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex items-center gap-1.5">
                      <div className="h-3.5 w-14 rounded skeleton-shimmer" />
                      <div className="h-3 w-10 rounded skeleton-shimmer" />
                    </div>
                    <div
                      className={`h-3.5 rounded skeleton-shimmer ${
                        idx % 3 === 0 ? 'w-5/6' : idx % 3 === 1 ? 'w-3/4' : 'w-2/3'
                      }`}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : error ? (
            <div className="py-8 text-center text-xs text-red-500">{error}</div>
          ) : visibleChapters.length === 0 ? (
            <div className="py-8 text-center text-xs text-zinc-500">
              {trimmedFilter ? 'No chapters match your filter.' : 'No chapters available.'}
            </div>
          ) : (
            <>
              {visibleChapters.map((ch) => {
                const href = `${buildVodPath(vod, Boolean(vod.linkedKick))}?t=${ch.startSec}`;
                return (
                <a
                  key={ch.id}
                  href={href}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
                      return;
                    }
                    e.preventDefault();
                    onJump(ch.startSec);
                  }}
                  className="w-full text-left px-4 py-2.5 hover:bg-zinc-50 dark:hover:bg-zinc-800/60 transition-colors flex items-start gap-2.5 cursor-pointer group/row no-underline"
                >
                  <span className="font-mono text-xs text-sky-600 dark:text-sky-400 shrink-0 pt-0.5 w-14">
                    {formatHMS(ch.startSec)}
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {ch.subject && (
                        <span className={`px-1.5 py-0.25 rounded border text-[10px] shrink-0 ${subjectColor(ch.subject)}`}>
                          {ch.subject}
                        </span>
                      )}
                      {ch.lengthLabel && (
                        <span className="text-[10px] font-mono text-zinc-400 dark:text-zinc-500">
                          {ch.lengthLabel}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-zinc-800 dark:text-zinc-200 group-hover/row:text-zinc-950 dark:group-hover/row:text-white leading-snug break-words">
                      <HighlightText text={ch.topic || ch.subject || 'Untitled chapter'} terms={activeHighlightTerms} />
                    </div>
                  </div>
                  <Play className="w-3.5 h-3.5 text-zinc-400 opacity-0 group-hover/row:opacity-100 group-hover/row:text-sky-500 transition-opacity shrink-0 mt-1" />
                </a>
                );
              })}
              {incompleteLwod && !trimmedFilter && (
                <div className="px-4 py-2.5 flex items-start gap-2.5 bg-zinc-100/60 dark:bg-zinc-900/40 text-zinc-500 dark:text-zinc-400">
                  <span className="font-mono text-xs text-zinc-400 dark:text-zinc-500 shrink-0 pt-0.5 w-14">
                    {formatHMS(incompleteLwod.coveredUntilSec)}
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="inline-flex items-center gap-1 px-1.5 py-0 rounded border border-dashed border-zinc-300 dark:border-zinc-700 text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
                        <Clock className="w-2.5 h-2.5" />
                        {vod.isLive ? 'In progress' : 'Unlogged'}
                      </span>
                      {incompleteLwod.missingSec > 0 && (
                        <span className="text-[10px] font-mono text-zinc-400 dark:text-zinc-500">
                          {formatApproxDuration(incompleteLwod.missingSec)}
                        </span>
                      )}
                    </div>
                    <p className="text-xs leading-snug italic text-zinc-500 dark:text-zinc-400">
                      {vod.isLive
                        ? 'LWOD in progress — chapters auto-refresh every 5 min.'
                        : 'Remaining portion of this VOD has not been logged on LWOD yet.'}
                      {vod.sheetUrl && (
                        <a
                          href={vod.sheetUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="not-italic inline-flex items-center gap-0.5 ml-1.5 underline underline-offset-2 text-zinc-600 hover:text-zinc-900 dark:text-zinc-300 dark:hover:text-white"
                        >
                          LWOD sheet
                          <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      )}
                    </p>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
