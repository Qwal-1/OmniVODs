import { useState, type HTMLAttributes } from 'react';
import { ListVideo } from 'lucide-react';

export function usePlaybackFollow() {
  const [following, setFollowing] = useState(true);
  // Listen for user input so programmatic centering doesn't pause following.
  const pause = () => setFollowing(false);
  const scrollHandlers: HTMLAttributes<HTMLDivElement> = {
    onWheel: pause,
    onTouchMove: pause,
    onPointerDown: e => { if (e.target === e.currentTarget) pause(); },
    onKeyDown: e => {
      if (['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', 'Tab'].includes(e.key)) pause();
    },
  };
  return { following, setFollowing, scrollHandlers };
}

export function PlaybackFollow({ following, onChange }: {
  following: boolean;
  onChange: (enabled: boolean) => void;
}) {
  return (
    <button
      type="button"
      aria-label="Follow playback"
      aria-pressed={following}
      title={following ? 'Stop following playback' : 'Jump to the current position and follow playback'}
      onClick={() => onChange(!following)}
      className={`inline-flex items-center justify-center gap-1.5 w-22 py-1.5 max-lg:landscape:py-1 rounded border text-[11px] font-medium shrink-0 cursor-pointer transition-colors ${
        following
          ? 'bg-sky-500/10 hover:bg-sky-500/20 border-sky-500/35 text-sky-700 dark:text-sky-300'
          : 'bg-white hover:bg-zinc-100 border-zinc-300 text-zinc-700 dark:bg-zinc-800/90 dark:hover:bg-zinc-700 dark:border-zinc-700/80 dark:text-zinc-200'
      }`}
    >
      <ListVideo className="w-3.5 h-3.5" />
      {following ? 'Following' : 'Follow'}
    </button>
  );
}
