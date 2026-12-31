import type { ReactNode } from 'react';
import type { Chapter, KickStoryboardSpec, StoryboardSpec } from '../../api/client';
import { formatHMS, subjectColor } from '../../lib/format';
import { spriteStyle, useThumbnailSprite, type StoryboardSegment } from './thumbnailSprites';

interface SeekbarTooltipProps {
  children?: ReactNode;
  hoverPct: number;
  hoverTimeSec: number;
  duration: number;
  hoverChapter: Chapter | null;
  storyboard?: StoryboardSpec | KickStoryboardSpec;
  storyboardSegments?: StoryboardSegment[];
  thumbnailTemplate?: string;
  thumbnailDurationSec?: number;
}

export function SeekbarTooltip({
  children,
  hoverPct,
  hoverTimeSec,
  duration,
  hoverChapter,
  storyboard,
  storyboardSegments,
  thumbnailTemplate,
  thumbnailDurationSec,
}: SeekbarTooltipProps) {
  const sprite = useThumbnailSprite(hoverTimeSec, duration, {
    storyboard, storyboardSegments, thumbnailTemplate, thumbnailDurationSec,
  });

  return (
    <div
      style={{
        left: `clamp(112px, ${(hoverPct * 100).toFixed(3)}%, calc(100% - 112px))`,
      }}
      className="seek-preview pointer-events-none absolute bottom-7 -translate-x-1/2 z-30 flex flex-col items-center"
    >
      <div className="seek-card w-[224px] rounded-lg night bg-field/95 p-1.5 shadow-2xl text-center flex flex-col items-center">
        {sprite && (
          <div
            style={spriteStyle(sprite)}
            className="seek-thumbnail rounded overflow-hidden bg-zinc-900 mb-1.5 shrink-0"
          />
        )}
        <div className="seek-details px-1">
          {hoverChapter && (
            <div className="seek-chapter mb-0.5 space-y-0.5">
              {hoverChapter.subject && (
                <span
                  className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${subjectColor(
                    hoverChapter.subject
                  )}`}
                >
                  {hoverChapter.subject}
                </span>
              )}
              <p className="text-sm font-medium text-white leading-snug">
                {hoverChapter.topic}
              </p>
            </div>
          )}
          <span className="text-sm tabular-nums text-zinc-200 font-semibold">
            {formatHMS(hoverTimeSec)}
          </span>
          {children}
        </div>
      </div>
    </div>
  );
}
