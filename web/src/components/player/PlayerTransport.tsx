import type { ReactNode } from 'react';
import { Icon, type IconName } from '../Icon';
import { ACCENT, type PlayerAccent } from './playerAccent';
import { formatSkipDelta, SEEK_STEP_SEC } from './usePendingSkip';

interface PlayerTransportProps {
  accent: PlayerAccent;
  pendingSkipSec: number;
  muted: boolean;
  volume: number;
  /** YouTube counts volume to 100, a video element to 1. */
  maxVolume: number;
  onSkip: (deltaSec: number) => void;
  onToggleMute: () => void;
  onVolumeChange: (volume: number) => void;
  /** The time or live status after the volume. */
  children: ReactNode;
}

/** Two sound waves from half volume up, one below it, a cross when silent. */
function volumeIcon(level: number): IconName {
  if (level === 0) return 'muted';
  return level < 0.5 ? 'volumeLow' : 'volume';
}

/** The left half of the buttons: skip and volume. */
export function PlayerTransport({
  accent, pendingSkipSec, muted, volume, maxVolume, onSkip, onToggleMute, onVolumeChange, children,
}: PlayerTransportProps) {
  return (
    <div className="player-transport">
      <button
        type="button"
        onClick={() => onSkip(-SEEK_STEP_SEC)}
        className="player-button"
        title={`Back ${SEEK_STEP_SEC}s (J)`}
        aria-label={`Back ${SEEK_STEP_SEC} seconds`}
      >
        <Icon name="back10" className="w-7 h-7" />
      </button>
      <button
        type="button"
        onClick={() => onSkip(SEEK_STEP_SEC)}
        className="player-button"
        title={`Forward ${SEEK_STEP_SEC}s (L)`}
        aria-label={`Forward ${SEEK_STEP_SEC} seconds`}
      >
        <Icon name="forward10" className="w-7 h-7" />
      </button>

      {pendingSkipSec !== 0 && (
        <span className="hidden lg:inline-flex items-center px-2 py-0.5 rounded-full bg-white/20 text-sm font-semibold tabular-nums">
          {formatSkipDelta(pendingSkipSec)}
        </span>
      )}

      <div className="player-volume">
        <button type="button" onClick={onToggleMute} className="player-button" title="Mute (M)">
          <Icon name={volumeIcon(muted ? 0 : volume / maxVolume)} />
        </button>
        <input
          type="range"
          aria-label="Volume"
          min={0}
          max={maxVolume}
          step={maxVolume / 20}
          value={muted ? 0 : volume}
          onChange={(e) => onVolumeChange(Number(e.target.value))}
          className={ACCENT[accent].slider}
        />
      </div>

      {children}
    </div>
  );
}
