import { useEffect, useId, useRef } from 'react';
import { ALMOND, PLAY_SIGN } from '../Eye';
import { animateDozingEye } from './dozingEye';
import './dozing-eye.css';

/**
 * The play eye over a paused video. Its lid lands, and then it dozes off while nobody moves the mouse.
 * It has to be inside a button, and is only there while the video is paused, so playing never waits for it.
 */
export function DozingPlayEye() {
  const clipId = `eye-${useId().replace(/:/g, '')}`;
  const ref = useRef<HTMLSpanElement | null>(null);

  useEffect(() => (ref.current ? animateDozingEye(ref.current) : undefined), []);

  return (
    <span ref={ref} className="dozing-eye" aria-hidden="true">
      <svg viewBox="0 0 140 100" fill="none" className="w-full h-full overflow-visible">
        <clipPath id={clipId}>
          <path d={ALMOND} />
        </clipPath>
        {/* Behind the eye, so only the part below it shows. */}
        <path
          d="M27 77l-8 10M52 89l-4 12M88 89l4 12M113 77l8 10"
          className="dozing-lashes stroke-eye-line"
          strokeWidth="7"
          strokeLinecap="round"
          pathLength="1"
        />
        <path d={ALMOND} fill="#fff" />
        <g clipPath={`url(#${clipId})`}>
          <g className="dozing-iris">
            <circle cx="70" cy="51" r="36" className="fill-eye-iris" />
            <path d={PLAY_SIGN} className="fill-eye-line stroke-eye-line" strokeWidth="8" strokeLinejoin="round" />
          </g>
          <path d="M-5-70H145V24Q70 44-5 24Z" className="dozing-lid fill-eye-lid stroke-eye-line" strokeWidth="6" />
        </g>
        <path d={ALMOND} className="stroke-eye-line" strokeWidth="6" strokeLinejoin="round" />
      </svg>
      <span className="dozing-z">z</span>
      <span className="dozing-z">z</span>
      <span className="dozing-z">z</span>
    </span>
  );
}
