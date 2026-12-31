import { useCallback, useEffect, useMemo, useRef, type CSSProperties, type RefObject } from 'react';
import type { Chapter, KickStoryboardSpec, StoryboardSpec } from '../../api/client';
import { findActiveChapterIndex } from '../chapters/ChapterPanel';
import { ActivityControl, ActivityNote, ActivityStatus, type useTimelineHover } from './ChatActivity';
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
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const seekbarRef = useRef<HTMLDivElement | null>(null);
  const { hoverPct, show, clear } = hover;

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
      if (sec === null) return;
      // The pointer may be anywhere on the page during a drag.
      show(sec / duration);
      onScrub(sec);
    },
    [secFromClientX, onScrub, show, duration]
  );

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (draggingRef.current) scrubTo(e.clientX);
    };
    const onUp = (e: PointerEvent) => {
      if (draggingRef.current) {
        draggingRef.current = false;
        onScrubEnd?.(secFromClientX(e.clientX));
        if (!timelineRef.current?.contains(e.target as Node)) clear();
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
  }, [draggingRef, scrubTo, secFromClientX, onScrubEnd, clear]);

  const hoverTimeSec = hoverPct !== null && duration > 0 ? hoverPct * duration : null;
  const hoverChapter = useMemo(() => {
    if (hoverTimeSec === null || chapters.length === 0) return null;
    const idx = findActiveChapterIndex(chapters, hoverTimeSec);
    if (idx < 0) return null;
    return { chapter: chapters[idx], endSec: chapters[idx + 1]?.startSec ?? duration };
  }, [hoverTimeSec, chapters, duration]);
  const lit = hoverChapter && {
    start: (hoverChapter.chapter.startSec / duration) * 100,
    width: Math.max(0, (Math.min(hoverChapter.endSec, duration) - hoverChapter.chapter.startSec) / duration) * 100,
  };

  // Cut out of the line instead of drawn on it, so the video shows through the gaps.
  const chapterGaps = useMemo(() => {
    const stops = chapters
      .filter((chapter) => chapter.startSec > 0 && chapter.startSec < duration)
      .map((chapter) => {
        const at = `${((chapter.startSec / duration) * 100).toFixed(3)}%`;
        return `#000 calc(${at} - 1px), transparent calc(${at} - 1px) calc(${at} + 1px), #000 calc(${at} + 1px)`;
      });
    return stops.length > 0 ? `linear-gradient(to right, ${stops.join(', ')})` : 'none';
  }, [chapters, duration]);

  return (
    <div
      ref={timelineRef}
      className="relative player-timeline"
      onPointerLeave={() => {
        if (!draggingRef.current) clear();
      }}
    >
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
          <ActivityNote hover={hover} />
        </SeekbarTooltip>
      )}
      <ActivityStatus hover={hover} />

      <ActivityControl hover={hover} visible={activityVisible} />
      {/* Interactive Chapter-Segmented Seekbar */}
      <div
        ref={seekbarRef}
        style={{ '--chapter-gaps': chapterGaps } as CSSProperties}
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
        className="player-track group/bar"
      >
        <div className="player-line">
          <div style={{ width: `${bufferedPct}%` }} className="player-buffered" />
          {hoverPct !== null && !lit && <div style={{ width: `${hoverPct * 100}%` }} className="player-buffered" />}
          <div className={ACCENT[accent].fill} style={{ width: `${playedPct}%` }} />
        </div>
        {/* The chapter under the pointer. A new one grows out of the line again. The key is its start in seconds,
            because the share of the line changes all the time while a stream is live. */}
        {lit && (
          <div
            key={hoverChapter.chapter.startSec}
            className="player-chapter"
            style={{ left: `${lit.start + lit.width / 2}%`, width: `calc(${lit.width}% - 2px)` }}
          >
            <div
              className={ACCENT[accent].fill}
              style={{ width: `${lit.width > 0 ? Math.min(100, Math.max(0, ((playedPct - lit.start) / lit.width) * 100)) : 0}%` }}
            />
          </div>
        )}
        <div style={{ left: `${playedPct}%` }} className="player-knob" />
      </div>
    </div>
  );
}
