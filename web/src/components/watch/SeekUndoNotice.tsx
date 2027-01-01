import { useRef } from 'react';
import { FastForward, Rewind, X } from 'lucide-react';
import { useAppear } from '../../hooks/useAppear';
import { formatHMS } from '../../lib/format';
import './seek-undo.css';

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
  const Direction = seekUndo.toSec >= seekUndo.fromSec ? FastForward : Rewind;
  const ref = useRef<HTMLDivElement | null>(null);
  useAppear(ref, { away: { opacity: 0, transform: 'translateX(40px)' }, ms: 220 });
  return (
    <div ref={ref} role="status" aria-live="polite" className="seek-undo">
      <span title={`${formatHMS(seekUndo.fromSec)} → ${formatHMS(seekUndo.toSec)}`}>
        <Direction className="w-4 h-4 shrink-0" />
        Jumped <b>{formatJumpDelta(seekUndo.toSec - seekUndo.fromSec)}</b>
      </span>
      <button type="button" onClick={handleUndoSeek} className="seek-undo-button">
        Accident? Undo
      </button>
      <button type="button" onClick={clearSeekUndo} className="seek-undo-close" title="Dismiss" aria-label="Dismiss">
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
