import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Crosshair, ListVideo, PanelBottom, PanelRight, Search } from 'lucide-react';
import type { Chapter } from '../../api/client';
import { formatHMS, subjectColor } from '../../lib/format';

export function findActiveChapterIndex(chapters: Chapter[], currentTimeSec: number): number {
  let active = -1;
  for (let i = 0; i < chapters.length; i++) {
    if (chapters[i].startSec <= currentTimeSec + 0.5) {
      active = i;
    } else {
      break;
    }
  }
  return active;
}

interface ActiveChapterBarProps {
  chapters: Chapter[];
  currentTimeSec: number;
  durationSec?: number;
  compact?: boolean;
  onTogglePosition?: () => void;
  onSeek: (sec: number) => void;
}

export function ActiveChapterBar({
  chapters,
  currentTimeSec,
  durationSec = 0,
  compact = false,
  onTogglePosition,
  onSeek,
}: ActiveChapterBarProps) {
  const activeIdx = useMemo(
    () => findActiveChapterIndex(chapters, currentTimeSec),
    [chapters, currentTimeSec]
  );
  if (chapters.length === 0) return null;

  const current = activeIdx >= 0 ? chapters[activeIdx] : chapters[0];
  const prev = activeIdx > 0 ? chapters[activeIdx - 1] : null;
  const next = activeIdx + 1 < chapters.length ? chapters[activeIdx + 1] : null;

  const chapterEndSec = next
    ? next.startSec
    : durationSec > current.startSec
      ? durationSec
      : null;
  const remainingSec =
    chapterEndSec !== null ? Math.max(0, Math.ceil(chapterEndSec - currentTimeSec)) : null;

  if (compact) {
    return (
      <div className="bg-white dark:bg-[#13151a] border-b border-zinc-200 dark:border-zinc-800/90 px-2.5 py-2 max-lg:landscape:px-2 max-lg:landscape:py-1 text-xs space-y-1 max-lg:landscape:space-y-0 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400 shrink-0 max-lg:landscape:hidden">
              {formatHMS(current.startSec)}
            </span>
            {current.subject && (
              <span
                className={`px-1.5 py-0 rounded border text-[10px] font-medium shrink-0 max-lg:landscape:hidden ${subjectColor(
                  current.subject
                )}`}
              >
                {current.subject}
              </span>
            )}
            {current.lengthLabel && (
              <span className="text-[11px] text-zinc-500 shrink-0 max-lg:landscape:hidden">({current.lengthLabel})</span>
            )}
            {remainingSec !== null && (
              <span
                className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums shrink-0 max-lg:landscape:hidden"
                title="Time remaining in current chapter"
              >
                · {formatHMS(remainingSec)} left
              </span>
            )}
            <span
              className="hidden max-lg:landscape:inline text-[11px] text-zinc-900 dark:text-zinc-100 font-medium truncate"
              title={current.topic}
            >
              {current.topic}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={!prev}
              onClick={() => prev && onSeek(prev.startSec)}
              className="inline-flex items-center justify-center px-2.5 py-2 sm:px-2 sm:py-1.5 max-lg:landscape:px-2 max-lg:landscape:py-1 rounded-md bg-zinc-100 hover:bg-zinc-200 active:bg-zinc-300 dark:bg-zinc-800/80 dark:hover:bg-zinc-700 dark:active:bg-zinc-600 disabled:opacity-35 disabled:cursor-not-allowed text-zinc-700 dark:text-zinc-200 cursor-pointer transition-colors"
              title={prev ? `Previous: ${prev.topic}` : 'No previous chapter'}
              aria-label="Previous chapter"
            >
              <ChevronLeft className="w-5 h-5 sm:w-4 sm:h-4" />
            </button>
            <button
              type="button"
              disabled={!next}
              onClick={() => next && onSeek(next.startSec)}
              className="inline-flex items-center justify-center px-2.5 py-2 sm:px-2 sm:py-1.5 max-lg:landscape:px-2 max-lg:landscape:py-1 rounded-md bg-zinc-100 hover:bg-zinc-200 active:bg-zinc-300 dark:bg-zinc-800/80 dark:hover:bg-zinc-700 dark:active:bg-zinc-600 disabled:opacity-35 disabled:cursor-not-allowed text-zinc-700 dark:text-zinc-200 cursor-pointer transition-colors"
              title={next ? `Next: ${next.topic}` : 'No next chapter'}
              aria-label="Next chapter"
            >
              <ChevronRight className="w-5 h-5 sm:w-4 sm:h-4" />
            </button>
            {onTogglePosition && (
              <button
                type="button"
                onClick={onTogglePosition}
                className="hidden lg:inline-flex items-center justify-center p-1.5 rounded-md bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800/60 dark:hover:bg-zinc-700 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 cursor-pointer transition-colors"
                title="Move chapter bar below video (more chat space)"
              >
                <PanelBottom className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
        <p className="text-xs text-zinc-900 dark:text-zinc-100 font-medium leading-snug line-clamp-2 max-lg:landscape:hidden" title={current.topic}>
          {current.topic}
        </p>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-[#13151a] border-t border-zinc-200 dark:border-zinc-800/90 px-2.5 sm:px-3 py-2 text-xs shrink-0">
      <div className="flex items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          <span className="font-mono text-[11px] sm:text-xs text-zinc-500 dark:text-zinc-400 shrink-0">
            {formatHMS(current.startSec)}
          </span>
          {current.subject && (
            <span
              className={`px-1.5 py-0 sm:py-0.5 rounded border text-[10px] sm:text-[11px] font-medium shrink-0 ${subjectColor(
                current.subject
              )}`}
            >
              {current.subject}
            </span>
          )}
          <span className="hidden sm:inline text-zinc-900 dark:text-zinc-100 truncate font-medium" title={current.topic}>
            {current.topic}
          </span>
          {current.lengthLabel && (
            <span className="text-zinc-500 shrink-0 hidden sm:inline">({current.lengthLabel})</span>
          )}
          {remainingSec !== null && (
            <span
              className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums shrink-0"
              title="Time remaining in current chapter"
            >
              · {formatHMS(remainingSec)} left
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={!prev}
            onClick={() => prev && onSeek(prev.startSec)}
            className="inline-flex items-center justify-center gap-1 px-2.5 py-2 sm:px-2.5 sm:py-1.5 rounded-md bg-zinc-100 hover:bg-zinc-200 active:bg-zinc-300 dark:bg-zinc-800/80 dark:hover:bg-zinc-700 dark:active:bg-zinc-600 disabled:opacity-35 disabled:cursor-not-allowed text-zinc-700 dark:text-zinc-200 cursor-pointer transition-colors"
            title={prev ? `Previous: ${prev.topic}` : 'No previous chapter'}
            aria-label="Previous chapter"
          >
            <ChevronLeft className="w-5 h-5 sm:w-4 sm:h-4" />
            <span className="hidden md:inline">Prev</span>
          </button>
          <button
            type="button"
            disabled={!next}
            onClick={() => next && onSeek(next.startSec)}
            className="inline-flex items-center justify-center gap-1 px-2.5 py-2 sm:px-2.5 sm:py-1.5 rounded-md bg-zinc-100 hover:bg-zinc-200 active:bg-zinc-300 dark:bg-zinc-800/80 dark:hover:bg-zinc-700 dark:active:bg-zinc-600 disabled:opacity-35 disabled:cursor-not-allowed text-zinc-700 dark:text-zinc-200 cursor-pointer transition-colors"
            title={next ? `Next: ${next.topic}` : 'No next chapter'}
            aria-label="Next chapter"
          >
            <span className="hidden md:inline">Next</span>
            <ChevronRight className="w-5 h-5 sm:w-4 sm:h-4" />
          </button>
          {onTogglePosition && (
            <button
              type="button"
              onClick={onTogglePosition}
              className="hidden lg:inline-flex items-center justify-center p-1.5 rounded-md bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800/60 dark:hover:bg-zinc-700 text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 cursor-pointer ml-0.5 transition-colors"
              title="Move chapter bar above chat (more video space)"
            >
              <PanelRight className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>
      <p
        className="sm:hidden mt-1 text-xs text-zinc-900 dark:text-zinc-100 font-medium leading-snug line-clamp-2"
        title={current.topic}
      >
        {current.topic}
      </p>
    </div>
  );
}

interface ChapterListProps {
  chapters: Chapter[];
  currentTimeSec: number;
  isOpen?: boolean;
  onSeek: (sec: number) => void;
}

export function ChapterList({ chapters, currentTimeSec, isOpen = true, onSeek }: ChapterListProps) {
  const [filter, setFilter] = useState('');
  const [selectedSubject, setSelectedSubject] = useState<string>('ALL');
  const activeItemRef = useRef<HTMLButtonElement | null>(null);
  const pendingScrollRef = useRef(false);

  const activeIdx = useMemo(
    () => findActiveChapterIndex(chapters, currentTimeSec),
    [chapters, currentTimeSec]
  );

  // Auto-scroll to the currently playing chapter whenever the Chapters tab becomes visible
  useEffect(() => {
    if (!isOpen || activeIdx < 0) return;
    const raf = window.requestAnimationFrame(() => {
      activeItemRef.current?.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isOpen]);

  // Complete a deferred jump-to-current scroll after clearing filters
  useEffect(() => {
    if (!pendingScrollRef.current) return;
    if (activeItemRef.current) {
      activeItemRef.current.scrollIntoView({ block: 'center', behavior: 'smooth' });
      pendingScrollRef.current = false;
    }
  }, [filter, selectedSubject, activeIdx]);

  const jumpToCurrent = useCallback(() => {
    if (activeIdx < 0) return;
    if (activeItemRef.current) {
      activeItemRef.current.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } else {
      pendingScrollRef.current = true;
      setFilter('');
      setSelectedSubject('ALL');
    }
  }, [activeIdx]);

  const subjects = useMemo(() => {
    const set = new Set<string>();
    for (const c of chapters) {
      if (c.subject) set.add(c.subject);
    }
    return Array.from(set);
  }, [chapters]);

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return chapters
      .map((c, idx) => ({ c, idx }))
      .filter(({ c }) => {
        if (selectedSubject !== 'ALL' && c.subject !== selectedSubject) return false;
        if (!q) return true;
        return c.topic.toLowerCase().includes(q) || c.subject.toLowerCase().includes(q);
      });
  }, [chapters, filter, selectedSubject]);

  if (chapters.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-zinc-500 p-6 text-center text-sm">
        <ListVideo className="w-8 h-8 mb-2 opacity-50" />
        <p>No chapters indexed for this VOD yet.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full bg-zinc-50 dark:bg-[#111214] max-lg:landscape:overflow-y-auto dgg-scroll">
      <div className="p-2.5 max-lg:landscape:p-1.5 border-b border-zinc-200 dark:border-zinc-800/90 space-y-2 max-lg:landscape:space-y-1 shrink-0">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter chapters..."
              className="w-full bg-white dark:bg-[#1a1c22] border border-zinc-300 dark:border-zinc-800 rounded px-2.5 pl-8 py-1.5 max-lg:landscape:py-1 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-sky-500"
            />
          </div>
          {activeIdx >= 0 && (
            <button
              type="button"
              onClick={jumpToCurrent}
              className="inline-flex items-center gap-1 px-2 py-1.5 max-lg:landscape:py-1 rounded bg-white hover:bg-zinc-100 border border-zinc-300 text-zinc-700 dark:bg-zinc-800/90 dark:hover:bg-zinc-700 dark:border-zinc-700/80 dark:text-zinc-200 dark:hover:text-white text-[11px] font-medium shrink-0 cursor-pointer"
              title="Scroll to currently playing chapter"
            >
              <Crosshair className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              <span>Now</span>
            </button>
          )}
        </div>

        {subjects.length > 1 && (
          <div className="flex flex-wrap max-lg:landscape:flex-nowrap max-lg:landscape:overflow-x-auto gap-1">
            <button
              onClick={() => setSelectedSubject('ALL')}
              className={`px-2 py-0.5 rounded text-[11px] border cursor-pointer shrink-0 ${
                selectedSubject === 'ALL'
                  ? 'bg-sky-500/15 dark:bg-sky-500/20 text-sky-700 dark:text-sky-300 border-sky-500/40'
                  : 'bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 border-zinc-300 dark:border-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              All ({chapters.length})
            </button>
            {subjects.map((sub) => (
              <button
                key={sub}
                onClick={() => setSelectedSubject(sub)}
                className={`px-2 py-0.5 rounded text-[11px] border cursor-pointer shrink-0 ${
                  selectedSubject === sub
                    ? subjectColor(sub)
                    : 'bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 border-zinc-300 dark:border-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                {sub}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto max-lg:landscape:overflow-visible max-lg:landscape:flex-none dgg-scroll divide-y divide-zinc-200 dark:divide-zinc-800/50">
        {filtered.map(({ c, idx }) => {
          const isActive = idx === activeIdx;
          return (
            <button
              key={c.id || `${c.startSec}-${idx}`}
              ref={isActive ? activeItemRef : undefined}
              onClick={() => onSeek(c.startSec)}
              className={`w-full text-left px-3 py-2.5 max-lg:landscape:px-2 max-lg:landscape:py-1.5 transition-colors flex items-start gap-2.5 max-lg:landscape:gap-2 cursor-pointer ${
                isActive ? 'bg-sky-500/15 border-l-2 border-l-sky-500 dark:border-l-sky-400' : 'hover:bg-zinc-100 dark:hover:bg-zinc-800/50'
              }`}
            >
              <span className="font-mono text-[11px] text-sky-600 dark:text-sky-400 shrink-0 mt-0.5">
                {formatHMS(c.startSec)}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
                  {c.subject && (
                    <span
                      className={`px-1.5 py-0 rounded border text-[10px] font-medium ${subjectColor(
                        c.subject
                      )}`}
                    >
                      {c.subject}
                    </span>
                  )}
                  {c.lengthLabel && (
                    <span className="text-[10px] text-zinc-500">{c.lengthLabel}</span>
                  )}
                </div>
                <p className={`text-xs leading-snug ${isActive ? 'text-zinc-950 dark:text-white font-medium' : 'text-zinc-700 dark:text-zinc-300'}`}>
                  {c.topic}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
