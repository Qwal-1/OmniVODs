import type { VODListItem } from '../api/client';
import { resumePosition } from './playbackCheckpoint.ts';

type Progress = Pick<VODListItem, 'completed' | 'watchedSec' | 'durationSec' | 'isLive'>;

export function isVodWatched(vod: Progress): boolean {
  if (vod.isLive) return false;
  return Boolean(vod.completed) || (vod.durationSec > 60 && vod.watchedSec >= vod.durationSec - 30);
}

export function progressPercent(vod: Progress): number {
  if (isVodWatched(vod) || vod.watchedSec <= 0) return 0;
  return vod.durationSec > 0 ? Math.min(100, Math.max(2, (vod.watchedSec / vod.durationSec) * 100)) : 10;
}

export function withCheckpoint(items: VODListItem[], userId: string): VODListItem[] {
  return items.map(vod => {
    const watchedSec = resumePosition(userId, vod);
    return watchedSec === vod.watchedSec ? vod : { ...vod, watchedSec };
  });
}
