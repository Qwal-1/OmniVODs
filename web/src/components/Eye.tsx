import { useEffect, useId, useState } from 'react';
import { eyesStandStill } from '../lib/movingEyes';
import './eye.css';
import './still-eyes.css';

export const ALMOND = 'M4 50C22 20 46 8 70 8s48 12 66 42C118 80 94 92 70 92S22 80 4 50Z';
const SHUT = 'M6 44C24 70 46 80 70 80s46-10 64-36M24 64L14 76M46 76l-6 14M94 76l6 14M116 64l10 12';

export type EyeState = 'open' | 'half' | 'shut';

/** Open for a new VOD, half shut for a started one, shut for a watched one. */
export function Eye({ state = 'open', className }: { state?: EyeState; className: string }) {
  const clipId = `eye-${useId().replace(/:/g, '')}`;
  if (state === 'shut') {
    return (
      <svg viewBox="0 0 140 100" fill="none" className={className} aria-hidden="true">
        <path d={SHUT} stroke="currentColor" strokeWidth="9" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 140 100" fill="none" className={className} aria-hidden="true">
      <clipPath id={clipId}>
        <path d={ALMOND} />
      </clipPath>
      <path d={ALMOND} fill="#fff" />
      <g clipPath={`url(#${clipId})`}>
        <g className="eye-pupil">
          <circle cx="70" cy="50" r="33" className="fill-eye-iris" />
          <circle cx="70" cy="50" r="17" className="fill-eye-line" />
          <circle cx="82" cy="38" r="7" fill="#fff" />
        </g>
        {state === 'half' && <path d="M0 0H140V48Q70 62 0 48Z" className="eye-lid fill-eye-lid stroke-eye-line" strokeWidth="6" />}
      </g>
      <path d={ALMOND} className="stroke-eye-line" strokeWidth="7" strokeLinejoin="round" />
    </svg>
  );
}

/** The lower lid, where it touches the upper one of a shut eye. */
export const LOW_LID = 'M-5 170H145V76Q70 58-5 76Z';
/** Tears. They are wider than the eye, so they can sway. */
export const TEARS = 'M-80 100Q-55 90-30 100T20 100T70 100T120 100T170 100T220 100V180H-80Z';

export const PLAY_SIGN = 'M62 41v26l21-13Z';

/** When the sign of `PlayEye` changes. The lid is down by then: player-panel.css closes it in 120 ms. */
const PLAY_BLINK_MS = 150;

/**
 * Play and pause: the pupil is the sign, and the lid drops while paused. It opens under the mouse.
 * The eye blinks when the sign changes.
 */
export function PlayEye({ playing, className }: { playing: boolean; className: string }) {
  const clipId = `eye-${useId().replace(/:/g, '')}`;
  // The old sign stays until the lid covers it.
  const [shown, setShown] = useState(playing);

  useEffect(() => {
    if (shown === playing) return;
    const timer = setTimeout(() => setShown(playing), eyesStandStill() ? 0 : PLAY_BLINK_MS);
    return () => clearTimeout(timer);
  }, [playing, shown]);

  return (
    <svg viewBox="0 0 140 100" fill="none" className={className} aria-hidden="true">
      <clipPath id={clipId}>
        <path d={ALMOND} />
      </clipPath>
      <path d={ALMOND} fill="#fff" />
      <g clipPath={`url(#${clipId})`}>
        <circle cx="70" cy="51" r="36" className="fill-eye-iris" />
        <path
          d={shown ? 'M57 35h5v32h-5ZM78 35h5v32h-5Z' : PLAY_SIGN}
          className="fill-eye-line stroke-eye-line"
          data-sign={shown ? 'pause' : 'play'}
          strokeWidth="8"
          strokeLinejoin="round"
        />
        <path
          d="M-5-70H145V24Q70 44-5 24Z"
          className="play-lid fill-eye-lid stroke-eye-line"
          data-lid={shown !== playing ? 'shut' : playing ? 'open' : 'hanging'}
          strokeWidth="6"
        />
      </g>
      <path d={ALMOND} className="stroke-eye-line" strokeWidth="6" strokeLinejoin="round" />
    </svg>
  );
}

/** Looks left and right and blinks, for as long as something loads. */
export function SearchingEye({ className }: { className: string }) {
  const clipId = `eye-${useId().replace(/:/g, '')}`;
  return (
    <svg viewBox="0 0 140 100" fill="none" className={className} aria-hidden="true">
      <clipPath id={clipId}>
        <path d={ALMOND} />
      </clipPath>
      <path d={ALMOND} fill="#fff" />
      <g clipPath={`url(#${clipId})`}>
        <g className="searching-iris">
          <circle cx="70" cy="50" r="33" className="fill-eye-iris" />
          <circle cx="70" cy="50" r="17" className="fill-eye-line" />
          <circle cx="82" cy="38" r="7" fill="#fff" />
        </g>
        <path d="M-5-20H145V74Q70 114-5 74Z" className="searching-lid fill-eye-lid stroke-eye-line" strokeWidth="6" />
      </g>
      <path d={ALMOND} className="stroke-eye-line" strokeWidth="7" strokeLinejoin="round" />
    </svg>
  );
}

/** Half shut, and now and then it nods off. For when there is nothing to see. */
export function SleepyEye({ className }: { className: string }) {
  const clipId = `eye-${useId().replace(/:/g, '')}`;
  return (
    <svg viewBox="0 0 140 100" fill="none" className={className} aria-hidden="true">
      <clipPath id={clipId}>
        <path d={ALMOND} />
      </clipPath>
      <path d={ALMOND} fill="#fff" />
      <g clipPath={`url(#${clipId})`}>
        <circle cx="70" cy="56" r="33" className="fill-eye-iris" />
        <circle cx="70" cy="56" r="17" className="fill-eye-line" />
        <path d="M-5-90H145V46Q70 64-5 46Z" className="sleepy-lid fill-eye-lid stroke-eye-line" strokeWidth="6" />
      </g>
      <path d={ALMOND} className="stroke-eye-line" strokeWidth="7" strokeLinejoin="round" />
    </svg>
  );
}
