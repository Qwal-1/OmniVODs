import { FastForward } from 'lucide-react';
import { formatHMS } from '../../lib/format';

interface LiveControlsProps {
  atLive: boolean;
  behindSec: number;
  /** 0 while not catching up. */
  catchUpRate: number;
  onGoLive: () => void;
  onCatchUp: () => void;
}

export function LiveControls({ atLive, behindSec, catchUpRate, onGoLive, onCatchUp }: LiveControlsProps) {
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        onClick={onGoLive}
        className="inline-flex items-center gap-1.5 text-sm tabular-nums px-2 h-8 rounded-full hover:bg-white/10 transition-colors cursor-pointer"
        title={atLive ? 'Watching live' : 'Jump to live'}
      >
        <span
          className={`w-2 h-2 rounded-full shrink-0 ${
            atLive ? 'bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.9)]' : 'bg-zinc-500'
          }`}
        />
        <span className="player-live-label font-semibold">LIVE</span>
        {!atLive && <span>-{formatHMS(behindSec)}</span>}
      </button>
      {(!atLive || catchUpRate > 0) && (
        <button
          type="button"
          onClick={onCatchUp}
          aria-pressed={catchUpRate > 0}
          className={`player-catch-up-button inline-flex items-center gap-1 whitespace-nowrap text-sm font-semibold px-2.5 h-8 rounded-full transition-colors cursor-pointer ${
            catchUpRate > 0 ? 'bg-red-500/40' : 'bg-white/10 hover:bg-white/20'
          }`}
          title={
            catchUpRate === 1.5
              ? 'Catching up at 1.5x until live. Click for 2x'
              : catchUpRate === 2
                ? 'Catching up at 2x until live. Click for normal speed'
                : 'Play at 1.5x until you reach live'
          }
        >
          <FastForward className="w-4 h-4" />
          {catchUpRate > 0 ? `${catchUpRate}x` : <span className="player-catch-up">Catch up</span>}
        </button>
      )}
    </div>
  );
}
