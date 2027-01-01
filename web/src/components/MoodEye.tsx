import { useId, useLayoutEffect, useRef } from 'react';
import { useEyes } from '../lib/movingEyes';
import { ALMOND, LOW_LID } from './Eye';
import { animateMood, type Mood } from './eyeMoods';

/** A big eye that reacts: it gets impatient, looks for something, or is dizzy. `done` is for a wait that is over. */
export function MoodEye({ mood, done = false, className }: { mood: Mood; done?: boolean; className: string }) {
  const clipId = `eye-${useId().replace(/:/g, '')}`;
  const ref = useRef<SVGSVGElement | null>(null);
  // Another choice starts with a new eye at rest.
  const [eyes] = useEyes();
  const movesRef = useRef<ReturnType<typeof animateMood> | null>(null);

  useLayoutEffect(() => {
    const moves = animateMood(ref.current!, mood);
    movesRef.current = moves;
    return moves.stop;
  }, [mood, eyes]);
  useLayoutEffect(() => {
    if (done) movesRef.current?.brighten();
  }, [done]);

  return (
    <svg key={eyes} ref={ref} viewBox="0 0 140 100" fill="none" className={`mood-eye ${className}`} aria-hidden="true">
      <clipPath id={clipId}>
        <path d={ALMOND} />
      </clipPath>
      <path d={ALMOND} fill="#fff" />
      <g clipPath={`url(#${clipId})`}>
        <g className="mood-iris">
          <circle cx="70" cy="56" r="33" className="fill-eye-iris" />
          <g className="mood-pupil">
            <circle cx="70" cy="56" r="17" className="fill-eye-line" />
            <circle cx="82" cy="44" r="7" fill="#fff" />
          </g>
          <path
            d="M70 56C74 52 78 57 75 62C70 69 60 64 61 54C63 42 79 40 85 51C91 66 78 79 64 76C48 71 45 51 55 39C66 28 84 29 93 41"
            className="mood-spiral stroke-eye-line"
            strokeWidth="6"
            strokeLinecap="round"
          />
        </g>
        <path d={LOW_LID} className="mood-low fill-eye-lid stroke-eye-line" strokeWidth="6" />
        <path d="M-5-90H145V46Q70 64-5 46Z" className="sleepy-lid fill-eye-lid stroke-eye-line" strokeWidth="6" />
      </g>
      <path d={ALMOND} className="stroke-eye-line" strokeWidth="7" strokeLinejoin="round" />
    </svg>
  );
}
