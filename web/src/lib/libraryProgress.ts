import type { VODListItem } from '../api/client';
import { resumePosition } from './playbackCheckpoint.ts';

type Progress = Pick<VODListItem, 'completed' | 'watchedSec' | 'durationSec' | 'isLive' | 'kickStartMs'>;

/** A live stream is as long as it has been running. Its stored length only covers logged chapters. */
export function runtimeSec(vod: Pick<Progress, 'durationSec' | 'isLive' | 'kickStartMs'>, now = Date.now()): number {
  if (!vod.isLive || !vod.kickStartMs) return vod.durationSec;
  return Math.max(0, Math.floor((now - vod.kickStartMs) / 1000));
}

export function canResumeAt(vod: Progress, sec: number): boolean {
  if (vod.completed || sec <= 5) return false;
  return Boolean(vod.isLive) || vod.durationSec <= 0 || sec < vod.durationSec - 30;
}

export function isVodWatched(vod: Progress): boolean {
  if (vod.isLive) return false;
  return Boolean(vod.completed) || (vod.durationSec > 60 && vod.watchedSec >= vod.durationSec - 30);
}

export function progressPercent(vod: Progress, now = Date.now()): number {
  if (isVodWatched(vod) || vod.watchedSec <= 0) return 0;
  const total = runtimeSec(vod, now);
  return total > 0 ? Math.min(100, Math.max(2, (vod.watchedSec / total) * 100)) : 10;
}

export function withCheckpoint(items: VODListItem[], userId: string): VODListItem[] {
  return items.map(vod => {
    const watchedSec = resumePosition(userId, vod);
    return watchedSec === vod.watchedSec ? vod : { ...vod, watchedSec };
  });
}
