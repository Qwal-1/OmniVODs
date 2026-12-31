import { useEffect, useId, useRef, useState } from 'react';
import './eye.css';

export const ALMOND = 'M4 50C22 20 46 8 70 8s48 12 66 42C118 80 94 92 70 92S22 80 4 50Z';
const SHUT = 'M6 44C24 70 46 80 70 80s46-10 64-36M24 64L14 76M46 76l-6 14M94 76l6 14M116 64l10 12';

export type EyeState = 'open' | 'half' | 'shut';

/** Open for a new VOD, half shut for a started one, shut for a watched one. */
export function Eye({ state = 'open', follow = false, className }: {
  state?: EyeState;
  /** The pupil looks at the mouse pointer. */
  follow?: boolean;
  className: string;
}) {
  const clipId = `eye-${useId().replace(/:/g, '')}`;
  const pupilRef = useRef<SVGGElement | null>(null);

  useEffect(() => {
    if (!follow || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    const onMove = (e: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const pupil = pupilRef.current;
        const box = pupil?.ownerSVGElement?.getBoundingClientRect();
        if (!pupil || !box || box.width === 0) return;
        const dx = (e.clientX - (box.left + box.width / 2)) / 400;
        const dy = (e.clientY - (box.top + box.height / 2)) / 400;
        // Never past the eyelids, however far away the pointer is.
        const scale = 1 / Math.max(1, Math.hypot(dx, dy));
        pupil.style.transform = `translate(${(dx * scale * 24).toFixed(1)}px, ${(dy * scale * 13).toFixed(1)}px)`;
      });
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onMove);
    };
  }, [follow]);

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
        <g ref={pupilRef} className="eye-pupil">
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
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = setTimeout(() => setShown(playing), still ? 0 : PLAY_BLINK_MS);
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

/** The logo: an eye that watches along, and the name. */
export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <span className={`inline-flex items-center shrink-0 text-zinc-900 dark:text-white ${compact ? 'gap-2' : 'gap-2.5 max-sm:gap-1.5'}`}>
      <Eye follow className={compact ? 'w-10 h-7 max-lg:landscape:w-8 max-lg:landscape:h-6' : 'w-[84px] h-[60px] max-sm:w-[50px] max-sm:h-9'} />
      <span className={`font-extrabold leading-none tracking-tight ${compact ? 'text-base max-sm:sr-only' : 'text-[30px] max-sm:text-xl'}`}>
        OmniVODs
      </span>
    </span>
  );
}
