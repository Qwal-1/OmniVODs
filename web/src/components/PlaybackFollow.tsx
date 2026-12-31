import { useState, type HTMLAttributes } from 'react';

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
