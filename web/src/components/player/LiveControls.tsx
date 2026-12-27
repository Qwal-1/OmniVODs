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
        className="inline-flex items-center gap-1.5 font-mono text-[11px] px-1.5 py-0.5 rounded hover:bg-white/10 transition-colors cursor-pointer"
        title={atLive ? 'Watching live' : 'Jump to live'}
      >
        <span
          className={`w-2 h-2 rounded-full shrink-0 ${
            atLive ? 'bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.9)]' : 'bg-zinc-500'
          }`}
        />
        <span className={atLive ? 'text-white font-semibold' : 'text-zinc-400 font-semibold'}>LIVE</span>
        {!atLive && <span className="text-zinc-300">-{formatHMS(behindSec)}</span>}
      </button>
      {(!atLive || catchUpRate > 0) && (
        <button
          type="button"
          onClick={onCatchUp}
          aria-pressed={catchUpRate > 0}
          className={`inline-flex items-center gap-1 whitespace-nowrap text-[11px] font-semibold px-1.5 py-0.5 rounded transition-colors cursor-pointer ${
            catchUpRate > 0 ? 'bg-red-500/25 text-white' : 'bg-white/10 hover:bg-white/20 text-zinc-200'
          }`}
          title={
            catchUpRate === 1.5
              ? 'Catching up at 1.5x until live. Click for 2x'
              : catchUpRate === 2
                ? 'Catching up at 2x until live. Click for normal speed'
                : 'Play at 1.5x until you reach live'
          }
        >
          <FastForward className="w-3 h-3" />
          {catchUpRate > 0 ? `${catchUpRate}x` : <span className="max-sm:sr-only">Catch up</span>}
        </button>
      )}
    </div>
  );
}
