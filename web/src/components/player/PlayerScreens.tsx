import { useEffect, useState } from 'react';
import { Eye, PlayEye } from '../Eye';
import { Icon } from '../Icon';
import { MoodEye } from '../MoodEye';
import { formatSkipDelta, SEEK_STEP_SEC } from './usePendingSkip';
import './player-screens.css';

/** As long as the fade out in player-screens.css. */
const FADE_MS = 300;

function Backdrop({ posterUrl }: { posterUrl?: string }) {
  return posterUrl ? <img src={posterUrl} alt="" className="player-screen-poster" /> : null;
}

/** Covers the player until there is something to see. Clicks go through to the player. */
export function PlayerLoading({ loading = true, source, posterUrl }: {
  loading?: boolean;
  source: 'YouTube' | 'Kick';
  posterUrl?: string;
}) {
  const [gone, setGone] = useState(!loading);
  if (loading && gone) setGone(false);
  useEffect(() => {
    if (loading) return;
    const timer = window.setTimeout(() => setGone(true), FADE_MS);
    return () => window.clearTimeout(timer);
  }, [loading]);

  if (gone) return null;
  return (
    <div className="player-screen player-loading" data-done={!loading}>
      <Backdrop posterUrl={posterUrl} />
      <div className="player-loading-eye">
        <MoodEye mood="waiting" done={!loading} className="w-32 h-[92px] max-sm:w-24 max-sm:h-[69px]" />
        <p>Loading {source}…</p>
      </div>
    </div>
  );
}

/** What the Kick player shows while its code is still loading. */
export function KickPlayerFallback({ posterUrl }: { posterUrl?: string }) {
  return (
    <div className="relative w-full h-full max-lg:portrait:h-auto max-lg:portrait:aspect-video overflow-hidden">
      <PlayerLoading source="Kick" posterUrl={posterUrl} />
    </div>
  );
}

function SkipButton({ deltaSec, pendingSkipSec, onSkip }: {
  deltaSec: number;
  pendingSkipSec: number;
  onSkip: (deltaSec: number) => void;
}) {
  const back = deltaSec < 0;
  return (
    <div className="relative flex items-center">
      <button
        type="button"
        className="audio-only-skip"
        onClick={(e) => {
          e.stopPropagation();
          onSkip(deltaSec);
        }}
        aria-label={`${back ? 'Back' : 'Forward'} ${SEEK_STEP_SEC} seconds`}
      >
        <Icon name={back ? 'back10' : 'forward10'} className="w-7 h-7" />
      </button>
      {pendingSkipSec * deltaSec > 0 && (
        <span className={`audio-only-pending ${back ? 'right-full mr-2' : 'left-full ml-2'}`}>
          {formatSkipDelta(pendingSkipSec)}
        </span>
      )}
    </div>
  );
}

/** Listening with the eyes shut. A click anywhere plays or pauses, like on the video. */
export function AudioOnlyScreen({ playing, posterUrl, pendingSkipSec, onClick, onTogglePlay, onSkip, onShowVideo }: {
  playing: boolean;
  posterUrl?: string;
  pendingSkipSec: number;
  onClick: () => void;
  onTogglePlay: () => void;
  onSkip: (deltaSec: number) => void;
  onShowVideo: () => void;
}) {
  return (
    <div
      className="player-screen audio-only"
      data-playing={playing}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      <Backdrop posterUrl={posterUrl} />
      <div className="audio-only-content">
        <div className="audio-only-title">
          <Eye state="shut" className="audio-only-eye" />
          <p>Audio only</p>
        </div>
        <p className="audio-only-note">
          <span className="lg:hidden">Keeps playing when your phone is locked</span>
          <span className="max-lg:hidden">Listening without the video</span>
        </p>
        <div className="audio-only-buttons">
          <SkipButton deltaSec={-SEEK_STEP_SEC} pendingSkipSec={pendingSkipSec} onSkip={onSkip} />
          <button
            type="button"
            className="audio-only-play"
            onClick={(e) => {
              e.stopPropagation();
              onTogglePlay();
            }}
            aria-label={playing ? 'Pause audio' : 'Play audio'}
          >
            <PlayEye playing={playing} className="w-full h-full" />
          </button>
          <SkipButton deltaSec={SEEK_STEP_SEC} pendingSkipSec={pendingSkipSec} onSkip={onSkip} />
        </div>
        <button
          type="button"
          className="audio-only-video"
          onClick={(e) => {
            e.stopPropagation();
            onShowVideo();
          }}
        >
          Switch to video
        </button>
      </div>
    </div>
  );
}
