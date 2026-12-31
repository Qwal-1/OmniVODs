import type { Chapter } from '../../api/client';
import { formatHMS } from '../../lib/format';
import { LIVE_TOLERANCE_SEC } from '../../lib/livePlayback';

/** The title, the time and the line of the video. Also shown alone while the arrow keys skip. */
export function TvTimeline({ title, chapter, chapters, timeSec, durationSec, isLive, skippedSec, playbackRate, focused }: {
  title: string;
  /** The chapter at `timeSec`. */
  chapter: Chapter | null;
  chapters: Chapter[];
  timeSec: number;
  durationSec: number;
  isLive: boolean;
  /** What the presses so far add up to, while the viewer skips. */
  skippedSec: number | null;
  playbackRate: number;
  focused: boolean;
}) {
  const atLive = isLive && durationSec > 0 && durationSec - timeSec <= LIVE_TOLERANCE_SEC;
  const pct = atLive ? 100 : durationSec > 0 ? Math.min(100, Math.max(0, (timeSec / durationSec) * 100)) : 0;
  return (
    <>
      <div className="flex items-end justify-between gap-6 mb-2">
        <div className="min-w-0">
          <div className="text-xl font-bold truncate">{title}</div>
          {chapter && <div className="text-base text-sky-200 truncate">{chapter.topic || chapter.subject}</div>}
        </div>
        <div className="flex items-center gap-3 shrink-0 text-lg font-semibold tabular-nums">
          {skippedSec !== null && (
            <span className="px-3 py-0.5 rounded-full bg-go text-on-go">{`${skippedSec > 0 ? '+' : ''}${skippedSec}s`}</span>
          )}
          {playbackRate !== 1 && <span className="text-go">{playbackRate}x</span>}
          <span>
            {!isLive
              ? `${formatHMS(timeSec)} / ${formatHMS(durationSec)}`
              : atLive ? 'LIVE' : `LIVE -${formatHMS(durationSec - timeSec)}`}
          </span>
        </div>
      </div>
      <div className="tv-line" data-focused={focused || undefined}>
        <div className="tv-line-track">
          <div className="h-full bg-progress" style={{ width: `${pct}%` }} />
          {durationSec > 0 && chapters.map((ch) => {
            const left = (ch.startSec / durationSec) * 100;
            if (left <= 0 || left >= 100) return null;
            return <span key={`${ch.id}-${ch.startSec}`} className="tv-line-gap" style={{ left: `${left}%` }} />;
          })}
        </div>
        <span className="tv-line-knob" style={{ left: `${pct}%` }} />
      </div>
    </>
  );
}
