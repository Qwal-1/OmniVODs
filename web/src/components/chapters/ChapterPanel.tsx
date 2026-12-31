import { memo } from 'react';
import type { Chapter } from '../../api/client';
import { formatHMS, subjectColor } from '../../lib/format';

export interface IncompleteLwodInfo {
  coveredUntilSec: number;
  missingSec: number;
}

function parseLengthLabelSec(label?: string): number | null {
  if (!label) return null;
  const s = label.trim().toLowerCase();
  if (!s || s === 'n/a' || s.startsWith('-')) return null;
  const hms = s.match(/^(\d+):(\d{2})(?::(\d{2}))?$/);
  if (hms) {
    if (hms[3] !== undefined) {
      return Number(hms[1]) * 3600 + Number(hms[2]) * 60 + Number(hms[3]);
    }
    return Number(hms[1]) * 60 + Number(hms[2]);
  }
  const hrMin = s.match(/(?:(\d+)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:s|utes?)?)?)?/);
  if (hrMin && (hrMin[1] || hrMin[2])) {
    return Number(hrMin[1] || 0) * 3600 + Number(hrMin[2] || 0) * 60;
  }
  return null;
}

export function formatApproxDuration(sec: number): string {
  const totalMin = Math.max(1, Math.round(sec / 60));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

export function detectIncompleteLwod(
  chapters: Chapter[],
  durationSec: number,
  isLive = false
): IncompleteLwodInfo | null {
  if (chapters.length === 0 || (durationSec <= 0 && !isLive)) return null;
  const last = chapters[chapters.length - 1];
  const parsedLen = parseLengthLabelSec(last.lengthLabel);
  const coveredUntilSec = last.startSec + (parsedLen ?? 0);
  const missingSec = durationSec > 0 ? Math.max(0, Math.round(durationSec - coveredUntilSec)) : 0;

  const upperTopic = (last.topic || '').trim().toUpperCase();
  if (upperTopic.startsWith('END') || upperTopic.includes('SWITCH TO PART')) {
    return null;
  }

  // Allow up to 10 minutes of rounding / outro buffer before flagging as incomplete
  if (missingSec >= 600) {
    return { coveredUntilSec, missingSec };
  }

  if (isLive) {
    return { coveredUntilSec, missingSec };
  }

  return null;
}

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

/** The chapter that plays now, its neighbours and how long it still runs. */
export function chapterStatus(
  chapters: Chapter[],
  activeIdx: number,
  currentTimeSec: number,
  durationSec: number,
  incompleteLwod: IncompleteLwodInfo | null
) {
  const current = chapters[Math.max(0, activeIdx)];
  const prev = activeIdx > 0 ? chapters[activeIdx - 1] : null;
  const next = chapters[activeIdx + 1] ?? null;
  const unlogged = Boolean(incompleteLwod && !next && currentTimeSec > incompleteLwod.coveredUntilSec + 60);
  const endSec = next?.startSec ?? (!unlogged && current && durationSec > current.startSec ? durationSec : null);
  return {
    current,
    prev,
    next,
    unlogged,
    endSec,
    remainingSec: endSec === null ? null : Math.max(0, Math.ceil(endSec - currentTimeSec)),
  };
}

/** The current chapter above the chat on Android TV. */
export const ActiveChapterBar = memo(function ActiveChapterBar({
  chapters, currentTimeSec, activeIdx, durationSec, incompleteLwod,
}: {
  chapters: Chapter[];
  currentTimeSec: number;
  activeIdx: number;
  durationSec: number;
  incompleteLwod: IncompleteLwodInfo | null;
}) {
  if (chapters.length === 0) return null;
  const { current, next, remainingSec } = chapterStatus(chapters, activeIdx, currentTimeSec, durationSec, incompleteLwod);
  const displayIdx = activeIdx >= 0 ? activeIdx + 1 : 1;
  return (
    <div className="bg-bar border-b border-zinc-800/90 px-3.5 py-2.5 text-xs space-y-1.5 shrink-0">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="tabular-nums text-xs text-sky-400 font-semibold shrink-0">
            {displayIdx}/{chapters.length}
          </span>
          {current.subject && (
            <span
              className={`px-1.5 py-0.5 rounded border text-[10px] font-medium shrink-0 ${subjectColor(
                current.subject
              )}`}
            >
              {current.subject}
            </span>
          )}
          <span className="tabular-nums text-xs text-zinc-400 shrink-0">
            {formatHMS(current.startSec)}
          </span>
        </div>
        {remainingSec !== null && (
          <span className="tabular-nums text-xs text-zinc-400 tabular-nums shrink-0">
            {formatHMS(remainingSec)} left
          </span>
        )}
      </div>
      <div className="text-[13px] font-semibold text-zinc-100 leading-snug line-clamp-2">
        {current.topic || current.subject}
      </div>
      {next && (
        <div className="text-[11px] text-zinc-400 truncate">
          Next: <span className="text-zinc-300">{next.topic || next.subject}</span>
        </div>
      )}
    </div>
  );
});
