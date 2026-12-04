import { useEffect, useState } from 'react';
import type { Chapter } from '../../api/client';
import { formatHMS, subjectColor } from '../../lib/format';

// Kick VOD sprite sheets are 5 columns x up to 50 rows of 180x101 WebP tiles (1 frame per 60s).
const TILE_W = 180;
const TILE_H = 101;
const COLS = 5;
const ROWS_PER_SHEET = 50;
const TILES_PER_SHEET = COLS * ROWS_PER_SHEET; // 250
const INTERVAL_SEC = 60;
const SHEET_W = COLS * TILE_W; // 900

type SheetStatus = 'loading' | 'loaded' | 'error';

const sheetStatusCache = new Map<string, SheetStatus>();
const sheetListeners = new Map<string, Set<() => void>>();

function notifySheet(url: string) {
  sheetListeners.get(url)?.forEach((fn) => fn());
}

export function preloadThumbnailSheet(url: string): SheetStatus {
  const existing = sheetStatusCache.get(url);
  if (existing) return existing;

  sheetStatusCache.set(url, 'loading');
  const img = new Image();
  img.decoding = 'async';
  img.onload = () => {
    sheetStatusCache.set(url, 'loaded');
    notifySheet(url);
  };
  img.onerror = () => {
    sheetStatusCache.set(url, 'error');
    notifySheet(url);
  };
  img.src = url;
  return 'loading';
}

export function resolveKickSpriteUrl(template: string, sheetIndex: number): string {
  return template.replace('{index}', String(sheetIndex));
}

interface SeekbarTooltipProps {
  hoverPct: number;
  hoverTimeSec: number;
  duration: number;
  hoverChapter: Chapter | null;
  thumbnailTemplate?: string;
  thumbnailDurationSec?: number;
}

export function SeekbarTooltip({
  hoverPct,
  hoverTimeSec,
  duration,
  hoverChapter,
  thumbnailTemplate,
  thumbnailDurationSec,
}: SeekbarTooltipProps) {
  const [, setTick] = useState(0);

  const effectiveDuration =
    thumbnailDurationSec && thumbnailDurationSec > 0 ? thumbnailDurationSec : duration;

  let sprite: {
    url: string;
    col: number;
    row: number;
    status: SheetStatus;
  } | null = null;

  if (thumbnailTemplate && thumbnailTemplate.includes('{index}')) {
    const maxFrame =
      effectiveDuration > 0
        ? Math.max(0, Math.floor((effectiveDuration - 1) / INTERVAL_SEC))
        : Number.POSITIVE_INFINITY;
    const frameIndex = Math.min(maxFrame, Math.max(0, Math.floor(hoverTimeSec / INTERVAL_SEC)));
    const sheetIndex = Math.floor(frameIndex / TILES_PER_SHEET);
    const indexInSheet = frameIndex % TILES_PER_SHEET;
    const col = indexInSheet % COLS;
    const row = Math.floor(indexInSheet / COLS);
    const url = resolveKickSpriteUrl(thumbnailTemplate, sheetIndex);
    const status = preloadThumbnailSheet(url);
    sprite = { url, col, row, status };
  }

  const spriteUrl = sprite?.url;
  useEffect(() => {
    if (!spriteUrl) return;
    const status = sheetStatusCache.get(spriteUrl);
    if (status === 'loaded' || status === 'error') return;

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
  }, [spriteUrl]);

  const showThumbnail = Boolean(sprite && sprite.status !== 'error');

  return (
    <div
      style={{
        left: `clamp(104px, ${(hoverPct * 100).toFixed(3)}%, calc(100% - 104px))`,
      }}
      className="pointer-events-none absolute bottom-7 -translate-x-1/2 z-30 flex flex-col items-center"
    >
      <div className="max-w-[260px] rounded-lg bg-[#111318]/95 border border-zinc-700/90 p-1.5 shadow-2xl text-center backdrop-blur flex flex-col items-center">
        {showThumbnail && sprite && (
          <div
            style={{
              width: `${TILE_W}px`,
              height: `${TILE_H}px`,
              backgroundImage: sprite.status === 'loaded' ? `url("${sprite.url}")` : undefined,
              backgroundPosition: `-${sprite.col * TILE_W}px -${sprite.row * TILE_H}px`,
              backgroundSize: `${SHEET_W}px auto`,
              backgroundRepeat: 'no-repeat',
            }}
            className="rounded overflow-hidden bg-zinc-900 border border-zinc-800/80 mb-1.5 shrink-0"
          />
        )}
        <div className="px-1">
          {hoverChapter && (
            <div className="mb-0.5 space-y-0.5">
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
        </div>
      </div>
    </div>
  );
}
