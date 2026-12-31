import type { MouseEvent, ReactNode, RefObject } from 'react';
import { PlayEye } from '../Eye';
import './player-panel.css';

/**
 * The see-through panel with the timeline and the buttons. It floats over the video, and sits below it
 * on a phone held upright. Android TV has its own controls.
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
  return (
    <div
      ref={panelRef}
      data-tv-hide
      onClick={onClick}
      className={`player-panel activity-overlay night z-20 transition-opacity duration-200 max-lg:portrait:opacity-100 max-lg:portrait:pointer-events-auto ${
        timeline ? 'has-timeline' : ''
      } ${visible ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
    >
      <button
        type="button"
        onClick={onTogglePlay}
        className="player-eye cursor-pointer"
        title="Play/Pause (Space)"
        aria-label={playing ? 'Pause' : 'Play'}
      >
        <PlayEye playing={playing} className="w-full h-full" />
      </button>
      {timeline}
      <div className="player-controls flex items-center justify-between text-xs text-zinc-200">{children}</div>
    </div>
  );
}
