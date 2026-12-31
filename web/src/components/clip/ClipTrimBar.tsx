import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from 'lucide-react';
import { moveClip, moveClipEdge, trimView, type ClipRange } from '../../lib/clip';
import { formatHMS } from '../../lib/format';
import { useActivityBins } from '../player/ChatActivity';
import { wave } from '../player/activity';
import { spriteStyle, useThumbnailSprite, type ThumbnailSources } from '../player/thumbnailSprites';

const SPANS = [60, 180, 600, 1800];
const FRAMES = 8;
const WAVE_WIDTH = 400;
/** Moving the pointer less than this is a click. */
const DRAG_PX = 4;

interface ClipTrimBarProps {
  range: ClipRange;
  durationSec: number;
  currentSec: number;
  thumbnails: ThumbnailSources;
  /** Called while the clip or an edge moves. */
  onChange: (range: ClipRange) => void;
  /** Called once it has been let go. */
  onCommit: (range: ClipRange, edge: 'start' | 'end') => void;
  /** Called with the moment that was clicked. */
  onPlayFrom: (sec: number) => void;
}

function Frame({ sec, durationSec, thumbnails }: { sec: number; durationSec: number; thumbnails: ThumbnailSources }) {
  const sprite = useThumbnailSprite(sec, durationSec, thumbnails);
  return (
    <div className="relative flex-1 min-w-0 overflow-hidden bg-zinc-800">
      {sprite && (
        <div
          style={spriteStyle(sprite)}
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 scale-[.8]"
        />
      )}
    </div>
  );
}

export function ClipTrimBar({ range, durationSec, currentSec, thumbnails, onChange, onCommit, onPlayFrom }: ClipTrimBarProps) {
  const barRef = useRef<HTMLDivElement | null>(null);
  const [span, setSpan] = useState(180);
  // Stays still while an edge is dragged, so the bar doesn't slide away under the pointer.
  const [view, setView] = useState(() => trimView(range, 180, durationSec));
  const viewSec = view.end - view.start;
  const latest = useRef(range);
  latest.current = range;

  const bins = useActivityBins();
  const activityPath = useMemo(() => {
    const shown = (bins ?? [])
      .filter((bin) => bin.end > view.start && bin.sec < view.end)
      .map((bin) => ({
        ...bin,
        sec: Math.max(0, bin.sec - view.start),
        end: Math.min(viewSec, bin.end - view.start),
      }));
    return shown.length > 0 ? wave(shown, WAVE_WIDTH, viewSec).path : '';
  }, [bins, view, viewSec]);

  const pct = (sec: number) => `${Math.min(100, Math.max(0, ((sec - view.start) / viewSec) * 100))}%`;
  const secAt = (clientX: number) => {
    const box = barRef.current!.getBoundingClientRect();
    return view.start + Math.min(1, Math.max(0, (clientX - box.left) / box.width)) * viewSec;
  };
  const zoom = (next: number) => {
    setSpan(next);
    setView(trimView(range, next, durationSec));
  };
  const pan = (direction: number) => {
    const last = durationSec > 0 ? durationSec : Infinity;
    const start = Math.max(0, Math.min(last - viewSec, view.start + (direction * viewSec) / 2));
    setView({ start, end: start + viewSec });
  };
  const draggingRef = useRef(false);
  const [moving, setMoving] = useState(false);
  const grabRef = useRef<{ x: number; start: number } | null>(null);
  // Shows the whole clip again, with some room to move the edges further.
  const showClip = (next: ClipRange) => {
    if (next.start < view.start + viewSec * 0.05 || next.end > view.end - viewSec * 0.05) {
      const fitting = SPANS.find((s) => s >= Math.max(span, (next.end - next.start) * 1.2)) ?? SPANS[SPANS.length - 1];
      setSpan(fitting);
      setView(trimView(next, fitting, durationSec));
    }
  };
  const showClipRef = useRef(showClip);
  showClipRef.current = showClip;
  useEffect(() => {
    if (!draggingRef.current) showClipRef.current(range);
  }, [range]);
  const commit = (next: ClipRange, edge: 'start' | 'end') => {
    draggingRef.current = false;
    showClip(next);
    onCommit(next, edge);
  };

  const endMove = (e: PointerEvent<HTMLDivElement>) => {
    const grab = grabRef.current;
    grabRef.current = null;
    if (!grab) return;
    setMoving(false);
    if (draggingRef.current) commit(latest.current, 'start');
    else if (e.type === 'pointerup') onPlayFrom(secAt(e.clientX));
  };

  const handle = (edge: 'start' | 'end') => ({
    'aria-valuemin': edge === 'start' ? 0 : range.start,
    'aria-valuemax': edge === 'start' ? range.end : Math.max(range.end, Math.floor(durationSec)),
    'aria-valuenow': range[edge],
    'aria-valuetext': formatHMS(range[edge]),
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      draggingRef.current = true;
    },
    onPointerMove: (e: PointerEvent<HTMLButtonElement>) => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
      const next = moveClipEdge(latest.current, edge, secAt(e.clientX), durationSec);
      latest.current = next;
      onChange(next);
    },
    onPointerUp: () => commit(latest.current, edge),
    onPointerCancel: () => commit(latest.current, edge),
    onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
      const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
      if (!step) return;
      e.preventDefault();
      commit(moveClipEdge(range, edge, range[edge] + step * (e.shiftKey ? 10 : 1), durationSec), edge);
    },
  });

  const spanIndex = SPANS.indexOf(span);
  const toolClass =
    'inline-flex items-center justify-center w-8 h-8 rounded text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200 disabled:opacity-35 disabled:pointer-events-none dark:text-zinc-400 dark:hover:text-white dark:hover:bg-zinc-800 cursor-pointer';
  const handleClass =
    'absolute inset-y-0 z-10 w-4 max-lg:w-6 bg-sky-400 rounded cursor-ew-resize touch-none flex items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 dark:focus-visible:outline-white';

  return (
    <div>
      <div className="px-4 max-lg:px-6">
        <div
          ref={barRef}
          data-testid="trim-bar"
          onPointerDown={(e) => onPlayFrom(secAt(e.clientX))}
          className="relative h-16 max-lg:landscape:h-10 cursor-pointer select-none"
        >
          <div className="absolute inset-0 flex gap-px rounded overflow-hidden">
            {Array.from({ length: FRAMES }, (_, i) => (
              <Frame
                key={i}
                sec={view.start + ((i + 0.5) / FRAMES) * viewSec}
                durationSec={durationSec}
                thumbnails={thumbnails}
              />
            ))}
          </div>
          {activityPath && (
            <svg
              viewBox={`0 0 ${WAVE_WIDTH} 100`}
              preserveAspectRatio="none"
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 w-full h-3/5 fill-amber-400/60"
            >
              <path d={activityPath} />
            </svg>
          )}
          <div className="pointer-events-none absolute inset-y-0 left-0 bg-black/70 rounded-l" style={{ width: pct(range.start) }} />
          <div className="pointer-events-none absolute inset-y-0 right-0 bg-black/70 rounded-r" style={{ left: pct(range.end) }} />
          <div
            data-testid="clip-selection"
            title="Drag to move the clip, click to play from here"
            onPointerDown={(e) => {
              e.stopPropagation();
              if (e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              grabRef.current = { x: e.clientX, start: range.start };
            }}
            onPointerMove={(e) => {
              const grab = grabRef.current;
              if (!grab || (!draggingRef.current && Math.abs(e.clientX - grab.x) < DRAG_PX)) return;
              draggingRef.current = true;
              setMoving(true);
              const next = moveClip(latest.current, grab.start + secAt(e.clientX) - secAt(grab.x), durationSec);
              latest.current = next;
              onChange(next);
            }}
            onPointerUp={endMove}
            onPointerCancel={endMove}
            className={`absolute inset-y-0 border-y-3 border-sky-400 touch-none ${moving ? 'cursor-grabbing' : 'cursor-grab'}`}
            style={{ left: pct(range.start), right: `calc(100% - ${pct(range.end)})` }}
          />
          {range.start >= view.start && range.start <= view.end && (
            <button type="button" role="slider" aria-label="Clip start" {...handle('start')} className={`${handleClass} -translate-x-full`} style={{ left: pct(range.start) }}>
              <span className="w-0.5 h-5 bg-sky-950" />
            </button>
          )}
          {range.end >= view.start && range.end <= view.end && (
            <button type="button" role="slider" aria-label="Clip end" {...handle('end')} className={handleClass} style={{ left: pct(range.end) }}>
              <span className="w-0.5 h-5 bg-sky-950" />
            </button>
          )}
          {currentSec >= view.start && currentSec <= view.end && (
            <div className="pointer-events-none absolute -inset-y-1 z-20 w-0.5 -translate-x-1/2 bg-zinc-900 dark:bg-white" style={{ left: pct(currentSec) }} />
          )}
        </div>
      </div>
      <div className="mt-1 flex items-center justify-between text-[11px] tabular-nums text-zinc-500 dark:text-zinc-400">
        <div className="flex items-center">
          <button type="button" className={toolClass} onClick={() => pan(-1)} disabled={view.start <= 0} aria-label="Show earlier" title="Show earlier">
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span>{formatHMS(view.start)}</span>
        </div>
        <div className="flex items-center">
          <button type="button" className={toolClass} onClick={() => zoom(SPANS[spanIndex - 1])} disabled={spanIndex <= 0} aria-label="Zoom in" title="Zoom in">
            <ZoomIn className="w-4 h-4" />
          </button>
          <span className="px-2 text-[13px] font-semibold text-zinc-900 dark:text-zinc-100">{formatHMS(range.end - range.start)} long</span>
          <button type="button" className={toolClass} onClick={() => zoom(SPANS[spanIndex + 1])} disabled={spanIndex >= SPANS.length - 1} aria-label="Zoom out" title="Zoom out">
            <ZoomOut className="w-4 h-4" />
          </button>
        </div>
        <div className="flex items-center">
          <span>{formatHMS(view.end)}</span>
          <button type="button" className={toolClass} onClick={() => pan(1)} disabled={durationSec > 0 && view.end >= durationSec} aria-label="Show later" title="Show later">
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
