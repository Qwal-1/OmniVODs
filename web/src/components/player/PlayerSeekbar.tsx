import { useCallback, useEffect, useMemo, useRef, type RefObject } from 'react';
import type { Chapter, KickStoryboardSpec, StoryboardSpec } from '../../api/client';
import { findActiveChapterIndex } from '../chapters/ChapterPanel';
import { ActivityControl, ActivityPreview, type useTimelineHover } from './ChatActivity';
import { ACCENT, type PlayerAccent } from './playerAccent';
import { SeekbarTooltip } from './SeekbarTooltip';
import type { StoryboardSegment } from './thumbnailSprites';

interface PlayerSeekbarProps {
  accent: PlayerAccent;
  hover: ReturnType<typeof useTimelineHover>;
  duration: number;
  playedPct: number;
  bufferedPct: number;
  chapters: Chapter[];
  storyboard?: StoryboardSpec | KickStoryboardSpec;
  storyboardSegments?: StoryboardSegment[];
  thumbnailTemplate?: string;
  thumbnailDurationSec?: number;
  activityVisible: boolean;
  /** True while the viewer drags, so the player can ignore its own time updates. */
  draggingRef: RefObject<boolean>;
  /** Called on press and on every move while dragging. */
  onScrub: (sec: number) => void;
  /** Called when a drag ends. The position is null if the video's length is unknown. */
  onScrubEnd?: (sec: number | null) => void;
}

/** The timeline with chapters, chat activity and the hover preview. */
export function PlayerSeekbar({
  accent,
  hover,
  duration,
  playedPct,
  bufferedPct,
  chapters,
  storyboard,
  storyboardSegments,
  thumbnailTemplate,
  thumbnailDurationSec,
  activityVisible,
  draggingRef,
  onScrub,
  onScrubEnd,
}: PlayerSeekbarProps) {
  const seekbarRef = useRef<HTMLDivElement | null>(null);
  const { hoverPct } = hover;

  const secFromClientX = useCallback(
    (clientX: number): number | null => {
      const bar = seekbarRef.current;
      if (!bar || duration <= 0) return null;
      const rect = bar.getBoundingClientRect();
      const pct = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      return pct * duration;
    },
    [duration]
  );

  const scrubTo = useCallback(
    (clientX: number) => {
      const sec = secFromClientX(clientX);
      if (sec !== null) onScrub(sec);
    },
    [secFromClientX, onScrub]
  );

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (draggingRef.current) scrubTo(e.clientX);
    };
    const onUp = (e: PointerEvent) => {
      if (draggingRef.current) {
        draggingRef.current = false;
        onScrubEnd?.(secFromClientX(e.clientX));
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [draggingRef, scrubTo, secFromClientX, onScrubEnd]);

  const hoverTimeSec = hoverPct !== null && duration > 0 ? hoverPct * duration : null;
  const hoverChapter = useMemo(() => {
    if (hoverTimeSec === null || chapters.length === 0) return null;
    const idx = findActiveChapterIndex(chapters, hoverTimeSec);
    if (idx < 0) return null;
    return { chapter: chapters[idx], endSec: chapters[idx + 1]?.startSec ?? duration };
  }, [hoverTimeSec, chapters, duration]);

  return (
    <div className="relative player-timeline" onPointerLeave={hover.clear}>
      {/* Floating Thumbnail + Chapter + Timestamp Tooltip */}
      {hoverPct !== null && hoverTimeSec !== null && (
        <SeekbarTooltip
          hoverPct={hoverPct}
          hoverTimeSec={hoverTimeSec}
          duration={duration}
          hoverChapter={hoverChapter?.chapter ?? null}
          storyboard={storyboard}
          storyboardSegments={storyboardSegments}
          thumbnailTemplate={thumbnailTemplate}
          thumbnailDurationSec={thumbnailDurationSec}
        >
          <ActivityPreview hover={hover} />
        </SeekbarTooltip>
      )}

      {hoverChapter && (
        <div
          className="timeline-chapter"
          style={{
            left: `${(hoverChapter.chapter.startSec / duration) * 100}%`,
            right: `${Math.max(0, 1 - hoverChapter.endSec / duration) * 100}%`,
          }}
        />
      )}
      <ActivityControl hover={hover} visible={activityVisible} />
      {/* Interactive Chapter-Segmented Seekbar */}
      <div
        ref={seekbarRef}
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          if (rect.width > 0) {
            hover.show((e.clientX - rect.left) / rect.width);
          }
        }}
        onPointerDown={(e) => {
          if (e.pointerType === 'touch') {
            const rect = e.currentTarget.getBoundingClientRect();
            if (rect.width > 0) hover.show((e.clientX - rect.left) / rect.width);
          }
          draggingRef.current = true;
          scrubTo(e.clientX);
        }}
        className="relative py-2.5 mb-1 max-lg:portrait:py-1.5 max-lg:portrait:mb-0.5 cursor-pointer touch-none group/bar"
      >
        {/* Track Background */}
        <div className="relative h-1 group-hover/bar:h-1.5 bg-white/25 rounded-full transition-all overflow-hidden">
          {/* Buffered fill */}
          <div
            className="absolute inset-y-0 left-0 bg-white/35"
            style={{ width: `${bufferedPct}%` }}
          />
          {/* Hover preview fill */}
          {hoverPct !== null && (
            <div
              className="absolute inset-y-0 left-0 bg-white/30"
              style={{ width: `${hoverPct * 100}%` }}
            />
          )}
          {/* Played fill */}
          <div
            className={`absolute inset-y-0 left-0 ${ACCENT[accent].fill}`}
            style={{ width: `${playedPct}%` }}
          />
          {/* Chapter divider gaps */}
          {duration > 0 &&
            chapters.map((ch) => {
              if (ch.startSec <= 0) return null;
              const pct = Math.min(100, (ch.startSec / duration) * 100);
              return (
                <span
                  key={ch.id}
                  style={{ left: `${pct}%` }}
                  className="pointer-events-none absolute inset-y-0 w-[2px] -translate-x-1/2 bg-[#061829]"
                />
              );
            })}
        </div>

        {/* Scrubber thumb */}
        <div
          style={{ left: `${playedPct}%` }}
          className={`pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 rounded-full ${ACCENT[accent].thumb} scale-0 max-lg:portrait:scale-100 group-hover/bar:scale-100 transition-transform`}
        />
      </div>
    </div>
  );
}
