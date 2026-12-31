import { useEffect, useRef, useState } from 'react';
import type { VODListItem } from '../../api/client';
import { formatHMS } from '../../lib/format';
import { isVodWatched } from '../../lib/libraryProgress';
import { Eye } from '../Eye';

/**
 * Shows how far a VOD was watched and changes it. A half-open eye has two ways to go, so it opens
 * a small menu. The others switch right away.
 */
export function WatchedEye({
  vod,
  onToggleWatched,
  onClearProgress,
}: {
  vod: VODListItem;
  onToggleWatched: (vod: VODListItem) => void;
  onClearProgress: (vod: VODListItem) => void;
}) {
  const watched = isVodWatched(vod);
  const inProgress = !watched && vod.watchedSec > 0;
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const showMenu = open && inProgress;

  useEffect(() => {
    if (!showMenu) return;
    rootRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [showMenu]);

  const pick = (action: (vod: VODListItem) => void) => () => {
    setOpen(false);
    action(vod);
    buttonRef.current?.focus();
  };
  const itemClass =
    'block w-full px-3.5 py-2 text-left hover:bg-zinc-100 dark:hover:bg-white/10 cursor-pointer whitespace-nowrap';

  return (
    <div ref={rootRef} className="relative shrink-0 -m-1.5">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => (inProgress ? setOpen((value) => !value) : onToggleWatched(vod))}
        title={
          watched
            ? 'Watched. Click to mark as not watched'
            : inProgress
              ? `Watched up to ${formatHMS(vod.watchedSec)}`
              : 'Not watched yet. Click to mark as watched'
        }
        aria-label={watched ? 'Watched, mark as not watched' : inProgress ? 'Change watch progress' : 'Mark as watched'}
        aria-pressed={inProgress ? undefined : watched}
        aria-haspopup={inProgress ? 'menu' : undefined}
        aria-expanded={inProgress ? showMenu : undefined}
        className="p-1.5 rounded-lg text-zinc-500 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
      >
        <Eye state={watched ? 'shut' : inProgress ? 'half' : 'open'} className="w-[42px] h-[30px]" />
      </button>
      {showMenu && (
        <div
          role="menu"
          className="absolute left-0 top-full z-30 mt-1 rounded-xl bg-white dark:bg-menu py-1.5 text-sm text-zinc-900 dark:text-zinc-100 shadow-xl"
        >
          <button type="button" role="menuitem" onClick={pick(onToggleWatched)} className={itemClass}>
            Mark as watched
          </button>
          <button type="button" role="menuitem" onClick={pick(onClearProgress)} className={itemClass}>
            Clear progress
          </button>
        </div>
      )}
    </div>
  );
}
