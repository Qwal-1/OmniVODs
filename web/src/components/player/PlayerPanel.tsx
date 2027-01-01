import type { MouseEvent, ReactNode, RefObject } from 'react';
import { PlayEye } from '../Eye';
import { Icon } from '../Icon';
import { usePlayerLayout } from './playerLayout';
import './player-panel.css';

/**
 * The timeline and the buttons over the video. They sit below it on a phone held upright.
 * Android TV has its own controls.
 */
export function PlayerPanel({ panelRef, visible, playing, onTogglePlay, onClick, timeline, children }: {
  panelRef: RefObject<HTMLDivElement | null>;
  visible: boolean;
  playing: boolean;
  onTogglePlay: () => void;
  onClick: (event: MouseEvent<HTMLDivElement>) => void;
  /** Left out where the page draws its own timeline. */
  timeline?: ReactNode;
  children: ReactNode;
}) {
  const [layout] = usePlayerLayout();
  return (
    <div
      ref={panelRef}
      data-tv-hide
      data-layout={layout}
      onClick={onClick}
      data-visible={visible}
      className="player-panel activity-overlay z-20"
    >
      {timeline}
      <div className="player-controls">
        <button
          type="button"
          onClick={onTogglePlay}
          className="player-eye"
          title="Play/Pause (Space)"
          aria-label={playing ? 'Pause' : 'Play'}
        >
          <PlayEye playing={playing} className="w-full h-full" />
        </button>
        {/* Instead of the eye on touch screens, which have a large one over the video. */}
        <button type="button" onClick={onTogglePlay} className="player-button player-play" aria-label={playing ? 'Pause' : 'Play'}>
          <Icon name={playing ? 'pause' : 'play'} />
        </button>
        {children}
      </div>
    </div>
  );
}
