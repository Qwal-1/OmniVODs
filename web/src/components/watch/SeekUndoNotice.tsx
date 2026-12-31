import { FastForward, Rewind, RotateCcw, X } from 'lucide-react';
import { formatHMS } from '../../lib/format';

function formatJumpDelta(deltaSec: number): string {
  const sign = deltaSec >= 0 ? '+' : '-';
  const abs = Math.abs(Math.round(deltaSec));
  const h = Math.floor(abs / 3600);
  const m = Math.floor((abs % 3600) / 60);
  if (h > 0 && m > 0) return `${sign}${h}h ${m}m`;
  if (h > 0) return `${sign}${h}h`;
  return `${sign}${Math.max(1, m)}m`;
}

export function SeekUndoNotice({
  seekUndo,
  handleUndoSeek,
  clearSeekUndo,
}: {
  seekUndo: { fromSec: number; toSec: number };
  handleUndoSeek: () => void;
  clearSeekUndo: () => void;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-auto absolute top-3 right-3 max-lg:top-2.5 max-lg:right-2.5 z-30 flex items-center gap-2.5 max-lg:gap-3 rounded-lg bg-zinc-900/70 border border-sky-400/45 text-zinc-100 shadow-xl shadow-black/50 backdrop-blur-md pl-3 pr-2 py-1.5 max-lg:pl-3.5 max-lg:pr-2.5 max-lg:py-2 text-xs max-lg:text-[13px] max-w-[calc(100%-1.5rem)]"
    >
      <span
        className="inline-flex items-center gap-1.5 text-zinc-100 truncate"
        title={`${formatHMS(seekUndo.fromSec)} → ${formatHMS(seekUndo.toSec)}`}
      >
        {seekUndo.toSec >= seekUndo.fromSec ? (
          <FastForward className="w-3.5 h-3.5 text-sky-400 shrink-0" />
        ) : (
          <Rewind className="w-3.5 h-3.5 text-sky-400 shrink-0" />
        )}
        <span className="truncate">
          Jumped{' '}
          <span className="tabular-nums font-semibold text-white">
            {formatJumpDelta(seekUndo.toSec - seekUndo.fromSec)}
          </span>
        </span>
      </span>
      <button
        type="button"
        onClick={handleUndoSeek}
        className="inline-flex items-center gap-1 rounded-md bg-sky-500/85 hover:bg-sky-400 active:bg-sky-300 text-zinc-950 px-2.5 py-1 max-lg:px-3 max-lg:py-1.5 font-semibold cursor-pointer transition-colors shrink-0"
      >
        <RotateCcw className="w-3.5 h-3.5" />
        Accident? Undo
      </button>
      <button
        type="button"
        onClick={clearSeekUndo}
        className="p-0.5 max-lg:p-1 text-zinc-400 hover:text-white cursor-pointer transition-colors shrink-0"
        title="Dismiss"
        aria-label="Dismiss"
      >
        <X className="w-3.5 h-3.5 max-lg:w-4 max-lg:h-4" />
      </button>
    </div>
  );
}
