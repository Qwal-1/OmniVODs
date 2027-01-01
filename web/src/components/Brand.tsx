import { useId, useLayoutEffect, useRef, type Ref } from 'react';
import { useEyes } from '../lib/movingEyes';
import { animateBrandEye } from './brandEye';
import { ALMOND, LOW_LID, TEARS } from './Eye';
import type { LogoPage } from './logoFlight';
import './brand-eye.css';

export function EyeDrawing({ ref, className, page }: { ref?: Ref<SVGSVGElement>; className?: string; page?: LogoPage }) {
  const clipId = `eye-${useId().replace(/:/g, '')}`;

  return (
    <svg ref={ref} viewBox="0 0 140 100" fill="none" className={className} data-page={page} aria-hidden="true">
      <clipPath id={clipId}>
        <path d={ALMOND} />
      </clipPath>
      <path d={ALMOND} fill="#fff" />
      <g clipPath={`url(#${clipId})`}>
        <g className="eye-pupil">
          <circle cx="70" cy="50" r="33" className="fill-eye-iris" />
          <circle cx="70" cy="50" r="17" className="brand-pupil fill-eye-line" />
          <circle cx="82" cy="38" r="7" fill="#fff" />
        </g>
        <path d={TEARS} className="brand-pool fill-eye-tear" fillOpacity="0.85" />
        <path d={LOW_LID} className="brand-low fill-eye-lid stroke-eye-line" strokeWidth="6" />
        <path d="M-5-70H145V24Q70 44-5 24Z" className="brand-lid fill-eye-lid stroke-eye-line" strokeWidth="6" />
      </g>
      <path d={ALMOND} className="stroke-eye-line" strokeWidth="7" strokeLinejoin="round" />
      <path
        d="M106 74C114 88 118 94 118 101A12 12 0 0 1 94 101C94 94 98 88 106 74Z"
        className="brand-drop fill-eye-tear stroke-eye-line"
        strokeWidth="4"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function BrandEye({ className, page }: { className: string; page?: LogoPage }) {
  const ref = useRef<SVGSVGElement | null>(null);
  // Another choice starts with a new eye at rest.
  const [eyes] = useEyes();

  useLayoutEffect(() => (ref.current ? animateBrandEye(ref.current, page) : undefined), [page, eyes]);

  return <EyeDrawing key={eyes} ref={ref} className={`brand-eye ${className}`} page={page} />;
}

/** The logo: an eye that watches along, and the name. The watch page shows only the eye. */
export function Brand({ compact = false, page }: { compact?: boolean; page?: LogoPage }) {
  return (
    <span className={`inline-flex items-center shrink-0 text-zinc-900 dark:text-white ${compact ? 'gap-2' : 'gap-2.5 max-sm:gap-1.5'}`}>
      <BrandEye page={page} className={compact ? 'w-10 h-7 max-lg:landscape:w-8 max-lg:landscape:h-6' : 'w-[84px] h-[60px] max-sm:w-[50px] max-sm:h-9'} />
      {page !== 'watch' && (
        <span className={`brand-name font-extrabold leading-none tracking-tight ${compact ? 'text-base max-sm:sr-only' : 'text-[30px] max-sm:text-xl'}`}>
          OmniVODs
        </span>
      )}
    </span>
  );
}
