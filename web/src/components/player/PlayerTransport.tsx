import { Pause, Play, Volume2, VolumeX } from 'lucide-react';
import type { ReactNode } from 'react';
import { ActivitySettings } from './ChatActivity';
import { ACCENT, type PlayerAccent } from './playerAccent';
import { SeekBack10Icon, SeekForward10Icon } from './PlayerIcons';
import { formatSkipDelta, SEEK_STEP_SEC } from './usePendingSkip';

interface PlayerTransportProps {
  accent: PlayerAccent;
  playing: boolean;
  pendingSkipSec: number;
  muted: boolean;
  volume: number;
  /** YouTube counts volume to 100, a video element to 1. */
  maxVolume: number;
  onTogglePlay: () => void;
  onSkip: (deltaSec: number) => void;
  onToggleMute: () => void;
  onVolumeChange: (volume: number) => void;
  /** The time or live status after the volume. */
  children: ReactNode;
}

/** The left half of the control bar: play, skip and volume. */
export function PlayerTransport({
  accent, playing, pendingSkipSec, muted, volume, maxVolume, onTogglePlay, onSkip, onToggleMute, onVolumeChange, children,
}: PlayerTransportProps) {
  return (
    <div className="flex items-center gap-3">
      <ActivitySettings />
      <button
        type="button"
        onClick={onTogglePlay}
        className="transport-button cursor-pointer"
        title="Play/Pause (Space)"
      >
        {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
      </button>

      <button
        type="button"
        onClick={() => onSkip(-SEEK_STEP_SEC)}
        className="hidden lg:inline-flex items-center justify-center transport-button cursor-pointer"
        title={`Back ${SEEK_STEP_SEC}s (J)`}
        aria-label={`Back ${SEEK_STEP_SEC} seconds`}
      >
        <SeekBack10Icon className="w-[18px] h-[18px]" />
      </button>

      <button
        type="button"
        onClick={() => onSkip(SEEK_STEP_SEC)}
        className="hidden lg:inline-flex items-center justify-center transport-button cursor-pointer"
        title={`Forward ${SEEK_STEP_SEC}s (L)`}
        aria-label={`Forward ${SEEK_STEP_SEC} seconds`}
      >
        <SeekForward10Icon className="w-[18px] h-[18px]" />
      </button>

      {pendingSkipSec !== 0 && (
        <span className="hidden lg:inline-flex items-center px-1.5 py-0.5 rounded bg-white/15 text-white text-[11px] font-semibold tabular-nums">
          {formatSkipDelta(pendingSkipSec)}
        </span>
      )}

      <div className="flex items-center gap-1.5 group/vol">
        <button
          type="button"
          onClick={onToggleMute}
          className="transport-button cursor-pointer"
          title="Mute (M)"
        >
          {muted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
        </button>
        <input
          type="range"
          min={0}
          max={maxVolume}
          step={maxVolume / 20}
          value={muted ? 0 : volume}
          onChange={(e) => onVolumeChange(Number(e.target.value))}
          className={`w-16 ${ACCENT[accent].slider} h-1 cursor-pointer hidden sm:block`}
        />
      </div>

      {children}
    </div>
  );
}
