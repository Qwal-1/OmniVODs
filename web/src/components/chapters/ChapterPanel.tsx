import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, ListVideo, Search } from 'lucide-react';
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
  onSeek: (sec: number) => void;
}

export function ActiveChapterBar({ chapters, currentTimeSec, onSeek }: ActiveChapterBarProps) {
  const activeIdx = useMemo(
    () => findActiveChapterIndex(chapters, currentTimeSec),
    [chapters, currentTimeSec]
  );
  if (chapters.length === 0) return null;

  const current = activeIdx >= 0 ? chapters[activeIdx] : chapters[0];
  const prev = activeIdx > 0 ? chapters[activeIdx - 1] : null;
  const next = activeIdx + 1 < chapters.length ? chapters[activeIdx + 1] : null;

  return (
    <div className="flex items-center justify-between gap-3 bg-[#13151a] border-t border-zinc-800/90 px-3 py-2 text-xs">
      <div className="flex items-center gap-2 min-w-0">
        <span className="font-mono text-zinc-400 shrink-0">{formatHMS(current.startSec)}</span>
        {current.subject && (
          <span
            className={`px-1.5 py-0.5 rounded border text-[11px] font-medium shrink-0 ${subjectColor(
              current.subject
            )}`}
          >
            {current.subject}
          </span>
        )}
        <span className="text-zinc-100 truncate font-medium" title={current.topic}>
          {current.topic}
        </span>
        {current.lengthLabel && (
          <span className="text-zinc-500 shrink-0 hidden sm:inline">({current.lengthLabel})</span>
        )}
      </div>

      <div className="flex items-center gap-1 shrink-0">
        <button
          disabled={!prev}
          onClick={() => prev && onSeek(prev.startSec)}
          className="inline-flex items-center gap-0.5 px-2 py-1 rounded bg-zinc-800/80 hover:bg-zinc-700 disabled:opacity-35 disabled:cursor-not-allowed text-zinc-200 cursor-pointer"
          title={prev ? `Previous: ${prev.topic}` : 'No previous chapter'}
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Prev</span>
        </button>
        <button
          disabled={!next}
          onClick={() => next && onSeek(next.startSec)}
          className="inline-flex items-center gap-0.5 px-2 py-1 rounded bg-zinc-800/80 hover:bg-zinc-700 disabled:opacity-35 disabled:cursor-not-allowed text-zinc-200 cursor-pointer"
          title={next ? `Next: ${next.topic}` : 'No next chapter'}
        >
          <span className="hidden md:inline">Next</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

interface ChapterListProps {
  chapters: Chapter[];
  currentTimeSec: number;
  onSeek: (sec: number) => void;
}

export function ChapterList({ chapters, currentTimeSec, onSeek }: ChapterListProps) {
  const [filter, setFilter] = useState('');
  const [selectedSubject, setSelectedSubject] = useState<string>('ALL');

  const activeIdx = useMemo(
    () => findActiveChapterIndex(chapters, currentTimeSec),
    [chapters, currentTimeSec]
  );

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
    <div className="flex flex-col h-full bg-[#111214]">
      <div className="p-2.5 border-b border-zinc-800/90 space-y-2">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter chapters..."
            className="w-full bg-[#1a1c22] border border-zinc-800 rounded px-2.5 pl-8 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-sky-500"
          />
        </div>

        {subjects.length > 1 && (
          <div className="flex flex-wrap gap-1">
            <button
              onClick={() => setSelectedSubject('ALL')}
              className={`px-2 py-0.5 rounded text-[11px] border cursor-pointer ${
                selectedSubject === 'ALL'
                  ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                  : 'bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-200'
              }`}
            >
              All ({chapters.length})
            </button>
            {subjects.map((sub) => (
              <button
                key={sub}
                onClick={() => setSelectedSubject(sub)}
                className={`px-2 py-0.5 rounded text-[11px] border cursor-pointer ${
                  selectedSubject === sub
                    ? subjectColor(sub)
                    : 'bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-200'
                }`}
              >
                {sub}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto dgg-scroll divide-y divide-zinc-800/50">
        {filtered.map(({ c, idx }) => {
          const isActive = idx === activeIdx;
          return (
            <button
              key={c.id || `${c.startSec}-${idx}`}
              onClick={() => onSeek(c.startSec)}
              className={`w-full text-left px-3 py-2.5 transition-colors flex items-start gap-2.5 cursor-pointer ${
                isActive ? 'bg-sky-500/15 border-l-2 border-l-sky-400' : 'hover:bg-zinc-800/50'
              }`}
            >
              <span className="font-mono text-[11px] text-sky-400 shrink-0 mt-0.5">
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
                <p className={`text-xs leading-snug ${isActive ? 'text-white font-medium' : 'text-zinc-300'}`}>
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
