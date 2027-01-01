import { useEffect, useId, useRef, useState } from 'react';
import { eyesStandStill } from '../../lib/movingEyes';
import { Eye, type EyeState } from '../Eye';

const BLINK_MS = 320;

const mix = (from: number, to: number, t: number) => +(from + (to - from) * t).toFixed(2);

/** The eye of `Eye` with its lids `t` of the way from open (0) to shut (1). */
function MovingEye({ t, half, className }: { t: number; half: boolean; className: string }) {
  const clipId = `eye-${useId().replace(/:/g, '')}`;
  const left = `${mix(4, 6, t)} ${mix(50, 44, t)}`;
  const right = `${mix(136, 134, t)} ${mix(50, 44, t)}`;
  // Both lids end on the line of the shut eye.
  const lid = (outerX: number, outerY: number, innerY: number) => {
    const y1 = mix(outerY, 70, t);
    const y2 = mix(innerY, 80, t);
    const x1 = mix(outerX, 24, t);
    return { there: `C${x1} ${y1} 46 ${y2} 70 ${y2}S${140 - x1} ${y1} ${right}`, back: `C${140 - x1} ${y1} 94 ${y2} 70 ${y2}S${x1} ${y1} ${left}` };
  };
  const outline = `M${left}${lid(22, 20, 8).there}${lid(22, 80, 92).back}Z`;
  const width = mix(7, 9, t);
  // The lashes grow out of the lid once it is nearly down.
  const lash = Math.max(0, (t - 0.6) / 0.4);
  const lashes = [[24, 64, -10, 12], [46, 76, -6, 14], [94, 76, 6, 14], [116, 64, 10, 12]]
    .map(([x, y, dx, dy]) => `M${x} ${y}l${mix(0, dx, lash)} ${mix(0, dy, lash)}`)
    .join('');

  return (
    <svg viewBox="0 0 140 100" fill="none" className={className} aria-hidden="true" data-blinking>
      <clipPath id={clipId}>
        <path d={outline} />
      </clipPath>
      <path d={outline} fill="#fff" />
      <g clipPath={`url(#${clipId})`}>
        <circle cx="70" cy="50" r="33" className="fill-eye-iris" />
        <circle cx="70" cy="50" r="17" className="fill-eye-line" />
        <circle cx="82" cy="38" r="7" fill="#fff" />
        {half && (
          <path
            d="M0-60H140V48Q70 62 0 48Z"
            transform={`translate(0 ${mix(0, 34, t)})`}
            className="fill-eye-lid stroke-eye-line"
            strokeWidth="6"
          />
        )}
      </g>
      <path d={outline} className="stroke-eye-line" strokeWidth={width} strokeLinejoin="round" />
      {/* The shut eye has the colour of the text, so the outline fades into it. */}
      <path d={outline} stroke="currentColor" strokeOpacity={t} strokeWidth={width} strokeLinejoin="round" />
      {lash > 0 && <path d={lashes} stroke="currentColor" strokeOpacity={lash} strokeWidth="9" strokeLinecap="round" />}
    </svg>
  );
}

/** An `Eye` that closes and opens when its state changes. At rest it is the plain `Eye`. */
export function BlinkingEye({ state, className }: { state: EyeState; className: string }) {
  const shut = state === 'shut';
  const position = useRef(shut ? 1 : 0);
  const [closed, setClosed] = useState(shut ? 1 : 0);
  // While the eye closes it keeps the look it had before.
  const [openState, setOpenState] = useState<EyeState>(shut ? 'open' : state);
  if (!shut && state !== openState) setOpenState(state);

  useEffect(() => {
    const target = shut ? 1 : 0;
    if (position.current === target) return;
    const still = eyesStandStill();
    let last: number | undefined;
    let frame = requestAnimationFrame(function step(now) {
      const moved = still ? 1 : (now - (last ?? now)) / BLINK_MS;
      last = now;
      // A click halfway through turns the lid around where it is.
      position.current = shut ? Math.min(1, position.current + moved) : Math.max(0, position.current - moved);
      setClosed(position.current);
      if (position.current !== target) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [shut]);

  if (closed === 0) return <Eye state={openState} className={className} />;
  if (closed === 1) return <Eye state="shut" className={className} />;
  return <MovingEye t={closed * closed * (3 - 2 * closed)} half={openState === 'half'} className={className} />;
}
