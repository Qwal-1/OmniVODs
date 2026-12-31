import { useEffect } from 'react';
import { SEEK_STEP_SEC } from './usePendingSkip';

interface PlayerShortcuts {
  /** False until there is a video to control. */
  isReady: () => boolean;
  togglePlay: () => void;
  toggleMute: () => void;
  toggleCaptions: () => void;
  toggleFullscreen: () => void;
  seekBy: (deltaSec: number) => void;
  queueSkip: (deltaSec: number) => void;
  showControls: () => void;
}

/** Keyboard shortcuts for the whole page, except while typing. Pass stable callbacks. */
export function usePlayerShortcuts({
  isReady, togglePlay, toggleMute, toggleCaptions, toggleFullscreen, seekBy, queueSkip, showControls,
}: PlayerShortcuts) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      if (!isReady()) return;

      switch (e.key.toLowerCase()) {
        case ' ':
        case 'k':
          e.preventDefault();
          togglePlay();
          break;
        case 'arrowleft':
          e.preventDefault();
          seekBy(-5);
          break;
        case 'arrowright':
          e.preventDefault();
          seekBy(5);
          break;
        case 'j':
          e.preventDefault();
          queueSkip(-SEEK_STEP_SEC);
          break;
        case 'l':
          e.preventDefault();
          queueSkip(SEEK_STEP_SEC);
          break;
        case 'm':
          e.preventDefault();
          toggleMute();
          break;
        case 'c':
          e.preventDefault();
          toggleCaptions();
          break;
        case 'f':
          e.preventDefault();
          toggleFullscreen();
          break;
        default:
          return;
      }
      showControls();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isReady, togglePlay, toggleMute, toggleCaptions, toggleFullscreen, seekBy, queueSkip, showControls]);
}
