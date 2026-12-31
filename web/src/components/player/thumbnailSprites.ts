import { useEffect, useState } from 'react';
import type { KickStoryboardSpec, StoryboardSpec } from '../../api/client';

// Kick VOD sprite sheets are 5 columns x up to 50 rows of 180x101 WebP tiles (1 frame per 60s).
const DISPLAY_W = 180;
const KICK_TILE_H = 101;
const KICK_COLS = 5;
const KICK_ROWS_PER_SHEET = 50;
const KICK_TILES_PER_SHEET = KICK_COLS * KICK_ROWS_PER_SHEET; // 250
const KICK_INTERVAL_SEC = 60;

/** 'retrying' is a sheet that failed before. It stays out of sight until it has loaded, so the card doesn't jump. */
type SheetStatus = 'loading' | 'loaded' | 'error' | 'retrying';

const ERROR_RETRY_TTL_MS = 30_000;
const sheetStatusCache = new Map<string, { status: SheetStatus; ts: number }>();
const sheetListeners = new Map<string, Set<() => void>>();

function notifySheet(url: string) {
  sheetListeners.get(url)?.forEach((fn) => fn());
}

function getSheetStatus(url: string): SheetStatus | undefined {
  const ent = sheetStatusCache.get(url);
  if (!ent) return undefined;
  return ent.status === 'error' && Date.now() - ent.ts > ERROR_RETRY_TTL_MS ? 'retrying' : ent.status;
}

export function preloadThumbnailSheet(url: string): SheetStatus {
  const status = getSheetStatus(url) ?? 'loading';
  // The cache still says 'error' for a sheet that is due for another try.
  const cached = sheetStatusCache.get(url)?.status;
  if (cached && !(cached === 'error' && status === 'retrying')) return cached;

  sheetStatusCache.set(url, { status, ts: Date.now() });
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
  return status;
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

/** Everything a thumbnail can come from, in order of preference. */
export interface ThumbnailSources {
  storyboard?: StoryboardSpec | KickStoryboardSpec;
  storyboardSegments?: StoryboardSegment[];
  thumbnailTemplate?: string;
  thumbnailDurationSec?: number;
}

/** The thumbnail for a moment in the video. Loads its sheet and rerenders once that is ready. */
export function useThumbnailSprite(
  timeSec: number,
  duration: number,
  { storyboard, storyboardSegments, thumbnailTemplate, thumbnailDurationSec }: ThumbnailSources
) {
  const [, setTick] = useState(0);

  let activeStoryboard = storyboard;
  let activeTemplate = thumbnailTemplate;
  let activeTimeSec = timeSec;
  let effectiveDuration =
    thumbnailDurationSec && thumbnailDurationSec > 0 ? thumbnailDurationSec : duration;

  if (!activeStoryboard && storyboardSegments && storyboardSegments.length > 0) {
    let seg = storyboardSegments[0];
    for (let i = 1; i < storyboardSegments.length; i++) {
      if (timeSec >= storyboardSegments[i].startSec) {
        seg = storyboardSegments[i];
      } else {
        break;
      }
    }
    activeStoryboard = seg.storyboard;
    activeTemplate = seg.thumbnailTemplate;
    activeTimeSec = Math.max(0, timeSec - seg.startSec);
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

  return sprite && sprite.status !== 'error' && sprite.status !== 'retrying' ? sprite : null;
}

export type ThumbnailSprite = NonNullable<ReturnType<typeof useThumbnailSprite>>;

export function spriteStyle(sprite: ThumbnailSprite) {
  return {
    width: `${sprite.tileW}px`,
    height: `${sprite.tileH}px`,
    backgroundImage: sprite.status === 'loaded' ? `url("${sprite.url}")` : undefined,
    backgroundPosition: `-${sprite.col * sprite.tileW}px -${sprite.row * sprite.tileH}px`,
    backgroundSize: `${sprite.sheetW}px auto`,
    backgroundRepeat: 'no-repeat',
  };
}
