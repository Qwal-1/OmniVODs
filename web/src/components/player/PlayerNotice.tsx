import type { ReactNode } from 'react';
import { MoodEye } from '../MoodEye';
import './player-screens.css';
import './player-notice.css';

/** Covers the player when there is nothing to play. The first button in `children` is the main one. */
export function PlayerNotice({ title, text, posterUrl, children }: {
  title: string;
  text: string;
  posterUrl?: string;
  children?: ReactNode;
}) {
  return (
    <div className="player-screen player-notice" role="alert" onClick={(e) => e.stopPropagation()}>
      {posterUrl && <img src={posterUrl} alt="" className="player-screen-poster" />}
      <div className="player-notice-content">
        <MoodEye mood="dizzy" className="player-notice-eye" />
        <strong>{title}</strong>
        <p>{text}</p>
        <div className="player-notice-buttons">{children}</div>
      </div>
    </div>
  );
}
