import type { Chapter, VODListItem } from '../../api/client';
import { detectIncompleteLwod } from '../chapters/ChapterPanel';

export const chapterPreviewCache = new Map<string, Chapter[]>();

export function getVodIncompleteLwod(vod: VODListItem, chapters?: Chapter[]) {
  const list = chapters ?? (vod.lastChapter ? [vod.lastChapter] : []);
  if (list.length === 0) return null;
  const effectiveDurationSec =
    vod.durationSec ||
    vod.linkedKick?.durationSec ||
    (vod.isLive && vod.chatStartMs ? Math.max(0, Math.floor((Date.now() - vod.chatStartMs) / 1000)) : 0);
  return detectIncompleteLwod(list, effectiveDurationSec, Boolean(vod.isLive));
}
