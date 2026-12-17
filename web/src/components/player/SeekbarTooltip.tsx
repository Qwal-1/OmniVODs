import { type ReactNode, useEffect, useState } from 'react';
import type { Chapter, KickStoryboardSpec, StoryboardSpec } from '../../api/client';
import { formatHMS, subjectColor } from '../../lib/format';

// Kick VOD sprite sheets are 5 columns x up to 50 rows of 180x101 WebP tiles (1 frame per 60s).
const DISPLAY_W = 180;
const KICK_TILE_H = 101;
const KICK_COLS = 5;
const KICK_ROWS_PER_SHEET = 50;
const KICK_TILES_PER_SHEET = KICK_COLS * KICK_ROWS_PER_SHEET; // 250
const KICK_INTERVAL_SEC = 60;

type SheetStatus = 'loading' | 'loaded' | 'error';

const ERROR_RETRY_TTL_MS = 30_000;
const sheetStatusCache = new Map<string, { status: SheetStatus; ts: number }>();
const sheetListeners = new Map<string, Set<() => void>>();

function notifySheet(url: string) {
  sheetListeners.get(url)?.forEach((fn) => fn());
}

function getSheetStatus(url: string): SheetStatus | undefined {
  const ent = sheetStatusCache.get(url);
  if (!ent) return undefined;
  if (ent.status === 'error' && Date.now() - ent.ts > ERROR_RETRY_TTL_MS) {
    sheetStatusCache.delete(url);
    return undefined;
  }
  return ent.status;
}

export function preloadThumbnailSheet(url: string): SheetStatus {
  const existing = getSheetStatus(url);
  if (existing) return existing;

  sheetStatusCache.set(url, { status: 'loading', ts: Date.now() });
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    sheetStatusCache.set(url, { status: 'loaded', ts: Date.now() });
    notifySheet(url);
  };
  img.onerror = () => {
    sheetStatusCache.set(url, { status: 'error', ts: Date.now() });
    notifySheet(url);
  };
  img.src = url;
  return 'loading';
}

export function resolveKickSpriteUrl(template: string, sheetIndex: number): string {
  return template.replace('{index}', String(sheetIndex));
}

export interface StoryboardSegment {
  startSec: number;
  durationSec: number;
  storyboard?: KickStoryboardSpec;
  thumbnailTemplate?: string;
}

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
  const [, setTick] = useState(0);

  let activeStoryboard = storyboard;
  let activeTemplate = thumbnailTemplate;
  let activeTimeSec = hoverTimeSec;
  let effectiveDuration =
    thumbnailDurationSec && thumbnailDurationSec > 0 ? thumbnailDurationSec : duration;

  if (!activeStoryboard && storyboardSegments && storyboardSegments.length > 0) {
    let seg = storyboardSegments[0];
    for (let i = 1; i < storyboardSegments.length; i++) {
      if (hoverTimeSec >= storyboardSegments[i].startSec) {
        seg = storyboardSegments[i];
      } else {
        break;
      }
    }
    activeStoryboard = seg.storyboard;
    activeTemplate = seg.thumbnailTemplate;
    activeTimeSec = Math.max(0, hoverTimeSec - seg.startSec);
    if (seg.durationSec > 0) {
      effectiveDuration = seg.durationSec;
    }
  }

  let sprite: {
    url: string;
    col: number;
    row: number;
    tileW: number;
    tileH: number;
    sheetW: number;
    status: SheetStatus;
  } | null = null;

  if (activeStoryboard && activeStoryboard.cols > 0 && activeStoryboard.rows > 0 && activeStoryboard.intervalSec > 0) {
    const sb = activeStoryboard;
    const tilesPerSheet = sb.cols * sb.rows;
    const frame = activeTimeSec / sb.intervalSec;
    const kick = 'sheets' in sb;
    const maxFrame = !kick && !sb.urlTemplate.includes('{index}')
      ? Math.min(sb.count || tilesPerSheet, tilesPerSheet) - 1
      : (sb.count > 0 ? sb.count - 1 : Number.POSITIVE_INFINITY);
    const frameIndex = Math.min(maxFrame, Math.max(0, kick ? Math.round(frame) : Math.floor(frame)));
    const sheetIndex = Math.floor(frameIndex / tilesPerSheet);
    const indexInSheet = frameIndex % tilesPerSheet;
    const col = indexInSheet % sb.cols;
    const row = Math.floor(indexInSheet / sb.cols);
    const url = kick ? sb.sheets[sheetIndex] : resolveKickSpriteUrl(sb.urlTemplate, sheetIndex);
    if (url) {
      const status = getSheetStatus(url) ?? 'loading';
      const tileW = DISPLAY_W;
      const tileH = sb.tileWidth > 0 ? Math.round((DISPLAY_W * sb.tileHeight) / sb.tileWidth) : KICK_TILE_H;
      sprite = { url, col, row, tileW, tileH, sheetW: sb.cols * tileW, status };
    }
  }
  if (!sprite && activeTemplate?.includes('{index}')) {
    const maxFrame =
      effectiveDuration > 0
        ? Math.max(0, Math.floor((effectiveDuration - 1) / KICK_INTERVAL_SEC))
        : Number.POSITIVE_INFINITY;
    const frameIndex = Math.min(maxFrame, Math.max(0, Math.floor(activeTimeSec / KICK_INTERVAL_SEC)));
    const sheetIndex = Math.floor(frameIndex / KICK_TILES_PER_SHEET);
    const indexInSheet = frameIndex % KICK_TILES_PER_SHEET;
    const col = indexInSheet % KICK_COLS;
    const row = Math.floor(indexInSheet / KICK_COLS);
    const url = resolveKickSpriteUrl(activeTemplate, sheetIndex);
    const status = getSheetStatus(url) ?? 'loading';
    sprite = { url, col, row, tileW: DISPLAY_W, tileH: KICK_TILE_H, sheetW: KICK_COLS * DISPLAY_W, status };
  }

  const spriteUrl = sprite?.url;
  const renderedStatus = sprite?.status;
  useEffect(() => {
    if (!spriteUrl) return;
    const status = preloadThumbnailSheet(spriteUrl);
    if (status === 'loaded' || status === 'error') {
      if (status !== renderedStatus) {
        setTick((t) => t + 1);
      }
      return;
    }

    let set = sheetListeners.get(spriteUrl);
    if (!set) {
      set = new Set();
      sheetListeners.set(spriteUrl, set);
    }
    const listener = () => setTick((t) => t + 1);
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) {
        sheetListeners.delete(spriteUrl);
      }
    };
  }, [spriteUrl, renderedStatus]);

  const showThumbnail = Boolean(sprite && sprite.status !== 'error');

  return (
    <div
      style={{
        left: `clamp(112px, ${(hoverPct * 100).toFixed(3)}%, calc(100% - 112px))`,
      }}
      className="seek-preview pointer-events-none absolute bottom-7 -translate-x-1/2 z-30 flex flex-col items-center"
    >
      <div className="seek-card w-[220px] rounded-lg bg-[#111318]/95 border border-zinc-700/90 p-1.5 shadow-2xl text-center backdrop-blur flex flex-col items-center">
        {showThumbnail && sprite && (
          <div
            style={{
              width: `${sprite.tileW}px`,
              height: `${sprite.tileH}px`,
              backgroundImage: sprite.status === 'loaded' ? `url("${sprite.url}")` : undefined,
              backgroundPosition: `-${sprite.col * sprite.tileW}px -${sprite.row * sprite.tileH}px`,
              backgroundSize: `${sprite.sheetW}px auto`,
              backgroundRepeat: 'no-repeat',
            }}
            className="seek-thumbnail rounded overflow-hidden bg-zinc-900 border border-zinc-800/80 mb-1.5 shrink-0"
          />
        )}
        <div className="seek-details px-1">
          {hoverChapter && (
            <div className="seek-chapter mb-0.5 space-y-0.5">
              {hoverChapter.subject && (
                <span
                  className={`inline-block px-1.5 py-0 rounded border text-[10px] font-medium ${subjectColor(
                    hoverChapter.subject
                  )}`}
                >
                  {hoverChapter.subject}
                </span>
              )}
              <p className="text-[11px] font-medium text-white leading-snug line-clamp-2">
                {hoverChapter.topic}
              </p>
            </div>
          )}
          <span className="font-mono text-[11px] text-zinc-200 font-semibold">
            {formatHMS(hoverTimeSec)}
          </span>
          {children}
        </div>
      </div>
    </div>
  );
}
