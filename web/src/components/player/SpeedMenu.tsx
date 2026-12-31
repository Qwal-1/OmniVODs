import { Check, Gauge } from 'lucide-react';
import type { RefObject } from 'react';
import { ACCENT, type PlayerAccent } from './playerAccent';

export const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

interface SpeedMenuProps {
  accent: PlayerAccent;
  rate: number;
  options: number[];
  open: boolean;
  menuRef: RefObject<HTMLDivElement | null>;
  onToggle: () => void;
  onSelect: (rate: number) => void;
}

export function SpeedMenu({ accent, rate, options, open, menuRef, onToggle, onSelect }: SpeedMenuProps) {
  return (
    <div ref={open ? menuRef : null} className="relative">
      <button
        type="button"
        onClick={onToggle}
        className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-mono cursor-pointer transition-colors ${
          open ? 'bg-white/25 text-white' : 'bg-white/10 hover:bg-white/20 text-zinc-200'
        }`}
        aria-label={`Playback speed ${rate}x`}
        title="Playback speed"
      >
        <Gauge className="w-3.5 h-3.5" />
        {rate}x
      </button>

      {open && (
        <div className="absolute right-0 bottom-9 z-40 w-32 rounded-lg night bg-raised/95 border border-zinc-700/90 py-1 shadow-2xl backdrop-blur">
          <div className="px-2.5 py-1 text-[10px] uppercase tracking-wider night text-zinc-500 font-semibold border-b border-zinc-800">
            Speed
          </div>
          {options.map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => onSelect(opt)}
              className="w-full px-2.5 py-1.5 text-left text-xs hover:bg-white/10 flex items-center justify-between text-zinc-200 cursor-pointer"
            >
              <span>{opt === 1 ? '1x (Normal)' : `${opt}x`}</span>
              {rate === opt && <Check className={`w-3.5 h-3.5 ${ACCENT[accent].check}`} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
