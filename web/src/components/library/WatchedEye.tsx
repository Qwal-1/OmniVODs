import type { VODListItem } from '../../api/client';
import { isVodWatched } from '../../lib/libraryProgress';
import { BlinkingEye } from './BlinkingEye';

/**
 * Shows how far a VOD was watched. A click marks it as watched, and a click on a watched one marks
 * it as unwatched, which also clears its progress.
 */
export function WatchedEye({ vod, onToggleWatched }: {
  vod: VODListItem;
  onToggleWatched: (vod: VODListItem) => void;
}) {
  const watched = isVodWatched(vod);
  const inProgress = !watched && vod.watchedSec > 0;

  return (
    <button
      type="button"
      onClick={() => onToggleWatched(vod)}
      title={
        watched
          ? 'Watched. Click to mark as unwatched (clears progress)'
          : inProgress
            ? 'In progress. Click to mark as watched'
            : 'Not watched yet. Click to mark as watched'
      }
      aria-label={watched ? 'Mark as unwatched (clears progress)' : 'Mark as watched'}
      className="shrink-0 -m-1.5 p-1.5 rounded-lg text-zinc-500 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
    >
      <BlinkingEye state={watched ? 'shut' : inProgress ? 'half' : 'open'} className="w-[42px] h-[30px]" />
    </button>
  );
}
