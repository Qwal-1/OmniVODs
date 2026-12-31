import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import type { Chapter, KickStoryboardSpec, StoryboardSpec } from '../../api/client';
import { formatHMS, subjectDot } from '../../lib/format';
import { useThumbnailSprite, type StoryboardSegment, type ThumbnailSprite } from './thumbnailSprites';
import './seek-tooltip.css';

interface SeekbarTooltipProps {
  /** One quiet line at the bottom. */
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

/** The space between the card and the top of the player. */
const TOP_GAP = 6;
/** A lower picture shows nothing useful. */
const MIN_PICTURE = 36;

/** The picture in any width, which the style sheet sets as --w. */
function pictureStyle({ url, col, row, tileW, tileH, sheetW, status }: ThumbnailSprite): CSSProperties {
  return {
    backgroundImage: status === 'loaded' ? `url("${url}")` : undefined,
    backgroundSize: `calc(var(--w) * ${sheetW / tileW}) auto`,
    backgroundPosition: `calc(var(--w) * ${-col}) calc(var(--w) * ${(-row * tileH) / tileW})`,
  };
}

/** The card over the seek bar: picture, chapter, category and time. */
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
  const cardRef = useRef<HTMLDivElement | null>(null);
  const textRef = useRef<HTMLDivElement | null>(null);
  const sprite = useThumbnailSprite(hoverTimeSec, duration, {
    storyboard, storyboardSegments, thumbnailTemplate, thumbnailDurationSec,
  });

  // The card grows upwards. In a low player the picture gives way, so the text stays inside.
  useLayoutEffect(() => {
    const card = cardRef.current;
    const text = textRef.current;
    const player = card?.closest('.player-panel')?.parentElement;
    if (!card || !text || !player) return;
    const room = card.getBoundingClientRect().bottom - player.getBoundingClientRect().top - TOP_GAP - 10;
    const inRow = getComputedStyle(card).flexDirection === 'row';
    const height = inRow ? room : room - text.offsetHeight;
    card.style.setProperty('--room', `${Math.max(0, Math.floor(height))}px`);
    card.toggleAttribute('data-low', height < MIN_PICTURE);
    card.style.setProperty('--half', `${card.offsetWidth / 2}px`);
  });

  const at = `${(hoverPct * 100).toFixed(3)}%`;
  return (
    <div className="seek-preview" style={{ '--at': at } as CSSProperties}>
      <div
        ref={cardRef}
        className="seek-card"
        data-picture={sprite ? '' : undefined}
        style={sprite ? ({ '--ratio': sprite.tileH / sprite.tileW } as CSSProperties) : undefined}
      >
        {sprite && <div style={pictureStyle(sprite)} className="seek-thumbnail" />}
        <div ref={textRef} className="seek-details">
          {hoverChapter && <p className="seek-title">{hoverChapter.topic}</p>}
          <div className="seek-meta">
            {hoverChapter?.subject && (
              <span className="seek-subject">
                <i style={{ background: subjectDot(hoverChapter.subject) }} />
                <span>{hoverChapter.subject}</span>
              </span>
            )}
            <b data-alone={hoverChapter ? undefined : ''}>{formatHMS(hoverTimeSec)}</b>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}
